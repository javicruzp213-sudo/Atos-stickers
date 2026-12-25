"""El servidor responde como lo hará en Vercel."""
from fastapi.testclient import TestClient

from app import app


def test_health_reads_database(url, monkeypatch):
    monkeypatch.setenv("DATABASE_URL", url)
    client = TestClient(app)
    assert client.get("/api/health").json() == {"ok": True, "productos": 0}
    assert client.get("/api/products").json() == {"products": []}
    assert client.get("/").json()["servidor"] == "ASTOZ"


def test_health_explains_problems(monkeypatch):
    client = TestClient(app)
    monkeypatch.delenv("DATABASE_URL", raising=False)
    assert client.get("/api/health").status_code == 503
    monkeypatch.setenv("DATABASE_URL", "postgresql://x:secreta@127.0.0.1:1/x")
    r = client.get("/api/health")
    assert r.status_code == 503 and "secreta" not in r.text
