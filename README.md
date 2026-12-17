# Taillight · Option Floor

**Set the most you can lose. Taillight puts a real floor under your trade on Delta Exchange.**

Live app: **LIVE_URL** · Built for the Delta Exchange × Techfest IIT Bombay Algo Trading Innovation Challenge, Round 2.

![Taillight on live Delta data](docs/screenshot.png)

## The problem
A first-time trader on Delta is afraid of one crash day, and for good reason. Stop-losses slip when the market gaps. On 10 Oct 2025, Delta's BTC futures fell 16.4% from open to low in one day. In our own Round 1 study of that night, a stop meant to close at a $2.7k loss per BTC could fill as bad as $5.1k at the worst traded price. So beginners either never start, or they size too big, get wiped out once and leave the platform.

## What Taillight does (the journey a judge can try)
1. **You:** pick Long or Short, a size in BTC, how long you'll hold, and **the most you can lose** in rupees.
2. **Detected:** the backend reads Delta's live BTC price and every live option quote (764 BTC options on 17 Dec 2026), with expiry times, contract sizes, fee rates and fee caps.
3. **Decision:** for every protective option (a put for a long, a call for a short) it works out the worst-case loss, including Delta's fees and 18% GST, and what the floor costs. It then chooses one of:
   - **Full floor:** your whole trade, with the cheapest floor that keeps every crash inside your limit.
   - **Smart mix:** a full floor would break your limit or cost too much, so it **resizes** the trade to the largest size that fits, with a floor.
   - **Blocked:** nothing fits, and it says why.
4. **Why:** a plain-English explanation. The engine makes every number; a language model only words it, and a number guard rejects any reply containing a figure the engine did not compute. Without a model key, the engine's own text is used.
5. **Action:** two orders for Delta's API. **The floor goes first**, as fill-or-cancel; the trade is sent only if the floor filled completely.
6. **Proof:** the same plan replayed on **Delta's worst real days** (from Delta's daily candles), plus a "what if BTC moves X%" slider and chart.

Change any input and every number updates in milliseconds: the decision, the size, the floor, the replay and the Delta revenue. Judges can also **click any strike in the floor book**, or switch **Protected Mode** off to see what the same trade would have lost on Delta's worst days.

## Rules the engine follows
- **Worst case ≤ your limit**, always, fees and GST included (unit-tested over a grid of sizes and limits).
- **Floor cost ≤ your cap** (30% of your limit by default; editable).
- **Only fair prices:** skips options with no two-sided quote, a bid-ask spread over 15%, too little size on offer, or an expiry before your holding time ends.
- **Biggest safe size first, then the cheapest floor.**
- **Honest limits:** the floor protects until its expiry, and the page shows a "roll or close" warning. If the futures leg is liquidated, the floor still pays; Delta's liquidation fee is outside the cap.

## Value for Delta (numbers come from the app, using Delta's own fee rates)
- **More orders:** every protected trade is **two orders**, a futures order plus an options order, and brings new buy-side volume to Delta's options books.
- **More revenue:** the page shows the fee Delta earns on each leg, per trade and per month at the trader's pace.
- **Retention:** on Delta's 8 worst days, an unprotected trader at their chosen size breaks their own limit on most of them; with Taillight, 0. A trader who survives a crash keeps trading and paying fees.
- **New traders:** "you can never lose more than ₹X" answers the question that keeps beginners away from futures and algo trading.
- **Easy to ship:** it uses only Delta's existing public endpoints and order API: no matching-engine change, no new infrastructure. It fits as an opt-in **Protected Mode** next to the order button and inside AlgoHub.

## Delta APIs used
| Purpose | Endpoint |
|---|---|
| BTC futures price and quotes | `GET /v2/tickers/BTCUSD`, `GET /v2/products/BTCUSD` |
| Option chain, quotes, IV, sizes, fees, expiries | `GET /v2/products?contract_types=put_options,call_options`, `GET /v2/tickers?contract_types=…` |
| Worst real days | `GET /v2/history/candles?resolution=1d&symbol=BTCUSD` |
| Your API key check | `GET /v2/wallet/balances` (signed) |
| Floor and trade orders | `POST /v2/orders` (signed; testnet by default) |

Market data uses Delta's public endpoints, so the app runs from any server. Your API key is needed only to place orders, and Delta accepts keys only from a whitelisted Indian IP. Without a key, the orders are shown ready to send.

## Run it
```bash
pip install -r requirements.txt
cd backend && uvicorn main:app --port 8000
```
Open http://localhost:8000. Optional settings are in `.env.example`: `DELTA_API_KEY` / `DELTA_API_SECRET` to verify your key and send the two orders, and `GROQ_API_KEY` for model-written explanations.

Tests: `python -m pytest -q tests`.

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/hannielvinu/TailLight)

Deploy:
- **Market data and decisions:** the Render button above, or `Dockerfile` on any host.
- **Signed orders (your Delta key):** Delta accepts a trading key only from a whitelisted IP. Run it on a Mumbai (ap-south-1) server with a fixed IP and add that IP to the key:
```bash
sudo apt-get update && sudo apt-get install -y docker.io git
git clone https://github.com/hannielvinu/TailLight.git && cd TailLight
sudo docker build -t taillight .
sudo docker run -d --restart always -p 80:8000 --name taillight \
  -e DELTA_API_KEY=your_key -e DELTA_API_SECRET=your_secret -e GROQ_API_KEY=your_groq_key \\
  -e SEND_PIN=your_pin taillight
```
Orders go to Delta's testnet by default (`DELTA_TRADE_URL`), so a demo key with test funds places real orders without real money. Because testnet has its own option book, the server plans the orders again on that book before sending, so every symbol exists where it is sent. `MAX_SEND_BTC` (default 0.01) and an optional `SEND_PIN` keep a public link safe.

## Code map
`backend/engine.py` decision engine · `backend/delta.py` Delta client, cache and signed orders · `backend/explain.py` explanation with number guard · `backend/main.py` API · `web/` the page · `tests/` engine tests.
