"""Option Floor decision engine.

Inputs come from the trader (side, size, the most they can lose, holding time).
Everything else comes live from Delta Exchange India's public API: futures and
option quotes, contract sizes, fee rates, fee caps, expiry times and daily
candles. GST is the only fixed rate, because it is a tax, not market data.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone

GST = 0.18
IST = timezone(timedelta(hours=5, minutes=30))


def num(x, default=0.0):
    try:
        v = float(x)
        return v if math.isfinite(v) else default
    except (TypeError, ValueError):
        return default


@dataclass
class Inputs:
    side: str = "long"          # "long" or "short"
    size_btc: float = 0.05      # what the trader wants to trade
    max_loss_inr: float = 5000  # the most they can lose
    usd_inr: float = 85.0       # conversion rate, editable on screen
    hold_hours: float = 24      # how long they plan to hold
    cost_cap: float = 0.30      # floor may cost at most this share of the limit
    max_spread: float = 0.15    # skip options whose (ask-bid)/mid is wider

    def clean(self):
        self.side = "short" if str(self.side).lower() == "short" else "long"
        self.size_btc = min(max(num(self.size_btc, 0.05), 0.001), 10.0)
        self.max_loss_inr = min(max(num(self.max_loss_inr, 5000), 10), 1e8)
        self.usd_inr = min(max(num(self.usd_inr, 85), 1), 500)
        self.hold_hours = min(max(num(self.hold_hours, 24), 1), 24 * 120)
        self.cost_cap = min(max(num(self.cost_cap, 0.30), 0.05), 1.0)
        self.max_spread = min(max(num(self.max_spread, 0.15), 0.01), 1.0)
        return self


@dataclass
class Floor:
    symbol: str
    product_id: int
    kind: str
    strike: float
    expiry: datetime
    ask: float
    bid: float
    mark_iv: float | None
    cv: float
    ask_lots: float
    fee_per_btc: float
    loss_per_btc: float
    hedge_per_btc: float
    size_btc: float = 0.0

    @property
    def worst_loss(self):
        return self.size_btc * self.loss_per_btc

    @property
    def hedge_cost(self):
        return self.size_btc * self.hedge_per_btc


@dataclass
class Plan:
    state: str                   # FULL_FLOOR, SMART_MIX or BLOCK
    inputs: Inputs
    entry: float
    spot: float
    fut_symbol: str
    fut_cv: float
    fut_rate: float
    fut_fee_per_btc: float       # open + close, incl. GST
    step: float
    best: Floor | None = None
    alternatives: list = field(default_factory=list)
    reason: str = ""
    screened: dict = field(default_factory=dict)
    picked: bool = False
    candidates: list = field(default_factory=list)

    @property
    def size(self):
        return self.best.size_btc if self.best else 0.0


def option_fee_per_btc(spot, premium, rate, premium_cap):
    """Delta options fee: rate x notional, capped at a share of the premium, plus GST."""
    return min(rate * spot, premium_cap * premium) * (1 + GST)


def decide(market: dict, inp: Inputs, now: datetime | None = None, pick: str | None = None) -> Plan:
    inp.clean()
    now = now or datetime.now(timezone.utc)
    ft, fp = market["fut_ticker"], market["fut_product"]
    q = ft.get("quotes") or {}
    entry = num(q.get("best_ask")) if inp.side == "long" else num(q.get("best_bid"))
    entry = entry or num(ft.get("mark_price"))
    spot = num(ft.get("spot_price")) or entry
    fut_cv = num(fp.get("contract_value"), 0.001)
    fut_rate = num(fp.get("taker_commission_rate"))
    fut_fees = 2 * fut_rate * entry * (1 + GST)
    limit_usd = inp.max_loss_inr / inp.usd_inr
    want = "put_options" if inp.side == "long" else "call_options"
    min_expiry = now + timedelta(hours=inp.hold_hours)

    screened = {"checked": 0, "expire too soon": 0, "no live price": 0, "spread too wide": 0, "usable": 0}
    floors = []
    for t in market["opt_tickers"]:
        if t.get("contract_type") != want:
            continue
        p = market["opt_products"].get(t.get("symbol"))
        if not p:
            continue
        screened["checked"] += 1
        exp = datetime.fromisoformat(p["settlement_time"].replace("Z", "+00:00"))
        if exp < min_expiry:
            screened["expire too soon"] += 1
            continue
        tq = t.get("quotes") or {}
        ask, bid = num(tq.get("best_ask")), num(tq.get("best_bid"))
        if ask <= 0 or bid <= 0:
            screened["no live price"] += 1
            continue
        if (ask - bid) / ((ask + bid) / 2) > inp.max_spread:
            screened["spread too wide"] += 1
            continue
        strike = num(p.get("strike_price"))
        cap = num((p.get("product_specs") or {}).get("premium_commission_rate"), 1.0)
        ofee = option_fee_per_btc(spot, ask, num(p.get("taker_commission_rate")), cap)
        gap = (entry - strike) if inp.side == "long" else (strike - entry)
        hedge = ask + ofee
        loss = gap + hedge + fut_fees
        if loss <= 0:
            continue
        screened["usable"] += 1
        floors.append(Floor(t["symbol"], p["id"], "put" if want == "put_options" else "call", strike, exp,
                            ask, bid, num(tq.get("mark_iv"), None) or None, num(p.get("contract_value"), 0.001),
                            num(tq.get("ask_size")), ofee, loss, hedge))

    step = max([fut_cv] + [f.cv for f in floors])
    for f in floors:
        qmax = min(inp.size_btc,
                   limit_usd / f.loss_per_btc,
                   inp.cost_cap * limit_usd / f.hedge_per_btc,
                   f.ask_lots * f.cv if f.ask_lots > 0 else inp.size_btc)
        f.size_btc = round(math.floor(qmax / step + 1e-9) * step, 6)

    fits = sorted((f for f in floors if f.size_btc > 0),
                  key=lambda f: (-f.size_btc, f.hedge_cost, f.worst_loss))
    plan = Plan("BLOCK", inp, entry, spot, fp.get("symbol", "BTCUSD"), fut_cv, fut_rate, fut_fees, step,
                screened=screened, candidates=floors)
    if fits:
        if pick:
            chosen = next((f for f in fits if f.symbol == pick), None)
            if chosen:
                fits.remove(chosen)
                fits.insert(0, chosen)
        plan.best = fits[0]
        seen, alts = {fits[0].symbol}, []
        for f in fits[1:]:
            if f.symbol not in seen and len(alts) < 3:
                seen.add(f.symbol)
                alts.append(f)
        plan.alternatives = alts
        plan.state = "FULL_FLOOR" if fits[0].size_btc + 1e-9 >= inp.size_btc else "SMART_MIX"
        plan.picked = bool(pick) and fits[0].symbol == pick
    elif floors:
        cheapest = min(floors, key=lambda f: f.loss_per_btc)
        smallest = cheapest.loss_per_btc * step * inp.usd_inr
        if smallest > inp.max_loss_inr:
            plan.reason = (f"Even the smallest size ({step:g} BTC) with the best floor could lose "
                           f"₹{smallest:,.0f}, more than your ₹{inp.max_loss_inr:,.0f} limit.")
        else:
            plan.reason = (f"Every floor that fits would cost more than {inp.cost_cap:.0%} of your limit. "
                           f"Protection would eat your budget, so we stop here.")
    else:
        plan.reason = "No option on Delta has a fair two-sided price for this holding time right now."
    return plan


# ---------------- what-if and proof ----------------
def pnl(plan: Plan, move: float, size: float, floored: bool) -> float:
    """P&L in USD if BTC moves by `move` (e.g. -0.21) and the trade is closed."""
    s1 = plan.entry * (1 + move)
    sign = 1 if plan.inputs.side == "long" else -1
    out = sign * (s1 - plan.entry) * size - plan.fut_fee_per_btc * size
    if floored and plan.best:
        f = plan.best
        intrinsic = max(f.strike - s1, 0) if f.kind == "put" else max(s1 - f.strike, 0)
        out += (intrinsic - f.hedge_per_btc) * size
    return out


def worst_days(candles: list, side: str, n=8):
    rows = []
    for k in candles:
        o, h, lo = num(k.get("open")), num(k.get("high")), num(k.get("low"))
        if o <= 0:
            continue
        move = (lo / o - 1) if side == "long" else (h / o - 1)
        rows.append({"date": datetime.fromtimestamp(int(k["time"]), IST).strftime("%d %b %Y"), "move": move})
    rows.sort(key=lambda r: r["move"] if side == "long" else -r["move"])
    return rows[:n]


def proof(plan: Plan, candles: list):
    inp, r = plan.inputs, plan.inputs.usd_inr
    size = plan.size or 0
    days = []
    for d in worst_days(candles, inp.side):
        asked = pnl(plan, d["move"], inp.size_btc, False) * r
        same = pnl(plan, d["move"], size, False) * r
        protected = pnl(plan, d["move"], size, True) * r if plan.best else None
        days.append({**d, "asked_no_floor": asked, "same_no_floor": same, "with_floor": protected})
    breaches = sum(1 for d in days if -d["asked_no_floor"] > inp.max_loss_inr)
    held = sum(1 for d in days if d["with_floor"] is not None and -d["with_floor"] <= inp.max_loss_inr + 1)
    curve = []
    for i in range(-30, 31):
        m = i / 100
        curve.append({"move": m,
                      "asked_no_floor": pnl(plan, m, inp.size_btc, False) * r,
                      "same_no_floor": pnl(plan, m, size, False) * r,
                      "with_floor": pnl(plan, m, size, True) * r if plan.best else None})
    return {"days": days, "breaches_without": breaches, "within_with": held, "n": len(days), "curve": curve}


def delta_value(plan: Plan, trades_per_month: int = 20):
    f, r = plan.best, plan.inputs.usd_inr
    if not f:
        return None
    q = f.size_btc
    fut_fee = plan.fut_rate * plan.entry * q * 2          # Delta's revenue, before GST
    opt_fee = f.fee_per_btc / (1 + GST) * q
    return {"futures_notional_inr": plan.entry * q * r,
            "option_premium_inr": f.ask * q * r,
            "futures_fee_inr": fut_fee * r,
            "option_fee_inr": opt_fee * r,
            "per_trade_inr": (fut_fee + opt_fee) * r,
            "option_share_pct": 100 * opt_fee / (fut_fee + opt_fee) if (fut_fee + opt_fee) else 0,
            "per_month_inr": (fut_fee + opt_fee) * r * trades_per_month,
            "trades_per_month": trades_per_month}


def plain_name(f: Floor, side: str):
    word = "falls below" if side == "long" else "rises above"
    return f"Pays you back if BTC {word} ${f.strike:,.0f}"


def floor_json(f: Floor, plan: Plan):
    r = plan.inputs.usd_inr
    hours = max((f.expiry - datetime.now(timezone.utc)).total_seconds() / 3600, 0)
    return {"symbol": f.symbol, "product_id": f.product_id, "kind": f.kind, "strike": f.strike,
            "plain": plain_name(f, plan.inputs.side),
            "expiry_ist": f.expiry.astimezone(IST).strftime("%d %b, %I:%M %p IST"),
            "hours_left": round(hours, 1), "ask": f.ask, "bid": f.bid,
            "spread_pct": round(100 * (f.ask - f.bid) / ((f.ask + f.bid) / 2), 1),
            "iv_pct": round(100 * f.mark_iv, 1) if f.mark_iv else None,
            "size_btc": f.size_btc, "lots": int(round(f.size_btc / f.cv)),
            "worst_loss_inr": f.worst_loss * r, "hedge_cost_inr": f.hedge_cost * r,
            "hedge_share_pct": 100 * f.hedge_cost * r / plan.inputs.max_loss_inr}


def facts(plan: Plan):
    inp, f = plan.inputs, plan.best
    out = {"decision": plan.state, "side": inp.side, "asked_btc": inp.size_btc,
           "limit_inr": round(inp.max_loss_inr), "btc_price_usd": round(plan.entry)}
    if f:
        r = inp.usd_inr
        out.update({"plan_btc": round(f.size_btc, 3), "strike_usd": round(f.strike),
                    "expiry": f.expiry.astimezone(IST).strftime("%d %b %I:%M %p"),
                    "worst_loss_inr": round(f.worst_loss * r), "floor_cost_inr": round(f.hedge_cost * r),
                    "floor_cost_pct_of_limit": round(100 * f.hedge_cost * r / inp.max_loss_inr),
                    "iv_pct": round(100 * f.mark_iv) if f.mark_iv else None})
    else:
        out["reason"] = plan.reason
    return out


def template_text(plan: Plan):
    if plan.state == "BLOCK":
        return f"Blocked. {plan.reason} Try a higher limit, a smaller size or a shorter holding time."
    f = facts(plan)
    head = ("Full floor: your whole trade is protected." if plan.state == "FULL_FLOOR" else
            f"Smart mix: protecting all {plan.inputs.size_btc:g} BTC would break your limit or overpay, "
            f"so the plan trades {f['plan_btc']:g} BTC with a floor.")
    price = ("cheap" if f["floor_cost_pct_of_limit"] < 15 else "fair" if f["floor_cost_pct_of_limit"] < 25
             else "on the expensive side")
    return (f"{head} If BTC crashes, the most you lose is ₹{f['worst_loss_inr']:,}, inside your "
            f"₹{f['limit_inr']:,} limit. The floor costs ₹{f['floor_cost_inr']:,}, "
            f"{f['floor_cost_pct_of_limit']}% of your limit, which is {price}. "
            f"It protects you until {f['expiry']} IST; roll it or close the trade before then.")


def order_legs(plan: Plan):
    f = plan.best
    if not f:
        return []
    return [{"leg": "floor", "label": "1 · Buy the floor first (fill fully or cancel)",
             "body": {"product_symbol": f.symbol, "size": int(round(f.size_btc / f.cv)), "side": "buy",
                      "order_type": "limit_order", "limit_price": f"{f.ask}", "time_in_force": "ioc"}},
            {"leg": "trade", "label": "2 · Then place the trade",
             "body": {"product_symbol": plan.fut_symbol, "size": int(round(f.size_btc / plan.fut_cv)),
                      "side": "buy" if plan.inputs.side == "long" else "sell", "order_type": "market_order"}}]
