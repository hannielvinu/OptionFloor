# Taillight · Option Floor

**Set the most you can lose. Taillight puts a real option floor under your BTC trade on Delta Exchange, or shrinks the trade, or stops it.**

**Live app:** https://taillight.onrender.com · **Code:** https://github.com/hannielvinu/TailLight · Delta Exchange × Techfest IIT Bombay, Algo Trading Innovation Challenge, Round 2 (Team TM-188A47DC7FC)

![Taillight on live Delta data](docs/screenshot.png)

## Results, from the prototype on Delta's own data
For a 0.05 BTC long, a ₹5,000 max loss and a 1-day hold (live run, 18 Dec 2026):

| | Without a floor | With Taillight |
|---|---|---|
| Days in Delta's history (900 days, Jul 2024 to Dec 2026) that break the ₹5,000 limit | **232** | **0** |
| Worst day (4 Dec 2026, BTC −21.0% open to low) | −₹40,187 | −₹4,909 |
| Max loss known before the trade, fees and 18% GST included | No | Yes |
| Live orders on Delta (testnet, team's own key) | — | Floor filled in full (HTTP 200), **then** the trade (HTTP 200) |

Every number above is computed live by the app from Delta's API, and changes when you change the inputs.

## The problem
A beginner on Delta is afraid of one crash day, and rightly so. A stop-loss is not a floor: in a gap it fills far below its price (in our Round 1 study of Delta's 10 Oct 2025 crash, a stop meant to lose $2.7k per BTC could fill at −$5.1k). Options do give a hard floor, but Delta lists hundreds of BTC options, and a beginner cannot pick, size and price the right one in time. So they never start, or they size too big, lose once and leave.

## What the trader does (the journey to try)
1. **You:** pick Long or Short, a size, how long you hold, and **the most you can lose** in rupees.
2. **Detected:** the server reads Delta's live BTC price and every live BTC option (about 750): quotes, sizes, expiries, fee rates and fee caps.
3. **Decision:** for every protective option it computes the worst-case loss (price gap + option cost + all fees with 18% GST), then answers:
   - 🟢 **Full floor:** your whole trade, with the cheapest floor that keeps every crash inside your limit.
   - 🟠 **Smart mix:** a full floor would break the limit or cost too much, so it **shrinks the trade** to the biggest safe size.
   - 🔴 **Blocked:** nothing safe fits today, and it says why.
4. **Why:** a plain-English reason, plus **"chance it pays"** from two models.
5. **Action:** two orders through Delta's API. **The floor goes first**, fill-or-cancel; the trade is sent only if the floor filled in full.
6. **Proof:** the same plan replayed on all 900 days of Delta's BTC history, Delta's 8 worst days, and a "what if BTC moves X%" chart.

Judges can change any input, click any strike in the floor book, or switch Protected Mode off to see the unprotected loss. Every result updates in milliseconds.

## The AI and the models
| Part | What it does | Data |
|---|---|---|
| **Decision engine** (`engine.decide`) | Screens every live option (two-sided quote, spread ≤ 15%, enough size, lasts past your hold) and solves for the biggest safe size, then the cheapest floor. | Delta live option chain |
| **History model** (`engine.backtest`) | Replays the plan on every holding window in Delta's daily BTC history: how often the limit breaks with and without the floor, and how often the floor ends up paying. | 900 Delta daily candles |
| **Market model** | The option's own implied volatility gives the market's odds that the floor pays (log-normal). Shown next to the history odds, so the trader sees both views. | Delta `mark_iv` |
| **Language model** (Groq) | Turns the engine's facts into 3–4 plain sentences. | Engine facts only |
| **Number guard** | Rejects any model reply containing a number the engine did not compute, and uses the engine's own text instead. | — |

The money math is plain, tested code. The language model never decides anything.

## Safety rules (unit-tested)
- **Worst case ≤ your limit**, fees and GST included, over a grid of sizes and limits.
- **Floor cost ≤ your cap** (30% of the limit by default).
- **Floor first:** the trade is never sent without a filled floor.
- **Honest limits:** the floor lasts until its expiry, and the screen shows a roll-or-close warning. If the futures leg is liquidated the floor still pays; Delta's liquidation fee is outside the cap.
- **Safe public link:** sends are capped (`MAX_SEND_BTC`, default 0.01) and can need a PIN (`SEND_PIN`).

## Value for Delta (shown live in the "For Delta" tab)
- **2 orders per trade** instead of 1: a futures order plus an options order, adding new buy-side volume to Delta's options books.
- **Fees per protected trade and per month**, from Delta's own fee rates. Type a number of traders to see Delta's monthly fees at that scale.
- **Retention:** a trader who stays inside their limit on a crash day keeps trading.
- **New traders:** "you can never lose more than ₹X" answers the fear that keeps beginners away from futures and algo trading.
- **Easy to ship:** only Delta's existing public and order APIs. It fits as an opt-in **Protected Mode** next to the order button, and as a rule on AlgoHub strategies.

## Architecture
```mermaid
flowchart LR
  U[Trader's browser<br/>HTML · CSS · JS] -- JSON --> S[FastAPI server<br/>Python 3.12]
  S --> D1[Delta India public API<br/>tickers · option chain · candles]
  S -- HMAC-signed --> D2[Delta orders API<br/>floor first, then trade]
  S -- facts only --> L[Groq language model]
```
Server modules: `delta.py` (cache, 12 s refresh, last-good fallback) · `engine.py` (filters, sizing, backtest, market odds) · `explain.py` (plain English + number guard) · `main.py` (API).

| Purpose | Delta endpoint |
|---|---|
| BTC futures price and fees | `GET /v2/tickers/BTCUSD`, `GET /v2/products/BTCUSD` |
| Option chain: quotes, IV, sizes, fees, expiries | `GET /v2/products?contract_types=put_options,call_options`, `GET /v2/tickers?contract_types=…` |
| History for the backtest and replay | `GET /v2/history/candles?resolution=1d&symbol=BTCUSD` |
| Key check | `GET /v2/wallet/balances` (signed) |
| Floor and trade orders | `POST /v2/orders` (signed) |

## Run it
```bash
pip install -r requirements.txt
cd backend && uvicorn main:app --port 8000
```
Open http://localhost:8000. Put your settings in a `.env` file (see `.env.example`): `DELTA_API_KEY` and `DELTA_API_SECRET` to place orders, `GROQ_API_KEY` for model-written explanations. Tests: `python -m pytest -q tests` (14 tests).

**Deploy.** Market data needs no key, so the app runs on any host: [![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/hannielvinu/TailLight). To place orders, Delta accepts a key only from a whitelisted Indian IP, so run it on a Mumbai (ap-south-1) server with a static IP, or a laptop on an Indian connection:
```bash
sudo docker build -t taillight . && sudo docker run -d --restart always -p 80:8000 \
  -e DELTA_API_KEY=your_key -e DELTA_API_SECRET=your_secret -e GROQ_API_KEY=your_groq_key -e SEND_PIN=your_pin taillight
```
Orders go to Delta's testnet by default (`DELTA_TRADE_URL`), so a demo key places real orders with test funds. Testnet has its own option book, so the server re-plans on that book right before sending.

## Code map
`backend/engine.py` decision engine, backtest, market odds · `backend/delta.py` Delta client, cache, signed orders · `backend/explain.py` explanation with number guard · `backend/main.py` API (`/api/docs`) · `web/` the trading screen · `tests/` unit tests.
