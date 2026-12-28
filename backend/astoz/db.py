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


# (tabla, columna que demuestra que ya se aplicó, archivo)
UPGRADES = (("sellers", "origin", "upgrade_001.sql"), ("orders", "cash_at", "upgrade_002.sql"),
            ("fee_payments", "decided_at", "upgrade_003.sql"),
            ("orders", "delivered_at", "upgrade_004.sql"),
            ("receipts", "created_at", "upgrade_005.sql"),
            ("ratings", "created_at", "upgrade_006.sql"),
            ("store_settings", "colors", "upgrade_007.sql"),
            ("payouts", "created_at", "upgrade_008.sql"),
            ("push_subs", "updated_at", "upgrade_009.sql"),
            ("announced", "at", "upgrade_010.sql"),
            ("deposit_requests", "created_at", "upgrade_011.sql"))


def upgrade(conn: psycopg.Connection) -> None:
    """Agrega a una base ya creada lo que le falte. Cada cambio se aplica una sola vez."""
    check = "SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name=%s AND column_name=%s"
    for table, column, name in UPGRADES:
        if conn.execute(check, (table, column)).fetchone():
            continue
        with conn.transaction():
            conn.execute("SELECT pg_advisory_xact_lock(742001)")      # dos peticiones a la vez no chocan
            if not conn.execute(check, (table, column)).fetchone():
                for statement in sql_statements(name):
                    conn.execute(statement)
