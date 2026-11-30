import logging
import time
from typing import Any, Dict, List, Optional, Tuple

logger = logging.getLogger("iq_connector")

try:
    from iqoptionapi.stable_api import IQ_Option  # type: ignore
except ImportError:
    IQ_Option = None  # type: ignore


class IQOptionAdapter:
    def __init__(self, email: str, password: str, account_type: str = "PRACTICE"):
        if IQ_Option is None:
            raise RuntimeError(
                "La librería iqoptionapi no está instalada. Ejecuta: pip install -r worker/requirements.txt"
            )
        self.email = email
        self.password = password
        self.account_type = account_type.upper()
        self.api = IQ_Option(self.email, self.password)

    def connect(self) -> Tuple[bool, str]:
        check, reason = self.api.connect()
        if not check:
            return False, str(reason)
        mode = "PRACTICE" if self.account_type != "REAL" else "REAL"
        self.api.change_balance(mode)
        return True, "Conectado a IQ Option"

    def ensure_connected(self) -> bool:
        if not self.api.check_connect():
            ok, _ = self.connect()
            return ok
        return True

    def get_balance(self) -> float:
        self.ensure_connected()
        return float(self.api.get_balance())

    def get_closed_candles(
        self, asset: str, timeframe_seconds: int = 60, count: int = 50
    ) -> List[Dict[str, float]]:
        self.ensure_connected()
        raw = self.api.get_candles(asset, timeframe_seconds, count + 1, time.time())
        if not raw or len(raw) < 2:
            return []
        # Exclude the currently forming candle (last item) so signals evaluate on closed candles
        return raw[:-1]

    def resolve_open_asset_and_market(
        self,
        base_pair: str,
        allowed_markets: List[str],
        prefer_otc: bool,
        min_payout: int,
    ) -> Optional[Tuple[str, str, float]]:
        """
        Returns (resolved_asset, market_type, payout_pct) if open and >= min_payout.
        """
        self.ensure_connected()
        open_map = self.api.get_all_open_time()
        profits = self.api.get_all_profit()

        candidates = [base_pair]
        if prefer_otc and not base_pair.endswith("-OTC"):
            candidates.append(f"{base_pair}-OTC")

        # 1. Digital Options
        if "digital" in allowed_markets:
            for pair in candidates:
                is_open = (
                    open_map.get("digital", {}).get(pair, {}).get("open", False)
                )
                if is_open:
                    try:
                        payout = float(self.api.get_digital_payout(pair))
                    except Exception:
                        payout = 85.0
                    if payout >= min_payout:
                        return pair, "digital", round(payout, 1)

        # 2. Binary / Turbo Options
        if "binary" in allowed_markets:
            for pair in candidates:
                turbo_open = (
                    open_map.get("turbo", {}).get(pair, {}).get("open", False)
                )
                bin_open = (
                    open_map.get("binary", {}).get(pair, {}).get("open", False)
                )
                if turbo_open or bin_open:
                    p_dict = profits.get(pair, {})
                    raw_p = p_dict.get("turbo") or p_dict.get("binary") or 0.82
                    payout = float(raw_p) * 100.0
                    if payout >= min_payout:
                        return pair, "binary", round(payout, 1)

        # 3. Crypto / Forex Marginal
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
        """
        Places CALL/PUT for binary/digital, or BUY/SELL marginal order for forex/crypto.
        Returns (success, order_id_or_error).
        """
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

        # Forex / Crypto CFD marginal order with automatic TP/SL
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
        """
        Waits for Binary/Digital result. Returns (status: WIN|LOSS|EQUAL, profit_usd).
        """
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

        # For Forex/Crypto marginal orders, TP/SL manages closure on broker side
        return "OPEN", 0.0
