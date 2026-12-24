"""Crear y cancelar pedidos sobre PostgreSQL (equivale a api/order/create.js y cancel.js).

El stock se aparta con SELECT ... FOR UPDATE: si dos personas piden la última pieza al mismo
tiempo, la segunda espera a la primera y recibe "se agotó".
"""
from __future__ import annotations

import secrets
import string
from decimal import Decimal
from typing import Callable, Optional

import psycopg
from psycopg.types.json import Jsonb

from .pricing import (Coupon, Item, OrderError, Product, Quote, Settings, User, build_lines,
                      cents, coupon_for_user, coupon_ok, quote_order)

ASTOZ_PICKUP = {"s": "ASTOZ", "a": "", "h": "", "w": "", "lat": 20.677945, "lng": -87.127097}
ALPHABET = string.ascii_letters + string.digits


def to_money(c: int) -> Decimal:
    return Decimal(c) / 100


def to_cents(m: Decimal) -> int:
    return int(cents(m) * 100)


def load_settings(conn: psycopg.Connection) -> Settings:
    r = conn.execute("SELECT * FROM store_settings").fetchone()
    return Settings(r["deposit_percent"], r["wholesale_min"], to_money(r["free_shipping_cents"]))


def load_products(conn, ids: list[str], lock: bool = False) -> dict[str, Product]:
    # Siempre se bloquea en orden de id, para que dos pedidos cruzados no se traben entre sí
    rows = conn.execute("SELECT * FROM products WHERE id = ANY(%s) ORDER BY id" + (" FOR UPDATE" if lock else ""),
                        (ids,)).fetchall()
    colors: dict[str, list] = {}
    for c in conn.execute("SELECT * FROM product_colors WHERE product_id = ANY(%s) ORDER BY product_id, color", (ids,)):
        colors.setdefault(c["product_id"], []).append(c)
    out = {}
    for r in rows:
        mine = colors.get(r["id"], [])
        per_color = any(c["stock"] is not None for c in mine)
        out[r["id"]] = Product(
            id=r["id"], name=r["name"], price=to_money(r["price_cents"]),
            wholesale_price=to_money(r["wholesale_cents"]), available=r["available"], stock=r["stock"],
            colors=[c["color"] for c in mine],
            color_stock={c["color"]: c["stock"] or 0 for c in mine} if per_color else None,
            pending=r["pending"], seller_id=r["seller_id"] or "")
    return out


def load_sellers(conn) -> dict[str, dict]:
    return {r["id"]: r for r in conn.execute("SELECT * FROM sellers")}


def load_coupon(conn, code: str, lock: bool = False) -> Optional[Coupon]:
    r = conn.execute("SELECT * FROM coupons WHERE code = %s" + (" FOR UPDATE" if lock else ""), (code,)).fetchone()
    return Coupon(r["code"], Decimal(r["percent"]), r["active"], r["max_uses"], r["uses"], r["email"]) if r else None


def check_coupon(conn, code: str, user: Optional[User]) -> Coupon:
    c = load_coupon(conn, code)
    if not coupon_ok(c):
        raise OrderError(409, "Ese cupón no es válido.")
    if not coupon_for_user(c, user):
        raise OrderError(409, "Ese cupón es de otra cuenta. Entra con tu cuenta para usarlo.")
    return c


def pickup_info(items: list[Item], products: dict[str, Product], sellers: dict[str, dict]) -> dict:
    sid = products[items[0].id].seller_id
    if not sid:
        return dict(ASTOZ_PICKUP)
    s = sellers.get(sid)
    if not s or s["pickup_lat"] is None or s["pickup_lng"] is None:
        raise OrderError(409, "Esta tienda todavía no configura su local para pagos en efectivo. Paga con envío.")
    return {"s": s["pickup_name"] or s["name"], "a": s["pickup_address"] or "", "h": s["pickup_hours"] or "",
            "w": s["pickup_whatsapp"] or "", "lat": float(s["pickup_lat"]), "lng": float(s["pickup_lng"])}


def create_order(conn: psycopg.Connection, items: list[Item], *, name: str, phone: str, address: str,
                 email: str = "", area: str = "", ship_to: Optional[dict] = None, pickup: bool = False,
                 coupon_code: str = "", user: Optional[User] = None, expected_total: Optional[Decimal] = None,
                 plan: str = "total", shipping_rate: Optional[Callable[[dict, int], Optional[dict]]] = None,
                 now_ms: int = 0) -> dict:
    settings, sellers = load_settings(conn), load_sellers(conn)
    ids = sorted({i.id for i in items})
    paid_until = {k: int(s["paid_until"].timestamp() * 1000) if s["paid_until"] else 0 for k, s in sellers.items()}
    cash = {k for k, s in sellers.items() if s["accepts_cash"]}

    # Primera pasada sin bloquear: la cotización de paquetería tarda y no debe detener otros pedidos
    products = load_products(conn, ids)
    lines, _ = build_lines(items, products, settings, paid_until, now_ms)
    subtotal = cents(sum((l.amount for l in lines), Decimal(0)))
    pieces = sum(l.qty for l in lines)

    info, price, carrier, place = None, None, "Envío gratis", ""
    if pickup:
        info = pickup_info(items, products, sellers)
        carrier = "Recoge en el local · pago en efectivo"
    elif subtotal < settings.free_shipping_min:
        s = ship_to or {}
        zip_to = str(s.get("zip_to") or "")
        parts = [s.get(k) for k in ("state", "city", "neighborhood")]
        if not (len(zip_to) == 5 and zip_to.isdigit()) or not all(isinstance(v, str) and v.strip() and len(v) <= 80 for v in parts):
            raise OrderError(400, "Falta la dirección de envío")
        rate = shipping_rate(s, pieces) if shipping_rate else None
        if not rate:
            raise OrderError(422, "No hay envío disponible para esa dirección")
        price = Decimal(str(rate["price"]))
        carrier = f'{rate["carrier"]} {rate["service"]} · {rate["package"]}'
        place = f'{s["neighborhood"]}, {s["city"]}, {s["state"]}, CP {zip_to}'
    elif not (area.strip() and len(area) <= 140):
        raise OrderError(400, "Falta colonia, municipio, estado y C.P.")

    order_id = "".join(secrets.choice(ALPHABET) for _ in range(20))
    folio = "ASTOZ" + order_id[:5].upper()

    with conn.transaction():
        products = load_products(conn, ids, lock=True)
        coupon = load_coupon(conn, coupon_code, lock=True) if coupon_code else None
        if coupon_code and coupon is None:
            raise OrderError(409, "Ese cupón ya no es válido. Quítalo para continuar.")
        q: Quote = quote_order(items, products, settings, pickup=pickup, coupon=coupon, user=user,
                               shipping_price=price, expected_total=expected_total, plan=plan,
                               cash_sellers=cash, seller_paid_until=paid_until, now_ms=now_ms)
        if q.subtotal != subtotal:
            raise OrderError(409, "Cambió un precio. Revisa el carrito antes de pagar.")
        for pid, upd in q.stock_updates.items():
            if "stock" in upd:
                conn.execute("UPDATE products SET stock = %s WHERE id = %s", (upd["stock"], pid))
            for color, left in upd.get("color_stock", {}).items():
                conn.execute("UPDATE product_colors SET stock = %s WHERE product_id = %s AND color = %s", (left, pid, color))
        if coupon:
            conn.execute("UPDATE coupons SET uses = uses + 1 WHERE code = %s", (coupon.code,))
        full = ("Recoge en el local (pago en efectivo)" if pickup
                else ", ".join([address.strip(), place or area.strip()]))[:300]
        conn.execute(
            """INSERT INTO orders (id, folio, plan, customer_name, phone, email, address, pickup, pay_method,
                 coupon_code, discount_cents, shipping_cents, carrier, total_cents, due_cents, user_uid, pickup_info)
               VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
            (order_id, folio, q.plan, name.strip(), phone.strip(), email or None, full, pickup,
             "efectivo" if pickup else None, coupon.code if coupon else None, to_cents(q.discount),
             to_cents(q.shipping), carrier, to_cents(q.total), to_cents(q.due), None,
             Jsonb(info) if info else None))
        for l in q.lines:
            conn.execute(
                "INSERT INTO order_items (order_id, product_id, seller_id, name, color, qty, unit_cents) VALUES (%s,%s,%s,%s,%s,%s,%s)",
                (order_id, l.id, l.seller_id or None, l.name, l.color, l.qty, to_cents(l.price)))
    return {"id": order_id, "folio": folio, "due": float(q.due), "total": float(q.total),
            "items": [{"name": l.name, "qty": l.qty} for l in q.lines]}


def cancel_order(conn: psycopg.Connection, order_id: str) -> str:
    """Sin pago ni comprobante se cancela sola y regresa el stock; si no, queda como solicitud al dueño."""
    with conn.transaction():
        o = conn.execute("SELECT * FROM orders WHERE id = %s FOR UPDATE", (order_id,)).fetchone()
        if not o:
            return "missing"
        if o["status"] == "cancelado":
            return "cancelled"
        if o["status"] not in ("pendiente", "en preparación") or o["shipment_id"]:
            return "late"
        if o["status"] == "pendiente" and not o["paid_cents"] and not o["receipt_sent_at"]:
            if o["stock_deducted"]:
                back = conn.execute(
                    "SELECT product_id, color, qty FROM order_items WHERE order_id = %s ORDER BY product_id, color",
                    (order_id,)).fetchall()
                for i in back:
                    conn.execute("UPDATE products SET stock = stock + %s WHERE id = %s AND stock IS NOT NULL",
                                 (i["qty"], i["product_id"]))
                    conn.execute("UPDATE product_colors SET stock = stock + %s WHERE product_id = %s AND color = %s AND stock IS NOT NULL",
                                 (i["qty"], i["product_id"], i["color"]))
            if o["coupon_code"]:
                conn.execute("UPDATE coupons SET uses = GREATEST(0, uses - 1) WHERE code = %s", (o["coupon_code"],))
            conn.execute("UPDATE orders SET status = 'cancelado', cancelled_by = 'cliente', stock_deducted = FALSE WHERE id = %s",
                         (order_id,))
            return "cancelled"
        conn.execute("UPDATE orders SET cancel_requested_at = COALESCE(cancel_requested_at, now()) WHERE id = %s",
                     (order_id,))
        return "requested"
