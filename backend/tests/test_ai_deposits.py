"""Revisión con IA, categorías y solicitudes de depósito. La IA va simulada."""
import json

import httpx
import pytest

from astoz import db, migrate, moderate, push, sellers
from test_accounts import ANA, DATA, api  # noqa: F401
from test_seller_orders import order


@pytest.fixture
def ai(monkeypatch):
    """Lo que "contesta" Gemini; queda registro de cada consulta."""
    state = {"answer": {"resultado": "apto", "categoria": "animales"}, "calls": []}

    def ask(system, data, image):
        state["calls"].append(data)
        if isinstance(state["answer"], Exception):
            raise state["answer"]
        return state["answer"]
    monkeypatch.setenv("GEMINI_API_KEY", "x")
    monkeypatch.setattr(moderate, "_ask", ask)
    return state


@pytest.fixture
def alerts(monkeypatch):
    sent = []
    monkeypatch.setattr(push, "to_admins", lambda conn, title, *a: sent.append(("admin", title)))
    monkeypatch.setattr(push, "to_seller", lambda conn, uid, title, *a: sent.append((uid, title)))
    return sent


PIC, PIC2 = "data:image/jpeg;base64,AAAA", "data:image/jpeg;base64,BBBB"


def save(api, **more):
    body = {"name": "Gato", "price": 30, "wholesalePrice": 20, "stock": 5, "image": PIC, **more}
    return api("vendorPanel", "ana", action="save", **body)


def row(conn, pid):
    return conn.execute("SELECT * FROM products WHERE id=%s", (pid,)).fetchone()


def test_ai_approves_and_categorizes(api, conn, ai):
    status, out = save(api)
    assert status == 200 and out["pending"] is False
    assert row(conn, out["id"])["category"] == "Animales"
    assert api("vendorPanel", "ana", action="me")[1]["categories"] == ["Animales"]
    assert conn.execute("SELECT 1 FROM announced WHERE id=%s", (out["id"],)).fetchone()
    # cambiar solo precio no vuelve a consultar y conserva la categoría
    assert save(api, id=out["id"], price=40)[1]["pending"] is False
    assert len(ai["calls"]) == 1 and row(conn, out["id"])["category"] == "Animales"
    # cambiar la foto sí
    ai["answer"] = {"resultado": "dudoso", "categoria": "Animales"}
    assert save(api, id=out["id"], image=PIC2)[1]["pending"] is True
    assert len(ai["calls"]) == 2


def test_adult_is_rejected_and_nothing_changes(api, conn, ai, alerts):
    pid = save(api)[1]["id"]
    ai["answer"] = {"resultado": "adulto", "categoria": "x"}
    assert save(api, id=pid, image=PIC2)[0] == 422
    assert save(api, name="Otro")[0] == 422
    assert row(conn, pid)["image_url"] == PIC
    assert conn.execute("SELECT count(*) AS n FROM products").fetchone()["n"] == 2
    assert alerts == [("admin", "🚫 Sticker rechazado")] * 2


def test_ai_failure_leaves_it_for_the_admin(api, conn, ai):
    ai["answer"] = KeyError("sin respuesta")
    status, out = save(api, category="Frases")
    assert status == 200 and out["pending"] is True
    assert row(conn, out["id"])["category"] == "Frases"


def test_categorize_missing(api, conn, ai):
    assert api("vendorAdmin", "jefe", action="categorize")[0] == 403
    out = api("vendorAdmin", admin="jefe", action="categorize")[1]
    assert out == {"done": 1, "left": 0, "error": ""}
    assert row(conn, "p1")["category"] == "Animales"


def test_clean_category():
    assert moderate.clean_category("  anime!! ", ["Anime"]) == "Anime"
    assert moderate.clean_category("películas_<b>", []) == "Películasb"
    assert moderate.clean_category("Sin categoría", []) == ""


def test_deposit_request(api, conn, alerts):
    assert api("vendorPanel", "ana", action="depositAsk")[0] == 400
    order(conn, "o1")
    balance = next(v for v in sellers._finance(conn)[0]["vendors"] if v["id"] == ANA)["balance"]
    assert balance > 0
    for _ in range(2):
        assert api("vendorPanel", "ana", action="depositAsk")[1]["deposit"]["amount"] == balance
    assert alerts == [("admin", "💰 Solicitud de depósito")]
    assert api("vendorPanel", "ana", action="orders")[1]["deposit"]["amount"] == balance
    assert api("vendorAdmin", admin="jefe", action="list")[1]["depositRequests"] == 1
    assert api("vendorAdmin", admin="jefe", action="deposits")[1]["deposits"][0]["uid"] == ANA
    assert api("vendorAdmin", admin="jefe", action="depositDismiss", id=ANA)[0] == 200
    assert api("vendorPanel", "ana", action="orders")[1]["deposit"] is None
    api("vendorPanel", "ana", action="depositAsk")
    assert api("vendorAdmin", admin="jefe", action="payout", id=ANA, amount=balance)[0] == 200
    assert api("vendorAdmin", admin="jefe", action="deposits")[1]["deposits"] == []
    assert (ANA, "💰 Depósito enviado") in alerts


def test_gemini_request_and_answer(monkeypatch):
    seen = {}

    def post(url, **kw):
        seen.update(kw, url=url)
        answer = {"candidates": [{"content": {"parts": [{"text": '{"resultado":"apto","categoria":"autos"}'}]}}]}
        return httpx.Response(200, json=answer, request=httpx.Request("POST", url))
    monkeypatch.setenv("GEMINI_API_KEY", "clave")
    monkeypatch.setattr(httpx, "post", post)
    assert moderate.review(PIC, "Vocho", "", "", []) == ("apto", "Autos")
    assert seen["headers"] == {"x-goog-api-key": "clave"}
    assert seen["json"]["contents"][0]["parts"][1]["inlineData"] == {"mimeType": "image/jpeg", "data": "AAAA"}


def test_old_deposit_requests_are_kept(url, conn, monkeypatch):
    old = {"kind": "depreq", "uid": ANA, "storeName": "Ana", "amount": 12.5, "status": "pendiente", "createdAt": 1700000000000}
    monkeypatch.setattr(db, "sql_statements", lambda n: [])
    migrate.write(conn, {**DATA, "vendorDocs": {f"dep_{ANA}": old}})
    monkeypatch.undo()
    db.upgrade(conn)
    assert sellers.pending_deposit(conn, ANA) == {"amount": 12.5, "at": 1700000000000}
