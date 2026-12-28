"""Avisos: a quién le llega, una sola vez, y que un fallo no tumbe nada. Correo y push simulados."""
import pytest
from fastapi.testclient import TestClient

from astoz import app as web, db, mail, migrate, push, shipping
from test_accounts import ANA, DATA, api  # noqa: F401
from test_seller_orders import order

SUB = {"endpoint": "https://fcm.googleapis.com/fcm/send/abc", "keys": {"p256dh": "BK" + "a" * 85, "auth": "b" * 22}}


@pytest.fixture
def box(monkeypatch):
    out = {"mail": [], "push": []}
    monkeypatch.setattr(mail, "send", lambda to, s, t, stage="": out["mail"].append((to, s)))
    monkeypatch.setattr(push, "webpush", lambda sub, data, **kw: out["push"].append(data))
    return out


def post(path, body, who=""):
    r = TestClient(web.app).post(path, json=body, headers={"Authorization": f"Bearer {who}"} if who else {})
    return r.status_code, r.json()


def test_stage_is_announced_once(api, conn, box):
    db.upgrade(conn)
    order(conn, "pedido0000000001")
    conn.execute("UPDATE orders SET email='c@x.mx'")
    conn.execute("UPDATE sellers SET email='ana@x.mx' WHERE id=%s", (ANA,))
    push.subscribe(conn, SUB, orders=["pedido0000000001"])
    body = {"orderId": "pedido0000000001"}
    assert post("/api/email/status", body)[0] in (401, 403) and not box["mail"]
    assert post("/api/email/status", body, "jefe")[1] == {"sent": True}
    assert post("/api/email/status", body, "jefe")[1] == {"sent": False}
    assert sorted(to for to, _ in box["mail"]) == ["ana@x.mx", "c@x.mx"] and len(box["push"]) == 1


def test_failed_mail_can_be_retried(api, conn, box, monkeypatch):
    db.upgrade(conn)
    order(conn, "pedido0000000001", sellers=(None,))
    conn.execute("UPDATE orders SET email='c@x.mx'")
    good = mail.send
    monkeypatch.setattr(mail, "send", lambda *a: (_ for _ in ()).throw(OSError("sin red")))
    assert post("/api/email/status", {"orderId": "pedido0000000001"}, "jefe")[1] == {"sent": False}
    monkeypatch.setattr(mail, "send", good)
    assert post("/api/email/status", {"orderId": "pedido0000000001"}, "jefe")[1] == {"sent": True}


def test_delivery_from_webhook(api, conn, box, monkeypatch):
    db.upgrade(conn)
    order(conn, "pedido0000000001", status="enviado")
    conn.execute("UPDATE orders SET tracking_number='TRK12345', email='c@x.mx'")
    monkeypatch.setattr(shipping, "track", lambda *a: {"step": 5, "status_label": "Entregado"})
    monkeypatch.setenv("SKYDROPX_WEBHOOK_KEY", "secreto")
    body = {"data": {"attributes": {"tracking_number": "TRK12345"}}}
    assert post("/api/skydropx/webhook?key=malo", body)[0] == 401
    assert post("/api/skydropx/webhook?key=secreto", body)[0] == 200
    assert conn.execute("SELECT status FROM orders").fetchone()["status"] == "entregado"
    assert [to for to, _ in box["mail"]] == ["c@x.mx"]


def test_old_notices_and_devices_come_from_the_copy(url, conn, box):
    data = {**DATA, "orders": {"viejo0000001": {"folio": "F9", "status": "entregado", "name": "C", "email": "c@x.mx", "total": 25,
                "notified": {"entregado": "2026-12-01", "push_entregado": "2026-12-01"},
                "items": [{"id": "p1", "name": "Pulpo", "qty": 1, "price": 25}]}},
            "pushSubs": {"x": {"sub": SUB, "admin": True}}}
    migrate.write(conn, data)
    db.upgrade(conn)
    from astoz import notices
    assert notices.order(conn, "viejo0000001") is False and not box["mail"] and not box["push"]
    assert push.to_admins(conn, "Hola", "x") == 1


def test_real_encryption_accepts_our_keys(url, conn, monkeypatch):
    """Sin simular pywebpush: comprueba que las claves guardadas sirven para cifrar y firmar."""
    import base64, requests
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import ec
    db.upgrade(conn)
    point = ec.generate_private_key(ec.SECP256R1()).public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    b64 = lambda b: base64.urlsafe_b64encode(b).decode().rstrip("=")
    push.subscribe(conn, {"endpoint": SUB["endpoint"], "keys": {"p256dh": b64(point), "auth": b64(b"0" * 16)}}, admin=True)
    ok = type("R", (), {"status_code": 201, "text": "", "headers": {}})()
    sent = []
    monkeypatch.setattr(requests, "post", lambda *a, **k: sent.append(k) or ok)
    assert push.to_admins(conn, "Hola", "x") == 1 and sent


def test_check_hides_values(api, monkeypatch):
    monkeypatch.setenv("GMAIL_USER", "secreto@x.mx")
    r = TestClient(web.app).get("/api/check")
    assert r.json()["variables"]["GMAIL_USER"] is True and "secreto" not in r.text
