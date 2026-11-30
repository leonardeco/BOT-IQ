@echo off
title BOT-IQ Pro - Motor Python para IQ Option
echo ========================================================
echo   BOT-IQ Pro - Motor de Conexion Directa a IQ Option
echo ========================================================
echo.

cd /d "%~dp0"

if not exist "worker\.venv\Scripts\python.exe" (
    echo [1/3] Creando entorno virtual de Python en worker\.venv...
    python -m venv worker\.venv
)

echo [2/3] Verificando librerias e iqoptionapi...
worker\.venv\Scripts\pip.exe install --upgrade pip >nul
worker\.venv\Scripts\pip.exe install -r worker\requirements.txt

echo.
echo [3/3] Iniciando sincronizacion en vivo con tu Panel Web de Vercel...
echo Presiona Ctrl+C cuando quieras detener el motor local.
echo.
worker\.venv\Scripts\python.exe worker\bot_worker.py
pause
