from datetime import datetime, timezone

import pytest

from astoz import migrate, orders

NOW = datetime(2026, 12, 1, tzinfo=timezone.utc)
FUTURE = 4102444800000


def sample():
    return {
        "vendors": {"v1": {"storeName": "Dino", "status": "aprobado", "cashPickup": True,
                           "plan": {"accepted": True, "paidUntil": FUTURE}, "pickup": {"a": "Calle", "lat": 20.6, "lng": -87.1}},
                    "v2": {"storeName": "Nueva", "status": "revision", "data": "v1.cifrado"}},
        "products": {"p1": {"name": "Calavera", "price": 25, "wholesalePrice": 12, "available": True, "stock": 8,
                            "colors": ["Rojo", "Azul"], "colorStock": {"Rojo": 5, "Azul": 3}, "sellerId": "v1"},
                     "p2": {"name": "Huérfano", "price": 10, "available": True, "stock": -1, "sellerId": "nadie"}},
        "coupons": {"NAVI": {"percent": 10, "maxUses": 5, "uses": 1}},
        "orders": {"o1": {"folio": "ASTOZ1", "name": "Ana", "phone": "984", "address": "x", "total": 45.5, "due": 45.5,
                          "status": "pendiente", "stockDeducted": True, "createdAt": NOW, "coupon": {"code": "BORRADO"},
                          "items": [{"id": "p1", "qty": 2, "price": 25, "color": "Rojo", "sellerId": "v1", "name": "Calavera · Rojo"},
                                    {"id": "ya-no-existe", "qty": 1, "price": 5, "name": "Viejo"}]},
                   "o2": {"folio": "ASTOZ1", "total": 10}},
        "receipts": {"o1": {"image": "data:image/jpeg;base64,AA==", "createdAt": NOW}},
        "pagosUsuarios": {"d1": {"name": "Luis", "owed": 500}},
        "pagosRegistros": {"g1": {"debtorId": "d1", "amount": 100.25, "date": "2026-12-01", "status": "verificado"},
                           "g2": {"debtorId": "nadie", "amount": 1}},
        "pagosFotos": {"g1": {"img": "v1.abc", "enc": True}},
        "settings": {"store": {"wholesaleMin": 12, "freeShippingMin": 900}},
    }


def test_reporte_no_muestra_datos_personales():
    text = migrate.report(sample())
    assert "$55.50" in text and "Avisos: 4" in text
    assert "Ana" not in text and "Luis" not in text


def test_copia_completa(conn):
    migrate.write(conn, sample())
    one = lambda q: conn.execute(q).fetchone()
    total = sum(len(d) for d in sample().values())
    assert one("SELECT count(*) FROM firestore_docs")["count"] == total
    assert one("SELECT folio, total_cents, coupon_code, receipt_sent_at FROM orders WHERE id='o1'") == {
        "folio": "ASTOZ1", "total_cents": 4550, "coupon_code": None, "receipt_sent_at": NOW}
    assert one("SELECT folio FROM orders WHERE id='o2'")["folio"] == "SIN-o2"
    assert one("SELECT count(*) FROM order_items WHERE product_id IS NULL")["count"] == 1
    assert one("SELECT available, stock, seller_id FROM products WHERE id='p2'") == {"available": False, "stock": 0, "seller_id": None}
    assert one("SELECT stock FROM product_colors WHERE color='Azul'")["stock"] == 3
    assert one("SELECT status FROM sellers WHERE id='v2'")["status"] == "pendiente"
    assert one("SELECT data->>'data' AS d FROM firestore_docs WHERE id='v2'")["d"] == "v1.cifrado"
    assert one("SELECT amount_cents, receipt_blob FROM pc_payments") == {"amount_cents": 10025, "receipt_blob": b"v1.abc"}
    assert one("SELECT wholesale_min, free_shipping_cents FROM store_settings") == {"wholesale_min": 12, "free_shipping_cents": 90000}
    assert orders.load_products(conn, ["p1"])["p1"].color_stock == {"Azul": 3, "Rojo": 5}


def test_no_copia_encima_de_datos(conn):
    migrate.write(conn, sample())
    with pytest.raises(RuntimeError):
        migrate.write(conn, sample())


def test_lee_todas_las_colecciones():
    class Doc:
        id = "a"
        def to_dict(self): return {"x": 1}

    class Col:
        id = "boxes"
        def stream(self): return [Doc()]

    class Client:
        def collections(self): return [Col()]

    assert migrate.read_firestore(Client()) == {"boxes": {"a": {"x": 1}}}
