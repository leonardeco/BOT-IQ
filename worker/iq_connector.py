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
        # activo -> (momento de la comprobación, abierto?)
        self._open_cache: Dict[str, Tuple[float, bool]] = {}
        self._mood_subscribed: Set[int] = set()
        self._payout_cache: Dict[str, Tuple[float, float]] = {}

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
        # Nota: NO se llama a update_ACTIVES_OPCODE / get_all_open_time / get_all_profit:
        # esos canales ya no responden y la librería entra en bucles de reconexión.
        ok = _call_with_timeout(lambda: (self.api.change_balance(self.account_type), True)[1], 20, False)
        if not ok:
            return False, "IQ Option no confirmó la selección de cuenta (PRACTICE/REAL)."
        self._open_cache.clear()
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
                self._mood_subscribed.clear()
                return True
        return False

    def close(self) -> None:
        try:
            self.api.api.close()
        except Exception:  # noqa: BLE001
            pass

    # ------------------------------------------------------------------ datos

    def _ws(self):
        """Objeto de bajo nivel de la librería (envía peticiones sin bucles infinitos)."""
        return self.api.api

    @staticmethod
    def _wait_for(getter: Callable[[], Any], timeout: float, step: float = 0.05) -> Any:
        """Espera hasta que `getter()` devuelva algo distinto de None, con límite."""
        deadline = time.time() + timeout
        while time.time() < deadline:
            try:
                value = getter()
            except Exception:  # noqa: BLE001
                value = None
            if value is not None:
                return value
            time.sleep(step)
        return None

    def get_balance(self) -> float:
        self.ensure_connected()
        ws = self._ws()
        ws.balances_raw = None
        ws.get_balances()
        raw = self._wait_for(lambda: ws.balances_raw, 15)
        if not raw:
            raise RuntimeError("IQ Option no devolvió el saldo.")
        for bal in raw.get("msg", []):
            if bal.get("id") == global_value.balance_id:
                return float(bal.get("amount", 0.0))
        raise RuntimeError("No se encontró la cuenta seleccionada en la lista de saldos.")

    def asset_exists(self, asset: str) -> bool:
        return OP_code is not None and asset in OP_code.ACTIVES

    def get_traders_mood_call_pct(self, asset: str) -> float:
        """Porcentaje de traders apostando a CALL (0-100). Nunca bloquea: 50 si aún no hay dato."""
        if not self.asset_exists(asset):
            return 50.0
        active_id = OP_code.ACTIVES[asset]
        ws = self._ws()
        try:
            if active_id not in self._mood_subscribed:
                ws.subscribe_Traders_mood(active_id, "turbo-option")
                self._mood_subscribed.add(active_id)
            value = self._wait_for(lambda: ws.traders_mood.get(active_id), 1.5)
            return round(float(value) * 100.0, 1) if value is not None else 50.0
        except Exception:  # noqa: BLE001
            return 50.0

    def get_candles(
        self,
        asset: str,
        timeframe_seconds: int = 60,
        count: int = 50,
        include_open: bool = False,
        end_time: Optional[float] = None,
    ) -> List[Dict[str, Any]]:
        """
        Velas ordenadas de la más antigua a la más reciente (petición directa, máx. 10 s).
        IQ Option entrega como máximo 1000 velas por petición; usa end_time para paginar.
        """
        self.ensure_connected()
        if not self.asset_exists(asset):
            return []
        ws = self._ws()
        ws.candles.candles_data = None
        try:
            ws.getcandles(
                OP_code.ACTIVES[asset], timeframe_seconds, min(count + 1, 1000), end_time or time.time()
            )
        except Exception as exc:  # noqa: BLE001
            logger.debug("No se pudieron pedir velas de %s: %s", asset, exc)
            return []
        raw = self._wait_for(lambda: ws.candles.candles_data, 10)
        if not raw or len(raw) < 2:
            return []
        if end_time is not None:
            return list(raw)  # página histórica: todas sus velas están cerradas
        return list(raw) if include_open else list(raw)[:-1]

    def is_market_open(self, asset: str) -> bool:
        """
        Un activo está abierto si su última vela de 1 min es reciente. Sustituye a
        get_all_open_time, cuyo canal ya no responde. Se cachea 60 s por activo.
        """
        cached = self._open_cache.get(asset)
        if cached and time.time() - cached[0] < MARKET_INFO_TTL_SECONDS:
            return cached[1]
        bars = self.get_candles(asset, 60, 3, include_open=True)
        is_open = False
        if bars:
            last_from = int(bars[-1].get("from") or 0)
            is_open = time.time() - last_from < 180
        self._open_cache[asset] = (time.time(), is_open)
        return is_open

    def get_digital_payout(self, asset: str) -> float:
        """Payout digital en % (0 si IQ Option no lo informa en 4 s). Cacheado 60 s."""
        if not self.asset_exists(asset):
            return 0.0
        cached = self._payout_cache.get(asset)
        if cached and time.time() - cached[0] < MARKET_INFO_TTL_SECONDS:
            return cached[1]
        payout = self._fetch_digital_payout(asset)
        self._payout_cache[asset] = (time.time(), payout)
        return payout

    def _fetch_digital_payout(self, asset: str) -> float:
        ws = self._ws()
        active_id = OP_code.ACTIVES[asset]
        ws.digital_payout = None
        value = None
        try:
            ws.subscribe_digital_price_splitter(active_id)
            value = self._wait_for(lambda: ws.digital_payout, 4)
        except Exception:  # noqa: BLE001
            value = None
        finally:
            try:
                ws.unsubscribe_digital_price_splitter(active_id)
            except Exception:  # noqa: BLE001
                pass
        return float(value or 0)

    def resolve_open_asset_and_market(
        self,
        base_pair: str,
        allowed_markets: List[str],
        prefer_otc: bool,
        min_payout: int,
    ) -> Optional[Tuple[str, str, float]]:
        """
        Devuelve (activo, mercado, payout%) del primer activo abierto. El payout digital
        se consulta en vivo; si IQ Option no lo informa vale 0 (desconocido) y no se filtra.
        """
        self.ensure_connected()
        base = base_pair.replace("-OTC", "")
        candidates = [f"{base}-OTC", base] if prefer_otc else [base, f"{base}-OTC"]
        candidates = [c for c in candidates if self.asset_exists(c)]

        for pair in candidates:
            if not self.is_market_open(pair):
                continue
            if "digital" in allowed_markets:
                payout = self.get_digital_payout(pair)
                if payout == 0 or payout >= min_payout:
                    return pair, "digital", round(payout, 1)
                logger.info("%s: payout digital %.0f%% < mínimo %d%%", pair, payout, min_payout)
                continue
            if "binary" in allowed_markets:
                return pair, "binary", 0.0
            for mkt in ("crypto", "forex"):
                if mkt in allowed_markets and not pair.endswith("-OTC"):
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
            return self._buy_digital(asset, stake, action, expiration_minutes)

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

    def _buy_digital(self, asset: str, stake: float, action: str, duration: int) -> Tuple[bool, str]:
        """Igual que buy_digital_spot_v2 de la librería, pero esperando la respuesta máx. 15 s."""
        if not self.asset_exists(asset):
            return False, f"Activo desconocido: {asset}"
        from datetime import datetime, timedelta

        from iqoptionapi.expiration import get_expiration_time  # type: ignore

        ws = self._ws()
        side = "C" if action == "call" else "P"
        timestamp = int(ws.timesync.server_timestamp)
        if duration == 1:
            exp, _ = get_expiration_time(timestamp, duration)
        else:
            now_date = datetime.fromtimestamp(timestamp) + timedelta(minutes=1, seconds=30)
            while not (now_date.minute % duration == 0 and time.mktime(now_date.timetuple()) - timestamp > 30):
                now_date += timedelta(minutes=1)
            exp = time.mktime(now_date.timetuple())
        stamp = datetime.utcfromtimestamp(exp).strftime("%Y%m%d%H%M")
        active_id = str(OP_code.ACTIVES[asset])
        instrument_id = f"do{active_id}A{stamp[:8]}D{stamp[8:]}00T{duration}M{side}SPT"

        request_id = ws.place_digital_option_v2(instrument_id, active_id, stake)
        order_id = self._wait_for(lambda: ws.digital_option_placed_id.get(request_id), 15)
        if isinstance(order_id, int):
            return True, str(order_id)
        return False, str(order_id or "IQ Option no confirmó la orden")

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
