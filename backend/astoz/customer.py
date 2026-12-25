"""Lo que hace el cliente después de pedir: mandar su comprobante y ver cómo va."""
from __future__ import annotations

import re
import secrets
import string

from .orders import load_coupon
from .pricing import OrderError, User, coupon_ok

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


def my_coupons(conn, user: User | None) -> list[dict]:
    """Cupones asignados a la cuenta que inició sesión (solo con el correo verificado)."""
    if not user or not user.verified:
        return []
    codes = conn.execute("SELECT code FROM coupons WHERE lower(email)=%s", (user.email.lower(),)).fetchall()
    good = [c for c in (load_coupon(conn, r["code"]) for r in codes) if coupon_ok(c)]
    return [{"code": c.code, "percent": float(c.percent)} for c in sorted(good, key=lambda c: c.percent, reverse=True)]


def custom_request(conn, body: dict) -> dict:
    """Sticker personalizado: foto, medidas y WhatsApp; queda en el panel."""
    image = body.get("image")
    if not (isinstance(image, str) and len(image) <= 950000 and image.startswith("data:image/jpeg;") and PHOTO.fullmatch(image)):
        raise OrderError(400, "La imagen no es válida o es muy pesada")
    size, name, phone = (str(body.get(k) or "").strip() for k in ("size", "name", "phone"))
    if not (0 < len(size) <= 40 and 0 < len(name) <= 80 and re.fullmatch(r"[0-9 +]{10,16}", phone)):
        raise OrderError(400, "Faltan datos de tu solicitud")
    rid = "".join(secrets.choice(string.ascii_letters + string.digits) for _ in range(20))
    folio = "PERS" + rid[:5].upper()
    conn.execute("INSERT INTO custom_requests (id, folio, name, phone, size, notes, image) VALUES (%s,%s,%s,%s,%s,%s,%s)",
                 (rid, folio, name, phone, size, str(body.get("notes") or "").strip()[:400], image))
    return {"id": rid, "folio": folio}


def rate(conn, order_id: str, stars, comment) -> dict:
    if type(stars) is not int or not 1 <= stars <= 5:
        raise OrderError(400, "Elige de 1 a 5 estrellas")
    o = conn.execute("SELECT status FROM orders WHERE id=%s", (order_id,)).fetchone()
    if not o:
        raise OrderError(404, "No encontramos ese pedido")
    # "enviado" también: la paquetería puede haberlo entregado antes de que cambie el estado
    if o["status"] not in ("enviado", "entregado"):
        raise OrderError(409, "Podrás calificar cuando recibas tu pedido")
    saved = conn.execute("""INSERT INTO ratings (order_id, stars, comment) VALUES (%s,%s,%s)
                            ON CONFLICT DO NOTHING RETURNING order_id""",
                         (order_id, stars, str(comment or "").strip()[:500])).fetchone()
    if not saved:
        raise OrderError(409, "Este pedido ya está calificado")
    return {"ok": True}


def reviews(conn) -> dict:
    """Reseñas públicas: solo calificación y comentario, sin datos del cliente."""
    total = conn.execute("SELECT count(*) AS n, round(avg(stars), 1) AS a FROM ratings").fetchone()
    recent = conn.execute("""SELECT stars, comment FROM ratings WHERE stars >= 4 AND length(trim(comment)) >= 3
                             ORDER BY created_at DESC LIMIT 30""")
    return {"count": total["n"], "average": float(total["a"] or 0),
            "recent": [{"stars": r["stars"], "comment": r["comment"].strip()[:200]} for r in recent]}
