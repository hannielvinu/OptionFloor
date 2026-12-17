"use strict";
const $ = (id) => document.getElementById(id);
const state = { side: "long", hold: 24, plan: null, seq: 0, explainSeq: 0, moveTimer: null };
const inr = (v, sign = false) => {
  if (v === null || v === undefined || !isFinite(v)) return "—";
  const s = Math.round(Math.abs(v)).toLocaleString("en-IN");
  return (v < 0 ? "−₹" : sign && v > 0 ? "+₹" : "₹") + s;
};
const usd = (v) => "$" + Number(v).toLocaleString("en-US", { maximumFractionDigits: 0 });
const pct = (v, d = 0) => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v * 100).toFixed(d) + "%";
const parseNum = (s) => Number(String(s).replace(/[^0-9.]/g, ""));

function toast(msg) {
  const t = $("toast"); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 3200);
}

function inputs() {
  return {
    side: state.side, hold_hours: state.hold,
    size_btc: Math.max(parseNum($("size-num").value) || 0.001, 0.001),
    max_loss_inr: Math.max(parseNum($("limit").value) || 10, 10),
    usd_inr: Math.max(parseNum($("fx").value) || 85, 1),
    cost_cap: Number($("cap").value),
    trades_per_month: Math.max(Math.round(parseNum($("tpm").value) || 20), 1),
  };
}

async function api(path, body) {
  const r = await fetch(path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {});
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.detail || `HTTP ${r.status}`);
  return j;
}

// ---------- market ticker ----------
async function loadMarket() {
  try {
    const m = await api("/api/market");
    $("tk-sym").textContent = m.symbol;
    $("tk-px").textContent = usd(m.mark);
    const ch = m.change_24h;
    $("tk-ch").textContent = isFinite(ch) ? (ch >= 0 ? "▲ " : "▼ ") + Math.abs(ch).toFixed(2) + "%" : "";
    $("tk-ch").style.color = ch >= 0 ? "var(--green)" : "var(--red)";
    $("tk-opts").textContent = `${m.options_live} live options · ${m.stale ? "using last good data" : "updated " + new Date(m.fetched_at).toLocaleTimeString()}`;
  } catch (e) { $("tk-opts").textContent = "Delta unreachable, retrying"; }
}

// ---------- plan ----------
let planTimer = null, explainTimer = null;
function schedule(delay = 220) {
  clearTimeout(planTimer); clearTimeout(explainTimer);
  $("decision").classList.add("updating");
  planTimer = setTimeout(() => runPlan(false), delay);
  explainTimer = setTimeout(() => runPlan(true), delay + 900);
}

async function runPlan(withExplain) {
  const seq = ++state.seq;
  const body = { ...inputs(), explain: withExplain };
  try {
    const p = await api("/api/plan", body);
    if (seq !== state.seq) return;             // a newer request is on its way
    state.plan = p; render(p);
  } catch (e) {
    if (seq !== state.seq) return;
    $("decision").classList.remove("updating");
    $("badge").className = "badge block"; $("badge").textContent = "Delta unreachable";
    $("why").textContent = `Could not read live prices from Delta (${e.message}). Retrying in a few seconds. No new protection is suggested on stale data.`;
    setTimeout(() => schedule(0), 4000);
  }
}

function render(p) {
  const inp = p.inputs, f = p.floor;
  $("decision").classList.remove("updating");
  const map = { FULL_FLOOR: ["full", "✓ Full floor"], SMART_MIX: ["mix", "◐ Smart mix"], BLOCK: ["block", "✕ Blocked"] };
  const [cls, label] = map[p.state];
  $("badge").className = "badge " + cls; $("badge").textContent = label;
  $("fresh").textContent = `${p.stale ? "last good data" : "live"} · ${new Date(p.fetched_at).toLocaleTimeString()} · ${p.ms} ms`;
  $("size-inr").textContent = `≈ ${inr(inp.size_btc * p.entry * inp.usd_inr)} of BTC at ${usd(p.entry)}`;

  // hero
  $("hero-worst").textContent = f ? inr(f.worst_loss_inr) : "no safe plan";
  $("hero-worst").className = f ? "ok" : "bad";
  $("hero-note").textContent = f ? `· limit ${inr(inp.max_loss_inr)}` : "";

  // decision
  $("dec-worst").textContent = f ? inr(f.worst_loss_inr) : "—";
  $("dec-size").textContent = f ? (p.state === "SMART_MIX" ? `Trade ${f.size_btc} BTC instead of ${inp.size_btc} BTC` : `Full ${f.size_btc} BTC protected`) : p.reason;
  $("dec-floor").innerHTML = f ? `
      <div class="muted small">The floor <span class="yes">${f.kind.toUpperCase()}</span></div>
      <div class="plain">${f.plain}</div>
      <div class="meta"><span>${f.symbol}</span><span>${f.lots} lots</span></div>
      <div class="meta"><span>Price ${usd(f.ask)} · spread ${f.spread_pct}%</span><span>${f.iv_pct ? "IV " + f.iv_pct + "%" : ""}</span></div>
      <div class="meta"><span>Protects until</span><span>${f.expiry_ist}</span></div>` :
    `<div class="plain">No order placed</div><div class="meta"><span>${p.reason}</span></div>`;
  $("meter-wrap").hidden = !f;
  if (f) {
    const share = f.hedge_share_pct, cap = inp.cost_cap * 100;
    $("meter").style.width = Math.min(share, 100) + "%";
    $("meter").className = share > cap * 0.66 ? "warn" : "";
    $("meter-cap").style.left = Math.min(cap, 100) + "%";
    $("meter-txt").textContent = `${inr(f.hedge_cost_inr)} · ${share.toFixed(0)}% of your limit (cap ${cap.toFixed(0)}%)`;
  }
  $("why").textContent = p.explanation.text;
  $("why-src").textContent = p.explanation.source === "model" ? "Explained by a language model · numbers checked against the engine" : "Explanation from the engine's own numbers";
  $("expiry-warn").textContent = f ? (f.hours_left < inp.hold_hours + 6 ? `⚠ Roll or close within ${f.hours_left.toFixed(0)} h` : `Floor lasts ${f.hours_left.toFixed(0)} h`) : "";

  // journey
  const holdTxt = { 6: "6 hours", 24: "1 day", 72: "3 days", 168: "1 week" }[inp.hold_hours] || inp.hold_hours + " h";
  $("j1").textContent = `${inp.side === "long" ? "Buy" : "Sell"} ${inp.size_btc} BTC for ${holdTxt}, lose at most ${inr(inp.max_loss_inr)}`;
  $("j2").textContent = `BTC ${usd(p.entry)}; ${p.screened.usable} of ${p.screened.checked} ${inp.side === "long" ? "puts" : "calls"} usable`;
  $("j3").textContent = f ? `${label.slice(2)}: ${f.size_btc} BTC + floor at ${usd(f.strike)}` : "Blocked: no plan fits";
  $("j4").textContent = f ? "Floor order first, then the trade" : "No order sent";

  // alternatives
  const alts = [f, ...p.alternatives].filter(Boolean);
  $("screened").textContent = `${p.screened.checked} checked · ${p.screened["expire too soon"]} expire too soon · ${p.screened["no live price"] + p.screened["spread too wide"]} unfair price`;
  $("alts").innerHTML = alts.length ? alts.map((a, i) => `
    <div class="alt ${i === 0 ? "chosen" : ""}">
      <div class="t">${i === 0 ? "Chosen" : "Also fits"} · ${a.expiry_ist}</div>
      <div class="n">${a.plain}</div>
      <div class="r"><span class="muted">Size</span><b>${a.size_btc} BTC</b></div>
      <div class="r"><span class="muted">Worst case</span><b>${inr(a.worst_loss_inr)}</b></div>
      <div class="r"><span class="muted">Floor cost</span><b>${inr(a.hedge_cost_inr)} · ${a.hedge_share_pct.toFixed(0)}%</b></div>
    </div>`).join("") : `<div class="empty">No floor fits these inputs.</div>`;

  renderProof(p); renderWhatIf(); renderDelta(p); renderOrders(p);
}

function renderProof(p) {
  const pr = p.proof, inp = p.inputs;
  if (!pr.days.length) { $("days").innerHTML = `<div class="empty">Candles unavailable right now.</div>`; $("proof-sum").textContent = ""; return; }
  $("proof-sum").innerHTML = p.floor
    ? `On Delta's ${pr.n} worst days, your ${inp.size_btc} BTC with no floor breaks your ${inr(inp.max_loss_inr)} limit on <b style="color:var(--red)">${pr.breaches_without}</b>. With Taillight, the loss stays inside it on <b style="color:var(--green)">${pr.within_with} of ${pr.n}</b>.`
    : `On Delta's ${pr.n} worst days, your ${inp.size_btc} BTC with no floor breaks your limit on <b style="color:var(--red)">${pr.breaches_without}</b>. Taillight blocks the trade instead.`;
  const cell = (v) => v === null ? `<span class="muted">blocked</span>` : `<span class="${v < 0 ? "neg" : "pos"}">${inr(v, true)}</span>`;
  $("days").innerHTML = `<div class="tr h"><span>Day</span><span>BTC move</span><span>Your size, no floor</span><span class="c-same">Plan size, no floor</span><span>With Taillight</span></div>` +
    pr.days.map((d) => `<div class="tr"><span>${d.date}</span><span class="move">${pct(d.move, 1)}</span>
      <span>${cell(d.asked_no_floor)}${-d.asked_no_floor > inp.max_loss_inr ? '<span class="tag-over">over</span>' : ""}</span>
      <span class="c-same">${p.floor ? cell(d.same_no_floor) : '<span class="muted">—</span>'}</span>
      <span>${cell(d.with_floor)}</span></div>`).join("");
}

function renderWhatIf() {
  const p = state.plan; if (!p) return;
  const mv = Number($("move").value);
  $("move-lbl").textContent = (mv > 0 ? "+" : mv < 0 ? "−" : "") + Math.abs(mv) + "%";
  const row = p.proof.curve.find((c) => Math.round(c.move * 100) === mv) || p.proof.curve[0];
  $("wi-a").textContent = inr(row.asked_no_floor, true);
  $("wi-b").textContent = p.floor ? inr(row.same_no_floor, true) : "—";
  $("wi-c").textContent = p.floor ? inr(row.with_floor, true) : "blocked";
  [["wi-a", row.asked_no_floor], ["wi-b", row.same_no_floor], ["wi-c", row.with_floor]].forEach(([id, v]) => {
    $(id).style.color = v === null || !p.floor && id !== "wi-a" ? "" : v < 0 ? "var(--red)" : "var(--green)";
  });
  drawChart(p, mv);
}

function drawChart(p, mv) {
  const W = 600, H = 220, L = 58, R = 22, T = 10, B = 26;
  const c = p.proof.curve, lim = -p.inputs.max_loss_inr;
  const series = [["asked_no_floor", "#E23D3D"]];
  if (p.floor) series.push(["same_no_floor", "#F0A23B"], ["with_floor", "#1652F0"]);
  let vals = [lim, 0];
  series.forEach(([k]) => c.forEach((r) => vals.push(r[k])));
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const pad = (hi - lo) * 0.08 || 1; lo -= pad; hi += pad;
  const x = (m) => L + ((m + 0.3) / 0.6) * (W - L - R);
  const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  let s = "";
  [lo + pad, (lo + hi) / 2, hi - pad].forEach((v) => {
    s += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="#EEF0F2"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" font-size="10" fill="#7A828E">${inr(v)}</text>`;
  });
  [-0.3, -0.15, 0, 0.15, 0.3].forEach((m) => { s += `<text x="${x(m)}" y="${H - 8}" text-anchor="middle" font-size="10" fill="#7A828E">${m === 0 ? "0" : pct(m)}</text>`; });
  s += `<line x1="${L}" x2="${W - R}" y1="${y(0)}" y2="${y(0)}" stroke="#C9CED6"/>`;
  s += `<line x1="${L}" x2="${W - R}" y1="${y(lim)}" y2="${y(lim)}" stroke="#0F1114" stroke-dasharray="4 3" opacity=".6"/>`;
  series.forEach(([k, col]) => {
    const d = c.map((r, i) => `${i ? "L" : "M"}${x(r.move).toFixed(1)},${y(r[k]).toFixed(1)}`).join("");
    s += `<path d="${d}" fill="none" stroke="${col}" stroke-width="${k === "with_floor" ? 3 : 2}" stroke-linejoin="round"/>`;
  });
  s += `<line x1="${x(mv / 100)}" x2="${x(mv / 100)}" y1="${T}" y2="${H - B}" stroke="#1652F0" opacity=".35"/>`;
  $("chart").innerHTML = s;
}

function renderDelta(p) {
  const v = p.delta_value;
  if (!v) {
    $("dv").innerHTML = `<div><span>Orders from this trader</span><b>0 now</b></div><div><span>Why that's still good for Delta</span><b>no blow-up</b></div>`;
    $("dv-note").textContent = "A blocked trade earns nothing today, but the trader keeps their money and can trade a smaller or longer plan instead of being wiped out.";
    return;
  }
  const breaches = p.proof.breaches_without, n = p.proof.n;
  $("dv").innerHTML = `
    <div><span>Orders created</span><b>2 (futures + option)</b></div>
    <div><span>Futures volume</span><b>${inr(v.futures_notional_inr)}</b></div>
    <div><span>New options volume (premium)</span><b>${inr(v.option_premium_inr)}</b></div>
    <div><span>Fee to Delta · futures</span><b>${inr(v.futures_fee_inr)}</b></div>
    <div><span>Fee to Delta · option</span><b>${inr(v.option_fee_inr)}</b></div>
    <div><span>Fee per protected trade</span><b>${inr(v.per_trade_inr)}</b></div>
    <div><span>At ${v.trades_per_month} trades a month</span><b class="hl">${inr(v.per_month_inr)}</b></div>
    <div><span>Worst days that would break this trader</span><b>${breaches}/${n} → 0/${n}</b></div>`;
  $("dv-note").textContent = "Fees use the rates Delta's API returns for each contract (before GST). A trader who never breaks their own limit can keep trading; one who is wiped out on a crash day stops paying fees.";
}

function renderOrders(p) {
  if (!p.orders.length) {
    $("legs").innerHTML = `<div class="leg"><div class="lt">No orders</div><code>Blocked: ${p.reason}</code></div>`;
    $("send").disabled = true; return;
  }
  $("send").disabled = false;
  $("legs").innerHTML = p.orders.map((o) => `<div class="leg"><div class="lt">${o.label}</div><code>${JSON.stringify(o.body, null, 1)}</code></div>`).join("");
}

// ---------- key + send ----------
async function checkKey() {
  $("key-btn").disabled = true;
  try {
    const k = await api("/api/key");
    toast(k.ok ? `✓ ${k.message}` : k.message);
    $("send-note").textContent = k.ok ? `Orders go to ${k.endpoint}.` : k.configured ? `Key set but not accepted: ${k.message}` : "No key on this server: orders are shown ready to send to Delta's API.";
  } catch (e) { toast("Key check failed: " + e.message); }
  $("key-btn").disabled = false;
}

async function send() {
  $("send").disabled = true;
  try {
    const r = await api("/api/execute", inputs());
    $("log").hidden = false;
    $("log").textContent = r.sent ? r.log.map((l) => `${l.leg.toUpperCase()} · HTTP ${l.http ?? "-"}\n${JSON.stringify(l.response, null, 1)}`).join("\n\n") : r.message;
    toast(r.sent ? "Sent to Delta: see the response below" : r.message);
  } catch (e) { toast("Send failed: " + e.message); }
  $("send").disabled = false;
}

// ---------- wiring ----------
function syncSize(from) {
  if (from === "range") $("size-num").value = Number($("size").value).toString();
  else $("size").value = Math.min(Math.max(parseNum($("size-num").value) || 0.001, 0.001), 1);
  schedule();
}
function formatLimit() {
  const v = parseNum($("limit").value);
  if (v) $("limit").value = Math.round(v).toLocaleString("en-IN");
  document.querySelectorAll("#limit-chips button").forEach((b) => b.classList.toggle("on", Number(b.dataset.v) === Math.round(v)));
}

document.querySelectorAll(".cat[data-side]").forEach((b) => b.addEventListener("click", () => {
  state.side = b.dataset.side;
  document.querySelectorAll(".cat[data-side]").forEach((x) => x.classList.toggle("on", x === b)); schedule(0);
}));
document.querySelectorAll(".cat[data-hold]").forEach((b) => b.addEventListener("click", () => {
  state.hold = Number(b.dataset.hold);
  document.querySelectorAll(".cat[data-hold]").forEach((x) => x.classList.toggle("on", x === b)); schedule(0);
}));
document.querySelectorAll("#limit-chips button").forEach((b) => b.addEventListener("click", () => { $("limit").value = b.dataset.v; formatLimit(); schedule(0); }));
$("limit").addEventListener("input", () => schedule(350));
$("limit").addEventListener("blur", formatLimit);
$("size").addEventListener("input", () => syncSize("range"));
$("size-num").addEventListener("input", () => syncSize("num"));
["fx", "tpm"].forEach((id) => $(id).addEventListener("input", () => schedule(350)));
$("cap").addEventListener("change", () => schedule(0));
$("move").addEventListener("input", renderWhatIf);
$("key-btn").addEventListener("click", checkKey);
$("send").addEventListener("click", send);

formatLimit(); loadMarket(); schedule(0);
setInterval(loadMarket, 15000);
setInterval(() => { if (!document.hidden) runPlan(true); }, 30000);
