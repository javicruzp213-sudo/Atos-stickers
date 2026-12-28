"""Acceso al panel de vendedor: recuperar contraseña con código por correo y entrar con huella (passkey)."""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import logging
import os
import re
import secrets
import time
from urllib.parse import urlparse

import httpx
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec, padding, rsa
from psycopg.types.json import Jsonb

from . import firestore_rest, mail
from .pricing import OrderError

log = logging.getLogger("astoz")
TTL, WAIT, HOUR, MAX_TRIES = 10 * 60000, 60000, 3600000, 5
ACCOUNT_SCOPE = "https://www.googleapis.com/auth/identitytoolkit"
UNAVAILABLE = "No se pudo completar. Intenta más tarde."


def _now() -> int:
    return int(time.time() * 1000)


def _sha(v) -> bytes:
    return hashlib.sha256(v if isinstance(v, bytes) else str(v).encode()).digest()


def _b64(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).decode().rstrip("=")


def _bytes(v) -> bytes:
    v = str(v or "")
    try:
        return base64.urlsafe_b64decode(v + "=" * (-len(v) % 4))
    except ValueError:
        return b""


def account() -> dict:
    try:
        return json.loads(os.environ["FIREBASE_SERVICE_ACCOUNT"])
    except (KeyError, ValueError):
        raise OrderError(503, UNAVAILABLE)


def auth_api(action: str, body: dict) -> dict:
    """Cuentas de Firebase con la clave de servicio."""
    key = account()
    try:
        token = firestore_rest.access_token(key, ACCOUNT_SCOPE)
        r = httpx.post(f'https://identitytoolkit.googleapis.com/v1/projects/{key["project_id"]}/accounts:{action}',
                       headers={"Authorization": f"Bearer {token}"}, json=body, timeout=15)
        r.raise_for_status()
        return r.json()
    except Exception:
        log.warning("Cuentas de Firebase", exc_info=True)
        raise OrderError(502, UNAVAILABLE)


def _seller_by_email(conn, email: str) -> str | None:
    u = (auth_api("lookup", {"email": [email]}).get("users") or [None])[0]
    if not u or not conn.execute("SELECT 1 FROM sellers WHERE id=%s AND deleted_at IS NULL", (u["localId"],)).fetchone():
        return None
    return u["localId"]


def _email(v) -> str:
    e = str(v or "").strip().lower()
    if not re.fullmatch(r"[^\s@]{1,64}@[^\s@]{1,80}\.[^\s@]{2,}", e):
        raise OrderError(400, "Escribe un correo válido.")
    return e


def _code_hash(email: str, code: str) -> str:
    return _sha(f"{email}:{code}").hex()


def reset_send(conn, body: dict) -> dict:
    email, now = _email(body.get("email")), _now()
    if not os.environ.get("GMAIL_USER") or not os.environ.get("GMAIL_APP_PASSWORD"):
        raise OrderError(503, "El envío de correos no está disponible.")
    code, key = f"{secrets.randbelow(1000000):06d}", _sha(email).hex()
    with conn.transaction():
        conn.execute("INSERT INTO password_resets (id) VALUES (%s) ON CONFLICT DO NOTHING", (key,))
        row = conn.execute("SELECT * FROM password_resets WHERE id=%s FOR UPDATE", (key,)).fetchone()
        sends = [t for t in row["sends"] if now - t < 24 * HOUR]
        if sends and now - sends[-1] < WAIT:
            return {"expiresAt": now + TTL}
        if len([t for t in sends if now - t < HOUR]) >= 5 or len(sends) >= 10:
            raise OrderError(429, "Pediste demasiados códigos. Intenta más tarde.")
        conn.execute("UPDATE password_resets SET hash=%s, exp=%s, tries=0, sends=%s WHERE id=%s",
                     (_code_hash(email, code), now + TTL, Jsonb([*sends, now]), key))
    # La respuesta es la misma exista o no la cuenta, para no revelar quién es vendedor
    if _seller_by_email(conn, email):
        mail.send(email, f"{code} es tu código de ASTOZ",
                  f"Tu código para cambiar la contraseña de tu cuenta de vendedor es:\n\n{code}\n\nVence en 10 minutos. "
                  "Nunca lo compartas con nadie.\n\nSi no lo pediste, ignora este correo.")
    return {"expiresAt": now + TTL}


def reset_confirm(conn, body: dict) -> dict:
    email, password = _email(body.get("email")), str(body.get("password") or "")
    if not 6 <= len(password) <= 100:
        raise OrderError(400, "La contraseña debe tener al menos 6 caracteres.")
    key, error = _sha(email).hex(), ""
    with conn.transaction():           # el intento fallido se guarda: se lanza el error ya fuera
        row = conn.execute("SELECT * FROM password_resets WHERE id=%s FOR UPDATE", (key,)).fetchone()
        if not row or not row["hash"] or row["exp"] < _now():
            error = "El código venció. Pide uno nuevo."
        elif row["tries"] >= MAX_TRIES:
            error = "Demasiados intentos. Pide un código nuevo."
        elif not hmac.compare_digest(row["hash"], _code_hash(email, str(body.get("code") or "").strip())):
            conn.execute("UPDATE password_resets SET tries=tries+1 WHERE id=%s", (key,))
            error = "Código incorrecto."
        else:
            conn.execute("UPDATE password_resets SET hash='', exp=0 WHERE id=%s", (key,))
    if error:
        raise OrderError(400, error)
    uid = _seller_by_email(conn, email)
    if not uid:
        raise OrderError(400, "El código venció. Pide uno nuevo.")
    # validSince cierra las sesiones abiertas; las huellas registradas también se borran
    auth_api("update", {"localId": uid, "password": password, "emailVerified": True, "validSince": str(int(time.time()))})
    remove_keys(conn, uid)
    return {"ok": True}


# ---- Huella (WebAuthn) ----
def _sign(v: str) -> str:
    return _b64(hmac.new(account()["private_key"].encode(), v.encode(), hashlib.sha256).digest())


def new_challenge() -> str:
    v = f"{_now() + 2 * 60000}.{_b64(secrets.token_bytes(16))}"
    return _b64(f"{v}.{_sign(v)}".encode())


def _check_challenge(c) -> int:
    parts = _bytes(c).decode("latin-1").split(".")
    if len(parts) != 3 or not hmac.compare_digest(parts[2].encode("latin-1"), _sign(f"{parts[0]}.{parts[1]}").encode()) or int(parts[0]) < _now():
        raise OrderError(400, "Se tardó demasiado. Intenta de nuevo.")
    return int(parts[0])


def _read_client(body: dict, kind: str) -> tuple[str, int, bytes]:
    try:
        c = json.loads(_bytes(body.get("clientData")))
        origins = (os.environ.get("PASSKEY_ORIGINS") or "https://astoz.online,https://www.astoz.online").split(",")
        if c["type"] != kind or c["origin"] not in origins:
            raise ValueError
        challenge = str(c["challenge"])
    except (ValueError, KeyError, TypeError):
        raise OrderError(400, "Datos no válidos.")
    exp, auth = _check_challenge(challenge), _bytes(body.get("authData"))
    site = re.sub(r"^www\.", "", urlparse(c["origin"]).hostname)
    # huella/rostro/PIN verificado por el dispositivo (banderas UP y UV) y para este sitio
    if len(auth) < 37 or auth[:32] != _sha(site) or auth[32] & 5 != 5:
        raise OrderError(400, "El dispositivo no confirmó tu huella.")
    return challenge, exp, auth


def remove_keys(conn, uid: str) -> None:
    conn.execute("DELETE FROM passkeys WHERE seller_id=%s", (uid,))


def save_key(conn, uid: str, body: dict) -> dict:
    _read_client(body, "webauthn.create")
    kid, public = str(body.get("id") or ""), str(body.get("publicKey") or "")
    if not re.fullmatch(r"[A-Za-z0-9_-]{16,1400}", kid):
        raise OrderError(400, "Datos no válidos.")
    try:
        serialization.load_der_public_key(_bytes(public))
    except Exception:
        raise OrderError(400, "Este dispositivo no es compatible.")
    saved = conn.execute("""INSERT INTO passkeys (id, seller_id, public_key) VALUES (%s,%s,%s)
                            ON CONFLICT (id) DO UPDATE SET public_key=EXCLUDED.public_key, used='[]'::jsonb
                            WHERE passkeys.seller_id=EXCLUDED.seller_id RETURNING id""", (_sha(kid).hex(), uid, public)).fetchone()
    if not saved:
        raise OrderError(409, "Esa huella ya está ligada a otra cuenta.")
    return {"ok": True}


def _verify(public: bytes, signature: bytes, data: bytes) -> bool:
    try:
        key = serialization.load_der_public_key(public)
        if isinstance(key, ec.EllipticCurvePublicKey):
            key.verify(signature, data, ec.ECDSA(hashes.SHA256()))
        elif isinstance(key, rsa.RSAPublicKey):
            key.verify(signature, data, padding.PKCS1v15(), hashes.SHA256())
        else:
            return False
        return True
    except (InvalidSignature, ValueError):
        return False


def custom_token(uid: str) -> str:
    a, now = account(), int(time.time())
    enc = lambda o: _b64(json.dumps(o, separators=(",", ":")).encode())
    body = enc({"alg": "RS256", "typ": "JWT"}) + "." + enc({
        "iss": a["client_email"], "sub": a["client_email"],
        "aud": "https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit",
        "iat": now, "exp": now + 3600, "uid": uid})
    return body + "." + _b64(firestore_rest.rs256(body.encode(), a["private_key"]))


def bio_login(conn, body: dict) -> dict:
    challenge, exp, auth = _read_client(body, "webauthn.get")
    key = _sha(str(body.get("id"))).hex()
    with conn.transaction():
        k = conn.execute("SELECT * FROM passkeys WHERE id=%s FOR UPDATE", (key,)).fetchone()
        if not k:
            raise OrderError(404, "Esta huella ya no está activa. Entra con tu contraseña y actívala otra vez.")
        if not _verify(_bytes(k["public_key"]), _bytes(body.get("signature")), auth + _sha(_bytes(body.get("clientData")))):
            raise OrderError(401, "No pudimos validar tu huella.")
        used = [u for u in k["used"] if u["exp"] > _now()]
        if any(u["c"] == challenge for u in used):          # cada reto sirve una sola vez
            raise OrderError(400, "Intenta de nuevo.")
        conn.execute("UPDATE passkeys SET used=%s WHERE id=%s", (Jsonb([*used, {"c": challenge, "exp": exp}]), key))
    if not conn.execute("SELECT 1 FROM sellers WHERE id=%s AND deleted_at IS NULL", (k["seller_id"],)).fetchone():
        raise OrderError(404, "Esta cuenta ya no es de vendedor.")
    return {"token": custom_token(k["seller_id"]), "uid": k["seller_id"]}


ACTIONS = {"bioStart": (40, lambda conn, body: {"challenge": new_challenge()}), "bioLogin": (40, bio_login),
           "resetSend": (8, reset_send), "resetConfirm": (20, reset_confirm)}
