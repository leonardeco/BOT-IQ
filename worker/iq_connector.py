"""
Adaptador de IQ Option sobre la librería no oficial `iqoptionapi`.

Notas importantes sobre la librería (versión 7.1.1):
- Guarda el estado de la sesión en variables globales del módulo `global_value`
  (SSID, balance_id, estado del WebSocket). Por eso un proceso solo puede
  mantener UNA cuenta de IQ Option conectada a la vez.
- Varios métodos esperan respuestas con bucles `while` sin límite de tiempo.
  Aquí se envuelven con tiempos máximos para que el worker nunca se quede colgado.
"""

import json
import logging
import re
import threading
import time
from typing import Any, Callable, Dict, List, Optional, Set, Tuple

logger = logging.getLogger("iq_connector")

try:
    import iqoptionapi.constants as OP_code  # type: ignore
    import iqoptionapi.global_value as global_value  # type: ignore
    from iqoptionapi.stable_api import IQ_Option  # type: ignore
except ImportError:  # pragma: no cover - se informa en tiempo de ejecución
    IQ_Option = None  # type: ignore
    OP_code = None  # type: ignore
    global_value = None  # type: ignore


MARKET_INFO_TTL_SECONDS = 60
CONNECT_TIMEOUT_SECONDS = 45


def sanitize_ssid(raw_ssid: str) -> str:
    """
    Limpia un SSID copiado del navegador. Acepta el valor de la cookie `ssid`
    o un frame de Socket.IO como: 42["ssid","<token>"]
    """
    cleaned = raw_ssid.strip()
    match = re.search(r'\["ssid"\s*,\s*"([^"]+)"\]', cleaned)
    if match:
        return match.group(1).strip()
    return cleaned.strip('"').strip("'")


def _call_with_timeout(fn: Callable[[], Any], timeout: float, default: Any) -> Any:
    """Ejecuta `fn` en un hilo daemon y devuelve `default` si tarda demasiado."""
    result: Dict[str, Any] = {}

    def runner() -> None:
        try:
            result["value"] = fn()
        except Exception as exc:  # noqa: BLE001 - se registra y se devuelve default
            result["error"] = exc

    thread = threading.Thread(target=runner, daemon=True)
    thread.start()
    thread.join(timeout)
    if thread.is_alive():
        logger.warning("Operación de IQ Option superó %.0fs; se descarta.", timeout)
        return default
    if "error" in result:
        logger.debug("Operación de IQ Option falló: %s", result["error"])
        return default
    return result.get("value", default)


def _parse_reason(reason: Any) -> str:
    """Convierte la respuesta de error de IQ Option en un texto legible."""
    if reason is None:
        return "sin detalle"
    text = str(reason)
    try:
        obj = json.loads(text)
        if isinstance(obj, dict):
            return str(obj.get("message") or obj.get("code") or text)
    except (ValueError, TypeError):
        pass
    if "<html" in text.lower():
        return "IQ Option rechazó la conexión (respuesta HTML, posible bloqueo de IP)."
    return text[:240]


def normalize_candle(raw: Dict[str, Any]) -> Dict[str, float]:
    """Convierte una vela de IQ Option (from/min/max) al formato del panel web."""
    close = float(raw.get("close", 0.0))
    return {
        # IQ Option entrega `from` en segundos Unix, igual que el panel web.
        "timestamp": int(raw.get("from") or 0),
        "open": float(raw.get("open", close)),
        "high": float(raw.get("max", raw.get("high", close))),
        "low": float(raw.get("min", raw.get("low", close))),
        "close": close,
        "volume": float(raw.get("volume", 0.0) or 0.0),
    }


class IQOptionAdapter:
    def __init__(
        self,
        email: Optional[str] = None,
        password: Optional[str] = None,
        account_type: str = "PRACTICE",
        auth_method: str = "PASSWORD",
        ssid: Optional[str] = None,
    ):
        if IQ_Option is None:
            raise RuntimeError(
                "La librería iqoptionapi no está instalada. Ejecuta: pip install -r worker/requirements.txt"
            )
        self.email = email or ""
        self.password = password or ""
        self.account_type = "REAL" if account_type.upper() == "REAL" else "PRACTICE"
        self.auth_method = auth_method.upper()
        self.ssid = sanitize_ssid(ssid) if ssid else None
        self.api = IQ_Option(self.email, self.password)
        self.awaiting_2fa = False
        self._active_candle_streams: Set[Tuple[str, int]] = set()
        self._active_mood_streams: Set[str] = set()
        self._market_cache_at = 0.0
        self._open_map: Dict[str, Any] = {}
        self._profits: Dict[str, Any] = {}

    # ------------------------------------------------------------------ conexión

    def connect(self) -> Tuple[bool, str]:
        """
        Inicia sesión. Devuelve (ok, mensaje). Si IQ Option pide verificación en
        dos pasos, devuelve (False, "2FA") y deja `awaiting_2fa = True`: IQ Option
        envía el código por SMS/app y hay que llamar a `submit_2fa(codigo)` sobre
        ESTA misma instancia (un adaptador nuevo pediría otro código).
        """
        if global_value is not None:
            # La librería reutiliza global_value.SSID si existe; con SSID evita el login por clave.
            global_value.SSID = self.ssid if self.auth_method == "SSID" and self.ssid else None

        outcome = _call_with_timeout(
            self.api.connect, CONNECT_TIMEOUT_SECONDS, (False, "Tiempo de espera agotado al conectar con IQ Option.")
        )
        check, reason = outcome if isinstance(outcome, tuple) else (False, outcome)
        return self._finish_connect(bool(check), reason)

    def submit_2fa(self, code: str) -> Tuple[bool, str]:
        if not self.awaiting_2fa:
            return False, "No hay una verificación 2FA pendiente."
        outcome = _call_with_timeout(
            lambda: self.api.connect_2fa(code.strip()),
            CONNECT_TIMEOUT_SECONDS,
            (False, "Tiempo de espera agotado al validar el código 2FA."),
        )
        check, reason = outcome if isinstance(outcome, tuple) else (False, outcome)
        return self._finish_connect(bool(check), reason)

    def _finish_connect(self, check: bool, reason: Any) -> Tuple[bool, str]:
        if not check:
            if reason == "2FA":
                self.awaiting_2fa = True
                return False, "2FA"
            return False, _parse_reason(reason)

        self.awaiting_2fa = False
        self.api.change_balance(self.account_type)
        # Carga los códigos de activos actuales (incluye pares OTC nuevos).
        _call_with_timeout(self.api.update_ACTIVES_OPCODE, 30, None)
        self._market_cache_at = 0.0
        return True, f"Conectado a IQ Option ({self.account_type})"

    def is_connected(self) -> bool:
        try:
            return bool(self.api.check_connect())
        except Exception:  # noqa: BLE001
            return False

    def ensure_connected(self) -> bool:
        if self.is_connected():
            return True
        for attempt in range(1, 4):
            wait_sec = 2 ** attempt
            logger.warning("WebSocket desconectado. Reconectando (intento %d/3 en %ds)...", attempt, wait_sec)
            time.sleep(wait_sec)
            ok, _ = self.connect()
            if ok:
                self._active_candle_streams.clear()
                self._active_mood_streams.clear()
                return True
        return False

    def close(self) -> None:
        try:
            self.api.api.close()
        except Exception:  # noqa: BLE001
            pass

    # ------------------------------------------------------------------ datos

    def get_balance(self) -> float:
        self.ensure_connected()
        value = _call_with_timeout(self.api.get_balance, 15, None)
        if value is None:
            raise RuntimeError("IQ Option no devolvió el saldo.")
        return float(value)

    def asset_exists(self, asset: str) -> bool:
        return OP_code is not None and asset in OP_code.ACTIVES

    def get_traders_mood_call_pct(self, asset: str) -> float:
        """Porcentaje de traders apostando a CALL (0-100)."""
        self.ensure_connected()
        if not self.asset_exists(asset):
            return 50.0
        try:
            if asset not in self._active_mood_streams:
                self.api.start_mood_stream(asset)
                self._active_mood_streams.add(asset)
                time.sleep(0.4)
            mood = float(self.api.get_traders_mood(asset))
            return round(mood * 100.0, 1)
        except Exception:  # noqa: BLE001
            return 50.0

    def get_candles(
        self, asset: str, timeframe_seconds: int = 60, count: int = 50, include_open: bool = False
    ) -> List[Dict[str, Any]]:
        """Velas ordenadas de la más antigua a la más reciente."""
        self.ensure_connected()
        if not self.asset_exists(asset):
            return []
        raw = _call_with_timeout(
            lambda: self.api.get_candles(asset, timeframe_seconds, count + 1, time.time()),
            15,
            [],
        )
        if not raw or len(raw) < 2:
            return []
        return list(raw) if include_open else list(raw)[:-1]

    def _refresh_market_info(self) -> None:
        if time.time() - self._market_cache_at < MARKET_INFO_TTL_SECONDS and self._open_map:
            return
        open_map = _call_with_timeout(self.api.get_all_open_time, 30, None)
        profits = _call_with_timeout(self.api.get_all_profit, 20, None)
        if open_map is not None:
            self._open_map = open_map
        if profits is not None:
            self._profits = profits
        self._market_cache_at = time.time()

    def _is_open(self, market: str, pair: str) -> bool:
        try:
            return bool(self._open_map.get(market, {}).get(pair, {}).get("open", False))
        except AttributeError:
            return False

    def resolve_open_asset_and_market(
        self,
        base_pair: str,
        allowed_markets: List[str],
        prefer_otc: bool,
        min_payout: int,
    ) -> Optional[Tuple[str, str, float]]:
        """Devuelve (activo, mercado, payout%) del primer mercado abierto con payout suficiente."""
        self.ensure_connected()
        self._refresh_market_info()

        base = base_pair.replace("-OTC", "")
        candidates = [f"{base}-OTC", base] if prefer_otc else [base, f"{base}-OTC"]
        candidates = [c for c in candidates if self.asset_exists(c)]

        if "digital" in allowed_markets:
            for pair in candidates:
                if self._is_open("digital", pair):
                    payout = _call_with_timeout(lambda p=pair: self.api.get_digital_payout(p, 5), 8, 0)
                    payout = float(payout or 0)
                    if payout >= min_payout:
                        return pair, "digital", round(payout, 1)

        if "binary" in allowed_markets:
            for pair in candidates:
                if self._is_open("turbo", pair) or self._is_open("binary", pair):
                    p_dict = self._profits.get(pair, {}) if hasattr(self._profits, "get") else {}
                    raw_p = p_dict.get("turbo") or p_dict.get("binary") or 0
                    payout = float(raw_p) * 100.0
                    if payout >= min_payout:
                        return pair, "binary", round(payout, 1)

        for mkt in ("crypto", "forex"):
            if mkt in allowed_markets:
                for pair in [base]:
                    if self._is_open(mkt, pair):
                        return pair, mkt, 0.0

        return None

    # ------------------------------------------------------------------ órdenes

    def place_order(
        self,
        asset: str,
        market_type: str,
        direction: str,
        stake: float,
        expiration_minutes: int,
    ) -> Tuple[bool, str]:
        self.ensure_connected()
        action = "call" if direction.upper() in ("CALL", "BUY") else "put"
        stake = round(float(stake), 2)

        if market_type == "digital":
            outcome = _call_with_timeout(
                lambda: self.api.buy_digital_spot_v2(asset, stake, action, expiration_minutes),
                15,
                (False, "sin respuesta"),
            )
            status, order_id = outcome
            return bool(status) and order_id is not None, str(order_id)

        if market_type == "binary":
            outcome = _call_with_timeout(
                lambda: self.api.buy(stake, asset, action, expiration_minutes),
                15,
                (False, "sin respuesta"),
            )
            status, order_id = outcome
            return bool(status) and order_id is not None, str(order_id)

        side = "buy" if action == "call" else "sell"
        candles = self.get_candles(asset, 60, 2, include_open=True)
        last_price = float(candles[-1]["close"]) if candles else 0.0
        if last_price <= 0:
            return False, "Sin precio para calcular TP/SL"
        tp_pct, sl_pct = 0.004, 0.0025
        tp_price = last_price * (1 + tp_pct) if side == "buy" else last_price * (1 - tp_pct)
        sl_price = last_price * (1 - sl_pct) if side == "buy" else last_price * (1 + sl_pct)

        outcome = _call_with_timeout(
            lambda: self.api.buy_order(
                instrument_type=market_type,
                instrument_id=asset,
                side=side,
                amount=stake,
                leverage=10,
                type="market",
                limit_price=None,
                stop_price=None,
                stop_lose_kind="price",
                stop_lose_value=round(sl_price, 5),
                take_profit_kind="price",
                take_profit_value=round(tp_price, 5),
                use_trail_stop=True,
                auto_margin_call=False,
                use_token_for_commission=False,
            ),
            20,
            (False, "sin respuesta"),
        )
        status, order_id = outcome
        return bool(status), str(order_id)

    def wait_result(
        self, order_id: str, market_type: str, timeout_seconds: int = 960
    ) -> Tuple[str, float]:
        """Espera el cierre de una opción binaria/digital sin bloquear para siempre."""
        deadline = time.time() + timeout_seconds
        try:
            oid = int(order_id)
        except (TypeError, ValueError):
            return "OPEN", 0.0

        while time.time() < deadline:
            if market_type == "binary":
                closed = getattr(self.api.api, "socket_option_closed", {}) or {}
                msg = (closed.get(oid) or {}).get("msg") if isinstance(closed, dict) else None
                if msg:
                    win = msg.get("win")
                    if win == "equal":
                        return "EQUAL", 0.0
                    if win == "loose":
                        return "LOSS", -round(float(msg.get("sum", 0)), 2)
                    profit = float(msg.get("win_amount", 0)) - float(msg.get("sum", 0))
                    return "WIN", round(profit, 2)
            elif market_type == "digital":
                try:
                    data = self.api.get_async_order(oid).get("position-changed") or {}
                except Exception:  # noqa: BLE001
                    data = {}
                msg = data.get("msg") if isinstance(data, dict) else None
                if msg and msg.get("status") == "closed":
                    if msg.get("close_reason") == "expired":
                        profit = float(msg.get("close_profit", 0)) - float(msg.get("invest", 0))
                    else:
                        profit = float(msg.get("pnl_realized", 0))
                    profit = round(profit, 2)
                    status = "WIN" if profit > 0 else ("LOSS" if profit < 0 else "EQUAL")
                    return status, profit
            else:
                return "OPEN", 0.0
            time.sleep(1.0)

        return "OPEN", 0.0
