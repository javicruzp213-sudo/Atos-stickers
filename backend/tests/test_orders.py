from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal as D

import pytest
from fastapi.testclient import TestClient

from astoz import app as web, db, orders, services
from astoz.pricing import Item, OrderError

WHO = dict(name="Ana", phone="9841234567", address="Calle 1")
SHIP = {"zip_to": "77710", "state": "Quintana Roo", "city": "Solidaridad", "neighborhood": "Centro"}
RATE = lambda s, n: {"carrier": "Paq", "service": "Terrestre", "package": "Sobre", "price": "100"}


def seed(c, stock=30):
    c.execute("INSERT INTO products (id,name,price_cents,wholesale_cents,stock) VALUES ('p1','Calavera',2500,1200,%s)", (stock,))


def stock(c):
    return c.execute("SELECT stock FROM products WHERE id='p1'").fetchone()["stock"]


def buy(c, qty=1, **k):
    return orders.create_order(c, [Item("p1", qty)], ship_to=SHIP, shipping_rate=RATE, **WHO, **k)


def test_crea_pedido_y_aparta_stock(conn):
    seed(conn)
    r = buy(conn, 2)
    assert r["total"] == 150 and r["folio"].startswith("ASTOZ") and stock(conn) == 28
    assert conn.execute("SELECT qty, unit_cents FROM order_items").fetchone() == {"qty": 2, "unit_cents": 2500}


def test_cancelar_regresa_stock_y_cupon(conn):
    seed(conn)
    conn.execute("INSERT INTO coupons (code,percent,max_uses) VALUES ('NAVI',10,1)")
    conn.execute("INSERT INTO product_colors VALUES ('p1','Rojo',5)")
    r = orders.create_order(conn, [Item("p1", 2, "Rojo")], ship_to=SHIP, shipping_rate=RATE, coupon_code="NAVI", **WHO)
    color = lambda: conn.execute("SELECT stock FROM product_colors").fetchone()["stock"]
    uses = lambda: conn.execute("SELECT uses FROM coupons").fetchone()["uses"]
    assert (stock(conn), color(), uses()) == (28, 3, 1)
    assert orders.cancel_order(conn, r["id"]) == "cancelled"
    assert orders.cancel_order(conn, r["id"]) == "cancelled"        # repetir no regresa dos veces
    assert (stock(conn), color(), uses()) == (30, 5, 0)


def test_con_pago_solo_se_solicita(conn):
    seed(conn)
    r = buy(conn)
    conn.execute("UPDATE orders SET paid_cents = 100")
    assert orders.cancel_order(conn, r["id"]) == "requested" and stock(conn) == 29


def test_dos_compran_la_ultima_pieza(url, conn):
    seed(conn, stock=5)

    def attempt(_):
        with db.connect(url) as c:
            try:
                buy(c, 1)
                return True
            except OrderError:
                return False

    with ThreadPoolExecutor(20) as pool:
        results = list(pool.map(attempt, range(20)))
    assert sum(results) == 5 and stock(conn) == 0
    assert conn.execute("SELECT count(*) FROM orders").fetchone()["count"] == 5


def test_error_no_deja_nada_a_medias(conn):
    seed(conn)
    with pytest.raises(OrderError):
        buy(conn, 1, expected_total=D("999"))
    assert stock(conn) == 30 and conn.execute("SELECT count(*) FROM orders").fetchone()["count"] == 0


def test_api(url, conn, monkeypatch):
    seed(conn)
    monkeypatch.setenv("DATABASE_URL", url)
    monkeypatch.setattr(services, "cheapest_rate", lambda s, n, p=None: RATE(s, n))
    web._hits.clear()
    api = TestClient(web.app)
    assert api.get("/api/health").json() == {"ok": True, "productos": 1}
    assert api.get("/api/products").json()["products"][0]["price"] == 25
    body = {**WHO, "items": [{"id": "p1", "qty": 2}], "shipTo": SHIP, "total": 1}
    r = api.post("/api/order/create", json=body)
    assert r.status_code == 200 and r.json()["total"] == 150           # el total del navegador se ignora
    assert api.post("/api/order/create", json={**body, "phone": "x"}).status_code == 400
    assert api.post("/api/order/create", json={**body, "expectedTotal": 10}).json()["total"] == 150
    assert api.post("/api/order/cancel", json={"orderId": r.json()["id"]}).json() == {"result": "cancelled"}
    assert api.post("/api/order/cancel", json={"orderId": "../x"}).status_code == 400
    codes = [api.post("/api/order/create", json=body).status_code for _ in range(8)]
    assert codes[-1] == 429
