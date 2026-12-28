"""Chat, huella, recuperar contraseña y seguidores. Firebase, correo y push simulados; la firma de la huella es real."""
import base64
import hashlib
import json

import pytest
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec, rsa

from astoz import access, chat, db, mail, push
from test_accounts import ANA, api  # noqa: F401
from test_notices import SUB, box, post  # noqa: F401

b64 = lambda b: base64.urlsafe_b64encode(b).decode().rstrip("=")
PEM = rsa.generate_private_key(public_exponent=65537, key_size=2048).private_bytes(
    serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()).decode()


@pytest.fixture
def firebase(monkeypatch):
    calls = []
    monkeypatch.setenv("FIREBASE_SERVICE_ACCOUNT", json.dumps({"private_key": PEM, "client_email": "s@x.com", "project_id": "p"}))

    def fake(action, body):
        calls.append((action, body))
        return {"users": [{"localId": ANA}]} if action == "lookup" and body["email"] == ["ana@x.com"] else {}
    monkeypatch.setattr(access, "auth_api", fake)
    return calls


def login(body):
    return post("/api/order/create", {"kind": "vendorLogin", **body})


def client(kind, challenge, key, origin="https://astoz.online"):
    data = json.dumps({"type": kind, "challenge": challenge, "origin": origin}).encode()
    auth = hashlib.sha256(b"astoz.online").digest() + bytes([5]) + b"\0\0\0\0"
    return {"clientData": b64(data), "authData": b64(auth),
            "signature": b64(key.sign(auth + hashlib.sha256(data).digest(), ec.ECDSA(hashes.SHA256())))}


def test_fingerprint(api, conn, firebase):
    key = ec.generate_private_key(ec.SECP256R1())
    public = b64(key.public_key().public_bytes(serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo))
    kid = "huella-de-prueba-123456"
    challenge = api("vendorPanel", "ana", action="bioOptions")[1]["challenge"]
    assert api("vendorPanel", "ana", action="bioSave", id=kid, publicKey=public, **client("webauthn.create", challenge, key))[0] == 200
    challenge = login({"action": "bioStart"})[1]["challenge"]
    good = {"action": "bioLogin", "id": kid, **client("webauthn.get", challenge, key)}
    other = ec.generate_private_key(ec.SECP256R1())
    assert login({"action": "bioLogin", "id": kid, **client("webauthn.get", challenge, other)})[0] == 401
    assert login({"action": "bioLogin", "id": kid, **client("webauthn.get", challenge, key, "https://malo.com")})[0] == 400
    code, out = login(good)
    assert code == 200 and out["uid"] == ANA and out["token"].count(".") == 2
    assert login(good)[0] == 400                                   # no se puede repetir
    api("vendorPanel", "ana", action="bioOff")
    assert login(good)[0] == 404


def test_password_reset(api, conn, box, firebase, monkeypatch):
    monkeypatch.setenv("GMAIL_USER", "a@x.com")
    monkeypatch.setenv("GMAIL_APP_PASSWORD", "x")
    sent = []
    monkeypatch.setattr(mail, "send", lambda to, subject, text, stage="": sent.append(subject.split()[0]))
    assert login({"action": "resetSend", "email": "nadie@x.com"})[0] == 200 and not sent
    assert login({"action": "resetSend", "email": "Ana@x.com"})[0] == 200
    change = lambda code: login({"action": "resetConfirm", "email": "ana@x.com", "code": code, "password": "nueva123"})
    assert change("000000" if sent[0] != "000000" else "111111") == (400, {"error": "Código incorrecto."})
    assert conn.execute("SELECT max(tries) AS t FROM password_resets").fetchone()["t"] == 1
    assert change(sent[0])[0] == 200 and change(sent[0])[0] == 400
    update = [b for a, b in firebase if a == "update"]
    assert len(update) == 1 and update[0]["localId"] == ANA and update[0]["password"] == "nueva123"


def test_chat_expires_only_when_read(api, conn, box, monkeypatch):
    clock = [1_000_000_000]
    monkeypatch.setattr(chat, "_now", lambda: clock[0])
    assert api("vendorPanel", "ana", action="chatSend", text="ayuda")[0] == 200
    clock[0] += 3 * 3600000
    assert api("vendorAdmin", admin="jefe", action="chatList")[1]["chats"][0]["unread"] == 1
    assert api("vendorAdmin", admin="jefe", action="chat", id=ANA)[1]["messages"][0]["text"] == "ayuda"
    api("vendorAdmin", admin="jefe", action="chatSend", id=ANA, text="listo")
    assert api("vendorPanel", "ana", action="chatUnread")[1] == {"unread": 1}
    api("vendorPanel", "ana", action="chat")
    clock[0] += 29 * 60000
    assert len(api("vendorPanel", "ana", action="chat")[1]["messages"]) == 2
    clock[0] += 2 * 60000
    assert api("vendorPanel", "ana", action="chat")[1]["messages"] == []
    assert api("vendorPanel", "beto", action="chat")[0] == 403


def test_followers_get_new_stickers_once(api, conn, box):
    db.upgrade(conn)
    body = {"follow": {"store": "Ana", "device": "d" * 20, "on": True, "subscription": SUB}}
    assert post("/api/push", body)[0] == 200
    assert api("vendorPanel", "ana", action="orders")[1]["followers"] == 1
    assert post("/api/push", {"announce": "p1abc"})[0] == 403
    conn.execute("UPDATE products SET id='sticker001' WHERE id='p1'")
    assert post("/api/push", {"announce": "sticker001"}, "jefe")[1] == {"sent": 1}
    assert post("/api/push", {"announce": "sticker001"}, "jefe")[1] == {"sent": 0}
    post("/api/push", {"follow": {**body["follow"], "on": False}})
    assert api("vendorPanel", "ana", action="orders")[1]["followers"] == 0
