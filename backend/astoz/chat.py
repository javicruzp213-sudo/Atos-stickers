"""Chat de ayuda entre cada vendedor y el administrador. Las conversaciones se borran 30 minutos después
del último mensaje ya leído; con algo sin leer no se borra nada."""
from __future__ import annotations

import time

from psycopg.types.json import Jsonb

from . import push
from .pricing import OrderError

TTL = 30 * 60000
EXPIRED = "unread_a=0 AND unread_v=0 AND GREATEST(updated_at, read_at) <= %s"


def _now() -> int:
    return int(time.time() * 1000)


def _purge(conn) -> None:
    conn.execute(f"DELETE FROM vendor_chats WHERE {EXPIRED}", (_now() - TTL,))


def open(conn, uid: str, side: str) -> dict:
    """Devuelve la conversación y la marca como leída para quien la abre ('v' vendedor, 'a' administrador)."""
    _purge(conn)
    column = "unread_a" if side == "a" else "unread_v"
    conn.execute(f"UPDATE vendor_chats SET {column}=0, read_at=%s WHERE seller_id=%s AND {column}>0", (_now(), uid))
    row = conn.execute("SELECT messages FROM vendor_chats WHERE seller_id=%s", (uid,)).fetchone()
    return {"messages": row["messages"] if row else []}


def send(conn, uid: str, sender: str, text, store: str) -> dict:
    t = str(text or "").strip()[:1000]
    if not t:
        raise OrderError(400, "Escribe tu mensaje.")
    with conn.transaction():
        _purge(conn)
        conn.execute("INSERT INTO vendor_chats (seller_id) VALUES (%s) ON CONFLICT DO NOTHING", (uid,))
        row = conn.execute("SELECT * FROM vendor_chats WHERE seller_id=%s FOR UPDATE", (uid,)).fetchone()
        now = _now()
        if sum(1 for m in row["messages"] if m["from"] == sender and now - m["at"] < 20000) >= 8:
            raise OrderError(429, "Estás enviando muy rápido. Espera unos segundos.")
        messages = [*row["messages"], {"from": sender, "text": t, "at": now}][-200:]
        conn.execute("UPDATE vendor_chats SET store_name=%s, messages=%s, updated_at=%s, unread_a=%s, unread_v=%s WHERE seller_id=%s",
                     (store, Jsonb(messages), now, row["unread_a"] + 1 if sender == "v" else 0,
                      row["unread_v"] + 1 if sender == "a" else 0, uid))
    preview = t if len(t) <= 120 else t[:117] + "…"
    try:
        if sender == "v":
            push.to_admins(conn, f"💬 Mensaje de {store}", preview, "/admin.html#chat")
        else:
            push.to_seller(conn, uid, "💬 Mensaje del desarrollador", preview, "/vendedor-panel.html#chat")
    except Exception:
        push.log.warning("Push de chat", exc_info=True)
    return {"messages": messages}


def unread(conn, uid: str) -> int:
    _purge(conn)
    row = conn.execute("SELECT unread_v FROM vendor_chats WHERE seller_id=%s", (uid,)).fetchone()
    return row["unread_v"] if row else 0


def list_all(conn) -> list[dict]:
    _purge(conn)
    out = []
    for r in conn.execute("SELECT * FROM vendor_chats ORDER BY updated_at DESC"):
        last = r["messages"][-1] if r["messages"] else None
        out.append({"id": r["seller_id"], "storeName": r["store_name"], "unread": r["unread_a"], "at": r["updated_at"],
                    "last": (("Tú: " if last["from"] == "a" else "") + last["text"][:80]) if last else ""})
    return out
