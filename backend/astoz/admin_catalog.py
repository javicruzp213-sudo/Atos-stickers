"""Catálogo y ajustes del dueño: productos, colores, paquetes, cupones y datos de la tienda."""
from __future__ import annotations

import json
import math
import re
import secrets
import string

from .pricing import OrderError, cents

PHOTO = re.compile(r"data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+")
CODE_LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"


def _new_id() -> str:
    return "".join(secrets.choice(string.ascii_letters + string.digits) for _ in range(20))


def _text(v, maximum: int) -> str:
    return str(v or "").strip()[:maximum]


def _number(v, message: str, low: float, high: float) -> float:
    try:
        n = float(v)
    except (TypeError, ValueError):
        raise OrderError(400, message)
    if not (math.isfinite(n) and low <= n <= high):
        raise OrderError(400, message)
    return n


def _stock(v):
    """Vacío = sin límite."""
    return None if v is None or v == "" else math.floor(_number(v, "Cantidad de piezas inválida", 0, 100000))


def _log(conn, actor: str, action: str, entity: str, entity_id: str, detail: str = "") -> None:
    conn.execute("INSERT INTO audit_log (actor, action, entity, entity_id, detail) VALUES (%s,%s,%s,%s,%s)",
                 (actor, action, entity, entity_id, detail))


def settings_of(conn, lock: bool = False) -> dict:
    return conn.execute("SELECT * FROM store_settings" + (" FOR UPDATE" if lock else "")).fetchone()


def public_settings(conn) -> dict:
    s = settings_of(conn)
    return {"beneficiary": s["beneficiary"], "bank": s["bank"], "clabe": s["clabe"], "depositPercent": s["deposit_percent"],
            "wholesaleMin": s["wholesale_min"], "freeShippingMin": s["free_shipping_cents"] / 100, "colors": s["colors"]}


def clabe_ok(clabe: str) -> bool:
    """18 dígitos con su dígito verificador: un error de dedo en la cuenta se detecta antes de guardar."""
    if not re.fullmatch(r"\d{18}", clabe):
        return False
    total = sum((int(d) * (3, 7, 1)[i % 3]) % 10 for i, d in enumerate(clabe[:17]))
    return (10 - total % 10) % 10 == int(clabe[17])


# ---- productos ----
def products(conn, actor: str, body: dict) -> dict:
    colors: dict[str, list] = {}
    for c in conn.execute("SELECT * FROM product_colors ORDER BY color"):
        colors.setdefault(c["product_id"], []).append(c)
    rows = conn.execute("""SELECT p.*, s.name AS store FROM products p LEFT JOIN sellers s ON s.id=p.seller_id
                           ORDER BY p.created_at DESC""")
    out = []
    for p in rows:
        mine = colors.get(p["id"], [])
        by_color = {c["color"]: c["stock"] for c in mine if c["stock"] is not None}
        out.append({"id": p["id"], "name": p["name"], "seller": p["store"] or p["seller_label"] or "",
                    "sellerId": p["seller_id"] or "", "details": p["details"] or "", "category": p["category"] or "",
                    "price": p["price_cents"] / 100, "wholesalePrice": p["wholesale_cents"] / 100, "stock": p["stock"],
                    "colorStock": by_color or None, "colors": [c["color"] for c in mine], "available": p["available"],
                    "pending": p["pending"], "image": p["image_url"] or ""})
    return {"products": out}


def save_product(conn, actor: str, body: dict) -> dict:
    name = str(body.get("name") or "").strip()
    if not 2 <= len(name) <= 80:
        raise OrderError(400, "Escribe el nombre del sticker.")
    price = _number(body.get("price"), "Precio inválido.", 1, 100000)
    wholesale = _number(body.get("wholesalePrice") or 0, "El precio de mayoreo debe ser menor al normal.", 0, price)
    image = body.get("image")
    if image and not (isinstance(image, str) and len(image) <= 400000 and PHOTO.fullmatch(image)):
        raise OrderError(400, "La imagen es demasiado pesada o no es válida")
    chosen = list(dict.fromkeys(str(c) for c in body.get("colors") or []))
    with conn.transaction():
        known = {c.get("name") for c in settings_of(conn)["colors"]}
        old = None
        if body.get("id"):
            old = conn.execute("SELECT * FROM products WHERE id=%s FOR UPDATE", (str(body["id"]),)).fetchone()
            if not old:
                raise OrderError(404, "No existe ese producto")
            known |= {r["color"] for r in conn.execute("SELECT color FROM product_colors WHERE product_id=%s", (old["id"],))}
        if unknown := [c for c in chosen if c not in known]:
            raise OrderError(400, f"Primero agrega el color {unknown[0]}")
        by_color = None
        stock = _stock(body.get("stock"))
        if chosen and isinstance(body.get("colorStock"), dict):
            by_color = {c: _stock(body["colorStock"].get(c)) or 0 for c in chosen}
            stock = sum(by_color.values())
        values = [name, _text(body.get("details"), 500), _text(body.get("category"), 40), int(cents(price) * 100),
                  int(cents(wholesale) * 100), body.get("available") is not False, stock,
                  image or (old["image_url"] if old else ""), _text(body.get("seller"), 60)]
        if old:
            # el vendedor dueño y la revisión pendiente no cambian al editar
            pid = old["id"]
            conn.execute("""UPDATE products SET name=%s, details=%s, category=%s, price_cents=%s, wholesale_cents=%s,
                            available=%s, stock=%s, image_url=%s, seller_label=%s WHERE id=%s""", (*values, pid))
            conn.execute("DELETE FROM product_colors WHERE product_id=%s", (pid,))
        else:
            pid = _new_id()
            conn.execute("""INSERT INTO products (name, details, category, price_cents, wholesale_cents, available, stock,
                            image_url, seller_label, id) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""", (*values, pid))
        for c in chosen:
            conn.execute("INSERT INTO product_colors (product_id, color, stock) VALUES (%s,%s,%s)",
                         (pid, c, by_color[c] if by_color else None))
        _log(conn, actor, "producto guardado", "product", pid, f"{name} ${price:.2f}")
    return {"ok": True, "id": pid}


def delete_product(conn, actor: str, body: dict) -> dict:
    with conn.transaction():
        row = conn.execute("SELECT id, name FROM products WHERE id=%s FOR UPDATE", (str(body.get("id") or ""),)).fetchone()
        if not row:
            raise OrderError(404, "No existe ese producto")
        conn.execute("UPDATE order_items SET product_id=NULL WHERE product_id=%s", (row["id"],))  # el pedido se conserva
        conn.execute("DELETE FROM products WHERE id=%s", (row["id"],))
        _log(conn, actor, "producto borrado", "product", row["id"], row["name"])
    return {"ok": True}


# ---- colores y paquetes ----
def add_color(conn, actor: str, body: dict) -> dict:
    name, hexa = _text(body.get("name"), 24), str(body.get("hex") or "")
    if not name or not re.fullmatch(r"#[0-9A-Fa-f]{6}", hexa):
        raise OrderError(400, "Escribe el nombre y elige el color")
    with conn.transaction():
        colors = settings_of(conn, lock=True)["colors"]
        if any(c.get("name", "").lower() == name.lower() for c in colors):
            raise OrderError(409, "Ese color ya existe.")
        colors.append({"name": name, "hex": hexa})
        conn.execute("UPDATE store_settings SET colors=%s", (json.dumps(colors),))
    return {"colors": colors}


def remove_color(conn, actor: str, body: dict) -> dict:
    name = str(body.get("name") or "")
    with conn.transaction():
        colors = [c for c in settings_of(conn, lock=True)["colors"] if c.get("name") != name]
        conn.execute("UPDATE store_settings SET colors=%s", (json.dumps(colors),))
        # los stickers dejan de ofrecerlo; en los que llevan piezas por color, el total se vuelve a sumar
        gone = conn.execute("DELETE FROM product_colors WHERE color=%s RETURNING product_id, stock", (name,)).fetchall()
        for g in gone:
            if g["stock"] is not None:
                conn.execute("""UPDATE products SET stock=(SELECT COALESCE(SUM(stock),0) FROM product_colors WHERE product_id=%s)
                                WHERE id=%s""", (g["product_id"], g["product_id"]))
        _log(conn, actor, "color quitado", "settings", "colors", name)
    return {"colors": colors}


def boxes(conn, actor: str, body: dict) -> dict:
    rows = conn.execute("SELECT * FROM boxes ORDER BY max_pieces")
    return {"boxes": [{"id": b["id"], "name": b["name"], "maxPieces": b["max_pieces"], "weight": float(b["weight"]),
                       "length": float(b["length"]), "width": float(b["width"]), "height": float(b["height"])} for b in rows]}


def add_box(conn, actor: str, body: dict) -> dict:
    name = _text(body.get("name"), 40)
    if not name:
        raise OrderError(400, "Escribe el nombre del paquete")
    sizes = [_number(body.get(k), "Revisa las medidas y el peso del paquete", 0.01, 500) for k in ("weight", "length", "width", "height")]
    pieces = math.floor(_number(body.get("maxPieces"), "Revisa cuántas piezas caben", 1, 100000))
    bid = _new_id()
    conn.execute("INSERT INTO boxes (id, name, max_pieces, weight, length, width, height) VALUES (%s,%s,%s,%s,%s,%s,%s)",
                 (bid, name, pieces, *sizes))
    return {"ok": True, "id": bid}


def delete_box(conn, actor: str, body: dict) -> dict:
    if not conn.execute("DELETE FROM boxes WHERE id=%s RETURNING id", (str(body.get("id") or ""),)).fetchone():
        raise OrderError(404, "No existe ese paquete")
    return {"ok": True}


# ---- cupones ----
def coupons(conn, actor: str, body: dict) -> dict:
    rows = conn.execute("SELECT * FROM coupons ORDER BY created_at DESC, code")
    return {"coupons": [{"id": c["code"], "percent": c["percent"], "active": c["active"], "maxUses": c["max_uses"],
                         "uses": c["uses"], "email": c["email"] or "", "note": c["note"] or ""} for c in rows]}


def create_coupon(conn, actor: str, body: dict) -> dict:
    percent = math.floor(_number(body.get("percent"), "El descuento debe ser de 1 a 100 %.", 1, 100))
    max_uses = math.floor(_number(body.get("maxUses") or 0, "Número de usos inválido", 0, 1_000_000))
    email = str(body.get("email") or "").strip().lower()
    if email and (len(email) > 120 or not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email)):
        raise OrderError(400, "Correo no válido")
    code = re.sub(r"[^A-Z0-9-]", "", str(body.get("code") or "").upper())[:20]
    if code and len(code) < 3:
        raise OrderError(400, "El código debe tener al menos 3 letras o números.")
    code = code or "ASTOZ" + "".join(secrets.choice(CODE_LETTERS) for _ in range(6))
    with conn.transaction():
        if not conn.execute("""INSERT INTO coupons (code, percent, max_uses, email, note) VALUES (%s,%s,%s,%s,%s)
                               ON CONFLICT DO NOTHING RETURNING code""",
                            (code, percent, max_uses, email or None, _text(body.get("note"), 120))).fetchone():
            raise OrderError(409, "Ya existe un cupón con ese código.")
        _log(conn, actor, "cupón creado", "coupon", code, f"{percent}%")
    return {"ok": True, "code": code}


def toggle_coupon(conn, actor: str, body: dict) -> dict:
    row = conn.execute("UPDATE coupons SET active = NOT active WHERE code=%s RETURNING active", (str(body.get("id") or ""),)).fetchone()
    if not row:
        raise OrderError(404, "No existe ese cupón")
    return {"ok": True, "active": row["active"]}


def delete_coupon(conn, actor: str, body: dict) -> dict:
    with conn.transaction():
        if not conn.execute("DELETE FROM coupons WHERE code=%s RETURNING code", (str(body.get("id") or ""),)).fetchone():
            raise OrderError(404, "No existe ese cupón")
        _log(conn, actor, "cupón borrado", "coupon", str(body.get("id")))
    return {"ok": True}


# ---- ajustes ----
def settings(conn, actor: str, body: dict) -> dict:
    return {"settings": public_settings(conn)}


def save_settings(conn, actor: str, body: dict) -> dict:
    """La cuenta donde pagan los clientes: se valida y queda registrado quién la cambió y cuál había."""
    beneficiary, bank = _text(body.get("beneficiary"), 80), _text(body.get("bank"), 40)
    clabe = re.sub(r"\s", "", str(body.get("clabe") or ""))
    if not beneficiary or not bank:
        raise OrderError(400, "Escribe el beneficiario y el banco")
    if not clabe_ok(clabe):
        raise OrderError(400, "La CLABE no es válida. Revisa los 18 dígitos.")
    deposit = math.floor(_number(body.get("depositPercent"), "El anticipo debe ser de 1 a 100 %", 1, 100))
    wholesale = math.floor(_number(body.get("wholesaleMin"), "Piezas de mayoreo inválidas", 1, 100000))
    free = _number(body.get("freeShippingMin"), "Monto de envío gratis inválido", 0, 1_000_000)
    with conn.transaction():
        old = settings_of(conn, lock=True)
        conn.execute("""UPDATE store_settings SET beneficiary=%s, bank=%s, clabe=%s, deposit_percent=%s,
                        wholesale_min=%s, free_shipping_cents=%s""",
                     (beneficiary, bank, clabe, deposit, wholesale, int(cents(free) * 100)))
        if (old["clabe"], old["beneficiary"], old["bank"]) != (clabe, beneficiary, bank):
            _log(conn, actor, "cuenta de cobro", "settings", "store",
                 f'{old["beneficiary"]} {old["bank"]} {old["clabe"]} -> {beneficiary} {bank} {clabe}')
    return {"settings": public_settings(conn)}


ACTIONS = {"products": products, "saveProduct": save_product, "deleteProduct": delete_product,
           "addColor": add_color, "removeColor": remove_color, "boxes": boxes, "addBox": add_box, "deleteBox": delete_box,
           "coupons": coupons, "createCoupon": create_coupon, "toggleCoupon": toggle_coupon, "deleteCoupon": delete_coupon,
           "settings": settings, "saveSettings": save_settings}
