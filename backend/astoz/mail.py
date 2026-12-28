"""Correos de ASTOZ por Gmail, con el mismo diseño que la tienda actual."""
from __future__ import annotations

import html
import os
import re
import smtplib
from email.message import EmailMessage
from email.utils import formataddr

SITE = "https://astoz.online"
STEPS = ["preparacion", "enviado", "reparto", "entregado"]
NAMES = ["Preparando", "Guía lista", "En reparto", "Entregado"]
HTML = """<!doctype html><html lang="es"><body style="margin:0;padding:0;background:#f1eff7;font-family:Arial,Helvetica,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1eff7"><tr><td align="center" style="padding:20px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:18px;overflow:hidden">
<tr><td align="center" style="background:#0b0d12;padding:22px;border-bottom:5px solid #7c3aed"><img src="__SITE__/logo-astoz.png" alt="ASTOZ" width="140" style="display:block;border:0;color:#ffffff;font-size:26px;font-weight:bold"></td></tr>
<tr><td style="padding:26px 24px;color:#22242c;font-size:15px;line-height:1.6">
<h1 style="margin:0 0 18px;font-size:22px;color:#14161c">__TITLE__</h1>
__CONTENT__
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:22px auto 0"><tr><td style="background:#7c3aed;border-radius:12px"><a href="__SITE__" style="display:block;padding:13px 28px;color:#ffffff;text-decoration:none;font-weight:bold">Ver la tienda</a></td></tr></table>
</td></tr>
<tr><td align="center" style="padding:16px;background:#faf9fd;color:#8a8f9c;font-size:12px">ASTOZ Stickers · ¿Dudas? Responde este correo.</td></tr>
</table></td></tr></table></body></html>"""


def template(subject: str, text: str, stage: str = "") -> str:
    def paragraph(p: str) -> str:
        p = re.sub(r"https?://[^\s<]+", lambda m: f'<a href="{m[0]}" style="color:#6d28d9;word-break:break-all">{m[0]}</a>', html.escape(p))
        return '<p style="margin:0 0 14px">' + p.replace("\n", "<br>") + "</p>"

    progress = ""
    if stage in STEPS:
        at = STEPS.index(stage)
        cells = "".join(
            f'<td width="25%" align="center" style="padding:0 3px;font-size:11px;color:{"#5b21b6" if i <= at else "#8a8f9c"};font-weight:{"bold" if i == at else "normal"}">'
            f'<div style="height:6px;border-radius:6px;background:{"#7c3aed" if i <= at else "#e4e2ec"};margin-bottom:6px"></div>{n}</td>'
            for i, n in enumerate(NAMES))
        progress = f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 22px"><tr>{cells}</tr></table>'
    content = progress + "".join(paragraph(p) for p in re.split(r"\n{2,}", text))
    return HTML.replace("__SITE__", SITE).replace("__TITLE__", html.escape(subject.split(" · ")[0])).replace("__CONTENT__", content)


def send(to: str, subject: str, text: str, stage: str = "") -> None:
    user, password = os.environ.get("GMAIL_USER"), os.environ.get("GMAIL_APP_PASSWORD")
    if not user or not password:
        raise RuntimeError("Falta configurar GMAIL_USER y GMAIL_APP_PASSWORD en Vercel")
    msg = EmailMessage()
    msg["From"], msg["To"], msg["Subject"] = formataddr(("ASTOZ Stickers", user)), to, " ".join(subject.split())
    msg.set_content(text)
    msg.add_alternative(template(subject, text, stage), subtype="html")
    with smtplib.SMTP_SSL("smtp.gmail.com", 465, timeout=15) as smtp:
        smtp.login(user, password.replace(" ", ""))
        smtp.send_message(msg)
