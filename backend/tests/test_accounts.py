"""Quién puede entrar a qué. Firebase va simulado: el "token" es el nombre de la cuenta."""
import pytest
from fastapi.testclient import TestClient

from astoz import app as web, db, migrate, services
from astoz.pricing import User

ANA, BETO = "uidAna0000001", "uidBeto000002"
USERS = {"ana": User("ana@x.com", True, ANA), "beto": User("beto@x.com", True, BETO),
         "jefe": User("mxdinocruz@gmail.com", True, "uidJefe000003"),
         "falso": User("mxdinocruz@gmail.com", False, "uidFalso00004")}
FAR = 4102444800000
DATA = {"vendors": {
            ANA: {"storeName": "Ana", "email": "Ana@x.com", "status": "aprobado", "origin": {"zip": "86400"},
                  "plan": {"accepted": True, "paidUntil": FAR}},
            BETO: {"storeName": "Beto", "email": "beto@x.com", "status": "revision"}},
        "products": {"p1": {"name": "Pulpo", "price": 25, "available": True, "stock": 3, "sellerId": ANA}}}


@pytest.fixture
def api(url, conn, monkeypatch):
    migrate.write(conn, DATA)
    monkeypatch.setenv("DATABASE_URL", url)
    monkeypatch.setattr(services, "user_from_token", lambda t: USERS.get(t))
    web._hits.clear()
    client = TestClient(web.app)

    def call(kind, token="", admin="", **more):
        headers = {"Authorization": f"Bearer {admin}"} if admin else {}
        r = client.post("/api/order/create", json={"kind": kind, "idToken": token, **more}, headers=headers)
        return r.status_code, r.json()
    return call


def test_seller_sees_only_own(api):
    assert api("vendorStatus", "ana")[1]["status"] == "aprobado"
    assert api("vendorStatus", "nadie")[1] == {"status": None}
    assert api("vendorPanel", "nadie", action="me")[0] == 401
    assert api("vendorPanel", "beto", action="me")[0] == 403
    assert api("vendorPanel", "ana", action="me")[1]["plan"]["state"] == "activa"
    assert [p["id"] for p in api("vendorPanel", "ana", action="products")[1]["products"]] == ["p1"]
    assert api("vendorPanel", "ana", action="profile")[1] == {"origin": {"zip": "86400"}}


def test_seller_saves_and_validates(api):
    good = dict(action="profile", save=True, name="Ana", phone="999 000 0000", zip="86400", state="Tab",
                city="Huimanguillo", neighborhood="Centro", street="Calle 1")
    assert api("vendorPanel", "ana", **good)[1]["origin"]["phone"] == "9990000000"
    assert api("vendorPanel", "ana", **{**good, "zip": "1"})[0] == 400
    place = dict(action="pickup", save=True, address="Calle Uno 2", lat=18.0, lng=-93.5)
    assert api("vendorPanel", "ana", **place)[0] == 200
    assert api("vendorPanel", "ana", **{**place, "lat": "nan"})[0] == 400
    assert api("vendorPanel", "ana", action="pickup")[1]["pickup"]["a"] == "Calle Uno 2"


def test_only_verified_admin(api):
    for who in ("", "ana", "falso"):
        assert api("vendorAdmin", admin=who, action="list")[0] == 403
    assert api("vendorAdmin", "jefe", action="list")[0] == 403           # el token va en la cabecera
    assert len(api("vendorAdmin", admin="jefe", action="list")[1]["vendors"]) == 2


def test_admin_approves_and_seller_pays(api, conn):
    assert api("vendorAdmin", admin="jefe", action="grant", id=BETO)[0] == 400
    assert api("vendorAdmin", admin="jefe", action="decide", id=BETO, decision="rechazado")[0] == 400
    assert api("vendorAdmin", admin="jefe", action="decide", id=BETO, decision="aprobado")[0] == 200
    assert api("vendorPanel", "beto", action="products")[0] == 402       # aprobado pero sin cuota
    assert api("vendorAdmin", admin="jefe", action="grant", id=BETO)[0] == 200
    assert api("vendorPanel", "beto", action="products")[1] == {"products": []}
    api("vendorPanel", "beto", action="planReject")
    assert api("vendorPanel", "beto", action="me")[1]["plan"]["state"] == "suspendida"
    assert conn.execute("SELECT count(*) AS n FROM audit_log").fetchone()["n"] == 2


def test_upgrade_fills_existing_database(url, conn, monkeypatch):
    """La base de Neon ya estaba copiada: los datos nuevos salen de la copia fiel."""
    monkeypatch.setattr(db, "sql_statements", lambda n: [])
    migrate.write(conn, DATA)
    monkeypatch.undo()
    db.upgrade(conn)
    db.upgrade(conn)
    row = conn.execute("SELECT email, accepted, origin FROM sellers WHERE id=%s", (ANA,)).fetchone()
    assert row == {"email": "ana@x.com", "accepted": True, "origin": {"zip": "86400"}}


def test_paid_time_survives_suspension(api):
    api("vendorPanel", "ana", action="planReject")
    assert api("vendorPanel", "ana", action="products")[0] == 402
    api("vendorPanel", "ana", action="planAccept")
    assert api("vendorPanel", "ana", action="me")[1]["plan"]["paidUntil"] == FAR


PIC, PIC2 = "data:image/jpeg;base64,AAAA", "data:image/jpeg;base64,BBBB"


def product(**more):
    return {"action": "save", "name": "Gato", "price": "30", "wholesalePrice": 20, "stock": 5, "image": PIC, **more}


def test_seller_uploads_admin_approves_seller_edits(api, conn):
    status, saved = api("vendorPanel", "ana", **product())
    assert status == 200 and saved["pending"]
    pid = saved["id"]
    public = lambda: [p["name"] for p in TestClient(web.app).get("/api/products").json()["products"]]
    assert "Gato" not in public()
    assert api("vendorAdmin", admin="jefe", action="pendingProducts")[1]["products"][0]["id"] == pid
    assert api("vendorAdmin", admin="ana", action="approveProduct", id=pid, name="Gato")[0] == 403
    assert api("vendorAdmin", admin="jefe", action="approveProduct", id=pid, name="Otro")[0] == 409
    assert api("vendorAdmin", admin="jefe", action="approveProduct", id=pid, name="Gato")[0] == 200
    assert "Gato" in public()
    # cambiar precio no pide revisión; cambiar foto sí
    assert api("vendorPanel", "ana", **product(id=pid, price=35, image=None))[1]["pending"] is False
    assert conn.execute("SELECT price_cents, image_url FROM products WHERE id=%s", (pid,)).fetchone() == {
        "price_cents": 3500, "image_url": PIC}
    assert api("vendorPanel", "ana", **product(id=pid, image=PIC2))[1]["pending"] is True


def test_product_rules(api, conn):
    conn.execute("INSERT INTO firestore_docs VALUES ('settings','colors','{\"list\":[{\"name\":\"Rojo\"},{\"name\":\"Azul\"}]}')")
    for bad in ({"name": "a"}, {"price": 0}, {"price": "nan"}, {"wholesalePrice": 31}, {"wholesalePrice": -1},
                {"image": None}, {"image": "http://x/y.jpg"}):
        assert api("vendorPanel", "ana", **product(**bad))[0] == 400, bad
    saved = api("vendorPanel", "ana", **product(colors=["Rojo", "Azul", "Inventado"], colorStock={"Rojo": 2, "Azul": "3"}))[1]
    mine = next(p for p in api("vendorPanel", "ana", action="products")[1]["products"] if p["id"] == saved["id"])
    assert mine["stock"] == 5 and mine["colorStock"] == {"Azul": 3, "Rojo": 2}


def test_nobody_touches_another_sellers_product(api):
    api("vendorAdmin", admin="jefe", action="decide", id=BETO, decision="aprobado")
    api("vendorAdmin", admin="jefe", action="grant", id=BETO)
    assert api("vendorPanel", "beto", **product(id="p1"))[0] == 404
    assert api("vendorPanel", "beto", action="delete", id="p1")[0] == 404
    assert api("vendorPanel", "ana", action="delete", id="p1")[0] == 200
    assert api("vendorPanel", "ana", action="products")[1] == {"products": []}


def test_delete_keeps_order_history(api, conn):
    conn.execute("INSERT INTO orders (id, folio, customer_name, phone, address, total_cents, due_cents) "
                 "VALUES ('o1','F1','C','9990000000','Calle 1',2500,2500)")
    conn.execute("INSERT INTO order_items (order_id, product_id, name, qty, unit_cents) VALUES ('o1','p1','Pulpo',1,2500)")
    assert api("vendorPanel", "ana", action="delete", id="p1")[0] == 200
    assert conn.execute("SELECT name, product_id FROM order_items").fetchone() == {"name": "Pulpo", "product_id": None}
