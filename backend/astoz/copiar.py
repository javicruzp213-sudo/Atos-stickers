"""Copia Firebase a la base de Neon desde tu computadora, sin instalar nada.

Usa la web de Neon (HTTPS), así que no necesita librerías. En Firebase solo LEE.
La clave y la dirección de la base se usan en el momento: no se guardan en ningún archivo.
"""
from __future__ import annotations

import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

from . import migrate

SCHEMA = Path(__file__).resolve().parent.parent / "db" / "schema.sql"
MAX_BYTES = 60 * 1024 * 1024          # Neon acepta hasta 64 MB por envío


class NeonError(Exception):
    pass


def find_url(text: str) -> str | None:
    """Saca la dirección aunque se pegue con comillas o con el 'psql' de adelante."""
    m = re.search(r"postgres(?:ql)?://[^\s'\"]+", text)
    if not m:
        return None
    u = urllib.parse.urlsplit(m.group(0))
    ok = u.username and u.password and (u.hostname or "").endswith(".neon.tech") and "**" not in u.password
    return m.group(0) if ok else None


def endpoint(url: str) -> str:
    return "https://" + re.sub(r"^[^.]+\.", "api.", urllib.parse.urlsplit(url).hostname) + "/sql"


class Neon:
    def __init__(self, url: str, address: str = ""):
        self.url, self.address = url, address or endpoint(url)

    def _post(self, body: bytes) -> dict:
        headers = {"Neon-Connection-String": self.url, "Content-Type": "application/json",
                   "Neon-Raw-Text-Output": "true", "Neon-Array-Mode": "true", "User-Agent": "astoz"}
        try:
            with urllib.request.urlopen(urllib.request.Request(self.address, data=body, headers=headers),
                                        timeout=180) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            try:
                message = json.load(e)["message"]
            except (ValueError, KeyError, TypeError):
                message = f"error {e.code}"
            raise NeonError(message) from None
        except urllib.error.URLError as e:
            raise NeonError(f"no hay conexión ({e.reason})") from None

    def rows(self, query: str) -> list[list]:
        return self._post(json.dumps({"query": query, "params": []}).encode())["rows"]

    def transaction(self, statements: list[tuple[str, list]]) -> None:
        """Todo en una sola transacción: o se guarda completo o no se guarda nada."""
        body = json.dumps({"queries": [{"query": q, "params": p} for q, p in statements]}).encode()
        if len(body) > MAX_BYTES:
            raise NeonError(f"los datos pesan {len(body) / 1024 / 1024:.0f} MB y el máximo por envío es 60 MB")
        self._post(body)


def schema_statements() -> list[tuple[str, list]]:
    text = re.sub(r"--[^\n]*", "", SCHEMA.read_text(encoding="utf-8"))
    return [(s.strip(), []) for s in text.split(";") if s.strip()]


def copy(db: Neon, data: migrate.Data) -> None:
    """Crea las tablas si faltan y copia. Se niega si la base ya tiene datos."""
    expected = set(re.findall(r"CREATE TABLE (\w+)", SCHEMA.read_text(encoding="utf-8")))
    existing = {r[0] for r in db.rows("SELECT tablename FROM pg_tables WHERE schemaname = 'public'")}
    if not existing & expected:
        db.transaction(schema_statements() + migrate.statements(data))
        return
    if not expected <= existing:
        raise NeonError("la base tiene tablas a medias o de otro programa; usa una base vacía")
    for name in migrate.MUST_BE_EMPTY:
        if db.rows(f"SELECT 1 FROM {name} LIMIT 1"):
            raise NeonError("la base ya tiene datos (¿ya habías hecho la copia?); no se copió nada otra vez")
    db.transaction(migrate.statements(data))


def summary(db: Neon) -> str:
    labels = (("sellers", "Vendedores"), ("products", "Productos"), ("coupons", "Cupones"), ("orders", "Pedidos"),
              ("pc_debtors", "PAY CONTROL: usuarios"), ("pc_payments", "PAY CONTROL: pagos"),
              ("firestore_docs", "Copia fiel (documentos)"))
    return "\n".join(f"  {label:<26}{db.rows(f'SELECT count(*) FROM {table}')[0][0]}" for table, label in labels)


def main() -> int:
    print("1) Arrastra aquí el archivo de la clave de Firebase (o pega su ruta) y presiona Enter:")
    path = input("> ").strip().strip("\"'& ").strip()
    if not os.path.isfile(path):
        print("No encontré ese archivo.")
        return 1
    print("\n2) En Neon pulsa 'Connect', copia la dirección que empieza con postgresql://")
    print("   (con la contraseña visible o usando 'Copy'), pégala aquí con clic derecho y presiona Enter.")
    print("   La pantalla se limpiará para que no quede a la vista.")
    url = find_url(input("> "))
    os.system("cls" if os.name == "nt" else "clear")
    if not url:
        print("Eso no es la dirección completa de Neon. Debe empezar con postgresql://, traer la")
        print("contraseña (no asteriscos) y tener 'neon.tech'.")
        return 1
    data = migrate.read_firebase(path)
    if data is None:
        return 1
    print(migrate.report(data))
    if input("\nEscribe SI y presiona Enter para copiar a Neon: ").strip().lower() not in ("si", "sí"):
        print("No se copió nada.")
        return 0
    print("Copiando...")
    db = Neon(url)
    try:
        copy(db, data)
        print("\nCopia terminada. En Neon quedó:\n" + summary(db))
    except NeonError as e:
        print(f"\nNo se pudo: {str(e).replace(url, '(dirección)')}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
