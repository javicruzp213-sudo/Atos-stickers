"""Qué se avisa y a quién: correo y notificación según la etapa del pedido, una sola vez cada uno.
Se llama después de guardar el cambio. Un aviso que falla se registra y nunca deshace la operación."""
from __future__ import annotations

import functools
import logging

from . import mail, push

log = logging.getLogger("astoz")
SITE = "https://astoz.online"
MAPS = "https://www.google.com/maps/search/?api=1&query="


def quiet(fn):
    @functools.wraps(fn)
    def run(*args, **kw):
        try:
            return fn(*args, **kw)
        except Exception:
            log.warning("Aviso %s", fn.__name__, exc_info=True)
            return False
    return run


def _money(cents: int) -> str:
    return f"${cents / 100:,.2f}".replace(",", "")


def _claim(conn, order_id: str, key: str) -> bool:
    """Se aparta antes de enviar para que dos peticiones no manden lo mismo."""
    return bool(conn.execute("UPDATE orders SET notified = notified || jsonb_build_object(%s::text, true) "
                             "WHERE id=%s AND NOT notified ? %s RETURNING id", (key, order_id, key)).fetchone())


def _release(conn, order_id: str, key: str) -> None:
    conn.execute("UPDATE orders SET notified = notified - %s::text WHERE id=%s", (key, order_id))


def _stage(o: dict, forced: str | None) -> str | None:
    if forced and o["status"] == "enviado":
        return forced
    if o["status"] == "en preparación":
        return "preparacion"
    if o["status"] == "enviado":
        return "enviado" if o["tracking_number"] else None
    return "entregado" if o["status"] == "entregado" else None


def _guide(o: dict) -> str:
    if not o["tracking_number"]:
        return ""
    url = f'\nRastreo: {o["tracking_url"]}' if o["tracking_url"] else ""
    return f'\nPaquetería: {o["carrier"] or ""}\nGuía: {o["tracking_number"]}{url}'


def _draft(o: dict, stage: str) -> tuple[str, str]:
    pk, loc = o["pickup"], o["pickup_info"] or {}
    review = ("¿Cómo te fue? Califica tu compra con estrellas en Mis compras, nos ayuda mucho:\n"
              f"{SITE}/#compras")
    if stage == "preparacion" and pk:
        where = (f'\nDirección: {loc["a"]}' if loc.get("a") else "") + (f'\nHorario: {loc["h"]}' if loc.get("h") else "")
        subject, body = "Tu pedido está listo para recoger", (
            f'Ya puedes pasar por tus stickers a {loc.get("s") or "ASTOZ"} y pagar en efectivo.{where}\n'
            f'Ubicación: {MAPS}{loc.get("lat", 20.677945)},{loc.get("lng", -87.127097)}')
    elif stage == "preparacion":
        rest = o["total_cents"] - o["paid_cents"]
        subject, body = "Estamos preparando tu pedido", "Recibimos tu pago y ya estamos preparando tus stickers." + (
            f"\nSaldo pendiente: {_money(rest)}" if rest > 1 else "")
    elif stage == "enviado":
        subject, body = "Tu guía de envío está lista", f"Ya registramos el envío de tus stickers.{_guide(o)}"
    elif stage == "reparto":
        subject, body = "Tu pedido está en reparto", f"La paquetería ya lo lleva a tu domicilio.{_guide(o)}"
    elif pk:
        subject, body = "Gracias por tu compra", f"Entregamos tu pedido en el local. ¡Que disfrutes tus stickers!\n\n{review}"
    else:
        subject, body = "Tu pedido fue entregado", f"La paquetería reporta que tu pedido ya fue entregado. ¡Que disfrutes tus stickers!\n\n{review}"
    return (f'{subject} · {o["folio"]}', f'Hola {o["customer_name"]},\n\n{body}\n\n'
            f'Ve el estado de tu pedido aquí (sin cuenta): {SITE}/?pedido={o["id"]}\n\nGracias por comprar en ASTOZ.')


def _push_text(o: dict, stage: str) -> tuple[str, str]:
    f, pk, loc = o["folio"], o["pickup"], o["pickup_info"] or {}
    if stage == "preparacion":
        return (("🛍️ Tu pedido está listo", f'Ya puedes recoger el pedido {f} en {loc.get("s") or "ASTOZ"} y pagar en efectivo.') if pk
                else ("📦 Estamos preparando tu pedido", f"Recibimos tu pago. Ya preparamos los stickers del pedido {f}."))
    if stage == "enviado":
        guide = f' Guía: {o["tracking_number"]}.' if o["tracking_number"] else ""
        return "🏷️ Tu guía está lista", f"Registramos el envío del pedido {f}.{guide}"
    if stage == "reparto":
        return "🚚 Tu pedido va en camino", f"La paquetería lleva el pedido {f} a tu domicilio."
    return (("💚 ¡Gracias por tu compra!", f"Entregamos el pedido {f}. Cuéntanos cómo te fue en Mis compras.") if pk
            else ("✅ Tu pedido fue entregado", f"El pedido {f} ya llegó. Cuéntanos cómo te fue en Mis compras."))


def _sellers(conn, order_id: str) -> list[tuple[str, dict, str]]:
    """(uid, vendedor, renglones de sus productos) de cada tienda del pedido."""
    out: dict[str, list] = {}
    for i in conn.execute("SELECT * FROM order_items WHERE order_id=%s AND seller_id IS NOT NULL ORDER BY id", (order_id,)):
        color = f' ({i["color"]})' if i["color"] else ""
        out.setdefault(i["seller_id"], []).append(f'• {i["qty"]} × {i["name"]}{color}')
    return [(uid, conn.execute("SELECT name, email FROM sellers WHERE id=%s", (uid,)).fetchone(), "\n".join(lines))
            for uid, lines in out.items()]


def _order(conn, order_id: str) -> dict | None:
    return conn.execute("SELECT * FROM orders WHERE id=%s", (order_id,)).fetchone()


def _vendor_paid(conn, o: dict) -> None:
    key = "vendor_preparacion"
    if o["status"] != "en preparación" or not _claim(conn, o["id"], key):
        return
    sellers = _sellers(conn, o["id"])
    try:
        for _, v, lines in sellers:
            if v and v["email"]:
                mail.send(v["email"], f'Nuevo pedido pagado · {o["folio"]}',
                          f'Hola {v["name"]},\n\nTienes un pedido con pago confirmado:\n\n{lines}\n\nEntra a tu panel para generar '
                          f"la guía de envío (se hace en un toque):\n{SITE}/vendedor-panel.html\n\nASTOZ", "vendedor")
    except Exception:
        _release(conn, o["id"], key)
        raise
    for uid, _, _ in sellers:
        push.to_seller(conn, uid, "📦 Nuevo pedido por enviar", f'El pedido {o["folio"]} ya está pagado. Genera la guía en tu panel.')


@quiet
def vendor_cash(conn, order_id: str) -> None:
    """Pedido en efectivo: el vendedor se entera al momento porque el cliente va a su local."""
    o = _order(conn, order_id)
    if not o or not o["pickup"]:
        return
    sellers = _sellers(conn, order_id)
    if not sellers or not _claim(conn, order_id, "vendor_cash"):
        return
    for uid, v, lines in sellers:
        push.to_seller(conn, uid, "💵 Nuevo pedido en efectivo", f'{o["customer_name"]} pasará a tu local. Pedido {o["folio"]}.')
        if v and v["email"]:
            quiet(mail.send)(v["email"], f'Pedido en efectivo · {o["folio"]}',
                             f'Hola {v["name"]},\n\nUn cliente pidió y va a pagar en efectivo en tu local:\n\n{lines}\n\n'
                             f'Total a cobrar: {_money(o["total_cents"])}\n\nCuando llegue, pídele su código de pedido (empieza con REF). '
                             f'Escríbelo en tu panel, en Pedidos, y toca "Cobrar y entregar".\n\nEntra a tu panel: {SITE}/panel\n\nASTOZ')


@quiet
def order(conn, order_id: str, forced: str | None = None) -> bool:
    """Manda lo que corresponda a la etapa actual. Devuelve True si salió el correo al cliente."""
    o = _order(conn, order_id)
    if not o:
        return False
    quiet(_vendor_paid)(conn, o)
    stage = _stage(o, forced)
    if not stage:
        return False
    if _claim(conn, order_id, "push_" + stage):
        push.to_customer(conn, order_id, *_push_text(o, stage))
        if stage == "reparto":
            push.to_admins(conn, "🚚 Pedido en reparto", f'El pedido {o["folio"]} de {o["customer_name"]} va en camino.')
        elif stage == "entregado":
            push.to_admins(conn, "✅ Pedido entregado", f'{o["customer_name"]} ya recibió el pedido {o["folio"]}.')
    if not o["email"] or not _claim(conn, order_id, stage):
        return False
    try:
        mail.send(o["email"], *_draft(o, stage), stage)
        return True
    except Exception:
        _release(conn, order_id, stage)
        raise


@quiet
def store_event(conn, event: str, order_id: str) -> None:
    """Aviso al dueño por un pedido o comprobante nuevo (una sola vez cada uno)."""
    o = _order(conn, order_id)
    if not o or o["status"] != "pendiente":
        return
    if event == "receipt" and not conn.execute("SELECT 1 FROM receipts WHERE order_id=%s", (order_id,)).fetchone():
        return
    if not _claim(conn, order_id, "admin_" + event):
        return
    total = _money(o["total_cents"])
    if event == "receipt":
        push.to_admins(conn, "🧾 Comprobante recibido", f'{o["customer_name"]} envió su comprobante de pago por {total}. Revísalo.')
    else:
        push.to_admins(conn, "🛒 Nuevo pedido", f'{o["customer_name"]} hizo un pedido por {total}.')


@quiet
def admins(conn, title: str, body: str) -> None:
    push.to_admins(conn, title, body)


@quiet
def seller(conn, uid: str, subject: str, body: str) -> None:
    """Correo a un vendedor. body va sin el saludo."""
    v = conn.execute("SELECT name, email FROM sellers WHERE id=%s", (uid,)).fetchone()
    if v and v["email"]:
        mail.send(v["email"], subject, f'Hola {v["name"]},\n\n{body}')
