"""Comprobante, estado del pedido y cotización de envío."""
from fastapi.testclient import TestClient

from astoz import app as web, services
from test_accounts import PIC, api  # noqa: F401  (api es el mismo montaje)
from test_admin_orders import OID, do, order

client = TestClient(web.app)


def send(image=PIC, oid=OID):
    return client.post("/api/order/receipt", json={"orderId": oid, "image": image})


def test_receipt_once_and_admin_sees_it(api, conn):
    order(conn)
    assert send("hola").status_code == 400
    assert send(oid="noexiste000000000000").status_code == 404
    assert send().json() == {"ok": True}
    assert send("data:image/png;base64,BBBB").status_code == 409
    assert do(api, "orders")[1]["orders"][0]["hasReceipt"] is True
    assert do(api, "receipt")[1]["image"] == PIC


def test_no_receipt_for_cash_or_cancelled(api, conn):
    order(conn, pickup=True)
    assert send().status_code == 409


def test_status_shows_no_personal_data(api, conn):
    order(conn)
    body = client.get("/api/order/status", params={"orderId": OID}).json()
    assert body["status"] == "pendiente" and body["folio"] == "F1" and body["receipt"] is False
    assert not {"name", "phone", "address", "email"} & set(body)
    assert client.get("/api/order/status", params={"orderId": "x"}).status_code == 400


def test_quote(api, monkeypatch):
    place = {"zip_to": "86400", "state": "Tab", "city": "Huimanguillo", "neighborhood": "Centro", "pieces": 3}
    ask = lambda **more: client.post("/api/skydropx/quote", json={**place, **more})
    assert ask(zip_to="1").status_code == 400
    assert ask(pieces="3").status_code == 400
    monkeypatch.delenv("SKYDROPX_CLIENT_ID", raising=False)

    class Store:                                   # sin claves: cotiza la tienda actual
        status_code = 200
        def raise_for_status(self): pass
        def json(self): return {"rates": [{"carrier": "t", "service": "s", "price": 99, "days": 2, "package": "Sobre"}]}
    sent = []
    monkeypatch.setattr(services.httpx, "post", lambda url, **k: sent.append((url, k["json"])) or Store())
    assert ask(extra="no se reenvía").json()["rates"][0]["price"] == 99.0
    assert sent == [(services.STORE_QUOTE_URL, place)]
    for k in ("SKYDROPX_CLIENT_ID", "SKYDROPX_CLIENT_SECRET", "ORIGIN_CP"):
        monkeypatch.setenv(k, "x")
    reply = {"is_completed": True, "rates": [{"success": True, "total": "190.5", "provider_name": "b"},
                                             {"success": True, "total": "120", "provider_name": "a"},
                                             {"success": False, "total": "1"}]}
    monkeypatch.setattr(services, "_skydropx", lambda *a, **k: reply)
    assert [(r["carrier"], r["price"]) for r in ask().json()["rates"]] == [("a", 120.0), ("b", 190.5)]
    assert ask(pieces=500).status_code == 422


def test_quote_check_hides_values(api, monkeypatch):
    ask = lambda: client.get("/api/skydropx/check").json()
    monkeypatch.delenv("SKYDROPX_CLIENT_ID", raising=False)
    assert ask()["directo"] is False
    for k in ("SKYDROPX_CLIENT_ID", "SKYDROPX_CLIENT_SECRET", "ORIGIN_CP"):
        monkeypatch.setenv(k, "secreto-123")
    monkeypatch.setattr(services, "_skydropx", lambda *a, **k: {"is_completed": True, "rates": [{"success": True, "total": "90"}]})
    assert ask() == {"directo": True, "ok": True, "tarifas": 1}
