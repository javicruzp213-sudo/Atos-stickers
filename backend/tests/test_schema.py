import sqlite3, pathlib, pytest
SQL = (pathlib.Path(__file__).resolve().parents[1] / "db" / "schema.sql").read_text()

def conn():
    c = sqlite3.connect(":memory:"); c.execute("PRAGMA foreign_keys=ON"); c.executescript(SQL); return c

def test_carga_y_tablas():
    names = {r[0] for r in conn().execute("select name from sqlite_master where type='table'")}
    assert {"sellers", "products", "product_colors", "coupons", "orders", "order_items", "pc_debtors", "pc_payments", "audit_log"} <= names

def test_no_permite_stock_negativo_ni_precios_negativos():
    c = conn()
    with pytest.raises(sqlite3.IntegrityError): c.execute("insert into products(id,name,price_cents,stock) values('a','x',100,-1)")
    with pytest.raises(sqlite3.IntegrityError): c.execute("insert into products(id,name,price_cents) values('b','x',-5)")
    c.execute("insert into products(id,name,price_cents,stock) values('c','x',100,NULL)")   # sin límite

def test_folio_unico_y_relaciones():
    c = conn()
    c.execute("insert into orders(id,folio,customer_name,phone,address,total_cents,due_cents) values('o1','ASTOZ1','A','9841','dir',100,100)")
    with pytest.raises(sqlite3.IntegrityError): c.execute("insert into orders(id,folio,customer_name,phone,address,total_cents,due_cents) values('o2','ASTOZ1','B','9841','dir',100,100)")
    with pytest.raises(sqlite3.IntegrityError): c.execute("insert into order_items(order_id,product_id,name,qty,unit_cents) values('o1','noexiste','x',1,100)")

def test_pagos_pay_control():
    c = conn()
    c.execute("insert into pc_debtors(id,name,owed_cents) values('d1','Ana',50000)")
    c.execute("insert into pc_payments(id,debtor_id,amount_cents) values('p1','d1',10000)")
    with pytest.raises(sqlite3.IntegrityError): c.execute("insert into pc_payments(id,debtor_id,amount_cents,status) values('p2','d1',100,'raro')")
    with pytest.raises(sqlite3.IntegrityError): c.execute("insert into pc_payments(id,debtor_id,amount_cents) values('p3','d1',0)")
    c.execute("delete from pc_debtors where id='d1'")
    assert c.execute("select count(*) from pc_payments").fetchone()[0] == 0   # al borrar al deudor se borran sus pagos
