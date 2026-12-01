from dataclasses import dataclass
from typing import Optional

MIN_IQ_STAKE = 1.0


@dataclass
class RiskInput:
    current_balance: float
    starting_day_balance: float
    sizing_mode: str
    risk_percent: float
    fixed_amount: float
    max_martingale_steps: int
    martingale_multiplier: float
    soros_levels: int
    daily_stop_win_pct: float
    daily_stop_loss_pct: float
    consecutive_losses: int
    consecutive_wins: int
    last_win_profit: float


@dataclass
class RiskDecision:
    allowed: bool
    stake_amount: float
    martingale_step: int
    daily_pnl_pct: float
    remaining_loss_budget: float
    reason: Optional[str] = None


def evaluate_risk(inp: RiskInput) -> RiskDecision:
    base_start = max(inp.starting_day_balance, 1.0)
    daily_pnl = inp.current_balance - base_start
    daily_pnl_pct = (daily_pnl / base_start) * 100.0

    if inp.current_balance < MIN_IQ_STAKE:
        return RiskDecision(
            allowed=False,
            stake_amount=0.0,
            martingale_step=0,
            daily_pnl_pct=daily_pnl_pct,
            remaining_loss_budget=0.0,
            reason="Saldo insuficiente (< 1.00 USD) en la cuenta.",
        )

    if inp.daily_stop_win_pct > 0 and daily_pnl_pct >= inp.daily_stop_win_pct:
        return RiskDecision(
            allowed=False,
            stake_amount=0.0,
            martingale_step=0,
            daily_pnl_pct=daily_pnl_pct,
            remaining_loss_budget=0.0,
            reason=f"Stop Win diario alcanzado (+{daily_pnl_pct:.2f}% >= +{inp.daily_stop_win_pct:.1f}%).",
        )

    max_loss_amount = base_start * (max(inp.daily_stop_loss_pct, 0.5) / 100.0)
    floor_balance = base_start - max_loss_amount
    remaining_loss_budget = max(0.0, inp.current_balance - floor_balance)

    if inp.daily_stop_loss_pct > 0 and remaining_loss_budget < MIN_IQ_STAKE:
        return RiskDecision(
            allowed=False,
            stake_amount=0.0,
            martingale_step=0,
            daily_pnl_pct=daily_pnl_pct,
            remaining_loss_budget=remaining_loss_budget,
            reason=f"Stop Loss diario activado ({daily_pnl_pct:.2f}% <= -{inp.daily_stop_loss_pct:.1f}%).",
        )

    pct_base = inp.current_balance * (max(0.1, inp.risk_percent) / 100.0)
    base_stake = (
        max(MIN_IQ_STAKE, inp.fixed_amount)
        if inp.sizing_mode == "fixed"
        else max(MIN_IQ_STAKE, pct_base)
    )

    raw_stake = base_stake
    martingale_step = 0

    if inp.sizing_mode == "martingale" and inp.consecutive_losses > 0:
        if inp.consecutive_losses <= inp.max_martingale_steps:
            martingale_step = inp.consecutive_losses
            raw_stake = base_stake * (max(1.5, inp.martingale_multiplier) ** martingale_step)
    elif (
        inp.sizing_mode == "soros"
        and inp.consecutive_wins > 0
        and inp.consecutive_wins < inp.soros_levels
        and inp.last_win_profit > 0
    ):
        raw_stake = base_stake + inp.last_win_profit

    hard_cap = min(remaining_loss_budget, inp.current_balance * 0.25)
    final_stake = round(max(MIN_IQ_STAKE, min(raw_stake, max(MIN_IQ_STAKE, hard_cap))), 2)

    if final_stake > inp.current_balance:
        return RiskDecision(
            allowed=False,
            stake_amount=0.0,
            martingale_step=0,
            daily_pnl_pct=daily_pnl_pct,
            remaining_loss_budget=remaining_loss_budget,
            reason="El monto calculado supera el balance disponible.",
        )

    return RiskDecision(
        allowed=True,
        stake_amount=final_stake,
        martingale_step=martingale_step,
        daily_pnl_pct=daily_pnl_pct,
        remaining_loss_budget=round(remaining_loss_budget, 2),
    )


# ============================================================================
# Controles de riesgo adicionales (deben coincidir con src/lib/risk.ts)
# ============================================================================


@dataclass
class GuardConfig:
    max_trades_per_day: int  # 0 = sin límite
    trading_hours_start: int  # 0-23 hora local
    trading_hours_end: int  # si inicio == fin, todo el día
    tz_offset_minutes: int  # como Date.getTimezoneOffset() del navegador
    max_drawdown_pct: float  # 0 = sin tope


@dataclass
class GuardState:
    now_sec: float
    trades_today: int
    paused_until_sec: Optional[float]
    balance: float
    peak_balance: float


@dataclass
class GuardDecision:
    allowed: bool
    action: str  # "trade" | "wait" | "stop"
    reason: Optional[str] = None


def local_hour(now_sec: float, tz_offset_minutes: int) -> int:
    local = int(now_sec) - tz_offset_minutes * 60
    return (local % 86400) // 3600


def local_day_start_sec(now_sec: float, tz_offset_minutes: int) -> int:
    local = int(now_sec) - tz_offset_minutes * 60
    return (local // 86400) * 86400 + tz_offset_minutes * 60


def is_within_trading_hours(hour: int, start: int, end: int) -> bool:
    if start == end:
        return True
    return start <= hour < end if start < end else (hour >= start or hour < end)


def evaluate_guards(cfg: GuardConfig, st: GuardState) -> GuardDecision:
    if cfg.max_drawdown_pct > 0 and st.peak_balance > 0:
        floor = st.peak_balance * (1 - cfg.max_drawdown_pct / 100.0)
        if st.balance <= floor:
            dd = (st.peak_balance - st.balance) / st.peak_balance * 100.0
            return GuardDecision(
                False,
                "stop",
                f"Tope de caída total alcanzado: -{dd:.1f}% desde el máximo ({st.peak_balance:.2f}). Bot detenido.",
            )
    if st.paused_until_sec is not None and st.paused_until_sec > st.now_sec:
        mins = -(-int(st.paused_until_sec - st.now_sec) // 60)  # techo
        return GuardDecision(False, "wait", f"En pausa por racha de pérdidas: se reanuda en {mins} min.")
    hour = local_hour(st.now_sec, cfg.tz_offset_minutes)
    if not is_within_trading_hours(hour, cfg.trading_hours_start, cfg.trading_hours_end):
        return GuardDecision(
            False,
            "wait",
            f"Fuera del horario permitido ({cfg.trading_hours_start}:00–{cfg.trading_hours_end}:00). Esperando.",
        )
    if cfg.max_trades_per_day > 0 and st.trades_today >= cfg.max_trades_per_day:
        return GuardDecision(
            False,
            "wait",
            f"Límite diario alcanzado ({st.trades_today}/{cfg.max_trades_per_day} operaciones). Se reanuda mañana.",
        )
    return GuardDecision(True, "trade")


def pause_after_loss(
    consecutive_losses: int, loss_streak_pause: int, pause_minutes: int, now_sec: float
):
    """Devuelve (pausa_hasta_seg | None, rachas_de_pérdida)."""
    if loss_streak_pause > 0 and consecutive_losses >= loss_streak_pause:
        return now_sec + max(1, pause_minutes) * 60, 0
    return None, consecutive_losses


def next_peak(peak_balance: float, peak_account_type: Optional[str], balance: float, account_type: str) -> float:
    return max(peak_balance, balance) if peak_account_type == account_type else balance
