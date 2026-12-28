"""Pedidos que ve y atiende cada vendedor: lista, cobro en el local y número de guía."""
from __future__ import annotations

import re
from decimal import Decimal

from psycopg.types.json import Jsonb

from . import notices
from .pricing import OrderError, cents

PAID = ["en preparación", "enviado", "entregado"]
UNAVAILABLE = "Pedido no disponible"


def _pesos(c: int) -> float:
    return c / 100


def _mine(conn, uid: str, order_id) -> dict:
    """El pedido, bloqueado, solo si tiene productos de esta tienda."""
    o = conn.execute("""SELECT * FROM orders o WHERE o.id=%s
                        AND EXISTS (SELECT 1 FROM order_items i WHERE i.order_id=o.id AND i.seller_id=%s) FOR UPDATE""",
                     (str(order_id or ""), uid)).fetchone()
    if not o:
        raise OrderError(404, UNAVAILABLE)
    return o


def _payouts(conn, uid: str) -> list[dict]:
    rows = conn.execute("SELECT * FROM payouts WHERE seller_id=%s ORDER BY created_at DESC", (uid,))
    return [{"amount": p["amount_cents"] / 100, "reference": p["reference"] or "",
             "at": int(p["created_at"].timestamp() * 1000)} for p in rows]


def list_orders(conn, uid: str) -> dict:
    # los de efectivo se ven desde que se hacen: el vendedor los cobra y entrega en su local
    rows = conn.execute("""SELECT * FROM orders o WHERE (o.status = ANY(%s) OR (o.pickup AND o.status='pendiente'))
                           AND EXISTS (SELECT 1 FROM order_items i WHERE i.order_id=o.id AND i.seller_id=%s)
                           ORDER BY o.created_at DESC LIMIT 150""", (PAID, uid)).fetchall()
    items: dict[str, list] = {}
    for i in conn.execute("SELECT * FROM order_items WHERE order_id = ANY(%s) ORDER BY id", ([o["id"] for o in rows],)):
        items.setdefault(i["order_id"], []).append(i)

    orders = []
    for o in rows:
        mine = [i for i in items[o["id"]] if i["seller_id"] == uid]
        amount = sum(i["unit_cents"] * i["qty"] for i in mine)
        total = sum(i["unit_cents"] * i["qty"] for i in items[o["id"]])
        sh = o["vendor_ship"].get(uid) or None
        done = sh if sh and not sh.get("buying") else None
        guide = int(cents(Decimal(str((done or {}).get("cost") or 0))) * 100)
        # El envío que pagó el cliente se reparte según lo que vendió cada tienda
        ship_paid = int(cents(Decimal(o["shipping_cents"]) * amount / total / 100) * 100) if total else 0
        orders.append({
            "id": o["id"], "folio": o["folio"], "pickup": o["pickup"], "status": o["status"],
            "createdAt": int(o["created_at"].timestamp() * 1000) if o["created_at"] else 0,
            "name": o["customer_name"], "phone": o["phone"], "address": o["address"],
            "items": [{"name": i["name"], "qty": i["qty"], "price": _pesos(i["unit_cents"]), "color": i["color"]} for i in mine],
            "amount": _pesos(amount), "fee": 0, "shipPaid": _pesos(ship_paid), "guideCost": _pesos(guide), "cash": o["pickup"],
            # en efectivo el vendedor se queda el dinero: ASTOZ no le debe nada
            "net": 0 if o["pickup"] else _pesos(amount + ship_paid - guide),
            "ship": {"carrier": done.get("carrier"), "tracking": done.get("tracking"), "trackingUrl": done.get("trackingUrl") or "",
                     "labelUrl": done.get("labelUrl") or "", "auto": bool(done.get("auto")),
                     "incomplete": bool(done.get("shipmentId") and not (done.get("tracking") and done.get("labelUrl")))} if done else None,
            "buying": bool(sh and sh.get("buying"))})
    return {"orders": orders, "commission": 0, "payouts": _payouts(conn, uid)}


def cash_done(conn, uid: str, body: dict) -> dict:
    """El cliente llega al local, dice su código y el vendedor cobra en efectivo y entrega."""
    with conn.transaction():
        o = _mine(conn, uid, body.get("orderId"))
        if not o["pickup"]:
            raise OrderError(404, UNAVAILABLE)
        typed = re.sub(r"[^A-Z0-9]", "", str(body.get("code") or "").upper())
        want = "REF" + o["id"][-6:].upper()
        if want not in (typed, "REF" + typed):
            raise OrderError(400, "El código no coincide. Pídele al cliente que lo revise en su pedido o en su correo.")
        if o["status"] == "entregado":
            return {"ok": True, "already": True}
        if o["status"] not in ("pendiente", "en preparación"):
            raise OrderError(409, "Este pedido ya no se puede cobrar.")
        conn.execute("UPDATE orders SET status='entregado', paid_cents=total_cents, cash_by=%s, cash_at=now() WHERE id=%s",
                     (uid, o["id"]))
        conn.execute("INSERT INTO audit_log (actor, action, entity, entity_id, detail) VALUES (%s,'cobro en efectivo','order',%s,%s)",
                     (uid, o["id"], f'{o["total_cents"] / 100:.2f}'))
    notices.order(conn, o["id"])
    return {"ok": True, "already": False}


def after_ship(conn, order_id: str) -> None:
    """Pasa a "enviado" cuando todas las tiendas del pedido tienen guía; si hay productos de ASTOZ, lo envía el admin."""
    o = conn.execute("SELECT * FROM orders WHERE id=%s FOR UPDATE", (order_id,)).fetchone()
    sellers = [r["seller_id"] for r in conn.execute("SELECT seller_id FROM order_items WHERE order_id=%s ORDER BY id", (order_id,))]
    ships = o["vendor_ship"]
    if o["status"] != "en preparación" or not sellers or not all(s and (ships.get(s) or {}).get("tracking") for s in sellers):
        return
    first = ships[sellers[0]]
    conn.execute("""UPDATE orders SET status='enviado', tracking_number=%s, tracking_url=%s, carrier=%s,
                    shipment_id=%s, label_url=%s, shipped_at=now() WHERE id=%s""",
                 (first["tracking"], first.get("trackingUrl") or "", first.get("carrier") or "",
                  first.get("shipmentId") or None, first.get("labelUrl") or "", order_id))


def ship(conn, uid: str, body: dict) -> dict:
    with conn.transaction():
        o = _mine(conn, uid, body.get("orderId"))
        if o["status"] not in PAID:
            raise OrderError(404, UNAVAILABLE)
        carrier = str(body.get("carrier") or "").strip()[:40]
        tracking = str(body.get("tracking") or "").strip()[:40]
        if not carrier or not tracking:
            raise OrderError(400, "Escribe la paquetería y el número de guía.")
        ships = {**o["vendor_ship"], uid: {"carrier": carrier, "tracking": tracking}}
        conn.execute("UPDATE orders SET vendor_ship=%s WHERE id=%s", (Jsonb(ships), o["id"]))
        after_ship(conn, o["id"])
    notices.order(conn, o["id"])
    return {"ok": True}
