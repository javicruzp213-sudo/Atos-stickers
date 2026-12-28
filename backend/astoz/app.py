"""API web (FastAPI). Mismas rutas y respuestas que la tienda actual, para poder cambiarla sin rehacerla.

Correr:  DATABASE_URL=postgresql://... uvicorn astoz.app:app --reload
"""
from __future__ import annotations

import logging
import os
import re
import time
from decimal import Decimal, InvalidOperation

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from . import accounts, admin_catalog, admin_orders, customer, db, orders, services, shipping
from .pricing import OrderError, validate_items

app = FastAPI(title="ASTOZ", docs_url=None, redoc_url=None, openapi_url=None)
log = logging.getLogger("astoz")
_hits: dict[str, list[float]] = {}


def limit(request: Request, bucket: str, maximum: int) -> None:
    # En memoria: sirve con un solo proceso. Con varios servidores habrá que moverlo a la base.
    ip = (request.headers.get("x-forwarded-for") or "").split(",")[0].strip() or (request.client.host if request.client else "x")
    now = time.time()
    if len(_hits) > 500:
        _hits.clear()
    recent = [t for t in _hits.get(bucket + ip, []) if now - t < 600] + [now]
    _hits[bucket + ip] = recent
    if len(recent) > maximum:
        raise OrderError(429, "Demasiados intentos. Espera unos minutos.")


@app.exception_handler(OrderError)
def order_error(_: Request, e: OrderError):
    body = {"error": e.message}
    if e.total is not None:
        body["total"] = float(e.total)
    return JSONResponse(body, status_code=e.code)


@app.exception_handler(Exception)
def unexpected(_: Request, e: Exception):
    log.error("Error no controlado", exc_info=e)
    return JSONResponse({"error": "No se pudo completar la operación"}, status_code=502)


@app.middleware("http")
async def headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["Cache-Control"] = "no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response


@app.get("/api/health")
def health():
    """Comprueba que el servidor alcanza la base. Solo cuenta productos, que ya son públicos."""
    if not os.environ.get("DATABASE_URL"):
        return JSONResponse({"ok": False, "error": "Falta la variable DATABASE_URL"}, status_code=503)
    try:
        with db.connect() as conn:
            total = conn.execute("SELECT count(*) AS n FROM products").fetchone()["n"]
    except Exception as e:
        log.error("Sin conexión con la base", exc_info=e)
        return JSONResponse({"ok": False, "error": "No se pudo leer la base de datos"}, status_code=503)
    return {"ok": True, "productos": total}


@app.get("/")
def home():
    return {"servidor": "ASTOZ", "estado": "/api/health"}


@app.get("/api/products")
def products():
    with db.connect() as conn:
        db.upgrade(conn)
        rows = conn.execute(
            """SELECT p.id, p.name, COALESCE(s.name, p.seller_label, '') AS seller, p.details, p.category, p.price_cents, p.wholesale_cents, p.stock, p.image_url,
                      p.seller_id, COALESCE(array_agg(c.color ORDER BY c.color) FILTER (WHERE c.color IS NOT NULL), '{}') AS colors
               FROM products p
               LEFT JOIN product_colors c ON c.product_id = p.id
               LEFT JOIN sellers s ON s.id = p.seller_id
               WHERE p.available AND NOT p.pending
                 AND (p.seller_id IS NULL OR (s.status = 'aprobado' AND s.paid_until > now()))
               GROUP BY p.id, s.name ORDER BY p.created_at DESC""").fetchall()
    return {"products": [{
        "id": r["id"], "name": r["name"], "details": r["details"] or "", "category": r["category"] or "",
        "price": r["price_cents"] / 100, "wholesalePrice": r["wholesale_cents"] / 100, "stock": r["stock"],
        "image": r["image_url"] or "", "sellerId": r["seller_id"] or "", "seller": r["seller"], "colors": r["colors"]} for r in rows]}


def text(v, maximum: int) -> bool:
    return isinstance(v, str) and 0 < len(v.strip()) and len(v) <= maximum


@app.post("/api/order/create")
def create(body: dict, request: Request):
    code = str(body.get("coupon") or body.get("code") or "").strip().upper()
    if body.get("kind") == "coupon":
        limit(request, "cupon", 20)
        if not re.fullmatch(r"[A-Z0-9-]{3,24}", code):
            raise OrderError(409, "Ese cupón no es válido.")
        with db.connect() as conn:
            c = orders.check_coupon(conn, code, services.user_from_token(body.get("idToken")))
        return {"code": c.code, "percent": float(c.percent)}
    if body.get("kind") == "mine":
        user = services.user_from_token(body.get("idToken"))
        if not user or not user.verified:
            return {"coupons": []}
        limit(request, "cupon", 20)
        with db.connect() as conn:
            return {"coupons": customer.my_coupons(conn, user)}
    if body.get("kind") == "custom":
        limit(request, "personalizado", 8)
        with db.connect() as conn:
            db.upgrade(conn)
            return customer.custom_request(conn, body)
    if body.get("kind") in ("vendorSubmit", "vendorStatus", "vendorPanel", "vendorAdmin", "storeAdmin"):
        if body["kind"] == "vendorSubmit":
            limit(request, "registro", 15)
        elif body["kind"] != "vendorPanel":
            limit(request, "cuenta", 120)
        return accounts.handle(body["kind"], body, request.headers.get("authorization"))
    if body.get("kind"):
        raise OrderError(400, "Esa función todavía no está en el servidor nuevo")

    limit(request, "pedido", 8)
    items = validate_items(body.get("items"))
    phone, email = body.get("phone"), str(body.get("email") or "").strip()
    if not text(body.get("name"), 80) or not (isinstance(phone, str) and re.fullmatch(r"[0-9 +]{10,16}", phone)) \
            or not text(body.get("address"), 150):
        raise OrderError(400, "Faltan datos del pedido")
    if email and (len(email) > 120 or not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email)):
        raise OrderError(400, "Correo no válido")
    try:
        expected = Decimal(str(body["expectedTotal"])) if body.get("expectedTotal") is not None else None
        if expected is not None and not expected.is_finite():
            expected = None
    except InvalidOperation:
        expected = None
    with db.connect() as conn:
        db.upgrade(conn)
        packages = shipping.boxes(conn)
        return orders.create_order(
            conn, items, name=body["name"], phone=phone, address=body["address"], email=email,
            area=str(body.get("area") or ""), ship_to=body.get("shipTo") if isinstance(body.get("shipTo"), dict) else None,
            pickup=body.get("pickup") is True, coupon_code=code,
            user=services.user_from_token(body.get("idToken")) if code else None,
            expected_total=expected, plan=str(body.get("plan") or "total"),
            shipping_rate=lambda s, n: services.cheapest_rate(s, n, packages),
            now_ms=int(time.time() * 1000))


@app.post("/api/order/cancel")
def cancel(body: dict, request: Request):
    order_id = body.get("orderId")
    if not (isinstance(order_id, str) and re.fullmatch(r"[A-Za-z0-9]{15,40}", order_id)):
        raise OrderError(400, "Pedido no válido")
    limit(request, "cancelar", 20)
    with db.connect() as conn:
        return {"result": orders.cancel_order(conn, order_id)}


@app.post("/api/order/refund")
def refund_request(body: dict, request: Request):
    order_id = body.get("orderId")
    if not (isinstance(order_id, str) and re.fullmatch(r"[A-Za-z0-9]{15,40}", order_id)):
        raise OrderError(400, "Pedido no válido")
    limit(request, "reembolso", 20)
    with db.connect() as conn:
        db.upgrade(conn)
        return {"result": admin_orders.request_refund(conn, order_id, str(body.get("reason") or "").strip()[:300])}


def order_id_of(value) -> str:
    if not (isinstance(value, str) and re.fullmatch(r"[A-Za-z0-9]{15,40}", value)):
        raise OrderError(400, "Pedido no válido")
    return value


@app.post("/api/order/receipt")
def send_receipt(body: dict, request: Request):
    order_id = order_id_of(body.get("orderId"))
    limit(request, "comprobante", 10)
    with db.connect() as conn:
        db.upgrade(conn)
        return customer.send_receipt(conn, order_id, body.get("image"))


@app.get("/api/order/status")
def order_status(orderId: str, request: Request):
    order_id = order_id_of(orderId)
    limit(request, "estado", 600)                  # la tienda pregunta por cada pedido guardado
    with db.connect() as conn:
        db.upgrade(conn)
        return customer.order_status(conn, order_id)


@app.post("/api/skydropx/quote")
def quote(body: dict, request: Request):
    pieces = body.get("pieces")
    place = [body.get(k) for k in ("state", "city", "neighborhood")]
    if not (isinstance(body.get("zip_to"), str) and re.fullmatch(r"\d{5}", body["zip_to"])) \
            or not all(text(v, 80) for v in place) or not (type(pieces) is int and 0 < pieces <= 100000):
        raise OrderError(400, "Datos de destino incompletos")
    limit(request, "cotizar", 30)
    with db.connect() as conn:
        db.upgrade(conn)
        packages = shipping.boxes(conn)
    return {"rates": services.get_rates(body, pieces, packages)}


@app.get("/api/skydropx/check")
def quote_check(request: Request):
    """Dice si las claves de envío de este servidor funcionan, cotizando un sobre de prueba. No muestra ningún valor."""
    limit(request, "revisar", 5)
    if not services.direct_quote_ready():
        return {"directo": False, "ok": False, "detalle": "Faltan variables de envío; se cotiza con la tienda actual"}
    try:
        rates = services.get_rates({"zip_to": "06000", "state": "Ciudad de México", "city": "Cuauhtémoc",
                                    "neighborhood": "Centro"}, 1)
    except OrderError as e:
        return {"directo": True, "ok": False, "detalle": e.message}
    return {"directo": True, "ok": bool(rates), "tarifas": len(rates)}


@app.post("/api/order/rating")
def rating(body: dict, request: Request):
    order_id = order_id_of(body.get("orderId"))
    limit(request, "calificar", 20)
    with db.connect() as conn:
        db.upgrade(conn)
        return customer.rate(conn, order_id, body.get("stars"), body.get("comment"))


@app.get("/api/reviews")
def reviews():
    with db.connect() as conn:
        db.upgrade(conn)
        return customer.reviews(conn)


@app.get("/api/settings")
def store_settings():
    """Lo que la tienda muestra para cobrar y calcular: cuenta, anticipo, mayoreo, envío gratis y colores."""
    with db.connect() as conn:
        db.upgrade(conn)
        return admin_catalog.public_settings(conn)


@app.post("/api/skydropx/ship")
def ship_label(body: dict, request: Request):
    actor = accounts.require_admin(request.headers.get("authorization"))
    with db.connect() as conn:
        db.upgrade(conn)
        return shipping.admin_label(conn, actor, body)


@app.get("/api/skydropx/track")
def track(request: Request, tracking_number: str = "", carrier: str = ""):
    if not re.fullmatch(r"[A-Za-z0-9-]{5,40}", tracking_number) or not re.fullmatch(r"[A-Za-z0-9_& -]{2,40}", carrier):
        raise OrderError(400, "Guía no válida")
    limit(request, "rastreo", 120)
    return shipping.track(tracking_number, carrier)
