"""Servicios externos: cuenta del cliente (Firebase) y cotización de envío (Skydropx)."""
from __future__ import annotations

import os
import time
from typing import Optional

import httpx

from .pricing import OrderError, User

# Es la clave web pública de Firebase (la misma que ya viaja en la tienda); no es un secreto
WEB_API_KEY = "AIzaSyDUFPTrdgXHOEygJ1AW8QNFdttZXu75usU"
DEFAULT_PACKAGES = [
    {"name": "Sobre", "maxPieces": 20, "length": 23, "width": 16, "height": 2, "weight": 0.3},
    {"name": "Caja chica", "maxPieces": 100, "length": 25, "width": 20, "height": 10, "weight": 1},
]
_token = {"value": None, "expires": 0.0}


def user_from_token(id_token) -> Optional[User]:
    if not isinstance(id_token, str) or not id_token or len(id_token) > 4000:
        return None
    try:
        r = httpx.post("https://identitytoolkit.googleapis.com/v1/accounts:lookup",
                       params={"key": os.environ.get("FIREBASE_WEB_API_KEY") or WEB_API_KEY}, json={"idToken": id_token}, timeout=10)
        u = (r.json().get("users") or [None])[0]
        return User(u["email"].lower(), bool(u.get("emailVerified")), u.get("localId") or "") if u and u.get("email") else None
    except (httpx.HTTPError, KeyError, ValueError):
        return None


def _skydropx(method: str, path: str, **kw) -> dict:
    base = os.environ.get("SKYDROPX_BASE_URL", "https://pro.skydropx.com")
    if not _token["value"] or time.time() > _token["expires"]:
        r = httpx.post(base + "/api/v1/oauth/token", timeout=15, json={
            "grant_type": "client_credentials", "client_id": os.environ["SKYDROPX_CLIENT_ID"],
            "client_secret": os.environ["SKYDROPX_CLIENT_SECRET"]})
        r.raise_for_status()
        data = r.json()
        _token.update(value=data["access_token"], expires=time.time() + data["expires_in"] - 60)
    r = httpx.request(method, base + path, timeout=15, headers={"Authorization": f'Bearer {_token["value"]}'}, **kw)
    r.raise_for_status()
    return r.json()


STORE_API = "https://astoz.online"
STORE_QUOTE_URL = STORE_API + "/api/skydropx/quote"


def direct_quote_ready() -> bool:
    return all(os.environ.get(k) for k in ("SKYDROPX_CLIENT_ID", "SKYDROPX_CLIENT_SECRET", "ORIGIN_CP"))


def _store_rates(ship_to: dict, pieces: int) -> list[dict]:
    """Sin claves de Skydropx aquí, cotiza la tienda actual, que ya las tiene (mismos datos, misma respuesta)."""
    body = {k: ship_to[k] for k in ("zip_to", "state", "city", "neighborhood")} | {"pieces": pieces}
    try:
        r = httpx.post(os.environ.get("STORE_QUOTE_URL") or STORE_QUOTE_URL, json=body, timeout=30)
        if r.status_code == 422:
            raise OrderError(422, r.json().get("error") or "No hay envío disponible para esa dirección")
        r.raise_for_status()
        return [{**x, "price": float(x["price"])} for x in r.json()["rates"] if float(x["price"]) > 0]
    except (httpx.HTTPError, KeyError, TypeError, ValueError):
        raise OrderError(502, "No se pudo cotizar")


def get_rates(ship_to: dict, pieces: int, packages: Optional[list] = None) -> list[dict]:
    """Tarifas de paquetería para un destino, de la más barata a la más cara."""
    env = os.environ
    if not direct_quote_ready():
        return _store_rates(ship_to, pieces)
    box = next((b for b in sorted(packages or DEFAULT_PACKAGES, key=lambda b: b["maxPieces"]) if pieces <= b["maxPieces"]), None)
    if not box:
        raise OrderError(422, "Pedido demasiado grande")
    try:
        quote = _skydropx("POST", "/api/v1/quotations", json={"quotation": {
            "address_from": {"country_code": "MX", "postal_code": env.get("ORIGIN_CP"), "area_level1": env.get("ORIGIN_STATE"),
                             "area_level2": env.get("ORIGIN_CITY"), "area_level3": env.get("ORIGIN_NEIGHBORHOOD")},
            "address_to": {"country_code": "MX", "postal_code": ship_to["zip_to"], "area_level1": ship_to["state"],
                           "area_level2": ship_to["city"], "area_level3": ship_to["neighborhood"]},
            "parcels": [{k: box[k] for k in ("length", "width", "height", "weight")}]}})
        for _ in range(7):                       # las tarifas se calculan en segundo plano
            if quote.get("is_completed"):
                break
            time.sleep(1)
            quote = _skydropx("GET", f'/api/v1/quotations/{quote["id"]}')
    except (httpx.HTTPError, KeyError, ValueError):
        raise OrderError(502, "No se pudo cotizar")
    rates = [r for r in quote.get("rates") or [] if r.get("success") and float(r.get("total") or 0) > 0]
    return [{"carrier": r.get("provider_display_name") or r.get("provider_name"), "service": r.get("provider_service_name"),
             "price": float(r["total"]), "days": r.get("days"), "package": box["name"]}
            for r in sorted(rates, key=lambda r: float(r["total"]))]


def cheapest_rate(ship_to: dict, pieces: int, packages: Optional[list] = None) -> Optional[dict]:
    rates = get_rates(ship_to, pieces, packages)
    return rates[0] if rates else None
