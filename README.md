<div align="center">

# ⚡ BOT-IQ Pro

### Plataforma Full-Stack de Trading Algorítmico para IQ Option & Simulador Cuantitativo en la Nube

[![Vercel Production](https://img.shields.io/badge/Demo_en_Vivo-Vercel_Production-000000?style=for-the-badge&logo=vercel&logoColor=white)](https://bot-iq-beta.vercel.app)
[![Next.js 15](https://img.shields.io/badge/Next.js-15.5_App_Router-070b14?style=for-the-badge&logo=next.js&logoColor=white)](https://nextjs.org/)
[![Python 3.12](https://img.shields.io/badge/Worker-Python_3.12-3776AB?style=for-the-badge&logo=python&logoColor=white)](https://www.python.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Neon Postgres](https://img.shields.io/badge/Database-Neon_Postgres-00E599?style=for-the-badge&logo=postgresql&logoColor=070b14)](https://neon.tech/)
[![Security](https://img.shields.io/badge/Cifrado-AES--256--GCM-10b981?style=for-the-badge)](https://en.wikipedia.org/wiki/Galois/Counter_Mode)

<p align="center">
  Sistema automatizado multi-usuario para operar <strong>Opciones Binarias, Digitales, Forex (CFDs) y Criptomonedas</strong> (mercados regulares y <strong>OTC</strong>) con estrategias técnicas en tiempo real, gestión dinámica de capital proporcional al saldo y panel administrativo centralizado.
</p>

[**🌐 Abrir Aplicación en Vivo**](https://bot-iq-beta.vercel.app) · [**📖 Arquitectura**](#-arquitectura-del-sistema) · [**⚙️ Estrategias y Riesgo**](#-estrategias-y-gestión-de-riesgo) · [**🚀 Guía de Instalación**](#-instalación-y-despliegue)

</div>

---

## 📋 Tabla de Contenidos

1. [Descripción General](#-descripción-general)
2. [Arquitectura del Sistema](#-arquitectura-del-sistema)
3. [Características Principales](#-características-principales)
4. [Estrategias y Gestión de Riesgo](#-estrategias-y-gestión-de-riesgo)
5. [Panel de Super Administración](#-panel-de-super-administración)
6. [Seguridad y Criptografía](#-seguridad-y-criptografía)
7. [Estructura del Proyecto](#-estructura-del-proyecto)
8. [Instalación y Despliegue](#-instalación-y-despliegue)
9. [Aviso de Responsabilidad (Disclaimer)](#-aviso-de-responsabilidad-financiera)

---

## 🎯 Descripción General

**BOT-IQ Pro** combina una estación web moderna construida en **Next.js + TypeScript** (desplegada en **Vercel**) con un motor de ejecución cuantitativo en **Python 3.12** conectado por *WebSockets* a **IQ Option**, sincronizados en tiempo real a través de **Neon Serverless PostgreSQL**.

La plataforma permite operar en **dos modalidades complementarias**:

- **☁️ Modo Simulador Demo en la Nube (`CLOUD_DEMO`):** Ejecuta análisis de velas OHLCV, Bandas de Bollinger, EMAs, RSI y gestión de capital directamente desde el navegador en Vercel sin requerir una computadora encendida ni credenciales externas. Ideal para validar parámetros de riesgo sobre distintos montos (`100`, `500`, `1,000` o `10,000 USD`).
- **🔌 Modo Conexión Directa IQ Option (`IQ_WORKER`):** El worker en Python lee la configuración activa en PostgreSQL, descifra en memoria las credenciales del usuario mediante **AES-256-GCM**, conecta con la cuenta **`PRACTICE` (Demo)** o **`REAL`** de IQ Option, filtra el *payout* en vivo, ejecuta órdenes y reporta cada resultado de vuelta al Dashboard web.

---

## 🏗 Arquitectura del Sistema

```mermaid
flowchart LR
    subgraph Cliente["💻 Navegador / Móvil"]
        UI["Estación de Trading\n(Gráfico SVG + Control de Riesgo)"]
        ADM["Panel de Administrador\n(/admin)"]
    end

    subgraph Vercel["☁️ Plataforma Web en Vercel (Next.js 15)"]
        AUTH["Better Auth\n(Cuentas, Sesiones & Roles)"]
        API["Route Handlers\n(/api/bot/* & /api/admin/*)"]
        SIM["Motor Cloud Demo\n(Indicadores + Gestión de Capital)"]
        CRYPTO_TS["Módulo Criptográfico\nAES-256-GCM (Node.js)"]
    end

    subgraph DB["🗄️ Neon Serverless PostgreSQL"]
        TABLES[("Tablas:\nuser · session · account\nbot_config · trade_log")]
    end

    subgraph Worker["🐍 Motor Python 3.12 (Local / Docker / VPS)"]
        CRYPTO_PY["Descifrado en Memoria\nAES-256-GCM (Python)"]
        STRAT["Analizador Técnico\n(BB+RSI · EMAs · MHI · Confluencia)"]
        ADAPTER["Conector WebSocket\niqoptionapi"]
    end

    subgraph Broker["📈 IQ Option"]
        IQ["Mercados en Vivo & OTC\nBinarias · Digitales · Forex · Cripto"]
    end

    UI --> AUTH & API
    ADM --> API
    API --> SIM & CRYPTO_TS
    AUTH & API & SIM <--> TABLES
    TABLES <--> Worker
    CRYPTO_PY --> ADAPTER
    STRAT --> ADAPTER
    ADAPTER <--> IQ
```

---

## ✨ Características Principales

- **🔐 Acceso Privado Multi-Usuario & Bitácora de Ingresos:** Registro e inicio de sesión con correo y contraseña mediante **Better Auth**, auditoría permanente de ingresos (`access_log` con fecha, IP y detección Móvil/Escritorio) y aislamiento total por cuenta.
- **📱 Interfaz 100% Adaptativa (Mobile-First):** Diseñada para cualquier tamaño de celular, tablet o monitor, con barra inferior táctil tipo app nativa, tarjetas operativas móviles sin *scroll* horizontal y prevención de *auto-zoom* en iOS/Android.
- **📊 Radar Multi-Par, Velas & Traders Mood:** Visualización nativa en SVG de velas japonesas, **Bandas de Bollinger**, **EMAs**, barra en vivo de **Traders Mood (`CALL %` vs `PUT %`)** y escáner simultáneo de múltiples pares.
- **🔑 Triple Autenticación con IQ Option (`Password` · `SSID` · `2FA`):** Soporte de sesión directa por **Token `SSID` sanitizado** (inspirado en `BinaryOptionsTools-v2` y `cbtradersbd/IQ-Option-API`), código **2FA** y streaming WebSocket sin repintado al segundo `:00`.
- **🧪 Backtester & Webhook API Integrados:** Simulador histórico instantáneo sobre 180 velas y endpoint `POST /api/bot/webhook` autenticado por token para recibir alertas automáticas desde **TradingView** o sistemas externos.
- **👑 Gobernanza Centralizada (`/admin`):** Panel exclusivo de Super Administración (`leonardecojt@gmail.com`) con métricas globales, bitácora de ingresos, auditoría de órdenes, control de saldos Demo, suspensión de cuentas y **Parada de Emergencia Global**.

---

## ⚙️ Estrategias y Gestión de Riesgo

### Motor de Estrategias Técnicas

Todas las señales se evalúan al **cierre de vela confirmada** para evitar repintado (*repainting*):

| Código | Estrategia | Regla de Entrada | Mercado Ideal |
| :--- | :--- | :--- | :--- |
| `bollinger_rsi` | **Bandas de Bollinger + RSI** | Reversión cuando el cierre perfora la banda superior/inferior (`20, 2.0σ`) en confluencia con sobrecompra/sobreventa de Wilder RSI (`14`). | Binarias & Digitales (`1m` / `5m`) |
| `ema_rsi` | **Cruce EMAs + Filtro RSI** | Entrada a favor de la tendencia tras cruce o *pullback* sobre `EMA 9` y `EMA 21` validado por momento saludable en RSI (`48–72` / `28–52`). | Tendencias, Forex & Cripto |
| `mhi` | **Patrón MHI + Anti-Doji** | Catalogación de las últimas 3 velas operando a favor de la minoría con filtro automático de indecisión (*Dojis*). | Mercados Binarios & OTC |
| `confluence` | **Confluencia VIP** | Exige toque de Banda de Bollinger + mecha de rechazo pronunciada (`>= 80%` del cuerpo) + extremo de RSI. | Alta selectividad / Bajo ruido |

### Gestión Dinámica de Capital (*Acorde al Monto*)

| Modo | Comportamiento | Protección Integrada |
| :--- | :--- | :--- |
| **Porcentaje del Saldo (`percent_balance`)** | Calcula cada operación dinámicamente como un `%` exacto del balance actual (ej. `1.5%`), escalando al crecer la cuenta y reduciendo exposición en rachas negativas. | Tope duro al margen restante de *Stop Loss* diario y máximo `25%` del capital. |
| **Soros (`soros`)** | Interés compuesto controlado: reinvierte la ganancia previa durante `N` niveles consecutivos antes de reiniciar al lote base. | Reinicio inmediato al lote base ante cualquier pérdida. |
| **Martingala Controlada (`martingale`)** | Recuperación matemática multiplicando por factor configurable (ej. `2.2x`) estrictamente limitada a `1–3` pasos máximos. | Bloqueo automático si el siguiente escalón excede el presupuesto de pérdida diaria. |
| **Monto Fijo (`fixed`)** | Importe constante en `USD` por operación (respetando el mínimo operativo de `1.00 USD`). | Detención automática por **Stop Win Diario (%)** y **Stop Loss Diario (%)**. |

---

## 👑 Panel de Super Administración

El sistema incluye control de acceso basado en roles (**RBAC**). Las cuentas con privilegios de administrador acceden desde la barra superior al **Panel Admin (`/admin`)**, desde donde pueden:

- Monitorear en tiempo real **usuarios registrados, bots encendidos, volumen operado en USD, Win Rate global y PnL neto consolidado**.
- Ejecutar una **Parada de Emergencia Global** que detiene todos los bots activos de la plataforma con un solo clic.
- Iniciar o pausar el bot individual de cualquier usuario, restablecer su capital Demo, otorgar permisos de administrador, suspender cuentas o auditar el flujo global de operaciones.

---

## 🔒 Seguridad y Criptografía

- **Cifrado Simétrico Autenticado (`AES-256-GCM`):** Las contraseñas de IQ Option nunca se almacenan en texto plano ni regresan al navegador. Se cifran en el servidor con un vector de inicialización aleatorio de 96 bits (`ivHex:cipherHex:authTagHex`) usando `CREDENTIALS_ENCRYPTION_KEY`, garantizando compatibilidad exacta entre `node:crypto` (Next.js) y `cryptography.hazmat` (Python).
- **Sesiones Firmadas:** Autenticación gestionada por `better-auth` sobre PostgreSQL con cookies `HttpOnly` firmadas mediante `BETTER_AUTH_SECRET`.
- **Aislamiento de Secretos:** `.env` y `.env.local` están excluidos de control de versiones; todas las credenciales productivas residen cifradas en Vercel Environment Variables.

---

## 📂 Estructura del Proyecto

```text
BOT-IQ/
├── src/
│   ├── app/
│   │   ├── admin/page.tsx               # Ruta protegida del Panel de Administrador
│   │   ├── api/
│   │   │   ├── admin/overview/route.ts  # Endpoints RBAC de administración global
│   │   │   ├── auth/[...all]/route.ts   # Handler de autenticación (Better Auth)
│   │   │   └── bot/
│   │   │       ├── config/route.ts      # Guardado seguro de parámetros y credenciales
│   │   │       ├── state/route.ts       # Telemetría en vivo, KPIs y velas del activo
│   │   │       └── tick/route.ts        # Motor de ejecución Cloud Demo en Vercel
│   │   ├── dashboard/page.tsx           # Estación privada de trading por usuario
│   │   ├── sign-in/page.tsx             # Inicio de sesión con correo y clave
│   │   ├── sign-up/page.tsx             # Registro de nuevas cuentas
│   │   └── page.tsx                     # Landing principal del sistema
│   ├── components/
│   │   ├── AdminDashboard.tsx           # Interfaz completa de Super Administración
│   │   ├── CandlestickChart.tsx         # Gráfico SVG de velas + Bollinger + EMAs
│   │   └── TradingDashboard.tsx         # Panel interactivo de estrategia y riesgo
│   ├── db/
│   │   ├── index.ts                     # Pool PostgreSQL con inicialización diferida
│   │   └── schema.ts                    # Esquema Drizzle ORM (Auth + Bot + Trades)
│   ├── lib/
│   │   ├── admin.ts                     # Verificación de roles y Super Admin
│   │   ├── auth.ts & auth-client.ts     # Configuración cliente/servidor Better Auth
│   │   ├── crypto.ts                    # Cifrado AES-256-GCM en Node.js
│   │   ├── indicators.ts                # Cálculo de RSI, Bollinger, EMAs y MHI
│   │   └── risk.ts                      # Motor matemático de lotaje y Stop Win/Loss
│   └── middleware.ts                    # Protección de rutas /dashboard y /admin
├── worker/
│   ├── bot_worker.py                    # Demonio principal Python sincronizado con Postgres
│   ├── crypto_utils.py                  # Descifrado AES-256-GCM en Python
│   ├── iq_connector.py                  # Adaptador WebSocket para IQ Option
│   ├── risk.py                          # Reglas de capital en Python
│   ├── strategy.py                      # Indicadores técnicos en Python
│   ├── requirements.txt                 # Dependencias del motor Python
│   └── Dockerfile                       # Imagen lista para contenedores / Daemons
├── iniciar_motor_iq.bat                 # Lanzador automático en 1 clic para Windows
├── drizzle.config.ts                    # Configuración de migraciones Drizzle Kit
├── vercel.json                          # Definición de despliegue para Vercel
└── .env.example                         # Plantilla de variables de entorno
```

---

## 🚀 Instalación y Despliegue

### Requisitos Previos

- **Node.js** `>= 22` y **npm**
- **Python** `>= 3.11` y **Git** (para el conector directo `worker/`)
- Base de datos **PostgreSQL** (ej. **Neon** desde Vercel Marketplace)

### 1. Clonar e Instalar la Plataforma Web

```bash
git clone https://github.com/leonardeco/BOT-IQ.git
cd BOT-IQ
npm install
```

### 2. Configurar Variables de Entorno

Copia `.env.example` a `.env.local` y completa tus claves:

```env
DATABASE_URL="postgresql://usuario:password@host/neondb?sslmode=require"
BETTER_AUTH_SECRET="tu-secreto-aleatorio-de-32-bytes"
CREDENTIALS_ENCRYPTION_KEY="64-caracteres-hexadecimales-para-aes-256-gcm"
```

Sincroniza las tablas con PostgreSQL e inicia el servidor local:

```bash
npm run db:push
npm run dev
```

Abre `http://localhost:3000` en tu navegador.

### 3. Conectar el Motor Python con IQ Option

Vercel solo aloja el panel: no puede mantener una conexión abierta con IQ Option. La conexión real la hace el **motor Python en tu PC** (o un VPS), que lee la configuración de la misma base de datos Neon.

1. En `.env.local` del PC usa el **mismo** `DATABASE_URL` y `CREDENTIALS_ENCRYPTION_KEY` que en Vercel (si la clave difiere, el motor no puede descifrar tu contraseña de IQ Option).
2. Ejecuta `iniciar_motor_iq.bat` (instala todo la primera vez) y déjalo abierto. *(Linux/macOS/Docker: `python -m venv worker/.venv && worker/.venv/bin/pip install -r worker/requirements.txt && worker/.venv/bin/python worker/bot_worker.py`)*.
3. En el panel web, pestaña **IQ Option**: elige *Auto-Trading Directo* o *Solo Pre-Alertas*, cuenta **`PRACTICE`**, guarda correo y clave, y pulsa **Iniciar Bot**.
4. El recuadro **Conexión IQ Option** del panel te guía: credenciales → motor encendido → sesión iniciada. Si tu cuenta tiene 2FA, IQ Option envía un código y lo escribes ahí mismo.
5. Cuando conecta, el gráfico muestra **velas, payout y Traders Mood reales** de IQ Option (insignia verde «IQ Option en vivo»); sin motor se ven precios simulados.

| Variable (`.env.local` del PC) | Efecto |
| :--- | :--- |
| `IQ_ALLOW_REAL=true` | Permite auto-trading en cuenta **REAL**. Por defecto está bloqueado. |
| `WORKER_USER_EMAIL=tu@correo` | El motor atiende solo a ese usuario del panel. |

> `iqoptionapi` guarda la sesión en variables globales, por lo que **un motor atiende una sola cuenta de IQ Option a la vez**.
> El script `iq_option_script.lua` es opcional: solo dibuja flechas en el gráfico propio de IQ Option; el bot funciona sin él.

---

## ⚠️ Aviso de Responsabilidad Financiera

Este software ha sido desarrollado con propósitos tecnológicos, educativos y de automatización cuantitativa. La negociación de Opciones Binarias, Digitales, CFDs, Forex y Criptomonedas conlleva un **alto nivel de riesgo financiero** y puede no ser adecuada para todos los inversores. Prueba siempre cualquier estrategia exhaustivamente en modo **`PRACTICE` (Cuenta Demo)** antes de considerar capital real, y ten presente los términos de servicio vigentes de tu plataforma de corretaje.

---

<div align="center">
  Desarrollado por <strong>Leonardo Guzmán</strong> (<a href="https://github.com/leonardeco">@leonardeco</a>)
</div>
