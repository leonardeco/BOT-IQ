@echo off
title BOT-IQ Pro - Motor Python para IQ Option
echo ========================================================
echo   BOT-IQ Pro - Motor de Conexion Directa a IQ Option
echo ========================================================
echo.

cd /d "%~dp0"

where python >nul 2>nul
if errorlevel 1 (
    echo [ERROR] No se encontro Python. Instala Python 3.11 o superior desde python.org
    echo         y marca la casilla "Add Python to PATH" durante la instalacion.
    pause
    exit /b 1
)

where git >nul 2>nul
if errorlevel 1 (
    echo [ERROR] No se encontro Git. La libreria iqoptionapi se instala desde GitHub.
    echo         Instala Git desde git-scm.com y vuelve a ejecutar este archivo.
    pause
    exit /b 1
)

if not exist ".env.local" (
    echo [ERROR] Falta el archivo .env.local con DATABASE_URL y CREDENTIALS_ENCRYPTION_KEY.
    echo         Copia .env.example a .env.local y usa los mismos valores que en Vercel.
    pause
    exit /b 1
)

if not exist "worker\.venv\Scripts\python.exe" (
    echo [1/3] Creando entorno virtual de Python en worker\.venv...
    python -m venv worker\.venv
    if errorlevel 1 (
        echo [ERROR] No se pudo crear el entorno virtual.
        pause
        exit /b 1
    )
)

echo [2/3] Verificando librerias e iqoptionapi...
worker\.venv\Scripts\python.exe -m pip install --disable-pip-version-check -q -r worker\requirements.txt
if errorlevel 1 (
    echo [ERROR] Fallo la instalacion de librerias. Revisa tu conexion a internet.
    pause
    exit /b 1
)

echo.
echo [3/3] Iniciando el motor. Abre tu panel web, ve a "IQ Option" y pulsa "Iniciar Bot".
echo Deja esta ventana abierta. Presiona Ctrl+C para detener el motor.
echo.
worker\.venv\Scripts\python.exe -u worker\bot_worker.py
echo.
echo El motor se detuvo.
pause
