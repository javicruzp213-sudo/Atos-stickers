"""Pedidos del vendedor: cada tienda ve solo lo suyo; cobrar y marcar envío."""
from astoz import db, migrate
from test_accounts import ANA, BETO, DATA, api  # noqa: F401  (api es el mismo montaje)


def order(conn, oid, status="en preparación", pickup=False, sellers=(ANA,), shipping=10000):
    conn.execute("""INSERT INTO orders (id, folio, status, customer_name, phone, address, pickup, shipping_cents, total_cents, due_cents)
                    VALUES (%s,%s,%s,'Cliente','9990000000','Calle 1',%s,%s,5000,5000)""", (oid, oid, status, pickup, shipping))
    for s in sellers:
        conn.execute("INSERT INTO order_items (order_id, seller_id, name, qty, unit_cents) VALUES (%s,%s,'Pieza',1,2500)", (oid, s))


def mine(api, who="ana"):
    return {o["id"]: o for o in api("vendorPanel", who, action="orders")[1]["orders"]}


def activate_beto(api):
    api("vendorAdmin", admin="jefe", action="decide", id=BETO, decision="aprobado")
    api("vendorAdmin", admin="jefe", action="grant", id=BETO)


def test_each_store_sees_only_its_part(api, conn):
    activate_beto(api)
    order(conn, "mixto0000001", sellers=(ANA, BETO))
    order(conn, "solobeto0001", sellers=(BETO,))
    order(conn, "sinpagar0001", status="pendiente")
    seen = mine(api)
    assert list(seen) == ["mixto0000001"]
    o = seen["mixto0000001"]
    assert (o["amount"], o["shipPaid"], o["net"], len(o["items"])) == (25.0, 50.0, 75.0, 1)
    assert api("vendorPanel", "beto", action="ship", orderId="sinpagar0001", carrier="x", tracking="1")[0] == 404


def test_cash_needs_the_code(api, conn):
    order(conn, "efectivoXYZ123", status="pendiente", pickup=True, shipping=0)
    assert mine(api)["efectivoXYZ123"]["net"] == 0
    assert api("vendorPanel", "ana", action="cashdone", orderId="efectivoXYZ123", code="REF000000")[0] == 400
    assert api("vendorPanel", "ana", action="cashdone", orderId="efectivoXYZ123", code="xyz123")[1] == {"ok": True, "already": False}
    assert api("vendorPanel", "ana", action="cashdone", orderId="efectivoXYZ123", code="REF-XYZ123")[1]["already"] is True
    row = conn.execute("SELECT status, paid_cents, cash_by FROM orders").fetchone()
    assert row == {"status": "entregado", "paid_cents": 5000, "cash_by": ANA}


def test_order_is_sent_when_every_store_has_tracking(api, conn):
    activate_beto(api)
    order(conn, "mixto0000001", sellers=(ANA, BETO))
    status = lambda: conn.execute("SELECT status FROM orders").fetchone()["status"]
    assert api("vendorPanel", "ana", action="ship", orderId="mixto0000001", carrier="Estafeta", tracking="")[0] == 400
    assert api("vendorPanel", "ana", action="ship", orderId="mixto0000001", carrier="Estafeta", tracking="A1")[0] == 200
    assert status() == "en preparación"
    api("vendorPanel", "beto", action="ship", orderId="mixto0000001", carrier="DHL", tracking="B2")
    assert status() == "enviado"
    assert mine(api)["mixto0000001"]["ship"]["tracking"] == "A1"


def test_old_tracking_and_payouts_come_from_the_copy(url, conn, monkeypatch):
    from astoz import seller_orders
    data = {**DATA, "orders": {"viejo0000001": {"folio": "F9", "status": "enviado", "name": "C", "total": 25,
                "trackingNumber": "T1", "vendorShip": {ANA: {"carrier": "DHL", "tracking": "T1"}},
                "items": [{"id": "p1", "sellerId": ANA, "name": "Pulpo", "qty": 1, "price": 25}]}},
            "vendorDocs": {"payout1": {"kind": "payout", "status": "registrado", "uid": ANA, "amount": 100, "createdAt": 5}}}
    migrate.write(conn, data)
    db.upgrade(conn)
    out = seller_orders.list_orders(conn, ANA)
    assert out["orders"][0]["ship"]["tracking"] == "T1"
    assert out["payouts"] == [{"amount": 100, "reference": "", "at": 5}]
