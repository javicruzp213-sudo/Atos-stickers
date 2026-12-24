# ASTOZ · servidor en Python (migración)

Rama `migracion-python`. **No toca la tienda publicada**: la tienda actual sigue funcionando
con `/api` (Node + Firebase) hasta que se decida el cambio.

## Qué hay (Módulo 1, parte 1)
- `astoz/pricing.py`: reglas del pedido (mayoreo que suma colores, stock total y por color, cuota de vendedor,
  cupones, envío gratis, efectivo en el local, anticipo) pasadas desde `api/order/create.js`. Dinero con `Decimal`.
- `db/schema.sql`: base de datos PostgreSQL (vendedores, productos, pedidos, cupones, PAY CONTROL, bitácora).
  Dinero en centavos enteros y reglas en la base (sin stock ni precios negativos, folio único).
- `tests/`: 16 pruebas. Correr: `cd backend && python -m pytest -q tests`

## Falta (siguientes partes)
1. Capa web con FastAPI + SQLAlchemy sobre estas reglas (requiere instalar `requirements.txt`).
2. Script que copia los datos de Firestore a PostgreSQL (productos, vendedores, pedidos, PAY CONTROL), sin borrar nada.
3. Transacción de apartado de stock (`SELECT ... FOR UPDATE`) y pruebas contra PostgreSQL real.
4. Inicio de sesión (Firebase Auth se queda al inicio; luego se decide).
5. Tienda en React y panel de administración nuevo.
