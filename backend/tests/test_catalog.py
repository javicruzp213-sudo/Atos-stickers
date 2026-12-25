"""Catálogo, cupones y ajustes del dueño."""
from fastapi.testclient import TestClient

from astoz import admin_catalog, app as web, db, migrate
from test_accounts import DATA, PIC, api  # noqa: F401  (api es el mismo montaje)
from test_admin_orders import order

client = TestClient(web.app)
CLABE = "646197405601552515"
GOOD = dict(beneficiary="Javier", bank="STP", clabe=CLABE, depositPercent=50, wholesaleMin=10, freeShippingMin=799)


def do(api, action, **more):
    return api("storeAdmin", admin="jefe", action=action, **more)


def test_only_admin(api):
    for action in ("saveSettings", "createCoupon", "saveProduct", "deleteProduct"):
        assert api("storeAdmin", admin="ana", action=action, **GOOD)[0] == 403


def test_bank_account_is_validated_and_logged(api, conn):
    assert admin_catalog.clabe_ok(CLABE)
    assert do(api, "saveSettings", **{**GOOD, "clabe": CLABE[:-1] + "0"})[0] == 400
    assert do(api, "saveSettings", **GOOD)[0] == 200
    assert client.get("/api/settings").json()["clabe"] == CLABE
    assert api("vendorPanel", "ana", action="plan")[1]["bank"]["clabe"] == CLABE
    assert "cuenta de cobro" in [r["action"] for r in conn.execute("SELECT action FROM audit_log")]


def test_products_and_colors(api, conn):
    assert do(api, "saveProduct", name="Sol", price=20, colors=["Rojo"])[0] == 400
    do(api, "addColor", name="Rojo", hex="#ff0000")
    do(api, "addColor", name="Azul", hex="#0000ff")
    assert do(api, "addColor", name="rojo", hex="#ff0000")[0] == 409
    pid = do(api, "saveProduct", name="Sol", price=20, image=PIC, seller="ASTOZ",
             colors=["Rojo", "Azul"], colorStock={"Rojo": 2, "Azul": 3})[1]["id"]
    public = next(p for p in client.get("/api/products").json()["products"] if p["id"] == pid)
    assert (public["seller"], public["stock"]) == ("ASTOZ", 5)
    do(api, "removeColor", name="Azul")
    assert conn.execute("SELECT stock FROM products WHERE id=%s", (pid,)).fetchone()["stock"] == 2
    assert do(api, "saveProduct", id="p1", name="Pulpo", price=40)[0] == 200
    row = conn.execute("SELECT seller_id, price_cents FROM products WHERE id='p1'").fetchone()
    assert row["price_cents"] == 4000 and row["seller_id"]                    # sigue siendo del vendedor
    assert do(api, "deleteProduct", id=pid)[0] == 200


def test_coupons_can_be_deleted_after_use(api, conn):
    assert do(api, "createCoupon", percent=0)[0] == 400
    code = do(api, "createCoupon", percent=10, email="A@x.com")[1]["code"]
    assert code.startswith("ASTOZ")
    assert do(api, "createCoupon", percent=10, code=code)[0] == 409
    assert do(api, "toggleCoupon", id=code)[1]["active"] is False
    order(conn)
    conn.execute("UPDATE orders SET coupon_code=%s", (code,))
    assert do(api, "deleteCoupon", id=code)[0] == 200
    assert conn.execute("SELECT coupon_code FROM orders").fetchone()["coupon_code"] == code


def test_boxes(api):
    box = dict(name="Caja", maxPieces=50, weight=1, length=20, width=15, height=5)
    assert do(api, "addBox", **{**box, "weight": 0})[0] == 400
    bid = do(api, "addBox", **box)[1]["id"]
    assert do(api, "boxes")[1]["boxes"][0]["maxPieces"] == 50
    assert do(api, "deleteBox", id=bid)[0] == 200


def test_old_settings_come_from_the_copy(url, conn):
    migrate.write(conn, {**DATA, "settings": {"store": {"beneficiary": "J", "bank": "STP", "clabe": CLABE},
                                             "colors": {"list": [{"name": "Rojo", "hex": "#ff0000"}]}},
                         "boxes": {"b1": {"name": "Sobre", "maxPieces": 20, "weight": 0.3, "length": 23, "width": 16, "height": 2},
                                   "mala": {"name": "x"}}})
    db.upgrade(conn)
    s = admin_catalog.public_settings(conn)
    assert (s["clabe"], s["colors"][0]["name"]) == (CLABE, "Rojo")
    assert [b["id"] for b in admin_catalog.boxes(conn, "", {})["boxes"]] == ["b1"]
