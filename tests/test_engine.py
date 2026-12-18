"""Engine tests on a small, fixed option chain (no network)."""
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))
import engine  # noqa: E402

NOW = datetime(2026, 12, 17, 6, 0, tzinfo=timezone.utc)


def chain(spot=45000.0):
    exp = (NOW + timedelta(days=1, hours=6)).isoformat().replace("+00:00", "Z")
    soon = (NOW + timedelta(hours=3)).isoformat().replace("+00:00", "Z")
    rows = [  # symbol, type, strike, bid, ask, expiry
        ("P-44000", "put_options", 44000, 300, 310, exp),
        ("P-43000", "put_options", 43000, 150, 160, exp),
        ("P-44500-soon", "put_options", 44500, 50, 55, soon),
        ("P-40000-wide", "put_options", 40000, 5, 40, exp),
        ("C-46000", "call_options", 46000, 320, 330, exp),
    ]
    prods, ticks = {}, []
    for i, (sym, ct, k, b, a, e) in enumerate(rows):
        prods[sym] = {"id": i, "symbol": sym, "settlement_time": e, "contract_value": "0.001", "strike_price": str(k),
                      "taker_commission_rate": "0.0001", "product_specs": {"premium_commission_rate": 0.035}}
        ticks.append({"symbol": sym, "contract_type": ct,
                      "quotes": {"best_bid": str(b), "best_ask": str(a), "ask_size": "100000", "mark_iv": "0.6"}})
    return {"fut_ticker": {"symbol": "BTCUSD", "mark_price": str(spot), "spot_price": str(spot),
                           "quotes": {"best_bid": str(spot - 1), "best_ask": str(spot)}},
            "fut_product": {"id": 27, "symbol": "BTCUSD", "contract_value": "0.001", "taker_commission_rate": "0.0005"},
            "opt_products": prods, "opt_tickers": ticks}


def plan(**kw):
    base = dict(side="long", size_btc=0.01, max_loss_inr=5000, usd_inr=85, hold_hours=24)
    base.update(kw)
    return engine.decide(chain(), engine.Inputs(**base), now=NOW)


def test_full_floor_when_small():
    p = plan()
    assert p.state == "FULL_FLOOR" and p.size == 0.01


def test_worst_case_never_exceeds_limit():
    for size in (0.005, 0.02, 0.1, 0.5):
        for limit in (800, 2000, 5000, 20000):
            p = plan(size_btc=size, max_loss_inr=limit)
            if p.best:
                assert p.best.worst_loss * 85 <= limit + 1e-6


def test_floor_cost_respects_cap():
    p = plan(size_btc=0.5, max_loss_inr=10000, cost_cap=0.2)
    if p.best:
        assert p.best.hedge_cost * 85 <= 0.2 * 10000 + 1e-6


def test_smart_mix_when_too_big():
    p = plan(size_btc=0.5)
    assert p.state == "SMART_MIX" and 0 < p.size < 0.5


def test_block_when_limit_tiny():
    p = plan(max_loss_inr=20)
    assert p.state == "BLOCK" and p.best is None and p.reason


def test_filters_short_expiry_and_wide_spread():
    p = plan(size_btc=0.05)
    used = {p.best.symbol} | {a.symbol for a in p.alternatives}
    assert "P-44500-soon" not in used and "P-40000-wide" not in used
    assert p.screened["expire too soon"] == 1 and p.screened["spread too wide"] == 1


def test_short_uses_calls():
    p = plan(side="short")
    assert p.best and p.best.kind == "call"


def test_floor_caps_crash_loss():
    p = plan(size_btc=0.05, max_loss_inr=10000)
    loss = -engine.pnl(p, -0.30, p.size, True) * 85
    assert loss <= 10000 + 1e-6
    assert -engine.pnl(p, -0.30, p.size, False) * 85 > loss


def test_order_legs_floor_first():
    legs = engine.order_legs(plan())
    assert [leg["leg"] for leg in legs] == ["floor", "trade"]
    assert legs[0]["body"]["time_in_force"] == "ioc" and legs[0]["body"]["side"] == "buy"


def test_bad_inputs_are_clamped():
    p = plan(size_btc=-5, max_loss_inr="abc", usd_inr=0)
    assert p.inputs.size_btc >= 0.001 and p.inputs.max_loss_inr > 0 and p.inputs.usd_inr >= 1


def _candles(moves, start=45000.0):
    t0, out, px = 1_700_000_000, [], start
    for i, m in enumerate(moves):
        lo = px * (1 + min(m, 0)); hi = px * (1 + max(m, 0))
        out.append({"time": t0 + i * 86400, "open": px, "high": hi, "low": lo, "close": px * (1 + m)})
    return out


def test_backtest_floor_keeps_every_day_inside_limit():
    p = plan(size_btc=0.05, max_loss_inr=5000)
    days = _candles([-0.2, 0.05, -0.1, 0.02, -0.15] * 20)
    bt = engine.backtest(p, days)
    assert bt["windows"] == 100
    assert bt["breaches_without"] > 0
    assert bt["breaches_with"] == 0
    assert 0 <= bt["pays_pct_history"] <= 100
    assert bt["pays_pct_market"] is None or 0 <= bt["pays_pct_market"] <= 100


def test_backtest_needs_enough_history():
    assert engine.backtest(plan(), _candles([0.01] * 5)) is None
