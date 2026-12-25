"""Reglas de precio, stock, cupones y totales del pedido.

Es la misma lógica que hoy corre en api/order/create.js, pasada a Python con Decimal
(dinero exacto, sin errores de punto flotante). No depende de ninguna librería externa
ni de la base de datos: recibe datos y devuelve el pedido calculado, así se prueba sola.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from decimal import ROUND_HALF_UP, Decimal
from typing import Any, Optional

D = Decimal
CENT = D("0.01")


def cents(n: Any) -> Decimal:
    """Redondea a centavos (mitad hacia arriba, igual que Math.round en el sitio actual)."""
    return D(str(n)).quantize(CENT, rounding=ROUND_HALF_UP)


class OrderError(Exception):
    """Error que se muestra al cliente. code: 400 datos, 409 conflicto, 422 sin envío, 429 muchos intentos."""

    def __init__(self, code: int, message: str, total: Optional[Decimal] = None):
        super().__init__(message)
        self.code, self.message, self.total = code, message, total


@dataclass
class Settings:
    deposit_percent: int = 50
    wholesale_min: int = 10
    free_shipping_min: Decimal = D("799")


@dataclass
class Product:
    id: str
    name: str
    price: Decimal
    wholesale_price: Decimal = D("0")
    available: bool = True
    stock: Optional[int] = None            # None = sin límite
    colors: list[str] = field(default_factory=list)
    color_stock: Optional[dict[str, int]] = None
    pending: bool = False                  # vendedor sin aprobar
    seller_id: str = ""


@dataclass
class Coupon:
    code: str
    percent: Decimal
    active: bool = True
    max_uses: int = 0                      # 0 = sin límite
    uses: int = 0
    email: Optional[str] = None            # si existe, solo esa cuenta verificada lo usa


@dataclass
class User:
    email: str
    verified: bool = False
    uid: str = ""


@dataclass
class Item:
    id: str
    qty: int
    color: str = ""


_ID = re.compile(r"^[A-Za-z0-9_-]{1,60}$")


def validate_items(raw: Any) -> list[Item]:
    if not isinstance(raw, list) or not raw or len(raw) > 40:
        raise OrderError(400, "Carrito no válido")
    items: list[Item] = []
    for i in raw:
        try:
            qty = int(float(i.get("qty")))
        except (TypeError, ValueError, AttributeError):
            raise OrderError(400, "Carrito no válido")
        item = Item(str(i.get("id") or ""), qty, str(i.get("color") or "")[:24])
        if not _ID.match(item.id) or not 1 <= item.qty <= 1000:
            raise OrderError(400, "Carrito no válido")
        items.append(item)
    if len({(i.id, i.color) for i in items}) != len(items):
        raise OrderError(400, "Carrito no válido")
    return items


def coupon_ok(c: Optional[Coupon]) -> bool:
    return bool(c) and c.active and 0 < c.percent <= 100 and (not c.max_uses or c.uses < c.max_uses)


def coupon_for_user(c: Coupon, user: Optional[User]) -> bool:
    return not c.email or (user is not None and user.verified and user.email.lower() == c.email.lower())


def unit_price(p: Product, total_qty: int, wholesale_min: int) -> tuple[Decimal, bool]:
    if total_qty >= wholesale_min and p.wholesale_price > 0:
        return p.wholesale_price, True
    return p.price, False


@dataclass
class Line:
    id: str
    name: str
    color: str
    qty: int
    price: Decimal
    wholesale: bool
    amount: Decimal
    seller_id: str


def build_lines(items: list[Item], products: dict[str, Product], settings: Settings,
                seller_paid_until: Optional[dict[str, int]] = None, now_ms: int = 0):
    """Valida disponibilidad y calcula cada renglón. Devuelve (renglones, cambios de stock por sticker)."""
    total: dict[str, int] = {}
    for i in items:                                    # las piezas se suman entre colores
        total[i.id] = total.get(i.id, 0) + i.qty
    for pid in total:
        p = products.get(pid)
        if p is None or not p.available:
            raise OrderError(409, "Un sticker de tu carrito ya no está disponible.")
        if p.stock is not None and p.stock < total[pid]:
            raise OrderError(409, f'De "{p.name}" solo quedan {p.stock}.' if p.stock > 0 else f'"{p.name}" se agotó.')
    per_color = lambda p: bool(p.color_stock is not None and p.colors)
    lines: list[Line] = []
    for i in items:
        p = products[i.id]
        has_colors = bool(p.colors)
        if p.pending:
            raise OrderError(409, f'"{p.name}" todavía no está disponible.')
        if seller_paid_until is not None and p.seller_id and not seller_paid_until.get(p.seller_id, 0) > now_ms:
            raise OrderError(409, f'"{p.name}" no está disponible por ahora.')
        if has_colors and i.color not in p.colors:
            raise OrderError(409, f'Elige un color disponible para "{p.name}".')
        if per_color(p):
            left = int(p.color_stock.get(i.color, 0) or 0)
            if left < i.qty:
                raise OrderError(409, f'De "{p.name}" en {i.color} solo quedan {left}.' if left > 0 else f'"{p.name}" en {i.color} se agotó.')
        unit, wholesale = unit_price(p, total[i.id], settings.wholesale_min)
        lines.append(Line(i.id, f"{p.name} · {i.color}" if has_colors else p.name, i.color if has_colors else "",
                          i.qty, unit, wholesale, cents(unit * i.qty), p.seller_id))
    updates: dict[str, dict[str, Any]] = {}
    for pid in total:
        p, upd = products[pid], {}
        if p.stock is not None:
            upd["stock"] = p.stock - total[pid]
        if per_color(p):
            cs = dict(p.color_stock)
            for i in items:
                if i.id == pid:
                    cs[i.color] = int(cs.get(i.color, 0) or 0) - i.qty
            upd["color_stock"] = cs
        updates[pid] = upd
    return lines, updates


@dataclass
class Quote:
    lines: list[Line]
    pieces: int
    subtotal: Decimal
    discount: Decimal
    shipping: Decimal
    total: Decimal
    plan: str
    due: Decimal
    free_shipping: bool
    pickup: bool
    coupon: Optional[Coupon]
    stock_updates: dict[str, dict[str, Any]]


def quote_order(items: list[Item], products: dict[str, Product], settings: Settings, *,
                pickup: bool = False, coupon: Optional[Coupon] = None, user: Optional[User] = None,
                shipping_price: Optional[Decimal] = None, expected_total: Optional[Decimal] = None,
                plan: str = "total", cash_sellers: Optional[set[str]] = None,
                seller_paid_until: Optional[dict[str, int]] = None, now_ms: int = 0) -> Quote:
    """Calcula el pedido completo. El envío (tarifa de paquetería) lo trae quien llama: aquí solo se aplica."""
    lines, updates = build_lines(items, products, settings, seller_paid_until, now_ms)
    pieces = sum(l.qty for l in lines)
    subtotal = cents(sum((l.amount for l in lines), D("0")))
    if pickup:
        sellers = {l.seller_id for l in lines}
        if len(sellers) > 1 or any(l.seller_id and l.seller_id not in (cash_sellers or set()) for l in lines):
            raise OrderError(409, "El pago en efectivo solo aplica a stickers de una misma tienda que lo acepte. Separa tus stickers o paga con envío.")
    free = subtotal >= settings.free_shipping_min
    if coupon is not None:
        if not coupon_ok(coupon):
            raise OrderError(409, "Ese cupón ya no es válido. Quítalo para continuar.")
        if not coupon_for_user(coupon, user):
            raise OrderError(409, "Ese cupón es de otra cuenta. Quítalo para continuar.")
    discount = cents(subtotal * coupon.percent / 100) if coupon else D("0.00")
    if pickup or free:
        shipping = D("0.00")
    else:
        if shipping_price is None:
            raise OrderError(422, "No hay envío disponible para esa dirección")
        shipping = cents(shipping_price)
    total = cents(subtotal - discount + shipping)
    if expected_total is not None and abs(expected_total - total) > 1:
        raise OrderError(409, "El total cambió. Revisa el carrito antes de pagar.", total)
    wholesale = any(l.wholesale for l in lines)
    plan = "anticipo" if (not pickup and wholesale and plan == "anticipo") else "total"
    due = cents(total * D(settings.deposit_percent) / 100) if plan == "anticipo" else total
    return Quote(lines, pieces, subtotal, discount, shipping, total, plan, due, free, pickup, coupon, updates)
