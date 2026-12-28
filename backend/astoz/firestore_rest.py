"""Lee Firestore por su API web usando solo la biblioteca de Python (no hay nada que instalar).

Solo hace consultas: nunca escribe ni borra.
"""
from __future__ import annotations

import base64
import hashlib
import json
import time
import urllib.parse
import urllib.request
from datetime import datetime

TOKEN_URL = "https://oauth2.googleapis.com/token"
SCOPE = "https://www.googleapis.com/auth/datastore"


def _der(data: bytes, i: int) -> tuple[bytes, int]:
    """Lee un elemento DER: devuelve su contenido y dónde empieza el siguiente."""
    n, i = data[i + 1], i + 2
    if n & 0x80:
        size = n & 0x7F
        n, i = int.from_bytes(data[i:i + size], "big"), i + size
    return data[i:i + n], i + n


def _rsa_numbers(pem: str) -> tuple[int, int]:
    """(módulo, exponente privado) de una clave PKCS#8 como la de las cuentas de servicio."""
    der = base64.b64decode("".join(l for l in pem.splitlines() if l and "-----" not in l))
    body, _ = _der(der, 0)
    _, i = _der(body, 0)                       # versión
    _, i = _der(body, i)                       # algoritmo
    wrapped, _ = _der(body, i)
    key, _ = _der(wrapped, 0)
    _, i = _der(key, 0)                        # versión
    n, i = _der(key, i)
    _, i = _der(key, i)                        # exponente público
    d, _ = _der(key, i)
    return int.from_bytes(n, "big"), int.from_bytes(d, "big")


def rs256(message: bytes, pem: str) -> bytes:
    n, d = _rsa_numbers(pem)
    size = (n.bit_length() + 7) // 8
    tail = bytes.fromhex("3031300d060960864801650304020105000420") + hashlib.sha256(message).digest()
    block = b"\x00\x01" + b"\xff" * (size - len(tail) - 3) + b"\x00" + tail
    return pow(int.from_bytes(block, "big"), d, n).to_bytes(size, "big")


def _b64(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def _request(url: str, token: str = "", body: bytes | None = None) -> dict:
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    if body is not None:
        headers["Content-Type"] = "application/json" if token else "application/x-www-form-urlencoded"
    with urllib.request.urlopen(urllib.request.Request(url, data=body, headers=headers), timeout=60) as r:
        return json.load(r)


def access_token(key: dict, scope: str = "") -> str:
    now = int(time.time())
    claims = {"iss": key["client_email"], "scope": scope or SCOPE, "aud": TOKEN_URL, "iat": now, "exp": now + 3600}
    head = _b64(json.dumps({"alg": "RS256", "typ": "JWT"}).encode()) + "." + _b64(json.dumps(claims).encode())
    jwt = head + "." + _b64(rs256(head.encode(), key["private_key"]))
    body = urllib.parse.urlencode({"grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer", "assertion": jwt})
    return _request(TOKEN_URL, body=body.encode())["access_token"]


def decode(value: dict):
    """Convierte un valor de la API de Firestore a un valor de Python."""
    kind, v = next(iter(value.items()))
    if kind == "mapValue":
        return {k: decode(x) for k, x in v.get("fields", {}).items()}
    if kind == "arrayValue":
        return [decode(x) for x in v.get("values", [])]
    if kind == "integerValue":
        return int(v)
    if kind == "doubleValue":
        return float(v)
    if kind == "timestampValue":
        return datetime.fromisoformat(v.replace("Z", "+00:00"))
    if kind == "bytesValue":
        return base64.b64decode(v)
    if kind == "geoPointValue":
        return {"lat": v.get("latitude", 0), "lng": v.get("longitude", 0)}
    return None if kind == "nullValue" else v


def read_all(key: dict) -> dict[str, dict[str, dict]]:
    token = access_token(key)
    root = f'https://firestore.googleapis.com/v1/projects/{urllib.parse.quote(key["project_id"])}/databases/(default)/documents'
    names, page = [], ""
    while True:
        r = _request(root + ":listCollectionIds", token, json.dumps({"pageToken": page} if page else {}).encode())
        names += r.get("collectionIds", [])
        page = r.get("nextPageToken", "")
        if not page:
            break
    data: dict[str, dict[str, dict]] = {}
    for name in names:
        docs, page = {}, ""
        while True:
            query = urllib.parse.urlencode({"pageSize": 100, **({"pageToken": page} if page else {})})
            r = _request(f"{root}/{urllib.parse.quote(name)}?{query}", token)
            for d in r.get("documents", []):
                docs[d["name"].rsplit("/", 1)[1]] = {k: decode(v) for k, v in d.get("fields", {}).items()}
            page = r.get("nextPageToken", "")
            if not page:
                break
        data[name] = docs
    return data
