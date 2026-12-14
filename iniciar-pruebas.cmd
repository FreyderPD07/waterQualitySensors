@echo off
cd /d "%~dp0gateway"
set "GATEWAY_HOST=127.0.0.1"
set "PORT=4002"
set "DEMO_MODE=true"
echo Pruebas locales sin Atlas. Las cuentas se borran al cerrar.
node src/index.js
pause
