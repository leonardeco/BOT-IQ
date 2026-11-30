import json
import logging
import os
import signal
import sys
import time
import uuid
from datetime import datetime, timezone
from threading import Event
from typing import Dict

import psycopg
from psycopg.rows import dict_row
from dotenv import load_dotenv

from crypto_utils import decrypt_secret
from iq_connector import IQOptionAdapter
from risk import RiskInput, evaluate_risk
from strategy import analyze_candles

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
)
logger = logging.getLogger("bot_worker")

root_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
load_dotenv(os.path.join(root_dir, ".env.local"))
load_dotenv(os.path.join(root_dir, ".env"))

shutdown_event = Event()


def _handle_sigterm(signum, frame):
    logger.info("Señal de apagado recibida. Cerrando ciclo de forma segura...")
    shutdown_event.set()


signal.signal(signal.SIGTERM, _handle_sigterm)
signal.signal(signal.SIGINT, _handle_sigterm)


def process_active_users(sessions: Dict[str, IQOptionAdapter]) -> None:
    db_url = os.getenv("DATABASE_URL")
    if not db_url:
        logger.error("DATABASE_URL no encontrada en .env.local ni .env")
        time.sleep(5)
        return

    with psycopg.connect(db_url, row_factory=dict_row) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT bc.* FROM bot_config bc
                JOIN "user" u ON u.id = bc.user_id
                WHERE bc.is_running = true
                  AND bc.execution_mode IN ('IQ_WORKER', 'IQ_SIGNAL_ONLY')
                  AND COALESCE(u.is_suspended, false) = false
                """
            )
            configs = cur.fetchall()

            for cfg in configs:
                if shutdown_event.is_set():
                    break

                user_id = cfg["user_id"]
                auth_method = str(cfg.get("iq_auth_method") or "PASSWORD").upper()
                iq_email = cfg.get("iq_email") or ""
                iq_enc_pw = cfg.get("iq_password_encrypted")
                iq_enc_ssid = cfg.get("iq_ssid_encrypted")
                two_factor = cfg.get("iq_two_factor_code")

                if auth_method == "SSID" and not iq_enc_ssid:
                    cur.execute(
                        """
                        UPDATE bot_config
                        SET is_running = false,
                            worker_status = 'error',
                            worker_message = 'Falta el token SSID de IQ Option.',
                            updated_at = NOW()
                        WHERE user_id = %s
                        """,
                        (user_id,),
                    )
                    conn.commit()
                    continue
                if auth_method == "PASSWORD" and (not iq_email or not iq_enc_pw):
                    cur.execute(
                        """
                        UPDATE bot_config
                        SET is_running = false,
                            worker_status = 'error',
                            worker_message = 'Faltan correo y contraseña de IQ Option.',
                            updated_at = NOW()
                        WHERE user_id = %s
                        """,
                        (user_id,),
                    )
                    conn.commit()
                    continue

                try:
                    iq_password = decrypt_secret(iq_enc_pw) if iq_enc_pw else ""
                    iq_ssid = decrypt_secret(iq_enc_ssid) if iq_enc_ssid else None
                except Exception as exc:
                    logger.error("Error descifrando credenciales de %s: %s", user_id, exc)
                    cur.execute(
                        """
                        UPDATE bot_config
                        SET is_running = false,
                            worker_status = 'error',
                            worker_message = 'Error descifrando credenciales. Guárdalas nuevamente.',
                            updated_at = NOW()
                        WHERE user_id = %s
                        """,
                        (user_id,),
                    )
                    conn.commit()
                    continue

                session_key = f"{user_id}:{auth_method}:{iq_email}:{cfg['account_type']}"
                adapter = sessions.get(session_key)

                if adapter is None:
                    adapter = IQOptionAdapter(
                        email=iq_email,
                        password=iq_password,
                        account_type=cfg["account_type"],
                        auth_method=auth_method,
                        ssid=iq_ssid,
                        two_factor_code=two_factor,
                    )
                    ok, msg = adapter.connect()
                    if not ok:
                        cur.execute(
                            """
                            UPDATE bot_config
                            SET is_running = false,
                                worker_status = 'error',
                                worker_message = %s,
                                updated_at = NOW()
                            WHERE user_id = %s
                            """,
                            (f"Fallo conexión IQ Option: {msg}", user_id),
                        )
                        conn.commit()
                        continue
                    sessions[session_key] = adapter

                live_balance = adapter.get_balance()

                risk_decision = evaluate_risk(
                    RiskInput(
                        current_balance=live_balance,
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

                if not risk_decision.allowed:
                    cur.execute(
                        """
                        UPDATE bot_config
                        SET is_running = false,
                            current_balance = %s,
                            worker_status = 'paused_risk',
                            worker_message = %s,
                            last_heartbeat_at = NOW(),
                            updated_at = NOW()
                        WHERE user_id = %s
                        """,
                        (live_balance, risk_decision.reason, user_id),
                    )
                    conn.commit()
                    continue

                timeframe = int(cfg.get("timeframe_seconds") or 60)
                exec_mode = str(cfg.get("execution_mode") or "IQ_WORKER")
                candle_sync = bool(cfg.get("candle_sync_mode", True))
                sec_in_bar = int(time.time()) % timeframe
                secs_remaining = timeframe - sec_in_bar

                # In IQ_SIGNAL_ONLY mode, scan during the last 20s BEFORE close to alert user in advance!
                if exec_mode == "IQ_SIGNAL_ONLY":
                    pairs = cfg.get("active_pairs") or ["EURUSD"]
                    markets = cfg.get("market_types") or ["binary", "digital"]
                    min_payout = int(cfg.get("min_payout") or 80)
                    prefer_otc = bool(cfg.get("prefer_otc"))
                    strategy_name = str(cfg.get("strategy") or "bollinger_rsi")
                    strategy_params = cfg.get("strategy_params") or {}
                    alert_msg = f"Radar IQ en vivo ({secs_remaining}s para nueva vela) — Escaneando {len(pairs)} pares..."

                    for raw_pair in pairs:
                        resolved = adapter.resolve_open_asset_and_market(
                            raw_pair, markets, prefer_otc, min_payout
                        )
                        if not resolved:
                            continue
                        asset, mkt_type, payout_pct = resolved
                        # Include forming candle to warn in the prior moment
                        live_bars = adapter.api.get_candles(asset, timeframe, 50, time.time()) or []
                        sig, reason, _ = analyze_candles(live_bars, strategy_name, strategy_params)
                        if sig:
                            accion = "COMPRA (CALL)" if sig == "CALL" else "VENTA (PUT)"
                            alert_msg = f"⚡ PRE-ALERTA IQ OPTION: Prepara {accion} en {asset} (Payout {payout_pct:.0f}%) — Entra en {secs_remaining}s | {reason}"
                            break

                    cur.execute(
                        """
                        UPDATE bot_config
                        SET current_balance = %s,
                            worker_status = 'connected',
                            worker_message = %s,
                            last_heartbeat_at = NOW(),
                            updated_at = NOW()
                        WHERE user_id = %s
                        """,
                        (live_balance, alert_msg, user_id),
                    )
                    conn.commit()
                    continue

                # Non-repainting candle boundary sync: enter within first 6s of new candle
                if candle_sync and sec_in_bar > 6:
                    cur.execute(
                        """
                        UPDATE bot_config
                        SET current_balance = %s,
                            worker_status = 'connected',
                            worker_message = %s,
                            last_heartbeat_at = NOW(),
                            updated_at = NOW()
                        WHERE user_id = %s
                        """,
                        (
                            live_balance,
                            f"Conectado ({cfg['account_type']}) | Esperando cierre exacto de vela ({timeframe - sec_in_bar}s)...",
                            user_id,
                        ),
                    )
                    conn.commit()
                    continue

                pairs = cfg.get("active_pairs") or ["EURUSD"]
                markets = cfg.get("market_types") or ["binary", "digital"]
                exp_mins = int(cfg.get("expiration_minutes") or 1)
                min_payout = int(cfg.get("min_payout") or 80)
                prefer_otc = bool(cfg.get("prefer_otc"))
                use_mood = bool(cfg.get("use_traders_mood", True))
                min_mood_pct = int(cfg.get("min_mood_pct") or 55)
                strategy_name = str(cfg.get("strategy") or "bollinger_rsi")
                strategy_params = cfg.get("strategy_params") or {}

                opened_any = False

                for raw_pair in pairs:
                    resolved = adapter.resolve_open_asset_and_market(
                        raw_pair, markets, prefer_otc, min_payout
                    )
                    if not resolved:
                        continue

                    asset, mkt_type, payout_pct = resolved
                    candles = adapter.get_closed_candles(asset, timeframe, 50)
                    sig, reason, snapshot = analyze_candles(
                        candles, strategy_name, strategy_params
                    )

                    if not sig:
                        continue

                    mood_call_pct = adapter.get_traders_mood_call_pct(asset)
                    snapshot["tradersMoodCallPct"] = mood_call_pct

                    if use_mood:
                        if sig == "CALL" and mood_call_pct < min_mood_pct:
                            logger.info(
                                "Señal CALL en %s filtrada por Traders Mood (%.1f%% < %d%%)",
                                asset,
                                mood_call_pct,
                                min_mood_pct,
                            )
                            continue
                        if sig == "PUT" and (100.0 - mood_call_pct) < min_mood_pct:
                            logger.info(
                                "Señal PUT en %s filtrada por Traders Mood (%.1f%% < %d%%)",
                                asset,
                                100.0 - mood_call_pct,
                                min_mood_pct,
                            )
                            continue

                    direction = (
                        ("BUY" if sig == "CALL" else "SELL")
                        if mkt_type in ("forex", "crypto")
                        else sig
                    )

                    ok, order_ref = adapter.place_order(
                        asset,
                        mkt_type,
                        direction,
                        risk_decision.stake_amount,
                        exp_mins,
                    )
                    if not ok:
                        continue

                    trade_id = str(uuid.uuid4())
                    entry_price = float(snapshot.get("close", 0.0))
                    now_utc = datetime.now(timezone.utc)

                    cur.execute(
                        """
                        INSERT INTO trade_log (
                            id, user_id, external_order_id, account_type, market_type,
                            asset, direction, strategy, stake_amount, balance_before,
                            payout_pct, entry_price, expiration_minutes, martingale_step,
                            status, profit, indicators_snapshot, opened_at
                        ) VALUES (
                            %s, %s, %s, %s, %s,
                            %s, %s, %s, %s, %s,
                            %s, %s, %s, %s,
                            'OPEN', 0, %s, %s
                        )
                        """,
                        (
                            trade_id,
                            user_id,
                            order_ref,
                            cfg["account_type"],
                            mkt_type,
                            asset,
                            direction,
                            strategy_name,
                            risk_decision.stake_amount,
                            live_balance,
                            payout_pct,
                            entry_price,
                            exp_mins,
                            risk_decision.martingale_step,
                            json.dumps(snapshot),
                            now_utc,
                        ),
                    )
                    cur.execute(
                        """
                        UPDATE bot_config
                        SET current_balance = %s,
                            worker_status = 'connected',
                            worker_message = %s,
                            last_heartbeat_at = NOW(),
                            updated_at = NOW()
                        WHERE user_id = %s
                        """,
                        (
                            live_balance,
                            f"Orden {direction} enviada en {asset} | Mood {mood_call_pct:.0f}% | {risk_decision.stake_amount:.2f} USD",
                            user_id,
                        ),
                    )
                    conn.commit()
                    opened_any = True

                    if mkt_type in ("binary", "digital"):
                        result_status, profit_val = adapter.wait_result(
                            order_ref, mkt_type, timeout_seconds=exp_mins * 60 + 45
                        )
                        new_balance = adapter.get_balance()
                        end_candles = adapter.get_closed_candles(asset, timeframe, 2)
                        exit_price = (
                            float(end_candles[-1]["close"])
                            if end_candles
                            else entry_price
                        )

                        cons_wins = int(cfg["consecutive_wins"])
                        cons_losses = int(cfg["consecutive_losses"])
                        last_win_p = float(cfg["last_win_profit"])

                        if result_status == "WIN":
                            cons_wins += 1
                            cons_losses = 0
                            last_win_p = profit_val
                        elif result_status == "LOSS":
                            cons_losses += 1
                            cons_wins = 0
                            last_win_p = 0.0

                        cur.execute(
                            """
                            UPDATE trade_log
                            SET status = %s,
                                profit = %s,
                                exit_price = %s,
                                closed_at = NOW()
                            WHERE id = %s
                            """,
                            (result_status, profit_val, exit_price, trade_id),
                        )
                        cur.execute(
                            """
                            UPDATE bot_config
                            SET current_balance = %s,
                                consecutive_wins = %s,
                                consecutive_losses = %s,
                                last_win_profit = %s,
                                worker_message = %s,
                                last_heartbeat_at = NOW(),
                                updated_at = NOW()
                            WHERE user_id = %s
                            """,
                            (
                                new_balance,
                                cons_wins,
                                cons_losses,
                                last_win_p,
                                f"Resultado {asset}: {result_status} ({profit_val:+.2f} USD) | Balance: {new_balance:.2f} USD",
                                user_id,
                            ),
                        )
                        conn.commit()
                    break

                if not opened_any:
                    cur.execute(
                        """
                        UPDATE bot_config
                        SET current_balance = %s,
                            worker_status = 'connected',
                            worker_message = %s,
                            last_heartbeat_at = NOW(),
                            updated_at = NOW()
                        WHERE user_id = %s
                        """,
                        (
                            live_balance,
                            f"Conectado ({cfg['account_type']}) | Streaming velas + Traders Mood en {len(pairs)} pares...",
                            user_id,
                        ),
                    )
                    conn.commit()


def main() -> None:
    logger.info("Motor Python BOT-IQ v2 iniciado (Streaming + Traders Mood + SSID/2FA)...")
    sessions: Dict[str, IQOptionAdapter] = {}

    while not shutdown_event.is_set():
        try:
            process_active_users(sessions)
        except Exception as exc:
            logger.exception("Error en ciclo principal del worker: %s", exc)
        shutdown_event.wait(timeout=2.5)

    logger.info("Motor Python BOT-IQ detenido limpiamente.")
    sys.exit(0)


if __name__ == "__main__":
    main()
