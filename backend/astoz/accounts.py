"""Acceso de administrador y vendedores. Mismas acciones y respuestas que la tienda actual.

La identidad la confirma Firebase (el mismo inicio de sesión de siempre); los permisos se deciden aquí.
"""
from __future__ import annotations

import json
import math
import re
import secrets
import string
from datetime import datetime, timedelta, timezone

from . import admin_catalog, admin_orders, db, seller_orders, sellers, services, shipping, notices, push, access, chat, follows, moderate
from .pricing import OrderError, User, cents

# Solo estas cuentas, y con el correo verificado, pueden administrar
ADMINS = ("cruzpablojavier552@gmail.com", "mxdinocruz@gmail.com")
PLAN_FEE, WARN_DAYS = 300, 3
MAX_PRODUCTS = 200
# Foto ya reducida por el navegador (mismo límite que la tienda actual)
PHOTO = re.compile(r"data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+")


def signed_in(token, message: str) -> User:
    user = services.user_from_token(token)
    if not user or not user.uid:
        raise OrderError(401, message)
    return user


def require_admin(authorization: str | None) -> str:
    user = services.user_from_token((authorization or "").removeprefix("Bearer ").strip())
    if not user or not user.verified or user.email not in ADMINS:
        raise OrderError(403, "Solo el administrador")
    return user.email


def ms(when: datetime | None) -> int:
    return int(when.timestamp() * 1000) if when else 0


def plan_of(s: dict) -> dict:
    until, now = s["paid_until"], datetime.now(timezone.utc)
    if s["suspended"]:
        state = "suspendida"
    elif not s["accepted"]:
        state = "sin_aceptar"
    elif not until or until <= now:
        state = "vencida"
    else:
        state = "por_vencer" if until - now <= timedelta(days=WARN_DAYS) else "activa"
    left = max(0, -int(-(until - now).total_seconds() // 86400)) if until else 0
    return {"state": state, "paidUntil": ms(until), "amount": PLAN_FEE, "locked": state not in ("activa", "por_vencer"),
            "daysLeft": left, "proofPending": s["proof_pending"], "lastRejection": s["last_rejection"] or ""}


def audit(conn, actor: str, action: str, seller_id: str, detail: str = "") -> None:
    conn.execute("INSERT INTO audit_log (actor, action, entity, entity_id, detail) VALUES (%s,%s,'seller',%s,%s)",
                 (actor, action, seller_id, detail))


def _seller(conn, uid: str, lock: bool = False) -> dict | None:
    return conn.execute("SELECT * FROM sellers WHERE id=%s" + (" FOR UPDATE" if lock else ""), (uid,)).fetchone()


def status(conn, body: dict) -> dict:
    user = services.user_from_token(body.get("idToken"))
    s = _seller(conn, user.uid) if user and user.uid else None
    if not s:
        return {"status": None}
    shown = {"aprobado": "aprobado", "suspendido": "aprobado", "rechazado": "rechazado"}.get(s["status"], "revision")
    return {"status": shown, "storeName": s["name"], "reason": s["reason"] or ""}


def _pickup(s: dict) -> dict | None:
    if not s["pickup_address"]:
        return None
    number = lambda v: float(v) if v is not None else None
    return {"a": s["pickup_address"], "h": s["pickup_hours"] or "", "w": s["pickup_whatsapp"] or "",
            "lat": number(s["pickup_lat"]), "lng": number(s["pickup_lng"])}


def _clean(v, maximum: int) -> str:
    return str(v or "").strip()[:maximum]


def _products(conn, uid: str) -> list[dict]:
    rows = conn.execute("SELECT * FROM products WHERE seller_id=%s ORDER BY created_at DESC", (uid,)).fetchall()
    colors: dict[str, list] = {}
    for c in conn.execute("""SELECT c.* FROM product_colors c JOIN products p ON p.id=c.product_id
                             WHERE p.seller_id=%s ORDER BY c.color""", (uid,)):
        colors.setdefault(c["product_id"], []).append(c)
    out = []
    for p in rows:
        mine = colors.get(p["id"], [])
        by_color = {c["color"]: c["stock"] for c in mine if c["stock"] is not None}
        out.append({"id": p["id"], "name": p["name"], "details": p["details"] or "", "category": p["category"] or "",
                    "price": p["price_cents"] / 100, "wholesalePrice": p["wholesale_cents"] / 100,
                    "stock": p["stock"], "colorStock": by_color or None, "colors": [c["color"] for c in mine],
                    "available": p["available"], "pending": p["pending"], "image": p["image_url"] or "",
                    "sellerId": uid})
    return out


def _number(v) -> float:
    try:
        n = float(v or 0)
    except (TypeError, ValueError):
        return 0.0
    return n if math.isfinite(n) else 0.0


def _whole(v) -> int:
    return min(100000, max(0, math.floor(_number(v))))


def _photo_ok(v) -> bool:
    return isinstance(v, str) and len(v) <= 400000 and bool(PHOTO.fullmatch(v))


def _own_product(conn, uid: str, pid) -> dict:
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,60}", str(pid or "")):
        raise OrderError(400, "Producto inválido")
    row = conn.execute("SELECT * FROM products WHERE id=%s AND seller_id=%s FOR UPDATE", (str(pid), uid)).fetchone()
    if not row:
        raise OrderError(404, "No es tu producto")
    return row


def save_product(conn, uid: str, body: dict, store: str) -> dict:
    name = str(body.get("name") or "").strip()
    price, wholesale = _number(body.get("price")), _number(body.get("wholesalePrice"))
    if not 2 <= len(name) <= 80:
        raise OrderError(400, "Escribe el nombre del sticker.")
    if not 1 <= price <= 100000:
        raise OrderError(400, "Precio inválido.")
    if not 0 <= wholesale <= price:
        raise OrderError(400, "El precio de mayoreo debe ser menor al normal.")
    known = {c.get("name") for c in admin_catalog.settings_of(conn)["colors"]}
    chosen = body.get("colors") if isinstance(body.get("colors"), list) else []
    colors = [c for c in dict.fromkeys(str(c) for c in chosen) if c in known][:24]
    by_color, stock = None, _whole(body.get("stock"))
    if colors and isinstance(body.get("colorStock"), dict):
        by_color = {c: _whole(body["colorStock"].get(c)) for c in colors}
        stock = sum(by_color.values())
    image = body.get("image") if _photo_ok(body.get("image")) else None
    details = str(body.get("details") or "").strip()[:500]
    # La IA revisa antes de abrir la transacción: no se deja la tienda bloqueada mientras responde
    before = _own_product(conn, uid, body["id"]) if body.get("id") else None
    if not before:
        if not image:
            raise OrderError(400, "Sube la foto del sticker.")
        _check_limit(conn, uid)
    category = str(body.get("category") or "").strip()[:24]
    if before and body.get("category") is None:          # si el panel no la manda, se conserva
        category = before["category"] or ""
    known_categories = moderate.categories(conn)
    category = moderate.match(category, known_categories)
    photo = image or (before and before["image_url"])
    changed = not before or (before["pending"] or name != before["name"] or details != (before["details"] or "")
                             or photo != before["image_url"]
                             or (category != (before["category"] or "") and category not in ("", *known_categories)))
    verdict = None
    if changed:
        verdict, proposed = moderate.review(photo, name, details, category, known_categories)
        category = category or proposed
        if verdict == "adulto":
            try:
                push.to_admins(conn, "🚫 Sticker rechazado", f"La revisión automática rechazó «{name}», de {store}.")
            except Exception:
                push.log.warning("Push de rechazo", exc_info=True)
            raise OrderError(422, "No se puede publicar: la imagen o el texto tienen contenido sexual (+18). "
                                  "Si crees que es un error, escríbenos por el chat.")
    values = [name, details, category, int(cents(price) * 100), int(cents(wholesale) * 100),
              body.get("available") is not False, stock]

    with conn.transaction():
        _seller(conn, uid, lock=True)                   # un cambio a la vez por tienda (respeta el límite)
        if body.get("id"):
            old = _own_product(conn, uid, body["id"])
            pid = old["id"]
            was_pending = old["pending"]
            if changed:
                # si mientras revisaba cambió la foto desde otro lado, lo decide el administrador
                pending = verdict != "apto" or (not image and old["image_url"] != photo)
            else:
                pending = name != old["name"] or details != (old["details"] or "") or bool(image and image != old["image_url"]) or old["pending"]
            conn.execute("""UPDATE products SET name=%s, details=%s, category=%s, price_cents=%s, wholesale_cents=%s,
                            available=%s, stock=%s, pending=%s, image_url=%s WHERE id=%s""",
                         (*values, pending, image or old["image_url"], pid))
            conn.execute("DELETE FROM product_colors WHERE product_id=%s", (pid,))
        else:
            _check_limit(conn, uid)
            pid, was_pending = _new_id(), None
            pending = verdict != "apto"
            conn.execute("""INSERT INTO products (name, details, category, price_cents, wholesale_cents, available,
                            stock, pending, image_url, id, seller_id) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                         (*values, pending, image, pid, uid))
        for c in colors:
            conn.execute("INSERT INTO product_colors (product_id, color, stock) VALUES (%s,%s,%s)",
                         (pid, c, by_color[c] if by_color else None))
    # Los seguidores se enteran una sola vez, cuando el sticker ya se ve en la tienda
    if was_pending is False:
        follows.seen(conn, pid)
    elif not pending:
        follows.announce(conn, pid)
    return {"id": pid, "pending": pending}


def _check_limit(conn, uid: str) -> None:
    if conn.execute("SELECT count(*) AS n FROM products WHERE seller_id=%s", (uid,)).fetchone()["n"] >= MAX_PRODUCTS:
        raise OrderError(409, "Llegaste al límite de productos.")


def delete_product(conn, uid: str, body: dict) -> dict:
    with conn.transaction():
        pid = _own_product(conn, uid, body.get("id"))["id"]
        conn.execute("UPDATE order_items SET product_id=NULL WHERE product_id=%s", (pid,))  # el pedido se conserva
        conn.execute("DELETE FROM products WHERE id=%s", (pid,))
    return {"ok": True}


def _new_id() -> str:
    return "".join(secrets.choice(string.ascii_letters + string.digits) for _ in range(20))


def send_proof(conn, uid: str, body: dict) -> dict:
    """El vendedor manda la foto de su pago; queda por revisar y no se puede mandar otra mientras."""
    with conn.transaction():
        s = _seller(conn, uid, lock=True)
        if s["proof_pending"]:
            raise OrderError(409, "Ya tienes un comprobante en revisión.")
        if not _photo_ok(body.get("image")):
            raise OrderError(400, "La foto del comprobante es inválida o muy pesada.")
        conn.execute("INSERT INTO fee_payments (id, seller_id, amount_cents, reference, image) VALUES (%s,%s,%s,%s,%s)",
                     (_new_id(), uid, PLAN_FEE * 100, _clean(body.get("reference"), 60), body["image"]))
        conn.execute("UPDATE sellers SET accepted=TRUE, suspended=FALSE, status='aprobado', proof_pending=TRUE WHERE id=%s", (uid,))
    return {"ok": True}


def add_month(conn, uid: str) -> datetime:
    """Suma 30 días desde hoy o desde donde termine lo ya pagado."""
    return conn.execute(
        """UPDATE sellers SET paid_until=GREATEST(now(), COALESCE(paid_until, now())) + interval '30 days',
                  accepted=TRUE, suspended=FALSE, status='aprobado', proof_pending=FALSE, last_rejection=NULL
           WHERE id=%s RETURNING paid_until""", (uid,)).fetchone()["paid_until"]


def pending_payments(conn) -> dict:
    rows = conn.execute("""SELECT f.*, s.name FROM fee_payments f JOIN sellers s ON s.id=f.seller_id
                           WHERE f.status='pendiente' ORDER BY f.created_at DESC""")
    return {"payments": [{"id": r["id"], "uid": r["seller_id"], "storeName": r["name"], "amount": r["amount_cents"] / 100,
                          "reference": r["reference"] or "", "image": r["image"] or "", "status": r["status"],
                          "createdAt": ms(r["created_at"])} for r in rows]}


def decide_payment(conn, actor: str, body: dict) -> dict:
    decision, reason = body.get("decision"), _clean(body.get("reason"), 300)
    with conn.transaction():
        # FOR UPDATE: dos clics (o dos administradores) no suman dos meses
        pay = conn.execute("SELECT * FROM fee_payments WHERE id=%s FOR UPDATE", (str(body.get("paymentId") or ""),)).fetchone()
        if not pay or pay["status"] != "pendiente":
            raise OrderError(404, "Pago no disponible")
        if decision not in ("aprobado", "rechazado"):
            raise OrderError(400, "Decisión inválida")
        if decision == "rechazado" and not reason:
            raise OrderError(400, "Escribe el motivo del rechazo")
        conn.execute("UPDATE fee_payments SET status=%s, reason=%s, decided_at=now() WHERE id=%s",
                     (decision, reason if decision == "rechazado" else None, pay["id"]))
        uid, out = pay["seller_id"], {"ok": True}
        if decision == "aprobado":
            until = add_month(conn, uid)
            out["until"] = ms(until)
        else:
            conn.execute("UPDATE sellers SET proof_pending=FALSE, last_rejection=%s WHERE id=%s", (reason, uid))
        audit(conn, actor, f"comprobante {decision}", uid, reason)
    if decision == "aprobado":
        paid_mail(conn, uid, until)
    else:
        notices.seller(conn, uid, "No pudimos validar tu comprobante",
                       f"No pudimos validar tu comprobante de pago.\n\nMotivo: {reason}\n\nPuedes enviar otro desde tu panel:\nhttps://astoz.online/vendedor-panel.html")
    return out


def remind(conn, s: dict) -> None:
    """Un correo cuando la cuota está por vencer y otro cuando vence; nunca se repiten."""
    p = plan_of(s)
    column = {"por_vencer": "reminded_for", "vencida": "expired_for"}.get(p["state"])
    if not column or not s["paid_until"] or not conn.execute(f"UPDATE sellers SET {column}=%s WHERE id=%s AND {column} IS DISTINCT FROM %s RETURNING id",
                                      (p["paidUntil"], s["id"], p["paidUntil"])).fetchone():
        return
    day = s["paid_until"].strftime("%d/%m/%Y")
    if column == "reminded_for":
        notices.seller(conn, s["id"], "Tu cuota mensual de ASTOZ vence pronto",
                       f"Tu cuota mensual de ${PLAN_FEE} por usar la plataforma vence el {day} (faltan {p['daysLeft']} día(s)).\n\n"
                       "Paga desde tu panel para que tu cuenta siga abierta:\nhttps://astoz.online/vendedor-panel.html\n\n"
                       "Si no se paga, tu cuenta se cierra temporalmente y tus stickers se ocultan hasta que pagues.\n\nASTOZ")
    else:
        notices.seller(conn, s["id"], "Tu cuenta de ASTOZ está en pausa",
                       f"Tu cuota mensual de ${PLAN_FEE} venció y tu cuenta está cerrada temporalmente. Tus stickers están ocultos.\n\n"
                       "Paga desde tu panel para reabrirla:\nhttps://astoz.online/vendedor-panel.html\n\nASTOZ")


def paid_mail(conn, uid: str, until: datetime) -> None:
    notices.seller(conn, uid, "Recibimos tu pago · cuenta activa",
                   f"Recibimos tu pago de ${PLAN_FEE}. Tu cuenta está activa hasta el {until.strftime('%d/%m/%Y')}.\n\nGracias por vender en ASTOZ.")


def panel(conn, body: dict) -> dict:
    """Panel del vendedor: cada quien ve y cambia solo lo suyo (el uid sale del inicio de sesión)."""
    user = signed_in(body.get("idToken"), "Entra con tu correo y contraseña.")
    s = _seller(conn, user.uid)
    if not s or s["status"] not in ("aprobado", "suspendido"):
        raise OrderError(403, "Tu registro todavía no está aprobado.")
    action, plan, uid = body.get("action"), plan_of(s), user.uid
    if action == "bioOptions":
        return {"challenge": access.new_challenge()}
    if action == "bioSave":
        return access.save_key(conn, uid, body)
    if action == "bioOff":
        access.remove_keys(conn, uid)
        return {"ok": True}
    if action == "chat":                             # el chat sigue abierto aunque la cuenta esté en pausa
        return chat.open(conn, uid, "v")
    if action == "chatSend":
        return chat.send(conn, uid, "v", body.get("text"), s["name"])
    if action == "chatUnread":
        return {"unread": chat.unread(conn, uid)}

    if action == "me":
        remind(conn, s)
        return {"storeName": s["name"], "commission": 0, "plan": plan, "cash": s["accepts_cash"],
                "hasLoc": bool(s["pickup_address"]), "categories": moderate.categories(conn)}
    if action == "plan":
        store = admin_catalog.settings_of(conn)
        return {"plan": plan, "bank": {k: store[k] for k in ("beneficiary", "bank", "clabe")},
                "concept": f'CUOTA {s["name"]}'[:40]}
    if action == "planAccept":
        conn.execute("UPDATE sellers SET accepted=TRUE, suspended=FALSE, status='aprobado' WHERE id=%s", (uid,))
        return {"ok": True}
    if action == "planReject":
        conn.execute("UPDATE sellers SET suspended=TRUE, status='suspendido' WHERE id=%s", (uid,))
        return {"ok": True}
    if action == "planProof":                       # se puede pagar aunque la cuenta esté en pausa
        return send_proof(conn, uid, body)
    if plan["locked"]:
        raise OrderError(402, "Tu cuenta está en pausa por la cuota mensual. Paga para reactivarla.")
    if action == "products":
        return {"products": _products(conn, uid)}
    if action == "save":
        return save_product(conn, uid, body, s["name"])
    if action == "delete":
        return delete_product(conn, uid, body)
    if action == "pushOn":
        if not push.valid(body.get("subscription")):
            raise OrderError(400, "Suscripción no válida")
        push.subscribe(conn, body["subscription"], seller=uid)
        return {"ok": True}
    if action == "pushOff":
        push.remove_seller(conn, body.get("endpoint"), uid)
        return {"ok": True}
    if action == "orders":
        shipping.sync_delivered(conn, uid)
        return {**seller_orders.list_orders(conn, uid), "followers": follows.count(conn, s["name"]),
                "boxes": shipping.boxes(conn), "deposit": sellers.pending_deposit(conn, uid)}
    if action == "depositAsk":
        return sellers.ask_deposit(conn, uid, s["name"])
    if action == "cashdone":
        return seller_orders.cash_done(conn, uid, body)
    if action == "ship":
        return seller_orders.ship(conn, uid, body)
    if action == "guide":
        return shipping.seller_guide(conn, s, body)
    if action == "refresh":
        return shipping.seller_refresh(conn, s, body)
    if action == "pickup":
        if not body.get("save"):
            return {"pickup": _pickup(s), "cash": s["accepts_cash"]}
        address, hours = _clean(body.get("address"), 150), _clean(body.get("hours"), 80)
        phone = re.sub(r"\D", "", _clean(body.get("whatsapp"), 20))[-10:]
        try:
            lat, lng = float(body.get("lat")), float(body.get("lng"))
        except (TypeError, ValueError):
            lat = lng = float("nan")
        if len(address) < 5:
            raise OrderError(400, "Escribe la dirección de tu local.")
        if not (abs(lat) <= 90 and abs(lng) <= 180) or (lat == 0 and lng == 0):
            raise OrderError(400, "Marca la ubicación de tu local: usa “Usar mi ubicación” o pega las coordenadas de Google Maps.")
        if phone and len(phone) != 10:
            raise OrderError(400, "El WhatsApp debe tener 10 dígitos.")
        conn.execute("""UPDATE sellers SET pickup_name=name, pickup_address=%s, pickup_hours=%s, pickup_whatsapp=%s,
                        pickup_lat=%s, pickup_lng=%s WHERE id=%s""", (address, hours, phone, lat, lng, uid))
        return {"pickup": {"a": address, "h": hours, "w": phone, "lat": lat, "lng": lng}}
    if action == "profile":
        if not body.get("save"):
            return {"origin": s["origin"]}
        o = {k: _clean(body.get(k), n) for k, n in
             (("name", 60), ("phone", 20), ("zip", 5), ("state", 60), ("city", 60), ("neighborhood", 60), ("street", 45))}
        o["phone"] = re.sub(r"\D", "", o["phone"])[-10:]      # los límites de largo son los de la paquetería
        if not re.fullmatch(r"\d{5}", o["zip"]):
            raise OrderError(400, "El código postal debe tener 5 dígitos.")
        if len(o["phone"]) != 10:
            raise OrderError(400, "El teléfono debe tener 10 dígitos.")
        if len(o["name"]) < 2 or len(o["street"]) < 3 or not (o["state"] and o["city"] and o["neighborhood"]):
            raise OrderError(400, "Completa nombre, calle, colonia, ciudad y estado.")
        conn.execute("UPDATE sellers SET origin=%s WHERE id=%s", (json.dumps(o), uid))
        return {"origin": o}
    raise OrderError(400, "Esa función todavía no está en el servidor nuevo")


def admin(conn, body: dict, authorization: str | None) -> dict:
    actor = require_admin(authorization)
    action = body.get("action")
    if handler := sellers.ACTIONS.get(str(action)):
        return handler(conn, actor, body, authorization)
    if action == "list":
        vendors = []
        for s in conn.execute("SELECT * FROM sellers WHERE deleted_at IS NULL ORDER BY created_at DESC"):
            approved = s["status"] in ("aprobado", "suspendido")
            p = plan_of(s)
            vendors.append({
                "id": s["id"], "storeName": s["name"], "email": s["email"] or "",
                "status": "aprobado" if approved else "rechazado" if s["status"] == "rechazado" else "revision",
                "clabeLast4": s["clabe_last4"], "exception": s["is_exception"], "cashPickup": s["accepts_cash"],
                "hasLoc": bool(s["pickup_address"]), "createdAt": ms(s["created_at"]),
                "plan": {k: p[k] for k in ("state", "paidUntil", "proofPending")} if approved else None})
        requests = conn.execute("""SELECT count(*) AS n FROM deposit_requests d JOIN sellers s ON s.id=d.seller_id
                                   WHERE d.status='pendiente' AND s.deleted_at IS NULL""").fetchone()["n"]
        return {"vendors": vendors, "depositRequests": requests, "pendingPayments": sum(1 for v in vendors if v["plan"] and v["plan"]["proofPending"])}
    if action == "chatList":
        return {"chats": chat.list_all(conn)}
    if action in ("chat", "chatSend"):
        row = conn.execute("SELECT name FROM sellers WHERE id=%s", (str(body.get("id") or ""),)).fetchone()
        if not row:
            raise OrderError(404, "No existe ese registro")
        uid = str(body["id"])
        return chat.open(conn, uid, "a") if action == "chat" else chat.send(conn, uid, "a", body.get("text"), row["name"])
    if action == "categorize":
        return moderate.categorize(conn)
    if action == "payments":
        return pending_payments(conn)
    if action == "payDecide":
        return decide_payment(conn, actor, body)
    if action == "pendingProducts":
        rows = conn.execute("""SELECT p.id, p.name, p.price_cents, p.image_url, s.name AS seller FROM products p
                               JOIN sellers s ON s.id=p.seller_id WHERE p.pending ORDER BY p.created_at""").fetchall()
        return {"products": [{"id": r["id"], "name": r["name"], "price": r["price_cents"] / 100,
                              "image": r["image_url"] or "", "seller": r["seller"]} for r in rows]}
    if action == "approveProduct":
        pid = str(body.get("id") or "")
        with conn.transaction():
            # se aprueba lo que el administrador vio: si cambió el nombre mientras tanto, se vuelve a revisar
            done = conn.execute("UPDATE products SET pending=FALSE WHERE id=%s AND pending AND name=%s RETURNING id",
                                (pid, str(body.get("name") or ""))).fetchone()
            if not done:
                raise OrderError(409, "El producto cambió o ya no está pendiente. Vuelve a abrir la lista.")
            conn.execute("INSERT INTO audit_log (actor, action, entity, entity_id, detail) VALUES (%s,'aprobado','product',%s,%s)",
                         (actor, pid, str(body.get("name"))))
        follows.announce(conn, pid)
        return {"ok": True}
    if action not in ("decide", "grant", "cash"):
        raise OrderError(400, "Esa función todavía no está en el servidor nuevo")

    uid = str(body.get("id") or "")
    if not re.fullmatch(r"[A-Za-z0-9]{10,40}", uid):
        raise OrderError(400, "Vendedor inválido")
    with conn.transaction():
        s = _seller(conn, uid, lock=True)
        if not s or s["deleted_at"]:
            raise OrderError(404, "No existe ese registro")
        if action == "decide":
            decision = body.get("decision")
            if decision not in ("aprobado", "rechazado"):
                raise OrderError(400, "Decisión inválida")
            reason = _clean(body.get("reason"), 300) if decision == "rechazado" else ""
            if decision == "rechazado" and not reason:
                raise OrderError(400, "Escribe el motivo del rechazo")
            new = "suspendido" if decision == "aprobado" and s["suspended"] else decision   # aprobar no quita una suspensión
            conn.execute("UPDATE sellers SET status=%s, reason=%s WHERE id=%s", (new, reason, uid))
            audit(conn, actor, decision, uid, reason)
        if action != "decide" and s["status"] not in ("aprobado", "suspendido"):
            raise OrderError(400, "El vendedor no está aprobado")
        if action == "cash":
            on = body.get("on") is True
            conn.execute("UPDATE sellers SET accepts_cash=%s WHERE id=%s", (on, uid))
            audit(conn, actor, "efectivo", uid, "sí" if on else "no")
            return {"ok": True}
        if action == "grant":
            until = add_month(conn, uid)
            conn.execute("""INSERT INTO fee_payments (id, seller_id, amount_cents, status, manual, decided_at)
                            VALUES (%s,%s,%s,'aprobado',TRUE,now())""", (_new_id(), uid, PLAN_FEE * 100))
            audit(conn, actor, "mes de cuota", uid)
    if action == "grant":
        paid_mail(conn, uid, until)
        return {"ok": True, "until": ms(until)}
    if decision == "aprobado":
        notices.seller(conn, uid, "Tu registro como vendedor fue aprobado",
                       "Tu registro como vendedor en ASTOZ fue aprobado. Para activar tu tienda entra a tu panel, acepta la cuota mensual "
                       f"de ${PLAN_FEE} por usar la plataforma y envía tu comprobante de pago:\nhttps://astoz.online/vendedor-panel.html\n\nGracias por unirte a ASTOZ.")
    else:
        notices.seller(conn, uid, "Tu registro como vendedor no fue aprobado",
                       f"Tu registro como vendedor no pudo aprobarse.\n\nMotivo: {reason}\n\nPuedes volver a enviar tu registro corrigiendo estos datos desde la tienda.")
    return {"ok": True}


def handle(kind: str, body: dict, authorization: str | None) -> dict:
    with db.connect() as conn:
        db.upgrade(conn)
        if kind == "vendorSubmit":
            return sellers.submit(conn, services.user_from_token(body.get("idToken")), body)
        if kind == "vendorStatus":
            return status(conn, body)
        if kind == "vendorPanel":
            return panel(conn, body)
        if kind == "storeAdmin":
            return admin_orders.handle(conn, require_admin(authorization), body)
        return admin(conn, body, authorization)
