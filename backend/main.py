"""Taillight Option Floor: web API and static front end."""
from __future__ import annotations

import os
import threading
import time
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field


def _load_env(path=Path(__file__).resolve().parent.parent / ".env"):
    """Read KEY=value lines from .env (if present) without overriding real environment variables."""
    if path.exists():
        for line in path.read_text(encoding="utf-8").splitlines():
            k, sep, v = line.partition("=")
            if sep and k.strip() and not k.lstrip().startswith("#"):
                os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


_load_env()

import delta  # noqa: E402  (reads settings loaded above)
import engine  # noqa: E402
from explain import explain  # noqa: E402

WEB = Path(__file__).resolve().parent.parent / "web"
app = FastAPI(title="Taillight Option Floor", docs_url="/api/docs", redoc_url=None)


def _keep_warm():
    """Refresh Delta's option chain in the background so a judge never waits for it."""
    while True:
        try:
            delta.market(ttl=0)
            delta.candles()
        except delta.DeltaError:
            pass
        time.sleep(12)


@app.on_event("startup")
def _start():
    threading.Thread(target=_keep_warm, daemon=True).start()


class PlanIn(BaseModel):
    side: str = "long"
    size_btc: float = Field(0.05, gt=0)
    max_loss_inr: float = Field(5000, gt=0)
    usd_inr: float = Field(85, gt=0)
    hold_hours: float = Field(24, gt=0)
    cost_cap: float = Field(0.30, gt=0, le=1)
    trades_per_month: int = Field(20, ge=1, le=1000)
    explain: bool = True
    pick: str | None = None
    pin: str = ""


MAX_SEND_BTC = float(os.getenv("MAX_SEND_BTC", "0.01"))   # cap on what a public demo link can send
SEND_PIN = os.getenv("SEND_PIN", "").strip()             # optional: require a PIN to send orders


def _plan(body: PlanIn):
    try:
        m = delta.market()
    except delta.DeltaError as e:
        raise HTTPException(503, str(e))
    inp = engine.Inputs(body.side, body.size_btc, body.max_loss_inr, body.usd_inr, body.hold_hours, body.cost_cap)
    return m, engine.decide(m, inp, pick=body.pick)


@app.get("/api/health")
def health():
    return {"ok": True, "time": time.time()}


@app.get("/api/market")
def market_summary():
    try:
        m = delta.market()
    except delta.DeltaError as e:
        raise HTTPException(503, str(e))
    ft = m["fut_ticker"]
    q = ft.get("quotes") or {}
    expiries = sorted({p["settlement_time"] for p in m["opt_products"].values()})
    try:
        hist = [{"t": int(c["time"]), "c": engine.num(c["close"])} for c in sorted(delta.candles(), key=lambda c: c["time"])][-60:]
    except delta.DeltaError:
        hist = []
    return {"symbol": ft.get("symbol"), "mark": engine.num(ft.get("mark_price")),
            "bid": engine.num(q.get("best_bid")), "ask": engine.num(q.get("best_ask")),
            "change_24h": engine.num(ft.get("mark_change_24h")),
            "high_24h": engine.num(ft.get("high")), "low_24h": engine.num(ft.get("low")),
            "volume_usd": engine.num(ft.get("turnover_usd")), "oi_usd": engine.num(ft.get("oi_value_usd")),
            "funding": engine.num(ft.get("funding_rate")),
            "fut_fee_rate": engine.num(m["fut_product"].get("taker_commission_rate")),
            "options_live": len(m["opt_tickers"]), "expiries": expiries[:12],
            "fetched_at": m["fetched_at"], "stale": m.get("stale", False), "history": hist}


def _book(p):
    """Usable floors on the chosen expiry, nearest strikes first: the 'floor book'."""
    if not p.candidates:
        return []
    exp = p.best.expiry if p.best else min(c.expiry for c in p.candidates)
    rows = [c for c in p.candidates if c.expiry == exp]
    rows = sorted(rows, key=lambda c: abs(c.strike - p.entry))[:14]
    rows.sort(key=lambda c: -c.strike)
    out = []
    for c in rows:
        j = engine.floor_json(c, p)
        j["fits"] = c.size_btc > 0
        j["chosen"] = bool(p.best) and c.symbol == p.best.symbol
        out.append(j)
    return out


@app.post("/api/plan")
def plan(body: PlanIn):
    t0 = time.time()
    m, p = _plan(body)
    try:
        candles = delta.candles()
    except delta.DeltaError:
        candles = []
    p.history = engine.backtest(p, candles)
    out = {"state": p.state, "reason": p.reason, "entry": p.entry, "spot": p.spot, "step": p.step,
           "inputs": vars(p.inputs), "screened": p.screened, "picked": p.picked,
           "floor": engine.floor_json(p.best, p) if p.best else None,
           "alternatives": [engine.floor_json(a, p) for a in p.alternatives],
           "proof": engine.proof(p, candles), "backtest": p.history, "delta_value": engine.delta_value(p, body.trades_per_month),
           "orders": engine.order_legs(p), "book": _book(p),
           "fetched_at": m["fetched_at"], "stale": m.get("stale", False)}
    out["explanation"] = explain(p) if body.explain else {"text": engine.template_text(p), "source": "rules"}
    out["ms"] = int((time.time() - t0) * 1000)
    return out


@app.get("/api/candles")
def candles(res: str = "1h"):
    if res not in delta.RES:
        raise HTTPException(400, "res must be 1h, 4h or 1d")
    try:
        return {"res": res, "rows": delta.chart_candles(res)}
    except delta.DeltaError as e:
        raise HTTPException(503, str(e))


@app.get("/api/strip")
def strip():
    try:
        return {"rows": delta.perps()}
    except delta.DeltaError as e:
        raise HTTPException(503, str(e))


@app.get("/api/key")
def key():
    return delta.key_status()


@app.post("/api/execute")
def execute(body: PlanIn):
    _, p = _plan(body)
    note = ""
    if delta.keys() and delta.TRADE_URL != delta.DATA_URL:
        # Orders must name options that exist where they are sent, so plan again on that venue's own book.
        try:
            m = delta.market(base=delta.TRADE_URL)
        except delta.DeltaError as e:
            raise HTTPException(503, str(e))
        p = engine.decide(m, p.inputs, pick=body.pick)
        note = "Planned again on the order venue's own option book: " + (
            f"{p.best.symbol}, {p.best.size_btc:g} BTC, worst case ₹{p.best.worst_loss * p.inputs.usd_inr:,.0f}." if p.best else "nothing fits there.")
    legs = engine.order_legs(p)
    if not legs:
        return {"sent": False, "message": " ".join(x for x in ["Blocked plans place no orders.", note] if x), "log": []}
    if not delta.keys():
        return {"sent": False, "message": "No API key on the server: orders shown ready to send.", "log": [],
                "orders": legs}
    if SEND_PIN and body.pin.strip() != SEND_PIN:
        return {"sent": False, "need_pin": True, "message": "Enter the demo PIN to send real orders.", "log": [], "orders": legs}
    if p.best.size_btc > MAX_SEND_BTC + 1e-9:
        return {"sent": False, "message": f"This demo server sends at most {MAX_SEND_BTC:g} BTC. Lower the size to send.",
                "log": [], "orders": legs}
    return {"sent": True, "endpoint": delta.TRADE_URL, "note": note, "log": delta.send_legs(legs)}


app.mount("/static", StaticFiles(directory=WEB), name="static")


@app.get("/")
def index():
    return FileResponse(WEB / "index.html")
