@echo off
cd /d "%~dp0gateway"
set "GATEWAY_HOST=127.0.0.1"
set "PORT=4010"
set "DEMO_MODE=false"
set "MQTT_ENABLED=false"
echo Inicio con MongoDB Atlas. Espere la confirmacion de conexion.
echo http://127.0.0.1:4010/login.html
node src/index.js
pause
