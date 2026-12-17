"""Delta Exchange India API client: public market data (cached) and signed calls."""
from __future__ import annotations

import hashlib
import hmac
import json
import os
import threading
import time
from datetime import datetime, timezone

import requests

DATA_URL = os.getenv("DELTA_DATA_URL", "https://api.india.delta.exchange")
TRADE_URL = os.getenv("DELTA_TRADE_URL", "https://cdn-ind.testnet.deltaex.org")
UNDERLYING = os.getenv("UNDERLYING", "BTC")
FUT_SYMBOL = os.getenv("FUT_SYMBOL", "BTCUSD")
UA = "taillight-option-floor/1.0"

_s = requests.Session()
_s.headers["User-Agent"] = UA
_lock = threading.Lock()
_cache: dict = {}


class DeltaError(RuntimeError):
    pass


def _get(path, params=None, timeout=10, base=None):
    try:
        r = _s.get((base or DATA_URL) + path, params=params, timeout=timeout)
        r.raise_for_status()
        j = r.json()
    except (requests.RequestException, ValueError) as e:
        raise DeltaError(f"Delta API unreachable: {e.__class__.__name__}") from e
    if not j.get("success", True):
        raise DeltaError(f"Delta API error: {j.get('error')}")
    return j["result"]


def _cached(key, ttl, fn):
    now = time.time()
    hit = _cache.get(key)
    if hit and now - hit[0] < ttl:
        return hit[1]
    with _lock:
        hit = _cache.get(key)
        if hit and time.time() - hit[0] < ttl:
            return hit[1]
        try:
            val = fn()
        except DeltaError:
            if hit:                      # serve the last good copy, marked stale
                return {**hit[1], "stale": True} if isinstance(hit[1], dict) else hit[1]
            raise
        _cache[key] = (time.time(), val)
        return val


def _load_market(base=None):
    fut_t = _get(f"/v2/tickers/{FUT_SYMBOL}", base=base)
    fut_p = _get(f"/v2/products/{FUT_SYMBOL}", base=base)
    prods, ticks = {}, []
    for ct in ("put_options", "call_options"):
        for p in _get("/v2/products", {"contract_types": ct, "states": "live"}, base=base):
            if (p.get("underlying_asset") or {}).get("symbol", UNDERLYING) == UNDERLYING:
                prods[p["symbol"]] = p
        ticks += _get("/v2/tickers", {"contract_types": ct, "underlying_asset_symbols": UNDERLYING}, base=base)
    return {"fut_ticker": fut_t, "fut_product": fut_p, "opt_products": prods, "opt_tickers": ticks,
            "fetched_at": datetime.now(timezone.utc).isoformat(), "stale": False}


def market(ttl=15, base=None):
    """Option chain and futures quote. `base` reads another Delta venue (e.g. testnet) for order planning."""
    if not base or base == DATA_URL:
        return _cached("market", ttl, _load_market)
    return _cached("market@" + base, ttl, lambda: _load_market(base))


def candles(days=900):
    def load():
        end = int(time.time())
        return {"rows": _get("/v2/history/candles", {"resolution": "1d", "symbol": FUT_SYMBOL,
                                                    "start": end - days * 86400, "end": end})}
    return _cached("candles", 3600, load)["rows"]


# ---------------- signed calls (your own API key) ----------------
_BLANK = {"", "none", "null", "-", "x", "na", "n/a"}


def keys():
    k, s = os.getenv("DELTA_API_KEY", "").strip(), os.getenv("DELTA_API_SECRET", "").strip()
    return (k, s) if k.lower() not in _BLANK and s.lower() not in _BLANK else None


def signed(method, path, params=None, body=None):
    ks = keys()
    if not ks:
        return 0, {"error": "no API key configured on the server"}
    key, secret = ks
    ts = str(int(time.time()))
    qs = ("?" + "&".join(f"{k}={v}" for k, v in params.items())) if params else ""
    payload = json.dumps(body, separators=(",", ":")) if body else ""
    sig = hmac.new(secret.encode(), (method + ts + path + qs + payload).encode(), hashlib.sha256).hexdigest()
    headers = {"api-key": key, "timestamp": ts, "signature": sig, "User-Agent": UA,
               "Content-Type": "application/json"}
    try:
        r = requests.request(method, TRADE_URL + path + qs, headers=headers, data=payload or None, timeout=10)
    except requests.RequestException as e:
        return 0, {"error": f"could not reach Delta: {e.__class__.__name__}"}
    try:
        return r.status_code, r.json()
    except ValueError:
        return r.status_code, {"error": r.text[:300]}


def key_status():
    if not keys():
        return {"configured": False, "ok": False, "message": "No API key set on the server. Orders are shown ready to send."}
    code, res = signed("GET", "/v2/wallet/balances")
    ok = code == 200 and res.get("success")
    msg = "API key verified with Delta." if ok else (
        (res.get("error") or {}).get("code") if isinstance(res.get("error"), dict) else str(res.get("error")))
    return {"configured": True, "ok": bool(ok), "message": msg or f"HTTP {code}", "endpoint": TRADE_URL}


def send_legs(legs):
    """Floor first. The trade is sent only if the floor filled completely."""
    log = []
    code, res = signed("POST", "/v2/orders", body=legs[0]["body"])
    log.append({"leg": "floor", "http": code, "response": res})
    r = (res or {}).get("result") or {}
    try:
        filled = code == 200 and float(r.get("unfilled_size", 1)) == 0
    except (TypeError, ValueError):
        filled = False
    if not filled:
        log.append({"leg": "trade", "http": None,
                    "response": {"skipped": "The floor did not fill completely, so the trade was not sent."}})
        return log
    code, res = signed("POST", "/v2/orders", body=legs[1]["body"])
    log.append({"leg": "trade", "http": code, "response": res})
    return log


def perps(n=10):
    def load():
        rows = _get("/v2/tickers", {"contract_types": "perpetual_futures"})
        rows.sort(key=lambda t: -float(t.get("turnover_usd") or 0))
        return {"rows": [{"symbol": t["symbol"], "mark": float(t.get("mark_price") or 0),
                          "change": float(t.get("mark_change_24h") or 0)} for t in rows[:n]]}
    return _cached("perps", 30, load)["rows"]


RES = {"1h": 3600, "4h": 14400, "1d": 86400}


def chart_candles(res="1h", count=96):
    step = RES.get(res, 3600)

    def load():
        end = int(time.time())
        rows = _get("/v2/history/candles", {"resolution": res, "symbol": FUT_SYMBOL,
                                           "start": end - step * count, "end": end})
        rows.sort(key=lambda c: c["time"])
        return {"rows": [{"t": int(c["time"]), "o": float(c["open"]), "h": float(c["high"]),
                          "l": float(c["low"]), "c": float(c["close"])} for c in rows]}
    return _cached("chart_" + res, 30, load)["rows"]
