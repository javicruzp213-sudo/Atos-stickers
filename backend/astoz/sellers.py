"""Registro de vendedores y lo que el administrador hace con ellos: documentos, pausa, depósitos y reportes."""
from __future__ import annotations

import json
import math
import re
import secrets
import string
import unicodedata
from datetime import date, datetime, timedelta, timezone

import httpx

from . import services, vault
from . import notices, push
from .pricing import OrderError, cents

CURP = re.compile(r"[A-Z][AEIOUX][A-Z]{2}(\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])[HMX][A-Z]{2}[B-DF-HJ-NP-TV-Z]{3}[A-Z0-9]\d")
PHOTO = re.compile(r"data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+")
REQUIRED = ("selfie", "ineFront", "ineBack")
EXTRA = ("selfieR", "selfieL", "selfieU", "selfieD")        # verificación facial guiada; opcionales
PAID = ["en preparación", "enviado", "entregado"]


def _photo(v) -> bool:
    return isinstance(v, str) and len(v) <= 400000 and bool(PHOTO.fullmatch(v))


def _plain(name: str) -> str:
    """Nombre sin acentos, mayúsculas ni signos, para que no haya dos tiendas que se confundan."""
    text = unicodedata.normalize("NFD", name).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", " ", text).strip()


def _ms(when) -> int:
    return int(when.timestamp() * 1000) if when else 0


def submit(conn, user, body: dict) -> dict:
    if not user or not user.uid:
        raise OrderError(401, "Crea tu cuenta o entra para registrarte.")
    key = vault.key()
    if not key:
        raise OrderError(503, "El registro de vendedores todavía no está activo.")
    store = str(body.get("storeName") or "").strip()
    full = str(body.get("fullName") or "").strip()
    curp = str(body.get("curp") or "").strip().upper()
    clabe = re.sub(r"\s", "", str(body.get("clabe") or ""))
    birth = str(body.get("birth") or "")
    if not (2 <= len(store) <= 60 and 5 <= len(full) <= 100):
        raise OrderError(400, "Revisa el nombre de tu tienda y tu nombre completo.")
    try:
        born = date.fromisoformat(birth) if re.fullmatch(r"\d{4}-\d{2}-\d{2}", birth) else None
    except ValueError:
        born = None
    today = date.today()
    age = today.year - born.year - ((today.month, today.day) < (born.month, born.day)) if born else 0
    if not 18 <= age <= 100:
        raise OrderError(400, "Debes ser mayor de edad (fecha de nacimiento inválida).")
    m = CURP.fullmatch(curp)
    if not m or m.groups() != (birth[2:4], birth[5:7], birth[8:10]):
        raise OrderError(400, "La CURP no es válida o no coincide con tu fecha de nacimiento.")
    from .admin_catalog import clabe_ok
    if not clabe_ok(clabe):
        raise OrderError(400, "La CLABE interbancaria no es válida (son 18 dígitos).")
    if not all(_photo(body.get(k)) for k in REQUIRED):
        raise OrderError(400, "Faltan fotos o son muy pesadas (selfie, INE frente y reverso).")
    if not all(body.get(k) in (None, "") or _photo(body.get(k)) for k in EXTRA):
        raise OrderError(400, "Alguna foto de la verificación facial es inválida o muy pesada.")
    if body.get("consent") is not True:
        raise OrderError(400, "Debes aceptar el aviso de privacidad.")
    if _plain(store) in ("astoz", "atos"):
        raise OrderError(409, "Ese nombre de tienda no está disponible. Elige otro.")

    with conn.transaction():
        conn.execute("SELECT pg_advisory_xact_lock(742002)")          # dos registros a la vez no repiten nombre
        others = conn.execute("SELECT name FROM sellers WHERE id<>%s AND status<>'rechazado'", (user.uid,))
        if any(_plain(r["name"]) == _plain(store) for r in others):
            raise OrderError(409, "Ya existe una tienda con ese nombre. Elige otro.")
        old = conn.execute("SELECT status FROM sellers WHERE id=%s FOR UPDATE", (user.uid,)).fetchone()
        if old and old["status"] != "rechazado":
            raise OrderError(409, "Ya tienes un registro en revisión o aprobado.")
        sealed = vault.encrypt(json.dumps({"fullName": full, "birth": birth, "curp": curp, "clabe": clabe}), key)
        conn.execute("""INSERT INTO sellers (id, name, status, email, clabe_last4, data_enc, reason)
                        VALUES (%s,%s,'pendiente',%s,%s,%s,'')
                        ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, status='pendiente', email=EXCLUDED.email,
                          clabe_last4=EXCLUDED.clabe_last4, data_enc=EXCLUDED.data_enc, reason='', deleted_at=NULL""",
                     (user.uid, store, user.email, clabe[-4:], sealed))
        conn.execute("DELETE FROM seller_documents WHERE seller_id=%s", (user.uid,))
        for kind in REQUIRED + EXTRA:
            if body.get(kind):
                conn.execute("INSERT INTO seller_documents (seller_id, kind, photo_enc) VALUES (%s,%s,%s)",
                             (user.uid, kind, vault.encrypt(body[kind], key)))
    return {"status": "revision"}


# ---- administrador ----
def _seller(conn, body: dict, lock: bool = False) -> dict:
    uid = str(body.get("id") or "")
    if not re.fullmatch(r"[A-Za-z0-9]{10,40}", uid):
        raise OrderError(400, "Vendedor inválido")
    s = conn.execute("SELECT * FROM sellers WHERE id=%s AND deleted_at IS NULL" + (" FOR UPDATE" if lock else ""), (uid,)).fetchone()
    if not s:
        raise OrderError(404, "No existe ese registro")
    return s


def _log(conn, actor: str, action: str, uid: str, detail: str = "") -> None:
    conn.execute("INSERT INTO audit_log (actor, action, entity, entity_id, detail) VALUES (%s,%s,'seller',%s,%s)",
                 (actor, action, uid, detail))


def _from_store(uid: str, authorization: str) -> dict:
    """Los registros viejos están cifrados con la clave de la tienda actual: se le piden a ella."""
    try:
        r = httpx.post(services.STORE_API + "/api/order/create", timeout=30, headers={"Authorization": authorization},
                       json={"kind": "vendorAdmin", "action": "view", "id": uid})
        r.raise_for_status()
        return r.json()
    except (httpx.HTTPError, ValueError):
        raise OrderError(503, "No se pudieron abrir los documentos. Ábrelos desde el panel actual.")


def view(conn, actor: str, body: dict, authorization: str) -> dict:
    s = _seller(conn, body)
    key = vault.key()
    data = {"fullName": "(acceso por excepción: aún sin registro completo)", "birth": "", "curp": "", "clabe": ""}
    photos = dict.fromkeys(REQUIRED + EXTRA, "")
    readable = True
    if s["data_enc"]:
        opened = vault.decrypt(s["data_enc"], key) if key else None
        readable = opened is not None
        if readable:
            data = json.loads(opened)
            for d in conn.execute("SELECT kind, photo_enc FROM seller_documents WHERE seller_id=%s", (s["id"],)):
                photos[d["kind"]] = vault.decrypt(d["photo_enc"], key) or ""
    if not readable:
        old = _from_store(s["id"], authorization)
        data = {k: old.get(k, "") for k in data}
        photos.update({k: v for k, v in (old.get("photos") or {}).items() if k in photos})
    _log(conn, actor, "documentos vistos", s["id"])
    from .accounts import plan_of
    return {"id": s["id"], "storeName": s["name"], "email": s["email"] or "", "reason": s["reason"] or "",
            "status": {"pendiente": "revision", "suspendido": "aprobado"}.get(s["status"], s["status"]),
            "plan": plan_of(s), **data, "photos": photos}


def pause(conn, actor: str, body: dict, authorization: str) -> dict:
    paused = body.get("action") == "pause"
    with conn.transaction():
        s = _seller(conn, body, lock=True)
        if s["status"] not in ("aprobado", "suspendido"):
            raise OrderError(400, "El vendedor no está aprobado")
        conn.execute("UPDATE sellers SET suspended=%s, accepted=TRUE, status=%s WHERE id=%s",
                     (paused, "suspendido" if paused else "aprobado", s["id"]))
        _log(conn, actor, "pausado" if paused else "reactivado", s["id"])
    return {"ok": True}


def purge(conn, actor: str, body: dict, authorization: str) -> dict:
    """Borra documentos y datos personales. Pedidos y dinero se conservan; sus productos quedan ocultos."""
    with conn.transaction():
        s = _seller(conn, body, lock=True)
        conn.execute("DELETE FROM seller_documents WHERE seller_id=%s", (s["id"],))
        conn.execute("""DELETE FROM firestore_docs WHERE (collection='vendors' AND id=%s)
                        OR (collection='vendorDocs' AND data->>'uid'=%s AND data->>'photo' IS NOT NULL)""", (s["id"], s["id"]))
        conn.execute("UPDATE products SET available=FALSE WHERE seller_id=%s", (s["id"],))
        conn.execute("""UPDATE sellers SET status='rechazado', reason='Registro eliminado', deleted_at=now(), email=NULL,
                        clabe_last4=NULL, data_enc=NULL, origin=NULL, pickup_name=NULL, pickup_address=NULL, pickup_hours=NULL,
                        pickup_whatsapp=NULL, pickup_lat=NULL, pickup_lng=NULL, accepts_cash=FALSE WHERE id=%s""", (s["id"],))
        _log(conn, actor, "registro eliminado", s["id"], s["name"])
    return {"ok": True}


def _finance(conn) -> tuple[dict, list, list, list]:
    """Ventas, saldo por depositar y cuotas cobradas. Todo en centavos hasta el final."""
    from .accounts import PLAN_FEE, plan_of
    month_ago = datetime.now(timezone.utc) - timedelta(days=30)
    month = lambda t: t.astimezone(timezone.utc).strftime("%Y-%m")
    keys = ("products", "pending", "orders", "sales", "sales30", "net", "paid")
    by, tot, months = {}, dict.fromkeys(("vendors", "activas", "porVencer", "vencidas", "revision", "rechazados", "sales", "sales30",
                                         "orders", "pendingProducts", "products", "net", "fees", "fees30", "payouts", "payouts30"), 0), {}
    bucket = lambda t: months.setdefault(month(t), {"sales": 0, "fees": 0, "payouts": 0})

    for s in conn.execute("SELECT * FROM sellers WHERE deleted_at IS NULL").fetchall():
        status = {"pendiente": "revision", "suspendido": "aprobado"}.get(s["status"], s["status"])
        plan = plan_of(s)["state"] if status == "aprobado" else ""
        by[s["id"]] = {"id": s["id"], "storeName": s["name"], "email": s["email"] or "", "status": status,
                       "exception": s["is_exception"], "createdAt": _ms(s["created_at"]), "plan": plan,
                       "paidUntil": _ms(s["paid_until"]), **dict.fromkeys(keys, 0)}
        if status == "revision":
            tot["revision"] += 1
        elif status == "rechazado":
            tot["rechazados"] += 1
        else:
            tot["vendors"] += 1
            tot["activas" if plan == "activa" else "porVencer" if plan == "por_vencer" else "vencidas"] += 1

    for p in conn.execute("SELECT seller_id, pending FROM products WHERE seller_id IS NOT NULL"):
        if v := by.get(p["seller_id"]):
            v["products"] += 1
            v["pending"] += p["pending"]
            tot["products"] += 1
            tot["pendingProducts"] += p["pending"]

    orders = {o["id"]: o for o in conn.execute("SELECT * FROM orders WHERE status = ANY(%s)", (PAID,))}
    items: dict[str, list] = {}
    for i in conn.execute("SELECT * FROM order_items WHERE order_id = ANY(%s)", (list(orders),)):
        items.setdefault(i["order_id"], []).append(i)
    for oid, lines in items.items():
        o, total, mine = orders[oid], sum(i["unit_cents"] * i["qty"] for i in lines), {}
        for i in lines:
            if i["seller_id"] in by:
                mine[i["seller_id"]] = mine.get(i["seller_id"], 0) + i["unit_cents"] * i["qty"]
        for uid, amount in mine.items():
            v, sh = by[uid], (o["vendor_ship"] or {}).get(uid) or {}
            guide = 0 if sh.get("buying") else round(float(sh.get("cost") or 0) * 100)
            ship = o["shipping_cents"] * amount / total if total else 0
            v["sales"] += amount
            tot["sales"] += amount
            v["orders"] += 1
            tot["orders"] += 1
            if not o["pickup"]:          # el efectivo del local lo cobra el vendedor: no se le deposita
                v["net"] += amount + ship - guide
                tot["net"] += amount + ship - guide
            if o["created_at"] >= month_ago:
                v["sales30"] += amount
                tot["sales30"] += amount
            bucket(o["created_at"])["sales"] += amount

    fees, payouts = [], []
    for f in conn.execute("""SELECT f.*, s.name FROM fee_payments f JOIN sellers s ON s.id=f.seller_id
                             WHERE f.status='aprobado' ORDER BY f.decided_at DESC NULLS LAST"""):
        amount, at = f["amount_cents"] or PLAN_FEE * 100, f["decided_at"]
        tot["fees"] += amount
        if at:
            tot["fees30"] += amount if at >= month_ago else 0
            bucket(at)["fees"] += amount
        fees.append({"id": f["id"], "storeName": f["name"], "amount": amount / 100, "at": _ms(at),
                     "manual": f["manual"], "reference": f["reference"] or ""})
    for p in conn.execute("SELECT * FROM payouts ORDER BY created_at DESC"):
        tot["payouts"] += p["amount_cents"]
        tot["payouts30"] += p["amount_cents"] if p["created_at"] >= month_ago else 0
        if v := by.get(p["seller_id"]):
            v["paid"] += p["amount_cents"]
        bucket(p["created_at"])["payouts"] += p["amount_cents"]
        payouts.append(_payout(p))

    pesos = lambda c: round(c) / 100
    for v in by.values():
        v["balance"] = pesos(v["net"] - v["paid"])
        for k in ("sales", "sales30", "net", "paid"):
            v[k] = pesos(v[k])
    totals = {k: pesos(tot[k]) if k in ("sales", "sales30", "net", "fees", "fees30", "payouts", "payouts30") else tot[k] for k in tot}
    totals["expectedMonthly"] = (tot["activas"] + tot["porVencer"]) * PLAN_FEE
    totals["pendingPayout"] = round(sum(max(0, v["balance"]) for v in by.values()), 2)
    summary = {"totals": totals, "vendors": sorted(by.values(), key=lambda v: v["sales"], reverse=True),
               "months": [{"month": m, **{k: pesos(x) for k, x in v.items()}} for m, v in sorted(months.items())[-12:]]}
    return summary, fees, payouts, list(by)


def _payout(p: dict) -> dict:
    return {"id": p["id"], "uid": p["seller_id"], "storeName": p["store_name"] or "", "amount": p["amount_cents"] / 100,
            "reference": p["reference"] or "", "note": p["note"] or "", "createdAt": _ms(p["created_at"]), "at": _ms(p["created_at"])}


def stats(conn, actor: str, body: dict, authorization: str) -> dict:
    summary, fees, payouts, _ = _finance(conn)
    if body.get("action") == "export":
        summary |= {"fees": fees, "payoutRows": payouts}
        if body.get("sensitive"):
            key, rows, unreadable = vault.key(), [], []
            for s in conn.execute("SELECT * FROM sellers WHERE data_enc IS NOT NULL AND deleted_at IS NULL").fetchall():
                opened = vault.decrypt(s["data_enc"], key) if key else None
                if opened is None:
                    unreadable.append(s["name"])
                else:
                    rows.append({"id": s["id"], "storeName": s["name"], "email": s["email"] or "", **json.loads(opened)})
            summary |= {"sensitive": rows, "unreadable": unreadable}
            _log(conn, actor, "exportó datos sensibles", "", str(len(rows)))
    return summary


def payout_list(conn, actor: str, body: dict, authorization: str) -> dict:
    uid = str(body.get("id") or "")
    rows = conn.execute("SELECT * FROM payouts WHERE %s='' OR seller_id=%s ORDER BY created_at DESC LIMIT 300", (uid, uid))
    return {"payouts": [_payout(p) for p in rows]}


def pending_deposit(conn, uid: str) -> dict | None:
    r = conn.execute("SELECT * FROM deposit_requests WHERE seller_id=%s AND status='pendiente'", (uid,)).fetchone()
    return {"amount": r["amount_cents"] / 100, "at": _ms(r["created_at"])} if r else None


def ask_deposit(conn, uid: str, store: str) -> dict:
    """El monto lo calcula el servidor, no el navegador."""
    with conn.transaction():
        _seller(conn, {"id": uid}, lock=True)
        me = next((v for v in _finance(conn)[0]["vendors"] if v["id"] == uid), None)
        if not me or me["balance"] < 0.01:
            raise OrderError(400, "No tienes saldo pendiente por depositar.")
        amount_cents = int(round(me["balance"] * 100))
        old = pending_deposit(conn, uid)
        conn.execute("""INSERT INTO deposit_requests (seller_id, store_name, amount_cents) VALUES (%s,%s,%s)
                        ON CONFLICT (seller_id) DO UPDATE SET store_name=EXCLUDED.store_name,
                        amount_cents=EXCLUDED.amount_cents, status='pendiente', created_at=now()""", (uid, store, amount_cents))
    if not old or round(old["amount"] * 100) != amount_cents:      # pedirlo dos veces no avisa dos veces
        _notify(push.to_admins, conn, "💰 Solicitud de depósito", f"{store} pide el depósito de ${amount_cents / 100:.2f}.",
                "/admin.html#depositos")
    return {"deposit": pending_deposit(conn, uid)}


def _notify(send, *args) -> None:
    """Un aviso que falla no debe tumbar la operación ya guardada."""
    try:
        send(*args)
    except Exception:
        push.log.warning("Push de depósito", exc_info=True)


def deposits(conn, actor: str, body: dict, authorization: str) -> dict:
    rows = conn.execute("""SELECT d.* FROM deposit_requests d JOIN sellers s ON s.id=d.seller_id
                           WHERE d.status='pendiente' AND s.deleted_at IS NULL ORDER BY d.created_at""")
    return {"deposits": [{"uid": r["seller_id"], "storeName": r["store_name"] or "", "amount": r["amount_cents"] / 100,
                          "status": r["status"], "createdAt": _ms(r["created_at"])} for r in rows]}


def deposit_dismiss(conn, actor: str, body: dict, authorization: str) -> dict:
    with conn.transaction():
        s = _seller(conn, body, lock=True)
        conn.execute("UPDATE deposit_requests SET status='descartada' WHERE seller_id=%s AND status='pendiente'", (s["id"],))
        _log(conn, actor, "solicitud de depósito descartada", s["id"], "")
    return {"ok": True}


def payout(conn, actor: str, body: dict, authorization: str) -> dict:
    try:
        amount = float(body.get("amount"))
    except (TypeError, ValueError):
        amount = 0.0
    if not (math.isfinite(amount) and 0 < amount <= 1000000):
        raise OrderError(400, "Escribe un monto válido")
    amount_cents = int(cents(amount) * 100)
    with conn.transaction():
        s = _seller(conn, body, lock=True)                  # dos clics no depositan dos veces el mismo saldo
        me = next(v for v in _finance(conn)[0]["vendors"] if v["id"] == s["id"])
        if amount_cents <= 0 or amount_cents > round(me["balance"] * 100) + 1:
            raise OrderError(400, f'El monto supera lo pendiente por dispersar ({me["balance"]:.2f})')
        pid = "".join(secrets.choice(string.ascii_letters + string.digits) for _ in range(20))
        conn.execute("INSERT INTO payouts (id, seller_id, store_name, amount_cents, reference, note) VALUES (%s,%s,%s,%s,%s,%s)",
                     (pid, s["id"], s["name"], amount_cents, str(body.get("reference") or "").strip()[:60],
                      str(body.get("note") or "").strip()[:200]))
        conn.execute("UPDATE deposit_requests SET status='atendida' WHERE seller_id=%s AND status='pendiente'", (s["id"],))
        _log(conn, actor, "depósito", s["id"], f"{amount_cents / 100:.2f}")
    ref = str(body.get("reference") or "").strip()[:60]
    _notify(push.to_seller, conn, s["id"], "💰 Depósito enviado",
            f"ASTOZ te depositó ${amount_cents / 100:.2f}.{f' Referencia: {ref}.' if ref else ''}")
    notices.seller(conn, s["id"], "Te depositamos tus ventas",
                   f"ASTOZ registró un depósito a tu cuenta por ${amount_cents / 100:.2f} MXN{f' (referencia {ref})' if ref else ''}.\n\n"
                   "Puedes ver el detalle en la sección Ganancias de tu panel:\nhttps://astoz.online/vendedor-panel.html\n\nASTOZ")
    return {"ok": True, "balance": round(me["balance"] - amount_cents / 100, 2)}


ACTIONS = {"view": view, "pause": pause, "resume": pause, "purge": purge, "stats": stats, "export": stats,
           "payouts": payout_list, "payout": payout, "deposits": deposits, "depositDismiss": deposit_dismiss}
