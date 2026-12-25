"""Prueba la copia por la web con un Neon de mentira que usa el PostgreSQL local."""
import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest
from psycopg import RawCursor

from astoz import copiar

URL = "postgresql://u:secreta@ep-x-pooler.c-2.us-east-2.aws.neon.tech/neondb?sslmode=require"
DATA = {
    "vendors": {"v1": {"storeName": "Tienda Ñ", "status": "aprobado", "pickup": {"a": "Calle 1", "lat": 19.4}}},
    "products": {"p1": {"name": "Pulpo", "price": 25.5, "available": True, "stock": 3, "colors": ["Rojo"]}},
    "orders": {"o1": {"folio": "A-1", "total": 51, "createdAt": 1766000000000, "pickupLoc": {"a": "Calle 1"},
                      "items": [{"id": "p1", "qty": 2, "price": 25.5, "name": "Pulpo"}]}},
    "pagosUsuarios": {"u1": {"name": "Ana", "owed": 100}},
    "pagosRegistros": {"g1": {"debtorId": "u1", "amount": 40, "date": "2026-12-01", "status": "verificado"}},
    "pagosFotos": {"g1": {"img": "data:image/png;base64,AAAA"}},
}


@pytest.fixture
def neon(conn):
    conn.execute("DROP SCHEMA public CASCADE; CREATE SCHEMA public")

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def do_POST(self):
            assert self.headers["Neon-Connection-String"] == URL
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            try:
                with conn.transaction(), RawCursor(conn) as cur:
                    for q in body.get("queries", [body]):
                        cur.execute(q["query"], q["params"] or None)
                    rows = [list(r.values()) for r in cur.fetchall()] if "query" in body else []
                status, out = 200, {"rows": rows}
            except Exception as e:
                status, out = 400, {"message": str(e)}
            self.send_response(status)
            self.end_headers()
            self.wfile.write(json.dumps(out, default=str).encode())

    server = HTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield copiar.Neon(URL, f"http://127.0.0.1:{server.server_port}/sql")
    server.shutdown()


def test_address():
    assert copiar.find_url(f"psql '{URL}'") == URL
    assert copiar.find_url(URL.replace("secreta", "****************")) is None
    assert copiar.find_url("hola") is None
    assert copiar.endpoint(URL) == "https://api.c-2.us-east-2.aws.neon.tech/sql"


def test_copy_creates_tables_and_data(neon, conn):
    copiar.copy(neon, DATA)
    assert conn.execute("SELECT total_cents FROM orders").fetchone()["total_cents"] == 5100
    assert conn.execute("SELECT unit_cents, product_id FROM order_items").fetchone() == {"unit_cents": 2550, "product_id": "p1"}
    assert bytes(conn.execute("SELECT receipt_blob FROM pc_payments").fetchone()["receipt_blob"]).startswith(b"data:")
    assert conn.execute("SELECT name FROM sellers").fetchone()["name"] == "Tienda Ñ"
    assert "Pedidos" in copiar.summary(neon)


def test_second_copy_refused(neon, conn):
    copiar.copy(neon, DATA)
    with pytest.raises(copiar.NeonError, match="ya tiene datos"):
        copiar.copy(neon, DATA)


def test_failure_leaves_nothing(neon, conn, monkeypatch):
    good = copiar.migrate.statements(DATA)
    monkeypatch.setattr(copiar.migrate, "statements", lambda d: good + [("SELECT 1/0", [])])
    with pytest.raises(copiar.NeonError):
        copiar.copy(neon, DATA)
    assert conn.execute("SELECT count(*) AS n FROM pg_tables WHERE schemaname='public'").fetchone()["n"] == 0
