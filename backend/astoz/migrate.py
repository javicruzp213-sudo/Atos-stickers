"""Copia los datos de Firestore a PostgreSQL. A Firestore solo lo LEE: nunca escribe ni borra ahí.

  python -m astoz.migrate CLAVE.json              # prueba: cuenta y revisa, no escribe nada
  python -m astoz.migrate CLAVE.json --escribir   # copia a la base de DATABASE_URL (debe estar vacía)
"""
from __future__ import annotations

import base64
import json
import os
import sys
import urllib.error
from datetime import date, datetime, timezone
from decimal import Decimal, InvalidOperation

from . import db, firestore_rest
from .pricing import cents

Data = dict[str, dict[str, dict]]          # colección -> id -> documento


def clean(v):
    """Deja cualquier valor de Firestore listo para guardarse como JSON."""
    if isinstance(v, dict):
        return {str(k): clean(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        return [clean(x) for x in v]
    if isinstance(v, str):
        return v.replace("\x00", "")
    if isinstance(v, (datetime, date)):
        return v.isoformat()
    if isinstance(v, bytes):
        return base64.b64encode(v).decode()
    if isinstance(v, float) and v != v or v in (float("inf"), float("-inf")):
        return None
    if v is None or isinstance(v, (bool, int, float)):
        return v
    if hasattr(v, "latitude"):
        return {"lat": v.latitude, "lng": v.longitude}
    return str(getattr(v, "path", v))


def money(v) -> int:
    """Pesos a centavos. Lo que no sea un número válido y positivo cuenta como 0."""
    try:
        d = Decimal(str(v or 0))
        return int(cents(d) * 100) if d.is_finite() and d > 0 else 0
    except InvalidOperation:
        return 0


def when(v):
    """Fecha desde un Timestamp de Firestore o desde milisegundos."""
    if isinstance(v, datetime):
        return v
    if isinstance(v, (int, float)) and not isinstance(v, bool) and v > 0:
        return datetime.fromtimestamp(v / 1000, timezone.utc)
    return None


def whole(v):
    return max(0, int(v)) if isinstance(v, (int, float)) and not isinstance(v, bool) and v == v else None


def transform(data: Data) -> tuple[dict[str, list[dict]], list[str]]:
    """Convierte los documentos a filas. Devuelve (tablas, avisos); no toca ninguna base."""
    col = lambda name: data.get(name, {})
    t = {k: [] for k in ("sellers", "products", "product_colors", "coupons", "orders", "order_items", "pc_debtors", "pc_payments")}
    notes: list[str] = []

    for sid, v in col("vendors").items():
        plan, loc = v.get("plan") or {}, v.get("pickup") or {}
        status = {"aprobado": "aprobado", "rechazado": "rechazado"}.get(v.get("status"), "pendiente")
        if status == "aprobado" and plan.get("suspended"):
            status = "suspendido"
        paid = when(plan.get("paidUntil"))          # se conserva aunque esté suspendido: su estado ya lo oculta
        t["sellers"].append(dict(
            id=sid, name=str(v.get("storeName") or "Sin nombre"), status=status, paid_until=paid,
            accepts_cash=bool(v.get("cashPickup")), pickup_name=v.get("storeName") if loc else None,
            pickup_address=loc.get("a"), pickup_hours=loc.get("h"), pickup_whatsapp=loc.get("w"),
            pickup_lat=loc.get("lat"), pickup_lng=loc.get("lng")))
    sellers = {s["id"] for s in t["sellers"]}

    for pid, p in col("products").items():
        seller = p.get("sellerId") or None
        available = bool(p.get("available"))
        if seller and seller not in sellers:
            notes.append(f"Producto {pid}: su vendedor ya no existe; se copia oculto.")
            seller, available = None, False
        stock = p.get("stock")
        if isinstance(stock, (int, float)) and stock < 0:
            notes.append(f"Producto {pid}: stock negativo; se copia en 0.")
        if not money(p.get("price")):
            notes.append(f"Producto {pid}: no tiene precio; se copia oculto.")
            available = False
        t["products"].append(dict(
            id=pid, seller_id=seller, name=str(p.get("name") or "Sin nombre"), details=p.get("details"),
            category=p.get("category"), price_cents=money(p.get("price")), wholesale_cents=money(p.get("wholesalePrice")),
            available=available, pending=bool(p.get("pending")), stock=whole(stock), image_url=p.get("image")))
        by_color = p.get("colorStock") if isinstance(p.get("colorStock"), dict) else None
        for color in dict.fromkeys(str(c) for c in p.get("colors") or []):
            t["product_colors"].append(dict(
                product_id=pid, color=color, stock=(whole(by_color.get(color)) or 0) if by_color is not None else None))
    products = {p["id"] for p in t["products"]}

    for code, c in col("coupons").items():
        percent = whole(c.get("percent")) or 0
        if not 1 <= percent <= 100:
            notes.append(f"Cupón {code}: porcentaje no válido; queda solo en la copia fiel.")
            continue
        t["coupons"].append(dict(code=code, percent=percent, active=c.get("active") is not False,
                                 max_uses=whole(c.get("maxUses")) or 0, uses=whole(c.get("uses")) or 0, email=c.get("email")))
    coupons = {c["code"] for c in t["coupons"]}

    folios: set[str] = set()
    for oid, o in col("orders").items():
        folio = str(o.get("folio") or "")
        if not folio or folio in folios:
            notes.append(f"Pedido {oid}: folio vacío o repetido; se copia como SIN-{oid}.")
            folio = f"SIN-{oid}"
        folios.add(folio)
        code = (o.get("coupon") or {}).get("code")
        receipt = col("receipts").get(oid)
        t["orders"].append(dict(
            id=oid, folio=folio, status=str(o.get("status") or "pendiente"),
            plan="anticipo" if o.get("plan") == "anticipo" else "total", customer_name=str(o.get("name") or ""),
            phone=str(o.get("phone") or ""), email=o.get("email"), address=str(o.get("address") or ""),
            pickup=bool(o.get("pickup")), pay_method=o.get("payMethod"), coupon_code=code if code in coupons else None,
            discount_cents=money((o.get("coupon") or {}).get("discount")), shipping_cents=money(o.get("shipping")),
            carrier=o.get("carrier"), total_cents=money(o.get("total")),
            due_cents=money(o.get("due") if o.get("due") is not None else o.get("total")),
            paid_cents=money(o.get("paid")), user_uid=o.get("uid"), stock_deducted=bool(o.get("stockDeducted")),
            receipt_sent_at=(when(receipt.get("createdAt")) or when(o.get("createdAt"))) if receipt else None,
            shipment_id=o.get("shipmentId") or None, cancel_requested_at=when(o.get("cancelRequested")),
            cancelled_by=o.get("cancelledBy"), pickup_info=o.get("pickupLoc"), created_at=when(o.get("createdAt"))))
        for n, i in enumerate(o.get("items") or []):
            qty = whole(i.get("qty")) or 0
            if qty < 1:
                notes.append(f"Pedido {oid}: el renglón {n + 1} no tiene cantidad; queda solo en la copia fiel.")
                continue
            t["order_items"].append(dict(
                order_id=oid, product_id=i.get("id") if i.get("id") in products else None,
                seller_id=i.get("sellerId") if i.get("sellerId") in sellers else None,
                name=str(i.get("name") or ""), color=str(i.get("color") or ""), qty=qty, unit_cents=money(i.get("price"))))

    for did, u in col("pagosUsuarios").items():
        t["pc_debtors"].append(dict(
            id=did, name=str(u.get("name") or "Sin nombre"), concept=u.get("concept"), owed_cents=money(u.get("owed")),
            phone=u.get("phone"), email=u.get("email"), note=u.get("note"), closed=bool(u.get("closed"))))
    debtors = {d["id"] for d in t["pc_debtors"]}
    for pid, p in col("pagosRegistros").items():
        if p.get("debtorId") not in debtors or not money(p.get("amount")):
            notes.append(f"Pago {pid}: sin usuario o sin monto; queda solo en la copia fiel.")
            continue
        photo = col("pagosFotos").get(pid, {}).get("img")
        try:
            paid_on = date.fromisoformat(str(p.get("date")))
        except ValueError:
            paid_on = None
        status = p.get("status") if p.get("status") in ("pendiente", "verificado", "rechazado") else "pendiente"
        t["pc_payments"].append(dict(
            id=pid, debtor_id=p["debtorId"], amount_cents=money(p.get("amount")), reference=p.get("reference"),
            paid_on=paid_on, status=status, notified=bool(p.get("notified")),
            receipt_blob=photo.encode() if photo else None, created_at=when(p.get("createdAt"))))
    return t, notes


def as_text(v):
    """Valor como texto de PostgreSQL: así lo reciben igual psycopg y la web de Neon."""
    if v is None or isinstance(v, str):
        return v.replace("\x00", "") if v else v
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, (datetime, date)):
        return v.isoformat()
    if isinstance(v, bytes):
        return "\\x" + v.hex()
    if isinstance(v, (dict, list)):
        return json.dumps(clean(v), ensure_ascii=False)
    return str(v)


def statements(data: Data) -> list[tuple[str, list]]:
    """Las instrucciones que copian los datos. Los nombres de tablas y columnas son fijos del programa."""
    tables, _ = transform(data)
    out = [("INSERT INTO firestore_docs VALUES ($1,$2,$3)", [c, i, clean(d)])
           for c, docs in data.items() for i, d in docs.items()]
    for name, rows in tables.items():
        for r in rows:
            values = ",".join(f"COALESCE(${n}, now())" if k == "created_at" else f"${n}" for n, k in enumerate(r, 1))
            out.append((f"INSERT INTO {name} ({','.join(r)}) VALUES ({values})",
                        [r[k] or None if k == "pickup_info" else r[k] for k in r]))
    s = data.get("settings", {}).get("store", {})
    out.append(("UPDATE store_settings SET deposit_percent=$1, wholesale_min=$2, free_shipping_cents=$3, packages=$4",
                [whole(s.get("depositPercent")) or 50, whole(s.get("wholesaleMin")) or 10,
                 money(s.get("freeShippingMin", 799)), s.get("packages") or None]))
    out += [(q, []) for *_, name in db.UPGRADES for q in db.sql_statements(name)]   # columnas que salen de la copia fiel
    return [(q, [as_text(v) for v in params]) for q, params in out]


MUST_BE_EMPTY = ("firestore_docs", "sellers", "products", "orders", "coupons", "pc_debtors")


def write(conn, data: Data) -> None:
    """Todo o nada: si algo falla, la base queda como estaba."""
    from psycopg import RawCursor

    with conn.transaction():
        for name in MUST_BE_EMPTY:
            if conn.execute(f"SELECT 1 FROM {name} LIMIT 1").fetchone():
                raise RuntimeError(f"La tabla {name} ya tiene datos. Usa una base vacía.")
        with RawCursor(conn) as cur:
            for query, params in statements(data):
                cur.execute(query, params)


def report(data: Data) -> str:
    tables, notes = transform(data)
    out = ["Documentos en Firebase:"]
    out += [f"  {name:<18}{len(docs)}" for name, docs in sorted(data.items()) if name != "settings"]
    out.append(f"  {'settings':<18}{len(data.get('settings', {}))}")
    out.append("\nLo que se copiaría:")
    out += [f"  {label:<26}{len(tables[key])}" for key, label in (
        ("sellers", "Vendedores"), ("products", "Productos"), ("coupons", "Cupones"), ("orders", "Pedidos"),
        ("pc_debtors", "PAY CONTROL: usuarios"), ("pc_payments", "PAY CONTROL: pagos"))]
    out.append(f"  {'Suma de todos los pedidos':<26}${sum(o['total_cents'] for o in tables['orders']) / 100:,.2f}")
    out.append(f"\nAvisos: {len(notes)}")
    out += [f"  - {n}" for n in notes[:40]]
    if len(notes) > 40:
        out.append(f"  ... y {len(notes) - 40} más")
    return "\n".join(out)


def read_firebase(path: str) -> Data | None:
    """Lee todo Firebase con esa clave. Si algo falla, explica qué y devuelve None."""
    try:
        with open(path, encoding="utf-8-sig") as f:
            key = json.load(f)
        key["private_key"], key["client_email"], key["project_id"]
    except (ValueError, KeyError, TypeError):
        print("Ese archivo no es una clave de servicio de Firebase. Debe ser el .json que descargaste.")
        return None
    print("Leyendo Firebase...\n")
    try:
        data = firestore_rest.read_all(key)
    except urllib.error.HTTPError as e:
        print(f"Google rechazó la consulta (error {e.code}). Revisa que la clave siga activa y sea del proyecto atos-sticker.")
        return None
    except urllib.error.URLError as e:
        print(f"No hay conexión con Google: {e.reason}")
        return None
    if not data:
        print("Firebase no devolvió datos. Revisa que la clave sea del proyecto atos-sticker.")
        return None
    return data


def main(argv: list[str]) -> int:
    args = [a for a in argv if a != "--escribir"]
    if len(args) != 1 or not os.path.isfile(args[0]):
        print("No encontré la clave. Uso: python -m astoz.migrate RUTA\\clave.json [--escribir]")
        return 1
    data = read_firebase(args[0])
    if data is None:
        return 1
    print(report(data))
    if "--escribir" not in argv:
        print("\nPRUEBA terminada: no se escribió ni se cambió nada.")
        return 0
    from . import db
    with db.connect() as conn:
        write(conn, data)
    print("\nCopia terminada.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
