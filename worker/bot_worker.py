"""
Motor local de BOT-IQ Pro.

Lee en Postgres (Neon) la configuración que guardas en el panel web, se conecta a
IQ Option con tus credenciales cifradas y:
  - IQ_SIGNAL_ONLY: solo avisa en el panel cuándo y dónde entrar (no opera).
  - IQ_WORKER: abre operaciones automáticamente según la estrategia y el riesgo.

En cada ciclo publica en `bot_config.live_snapshot` las velas, payout y sentimiento
reales del par principal, para que el gráfico del panel muestre datos de IQ Option.

Variables de entorno (en .env.local):
  DATABASE_URL                 misma base de datos que usa Vercel (obligatoria)
  CREDENTIALS_ENCRYPTION_KEY   misma clave que en Vercel (obligatoria)
  IQ_ALLOW_REAL=true           permite operar automáticamente en cuenta REAL
  WORKER_USER_EMAIL            si se define, solo atiende a ese usuario del panel
"""

import json
import logging
import os
import signal
import sys
import threading
import time
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from threading import Event
from typing import Any, Dict, List, Optional, Tuple

import psycopg
from dotenv import load_dotenv
from psycopg.rows import dict_row

from crypto_utils import decrypt_secret
from iq_connector import IQOptionAdapter, normalize_candle
from risk import (
    GuardConfig,
    GuardState,
    RiskInput,
    evaluate_guards,
    evaluate_risk,
    local_day_start_sec,
    next_peak,
    pause_after_loss,
)
from strategy import analyze_candles

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
)
logger = logging.getLogger("bot_worker")
logging.getLogger("iqoptionapi").setLevel(logging.WARNING)

root_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
load_dotenv(os.path.join(root_dir, ".env.local"))
load_dotenv(os.path.join(root_dir, ".env"))

ALLOW_REAL = os.getenv("IQ_ALLOW_REAL", "").strip().lower() in ("1", "true", "si", "sí", "yes")
WORKER_USER_EMAIL = os.getenv("WORKER_USER_EMAIL", "").strip().lower()
LOOP_SECONDS = 2.5
SNAPSHOT_EVERY_SECONDS = 4.0
SNAPSHOT_CANDLES = 45
HISTORY_EVERY_SECONDS = 1800  # guarda velas nuevas cada 30 min (primera vez: al conectar)
HISTORY_BACKFILL_PAGES = 4  # al conectar descarga hasta 4 x 1000 velas hacia atrás
HISTORY_MAX_CANDLES = 6000  # tope por par (las más recientes)
PENDING_2FA_TTL_SECONDS = 600
IQ_MODES = ("IQ_WORKER", "IQ_SIGNAL_ONLY")

shutdown_event = Event()


def _handle_sigterm(signum, frame):  # noqa: ARG001
    logger.info("Señal de apagado recibida. Cerrando ciclo de forma segura...")
    shutdown_event.set()


signal.signal(signal.SIGTERM, _handle_sigterm)
signal.signal(signal.SIGINT, _handle_sigterm)


@dataclass
class UserSession:
    key: str
    adapter: IQOptionAdapter
    connected: bool = False
    pending_since: float = field(default_factory=time.time)
    baseline_day: Optional[str] = None
    last_snapshot_at: float = 0.0
    last_history_at: float = 0.0
    # activo -> {timestamp: [ts, open, high, low, close]}
    history: Dict[str, Dict[int, List[float]]] = field(default_factory=dict)


# ---------------------------------------------------------------------- BD


def ensure_schema(conn: psycopg.Connection) -> None:
    """Columna aditiva para los datos en vivo que muestra el panel (idempotente)."""
    with conn.cursor() as cur:
        cur.execute("ALTER TABLE bot_config ADD COLUMN IF NOT EXISTS live_snapshot jsonb")
        cur.execute(
            """
            CREATE TABLE IF NOT EXISTS candle_history (
                id text PRIMARY KEY,
                user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
                pair text NOT NULL,
                timeframe_seconds integer NOT NULL,
                candles jsonb NOT NULL,
                candle_count integer NOT NULL DEFAULT 0,
                first_ts double precision,
                last_ts double precision,
                updated_at timestamp NOT NULL DEFAULT now()
            )
            """
        )
    conn.commit()


def update_config(cur, user_id: str, **fields: Any) -> None:
    """UPDATE bot_config con heartbeat. Valores dict/list se guardan como JSON."""
    fields.setdefault("last_heartbeat_at", datetime.now(timezone.utc))
    fields["updated_at"] = datetime.now(timezone.utc)
    cols, values = [], []
    for col, val in fields.items():
        cols.append(f"{col} = %s")
        values.append(json.dumps(val) if isinstance(val, (dict, list)) else val)
    values.append(user_id)
    cur.execute(f"UPDATE bot_config SET {', '.join(cols)} WHERE user_id = %s", values)


def fail_and_stop(cur, conn, user_id: str, message: str, status: str = "error") -> None:
    update_config(cur, user_id, is_running=False, worker_status=status, worker_message=message)
    conn.commit()


# ---------------------------------------------------------------------- snapshot


def build_snapshot(
    adapter: IQOptionAdapter,
    cfg: Dict[str, Any],
    asset: str,
    market: str,
    payout: float,
    balance: float,
    mood_call_pct: Optional[float] = None,
) -> Dict[str, Any]:
    timeframe = int(cfg.get("timeframe_seconds") or 60)
    raw = adapter.get_candles(asset, timeframe, SNAPSHOT_CANDLES, include_open=True)
    if mood_call_pct is None:
        mood_call_pct = adapter.get_traders_mood_call_pct(asset)
    return {
        "pair": asset,
        "market": market,
        "payoutPct": payout,
        "moodCallPct": mood_call_pct,
        "balance": round(balance, 2),
        "accountType": cfg["account_type"],
        "timeframeSeconds": timeframe,
        "candles": [normalize_candle(c) for c in raw],
        "updatedAt": datetime.now(timezone.utc).isoformat(),
    }


# ---------------------------------------------------------------------- sesión IQ


def session_key(cfg: Dict[str, Any]) -> str:
    # Incluye el texto cifrado: si el usuario cambia su clave/SSID se reconecta.
    return "|".join(
        str(cfg.get(k) or "")
        for k in ("iq_auth_method", "iq_email", "account_type", "iq_password_encrypted", "iq_ssid_encrypted")
    )


def open_session(
    cur, conn, cfg: Dict[str, Any], sessions: Dict[str, UserSession]
) -> Optional[UserSession]:
    """Devuelve una sesión conectada, o None si aún no se puede operar."""
    user_id = cfg["user_id"]
    key = session_key(cfg)
    sess = sessions.get(user_id)

    if sess and sess.key != key:
        logger.info("Credenciales o cuenta cambiaron para %s; reconectando.", user_id)
        sess.adapter.close()
        sessions.pop(user_id, None)
        sess = None

    if sess and sess.connected:
        return sess

    # --- 2FA pendiente: esperamos el código que el usuario escribe en el panel
    if sess and sess.adapter.awaiting_2fa:
        code = (cfg.get("iq_two_factor_code") or "").strip()
        if time.time() - sess.pending_since > PENDING_2FA_TTL_SECONDS:
            sessions.pop(user_id, None)
            fail_and_stop(cur, conn, user_id, "El código 2FA caducó. Inicia el bot otra vez para recibir uno nuevo.")
            return None
        if not code:
            update_config(
                cur,
                user_id,
                worker_status="awaiting_2fa",
                worker_message="IQ Option envió un código de verificación (2FA). Escríbelo en el panel y pulsa Enviar.",
            )
            conn.commit()
            return None
        ok, msg = sess.adapter.submit_2fa(code)
        update_config(cur, user_id, iq_two_factor_code=None)
        conn.commit()
        if not ok:
            sessions.pop(user_id, None)
            fail_and_stop(cur, conn, user_id, f"Código 2FA rechazado ({msg}). Inicia el bot de nuevo para recibir otro.")
            return None
        sess.connected = True
        logger.info("2FA validado para %s.", user_id)
        return sess

    # --- conexión nueva
    auth_method = str(cfg.get("iq_auth_method") or "PASSWORD").upper()
    try:
        password = decrypt_secret(cfg["iq_password_encrypted"]) if cfg.get("iq_password_encrypted") else ""
        ssid = decrypt_secret(cfg["iq_ssid_encrypted"]) if cfg.get("iq_ssid_encrypted") else None
    except Exception as exc:  # noqa: BLE001
        logger.error("Error descifrando credenciales de %s: %s", user_id, exc)
        fail_and_stop(
            cur,
            conn,
            user_id,
            "No se pudieron descifrar tus credenciales: CREDENTIALS_ENCRYPTION_KEY del PC no coincide con la de Vercel. Corrígela o guarda la clave de nuevo.",
        )
        return None

    update_config(cur, user_id, worker_status="connecting", worker_message="Conectando con IQ Option...")
    conn.commit()

    adapter = IQOptionAdapter(
        email=cfg.get("iq_email") or "",
        password=password,
        account_type=cfg["account_type"],
        auth_method=auth_method,
        ssid=ssid,
    )
    ok, msg = adapter.connect()
    if ok:
        sess = UserSession(key=key, adapter=adapter, connected=True)
        sessions[user_id] = sess
        logger.info("%s", msg)
        return sess

    if msg == "2FA":
        sessions[user_id] = UserSession(key=key, adapter=adapter, connected=False)
        # Borra cualquier código viejo: solo vale el que llegue a partir de ahora.
        update_config(
            cur,
            user_id,
            iq_two_factor_code=None,
            worker_status="awaiting_2fa",
            worker_message="IQ Option envió un código de verificación (2FA). Escríbelo en el panel y pulsa Enviar.",
        )
        conn.commit()
        logger.info("IQ Option pidió 2FA para %s; esperando código desde el panel.", user_id)
        return None

    logger.warning("Fallo de conexión para %s: %s", user_id, msg)
    fail_and_stop(cur, conn, user_id, f"IQ Option rechazó la conexión: {msg}")
    return None


# ---------------------------------------------------------------------- ciclo


def refresh_day_baseline(cur, conn, sess: UserSession, user_id: str, balance: float) -> bool:
    """El stop diario se mide desde el saldo real al conectar o al empezar el día (UTC)."""
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    if sess.baseline_day == today:
        return False
    sess.baseline_day = today
    update_config(cur, user_id, starting_day_balance=balance, current_balance=balance)
    conn.commit()
    return True


def maybe_publish_snapshot(cur, conn, sess, cfg, asset, market, payout, balance, mood=None) -> None:
    if time.time() - sess.last_snapshot_at < SNAPSHOT_EVERY_SECONDS:
        return
    try:
        snap = build_snapshot(sess.adapter, cfg, asset, market, payout, balance, mood)
    except Exception as exc:  # noqa: BLE001
        logger.debug("No se pudo construir el snapshot: %s", exc)
        return
    if snap["candles"]:
        update_config(cur, cfg["user_id"], live_snapshot=snap)
        conn.commit()
        sess.last_snapshot_at = time.time()


def _compact(raw: Dict[str, Any]) -> List[float]:
    c = normalize_candle(raw)
    return [c["timestamp"], round(c["open"], 6), round(c["high"], 6), round(c["low"], 6), round(c["close"], 6)]


def maybe_store_history(cur, conn, sess: UserSession, cfg: Dict[str, Any]) -> None:
    """
    Acumula velas cerradas REALES por par en la tabla candle_history (las usa el backtester).
    Al conectar descarga hasta 4000 velas hacia atrás; después agrega las nuevas cada 30 min.
    Se guardan como [ts, open, high, low, close] para ocupar poco.
    """
    if time.time() - sess.last_history_at < HISTORY_EVERY_SECONDS:
        return
    sess.last_history_at = time.time()
    adapter = sess.adapter
    user_id = cfg["user_id"]
    timeframe = int(cfg.get("timeframe_seconds") or 60)
    prefer_otc = bool(cfg.get("prefer_otc"))

    for raw_pair in cfg.get("active_pairs") or ["EURUSD"]:
        base = str(raw_pair).replace("-OTC", "")
        candidates = [f"{base}-OTC", base] if prefer_otc else [base, f"{base}-OTC"]
        asset = next(
            (a for a in candidates if adapter.asset_exists(a) and adapter.is_market_open(a)), None
        )
        if asset is None:
            continue
        row_id = f"{user_id}:{asset}:{timeframe}"
        store = sess.history.get(asset)

        if store is None:
            store = {}
            cur.execute("SELECT candles FROM candle_history WHERE id = %s", (row_id,))
            row = cur.fetchone()
            for c in (row or {}).get("candles") or []:
                store[int(c[0])] = c
            # Descarga hacia atrás por páginas de 1000 velas.
            end_time: Optional[float] = None
            for _ in range(HISTORY_BACKFILL_PAGES):
                page = adapter.get_candles(asset, timeframe, 1000, end_time=end_time)
                if not page:
                    break
                for raw in page:
                    c = _compact(raw)
                    store[int(c[0])] = c
                oldest = min(int(r.get("from") or 0) for r in page)
                end_time = oldest - 1
            sess.history[asset] = store
        else:
            for raw in adapter.get_candles(asset, timeframe, 999):
                c = _compact(raw)
                store[int(c[0])] = c

        if not store:
            continue
        # La última vela de la página más reciente puede estar abierta: se descarta.
        now_bucket = int(time.time()) // timeframe * timeframe
        candles = [store[k] for k in sorted(store) if k < now_bucket][-HISTORY_MAX_CANDLES:]
        cur.execute(
            """
            INSERT INTO candle_history (id, user_id, pair, timeframe_seconds, candles, candle_count, first_ts, last_ts, updated_at)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, NOW())
            ON CONFLICT (id) DO UPDATE SET
                candles = EXCLUDED.candles,
                candle_count = EXCLUDED.candle_count,
                first_ts = EXCLUDED.first_ts,
                last_ts = EXCLUDED.last_ts,
                updated_at = NOW()
            """,
            (row_id, user_id, asset, timeframe, json.dumps(candles), len(candles), candles[0][0], candles[-1][0]),
        )
        conn.commit()
        logger.info("Historial real %s: %d velas guardadas.", asset, len(candles))


def _to_epoch(value: Any) -> Optional[float]:
    """timestamp sin zona (guardado en UTC) -> segundos Unix."""
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.timestamp()


def update_peak(cur, conn, cfg: Dict[str, Any], balance: float) -> float:
    """Saldo máximo por cuenta (base del tope de caída total)."""
    peak = next_peak(
        float(cfg.get("peak_balance") or 0), cfg.get("peak_account_type"), balance, cfg["account_type"]
    )
    if peak != float(cfg.get("peak_balance") or 0) or cfg.get("peak_account_type") != cfg["account_type"]:
        update_config(cur, cfg["user_id"], peak_balance=peak, peak_account_type=cfg["account_type"])
        conn.commit()
        cfg["peak_balance"] = peak
        cfg["peak_account_type"] = cfg["account_type"]
    return peak


def check_guards(cur, cfg: Dict[str, Any], balance: float):
    """Límite diario, pausa por racha, horario y tope de caída (mismas reglas que el panel)."""
    now = time.time()
    tz = int(cfg.get("tz_offset_minutes") or 0)
    day_start = datetime.fromtimestamp(local_day_start_sec(now, tz), timezone.utc).replace(tzinfo=None)
    cur.execute(
        "SELECT COUNT(*) AS n FROM trade_log WHERE user_id = %s AND account_type = %s AND opened_at >= %s",
        (cfg["user_id"], cfg["account_type"], day_start),
    )
    trades_today = int(cur.fetchone()["n"])
    return evaluate_guards(
        GuardConfig(
            max_trades_per_day=int(cfg.get("max_trades_per_day") or 0),
            trading_hours_start=int(cfg.get("trading_hours_start") or 0),
            trading_hours_end=int(cfg.get("trading_hours_end") or 0),
            tz_offset_minutes=tz,
            max_drawdown_pct=float(cfg.get("max_drawdown_pct") or 0),
        ),
        GuardState(
            now_sec=now,
            trades_today=trades_today,
            paused_until_sec=_to_epoch(cfg.get("paused_until")),
            balance=balance,
            peak_balance=float(cfg.get("peak_balance") or 0),
        ),
    )


def resolve_pairs(
    adapter: IQOptionAdapter, cfg: Dict[str, Any]
) -> List[Tuple[str, str, float]]:
    pairs = cfg.get("active_pairs") or ["EURUSD"]
    markets = cfg.get("market_types") or ["binary", "digital"]
    min_payout = int(cfg.get("min_payout") or 80)
    prefer_otc = bool(cfg.get("prefer_otc"))
    resolved = []
    for raw_pair in pairs:
        item = adapter.resolve_open_asset_and_market(raw_pair, markets, prefer_otc, min_payout)
        if item:
            resolved.append(item)
    return resolved


def run_signal_only(cur, conn, sess, cfg, balance) -> None:
    user_id = cfg["user_id"]
    timeframe = int(cfg.get("timeframe_seconds") or 60)
    secs_remaining = timeframe - (int(time.time()) % timeframe)
    strategy_name = str(cfg.get("strategy") or "bollinger_rsi")
    params = cfg.get("strategy_params") or {}

    resolved = resolve_pairs(sess.adapter, cfg)
    if not resolved:
        update_config(
            cur,
            user_id,
            current_balance=balance,
            worker_status="connected",
            worker_message=f"Conectado ({cfg['account_type']}) | Ningún par abierto con payout ≥ {cfg.get('min_payout')}%.",
        )
        conn.commit()
        return

    message = f"Radar IQ en vivo ({secs_remaining}s para nueva vela) — Escaneando {len(resolved)} pares..."
    for asset, mkt, payout in resolved:
        # Incluye la vela en formación para avisar ANTES del cierre.
        bars = sess.adapter.get_candles(asset, timeframe, 50, include_open=True)
        sig, reason, _ = analyze_candles(bars, strategy_name, params)
        if sig:
            accion = "COMPRA (CALL)" if sig == "CALL" else "VENTA (PUT)"
            message = f"⚡ PRE-ALERTA: Prepara {accion} en {asset} (Payout {payout:.0f}%) — Entra en {secs_remaining}s | {reason}"
            break

    asset, mkt, payout = resolved[0]
    maybe_publish_snapshot(cur, conn, sess, cfg, asset, mkt, payout, balance)
    update_config(cur, user_id, current_balance=balance, worker_status="connected", worker_message=message)
    conn.commit()


def run_auto_trading(cur, conn, sess, cfg, balance) -> None:
    user_id = cfg["user_id"]
    adapter = sess.adapter

    risk = evaluate_risk(
        RiskInput(
            current_balance=balance,
            starting_day_balance=float(cfg["starting_day_balance"]),
            sizing_mode=str(cfg["sizing_mode"]),
            risk_percent=float(cfg["risk_percent"]),
            fixed_amount=float(cfg["fixed_amount"]),
            max_martingale_steps=int(cfg["max_martingale_steps"]),
            martingale_multiplier=float(cfg["martingale_multiplier"]),
            soros_levels=int(cfg["soros_levels"]),
            daily_stop_win_pct=float(cfg["daily_stop_win_pct"]),
            daily_stop_loss_pct=float(cfg["daily_stop_loss_pct"]),
            consecutive_losses=int(cfg["consecutive_losses"]),
            consecutive_wins=int(cfg["consecutive_wins"]),
            last_win_profit=float(cfg["last_win_profit"]),
        )
    )
    if not risk.allowed:
        update_config(
            cur,
            user_id,
            is_running=False,
            current_balance=balance,
            worker_status="paused_risk",
            worker_message=risk.reason,
        )
        conn.commit()
        return

    timeframe = int(cfg.get("timeframe_seconds") or 60)
    sec_in_bar = int(time.time()) % timeframe
    resolved = resolve_pairs(adapter, cfg)

    if resolved:
        asset0, mkt0, payout0 = resolved[0]
        maybe_publish_snapshot(cur, conn, sess, cfg, asset0, mkt0, payout0, balance)
    else:
        update_config(
            cur,
            user_id,
            current_balance=balance,
            worker_status="connected",
            worker_message=f"Conectado ({cfg['account_type']}) | Ningún par abierto con payout ≥ {cfg.get('min_payout')}%.",
        )
        conn.commit()
        return

    update_peak(cur, conn, cfg, balance)
    guard = check_guards(cur, cfg, balance)
    if guard.action == "stop":
        fail_and_stop(cur, conn, user_id, guard.reason or "Detenido por control de riesgo.", status="paused_risk")
        logger.warning("%s", guard.reason)
        return
    if guard.action == "wait":
        update_config(
            cur,
            user_id,
            current_balance=balance,
            worker_status="connected",
            worker_message=f"Conectado ({cfg['account_type']}) | {guard.reason}",
        )
        conn.commit()
        return

    # Solo se entra en los primeros segundos de una vela nueva (sin repintado).
    if bool(cfg.get("candle_sync_mode", True)) and sec_in_bar > 6:
        update_config(
            cur,
            user_id,
            current_balance=balance,
            worker_status="connected",
            worker_message=f"Conectado ({cfg['account_type']}) | Esperando cierre de vela ({timeframe - sec_in_bar}s)...",
        )
        conn.commit()
        return

    exp_mins = int(cfg.get("expiration_minutes") or 1)
    use_mood = bool(cfg.get("use_traders_mood", True))
    min_mood_pct = int(cfg.get("min_mood_pct") or 55)
    strategy_name = str(cfg.get("strategy") or "bollinger_rsi")
    params = cfg.get("strategy_params") or {}

    for asset, mkt_type, payout_pct in resolved:
        candles = adapter.get_candles(asset, timeframe, 50)
        sig, reason, snapshot = analyze_candles(candles, strategy_name, params)
        if not sig:
            continue

        mood_call_pct = adapter.get_traders_mood_call_pct(asset)
        snapshot["tradersMoodCallPct"] = mood_call_pct
        snapshot["reason"] = reason
        # 50.0 exacto = IQ Option aún no envió el sentimiento: no se filtra con un dato inexistente.
        if use_mood and mood_call_pct != 50.0:
            side_pct = mood_call_pct if sig == "CALL" else 100.0 - mood_call_pct
            if side_pct < min_mood_pct:
                logger.info("Señal %s en %s filtrada por Traders Mood (%.1f%% < %d%%)", sig, asset, side_pct, min_mood_pct)
                continue

        direction = ("BUY" if sig == "CALL" else "SELL") if mkt_type in ("forex", "crypto") else sig
        ok, order_ref = adapter.place_order(asset, mkt_type, direction, risk.stake_amount, exp_mins)
        if not ok:
            logger.warning("IQ Option rechazó la orden en %s: %s", asset, order_ref)
            update_config(
                cur,
                user_id,
                current_balance=balance,
                worker_status="connected",
                worker_message=f"IQ Option rechazó la orden en {asset}: {order_ref}",
            )
            conn.commit()
            continue

        trade_id = str(uuid.uuid4())
        entry_price = float(snapshot.get("close", 0.0))
        cur.execute(
            """
            INSERT INTO trade_log (
                id, user_id, external_order_id, account_type, market_type,
                asset, direction, strategy, stake_amount, balance_before,
                payout_pct, entry_price, expiration_minutes, martingale_step,
                status, profit, indicators_snapshot, opened_at
            ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, 'OPEN', 0, %s, %s)
            """,
            (
                trade_id, user_id, order_ref, cfg["account_type"], mkt_type,
                asset, direction, strategy_name, risk.stake_amount, balance,
                payout_pct, entry_price, exp_mins, risk.martingale_step,
                json.dumps(snapshot), datetime.now(timezone.utc),
            ),
        )
        update_config(
            cur,
            user_id,
            current_balance=balance,
            worker_status="connected",
            worker_message=f"Orden {direction} enviada en {asset} | {risk.stake_amount:.2f} USD | esperando resultado...",
        )
        conn.commit()
        logger.info("Orden %s %s %.2f USD (%s) id=%s", direction, asset, risk.stake_amount, mkt_type, order_ref)

        if mkt_type not in ("binary", "digital"):
            return

        result, profit = adapter.wait_result(order_ref, mkt_type, timeout_seconds=exp_mins * 60 + 90)
        new_balance = adapter.get_balance()
        end_candles = adapter.get_candles(asset, timeframe, 2)
        exit_price = float(end_candles[-1]["close"]) if end_candles else entry_price

        wins, losses = int(cfg["consecutive_wins"]), int(cfg["consecutive_losses"])
        last_win = float(cfg["last_win_profit"])
        if result == "WIN":
            wins, losses, last_win = wins + 1, 0, profit
        elif result == "LOSS":
            wins, losses, last_win = 0, losses + 1, 0.0

        pause_until, losses = pause_after_loss(
            losses, int(cfg.get("loss_streak_pause") or 0), int(cfg.get("pause_minutes") or 30), time.time()
        )
        pause_note = ""
        if pause_until is not None:
            update_config(
                cur,
                user_id,
                paused_until=datetime.fromtimestamp(pause_until, timezone.utc).replace(tzinfo=None),
            )
            pause_note = f" | Racha de {cfg.get('loss_streak_pause')} pérdidas: pausa de {cfg.get('pause_minutes')} min"
            logger.info("Pausa por racha de pérdidas hasta %s", datetime.fromtimestamp(pause_until))

        cur.execute(
            "UPDATE trade_log SET status = %s, profit = %s, exit_price = %s, closed_at = NOW() WHERE id = %s",
            (result, profit, exit_price, trade_id),
        )
        update_config(
            cur,
            user_id,
            current_balance=new_balance,
            consecutive_wins=wins,
            consecutive_losses=losses,
            last_win_profit=last_win,
            worker_message=f"Resultado {asset}: {result} ({profit:+.2f} USD) | Saldo: {new_balance:.2f} USD{pause_note}",
        )
        conn.commit()
        update_peak(cur, conn, cfg, new_balance)
        logger.info("Resultado %s: %s %+.2f USD", asset, result, profit)
        return  # una operación por ciclo

    update_config(
        cur,
        user_id,
        current_balance=balance,
        worker_status="connected",
        worker_message=f"Conectado ({cfg['account_type']}) | Analizando {len(resolved)} pares en vivo, sin señal todavía.",
    )
    conn.commit()


def process_user(cur, conn, cfg: Dict[str, Any], sessions: Dict[str, UserSession]) -> None:
    user_id = cfg["user_id"]
    auth_method = str(cfg.get("iq_auth_method") or "PASSWORD").upper()
    exec_mode = str(cfg.get("execution_mode") or "IQ_WORKER")
    has_password = bool(cfg.get("iq_email") and cfg.get("iq_password_encrypted"))
    has_ssid = bool(cfg.get("iq_ssid_encrypted"))
    # Usa el método que tenga datos si el elegido está vacío.
    if auth_method == "SSID" and not has_ssid and has_password:
        auth_method = "PASSWORD"
    elif auth_method == "PASSWORD" and not has_password and has_ssid:
        auth_method = "SSID"
    cfg["iq_auth_method"] = auth_method

    if exec_mode == "IQ_WORKER" and cfg["account_type"] == "REAL" and not ALLOW_REAL:
        fail_and_stop(
            cur,
            conn,
            user_id,
            "Auto-trading en cuenta REAL bloqueado por seguridad. Usa PRACTICE, o agrega IQ_ALLOW_REAL=true en .env.local del PC y reinicia el motor.",
        )
        return
    if auth_method == "SSID" and not cfg.get("iq_ssid_encrypted"):
        fail_and_stop(cur, conn, user_id, "Falta el token SSID de IQ Option.")
        return
    if auth_method == "PASSWORD" and (not cfg.get("iq_email") or not cfg.get("iq_password_encrypted")):
        fail_and_stop(cur, conn, user_id, "Faltan correo y contraseña de IQ Option.")
        return

    sess = open_session(cur, conn, cfg, sessions)
    if sess is None:
        return
    if not sess.adapter.ensure_connected():
        sessions.pop(user_id, None)
        update_config(cur, user_id, worker_status="connecting", worker_message="Se perdió la conexión con IQ Option. Reintentando...")
        conn.commit()
        return

    balance = sess.adapter.get_balance()
    if refresh_day_baseline(cur, conn, sess, user_id, balance):
        cfg["starting_day_balance"] = balance

    try:
        maybe_store_history(cur, conn, sess, cfg)
    except Exception as exc:  # noqa: BLE001 - el historial es opcional
        conn.rollback()
        logger.warning("No se pudo guardar el historial de velas: %s", exc)

    if exec_mode == "IQ_SIGNAL_ONLY":
        run_signal_only(cur, conn, sess, cfg, balance)
    else:
        run_auto_trading(cur, conn, sess, cfg, balance)


def process_active_users(conn: psycopg.Connection, sessions: Dict[str, UserSession]) -> None:
    with conn.cursor() as cur:
        # Latido del motor: el panel lo usa para mostrar "Motor conectado" aunque el bot esté detenido.
        cur.execute(
            """
            UPDATE bot_config bc SET last_heartbeat_at = NOW()
            FROM "user" u
            WHERE u.id = bc.user_id
              AND bc.execution_mode IN ('IQ_WORKER', 'IQ_SIGNAL_ONLY')
              AND (%s = '' OR LOWER(u.email) = %s)
            """,
            (WORKER_USER_EMAIL, WORKER_USER_EMAIL),
        )
        cur.execute(
            """
            SELECT bc.* FROM bot_config bc
            JOIN "user" u ON u.id = bc.user_id
            WHERE bc.is_running = true
              AND bc.execution_mode IN ('IQ_WORKER', 'IQ_SIGNAL_ONLY')
              AND COALESCE(u.is_suspended, false) = false
              AND (%s = '' OR LOWER(u.email) = %s)
            ORDER BY bc.updated_at DESC
            """,
            (WORKER_USER_EMAIL, WORKER_USER_EMAIL),
        )
        configs = cur.fetchall()
        conn.commit()

        # iqoptionapi guarda la sesión en variables globales: un proceso = una cuenta IQ.
        if len(configs) > 1:
            for extra in configs[1:]:
                update_config(
                    cur,
                    extra["user_id"],
                    worker_status="error",
                    worker_message="Este motor ya atiende otra cuenta. Ejecuta un motor por cuenta con WORKER_USER_EMAIL.",
                )
            conn.commit()
            configs = configs[:1]

        running_ids = {c["user_id"] for c in configs}
        for user_id in list(sessions.keys()):
            if user_id not in running_ids:
                sessions.pop(user_id).adapter.close()
                logger.info("Bot detenido para %s; sesión de IQ Option cerrada.", user_id)

        for cfg in configs:
            if shutdown_event.is_set():
                break
            try:
                process_user(cur, conn, cfg, sessions)
            except Exception as exc:  # noqa: BLE001
                conn.rollback()
                logger.exception("Error procesando %s: %s", cfg["user_id"], exc)
                update_config(cur, cfg["user_id"], worker_status="error", worker_message=f"Error del motor: {exc}")
                conn.commit()


def heartbeat_loop(db_url: str) -> None:
    """
    Latido independiente cada 5 s: aunque el ciclo principal esté esperando a IQ Option
    (login, resultado de una orden), el panel sigue viendo el motor encendido.
    """
    conn: Optional[psycopg.Connection] = None
    while not shutdown_event.is_set():
        try:
            if conn is None or conn.closed:
                conn = psycopg.connect(db_url, autocommit=True)
            conn.execute(
                """
                UPDATE bot_config bc SET last_heartbeat_at = NOW()
                FROM "user" u
                WHERE u.id = bc.user_id
                  AND bc.execution_mode IN ('IQ_WORKER', 'IQ_SIGNAL_ONLY')
                  AND (%s = '' OR LOWER(u.email) = %s)
                """,
                (WORKER_USER_EMAIL, WORKER_USER_EMAIL),
            )
        except Exception as exc:  # noqa: BLE001
            logger.debug("Latido fallido: %s", exc)
            conn = None
        shutdown_event.wait(timeout=5)


def main() -> None:
    db_url = os.getenv("DATABASE_URL")
    if not db_url:
        logger.error("DATABASE_URL no encontrada en .env.local ni .env")
        sys.exit(1)

    logger.info("Motor BOT-IQ iniciado. Cuenta REAL para auto-trading: %s", "PERMITIDA" if ALLOW_REAL else "bloqueada")
    if WORKER_USER_EMAIL:
        logger.info("Atendiendo solo al usuario del panel: %s", WORKER_USER_EMAIL)

    sessions: Dict[str, UserSession] = {}
    conn: Optional[psycopg.Connection] = None
    threading.Thread(target=heartbeat_loop, args=(db_url,), daemon=True, name="latido").start()

    while not shutdown_event.is_set():
        try:
            if conn is None or conn.closed:
                conn = psycopg.connect(db_url, row_factory=dict_row)
                ensure_schema(conn)
                logger.info("Conectado a la base de datos. Esperando que inicies el bot desde el panel...")
            process_active_users(conn, sessions)
        except psycopg.OperationalError as exc:
            logger.warning("Conexión con la base de datos perdida: %s", exc)
            conn = None
        except Exception as exc:  # noqa: BLE001
            logger.exception("Error en ciclo principal del worker: %s", exc)
            if conn is not None:
                try:
                    conn.rollback()
                except Exception:  # noqa: BLE001
                    conn = None
        shutdown_event.wait(timeout=LOOP_SECONDS)

    for sess in sessions.values():
        sess.adapter.close()
    if conn is not None:
        conn.close()
    logger.info("Motor BOT-IQ detenido limpiamente.")


if __name__ == "__main__":
    main()
