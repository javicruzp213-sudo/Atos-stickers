"""Seguidores de tiendas: se cuentan por dispositivo y, si activaron avisos, reciben cada sticker nuevo."""
from __future__ import annotations

import hashlib
import logging

from psycopg.types.json import Jsonb

from . import push

log = logging.getLogger("astoz")
_hash = lambda v: hashlib.sha256(v.encode()).hexdigest()


def follow(conn, store: str, device: str, on: bool, subscription=None) -> None:
    key = _hash(f"{device}|{store}")
    if on:
        conn.execute("INSERT INTO follows (id, store) VALUES (%s,%s) ON CONFLICT DO NOTHING", (key, store))
    else:
        conn.execute("DELETE FROM follows WHERE id=%s", (key,))
    if subscription and push.valid(subscription):
        sub = {"endpoint": subscription["endpoint"], "keys": {k: subscription["keys"][k] for k in ("p256dh", "auth")}}
        sid = _hash(sub["endpoint"])
        conn.execute("INSERT INTO push_subs (id, sub) VALUES (%s,%s) ON CONFLICT (id) DO UPDATE SET sub=EXCLUDED.sub", (sid, Jsonb(sub)))
        conn.execute("UPDATE push_subs SET follows = array_remove(follows, %s) WHERE id=%s", (store, sid))
        if on:
            conn.execute("UPDATE push_subs SET follows = array_append(follows, %s) WHERE id=%s", (store, sid))


def count(conn, store: str) -> int:
    return conn.execute("SELECT count(*) AS n FROM follows WHERE store=%s", (store,)).fetchone()["n"]


def seen(conn, product_id: str) -> None:
    """Un sticker ya conocido: editarlo después no vuelve a avisar."""
    conn.execute("INSERT INTO announced (id) VALUES (%s) ON CONFLICT DO NOTHING", (product_id,))


def announce(conn, product_id: str) -> int:
    """Avisa una sola vez por sticker y máximo una vez por hora por tienda."""
    try:
        p = conn.execute("""SELECT p.name, COALESCE(NULLIF(trim(s.name), ''), NULLIF(trim(p.seller_label), ''), 'ASTOZ') AS store
                            FROM products p LEFT JOIN sellers s ON s.id=p.seller_id
                            WHERE p.id=%s AND NOT p.pending AND p.available AND p.stock IS DISTINCT FROM 0""", (product_id,)).fetchone()
        if not p or not conn.execute("INSERT INTO announced (id) VALUES (%s) ON CONFLICT DO NOTHING RETURNING id", (product_id,)).fetchone():
            return 0
        if not conn.execute("""INSERT INTO announced (id) VALUES (%s) ON CONFLICT (id) DO UPDATE SET at=now()
                               WHERE announced.at < now() - interval '1 hour' RETURNING id""", ("tienda:" + p["store"],)).fetchone():
            return 0
        return push.to_followers(conn, p["store"], "✨ Sticker nuevo", f'{p["store"]} acaba de publicar «{p["name"]}».')
    except Exception:
        log.warning("Seguidores", exc_info=True)
        return 0
