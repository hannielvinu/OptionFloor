"use strict";
const $ = (id) => document.getElementById(id);
const S = { side: "long", hold: 24, pick: null, plan: null, market: null, seq: 0 };

const inr = (v, sign = false) => {
  if (v === null || v === undefined || !isFinite(v)) return "—";
  const s = Math.round(Math.abs(v)).toLocaleString("en-IN");
  return (v < 0 ? "−₹" : sign && v > 0 ? "+₹" : "₹") + s;
};
const usd = (v, d = 0) => "$" + Number(v).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const pct = (v, d = 0) => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v * 100).toFixed(d) + "%";
const num = (s) => Number(String(s).replace(/[^0-9.]/g, ""));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

function toast(msg) {
  const t = $("toast"); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 3400);
}

async function api(path, body) {
  const r = await fetch(path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {});
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.detail || `HTTP ${r.status}`);
  return j;
}

function inputs() {
  return {
    side: S.side, hold_hours: S.hold, pick: S.pick,
    size_btc: Math.min(Math.max(num($("size-num").value) || 0.001, 0.001), 10),
    max_loss_inr: Math.max(num($("limit").value) || 10, 10),
    usd_inr: Math.max(num($("fx").value) || 85, 1),
    cost_cap: Number($("cap").value),
    trades_per_month: Math.max(Math.round(num($("tpm").value) || 20), 1),
  };
}
const isProtected = () => $("protected").checked;

/* ---------------- market ---------------- */
async function loadMarket() {
  try {
    const m = await api("/api/market"); S.market = m;
    $("tk-sym").textContent = m.symbol;
    $("tk-px").textContent = usd(m.mark, 2);
    const ch = m.change_24h;
    $("tk-ch").textContent = isFinite(ch) ? `${ch >= 0 ? "▲" : "▼"} ${Math.abs(ch).toFixed(2)}% 24h` : "";
    $("tk-ch").className = "chg " + (ch >= 0 ? "up" : "dn");
    $("px-long").textContent = usd(m.ask); $("px-short").textContent = usd(m.bid);
    $("tk-meta").textContent = `${m.options_live} live BTC options · ${m.expiries.length}+ expiries · futures fee ${(m.fut_fee_rate * 100).toFixed(2)}%`;
    $("fresh").textContent = m.stale ? "showing last good data" : "updated " + new Date(m.fetched_at).toLocaleTimeString();
    spark(m.history || []);
  } catch (e) { $("tk-meta").textContent = "Delta is not reachable right now. Retrying…"; }
}

function spark(h) {
  if (h.length < 2) return;
  const W = 700, H = 170, P = 6;
  const ys = h.map((p) => p.c), lo = Math.min(...ys), hi = Math.max(...ys);
  const x = (i) => (i / (h.length - 1)) * W;
  const y = (v) => P + (1 - (v - lo) / (hi - lo || 1)) * (H - 2 * P);
  const d = h.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.c).toFixed(1)}`).join("");
  const up = ys[ys.length - 1] >= ys[0];
  const col = up ? "#27AE60" : "#E23D3D";
  $("spark").innerHTML = `<defs><linearGradient id="sg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${col}" stop-opacity=".16"/><stop offset="1" stop-color="${col}" stop-opacity="0"/></linearGradient></defs>
    <path d="${d}L${W},${H}L0,${H}Z" fill="url(#sg)"/><path d="${d}" fill="none" stroke="${col}" stroke-width="2" vector-effect="non-scaling-stroke"/>
    <circle cx="${x(h.length - 1)}" cy="${y(ys[ys.length - 1])}" r="4" fill="${col}"/>`;
}

/* ---------------- plan ---------------- */
let tPlan, tExplain;
function schedule(delay = 200, keepPick = false) {
  if (!keepPick) S.pick = null;
  clearTimeout(tPlan); clearTimeout(tExplain);
  $("sum").classList.add("busy");
  tPlan = setTimeout(() => runPlan(false), delay);
  tExplain = setTimeout(() => runPlan(true), delay + 900);
}

async function runPlan(withExplain) {
  const seq = ++S.seq;
  try {
    const p = await api("/api/plan", { ...inputs(), explain: withExplain });
    if (seq !== S.seq) return;
    S.plan = p; render();
  } catch (e) {
    if (seq !== S.seq) return;
    $("sum").classList.remove("busy");
    $("badge").className = "badge block"; $("badge").textContent = "Delta unreachable";
    $("why").textContent = `Live prices could not be read (${e.message}). Nothing is suggested on stale data; retrying.`;
    setTimeout(() => schedule(0, true), 4000);
  }
}

function render() {
  const p = S.plan; if (!p) return;
  const inp = p.inputs, f = p.floor, on = isProtected();
  $("sum").classList.remove("busy");
  $("size-inr").textContent = `≈ ${inr(inp.size_btc * p.entry * inp.usd_inr)}`;
  document.querySelector(".pm").classList.toggle("off", !on);
  const sc = p.screened;
  $("scan").textContent = `${sc.usable}/${sc.checked} ${inp.side === "long" ? "puts" : "calls"} usable`;

  const worstDay = p.proof.days.length ? Math.min(...p.proof.days.map((d) => d.asked_no_floor)) : null;
  if (!on) {
    $("badge").className = "badge off"; $("badge").textContent = "Unprotected";
    $("worst-lbl").textContent = "Delta's worst real day would cost";
    $("worst").textContent = inr(worstDay); $("worst").className = "r";
    $("r-trade").textContent = `${inp.side === "long" ? "Buy" : "Sell"} ${inp.size_btc} BTC`;
    $("r-floor").textContent = "None"; $("r-cost").textContent = "₹0"; $("r-exp").textContent = "Never";
    $("send").disabled = true; $("send").textContent = "Turn on Protected Mode";
    $("send-note").textContent = `Without a floor, ${p.proof.breaches_without} of Delta's ${p.proof.n} worst days break your ${inr(inp.max_loss_inr)} limit.`;
  } else {
    const map = { FULL_FLOOR: ["full", "Full floor"], SMART_MIX: ["mix", "Smart mix · resized"], BLOCK: ["block", "Blocked"] };
    const [cls, label] = map[p.state];
    $("badge").className = "badge " + cls; $("badge").textContent = label;
    $("worst-lbl").textContent = f ? "You can lose at most" : "No safe plan";
    $("worst").textContent = f ? inr(f.worst_loss_inr) : "—"; $("worst").className = f ? "g" : "r";
    $("r-trade").textContent = f ? `${inp.side === "long" ? "Buy" : "Sell"} ${f.size_btc} BTC${f.size_btc < inp.size_btc ? ` (asked ${inp.size_btc})` : ""}` : "Not placed";
    $("r-floor").textContent = f ? `${f.kind === "put" ? "Put" : "Call"} · ${f.kind === "put" ? "below" : "above"} ${usd(f.strike)}` : "—";
    $("r-cost").textContent = f ? `${inr(f.hedge_cost_inr)} · ${f.hedge_share_pct.toFixed(0)}% of limit` : "—";
    $("r-exp").textContent = f ? `${f.expiry_ist.replace(" IST", "")} · ${f.hours_left.toFixed(0)}h` : "—";
    $("send").disabled = !f; $("send").textContent = f ? "Place protected trade" : "Blocked";
    $("send-note").textContent = f ? "Floor first. The trade is sent only if the floor fills." : p.reason;
  }
  $("why").textContent = on ? p.explanation.text : `You turned off Protected Mode. On Delta's worst real day (${p.proof.days[0] ? p.proof.days[0].date : "—"}), ${inp.size_btc} BTC with no floor would lose ${inr(worstDay)}, against your ${inr(inp.max_loss_inr)} limit.`;
  $("why-src").textContent = on ? (p.explanation.source === "model" ? "model · numbers checked" : "engine") : "engine";

  $("legs").innerHTML = p.orders.length ? p.orders.map((o) => `<div class="leg"><b>${esc(o.label)}</b><code>POST /v2/orders ${esc(JSON.stringify(o.body))}</code></div>`).join("")
    : `<div class="leg"><b>No orders</b><code>${esc(p.reason)}</code></div>`;

  renderFloors(p); renderCrash(p); renderWhatIf(); renderDelta(p);
}

function renderFloors(p) {
  const all = [p.floor, ...p.alternatives].filter(Boolean);
  $("floor-count").textContent = all.length ? `· ${all.length}` : "";
  const sc = p.screened;
  $("screened").textContent = `${sc.checked} scanned · ${sc["expire too soon"]} expire early · ${sc["no live price"] + sc["spread too wide"]} unfair price`;
  if (!all.length) { $("alts").innerHTML = `<div class="empty">${esc(p.reason)}</div>`; return; }
  $("alts").innerHTML = all.map((a, i) => `
    <div class="fc ${i === 0 ? "sel" : ""}">
      <div class="fc-top">${a.kind === "put" ? "Put" : "Call"} · until ${esc(a.expiry_ist.replace(" IST", ""))}</div>
      <div class="fc-mid"><div class="fc-ic"><svg class="ico"><use href="#i-shield"/></svg></div>
        <div class="fc-name">${a.kind === "put" ? "Below" : "Above"} ${usd(a.strike)}${i === 0 ? '<span class="yes">Chosen</span>' : ""}<small>${esc(a.symbol)} · ${a.size_btc} BTC</small></div></div>
      <div class="fc-bot">
        <div><span class="muted small">Worst case</span><b>${inr(a.worst_loss_inr)}</b></div>
        <div><span class="muted small">Floor cost</span><b>${inr(a.hedge_cost_inr)}</b></div>
        <button class="use" type="button" data-sym="${esc(a.symbol)}">${i === 0 ? "Selected" : "Use"}</button>
      </div>
    </div>`).join("");
  $("alts").querySelectorAll(".use").forEach((b, i) => { if (i) b.addEventListener("click", () => { S.pick = b.dataset.sym; schedule(0, true); }); });
}

function renderCrash(p) {
  const pr = p.proof, inp = p.inputs, on = isProtected() && p.floor;
  if (!pr.days.length) { $("days").innerHTML = `<div class="empty">Candles are not available right now.</div>`; $("proof-sum").textContent = ""; return; }
  $("proof-sum").innerHTML = on
    ? `With no floor, ${inp.size_btc} BTC breaks your ${inr(inp.max_loss_inr)} limit on <b class="r">${pr.breaches_without} of ${pr.n}</b> of these days. With Taillight it stays inside on <b class="g">${pr.within_with} of ${pr.n}</b>.`
    : `With no floor, ${inp.size_btc} BTC breaks your ${inr(inp.max_loss_inr)} limit on <b class="r">${pr.breaches_without} of ${pr.n}</b> of these days.`;
  $("days").innerHTML = pr.days.map((d) => `
    <div class="cc${-d.asked_no_floor > inp.max_loss_inr ? " brk" : ""}"><div class="cc-h"><b>${d.date}</b><span>BTC ${pct(d.move, 1)}</span></div>
      <div class="cc-r"><span><i style="background:#E23D3D"></i>No floor</span><span class="v r">${inr(d.asked_no_floor, true)}</span></div>
      <div class="cc-r"><span><i style="background:#1652F0"></i>With floor</span><span class="v ${on ? "b" : ""}">${on ? inr(d.with_floor, true) : "—"}</span></div>
    </div>`).join("");
}

function renderWhatIf() {
  const p = S.plan; if (!p) return;
  const mv = Number($("move").value), on = isProtected() && p.floor;
  $("move-lbl").textContent = (mv > 0 ? "+" : mv < 0 ? "−" : "") + Math.abs(mv) + "%";
  const r = p.proof.curve.find((c) => Math.round(c.move * 100) === mv) || p.proof.curve[0];
  const put = (id, v, show) => { $(id).textContent = show ? inr(v, true) : "—"; $(id).style.color = show ? (v < 0 ? "var(--red)" : "var(--green)") : ""; };
  put("wi-a", r.asked_no_floor, true); put("wi-b", r.same_no_floor, !!p.floor); put("wi-c", r.with_floor, !!on);
  chart(p, mv, on);
}

function chart(p, mv, on) {
  const W = 640, H = 230, L = 64, R = 24, T = 10, B = 28;
  const c = p.proof.curve, lim = -p.inputs.max_loss_inr;
  const ser = [["asked_no_floor", "#E23D3D", 2]];
  if (p.floor) ser.push(["same_no_floor", "#F2A33A", 2]);
  if (on) ser.push(["with_floor", "#1652F0", 3]);
  const vals = [lim, 0]; ser.forEach(([k]) => c.forEach((r) => vals.push(r[k])));
  let lo = Math.min(...vals), hi = Math.max(...vals); const pad = (hi - lo) * 0.06 || 1; lo -= pad; hi += pad;
  const x = (m) => L + ((m + 0.3) / 0.6) * (W - L - R), y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  let s = "";
  for (let i = 0; i <= 3; i++) { const v = lo + pad + (i / 3) * (hi - lo - 2 * pad); s += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="#EFF1F3"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end" font-size="11" fill="#858D92">${inr(v)}</text>`; }
  [-0.3, -0.15, 0, 0.15, 0.3].forEach((m) => { s += `<text x="${x(m)}" y="${H - 8}" text-anchor="middle" font-size="11" fill="#858D92">${m === 0 ? "0%" : pct(m)}</text>`; });
  s += `<line x1="${L}" x2="${W - R}" y1="${y(lim)}" y2="${y(lim)}" stroke="#1E2023" stroke-dasharray="4 4" opacity=".55"/>`;
  ser.forEach(([k, col, w]) => { s += `<path d="${c.map((r, i) => `${i ? "L" : "M"}${x(r.move).toFixed(1)},${y(r[k]).toFixed(1)}`).join("")}" fill="none" stroke="${col}" stroke-width="${w}" stroke-linejoin="round"/>`; });
  s += `<line x1="${x(mv / 100)}" x2="${x(mv / 100)}" y1="${T}" y2="${H - B}" stroke="#1652F0" stroke-width="1.5" opacity=".35"/>`;
  $("chart").innerHTML = s;
}

function renderDelta(p) {
  const v = p.delta_value, pr = p.proof;
  if (!v || !isProtected()) {
    $("dv").innerHTML = `<div class="tile"><span>Orders now</span><b>0</b><em>${isProtected() ? "plan blocked" : "Protected Mode off"}</em></div>
      <div class="tile"><span>Crash days that break the limit</span><b>${pr.breaches_without}/${pr.n}</b><em>without a floor</em></div>`;
    $("dv-note").textContent = "A trader who blows through their limit on a crash day tends to stop trading. A blocked or resized plan keeps them in the market.";
    return;
  }
  $("dv").innerHTML = `
    <div class="tile"><span>Orders per trade</span><b>2</b><em>futures + option</em></div>
    <div class="tile"><span>New options volume</span><b>${inr(v.option_premium_inr)}</b><em>premium bought on Delta</em></div>
    <div class="tile"><span>Fees per protected trade</span><b>${inr(v.per_trade_inr)}</b><em>${inr(v.futures_fee_inr)} futures + ${inr(v.option_fee_inr)} option</em></div>
    <div class="tile hl"><span>Fees a month (${v.trades_per_month} trades)</span><b>${inr(v.per_month_inr)}</b><em>from one protected trader</em></div>
    <div class="tile"><span>Futures volume</span><b>${inr(v.futures_notional_inr)}</b><em>per trade</em></div>
    <div class="tile"><span>Crash days survived</span><b>${pr.within_with}/${pr.n}</b><em>vs ${pr.n - pr.breaches_without}/${pr.n} without a floor</em></div>`;
  $("dv-note").textContent = "Fees use the rates Delta's API returns for each contract, before GST. Only Delta's existing endpoints are used: no new infrastructure.";
}

/* ---------------- key + send ---------------- */
async function checkKey() {
  const b = $("key-btn"); b.disabled = true;
  try {
    const k = await api("/api/key");
    b.textContent = k.ok ? "API connected" : k.configured ? "Key not accepted" : "No API key";
    b.classList.toggle("ok", !!k.ok);
    toast(k.ok ? `API key verified with Delta (${k.endpoint})` : k.message);
  } catch (e) { toast("Key check failed: " + e.message); }
  b.disabled = false;
}

async function send() {
  const b = $("send"); b.disabled = true; const old = b.textContent; b.textContent = "Sending…";
  try {
    const r = await api("/api/execute", inputs());
    $("log").hidden = false;
    $("log").textContent = r.sent ? r.log.map((l) => `${l.leg.toUpperCase()} · HTTP ${l.http ?? "-"}\n${JSON.stringify(l.response, null, 1)}`).join("\n\n")
      : `${r.message}\n\n${(r.orders || []).map((o) => `${o.label}\nPOST /v2/orders ${JSON.stringify(o.body)}`).join("\n\n")}`;
    toast(r.sent ? "Sent to Delta. Response below." : r.message);
  } catch (e) { toast("Send failed: " + e.message); }
  b.textContent = old; b.disabled = false;
}

/* ---------------- wiring ---------------- */
function mark(groupSel, attr, val) { document.querySelectorAll(groupSel).forEach((x) => x.classList.toggle("on", Number(x.dataset[attr]) === Number(val))); }
function fmtLimit() { const v = num($("limit").value); if (v) $("limit").value = Math.round(v).toLocaleString("en-IN"); mark("#limit-chips button", "v", Math.round(v)); }

document.querySelectorAll(".t-side").forEach((b) => b.addEventListener("click", () => {
  S.side = b.dataset.side; document.querySelectorAll(".t-side").forEach((x) => x.classList.toggle("on", x === b)); schedule(0);
}));
document.querySelectorAll("#hold button").forEach((b) => b.addEventListener("click", () => { S.hold = Number(b.dataset.h); mark("#hold button", "h", S.hold); schedule(0); }));
document.querySelectorAll("#size-chips button").forEach((b) => b.addEventListener("click", () => { $("size-num").value = b.dataset.v; mark("#size-chips button", "v", b.dataset.v); schedule(0); }));
document.querySelectorAll("#limit-chips button").forEach((b) => b.addEventListener("click", () => { $("limit").value = b.dataset.v; fmtLimit(); schedule(0); }));
$("size-num").addEventListener("input", () => { mark("#size-chips button", "v", num($("size-num").value)); schedule(350); });
$("limit").addEventListener("input", () => schedule(350));
$("limit").addEventListener("blur", fmtLimit);
["fx", "tpm"].forEach((id) => $(id).addEventListener("input", () => schedule(350)));
$("cap").addEventListener("change", () => schedule(0));
$("protected").addEventListener("change", render);
$("move").addEventListener("input", renderWhatIf);
$("key-btn").addEventListener("click", checkKey);
$("send").addEventListener("click", send);
window.addEventListener("scroll", () => {
  const ids = ["trade", "crashes", "delta"]; let cur = "trade";
  ids.forEach((id) => { const el = $(id); if (el && el.getBoundingClientRect().top < 140) cur = id; });
  document.querySelectorAll(".hnav a").forEach((a) => a.classList.toggle("on", a.getAttribute("href") === "#" + cur));
}, { passive: true });

fmtLimit(); mark("#size-chips button", "v", 0.05);
loadMarket(); schedule(0);
setInterval(loadMarket, 15000);
setInterval(() => { if (!document.hidden) runPlan(true); }, 30000);
