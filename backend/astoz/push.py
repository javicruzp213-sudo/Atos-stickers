"""Notificaciones a celulares y computadoras. Se usan las mismas claves que la tienda actual (copiadas de Firestore),
para que nadie tenga que volver a activarlas."""
from __future__ import annotations

import base64
import hashlib
import json
import logging
import os
import re
from urllib.parse import quote, urlparse

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from psycopg.types.json import Jsonb
from pywebpush import WebPushException, webpush

log = logging.getLogger("astoz")
HOSTS = re.compile(r"(^fcm\.googleapis\.com|\.push\.services\.mozilla\.com|\.push\.apple\.com|\.notify\.windows\.com)$")


def _b64(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).decode().rstrip("=")


def keys(conn) -> dict:
    read = lambda: conn.execute("SELECT data FROM firestore_docs WHERE collection='private' AND id='vapid'").fetchone()
    if not read():
        k = ec.generate_private_key(ec.SECP256R1())
        public = k.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
        fresh = {"publicKey": _b64(public), "privateKey": _b64(k.private_numbers().private_value.to_bytes(32, "big"))}
        conn.execute("INSERT INTO firestore_docs (collection, id, data) VALUES ('private','vapid',%s) ON CONFLICT DO NOTHING", (Jsonb(fresh),))
    return read()["data"]


def valid(s) -> bool:
    """Solo los servidores de notificaciones de los navegadores: así nadie hace que el servidor llame a otra parte."""
    try:
        url, k = urlparse(s["endpoint"]), s["keys"]
        return (url.scheme == "https" and len(s["endpoint"]) < 600 and bool(HOSTS.search(url.hostname or ""))
                and isinstance(k["p256dh"], str) and isinstance(k["auth"], str) and len(k["p256dh"]) < 200 and len(k["auth"]) < 100)
    except (KeyError, TypeError, ValueError):
        return False


def _id(endpoint: str) -> str:
    return hashlib.sha256(endpoint.encode()).hexdigest()


def subscribe(conn, s: dict, *, admin: bool = False, seller: str | None = None, orders: list | None = None) -> None:
    sub = {"endpoint": s["endpoint"], "keys": {"p256dh": s["keys"]["p256dh"], "auth": s["keys"]["auth"]}}
    conn.execute("""INSERT INTO push_subs (id, sub, is_admin, seller_id, orders) VALUES (%s,%s,%s,%s,%s)
                    ON CONFLICT (id) DO UPDATE SET sub=EXCLUDED.sub, is_admin=push_subs.is_admin OR EXCLUDED.is_admin,
                    seller_id=COALESCE(EXCLUDED.seller_id, push_subs.seller_id), updated_at=now(),
                    orders=ARRAY(SELECT DISTINCT unnest(push_subs.orders || EXCLUDED.orders))""",
                 (_id(s["endpoint"]), Jsonb(sub), admin, seller, orders or []))


def remove_seller(conn, endpoint: str, seller: str) -> None:
    conn.execute("UPDATE push_subs SET seller_id=NULL WHERE id=%s AND seller_id=%s", (_id(str(endpoint or "")), seller))


def _send(conn, where: str, value, message: dict) -> int:
    rows = conn.execute(f"SELECT id, sub FROM push_subs WHERE {where} LIMIT 100", value).fetchall()
    if not rows:
        return 0
    private, sent = keys(conn)["privateKey"], 0
    for row in rows:
        try:
            webpush(row["sub"], json.dumps(message), vapid_private_key=private, ttl=86400, timeout=8,
                    vapid_claims={"sub": f'mailto:{os.environ.get("GMAIL_USER") or "hola@example.com"}'}, headers={"Urgency": "high"})
            sent += 1
        except WebPushException as e:
            if e.response is not None and e.response.status_code in (404, 410):      # la desactivaron
                conn.execute("DELETE FROM push_subs WHERE id=%s", (row["id"],))
            else:
                log.warning("Push: %s", e)
        except Exception as e:                                                        # un aviso nunca tumba la operación
            log.warning("Push: %s", e)
    return sent


def to_seller(conn, uid: str, title: str, body: str, url: str = "/vendedor-panel.html") -> int:
    return _send(conn, "seller_id=%s", (uid,), {"title": f"Mi tienda · {title}", "body": body, "url": url, "icon": "/icon-vendedor-192.png"})


def to_admins(conn, title: str, body: str, url: str = "/admin.html") -> int:
    return _send(conn, "is_admin AND %s", (True,), {"title": f"Admin · {title}", "body": body, "url": url, "icon": "/icon-admin-192.png"})


def to_customer(conn, order_id: str, title: str, body: str) -> int:
    return _send(conn, "orders @> ARRAY[%s]::text[]", (order_id,), {"title": f"Tu compra · {title}", "body": body, "url": "/#compras"})


def to_followers(conn, store: str, title: str, body: str) -> int:
    return _send(conn, "follows @> ARRAY[%s]::text[]", (store,), {"title": f"Tiendas que sigues · {title}", "body": body,
                 "url": f"/#tienda/{quote(store, safe='')}", "icon": "/logo-astoz.png"})
