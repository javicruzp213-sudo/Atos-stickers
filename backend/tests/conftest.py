"""Base PostgreSQL desechable para pruebas: define TEST_DATABASE_URL (se BORRA su esquema public)."""
import os
import pathlib
import sys

import pytest

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))


@pytest.fixture
def url():
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("falta TEST_DATABASE_URL")
    from astoz import db
    with db.connect(url) as c:
        c.execute("DROP SCHEMA public CASCADE; CREATE SCHEMA public")
        c.execute((ROOT / "db" / "schema.sql").read_text())
    return url


@pytest.fixture
def conn(url):
    from astoz import db
    with db.connect(url) as c:
        yield c
