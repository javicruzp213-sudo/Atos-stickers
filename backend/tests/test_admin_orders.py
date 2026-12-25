"""Pedidos y dinero del administrador."""
from fastapi.testclient import TestClient

from astoz import app as web, db, migrate
from test_accounts import DATA, PIC, api  # noqa: F401  (api es el mismo montaje)

OID = "pedido00000000XYZ123"


def order(conn, status="pendiente", pickup=False, qty=2):
    conn.execute("""INSERT INTO orders (id, folio, status, customer_name, phone, address, pickup, total_cents, due_cents)
                    VALUES (%s,'F1',%s,'Cliente','9990000000','Calle 1',%s,5000,5000)""", (OID, status, pickup))
    conn.execute("INSERT INTO order_items (order_id, product_id, name, qty, unit_cents) VALUES (%s,'p1','Pulpo',%s,2500)", (OID, qty))


def do(api, action, **more):
    return api("storeAdmin", admin="jefe", action=action, orderId=OID, **more)


def stock(conn):
    return conn.execute("SELECT stock FROM products WHERE id='p1'").fetchone()["stock"]


def test_only_admin(api, conn):
    order(conn)
    for who in ("", "ana", "falso"):
        assert api("storeAdmin", admin=who, action="orders")[0] == 403
    assert api("storeAdmin", "jefe", action="orders")[0] == 403
    assert do(api, "orders")[1]["orders"][0]["folio"] == "F1"


def test_payments(api, conn):
    order(conn)
    assert do(api, "pay", amount="abc")[0] == 400
    assert do(api, "pay", amount="nan")[0] == 400
    assert do(api, "pay", amount=-1)[0] == 400
    assert do(api, "pay", amount="$25,00", ready=True, requestId="clic-0001")[1]["paid"] == 25.0
    assert do(api, "pay", amount=25, requestId="clic-0001")[1]["already"] is True      # doble clic
    assert do(api, "pay", amount=100)[0] == 409
    assert do(api, "pay", amount=-5)[1]["paid"] == 20.0
    o = do(api, "orders")[1]["orders"][0]
    assert (o["status"], o["paid"]) == ("en preparación", 20.0)
    assert do(api, "movements")[1]["balance"] == 20.0


def test_cancel_returns_stock_once(api, conn):
    order(conn)                              # el producto tenía 3 (ya apartados los del pedido)
    do(api, "status", status="cancelado")
    do(api, "status", status="cancelado")
    assert stock(conn) == 5
    do(api, "status", status="pendiente")
    assert stock(conn) == 3
    assert do(api, "status", status="perdido")[0] == 400


def test_cash_and_refund(api, conn):
    order(conn, pickup=True)
    assert do(api, "cashdone", code="REF000000")[0] == 400
    assert do(api, "cashdone", code="xyz123")[0] == 200
    assert do(api, "cashdone", code="xyz123")[0] == 409
    assert do(api, "refund", amount=80)[0] == 400
    assert do(api, "refund", amount=20)[0] == 200
    money = do(api, "movements")[1]
    assert (money["income"], money["expenses"], money["balance"]) == (50.0, 20.0, 30.0)


def test_remove_keeps_money(api, conn):
    order(conn)
    do(api, "pay", amount=10)
    assert do(api, "remove")[0] == 200
    assert stock(conn) == 5 and do(api, "orders")[1]["orders"] == []
    assert do(api, "movements")[1]["balance"] == 10.0


def test_customer_asks_refund_and_admin_dismisses(api, conn):
    order(conn)
    ask = lambda: TestClient(web.app).post("/api/order/refund", json={"orderId": OID, "reason": "No llega"}).json()
    assert ask() == {"result": "not_shipped"}
    do(api, "status", status="enviado")
    assert ask() == {"result": "requested"}
    assert do(api, "orders")[1]["orders"][0]["refundReason"] == "No llega"
    do(api, "dismiss", what="refund")
    assert do(api, "orders")[1]["orders"][0]["refundRequested"] == 0


def test_old_money_and_receipts_come_from_the_copy(url, conn, api):
    conn.execute("""INSERT INTO firestore_docs VALUES ('movements','m1','{"orderId":"x","folio":"F0","amount":-12.5,"date":"2026-12-01T10:00:00+00:00"}')""")
    conn.execute("DROP TABLE IF EXISTS movements")
    conn.execute("DROP TABLE IF EXISTS receipts")
    conn.execute("ALTER TABLE orders DROP COLUMN IF EXISTS delivered_at")
    order(conn)
    conn.execute("INSERT INTO firestore_docs VALUES ('receipts',%s,jsonb_build_object('image',%s::text))", (OID, PIC))
    assert do(api, "movements")[1]["balance"] == -12.5
    assert do(api, "receipt")[1]["image"] == PIC
