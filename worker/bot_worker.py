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

# Load .env.local (from Vercel pull) or .env
root_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
load_dotenv(os.path.join(root_dir, ".env.local"))
load_dotenv(os.path.join(root_dir, ".env"))

shutdown_event = Event()


def _handle_sigterm(signum, frame):
    logger.info("Señal de apagado recibida (SIGTERM/SIGINT). Cerrando ciclo de forma segura...")
    shutdown_event.set()


signal.signal(signal.SIGTERM, _handle_sigterm)
signal.signal(signal.SIGINT, _handle_sigterm)


def process_active_users(sessions: Dict[str, IQOptionAdapter]) -> None:
    db_url = os.getenv("DATABASE_URL")
    if not db_url:
        logger.error("DATABASE_URL no encontrada. Ejecuta 'vercel env pull' o revisa .env.local")
        time.sleep(5)
        return

    with psycopg.connect(db_url, row_factory=dict_row) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT bc.* FROM bot_config bc
                JOIN "user" u ON u.id = bc.user_id
                WHERE bc.is_running = true
                  AND bc.execution_mode = 'IQ_WORKER'
                  AND COALESCE(u.is_suspended, false) = false
                """
            )
            configs = cur.fetchall()

            for cfg in configs:
                if shutdown_event.is_set():
                    break

                user_id = cfg["user_id"]
                iq_email = cfg.get("iq_email")
                iq_enc_pw = cfg.get("iq_password_encrypted")

                if not iq_email or not iq_enc_pw:
                    cur.execute(
                        """
                        UPDATE bot_config
                        SET is_running = false,
                            worker_status = 'error',
                            worker_message = 'Faltan credenciales de IQ Option.',
                            updated_at = NOW()
                        WHERE user_id = %s
                        """,
                        (user_id,),
                    )
                    conn.commit()
                    continue

                try:
                    iq_password = decrypt_secret(iq_enc_pw)
                except Exception as exc:
                    logger.error("Error descifrando clave de usuario %s: %s", user_id, exc)
                    cur.execute(
                        """
                        UPDATE bot_config
                        SET is_running = false,
                            worker_status = 'error',
                            worker_message = 'Error al descifrar credenciales. Vuelve a guardar tu clave.',
                            updated_at = NOW()
                        WHERE user_id = %s
                        """,
                        (user_id,),
                    )
                    conn.commit()
                    continue

                session_key = f"{user_id}:{iq_email}:{cfg['account_type']}"
                adapter = sessions.get(session_key)

                if adapter is None:
                    logger.info("Conectando cuenta IQ Option (%s) para %s...", cfg["account_type"], iq_email)
                    adapter = IQOptionAdapter(iq_email, iq_password, cfg["account_type"])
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
                            (f"Fallo login IQ Option: {msg}", user_id),
                        )
                        conn.commit()
                        continue
                    sessions[session_key] = adapter

                live_balance = adapter.get_balance()

                # Evaluate dynamic risk management ("acorde al monto")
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

                pairs = cfg.get("active_pairs") or ["EURUSD"]
                markets = cfg.get("market_types") or ["binary", "digital"]
                timeframe = int(cfg.get("timeframe_seconds") or 60)
                exp_mins = int(cfg.get("expiration_minutes") or 1)
                min_payout = int(cfg.get("min_payout") or 80)
                prefer_otc = bool(cfg.get("prefer_otc"))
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
                        logger.warning("No se pudo abrir orden en %s: %s", asset, order_ref)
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
                            f"Orden {direction} enviada en {asset} ({mkt_type.upper()}) por {risk_decision.stake_amount:.2f} USD",
                            user_id,
                        ),
                    )
                    conn.commit()
                    opened_any = True

                    # Wait for Binary/Digital result before next trade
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
                            f"Conectado a IQ Option ({cfg['account_type']}) | Balance: {live_balance:.2f} USD | Escaneando pares...",
                            user_id,
                        ),
                    )
                    conn.commit()


def main() -> None:
    logger.info("Motor Python BOT-IQ iniciado. Sincronizando con Neon Postgres y panel Vercel...")
    sessions: Dict[str, IQOptionAdapter] = {}

    while not shutdown_event.is_set():
        try:
            process_active_users(sessions)
        except Exception as exc:
            logger.exception("Error en ciclo principal del worker: %s", exc)
        shutdown_event.wait(timeout=5.0)

    logger.info("Motor Python BOT-IQ detenido limpiamente.")
    sys.exit(0)


if __name__ == "__main__":
    main()
