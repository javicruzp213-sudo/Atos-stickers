# ASTOZ · servidor en Python (migración)

Rama `migracion-python`. **No toca la tienda publicada**: la tienda actual sigue funcionando
con `/api` (Node + Firebase) hasta que se decida el cambio.

## Qué hay (Módulo 1)
- `astoz/pricing.py`: reglas del pedido (mayoreo, stock, cuota de vendedor, cupones, envío, efectivo, anticipo). Dinero con `Decimal`.
- `astoz/orders.py`: crear y cancelar pedidos; el stock se aparta con `SELECT ... FOR UPDATE`.
- `astoz/app.py`: API FastAPI (`/api/health`, `/api/products`, `/api/order/create`, `/api/order/cancel`).
- `astoz/services.py`: cuenta de Firebase y cotización Skydropx (en las pruebas van simulados).
- `astoz/accounts.py`: acceso de administrador y vendedores, con las mismas acciones que la tienda actual
  (`vendorStatus`, `vendorPanel`: cuota, ver/subir/editar/borrar productos, pedidos (verlos, cobrar en el local, poner la guía), local y dirección de envío; `vendorAdmin`: lista, aprobar, dar mes, efectivo, revisar comprobantes de cuota, aprobar productos).
  Cada vendedor solo ve lo suyo y administrar exige correo autorizado y verificado. Lo que hace el admin queda en `audit_log`.
- `astoz/admin_orders.py` (`storeAdmin`): pedidos y dinero del administrador (pagos, estados, cobro en el local,
  reembolsos, borrar pedido, movimientos). `POST /api/order/refund` es la solicitud del cliente.
- `astoz/customer.py`: comprobante (`POST /api/order/receipt`) y estado del pedido (`GET /api/order/status`).
- `POST /api/skydropx/quote`: cotización. Sin claves le pregunta a la tienda actual; para cotizar directo (y para las guías) usa `SKYDROPX_CLIENT_ID`, `SKYDROPX_CLIENT_SECRET`,
  `ORIGIN_CP`, `ORIGIN_STATE`, `ORIGIN_CITY` y `ORIGIN_NEIGHBORHOOD`.
- También: "mis cupones", pedidos personalizados (y atenderlos), calificaciones y `GET /api/reviews`.
- `astoz/admin_catalog.py`: productos, colores, paquetes, cupones y ajustes del dueño (`storeAdmin`).
  `GET /api/settings` es lo que la tienda muestra a los clientes.
- `astoz/sellers.py` y `astoz/vault.py`: registro de vendedor (documentos cifrados con `VENDOR_KEY`), ver documentos,
  pausar, eliminar, depósitos y reportes. Lo cifrado con la clave de la tienda actual se le pide a ella.
- `db/upgrade_*.sql`: columnas nuevas de vendedores y pedidos; el servidor las agrega solo la primera vez, sin recopiar.
- `astoz/shipping.py`: compra de guías (admin y vendedor), recuperar el PDF y rastreo (`/api/skydropx/ship` y `/track`).
- `astoz/notices.py`, `mail.py` y `push.py`: correos y notificaciones de pedidos, vendedores y admin; entregado automático y webhook de Skydropx. `/api/check` dice qué variables faltan.
- `db/schema.sql`: PostgreSQL. Dinero en centavos enteros.

Pruebas (usar una base desechable, **se borra**):
`cd backend && TEST_DATABASE_URL=postgresql://usuario@localhost/pruebas python -m pytest -q tests`

Correr: `pip install -r requirements-dev.txt` y `DATABASE_URL=postgresql://... uvicorn app:app`

## En línea (Vercel, proyecto aparte de la tienda)
Root Directory: `backend` · variable `DATABASE_URL` (la dirección de Neon) · región `cle1`, junto a la base.
`/api/health` responde `{"ok": true, "productos": N}` cuando todo está bien.

## Falta
1. Copiar los datos de Firestore a PostgreSQL (productos, vendedores, pedidos, PAY CONTROL), sin borrar nada.
2. Lo que aún no pasa del sistema actual: pagos y PAY CONTROL; y las funciones de IA del chat Don Pulpo, lectura de
   comprobantes, borradores y resúmenes.
3. Tienda en React y panel de administración nuevo.
4. Volver a copiar los datos el día del cambio.
5. Seguimiento en el local (en preparación → listo para recoger → código): pasarlo al servidor nuevo, igual que la
   tienda actual.
6. Pasar al servidor nuevo: mayoreo combinando diseños de una tienda, cupón sin juntarse con mayoreo, saldo de vendedores
   solo por lo cobrado, pedidos sin pago que vencen, ocultar stickers de vendedor eliminado y avisos de cancelación.
7. Pasar también: paquetes (armados y "elige N"), ver el panel de un vendedor como admin y el motivo de revisión de la IA.
