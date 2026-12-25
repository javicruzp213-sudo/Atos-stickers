"""Cifrado de los documentos de vendedores. Mismo formato que la tienda actual (v1.iv.sello.cifrado, AES-256-GCM)."""
from __future__ import annotations

import base64
import hashlib
import os
import re

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM


def key() -> bytes | None:
    k = os.environ.get("VENDOR_KEY", "").strip()
    try:
        raw = bytes.fromhex(k) if re.fullmatch(r"[0-9a-fA-F]{64}", k) else base64.b64decode(k + "=" * (-len(k) % 4))
    except ValueError:
        raw = b""
    if len(raw) == 32:
        return raw
    # frase larga (24+ caracteres), para poder escribirla a mano desde el celular
    return hashlib.scrypt(k.encode(), salt=b"astoz-vendor-v1", n=16384, r=8, p=1, dklen=32) if len(k) >= 24 else None


def encrypt(plain: str, k: bytes) -> str:
    iv = os.urandom(12)
    out = AESGCM(k).encrypt(iv, plain.encode(), None)
    return ".".join(["v1", *(base64.b64encode(x).decode() for x in (iv, out[-16:], out[:-16]))])


def decrypt(sealed: str, k: bytes) -> str | None:
    """None si no se puede abrir (otra clave, dañado o formato desconocido)."""
    try:
        version, iv, tag, data = sealed.split(".")
        if version != "v1":
            return None
        iv, tag, data = (base64.b64decode(x) for x in (iv, tag, data))
        return AESGCM(k).decrypt(iv, data + tag, None).decode()
    except (ValueError, InvalidTag, AttributeError):
        return None
