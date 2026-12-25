"""Lo que hace el cliente después de pedir: mandar su comprobante y ver cómo va."""
from __future__ import annotations

import re

from .pricing import OrderError

PHOTO = re.compile(r"data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+")


def send_receipt(conn, order_id: str, image) -> dict:
    if not (isinstance(image, str) and len(image) < 900000 and PHOTO.fullmatch(image)):
        raise OrderError(400, "La foto del comprobante es inválida o muy pesada.")
    with conn.transaction():
        o = conn.execute("SELECT status, pickup FROM orders WHERE id=%s FOR UPDATE", (order_id,)).fetchone()
        if not o:
            raise OrderError(404, "No encontramos ese pedido")
        if o["pickup"] or o["status"] == "cancelado":
            raise OrderError(409, "Este pedido no necesita comprobante")
        # no se reemplaza: quien tenga el enlace del pedido no puede cambiar un comprobante ya enviado
        saved = conn.execute("INSERT INTO receipts (order_id, image) VALUES (%s,%s) ON CONFLICT DO NOTHING RETURNING order_id",
                             (order_id, image)).fetchone()
        if not saved:
            raise OrderError(409, "Ya recibimos tu comprobante. Si fue un error, escríbenos por WhatsApp.")
        conn.execute("UPDATE orders SET receipt_sent_at=now() WHERE id=%s", (order_id,))
    return {"ok": True}


def order_status(conn, order_id: str) -> dict:
    """Solo lo necesario para seguir el pedido: sin nombre, teléfono ni dirección."""
    o = conn.execute("SELECT * FROM orders WHERE id=%s", (order_id,)).fetchone()
    if not o:
        raise OrderError(404, "No encontramos ese pedido")
    return {"status": o["status"], "folio": o["folio"], "pickup": o["pickup"], "pickupLoc": o["pickup_info"],
            "trackingNumber": o["tracking_number"] or "", "trackingUrl": o["tracking_url"] or "",
            "carrier": o["carrier"] or "", "receipt": o["receipt_sent_at"] is not None,
            "deliveredAt": int(o["delivered_at"].timestamp() * 1000) if o["delivered_at"] else None}
