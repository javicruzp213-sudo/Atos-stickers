"""Mis cupones, personalizados y calificaciones."""
from fastapi.testclient import TestClient

from astoz import app as web, db, migrate
from test_accounts import DATA, PIC, api  # noqa: F401  (api es el mismo montaje)
from test_admin_orders import OID, do, order

client = TestClient(web.app)


def test_my_coupons_only_for_verified_owner(api, conn):
    conn.execute("""INSERT INTO coupons (code, percent, active, max_uses, uses, email) VALUES
                    ('ANA10',10,TRUE,0,0,'Ana@x.com'), ('ANA20',20,TRUE,0,0,'ana@x.com'),
                    ('GASTADO',50,TRUE,1,1,'ana@x.com'), ('OTRO',30,TRUE,0,0,'beto@x.com')""")
    assert [c["code"] for c in api("mine", "ana")[1]["coupons"]] == ["ANA20", "ANA10"]
    assert api("mine", "nadie")[1] == {"coupons": []}


def test_custom_request_flow(api):
    good = dict(image=PIC, size="10 cm", name="Cliente", phone="9990000000", notes="x")
    assert api("custom", **{**good, "phone": "1"})[0] == 400
    assert api("custom", **{**good, "image": "data:image/png;base64,AAAA"})[0] == 400
    assert api("custom", **good)[1]["folio"].startswith("PERS")
    [row] = api("storeAdmin", admin="jefe", action="custom")[1]["custom"]
    assert api("storeAdmin", admin="ana", action="custom")[0] == 403
    assert api("storeAdmin", admin="jefe", action="customDone", id=row["id"])[0] == 200
    assert api("storeAdmin", admin="jefe", action="customDelete", id=row["id"])[0] == 200
    assert api("storeAdmin", admin="jefe", action="custom")[1]["custom"] == []


def test_rating_once_after_shipping(api, conn):
    order(conn)
    send = lambda **more: client.post("/api/order/rating", json={"orderId": OID, "stars": 5, "comment": "Muy bien", **more})
    assert send().status_code == 409
    do(api, "status", status="entregado")
    assert send(stars=6).status_code == 400
    assert send().status_code == 200
    assert send(stars=1).status_code == 409
    assert client.get("/api/reviews").json() == {"count": 1, "average": 5.0, "recent": [{"stars": 5, "comment": "Muy bien"}]}
    assert do(api, "orders")[1]["orders"][0]["rating"]["stars"] == 5


def test_old_ratings_and_custom_come_from_the_copy(url, conn):
    migrate.write(conn, {**DATA, "ratings": {"o1": {"stars": 4, "comment": "ok bien", "createdAt": "2026-12-01T10:00:00+00:00"},
                                             "o2": {"stars": "mal"}},
                         "custom": {"c1": {"folio": "PERSX", "name": "N", "phone": "9990000000", "status": "atendido"}}})
    db.upgrade(conn)
    assert conn.execute("SELECT order_id, stars FROM ratings").fetchall() == [{"order_id": "o1", "stars": 4}]
    assert conn.execute("SELECT folio, status FROM custom_requests").fetchone() == {"folio": "PERSX", "status": "atendido"}
