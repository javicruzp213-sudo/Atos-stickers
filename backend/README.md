# ASTOZ · servidor en Python (migración)

Rama `migracion-python`. **No toca la tienda publicada**: la tienda actual sigue funcionando
con `/api` (Node + Firebase) hasta que se decida el cambio.

## Qué hay (Módulo 1)
- `astoz/pricing.py`: reglas del pedido (mayoreo, stock, cuota de vendedor, cupones, envío, efectivo, anticipo). Dinero con `Decimal`.
- `astoz/orders.py`: crear y cancelar pedidos; el stock se aparta con `SELECT ... FOR UPDATE`.
- `astoz/app.py`: API FastAPI (`/api/health`, `/api/products`, `/api/order/create`, `/api/order/cancel`).
- `astoz/services.py`: cuenta de Firebase y cotización Skydropx (en las pruebas van simulados).
- `db/schema.sql`: PostgreSQL. Dinero en centavos enteros.

Pruebas (usar una base desechable, **se borra**):
`cd backend && TEST_DATABASE_URL=postgresql://usuario@localhost/pruebas python -m pytest -q tests`

Correr: `pip install -r requirements-dev.txt` y `DATABASE_URL=postgresql://... uvicorn app:app`

## En línea (Vercel, proyecto aparte de la tienda)
Root Directory: `backend` · variable `DATABASE_URL` (la dirección de Neon) · región `cle1`, junto a la base.
`/api/health` responde `{"ok": true, "productos": N}` cuando todo está bien.

## Falta
1. Copiar los datos de Firestore a PostgreSQL (productos, vendedores, pedidos, PAY CONTROL), sin borrar nada.
2. Lo que aún no pasa del sistema actual: personalizados, "mis cupones", avisos push y correo, estado público del pedido,
   vendedores, PAY CONTROL, reembolsos y guías Skydropx.
3. Inicio de sesión de administrador en el servidor nuevo.
4. Tienda en React y panel de administración nuevo.
5. Poner en línea el servidor (Vercel + Neon).
