"""Pedidos y dinero del administrador: lo que hoy hace el panel escribiendo directo en Firestore.

Cada cambio bloquea el pedido, se hace completo o no se hace, y queda en la bitácora.
"""
from __future__ import annotations

import re
import secrets
import string
from decimal import Decimal, InvalidOperation

from . import admin_catalog
from .pricing import OrderError, cents

STATUSES = ("pendiente", "en preparación", "enviado", "entregado", "cancelado")
MAX_PESOS = Decimal(1_000_000)


def _new_id() -> str:
    return "".join(secrets.choice(string.ascii_letters + string.digits) for _ in range(20))


def _ms(when) -> int:
    return int(when.timestamp() * 1000) if when else 0


def _amount_cents(v) -> int:
    """Acepta 125, "125.50", "125,50" o "$125"."""
    try:
        d = Decimal(re.sub(r"[$\s]", "", str(v)).replace(",", ".", 1))
    except InvalidOperation:
        d = Decimal(0)
    if not d.is_finite() or abs(d) > MAX_PESOS or not int(cents(d) * 100):
        raise OrderError(400, "Escribe una cantidad, por ejemplo 125 o 125.50")
    return int(cents(d) * 100)


def _order(conn, order_id) -> dict:
    o = conn.execute("SELECT * FROM orders WHERE id=%s FOR UPDATE", (str(order_id or ""),)).fetchone()
    if not o:
        raise OrderError(404, "No existe ese pedido")
    return o


def _log(conn, actor: str, action: str, order_id: str, detail: str = "") -> None:
    conn.execute("INSERT INTO audit_log (actor, action, entity, entity_id, detail) VALUES (%s,%s,'order',%s,%s)",
                 (actor, action, order_id, detail))


def _movement(conn, actor: str, o: dict, amount: int, movement_id: str | None = None) -> None:
    conn.execute("INSERT INTO movements (id, order_id, folio, amount_cents, actor) VALUES (%s,%s,%s,%s,%s)",
                 (movement_id or _new_id(), o["id"], o["folio"], amount, actor))


def _apply_stock(conn, o: dict, status: str) -> None:
    """El stock queda apartado desde que se crea el pedido; al cancelar se devuelve (y el cupón también)."""
    hold = status != "cancelado"
    if hold == o["stock_deducted"]:
        return
    sign = -1 if hold else 1
    items = conn.execute("SELECT product_id, color, qty FROM order_items WHERE order_id=%s ORDER BY product_id, color",
                         (o["id"],)).fetchall()
    for i in items:
        n = sign * i["qty"]
        conn.execute("UPDATE products SET stock = GREATEST(0, stock + %s) WHERE id=%s AND stock IS NOT NULL", (n, i["product_id"]))
        conn.execute("""UPDATE product_colors SET stock = GREATEST(0, stock + %s)
                        WHERE product_id=%s AND color=%s AND stock IS NOT NULL""", (n, i["product_id"], i["color"]))
    if not hold and o["coupon_code"]:
        conn.execute("UPDATE coupons SET uses = GREATEST(0, uses - 1) WHERE code=%s", (o["coupon_code"],))
    conn.execute("UPDATE orders SET stock_deducted=%s WHERE id=%s", (hold, o["id"]))


def _set_status(conn, actor: str, o: dict, status: str) -> None:
    _apply_stock(conn, o, status)
    conn.execute("""UPDATE orders SET status=%s,
                    delivered_at = CASE WHEN %s THEN COALESCE(delivered_at, now()) ELSE NULL END WHERE id=%s""",
                 (status, status == "entregado", o["id"]))
    _log(conn, actor, "estado", o["id"], f'{o["status"]} -> {status}')


def list_orders(conn, actor: str, body: dict) -> dict:
    rows = conn.execute("""SELECT o.*, EXISTS (SELECT 1 FROM receipts r WHERE r.order_id=o.id) AS receipt
                           FROM orders o ORDER BY o.created_at DESC LIMIT 500""").fetchall()
    stars = {r["order_id"]: {"stars": r["stars"], "comment": r["comment"]} for r in
             conn.execute("SELECT * FROM ratings WHERE order_id = ANY(%s)", ([o["id"] for o in rows],))}
    items: dict[str, list] = {}
    for i in conn.execute("SELECT * FROM order_items WHERE order_id = ANY(%s) ORDER BY id", ([o["id"] for o in rows],)):
        items.setdefault(i["order_id"], []).append(
            {"id": i["product_id"], "sellerId": i["seller_id"], "name": i["name"], "color": i["color"],
             "qty": i["qty"], "price": i["unit_cents"] / 100})
    return {"orders": [{
        "id": o["id"], "folio": o["folio"], "status": o["status"], "plan": o["plan"], "name": o["customer_name"],
        "phone": o["phone"], "email": o["email"] or "", "address": o["address"], "pickup": o["pickup"],
        "carrier": o["carrier"] or "", "shipping": o["shipping_cents"] / 100, "discount": o["discount_cents"] / 100,
        "coupon": o["coupon_code"] or "", "total": o["total_cents"] / 100, "due": o["due_cents"] / 100,
        "paid": o["paid_cents"] / 100, "refunded": o["refunded_cents"] / 100, "createdAt": _ms(o["created_at"]),
        "hasReceipt": o["receipt"], "shipmentId": o["shipment_id"] or "", "trackingNumber": o["tracking_number"] or "",
        "cancelRequested": _ms(o["cancel_requested_at"]), "refundRequested": _ms(o["refund_requested_at"]),
        "refundReason": o["refund_reason"] or "", "rating": stars.get(o["id"]), "items": items.get(o["id"], [])} for o in rows]}


def receipt(conn, actor: str, body: dict) -> dict:
    row = conn.execute("SELECT image FROM receipts WHERE order_id=%s", (str(body.get("orderId") or ""),)).fetchone()
    if not row:
        raise OrderError(404, "Ese pedido no tiene comprobante")
    return {"image": row["image"]}


def pay(conn, actor: str, body: dict) -> dict:
    """Anota dinero recibido (o una corrección en negativo)."""
    amount = _amount_cents(body.get("amount"))
    key = str(body.get("requestId") or "")
    key = key if re.fullmatch(r"[A-Za-z0-9_-]{8,60}", key) else None
    with conn.transaction():
        o = _order(conn, body.get("orderId"))
        if key and conn.execute("SELECT 1 FROM movements WHERE id=%s", (key,)).fetchone():
            return {"ok": True, "already": True, "paid": o["paid_cents"] / 100}      # el mismo envío dos veces
        paid = o["paid_cents"] + amount
        if paid < 0:
            raise OrderError(400, "No puedes restar más de lo que está pagado")
        if amount > 0 and paid > o["total_cents"] + 50 and body.get("force") is not True:
            raise OrderError(409, f'Con esto quedaría pagado ${paid / 100:,.2f} y el total es ${o["total_cents"] / 100:,.2f}.')
        conn.execute("UPDATE orders SET paid_cents=%s WHERE id=%s", (paid, o["id"]))
        _movement(conn, actor, o, amount, key)
        _log(conn, actor, "pago", o["id"], f"{amount / 100:.2f}")
        if o["status"] == "pendiente" and amount > 0 and body.get("ready") is True:
            _set_status(conn, actor, o, "en preparación")
    return {"ok": True, "already": False, "paid": paid / 100}


def status(conn, actor: str, body: dict) -> dict:
    new = body.get("status")
    if new not in STATUSES:
        raise OrderError(400, "Estado inválido")
    with conn.transaction():
        o = _order(conn, body.get("orderId"))
        _set_status(conn, actor, o, new)
    return {"ok": True}


def cash_done(conn, actor: str, body: dict) -> dict:
    with conn.transaction():
        o = _order(conn, body.get("orderId"))
        if not o["pickup"] or o["status"] in ("entregado", "cancelado"):
            raise OrderError(409, "Este pedido no se puede cobrar en efectivo")
        typed = re.sub(r"[^A-Z0-9]", "", str(body.get("code") or "").upper())
        want = "REF" + o["id"][-6:].upper()
        if want not in (typed, "REF" + typed):
            raise OrderError(400, "El código no coincide. Escribe el código que el cliente ve en su pedido (empieza con REF).")
        rest = max(0, o["total_cents"] - o["paid_cents"])
        if rest:
            conn.execute("UPDATE orders SET paid_cents = paid_cents + %s WHERE id=%s", (rest, o["id"]))
            _movement(conn, actor, o, rest)
        _set_status(conn, actor, o, "entregado")
    return {"ok": True}


def refund(conn, actor: str, body: dict) -> dict:
    amount = _amount_cents(body.get("amount"))
    with conn.transaction():
        o = _order(conn, body.get("orderId"))
        if not 0 < amount <= o["paid_cents"]:
            raise OrderError(400, "Escribe una cantidad mayor a 0 y no más de lo que pagó.")
        conn.execute("""UPDATE orders SET paid_cents = paid_cents - %s, refunded_cents = refunded_cents + %s,
                        refund_requested_at = NULL WHERE id=%s""", (amount, amount, o["id"]))
        _movement(conn, actor, o, -amount)
        _log(conn, actor, "reembolso", o["id"], f"{amount / 100:.2f}")
    return {"ok": True}


def dismiss(conn, actor: str, body: dict) -> dict:
    """Rechaza una solicitud del cliente: reembolso o cancelación."""
    column = {"refund": "refund_requested_at", "cancel": "cancel_requested_at"}.get(body.get("what"))
    if not column:
        raise OrderError(400, "Solicitud inválida")
    with conn.transaction():
        o = _order(conn, body.get("orderId"))
        conn.execute(f"UPDATE orders SET {column}=NULL WHERE id=%s", (o["id"],))
        _log(conn, actor, "solicitud rechazada", o["id"], body["what"])
    return {"ok": True}


def remove(conn, actor: str, body: dict) -> dict:
    with conn.transaction():
        o = _order(conn, body.get("orderId"))
        if o["status"] not in ("entregado", "cancelado"):
            _apply_stock(conn, o, "cancelado")
        conn.execute("DELETE FROM firestore_docs WHERE collection='receipts' AND id=%s", (o["id"],))
        conn.execute("DELETE FROM orders WHERE id=%s", (o["id"],))       # el dinero anotado se conserva
        _log(conn, actor, "pedido eliminado", o["id"], o["folio"])
    return {"ok": True}


def movements(conn, actor: str, body: dict) -> dict:
    total = conn.execute("""SELECT COALESCE(SUM(amount_cents) FILTER (WHERE amount_cents > 0), 0) AS income,
                                   COALESCE(SUM(amount_cents) FILTER (WHERE amount_cents < 0), 0) AS out
                            FROM movements""").fetchone()
    rows = conn.execute("SELECT * FROM movements ORDER BY at DESC LIMIT 500").fetchall()
    return {"income": int(total["income"]) / 100, "expenses": -int(total["out"]) / 100,
            "balance": int(total["income"] + total["out"]) / 100,
            "movements": [{"id": m["id"], "orderId": m["order_id"], "folio": m["folio"] or "", "concept": m["concept"] or "",
                           "amount": m["amount_cents"] / 100, "date": _ms(m["at"])} for m in rows]}


def delete_movement(conn, actor: str, body: dict) -> dict:
    with conn.transaction():
        m = conn.execute("DELETE FROM movements WHERE id=%s RETURNING *", (str(body.get("id") or ""),)).fetchone()
        if not m:
            raise OrderError(404, "No existe ese movimiento")
        _log(conn, actor, "movimiento borrado", m["order_id"] or "", f'{m["amount_cents"] / 100:.2f}')
    return {"ok": True}


def custom_list(conn, actor: str, body: dict) -> dict:
    rows = conn.execute("SELECT * FROM custom_requests ORDER BY created_at DESC LIMIT 100")
    return {"custom": [{**{k: r[k] or "" for k in ("id", "folio", "name", "phone", "size", "notes", "image", "status")},
                        "createdAt": _ms(r["created_at"])} for r in rows]}


def custom_done(conn, actor: str, body: dict) -> dict:
    if not conn.execute("UPDATE custom_requests SET status='atendido' WHERE id=%s RETURNING id",
                        (str(body.get("id") or ""),)).fetchone():
        raise OrderError(404, "No existe esa solicitud")
    return {"ok": True}


def custom_delete(conn, actor: str, body: dict) -> dict:
    with conn.transaction():
        row = conn.execute("DELETE FROM custom_requests WHERE id=%s RETURNING folio", (str(body.get("id") or ""),)).fetchone()
        if not row:
            raise OrderError(404, "No existe esa solicitud")
        _log(conn, actor, "personalizado borrado", str(body.get("id")), row["folio"])
    return {"ok": True}


ACTIONS = {"custom": custom_list, "customDone": custom_done, "customDelete": custom_delete,
           "orders": list_orders, "receipt": receipt, "pay": pay, "status": status, "cashdone": cash_done,
           "refund": refund, "dismiss": dismiss, "remove": remove, "movements": movements, "deleteMovement": delete_movement}


def handle(conn, actor: str, body: dict) -> dict:
    name = str(body.get("action"))
    action = ACTIONS.get(name) or admin_catalog.ACTIONS.get(name)
    if not action:
        raise OrderError(400, "Acción inválida")
    return action(conn, actor, body)


def request_refund(conn, order_id: str, reason: str) -> str:
    """Lo pide el cliente cuando su pedido ya salió y no le llega."""
    with conn.transaction():
        o = conn.execute("SELECT status, refund_requested_at FROM orders WHERE id=%s FOR UPDATE", (order_id,)).fetchone()
        if not o:
            return "missing"
        if o["refund_requested_at"]:
            return "requested"
        if o["status"] != "enviado":
            return "not_shipped"
        conn.execute("UPDATE orders SET refund_requested_at=now(), refund_reason=%s WHERE id=%s", (reason, order_id))
    return "requested"
