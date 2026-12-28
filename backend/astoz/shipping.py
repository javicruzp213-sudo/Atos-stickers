"""Guías de Skydropx: compra, recuperación del PDF y rastreo. Comprar una guía gasta saldo real:
nunca se reintenta sola y, una vez pagada, su identificador no se pierde aunque algo falle después."""
from __future__ import annotations

import logging
import os
import re
import time
from decimal import Decimal

import httpx
from psycopg.types.json import Jsonb

from . import notices, seller_orders, services
from .pricing import OrderError, cents

log = logging.getLogger("astoz")
ADMIN_KEY = "_astoz"                       # la guía de la tienda, junto a las de los vendedores
BUY_LOCK_MS = 120_000
STEPS = {"created": 2, "picked_up": 3, "in_transit": 4, "last_mile": 4, "delivered": 5}
LABELS = {"created": "Guía creada", "picked_up": "Recolectado", "in_transit": "En camino", "last_mile": "En reparto",
          "delivered": "Entregado", "exception": "Con incidencia", "canceled": "Cancelado"}
CARRIERS = ("estafeta", "fedex", "dhl", "redpack", "99minutos", "paquetexpress", "jtexpress", "ups", "ampm")


def boxes(conn) -> list[dict]:
    """La misma lista de cajas para cotizar y para comprar la guía."""
    rows = conn.execute("SELECT * FROM boxes ORDER BY max_pieces").fetchall()
    return [{"name": b["name"], "maxPieces": b["max_pieces"], **{k: float(b[k]) for k in ("length", "width", "height", "weight")}}
            for b in rows] or services.DEFAULT_PACKAGES


def extract(s: dict) -> dict:
    """Guía, rastreo y PDF desde cualquiera de las formas en que responde Skydropx."""
    attrs = (s.get("data") or {}).get("attributes") or s
    included = [x for x in s.get("included") or [] if isinstance(x, dict)]
    a = lambda x: (x or {}).get("attributes") or {}
    pkg = a(next((x for x in included if x.get("type") in ("package", "packages") or a(x).get("label_url") or a(x).get("tracking_number")), None))
    lbl = a(next((x for x in included if x.get("type") == "label" or a(x).get("url")), None))
    flat = (attrs.get("packages") or s.get("packages") or [{}])[0] or {}
    first = lambda *v: next((x for x in v if x), "")
    return {
        "trackingNumber": first(pkg.get("tracking_number"), flat.get("tracking_number"), attrs.get("master_tracking_number"), attrs.get("tracking_number")),
        "labelUrl": first(pkg.get("label_url"), lbl.get("label_url"), lbl.get("url"), flat.get("label_url"), attrs.get("label_url")),
        "trackingUrl": first(pkg.get("tracking_url_provider"), flat.get("tracking_url_provider"), attrs.get("tracking_url_provider")),
        "carrier": first(attrs.get("carrier_name"), attrs.get("provider_display_name"), attrs.get("provider")),
        "cost": float(attrs.get("total") or attrs.get("amount_local") or 0),
    }


def lookup_zip(zip_code: str) -> dict:
    try:
        p = httpx.get(f"https://api.zippopotam.us/mx/{zip_code}", timeout=3).json()["places"][0]
        return {"state": p["state"], "city": p["place name"], "neighborhood": p["place name"]}
    except (httpx.HTTPError, KeyError, IndexError, ValueError):
        return {}


def split_street(address: str) -> tuple[str, str]:
    """Skydropx admite 45 caracteres en la calle; lo que sobra pasa a la referencia."""
    street = re.sub(r"(,[^,]*){3},\s*CP\s*\d{5}\s*$", "", str(address or ""), flags=re.I)
    street = re.sub(r"\s+", " ", street).strip()
    if len(street) <= 45:
        return street, ""
    space = street.rfind(" ", 0, 46)
    cut = space if space > 20 else 45
    return street[:cut].strip(), street[cut:].strip()


def _phone(v) -> str:
    return re.sub(r"\D", "", str(v or ""))[-10:]


def buy_label(order: dict, box: dict, origin: dict | None = None) -> dict:
    """order: name, phone, address, email, carrier, total. origin: dirección del vendedor (o la de la tienda)."""
    env, o = os.environ, origin or {}
    raw = str(order.get("address") or "").strip()
    found = re.search(r"\b(\d{5})\b", str(order.get("zip") or raw))
    if not found:
        raise OrderError(400, "Código postal de destino inválido o faltante")
    zip_to = found.group(1)
    info = lookup_zip(zip_to) if not (order.get("state") and order.get("city")) else {}
    place = lambda k, default: str(order.get(k) or info.get(k) or default)[:60]
    street, rest = split_street(order.get("street") or raw or "Domicilio conocido")
    frm = {"country_code": "MX", "postal_code": str(o.get("zip") or env.get("ORIGIN_CP") or "86400"),
           "area_level1": o.get("state") or env.get("ORIGIN_STATE") or "Tabasco",
           "area_level2": o.get("city") or env.get("ORIGIN_CITY") or "Huimanguillo",
           "area_level3": o.get("neighborhood") or env.get("ORIGIN_NEIGHBORHOOD") or "Centro"}
    to = {"country_code": "MX", "postal_code": zip_to, "area_level1": place("state", "Tabasco"),
          "area_level2": place("city", "Centro"), "area_level3": place("neighborhood", "Centro")}
    parcel = {k: float(box.get(k) or d) for k, d in (("length", 23), ("width", 16), ("height", 2), ("weight", 0.3))}

    try:
        quote = services._skydropx("POST", "/api/v1/quotations", json={"quotation": {"address_from": frm, "address_to": to, "parcels": [parcel]}})
        for _ in range(7):
            if quote.get("is_completed"):
                break
            time.sleep(1)
            quote = services._skydropx("GET", f'/api/v1/quotations/{quote["id"]}')
    except (httpx.HTTPError, KeyError, ValueError):
        raise OrderError(502, "No se pudo cotizar la guía")
    rates = sorted((r for r in quote.get("rates") or [] if r.get("success") and float(r.get("total") or 0) > 0), key=lambda r: float(r["total"]))
    if not rates:
        raise OrderError(400, f"Sin tarifas disponibles para el CP {zip_to}")
    wanted = str(order.get("carrier") or "").lower()
    if wanted and "gratis" not in wanted and "económica" not in wanted:
        rates = [r for r in rates if wanted in str(r.get("provider_display_name") or r.get("provider_name") or "").lower()] or rates
    chosen = rates[0]

    body = {"shipment": {
        "rate_id": chosen["id"], "printing_format": "standard",
        "address_from": {**frm, "street1": str(o.get("street") or env.get("ORIGIN_STREET") or "Calle Principal 1")[:45],
                         "name": o.get("name") or env.get("ORIGIN_NAME") or "ASTOZ Stickers", "company": "ASTOZ",
                         "phone": _phone(o.get("phone") or env.get("ORIGIN_PHONE") or "9170000000"),
                         "email": env.get("ORIGIN_EMAIL") or "cruzpablojavier552@gmail.com",
                         "reference": "Vendedor ASTOZ" if o.get("name") else "Tienda ASTOZ"},
        "address_to": {**to, "street1": street, "name": str(order.get("name") or "Cliente ASTOZ")[:60], "company": "Particular",
                       "phone": _phone(order.get("phone")) or "9990000000", "email": order.get("email") or "cliente@astoz.mx",
                       "reference": rest[:30] or "Entrega domicilio"},
        "packages": [{"package_number": "1", "package_protected": False,
                      "declared_value": max(10, round(float(order.get("total") or 100))),
                      "consignment_note": "53131600", "package_type": "4G"}]}}
    try:
        shipment = services._skydropx("POST", "/api/v1/shipments", json=body)
    except httpx.HTTPStatusError:
        raise OrderError(502, "Skydropx no generó la guía. Revisa el saldo y los datos de envío.")
    except (httpx.HTTPError, KeyError, ValueError):
        raise OrderError(502, "Skydropx no respondió. Antes de reintentar, revisa en Skydropx si la guía se creó.")

    shipment_id = shipment.get("id") or (shipment.get("data") or {}).get("id") or ""
    got = extract(shipment)
    try:                                   # la guía ya está pagada: un fallo aquí no debe perderla
        for _ in range(8):
            if not shipment_id or (got["labelUrl"] and got["trackingNumber"]):
                break
            time.sleep(1.2)
            got = extract(services._skydropx("GET", f"/api/v1/shipments/{shipment_id}"))
    except Exception:
        log.warning("Guía %s creada; el PDF se recupera después", shipment_id, exc_info=True)
    return {"shipmentId": shipment_id, "trackingNumber": got["trackingNumber"], "labelUrl": got["labelUrl"],
            "trackingUrl": got["trackingUrl"], "cost": float(chosen.get("total") or got["cost"] or 0),
            "carrier": chosen.get("provider_display_name") or chosen.get("provider_name") or got["carrier"] or order.get("carrier") or ""}


def _save(conn, order_id: str, key: str, value: dict | None) -> None:
    """Escribe (o quita) la guía de una sola tienda sin pisar las de las demás."""
    if value is None:
        conn.execute("UPDATE orders SET vendor_ship = vendor_ship - %s::text WHERE id=%s", (key, order_id))
    else:
        conn.execute("UPDATE orders SET vendor_ship = vendor_ship || %s WHERE id=%s", (Jsonb({key: value}), order_id))


def _lock(conn, order: dict, key: str) -> None:
    cur = order["vendor_ship"].get(key)
    now = int(time.time() * 1000)
    if cur and (not cur.get("buying") or now - cur.get("at", 0) < BUY_LOCK_MS):
        raise OrderError(409, "Ya se está generando la guía. Espera un momento." if cur.get("buying") else "Este pedido ya tiene guía.")
    _save(conn, order["id"], key, {"buying": True, "at": now})


def _record(r: dict) -> dict:
    return {"carrier": r["carrier"], "tracking": r["trackingNumber"], "trackingUrl": r["trackingUrl"], "labelUrl": r["labelUrl"],
            "shipmentId": r["shipmentId"], "cost": r["cost"], "auto": True, "at": int(time.time() * 1000)}


def seller_guide(conn, seller: dict, body: dict) -> dict:
    uid, origin = seller["id"], seller["origin"]
    if not origin:
        raise OrderError(400, "Primero captura tu dirección de envío (pestaña Mi envío).")
    with conn.transaction():               # se aparta antes de gastar: dos toques no compran dos guías
        o = seller_orders._mine(conn, uid, body.get("orderId"))
        if o["status"] not in seller_orders.PAID:
            raise OrderError(404, seller_orders.UNAVAILABLE)
        if o["pickup"]:
            raise OrderError(409, "Este pedido lo recoge el cliente en el local: no lleva guía.")
        _lock(conn, o, uid)
    try:
        mine = conn.execute("SELECT qty, unit_cents FROM order_items WHERE order_id=%s AND seller_id=%s", (o["id"], uid)).fetchall()
        qty, all_boxes = sum(i["qty"] for i in mine), boxes(conn)
        box = next((b for b in all_boxes if b["name"] == body.get("box")), None) \
            or next((b for b in all_boxes if qty <= b["maxPieces"]), all_boxes[-1])
        r = buy_label({"name": o["customer_name"], "phone": o["phone"], "address": o["address"], "email": o["email"],
                       "carrier": o["carrier"], "total": sum(i["qty"] * i["unit_cents"] for i in mine) / 100}, box, origin)
    except Exception:
        _save(conn, o["id"], uid, None)
        raise
    rec = _record(r)
    with conn.transaction():
        _save(conn, o["id"], uid, rec)
        seller_orders.after_ship(conn, o["id"])
    notices.order(conn, o["id"])
    return {"ok": True, "cost": r["cost"], "ship": {k: rec[k] for k in ("carrier", "tracking", "trackingUrl", "labelUrl", "auto")}}


def seller_refresh(conn, seller: dict, body: dict) -> dict:
    """Vuelve a pedir el PDF y el rastreo de una guía ya comprada (no vuelve a cobrar)."""
    uid = seller["id"]
    with conn.transaction():
        o = seller_orders._mine(conn, uid, body.get("orderId"))
    cur = o["vendor_ship"].get(uid) or {}
    if not cur.get("shipmentId"):
        raise OrderError(404, "Pedido sin guía")
    try:
        got = extract(services._skydropx("GET", f'/api/v1/shipments/{cur["shipmentId"]}'))
    except httpx.HTTPStatusError as e:
        if e.response.status_code != 404:
            raise OrderError(502, "No se pudo consultar la guía")
        with conn.transaction():           # ya no existe en Skydropx: se libera para generar otra
            _save(conn, o["id"], uid, None)
            if o["status"] == "enviado" and not o["shipment_id"]:
                conn.execute("UPDATE orders SET status='en preparación' WHERE id=%s", (o["id"],))
        return {"ok": True, "ready": False, "reset": True}
    except (httpx.HTTPError, KeyError, ValueError):
        raise OrderError(502, "No se pudo consultar la guía")
    rec = {**cur, "tracking": got["trackingNumber"] or cur.get("tracking") or "",
           "labelUrl": got["labelUrl"] or cur.get("labelUrl") or "", "trackingUrl": got["trackingUrl"] or cur.get("trackingUrl") or ""}
    with conn.transaction():
        _save(conn, o["id"], uid, rec)
        seller_orders.after_ship(conn, o["id"])
    notices.order(conn, o["id"])
    return {"ok": True, "ready": bool(rec["tracking"] and rec["labelUrl"])}


def admin_label(conn, actor: str, body: dict) -> dict:
    """Botón de guía del administrador. Con shipmentId solo recupera el PDF; el pedido se lee de la base."""
    if existing := str(body.get("shipmentId") or ""):
        if not re.fullmatch(r"[A-Za-z0-9-]{4,60}", existing):
            raise OrderError(400, "Guía no válida")
        try:
            return {"shipmentId": existing, **extract(services._skydropx("GET", f"/api/v1/shipments/{existing}"))}
        except (httpx.HTTPError, KeyError, ValueError):
            raise OrderError(502, "No se pudo consultar la guía")
    sent = body.get("order") if isinstance(body.get("order"), dict) else {}
    with conn.transaction():
        o = conn.execute("SELECT * FROM orders WHERE id=%s FOR UPDATE", (str(sent.get("id") or ""),)).fetchone()
        if not o:
            raise OrderError(404, "No existe ese pedido")
        if o["status"] not in seller_orders.PAID:
            raise OrderError(409, "El pedido todavía no está pagado.")
        if o["pickup"]:
            raise OrderError(409, "Este pedido lo recoge el cliente en el local: no lleva guía.")
        if o["shipment_id"]:
            raise OrderError(409, "Este pedido ya tiene guía.")
        _lock(conn, o, ADMIN_KEY)
    try:
        qty = conn.execute("SELECT COALESCE(sum(qty),0) AS n FROM order_items WHERE order_id=%s", (o["id"],)).fetchone()["n"]
        all_boxes = boxes(conn)
        wanted = (body.get("box") or {}).get("name") if isinstance(body.get("box"), dict) else None
        box = next((b for b in all_boxes if b["name"] == wanted), None) or next((b for b in all_boxes if qty <= b["maxPieces"]), all_boxes[-1])
        zip_to = str(sent.get("zip") or "")   # el admin puede corregir el código postal
        r = buy_label({"name": o["customer_name"], "phone": o["phone"], "address": o["address"], "email": o["email"],
                       "carrier": o["carrier"], "total": float(cents(Decimal(o["total_cents"]) / 100)),
                       "zip": zip_to if re.fullmatch(r"\d{5}", zip_to) else ""}, box)
    except Exception:
        _save(conn, o["id"], ADMIN_KEY, None)
        raise
    with conn.transaction():
        _save(conn, o["id"], ADMIN_KEY, _record(r))
        conn.execute("""UPDATE orders SET status='enviado', shipment_id=%s, tracking_number=%s, label_url=%s, tracking_url=%s,
                        carrier=%s, shipped_at=now() WHERE id=%s""",
                     (r["shipmentId"] or None, r["trackingNumber"], r["labelUrl"], r["trackingUrl"], r["carrier"], o["id"]))
        conn.execute("INSERT INTO audit_log (actor, action, entity, entity_id, detail) VALUES (%s,'guía comprada','order',%s,%s)",
                     (actor, o["id"], f'{r["cost"]:.2f}'))
    notices.order(conn, o["id"])
    return r


def track(tracking: str, carrier: str) -> dict:
    s = str(carrier).lower().strip()
    name = next((c for c in CARRIERS if c[:2] != "jt" and c.replace("minutos", "") in s), None) \
        or ("jtexpress" if "j&t" in s or "jt" in s else re.sub(r"\s+", "_", s))
    try:
        data = services._skydropx("GET", "/api/v1/shipments/tracking", params={"tracking_number": tracking, "carrier_name": name})
    except httpx.HTTPStatusError as e:     # 404 = guía recién creada, todavía sin movimientos
        if e.response.status_code != 404:
            raise OrderError(502, "No se pudo consultar la guía")
        data = {}
    except (httpx.HTTPError, KeyError, ValueError):
        raise OrderError(502, "No se pudo consultar la guía")
    events = sorted((e.get("attributes") or e for e in data.get("data") or []),
                    key=lambda e: str(e.get("date") or e.get("created_at") or ""), reverse=True)
    if not events:
        return {"step": 2, "status_label": "Guía creada", "last_event": "En espera de recolección por la paquetería"}
    last = events[0]
    status = last.get("status")
    return {"step": STEPS.get(status, 3), "status_label": LABELS.get(status, status), "date": last.get("date") or last.get("created_at"),
            "last_event": " · ".join(x for x in (last.get("event_description") or last.get("description"), last.get("location")) if x)}


def check_delivery(conn, order: dict) -> None:
    """Pregunta a la paquetería: si ya llegó lo marca entregado; si va en reparto, avisa."""
    state = track(order["tracking_number"], order["carrier"] or "Paquetería")
    if state["step"] == 5:
        done = conn.execute("""UPDATE orders SET status='entregado', delivered_at=COALESCE(delivered_at, now())
                               WHERE id=%s AND status IN ('en preparación','enviado') RETURNING id""", (order["id"],)).fetchone()
        if done:
            notices.order(conn, order["id"])
    elif state["step"] == 4 and state["status_label"] == LABELS["last_mile"]:
        notices.order(conn, order["id"], "reparto")


def sync_delivered(conn, uid: str) -> None:
    """Revisa los envíos de este vendedor sin depender del administrador (cada pedido, máximo cada 10 minutos)."""
    if not os.environ.get("SKYDROPX_CLIENT_ID"):
        return
    rows = conn.execute("""UPDATE orders SET track_checked_at=now() WHERE id IN (
            SELECT o.id FROM orders o WHERE o.status='enviado' AND o.tracking_number <> ''
              AND (o.track_checked_at IS NULL OR o.track_checked_at < now() - interval '10 minutes')
              AND EXISTS (SELECT 1 FROM order_items i WHERE i.order_id=o.id AND i.seller_id=%s)
              AND NOT EXISTS (SELECT 1 FROM order_items i WHERE i.order_id=o.id AND i.seller_id IS NULL)
            LIMIT 5) RETURNING *""", (uid,)).fetchall()
    for o in rows:
        try:
            check_delivery(conn, o)
        except Exception:
            log.warning("Rastreo de %s", o["id"], exc_info=True)


def webhook(conn, payload) -> dict:
    """Skydropx avisa que un paquete se movió. Solo se toma el número de guía; el estado se consulta directo."""
    found: list[str] = []

    def walk(v):
        if isinstance(v, dict):
            for k, x in v.items():
                if re.fullmatch(r"(master_)?tracking_number", k) and isinstance(x, str) and re.fullmatch(r"[A-Za-z0-9-]{5,40}", x):
                    found.append(x)
                else:
                    walk(x)
        elif isinstance(v, list):
            for x in v:
                walk(x)

    walk(payload)
    for number in list(dict.fromkeys(found))[:5]:
        o = conn.execute("SELECT * FROM orders WHERE tracking_number=%s LIMIT 1", (number,)).fetchone()
        if o:
            check_delivery(conn, o)
    return {"ok": True}
