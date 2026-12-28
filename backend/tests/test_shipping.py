"""Guías: se compran una sola vez, no se pierden y la mueven solo quien debe. Skydropx simulado."""
import httpx
import pytest

from astoz import services, shipping
from test_accounts import ANA, api  # noqa: F401
from test_seller_orders import mine, order

ORIGIN = dict(action="profile", save=True, name="Ana", phone="9990000000", zip="86400", state="Tab",
              city="Cunduacán", neighborhood="Centro", street="Calle 5")


class Fake:
    def __init__(self):
        self.bought, self.pdf_fails, self.buy_fails = 0, False, False

    def __call__(self, method, path, **kw):
        if path == "/api/v1/quotations":
            return {"id": "q1", "is_completed": True, "rates": [{"id": "r1", "success": True, "total": "150.5", "provider_display_name": "Estafeta"}]}
        if method == "POST":
            if self.buy_fails:
                raise httpx.HTTPStatusError("x", request=None, response=None)
            self.bought += 1
            return {"data": {"id": "ship-1", "attributes": {}}}
        if self.pdf_fails:
            raise httpx.ConnectError("caído")
        return {"data": {"id": "ship-1", "attributes": {}}, "included": [{"type": "package", "attributes": {"tracking_number": "TRK12345", "label_url": "https://x/l.pdf"}}]}


@pytest.fixture
def sky(monkeypatch):
    fake = Fake()
    monkeypatch.setattr(services, "_skydropx", fake)
    monkeypatch.setattr(shipping, "lookup_zip", lambda z: {})
    monkeypatch.setattr(shipping.time, "sleep", lambda s: None)
    return fake


def ready(api, conn, oid="guia00000000001", **kw):
    api("vendorPanel", "ana", **ORIGIN)
    order(conn, oid, **kw)
    conn.execute("UPDATE orders SET address='Calle 1, Centro, Cunduacán, Tab, CP 86690' WHERE id=%s", (oid,))
    return oid


def test_seller_buys_only_once(api, conn, sky):
    oid = ready(api, conn)
    code, out = api("vendorPanel", "ana", action="guide", orderId=oid)
    assert code == 200 and out["ship"]["tracking"] == "TRK12345" and out["cost"] == 150.5
    assert api("vendorPanel", "ana", action="guide", orderId=oid)[0] == 409 and sky.bought == 1
    assert conn.execute("SELECT status FROM orders").fetchone()["status"] == "enviado"
    assert mine(api)[oid]["guideCost"] == 150.5


def test_paid_label_is_kept_when_pdf_fails(api, conn, sky):
    oid, sky.pdf_fails = ready(api, conn), True
    assert api("vendorPanel", "ana", action="guide", orderId=oid)[0] == 200
    assert mine(api)[oid]["ship"]["incomplete"] is True
    assert api("vendorPanel", "ana", action="guide", orderId=oid)[0] == 409 and sky.bought == 1
    sky.pdf_fails = False
    assert api("vendorPanel", "ana", action="refresh", orderId=oid)[1] == {"ok": True, "ready": True}


def test_failed_purchase_can_be_retried(api, conn, sky):
    oid, sky.buy_fails = ready(api, conn), True
    assert api("vendorPanel", "ana", action="guide", orderId=oid)[0] == 502
    assert mine(api)[oid]["ship"] is None and mine(api)[oid]["buying"] is False
    sky.buy_fails = False
    assert api("vendorPanel", "ana", action="guide", orderId=oid)[0] == 200


def test_unpaid_and_pickup_orders_do_not_spend(api, conn, sky):
    ready(api, conn, status="pendiente")
    ready(api, conn, "recoger00000001", pickup=True)
    assert api("vendorPanel", "ana", action="guide", orderId="guia00000000001")[0] == 404
    assert api("vendorPanel", "ana", action="guide", orderId="recoger00000001")[0] == 409
    assert sky.bought == 0


def test_admin_label(api, conn, sky):
    from fastapi.testclient import TestClient
    from astoz import app as web
    oid = ready(api, conn, sellers=(None,))
    client = TestClient(web.app)
    post = lambda who: client.post("/api/skydropx/ship", json={"order": {"id": oid}}, headers={"Authorization": f"Bearer {who}"} if who else {})
    assert post("").status_code in (401, 403)
    assert post("ana").status_code == 403 and sky.bought == 0
    r = post("jefe")
    assert r.status_code == 200 and r.json()["trackingNumber"] == "TRK12345"
    assert post("jefe").status_code == 409 and sky.bought == 1
    assert conn.execute("SELECT status, shipment_id FROM orders").fetchone() == {"status": "enviado", "shipment_id": "ship-1"}


def test_track_without_events(api, sky, monkeypatch):
    monkeypatch.setattr(services, "_skydropx", lambda *a, **k: {"data": []})
    assert shipping.track("TRK12345", "Estafeta")["step"] == 2
