"""Registro de vendedores, documentos, pausa, depósitos y reportes."""
import json
import shutil
import subprocess

import pytest

from astoz import db, migrate, services, vault
from astoz.pricing import User
from test_accounts import ANA, BETO, DATA, PIC, USERS, api  # noqa: F401  (api es el mismo montaje)
from test_admin_orders import do as order_do, order

PHRASE = "frase de prueba bastante larga 123"
NEW = "uidNuevo000005"
FORM = dict(storeName="Tienda Nueva", fullName="Persona de Prueba", birth="1990-05-10", curp="PEPP900510HTCRRR09",
            clabe="646197405601552515", selfie=PIC, ineFront=PIC, ineBack=PIC, consent=True)


@pytest.fixture(autouse=True)
def account(monkeypatch):
    monkeypatch.setenv("VENDOR_KEY", PHRASE)
    monkeypatch.setitem(USERS, "nuevo", User("nuevo@x.com", True, NEW))


def admin(api, action, **more):
    return api("vendorAdmin", admin="jefe", action=action, **more)


def test_register_validates_and_encrypts(api, conn):
    for bad in ({"birth": "2015-05-10"}, {"curp": "PEPP900511HTCRRR09"}, {"clabe": "1" * 18}, {"selfie": "x"},
                {"consent": False}, {"storeName": "ASTOZ"}, {"storeName": "  aná "}):
        assert api("vendorSubmit", "nuevo", **{**FORM, **bad})[0] in (400, 409), bad
    assert api("vendorSubmit", "nadie", **FORM)[0] == 401
    assert api("vendorSubmit", "nuevo", **FORM)[1] == {"status": "revision"}
    assert api("vendorSubmit", "nuevo", **FORM)[0] == 409
    row = conn.execute("SELECT data_enc, clabe_last4 FROM sellers WHERE id=%s", (NEW,)).fetchone()
    assert FORM["curp"] not in row["data_enc"] and row["clabe_last4"] == "2515"
    seen = admin(api, "view", id=NEW)[1]
    assert (seen["curp"], seen["photos"]["selfie"], seen["status"]) == (FORM["curp"], PIC, "revision")


def test_no_key_no_registration(api, monkeypatch):
    monkeypatch.delenv("VENDOR_KEY")
    assert api("vendorSubmit", "nuevo", **FORM)[0] == 503


def test_old_documents_are_asked_to_the_current_store(api, conn, monkeypatch):
    conn.execute("UPDATE sellers SET data_enc='v1.AAAA.AAAA.AAAA' WHERE id=%s", (ANA,))
    sent = []

    class Store:
        def raise_for_status(self): pass
        def json(self): return {"fullName": "Ana Vieja", "curp": "X", "photos": {"selfie": PIC}}
    monkeypatch.setattr(services.httpx, "post", lambda url, **k: sent.append(k["headers"]) or Store())
    seen = admin(api, "view", id=ANA)[1]
    assert seen["fullName"] == "Ana Vieja" and sent == [{"Authorization": "Bearer jefe"}]


def test_pause_and_purge(api, conn):
    assert admin(api, "pause", id=BETO)[0] == 400
    assert admin(api, "pause", id=ANA)[0] == 200
    assert api("vendorPanel", "ana", action="products")[0] == 402
    admin(api, "resume", id=ANA)
    assert api("vendorPanel", "ana", action="products")[0] == 200
    assert admin(api, "purge", id=ANA)[0] == 200
    assert [v["id"] for v in admin(api, "list")[1]["vendors"]] == [BETO]
    assert conn.execute("SELECT available, seller_id FROM products WHERE id='p1'").fetchone() == {"available": False, "seller_id": ANA}


def test_payout_never_exceeds_balance(api, conn):
    order(conn)
    conn.execute("UPDATE order_items SET seller_id=%s", (ANA,))
    order_do(api, "status", status="enviado")
    assert admin(api, "stats")[1]["totals"]["pendingPayout"] == 50.0
    assert admin(api, "payout", id=ANA, amount=60)[0] == 400
    assert admin(api, "payout", id=ANA, amount=50, reference="R1")[1]["balance"] == 0.0
    assert admin(api, "payout", id=ANA, amount=50)[0] == 400
    assert api("vendorPanel", "ana", action="orders")[1]["payouts"][0]["amount"] == 50.0
    out = admin(api, "export", sensitive=True)[1]
    assert out["payoutRows"][0]["reference"] == "R1" and out["sensitive"] == []


@pytest.mark.skipif(not shutil.which("node"), reason="sin Node")
def test_same_encryption_as_current_store(monkeypatch):
    code = """const c=require('crypto');const k=c.scryptSync(process.argv[1],'astoz-vendor-v1',32),iv=c.randomBytes(12),
    x=c.createCipheriv('aes-256-gcm',k,iv),t=Buffer.concat([x.update('acentos ñ','utf8'),x.final()]);
    console.log(['v1',iv.toString('base64'),x.getAuthTag().toString('base64'),t.toString('base64')].join('.'))"""
    sealed = subprocess.run(["node", "-e", code, PHRASE], capture_output=True, text=True, check=True).stdout.strip()
    assert vault.decrypt(sealed, vault.key()) == "acentos ñ"
