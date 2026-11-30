# BOT-IQ Pro — Bot de Trading para IQ Option + Panel Web en Vercel

Plataforma completa de trading automatizado diseñada para **IQ Option** (Opciones **Binarias**, **Digitales**, **Forex** y **Cripto**, con soporte automático de mercados **OTC**), desplegable en **Vercel** con sistema privado de **creación de cuentas y acceso con clave**.

## Características Principales

- **Autenticación con Cuenta y Clave (`Better Auth` + `Neon Postgres`):**
  - Registro e inicio de sesión seguro (`/sign-up` y `/sign-in`).
  - Credenciales de IQ Option cifradas de extremo a extremo con **AES-256-GCM** antes de guardarse en la base de datos.
- **Estrategias Técnicas Configurables:**
  1. **Bandas de Bollinger + RSI:** Reversión al tocar bandas extremas con confirmación de sobrecompra/sobreventa.
  2. **Cruce de EMAs (9/21) + RSI:** Operativa a favor de la tendencia tras cruces o *pullbacks*.
  3. **Patrón MHI + Filtro Anti-Doji:** Estrategia clásica de catalogación de velas para Binarias y OTC.
  4. **Confluencia VIP:** Bandas de Bollinger + rechazo de mecha + RSI extremo.
- **Gestión de Riesgo Dinámica (Acorde al Monto):**
  - Cálculo automático por **porcentaje del saldo actual (`% Balance`)**, **Monto Fijo**, **Soros (interés compuesto)** o **Martingala controlada** con límite estricto de niveles.
  - **Stop Win** y **Stop Loss** diarios automáticos que pausan el bot para proteger tus ganancias y tu capital.
- **Doble Modo de Ejecución:**
  - **Simulador Demo en Nube (Instantáneo en Vercel):** Prueba estrategias, gráficos y gestión de riesgo acorde a distintos montos (`100`, `500`, `1,000`, `10,000 USD`) directo desde el navegador sin encender tu PC.
  - **Motor Python para IQ Option (`worker/`):** Conexión WebSocket directa a tu cuenta **`PRACTICE` (Demo)** o **`REAL`** de IQ Option sincronizada en vivo con tu panel de Vercel.

---

## Cómo Usar

### 1. Desde el Navegador (Vercel)
1. Ingresa a la URL de tu despliegue en Vercel.
2. Haz clic en **Crear Cuenta**, registra tu correo y tu clave.
3. En el **Dashboard**, ajusta el mercado, la estrategia y el riesgo, y pulsa **Iniciar Bot** (o **Probar Entrada Demo**).

### 2. Conectar tu Cuenta Real / Practice de IQ Option
1. En el Dashboard web, abre la pestaña **IQ Option**, cambia el motor a **Conexión Directa IQ Option**, elige **`PRACTICE` (Demo)**, escribe el correo y contraseña de tu cuenta de IQ Option y pulsa **Guardar Configuración**.
2. En tu computadora Windows, haz doble clic en `iniciar_motor_iq.bat` (instala automáticamente el entorno virtual `worker\.venv` e inicia la conexión desde tu IP residencial para evitar bloqueos de Cloudflare).
3. Verás tus operaciones y tu saldo real de práctica actualizarse en vivo en tu página de Vercel.
