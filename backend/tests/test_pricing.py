import sys, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from decimal import Decimal as D
import pytest
from astoz.pricing import *

S = Settings()
def P(id="p1", **k):
    base = dict(name="Calavera", price=D("25"), wholesale_price=D("12"), stock=30)
    base.update(k); return Product(id, **base)
def it(id="p1", qty=1, color=""): return Item(id, qty, color)
def err(fn, *a, **k):
    with pytest.raises(OrderError) as e: fn(*a, **k)
    return e.value

def test_precio_normal_y_mayoreo():
    q = quote_order([it(qty=9)], {"p1": P()}, S, shipping_price=D("100"))
    assert q.lines[0].price == 25 and not q.lines[0].wholesale and q.subtotal == 225
    q = quote_order([it(qty=10)], {"p1": P()}, S, shipping_price=D("100"))
    assert q.lines[0].price == 12 and q.lines[0].wholesale and q.subtotal == 120

def test_mayoreo_suma_colores():
    p = P(colors=["Rojo", "Azul"], color_stock={"Rojo": 20, "Azul": 20})
    q = quote_order([it(qty=5, color="Rojo"), it(qty=5, color="Azul")], {"p1": p}, S, shipping_price=D("90"))
    assert all(l.wholesale for l in q.lines) and q.lines[0].name == "Calavera · Rojo"
    assert q.stock_updates["p1"] == {"stock": 20, "color_stock": {"Rojo": 15, "Azul": 15}}

def test_envio_gratis_desde_minimo():
    q = quote_order([it(qty=31)], {"p1": P(stock=None, wholesale_price=D("0"))}, S, shipping_price=D("80"))   # 775 < 799
    assert not q.free_shipping and q.shipping == 80 and q.total == 855
    q = quote_order([it(id="a", qty=32)], {"a": P("a", stock=None, wholesale_price=D("0"))}, S)  # 800
    assert q.free_shipping and q.shipping == 0 and q.total == 800
    e = err(quote_order, [it()], {"p1": P()}, S)                              # sin tarifa
    assert e.code == 422

def test_stock_y_disponibilidad():
    assert err(quote_order, [it(qty=31)], {"p1": P()}, S, shipping_price=D(1)).message == 'De "Calavera" solo quedan 30.'
    assert err(quote_order, [it()], {"p1": P(stock=0)}, S, shipping_price=D(1)).message == '"Calavera" se agotó.'
    assert err(quote_order, [it()], {"p1": P(available=False)}, S, shipping_price=D(1)).code == 409
    assert err(quote_order, [it()], {}, S, shipping_price=D(1)).code == 409
    assert err(quote_order, [it()], {"p1": P(pending=True)}, S, shipping_price=D(1)).message.endswith("todavía no está disponible.")

def test_stock_por_color_y_color_obligatorio():
    p = P(colors=["Rojo"], color_stock={"Rojo": 2})
    assert err(quote_order, [it(qty=3, color="Rojo")], {"p1": p}, S, shipping_price=D(1)).message == 'De "Calavera" en Rojo solo quedan 2.'
    assert err(quote_order, [it(color="Verde")], {"p1": p}, S, shipping_price=D(1)).message == 'Elige un color disponible para "Calavera".'

def test_cuota_de_vendedor():
    p = P(seller_id="s1")
    assert err(quote_order, [it()], {"p1": p}, S, shipping_price=D(1), seller_paid_until={"s1": 100}, now_ms=200).message.endswith("no está disponible por ahora.")
    assert quote_order([it()], {"p1": p}, S, shipping_price=D(1), seller_paid_until={"s1": 300}, now_ms=200).total == 26

def test_cupon():
    q = quote_order([it(qty=4)], {"p1": P()}, S, coupon=Coupon("NAVI", D("15")), shipping_price=D("50"))
    assert q.subtotal == 100 and q.discount == 15 and q.total == 135            # el cupón no descuenta el envío
    assert err(quote_order, [it()], {"p1": P()}, S, coupon=Coupon("X", D("10"), active=False), shipping_price=D(1)).code == 409
    assert err(quote_order, [it()], {"p1": P()}, S, coupon=Coupon("X", D("10"), max_uses=2, uses=2), shipping_price=D(1)).code == 409
    c = Coupon("MIO", D("10"), email="Ana@x.com")
    assert err(quote_order, [it()], {"p1": P()}, S, coupon=c, user=None, shipping_price=D(1)).message.startswith("Ese cupón es de otra cuenta")
    assert err(quote_order, [it()], {"p1": P()}, S, coupon=c, user=User("ana@x.com", False), shipping_price=D(1)).code == 409
    assert quote_order([it()], {"p1": P()}, S, coupon=c, user=User("ana@x.com", True), shipping_price=D(1)).discount == D("2.50")

def test_redondeo_a_centavos():
    p = P(price=D("19.99"), wholesale_price=D("0"), stock=None)
    q = quote_order([it(qty=3)], {"p1": p}, S, coupon=Coupon("C", D("15")), shipping_price=D("0.005"))
    assert q.subtotal == D("59.97") and q.discount == D("9.00") and q.shipping == D("0.01") and q.total == D("50.98")

def test_efectivo_en_el_local():
    p = P(seller_id="s1")
    q = quote_order([it()], {"p1": p}, S, pickup=True, cash_sellers={"s1"})
    assert q.shipping == 0 and q.pickup
    assert err(quote_order, [it()], {"p1": p}, S, pickup=True, cash_sellers=set()).code == 409
    mix = {"p1": P(seller_id="s1"), "p2": P("p2", seller_id="s2")}
    assert err(quote_order, [it(), it("p2")], mix, S, pickup=True, cash_sellers={"s1", "s2"}).code == 409

def test_total_esperado():
    e = err(quote_order, [it()], {"p1": P()}, S, shipping_price=D("100"), expected_total=D("120"))
    assert e.code == 409 and e.total == 125
    assert quote_order([it()], {"p1": P()}, S, shipping_price=D("100"), expected_total=D("124.5")).total == 125

def test_anticipo_solo_mayoreo_y_con_envio():
    base = dict(settings=S, shipping_price=D("100"), plan="anticipo")
    q = quote_order([it(qty=10)], {"p1": P()}, S, shipping_price=D("100"), plan="anticipo")
    assert q.plan == "anticipo" and q.total == 220 and q.due == 110
    assert quote_order([it(qty=2)], {"p1": P()}, S, shipping_price=D("100"), plan="anticipo").plan == "total"
    assert quote_order([it(qty=10)], {"p1": P(seller_id="s")}, S, pickup=True, cash_sellers={"s"}, plan="anticipo").plan == "total"

def test_validar_carrito():
    assert validate_items([{"id": "p1", "qty": "3", "color": "Rojo"}])[0].qty == 3
    for bad in [[], None, [{"id": "p 1", "qty": 1}], [{"id": "p1", "qty": 0}], [{"id": "p1", "qty": 1001}],
                [{"id": "p1", "qty": "x"}], [{"id": "p1", "qty": 1}, {"id": "p1", "qty": 2}], [{"id": "p1", "qty": 1}] * 41]:
        assert err(validate_items, bad).code == 400
    assert len(validate_items([{"id": "p1", "qty": 1, "color": "A"}, {"id": "p1", "qty": 1, "color": "B"}])) == 2
