@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo === ASTOZ: copiar los datos de Firebase a Neon ===
echo En Firebase solo se lee: no se cambia ni se borra nada.
echo.
set "PY=py -3"
%PY% --version >nul 2>&1 || set "PY=python"
%PY% --version >nul 2>&1 || (echo Falta Python. Instalalo desde https://www.python.org/downloads/ marcando "Add python.exe to PATH". & goto fin)
%PY% -m astoz.copiar
:fin
echo.
pause
