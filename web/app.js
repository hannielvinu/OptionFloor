"use strict";
const $ = (id) => document.getElementById(id);
const S = { side: "long", hold: 24, pick: null, plan: null, mkt: null, res: "1h", candles: [], seq: 0, book: "floors", tab: "plan" };

/* ---------- format ---------- */
const inr = (v, sign = false) => {
  if (v === null || v === undefined || !isFinite(v)) return "—";
  const s = Math.round(Math.abs(v)).toLocaleString("en-IN");
  return (v < 0 ? "−₹" : sign && v > 0 ? "+₹" : "₹") + s;
};
const usd = (v, d = 0) => (v === null || !isFinite(v) ? "—" : "$" + Number(v).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }));
const big = (v) => (v >= 1e9 ? "$" + (v / 1e9).toFixed(2) + "B" : v >= 1e6 ? "$" + (v / 1e6).toFixed(1) + "M" : usd(v));
const pct = (v, d = 1) => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v * 100).toFixed(d) + "%";
const num = (s) => Number(String(s).replace(/[^0-9.]/g, ""));
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const istTime = (t, fmt) => new Date(t * 1000).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", ...fmt });

function toast(msg) { const t = $("toast"); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 3400); }
async function api(path, body) {
  const r = await fetch(path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {});
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.detail || `HTTP ${r.status}`);
  return j;
}
const prot = () => $("prot").checked;
function inputs() {
  return {
    side: S.side, hold_hours: S.hold, pick: S.pick,
    size_btc: Math.min(Math.max(num($("size").value) || 0.001, 0.001), 10),
    max_loss_inr: Math.max(num($("limit").value) || 10, 10),
    usd_inr: Math.max(num($("fx").value) || 85, 1), cost_cap: Number($("cap").value) / 100, trades_per_month: 20,
  };
}

/* ---------- market strip + tape ---------- */
async function loadMarket() {
  try {
    const m = await api("/api/market"); S.mkt = m;
    $("pair").textContent = m.symbol.replace("USD", "/USD");
    $("mk").textContent = usd(m.mark, 1);
    $("ch").textContent = (m.change_24h >= 0 ? "+" : "−") + Math.abs(m.change_24h).toFixed(2) + "%";
    $("ch").className = "m " + (m.change_24h >= 0 ? "up" : "dn");
    $("hi").textContent = usd(m.high_24h, 1); $("lo").textContent = usd(m.low_24h, 1);
    $("vol").textContent = big(m.volume_usd); $("oi").textContent = big(m.oi_usd);
    $("nopt").textContent = m.options_live;
    $("entry").textContent = usd(S.side === "long" ? m.ask : m.bid, 1);
  } catch (e) { $("mk").textContent = "offline"; }
}
async function loadTape() {
  try {
    const r = await api("/api/strip");
    $("tape").innerHTML = r.rows.map((t) => `<span><i class="coin">${esc(t.symbol[0])}</i><b>${esc(t.symbol.replace("USD", "/USD"))}</b>
      <span class="m">${t.mark >= 1 ? t.mark.toLocaleString("en-US", { maximumFractionDigits: 2 }) : t.mark.toPrecision(4)}</span>
      <span class="m ${t.change >= 0 ? "up" : "dn"}">${t.change >= 0 ? "▲" : "▼"} ${Math.abs(t.change).toFixed(2)}%</span></span>`).join("");
  } catch (e) { /* tape is decorative context; the trade path does not depend on it */ }
}
function tick() {
  const now = new Date().toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour12: false });
  $("clock").textContent = now + " IST"; $("f-time").textContent = now + " IST";
}

/* ---------- candles ---------- */
async function loadCandles() {
  try { const r = await api("/api/candles?res=" + S.res); S.candles = r.rows; drawCandles(); } catch (e) { /* keep last chart */ }
}
function drawCandles() {
  const c = S.candles; if (!c.length) return;
  const svg = $("cv"), W = 800, H = 380, R = 64, T = 12, B = 24, L = 8;
  const p = S.plan, f = p && p.floor && prot() ? p.floor : null;
  const lines = [];
  if (p) lines.push(["Entry", p.entry, "#8C919A"]);
  if (f) lines.push(["Floor", f.strike, "#2F5BEA"]);
  if (p) {
    const lim = p.inputs.max_loss_inr / p.inputs.usd_inr / p.inputs.size_btc;
    lines.push(["Max loss", p.inputs.side === "long" ? p.entry - lim : p.entry + lim, "#E03131"]);
  }
  let lo = Math.min(...c.map((k) => k.l)), hi = Math.max(...c.map((k) => k.h));
  lines.forEach(([, v]) => { if (v > 0) { lo = Math.min(lo, v); hi = Math.max(hi, v); } });
  const pad = (hi - lo) * 0.06; lo -= pad; hi += pad;
  const n = c.length, cw = (W - R - L) / n;
  const x = (i) => L + i * cw + cw / 2, y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  let s = "";
  for (let i = 0; i <= 5; i++) {
    const v = lo + pad + (i / 5) * (hi - lo - 2 * pad), yy = y(v);
    s += `<line x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}" stroke="#F0F1F3"/><text x="${W - R + 8}" y="${yy + 4}" font-size="10.5" font-family="Geist Mono" fill="#8C919A">${v.toLocaleString("en-US", { maximumFractionDigits: 0 })}</text>`;
  }
  const every = Math.ceil(n / 7);
  const fmt = S.res === "1d" ? { day: "2-digit", month: "short" } : S.res === "4h" ? { day: "2-digit", month: "short", hour: "2-digit", hour12: false } : { hour: "2-digit", minute: "2-digit", hour12: false };
  c.forEach((k, i) => { if (i % every === Math.floor(every / 2)) s += `<text x="${x(i)}" y="${H - 6}" text-anchor="middle" font-size="10.5" font-family="Geist Mono" fill="#8C919A">${istTime(k.t, fmt)}</text>`; });
  if (f) {
    const yf = y(f.strike);
    s += p.inputs.side === "long" ? `<rect x="${L}" y="${yf}" width="${W - R - L}" height="${H - B - yf}" fill="#2F5BEA" opacity=".05"/>`
      : `<rect x="${L}" y="${T}" width="${W - R - L}" height="${yf - T}" fill="#2F5BEA" opacity=".05"/>`;
  }
  c.forEach((k, i) => {
    const up = k.c >= k.o, col = up ? "#16A34A" : "#E03131", bw = Math.max(cw * 0.62, 1.5);
    s += `<line x1="${x(i)}" x2="${x(i)}" y1="${y(k.h)}" y2="${y(k.l)}" stroke="${col}" stroke-width="1"/>`;
    s += `<rect x="${x(i) - bw / 2}" y="${y(Math.max(k.o, k.c))}" width="${bw}" height="${Math.max(Math.abs(y(k.o) - y(k.c)), 1)}" fill="${col}" rx="1"/>`;
  });
  const last = c[n - 1];
  const tags = [...lines.filter(([, v]) => v > 0).map(([nm, v, col]) => ({ nm, v, col, yy: y(v) })), { nm: "", v: last.c, col: "#0B0C0E", yy: y(last.c), last: true }]
    .sort((a, b) => a.yy - b.yy);
  for (let i = 1; i < tags.length; i++) if (tags[i].yy - tags[i - 1].yy < 19) tags[i].yy = tags[i - 1].yy + 19;
  lines.forEach(([name, v, col]) => {
    if (!(v > 0)) return; const yy = y(v), ty = tags.find((t) => t.nm === name).yy;
    s += `<line x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}" stroke="${col}" stroke-dasharray="5 4" stroke-width="1.3"/>`;
    s += `<rect x="${W - R + 2}" y="${ty - 9}" width="${R - 4}" height="18" rx="4" fill="${col}"/><text x="${W - R + 6}" y="${ty + 4}" font-size="10.5" font-family="Geist Mono" fill="#fff">${v.toLocaleString("en-US", { maximumFractionDigits: 0 })}</text>`;
  });
  const yl = tags.find((t) => t.last).yy;
  s += `<rect x="${W - R + 2}" y="${yl - 9}" width="${R - 4}" height="18" rx="4" fill="#0B0C0E"/><text x="${W - R + 6}" y="${yl + 4}" font-size="10.5" font-family="Geist Mono" fill="#fff">${last.c.toLocaleString("en-US", { maximumFractionDigits: 0 })}</text>`;
  svg.innerHTML = s;
}

/* ---------- plan ---------- */
let tA, tB;
function schedule(delay = 200, keepPick = false) {
  if (!keepPick) S.pick = null;
  clearTimeout(tA); clearTimeout(tB); $("sum").classList.add("busy");
  tA = setTimeout(() => runPlan(false), delay);
  tB = setTimeout(() => runPlan(true), delay + 900);
}
async function runPlan(explain) {
  const seq = ++S.seq;
  try {
    const p = await api("/api/plan", { ...inputs(), explain });
    if (seq !== S.seq) return;
    S.plan = p; render();
  } catch (e) {
    if (seq !== S.seq) return;
    $("sum").classList.remove("busy"); $("badge").className = "badge block"; $("badge").textContent = "Delta offline";
    $("why").textContent = `Live prices could not be read (${e.message}). Nothing is suggested on stale data. Retrying.`;
    setTimeout(() => schedule(0, true), 4000);
  }
}

function render() {
  const p = S.plan, inp = p.inputs, f = p.floor, on = prot();
  $("sum").classList.remove("busy");
  $("entry").textContent = usd(p.entry, 1);
  $("size-inr").textContent = "≈ " + inr(inp.size_btc * p.entry * inp.usd_inr);
  const worstDay = p.proof.days.length ? Math.min(...p.proof.days.map((d) => d.asked_no_floor)) : null;
  const sideWord = inp.side === "long" ? "Long ▲" : "Short ▼";
  const v = p.delta_value;
  if (!on) {
    $("badge").className = "badge off"; $("badge").textContent = "Unprotected";
    $("s-size").textContent = inp.size_btc + " BTC"; $("s-floor").textContent = "None"; $("s-cost").textContent = "₹0"; $("s-exp").textContent = "—";
    $("s-fee").textContent = inr(p.entry * inp.size_btc * inp.usd_inr * (S.mkt ? S.mkt.fut_fee_rate : 0) * 2 * 1.18);
    $("s-worst").textContent = inr(worstDay) + " (worst day)"; $("s-worst").className = "m dn";
    $("send").disabled = true; $("send").textContent = "Turn on Protected Mode";
    $("fine").textContent = `No floor: ${p.proof.breaches_without} of Delta's ${p.proof.n} worst days break your ${inr(inp.max_loss_inr)}.`;
  } else {
    const map = { FULL_FLOOR: ["full", "Full floor"], SMART_MIX: ["mix", "Smart mix · resized"], BLOCK: ["block", "Blocked"] };
    const [cls, label] = map[p.state];
    $("badge").className = "badge " + cls; $("badge").textContent = p.picked ? label + " · your pick" : label;
    $("s-size").textContent = f ? `${f.size_btc} BTC${f.size_btc < inp.size_btc ? ` / ${inp.size_btc}` : ""}` : "—";
    $("s-floor").textContent = f ? `${f.kind === "put" ? "Put" : "Call"} ${usd(f.strike)}` : "—";
    $("s-cost").textContent = f ? `${inr(f.hedge_cost_inr)} · ${f.hedge_share_pct.toFixed(0)}%` : "—";
    $("s-exp").textContent = f ? `${f.expiry_ist.replace(" IST", "").replace(", ", " ")} · ${f.hours_left.toFixed(0)}h` : "—";
    const bt = p.backtest;
    $("s-odds").textContent = f && bt && bt.pays_pct_history != null ? `${bt.pays_pct_history.toFixed(0)}% history · ${bt.pays_pct_market != null ? bt.pays_pct_market.toFixed(0) + "% market" : "—"}` : "—";
    $("s-fee").textContent = v ? inr(v.per_trade_inr * 1.18) : "—";
    $("s-worst").textContent = f ? inr(f.worst_loss_inr) : "No safe plan"; $("s-worst").className = "m " + (f ? "up" : "dn");
    $("send").disabled = !f; $("send").textContent = f ? `${sideWord} protected` : "Blocked";
    $("fine").textContent = f ? "Floor first. The trade goes only if the floor fills." : p.reason;
  }
  $("why").textContent = on ? p.explanation.text : `Protected Mode is off. On Delta's worst day in the replay (${p.proof.days[0]?.date || "—"}), ${inp.size_btc} BTC with no floor would have lost ${inr(worstDay)} against your ${inr(inp.max_loss_inr)} limit.`;
  $("ai-src").textContent = on && p.explanation.source === "model" ? "language model · numbers checked" : "engine";
  $("b-note").textContent = `live · ${new Date(p.fetched_at).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour12: false })} IST · ${p.ms} ms`;
  renderBook(); renderPlan(); renderCrash(); renderWhatIf(); renderDelta(); drawCandles();
}

function renderBook() {
  const p = S.plan;
  if (S.book === "days") {
    $("bk-h").style.display = "none"; $("book-exp").textContent = "open to low";
    const on = prot() && p.floor;
    $("bk").innerHTML = `<div class="dk-r mut" style="font-family:var(--sans);font-size:11px"><span>Day</span><span>Move</span><span>No floor</span><span>Floor</span></div>` +
      p.proof.days.map((d) => `<div class="dk-r"><span>${d.date.slice(0, 6)} ${d.date.slice(9)}</span><span class="mut">${pct(d.move)}</span><span class="dn">${inr(d.asked_no_floor)}</span><span class="${on ? "" : "mut"}" style="color:${on ? "var(--bl)" : ""}">${on ? inr(d.with_floor) : "—"}</span></div>`).join("");
    $("bk-f").textContent = `No floor breaks ${inr(p.inputs.max_loss_inr)} on ${p.proof.breaches_without}/${p.proof.n} days.`;
    return;
  }
  $("bk-h").style.display = "";
  const rows = p.book;
  if (!rows.length) { $("bk").innerHTML = `<div class="bk-mid">No fair-priced ${p.inputs.side === "long" ? "puts" : "calls"} for this hold time.</div>`; $("bk-f").textContent = ""; return; }
  $("book-exp").textContent = "exp " + rows[0].expiry_ist.replace(" IST", "").replace(", ", " ").replace(":30 PM", ":30p").replace(":30 AM", ":30a");
  const lim = p.inputs.max_loss_inr;
  let html = "", midDone = false;
  rows.forEach((r) => {
    if (!midDone && r.strike < p.entry) { html += `<div class="bk-mid"><span>BTC</span><b class="m">${usd(p.entry, 1)}</b></div>`; midDone = true; }
    const w = r.fits ? Math.min(100, (r.worst_loss_inr / lim) * 100) : 100;
    html += `<div class="bk-r ${r.chosen ? "ch" : ""} ${r.fits ? "" : "no"}" data-sym="${esc(r.symbol)}" title="${esc(r.plain)} · ${r.size_btc} BTC">
      <i style="width:${w}%"></i><span>${r.strike.toLocaleString("en-US")}</span><span>${r.fits ? Math.round(r.hedge_cost_inr).toLocaleString("en-IN") : "—"}</span><span>${r.fits ? Math.round(r.worst_loss_inr).toLocaleString("en-IN") : "too big"}</span></div>`;
  });
  if (!midDone) html += `<div class="bk-mid"><span>BTC</span><b class="m">${usd(p.entry, 1)}</b></div>`;
  $("bk").innerHTML = html;
  const ch = $("bk").querySelector(".ch");
  if (ch) $("bk").scrollTop = Math.max(ch.offsetTop - $("bk").clientHeight / 2, 0);
  $("bk").querySelectorAll(".bk-r:not(.no):not(.ch)").forEach((el) => el.addEventListener("click", () => { S.pick = el.dataset.sym; schedule(0, true); }));
  const sc = p.screened;
  $("bk-f").textContent = `${sc.checked} scanned · ${sc["expire too soon"]} expire early · ${sc["no live price"] + sc["spread too wide"]} unfair price · click a row to use it`;
}

function renderPlan() {
  const p = S.plan, f = p.floor, on = prot();
  const cols = "--cols:1.5fr .6fr .8fr 1fr 1fr 1fr 1.2fr .9fr";
  let h = `<div class="tr h" style="${cols}"><span>Market</span><span>Side</span><span class="r">Contracts</span><span class="r">Price</span><span class="r">Value</span><span class="r">Worst case</span><span>Expires</span><span>Status</span></div>`;
  if (!on || !f) {
    h += `<div class="tr sumr red" style="${cols}"><span style="grid-column:1/-1">${on ? "Blocked · " + esc(p.reason) : `Unprotected · no floor · ${p.proof.breaches_without}/${p.proof.n} of Delta's worst days break your limit`}</span></div>`;
    $("plan-t").innerHTML = h; return;
  }
  const r = p.inputs.usd_inr, legs = p.orders;
  h += `<div class="tr sumr" style="${cols}"><span style="grid-column:1/-1">Protected plan · worst case ${inr(f.worst_loss_inr)} ≤ max loss ${inr(p.inputs.max_loss_inr)} · floor costs ${inr(f.hedge_cost_inr)} (${f.hedge_share_pct.toFixed(0)}% of limit)</span></div>`;
  h += `<div class="tr" style="${cols}"><span class="mk"><i class="coin">P</i>${esc(f.symbol)}</span><span class="up">Buy</span><span class="r m">${legs[0].body.size}</span><span class="r m">${usd(f.ask)}</span><span class="r m">${inr(f.ask * f.size_btc * r)}</span><span class="r m">—</span><span class="m">${esc(f.expiry_ist.replace(" IST", ""))}</span><span><span class="pill-s ps-wait" id="st-floor">1 · first</span></span></div>`;
  h += `<div class="tr" style="${cols}"><span class="mk"><i class="coin">₿</i>${esc(legs[1].body.product_symbol)}</span><span class="${p.inputs.side === "long" ? "up" : "dn"}">${p.inputs.side === "long" ? "Buy" : "Sell"}</span><span class="r m">${legs[1].body.size}</span><span class="r m">${usd(p.entry, 1)}</span><span class="r m">${inr(p.entry * f.size_btc * r)}</span><span class="r m up">${inr(f.worst_loss_inr)}</span><span class="m">perpetual</span><span><span class="pill-s ps-wait" id="st-trade">2 · if filled</span></span></div>`;
  $("plan-t").innerHTML = h;
}

function renderCrash() {
  const p = S.plan, pr = p.proof, on = prot() && p.floor, lim = p.inputs.max_loss_inr;
  const cols = "--cols:1.1fr .8fr 1.1fr 1.1fr 1.1fr .9fr";
  let h = `<div class="tr h" style="${cols}"><span>Day (Delta candle)</span><span class="r">BTC move</span><span class="r">Your size, no floor</span><span class="r">Plan size, no floor</span><span class="r">With Taillight</span><span class="r">Limit</span></div>`;
  h += `<div class="tr sumr ${on ? "" : "red"}" style="${cols}"><span style="grid-column:1/-1">No floor breaks ${inr(lim)} on ${pr.breaches_without}/${pr.n} days${on ? ` · with Taillight, inside on ${pr.within_with}/${pr.n}` : ""}</span></div>`;
  h += pr.days.map((d) => `<div class="tr m" style="${cols}"><span>${d.date}</span><span class="r mut">${pct(d.move)}</span><span class="r dn">${inr(d.asked_no_floor, true)}</span><span class="r">${p.floor ? inr(d.same_no_floor, true) : "—"}</span><span class="r" style="color:var(--bl)">${on ? inr(d.with_floor, true) : "—"}</span><span class="r">${-d.asked_no_floor > lim ? '<span class="pill-s ps-bad">breached</span>' : '<span class="pill-s ps-ok">inside</span>'}</span></div>`).join("");
  $("crash-t").innerHTML = h;
  const bt = p.backtest;
  $("bt").innerHTML = !bt ? "" : `
    <div><span>Every ${bt.hold_days === 1 ? "day" : bt.hold_days + "-day hold"} in Delta's history</span><b>${bt.windows.toLocaleString("en-IN")}</b><em>${bt.from} to ${bt.to}</em></div>
    <div><span>No floor: limit broken</span><b class="dn">${bt.breaches_without} · ${bt.breaches_without_pct.toFixed(0)}%</b><em>worst ${inr(bt.worst_without_inr, true)}</em></div>
    <div class="hl"><span>With Taillight: limit broken</span><b style="color:var(--bl)">${on && bt.breaches_with != null ? bt.breaches_with : "—"}</b><em>${on && bt.worst_with_inr != null ? "worst " + inr(bt.worst_with_inr, true) : "Protected Mode off"}</em></div>
    <div><span>Chance the floor pays</span><b>${bt.pays_pct_history != null ? bt.pays_pct_history.toFixed(0) + "%" : "—"}</b><em>${bt.pays_pct_market != null ? "history · market odds " + bt.pays_pct_market.toFixed(0) + "% (from IV)" : "history"}</em></div>`;
}

function renderWhatIf() {
  const p = S.plan; if (!p) return;
  const mv = Number($("mv").value), on = prot() && p.floor;
  $("mv-l").textContent = (mv > 0 ? "+" : mv < 0 ? "−" : "") + Math.abs(mv) + "%";
  const r = p.proof.curve.find((c) => Math.round(c.move * 100) === mv) || p.proof.curve[0];
  const put = (id, v, show) => { $(id).textContent = show ? inr(v, true) : "—"; $(id).style.color = show ? (v < 0 ? "var(--dn)" : "var(--up)") : ""; };
  put("wa", r.asked_no_floor, true); put("wb", r.same_no_floor, !!p.floor); put("wc", r.with_floor, !!on);
  const W = 640, H = 220, L = 62, R = 16, T = 10, B = 24, c = p.proof.curve, lim = -p.inputs.max_loss_inr;
  const ser = [["asked_no_floor", "#E03131", 1.8]]; if (p.floor) ser.push(["same_no_floor", "#E8A33D", 1.8]); if (on) ser.push(["with_floor", "#2F5BEA", 2.6]);
  const vals = [lim, 0]; ser.forEach(([k]) => c.forEach((q) => vals.push(q[k])));
  let lo = Math.min(...vals), hi = Math.max(...vals); const pd = (hi - lo) * 0.06 || 1; lo -= pd; hi += pd;
  const x = (m) => L + ((m + 0.3) / 0.6) * (W - L - R), y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  let s = "";
  for (let i = 0; i <= 3; i++) { const vv = lo + pd + (i / 3) * (hi - lo - 2 * pd); s += `<line x1="${L}" x2="${W - R}" y1="${y(vv)}" y2="${y(vv)}" stroke="#F0F1F3"/><text x="${L - 6}" y="${y(vv) + 4}" text-anchor="end" font-size="10.5" font-family="Geist Mono" fill="#8C919A">${inr(vv)}</text>`; }
  [-0.3, -0.15, 0, 0.15, 0.3].forEach((m) => { s += `<text x="${x(m)}" y="${H - 6}" text-anchor="middle" font-size="10.5" font-family="Geist Mono" fill="#8C919A">${m ? pct(m, 0) : "0%"}</text>`; });
  s += `<line x1="${L}" x2="${W - R}" y1="${y(lim)}" y2="${y(lim)}" stroke="#E03131" stroke-dasharray="5 4" opacity=".7"/><text x="${W - R}" y="${y(lim) - 5}" text-anchor="end" font-size="10.5" fill="#E03131">your max loss</text>`;
  ser.forEach(([k, col, w]) => { s += `<path d="${c.map((q, i) => `${i ? "L" : "M"}${x(q.move).toFixed(1)},${y(q[k]).toFixed(1)}`).join("")}" fill="none" stroke="${col}" stroke-width="${w}" stroke-linejoin="round"/>`; });
  s += `<line x1="${x(mv / 100)}" x2="${x(mv / 100)}" y1="${T}" y2="${H - B}" stroke="#0B0C0E" opacity=".25"/>`;
  $("pl").innerHTML = s;
}

function renderDelta() {
  if (!S.plan) return;
  const p = S.plan, v = p.delta_value, pr = p.proof;
  if (!v || !prot()) {
    $("scale-v").textContent = "—";
    $("dv").innerHTML = `<div class="tile"><span>Orders now</span><b>0</b><em>${prot() ? "plan blocked: the trader keeps their money" : "Protected Mode off"}</em></div>
      <div class="tile"><span>Worst days that break the limit</span><b>${pr.breaches_without}/${pr.n}</b><em>without a floor</em></div>`;
    $("dv-n").textContent = "A trader who blows through their own limit on a crash day tends to stop trading. Blocking or resizing keeps them on Delta.";
    return;
  }
  $("dv").innerHTML = `
    <div class="tile"><span>Orders per trade</span><b>2</b><em>futures + option, was 1</em></div>
    <div class="tile"><span>New options premium</span><b>${inr(v.option_premium_inr)}</b><em>bought on Delta's options book</em></div>
    <div class="tile"><span>Fees per protected trade</span><b>${inr(v.per_trade_inr)}</b><em>${inr(v.futures_fee_inr)} futures + ${inr(v.option_fee_inr)} option</em></div>
    <div class="tile hl"><span>Fees a month, one trader</span><b>${inr(v.per_month_inr)}</b><em>at ${v.trades_per_month} protected trades</em></div>
    <div class="tile"><span>Futures volume per trade</span><b>${inr(v.futures_notional_inr)}</b><em>kept on Delta, not wiped out</em></div>
    ${p.backtest && p.backtest.breaches_with != null ? `<div class="tile"><span>Days kept inside the limit</span><b>${(p.backtest.windows - p.backtest.breaches_with).toLocaleString("en-IN")}/${p.backtest.windows.toLocaleString("en-IN")}</b><em>vs ${(p.backtest.windows - p.backtest.breaches_without).toLocaleString("en-IN")} without a floor (Delta history)</em></div>` : `<div class="tile"><span>Worst days survived</span><b>${pr.within_with}/${pr.n}</b><em>vs ${pr.n - pr.breaches_without}/${pr.n} without a floor</em></div>`}`;
  const n = Math.max(1, Math.min(1e6, Number($("traders").value) || 1));
  $("scale-v").textContent = `${inr(v.per_month_inr * n)} a month in Delta fees`;
  $("dv-n").textContent = "All fees use the rates Delta's API returns for each contract (before GST). Built only on Delta's existing public and order APIs: no new infrastructure.";
}

/* ---------- key + send ---------- */
async function checkKey() {
  try {
    const k = await api("/api/key");
    $("key-txt").textContent = k.ok ? "API connected" : k.configured ? "Key not accepted" : "No API key";
    $("key-dot").className = k.ok ? "ok" : "bad";
    $("key-st").textContent = k.ok ? "connected" : "not set"; $("key-st").className = "st" + (k.ok ? " ok" : "");
    toast(k.ok ? `API key verified with Delta` : k.message);
  } catch (e) { toast("Key check failed: " + e.message); }
}
async function send(pin = "") {
  const b = $("send"); b.disabled = true; const old = b.textContent; b.textContent = "Sending…";
  setTab("plan");
  try {
    const r = await api("/api/execute", { ...inputs(), pin });
    if (r.need_pin && !pin) {
      b.textContent = old; b.disabled = false;
      const v = window.prompt(r.message);
      if (v) send(v);
      return;
    }
    $("log").hidden = false;
    if (r.sent) {
      $("log").textContent = (r.note ? r.note + "\n\n" : "") + r.log.map((l) => `${l.leg.toUpperCase()} · HTTP ${l.http ?? "-"}\n${JSON.stringify(l.response, null, 1)}`).join("\n\n");
      const st = (id, l) => { const el = $(id); if (!el || !l) return; const ok = l.http === 200; el.className = "pill-s " + (ok ? "ps-ok" : "ps-bad"); el.textContent = ok ? "accepted" : l.http ? "rejected" : "not sent"; };
      st("st-floor", r.log[0]); st("st-trade", r.log[1]);
      toast("Sent to Delta. Responses are in the order plan.");
    } else {
      $("log").textContent = `${r.message}\n\n` + (r.orders || []).map((o) => `${o.label}\nPOST /v2/orders\n${JSON.stringify(o.body, null, 1)}`).join("\n\n");
      ["st-floor", "st-trade"].forEach((id) => { const el = $(id); if (el) { el.className = "pill-s ps-wait"; el.textContent = "ready to send"; } });
      toast(r.message);
    }
  } catch (e) { toast("Send failed: " + e.message); }
  b.textContent = old; b.disabled = false;
}

/* ---------- tabs + wiring ---------- */
function setTab(t) {
  S.tab = t;
  document.querySelectorAll("#btabs button").forEach((x) => x.classList.toggle("on", x.dataset.t === t));
  document.querySelectorAll(".tab").forEach((x) => (x.hidden = x.dataset.t !== t));
}
function setBook(b) { S.book = b; document.querySelectorAll("#book-tabs button").forEach((x) => x.classList.toggle("on", x.dataset.b === b)); if (S.plan) renderBook(); }
function mark(sel, attr, val) { document.querySelectorAll(sel).forEach((x) => x.classList.toggle("on", Number(x.dataset[attr]) === Number(val))); }
function fmtLimit() { const v = num($("limit").value); if (v) $("limit").value = Math.round(v).toLocaleString("en-IN"); mark("#limit-p button", "v", Math.round(v)); }
function openAI() { $("ai-box").hidden = false; $("ask").scrollIntoView({ behavior: "smooth", block: "center" }); }

document.querySelectorAll(".sd").forEach((b) => b.addEventListener("click", () => {
  S.side = b.dataset.side; document.querySelectorAll(".sd").forEach((x) => x.classList.toggle("on", x === b));
  if (S.mkt) $("entry").textContent = usd(S.side === "long" ? S.mkt.ask : S.mkt.bid, 1);
  $("bk-h").firstElementChild.textContent = "Strike"; schedule(0);
}));
document.querySelectorAll("#hold button").forEach((b) => b.addEventListener("click", () => { S.hold = Number(b.dataset.h); mark("#hold button", "h", S.hold); schedule(0); }));
document.querySelectorAll("#size-p button").forEach((b) => b.addEventListener("click", () => { $("size").value = b.dataset.v; mark("#size-p button", "v", b.dataset.v); schedule(0); }));
document.querySelectorAll("#limit-p button").forEach((b) => b.addEventListener("click", () => { $("limit").value = b.dataset.v; fmtLimit(); schedule(0); }));
document.querySelectorAll("#res button").forEach((b) => b.addEventListener("click", () => { S.res = b.dataset.r; document.querySelectorAll("#res button").forEach((x) => x.classList.toggle("on", x === b)); loadCandles(); }));
document.querySelectorAll("#book-tabs button").forEach((b) => b.addEventListener("click", () => setBook(b.dataset.b)));
document.querySelectorAll("#btabs button").forEach((b) => b.addEventListener("click", () => setTab(b.dataset.t)));
document.querySelectorAll(".nav a[data-tab]").forEach((a) => a.addEventListener("click", () => { setTab(a.dataset.tab); document.querySelectorAll(".nav a").forEach((x) => x.classList.toggle("on", x === a)); }));
document.querySelectorAll(".nav a[data-book]").forEach((a) => a.addEventListener("click", () => { setBook(a.dataset.book); document.querySelectorAll(".nav a").forEach((x) => x.classList.toggle("on", x === a)); }));
$("size").addEventListener("input", () => { mark("#size-p button", "v", num($("size").value)); schedule(350); });
$("limit").addEventListener("input", () => schedule(350));
$("limit").addEventListener("blur", fmtLimit);
$("cap").addEventListener("input", () => { $("cap-v").textContent = $("cap").value + "% of max loss"; schedule(250); });
$("prot").addEventListener("change", render);
$("fx").addEventListener("input", () => schedule(350));
$("mv").addEventListener("input", renderWhatIf);
$("ask").addEventListener("click", () => { $("ai-box").hidden = !$("ai-box").hidden; });
$("ai-chip").addEventListener("click", openAI);
$("nav-ai").addEventListener("click", (e) => { e.preventDefault(); openAI(); });
$("key-chip").addEventListener("click", checkKey);
$("nav-key").addEventListener("click", (e) => { e.preventDefault(); checkKey(); });
$("send").addEventListener("click", () => send());
$("traders").addEventListener("input", renderDelta);

fmtLimit(); mark("#size-p button", "v", 0.05); tick();
loadMarket(); loadTape(); loadCandles(); schedule(0);
setInterval(tick, 1000);
setInterval(loadMarket, 15000);
setInterval(loadTape, 30000);
setInterval(loadCandles, 60000);
setInterval(() => { if (!document.hidden) runPlan(true); }, 30000);
