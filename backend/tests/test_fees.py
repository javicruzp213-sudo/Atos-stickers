"""Comprobantes de la cuota mensual: el vendedor manda la foto y el administrador decide."""
from astoz import db, migrate
from test_accounts import ANA, BETO, DATA, PIC, api  # noqa: F401  (api es el mismo montaje)


def approve_beto(api):
    api("vendorAdmin", admin="jefe", action="decide", id=BETO, decision="aprobado")


def pending(api):
    return api("vendorAdmin", admin="jefe", action="payments")[1]["payments"]


def test_paused_seller_pays_and_admin_confirms_once(api, conn):
    approve_beto(api)
    assert api("vendorPanel", "beto", action="planProof", image="hola")[0] == 400
    assert api("vendorPanel", "beto", action="planProof", image=PIC, reference="123")[0] == 200
    assert api("vendorPanel", "beto", action="planProof", image=PIC)[0] == 409
    assert api("vendorPanel", "beto", action="me")[1]["plan"]["proofPending"] is True
    assert api("vendorPanel", "beto", action="products")[0] == 402           # mandar la foto no activa la cuenta
    [pay] = pending(api)
    assert (pay["storeName"], pay["amount"], pay["image"]) == ("Beto", 300, PIC)
    assert api("vendorAdmin", admin="ana", action="payDecide", paymentId=pay["id"], decision="aprobado")[0] == 403
    assert api("vendorAdmin", admin="jefe", action="payDecide", paymentId=pay["id"], decision="aprobado")[0] == 200
    until = conn.execute("SELECT paid_until FROM sellers WHERE id=%s", (BETO,)).fetchone()
    assert api("vendorAdmin", admin="jefe", action="payDecide", paymentId=pay["id"], decision="aprobado")[0] == 404
    assert conn.execute("SELECT paid_until FROM sellers WHERE id=%s", (BETO,)).fetchone() == until
    assert api("vendorPanel", "beto", action="products")[0] == 200 and pending(api) == []


def test_rejection_shows_reason_and_allows_retry(api):
    approve_beto(api)
    api("vendorPanel", "beto", action="planProof", image=PIC)
    pid = pending(api)[0]["id"]
    assert api("vendorAdmin", admin="jefe", action="payDecide", paymentId=pid, decision="rechazado")[0] == 400
    api("vendorAdmin", admin="jefe", action="payDecide", paymentId=pid, decision="rechazado", reason="No se ve")
    plan = api("vendorPanel", "beto", action="me")[1]["plan"]
    assert (plan["lastRejection"], plan["proofPending"], plan["locked"]) == ("No se ve", False, True)
    assert api("vendorPanel", "beto", action="planProof", image=PIC)[0] == 200


def test_manual_month_is_recorded(api, conn):
    api("vendorAdmin", admin="jefe", action="grant", id=ANA)
    assert conn.execute("SELECT manual, status, amount_cents FROM fee_payments").fetchone() == {
        "manual": True, "status": "aprobado", "amount_cents": 30000}


def test_old_receipts_come_from_the_copy(url, conn):
    data = {**DATA, "vendorDocs": {
        "pay_1": {"kind": "pay", "uid": ANA, "amount": 300, "image": PIC, "status": "pendiente", "createdAt": 5000},
        "pay_2": {"kind": "pay", "uid": "yaNoExiste001", "amount": 300, "status": "pendiente"}}}
    migrate.write(conn, data)
    db.upgrade(conn)
    assert conn.execute("SELECT id, amount_cents, status FROM fee_payments").fetchall() == [
        {"id": "pay_1", "amount_cents": 30000, "status": "pendiente"}]
