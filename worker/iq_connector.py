import json
import logging
import re
import time
from typing import Any, Dict, List, Optional, Set, Tuple

logger = logging.getLogger("iq_connector")

try:
    from iqoptionapi.stable_api import IQ_Option  # type: ignore
except ImportError:
    IQ_Option = None  # type: ignore


def sanitize_ssid(raw_ssid: str) -> str:
    """
    Sanitizes raw browser SSID tokens or WebSocket frames (inspired by BinaryOptionsTools-v2).
    Handles both plain cookie values and Socket.IO frames like: 42["ssid","<token>"]
    """
    cleaned = raw_ssid.strip()
    match = re.search(r'\["ssid"\s*,\s*"([^"]+)"\]', cleaned)
    if match:
        return match.group(1).strip()
    return cleaned.strip('"').strip("'")


class IQOptionAdapter:
    """
    Enhanced IQ Option WebSocket Engine combining best practices from:
    - Lu-Yi-Hsun/iqoptionapi (start_candles_stream, start_mood_stream, get_traders_mood, connect_2fa)
    - cbtradersbd/IQ-Option-API (non-repainting closed candle sync, self-healing reconnects, 2FA/SSID)
    - ChipaDevTeam/BinaryOptionsTools-v2 (SSID sanitization, stream subscriptions, payout validation)
    """

    def __init__(
        self,
        email: Optional[str] = None,
        password: Optional[str] = None,
        account_type: str = "PRACTICE",
        auth_method: str = "PASSWORD",
        ssid: Optional[str] = None,
        two_factor_code: Optional[str] = None,
    ):
        if IQ_Option is None:
            raise RuntimeError(
                "La librería iqoptionapi no está instalada. Ejecuta: pip install -r worker/requirements.txt"
            )
        self.email = email or ""
        self.password = password or ""
        self.account_type = account_type.upper()
        self.auth_method = auth_method.upper()
        self.ssid = sanitize_ssid(ssid) if ssid else None
        self.two_factor_code = (two_factor_code or "").strip() or None
        self.api = IQ_Option(self.email, self.password)
        self._active_candle_streams: Set[Tuple[str, int]] = set()
        self._active_mood_streams: Set[str] = set()

    def connect(self) -> Tuple[bool, str]:
        # Support SSID token injection if auth_method == SSID
        if self.auth_method == "SSID" and self.ssid:
            try:
                self.api.ssid = self.ssid
            except Exception:
                pass

        check, reason = self.api.connect()

        # Handle 2FA challenge if account requires SMS/App verification code
        if not check and reason == "2FA":
            if not self.two_factor_code:
                return (
                    False,
                    "2FA requerido en IQ Option: ingresa el código 2FA o usa autenticación por SSID.",
                )
            check_2fa, reason_2fa = self.api.connect_2fa(self.two_factor_code)
            if not check_2fa:
                return False, f"Código 2FA rechazado: {reason_2fa}"
            check = True

        if not check:
            try:
                err_obj = json.loads(str(reason))
                return False, err_obj.get("message", str(reason))
            except Exception:
                return False, str(reason)

        mode = "PRACTICE" if self.account_type != "REAL" else "REAL"
        self.api.change_balance(mode)
        return True, f"Conectado a IQ Option ({mode})"

    def ensure_connected(self) -> bool:
        if self.api.check_connect():
            return True
        # Self-healing reconnection with exponential backoff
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

    def get_balance(self) -> float:
        self.ensure_connected()
        return float(self.api.get_balance())

    def get_traders_mood_call_pct(self, asset: str) -> float:
        """
        Streams real-time Traders Mood (% of buyers favoring CALL) from IQ Option.
        """
        self.ensure_connected()
        clean_asset = asset.replace("-OTC", "")
        try:
            if clean_asset not in self._active_mood_streams:
                self.api.start_mood_stream(clean_asset)
                self._active_mood_streams.add(clean_asset)
                time.sleep(0.25)
            mood = float(self.api.get_traders_mood(clean_asset))
            return round(mood * 100.0, 1)
        except Exception:
            return 50.0

    def get_closed_candles(
        self, asset: str, timeframe_seconds: int = 60, count: int = 50
    ) -> List[Dict[str, float]]:
        """
        Uses start_candles_stream + get_realtime_candles for low-latency non-repainting closed bars,
        falling back cleanly to get_candles when initializing the buffer.
        """
        self.ensure_connected()
        stream_key = (asset, timeframe_seconds)
        try:
            if stream_key not in self._active_candle_streams:
                self.api.start_candles_stream(asset, timeframe_seconds, count + 2)
                self._active_candle_streams.add(stream_key)
                time.sleep(0.3)

            rt = self.api.get_realtime_candles(asset, timeframe_seconds)
            if isinstance(rt, dict) and len(rt) >= 28:
                ordered = [rt[k] for k in sorted(rt.keys())]
                return ordered[:-1]
        except Exception as exc:
            logger.debug("Fallback a get_candles para %s: %s", asset, exc)

        raw = self.api.get_candles(asset, timeframe_seconds, count + 1, time.time())
        if not raw or len(raw) < 2:
            return []
        return raw[:-1]

    def resolve_open_asset_and_market(
        self,
        base_pair: str,
        allowed_markets: List[str],
        prefer_otc: bool,
        min_payout: int,
    ) -> Optional[Tuple[str, str, float]]:
        self.ensure_connected()
        open_map = self.api.get_all_open_time()
        profits = self.api.get_all_profit()

        candidates = [base_pair]
        if prefer_otc and not base_pair.endswith("-OTC"):
            candidates.append(f"{base_pair}-OTC")

        if "digital" in allowed_markets:
            for pair in candidates:
                if open_map.get("digital", {}).get(pair, {}).get("open", False):
                    try:
                        payout = float(self.api.get_digital_payout(pair))
                    except Exception:
                        payout = 85.0
                    if payout >= min_payout:
                        return pair, "digital", round(payout, 1)

        if "binary" in allowed_markets:
            for pair in candidates:
                turbo_open = open_map.get("turbo", {}).get(pair, {}).get("open", False)
                bin_open = open_map.get("binary", {}).get(pair, {}).get("open", False)
                if turbo_open or bin_open:
                    p_dict = profits.get(pair, {})
                    raw_p = p_dict.get("turbo") or p_dict.get("binary") or 0.82
                    payout = float(raw_p) * 100.0
                    if payout >= min_payout:
                        return pair, "binary", round(payout, 1)

        for mkt in ("crypto", "forex"):
            if mkt in allowed_markets:
                for pair in candidates:
                    if open_map.get(mkt, {}).get(pair, {}).get("open", False):
                        return pair, mkt, 85.0

        return None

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

        if market_type == "digital":
            status, order_id = self.api.buy_digital_spot_v2(
                asset, stake, action, expiration_minutes
            )
            return bool(status), str(order_id)

        if market_type == "binary":
            status, order_id = self.api.buy(
                stake, asset, action, expiration_minutes
            )
            return bool(status), str(order_id)

        side = "buy" if action == "call" else "sell"
        candles = self.api.get_candles(asset, 60, 2, time.time())
        last_price = float(candles[-1]["close"]) if candles else 1.0
        tp_pct = 0.004
        sl_pct = 0.0025
        tp_price = (
            last_price * (1 + tp_pct) if side == "buy" else last_price * (1 - tp_pct)
        )
        sl_price = (
            last_price * (1 - sl_pct) if side == "buy" else last_price * (1 + sl_pct)
        )

        status, order_id = self.api.buy_order(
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
        )
        return bool(status), str(order_id)

    def wait_result(
        self, order_id: str, market_type: str, timeout_seconds: int = 960
    ) -> Tuple[str, float]:
        start = time.time()
        if market_type == "digital":
            while time.time() - start < timeout_seconds:
                closed, profit = self.api.check_win_digital_v2(int(order_id))
                if closed:
                    val = round(float(profit), 2)
                    status = "WIN" if val > 0 else ("LOSS" if val < 0 else "EQUAL")
                    return status, val
                time.sleep(2)
            return "EQUAL", 0.0

        if market_type == "binary":
            result, profit = self.api.check_win_v4(int(order_id))
            val = round(float(profit), 2)
            status = "WIN" if val > 0 else ("LOSS" if val < 0 else "EQUAL")
            return status, val

        return "OPEN", 0.0
