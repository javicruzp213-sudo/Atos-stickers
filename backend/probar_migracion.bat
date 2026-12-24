@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo === ASTOZ: prueba de migracion (solo lee, no cambia nada) ===
echo.
set "PY=py -3"
%PY% --version >nul 2>&1 || set "PY=python"
%PY% --version >nul 2>&1 || (echo Falta Python. Instalalo desde https://www.python.org/downloads/ marcando "Add python.exe to PATH". & goto fin)
if not exist .venv %PY% -m venv .venv
echo Instalando lo necesario, puede tardar unos minutos...
.venv\Scripts\python -m pip install -q -r requirements-migracion.txt || (echo No se pudo instalar. Revisa tu internet. & goto fin)
echo.
echo Arrastra a esta ventana el archivo de la clave de Firebase y presiona Enter:
set /p "CLAVE=> "
set CLAVE=%CLAVE:"=%
.venv\Scripts\python -m astoz.migrate "%CLAVE%"
:fin
echo.
pause
