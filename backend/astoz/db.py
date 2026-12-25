"""Conexión a PostgreSQL. Una conexión por petición; cada bloque `with` es una transacción."""
import os
import re
from pathlib import Path

import psycopg
from psycopg.rows import dict_row

SQL_DIR = Path(__file__).resolve().parent.parent / "db"


def connect(url: str | None = None) -> psycopg.Connection:
    # Neon reparte las conexiones (pooler): no se deben preparar consultas en el servidor
    return psycopg.connect(url or os.environ["DATABASE_URL"], row_factory=dict_row, autocommit=True,
                           prepare_threshold=None, connect_timeout=10)


def sql_statements(name: str) -> list[str]:
    text = re.sub(r"--[^\n]*", "", (SQL_DIR / name).read_text(encoding="utf-8"))
    return [s.strip() for s in text.split(";") if s.strip()]


def upgrade(conn: psycopg.Connection) -> None:
    """Agrega a una base ya creada lo que le falte. Solo trabaja la primera vez."""
    check = "SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='sellers' AND column_name='origin'"
    if conn.execute(check).fetchone():
        return
    with conn.transaction():
        conn.execute("SELECT pg_advisory_xact_lock(742001)")      # dos peticiones a la vez no chocan
        if not conn.execute(check).fetchone():
            for statement in sql_statements("upgrade_001.sql"):
                conn.execute(statement)
