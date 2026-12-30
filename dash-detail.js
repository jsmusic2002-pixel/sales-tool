// =====================================================================
// 대시보드 [상세] 탭 — 쇼핑몰·기간을 골라 매출/순수익/판매 수량 흐름과 상품별 판매 현황을 자세히 봅니다.
//  - 저장된 일별 집계(lookup "<플러그인>/sales", 매출처별)만 사용 → DB 변경 없음
//  - 순수익 = 매출(택배비 포함) × (1 − 쇼핑몰 수수료율) − 원가   (기존 대시보드와 같은 계산, 원가가 저장된 날만)
//  - app.js 의 dashView 를 감싸서 [요약 | 상세] 탭을 붙입니다.  주소: #/sales-dash?tab=detail
// index.html 의 app.js 아래에 <script src="dash-detail.js"></script>
// =====================================================================
(() => {
  "use strict";
  const NF = new Intl.NumberFormat("ko-KR"), DAY = 864e5, pad = n => String(n).padStart(2, "0"), DOW = "일월화수목금토";
  const H = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const won = n => NF.format(Math.round(n)) + "원";
  const cp = n => { const a = Math.abs(n); return (n < 0 ? "-" : "") + (a >= 1e8 ? (a / 1e8).toFixed(1) + "억" : a >= 1e4 ? NF.format(Math.round(a / 1e4)) + "만" : NF.format(Math.round(a))); };
  const toMs = k => Date.UTC(+k.slice(0, 4), +k.slice(4, 6) - 1, +k.slice(6, 8));
  const ymd = ms => { const d = new Date(ms); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; };
  const md = ms => { const d = new Date(ms); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`; };
  const NOT_SALE = new Set(["00152", "01921", "02078", "02096"]);   // 택배비 품목 (dashboard.js 와 동일)
  const PAL = ["#4f46e5", "#12a150", "#e08a1e", "#0ea5b7", "#dc2626", "#8e5bd1", "#64748b", "#d946a8"];
  const MN = { s: "매출", p: "순수익", q: "판매 수량" };

  const CSS = `
.dd{--up:#dc2626;--dn:#2563eb;--gn:#12a150}
@media(prefers-color-scheme:dark){.dd{--up:#f87171;--dn:#60a5fa;--gn:#4ade80}}
.dd-tabs{display:flex;gap:4px;border-bottom:1px solid var(--line);margin:0 0 16px}
.dd-tabs a{padding:10px 18px;font-size:14.5px;font-weight:650;color:var(--mut);border-bottom:3px solid transparent;margin-bottom:-1px;text-decoration:none}
.dd-tabs a:hover{color:var(--tx)}.dd-tabs a.on{color:var(--pri);border-color:var(--pri)}
.dd .row{display:flex;gap:10px;align-items:center;flex-wrap:wrap}.dd .lab{font-size:12.5px;color:var(--mut);width:48px;flex:none;font-weight:600}
.dd-f{display:grid;gap:12px}
.dd-chip{border:1px solid var(--line);background:var(--card);color:var(--tx);border-radius:999px;padding:4px 12px;font-size:13px;cursor:pointer;display:inline-flex;gap:6px;align-items:center;height:auto;min-height:0;box-shadow:none}
.dd-chip i{width:9px;height:9px;border-radius:50%;display:inline-block}
.dd-chip.on{background:var(--pri2);border-color:var(--pri);color:var(--pri);font-weight:650}.dd-chip.off{opacity:.5}
.dd-seg{display:inline-flex;border:1px solid var(--line);border-radius:9px;overflow:hidden}
.dd-seg button{border:0;border-radius:0;background:var(--card);color:var(--tx);padding:0 13px;height:32px;font-size:13px;cursor:pointer;box-shadow:none}
.dd-seg button.on{background:var(--pri);color:#fff;font-weight:650}
.dd input[type=date]{min-height:32px;height:32px;padding:0 8px;font-size:13px}
.dd-lnk{background:none;border:0;color:var(--pri);font-size:12.5px;padding:2px 6px;height:auto;cursor:pointer;box-shadow:none}
.dd-chk{display:inline-flex;gap:6px;align-items:center;font-size:13px;color:var(--tx);font-weight:400;cursor:pointer}.dd-chk input{margin:0;min-height:0;display:inline-block}
.dd-hint{font-size:12.5px;color:var(--mut)}
.dd-tiles{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin-bottom:16px}
@media(max-width:900px){.dd-tiles{grid-template-columns:repeat(2,minmax(0,1fr))}.dd-g2{grid-template-columns:minmax(0,1fr)!important}}
.dd-tile{background:var(--card);border:1px solid var(--line);border-radius:var(--r);padding:13px 16px;box-shadow:var(--sh)}
.dd-tile.pf{border-color:var(--gn)}.dd-tile .l{font-size:12.5px;color:var(--mut)}.dd-tile .v{font-size:22px;font-weight:700;margin:2px 0;font-variant-numeric:tabular-nums}.dd-tile.pf .v{color:var(--gn)}
.dl{font-size:12.5px;font-weight:650}.dl.up{color:var(--up)}.dl.dn{color:var(--dn)}.dl small{color:var(--mut);font-weight:400}
.dd-g2{display:grid;grid-template-columns:minmax(0,1.6fr) minmax(0,1fr);gap:16px}
.dd h3{margin:0 0 2px;font-size:15.5px}.dd-sub{font-size:12.5px;color:var(--mut);margin-bottom:10px}
.dd svg text{font-size:11px;fill:var(--mut)}.dd svg .gl{stroke:var(--line2)}.dd svg .pv{fill:none;stroke:var(--mut2);stroke-width:2;stroke-dasharray:5 4}
.dd-sh{display:grid;grid-template-columns:84px minmax(60px,1fr) auto;gap:8px;align-items:center;margin:7px 0;font-size:13px}
.dd-sh.clk{cursor:pointer}.dd-sh .t{height:12px;background:var(--line2);border-radius:6px;overflow:hidden}.dd-sh .t>div{height:100%}.dd-sh .r{text-align:right;font-variant-numeric:tabular-nums}
.dd table{width:100%;border-collapse:collapse}.dd th{cursor:pointer;user-select:none;text-align:right}.dd th:nth-child(-n+2),.dd td:nth-child(-n+2){text-align:left}
.dd th.s{color:var(--pri)}.dd td{text-align:right;font-variant-numeric:tabular-nums;height:46px}.dd td:first-child{color:var(--mut);width:34px}.dd td.nm{max-width:300px}
.dd tr.r{cursor:pointer}.dd tr.r:hover td,.dd tr.r.sel td{background:var(--pri2)}
.dd-pill{font-size:11px;padding:1px 7px;border-radius:999px;font-weight:650;margin-left:4px}.dd-pill.hot{background:#fdecea;color:#dc2626}.dd-pill.cold{background:#e0ecff;color:#2563eb}.dd-pill.new{background:#e5f6ec;color:#12a150}
.dd-bar{display:block;height:5px;border-radius:3px;background:var(--pri);opacity:.65;margin-top:3px;margin-left:auto}
.dd-drill{border:2px solid var(--pri)}
.dd-tip{position:fixed;z-index:80;background:var(--card);color:var(--tx);border:1px solid var(--line);border-radius:10px;padding:8px 11px;font-size:12.5px;box-shadow:0 6px 18px rgba(0,0,0,.16);pointer-events:none;min-width:150px;display:none}
.dd-tip b{display:block;font-size:14px;margin-bottom:3px}.dd-tip .r{display:flex;justify-content:space-between;gap:14px;color:var(--mut)}.dd-tip .r span:last-child{color:var(--tx)}
.dd-more{display:block;margin:10px auto 0}
`;
  const injectCss = () => { if (!document.getElementById("dd-css")) { const s = document.createElement("style"); s.id = "dd-css"; s.textContent = CSS; document.head.append(s); } };

  // ---------- 데이터 ----------
  const S = { sig: "", shops: null, from: 0, to: 0, unit: "d", met: "s", cmp: true, stk: false, sort: "s", dir: -1, q: "", flt: "all", sel: null, limit: 30 };
  let M = null, TIP = { main: [], drill: [] }, ROOT = null, tipEl = null;

  function build(rows, rates, weekStart, feeIn) {
    const noFee = new Set(feeIn || []);
    const byDay = new Map(), total = new Map();
    for (const r of rows || []) {
      const s = r.v && r.v[0]; if (!s || !Array.isArray(s.sales)) continue;
      const ms = toMs(String(r.k)); if (isNaN(ms)) continue;
      const hasCost = s.sales.some(x => x.length > 5), p = [], t = [];
      for (const [sh, code, name, q, a, c, u] of s.sales) {
        if (NOT_SALE.has(code) || /^택배비/.test(name)) continue;
        p.push({ s: sh, c: String(code), n: String(name), q: +q || 0, a: +a || 0, k: +c || 0, u: !!u }); total.set(sh, (total.get(sh) || 0) + (+a || 0));
      }
      for (const [sh, n, a, c] of s.ship || []) { t.push({ s: sh, n: +n || 0, a: +a || 0, k: +c || 0 }); total.set(sh, (total.get(sh) || 0) + (+a || 0)); }
      byDay.set(ms, { p, t, hasCost });
    }
    const days = [...byDay.keys()].sort((a, b) => a - b);
    const shops = [...total.keys()].sort((a, b) => total.get(b) - total.get(a));
    return { noFee, byDay, min: days[0], max: days[days.length - 1], shops, weekStart, rates: rates || {},
      color: s => PAL[shops.indexOf(s)] || "#64748b", rate: s => Number(rates && rates[s]) || 0 };
  }
  // 기간 합계 — code 를 주면 그 상품만
  function tot(a, b, shops, code) {
    const r = { amt: 0, ship: 0, shipN: 0, qty: 0, pf: 0, g: 0, n: 0, pn: 0, unk: 0, norate: new Set() };
    for (let ms = a; ms <= b; ms += DAY) {
      const d = M.byDay.get(ms); if (!d) continue; r.n++; if (d.hasCost) r.pn++;
      for (const x of d.p) {
        if (!shops.has(x.s) || (code && x.c !== code)) continue;
        r.amt += x.a; r.qty += x.q; if (x.a && !M.rate(x.s) && !M.noFee.has(x.s)) r.norate.add(x.s);
        if (d.hasCost) { r.g += x.a; r.pf += x.a * (1 - M.rate(x.s) / 100) - x.k; if (x.u) r.unk += x.a; }
      }
      if (!code) for (const x of d.t) {
        if (!shops.has(x.s)) continue; r.ship += x.a; r.shipN += x.n;
        if (d.hasCost) { r.g += x.a; r.pf += x.a * (1 - M.rate(x.s) / 100) - x.k; }
      }
    }
    r.pf = Math.round(r.pf); r.sales = r.amt + r.ship; return r;
  }
  const mval = (r, code) => S.met === "s" ? (code ? r.amt : r.sales) : S.met === "p" ? r.pf : r.qty;
  const fmtV = v => S.met === "q" ? NF.format(v) + "개" : cp(v) + "원";

  // ---------- 기간 쪼개기 ----------
  const startOfWeek = ms => ms - ((new Date(ms).getUTCDay() - M.weekStart + 7) % 7) * DAY;
  function buckets(a, b) {
    const out = [];
    if (S.unit === "d") for (let x = a; x <= b; x += DAY) out.push({ x, y: x });
    else if (S.unit === "w") { for (let x = a; x <= b;) { const w = startOfWeek(x), y = Math.min(b, w + 6 * DAY); out.push({ x, y, part: y - x < 6 * DAY }); x = y + DAY; } }
    else for (let x = a; x <= b;) { const d = new Date(x), e = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0), y = Math.min(b, e); out.push({ x, y, part: !(d.getUTCDate() === 1 && y === e) }); x = y + DAY; }
    return out;
  }
  const blabel = bk => S.unit === "d" ? `${md(bk.x)}(${DOW[new Date(bk.x).getUTCDay()]})` : S.unit === "w" ? `${md(bk.x)}~${md(bk.y)}` : `${new Date(bk.x).getUTCFullYear() % 100}.${pad(new Date(bk.x).getUTCMonth() + 1)}월`;
  const bshort = bk => S.unit === "d" ? md(bk.x) : S.unit === "w" ? md(bk.x) : `${new Date(bk.x).getUTCMonth() + 1}월`;

  // ---------- SVG 차트 ----------
  const niceStep = raw => { const p = 10 ** Math.floor(Math.log10(raw || 1)), m = raw / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p; };
  function chart(id, bs, pbs, shopsSel, code, h) {
    const W = 760, L = 54, R = 10, T = 14, B = 26, iw = W - L - R, ih = h - T - B, n = bs.length;
    const stack = S.stk && !code && shopsSel.size > 1 ? [...shopsSel] : null;
    const cur = bs.map(bk => tot(bk.x, bk.y, shopsSel, code)), prv = pbs ? pbs.map(bk => tot(bk.x, bk.y, shopsSel, code)) : null;
    const per = stack ? bs.map(bk => stack.map(s => mval(tot(bk.x, bk.y, new Set([s]), code), code))) : null;
    const vals = cur.map(r => mval(r, code)), pv = prv ? prv.map(r => mval(r, code)) : [];
    let mx = Math.max(0, ...vals, ...pv), mn = Math.min(0, ...vals, ...pv); if (mx === mn) mx = mn + 1;
    const st = niceStep((mx - mn) / 4); mx = Math.ceil(mx / st) * st; mn = Math.floor(mn / st) * st;
    const yOf = v => T + ih * (1 - (v - mn) / (mx - mn)), y0 = yOf(0), bw = iw / n, g = n > 45 ? 0 : 1.5;
    let s = `<svg viewBox="0 0 ${W} ${h}" width="100%" role="img" aria-label="${H(MN[S.met])} 흐름 차트">`;
    for (let v = mn; v <= mx + st / 2; v += st) s += `<line class="gl" x1="${L}" x2="${W - R}" y1="${yOf(v)}" y2="${yOf(v)}"/><text x="${L - 6}" y="${yOf(v) + 4}" text-anchor="end">${cp(v)}</text>`;
    const tips = [], every = Math.max(1, Math.ceil(n / 12));
    bs.forEach((bk, i) => {
      const x = L + i * bw + g, w = Math.max(1, bw - g * 2), op = bk.part ? .4 : .88;
      if (stack) { let top = y0; stack.forEach((sn, k) => { const v = Math.max(0, per[i][k]), hh = y0 - yOf(v); s += `<rect x="${x}" y="${top - hh}" width="${w}" height="${hh}" fill="${M.color(sn)}" opacity="${op}"/>`; top -= hh; }); }
      else { const v = vals[i], yy = yOf(v); s += `<rect x="${x}" y="${Math.min(yy, y0)}" width="${w}" height="${Math.max(1, Math.abs(y0 - yy))}" rx="${bw > 9 ? 3 : 0}" style="fill:var(--pri)" opacity="${op}"/>`; }
      if (i % every === 0) s += `<text x="${x + w / 2}" y="${h - 8}" text-anchor="middle">${H(bshort(bk))}</text>`;
      s += `<rect class="dd-hit" data-c="${id}" data-i="${i}" x="${L + i * bw}" y="${T}" width="${bw}" height="${ih}" fill="transparent"/>`;
      const r = cur[i]; let t = `<b>${H(blabel(bk))}</b><div class="r"><span>${MN[S.met]}</span><span>${fmtV(vals[i])}</span></div>`;
      if (bk.part) t += `<div class="r"><span>※ ${Math.round((bk.y - bk.x) / DAY) + 1}일치만 포함</span><span></span></div>`;
      if (S.met === "p" && r.n && !r.pn) t += `<div class="r"><span>원가 미저장</span><span>순수익 제외</span></div>`;
      if (prv) t += `<div class="r"><span>직전 기간</span><span>${fmtV(pv[i])}</span></div>`;
      if (stack) stack.forEach((sn, k) => { t += `<div class="r"><span><i style="color:${M.color(sn)}">●</i> ${H(sn)}</span><span>${fmtV(per[i][k])}</span></div>`; });
      tips.push(t);
    });
    if (prv) s += `<polyline class="pv" points="${pv.map((v, i) => `${L + i * bw + bw / 2},${yOf(v)}`).join(" ")}"/>`;
    TIP[id] = tips; return s + "</svg>";
  }
  const spark = (vals, up) => { const w = 90, h = 26, mx = Math.max(1, ...vals), mn = Math.min(0, ...vals); if (vals.length < 2) return ""; return `<svg width="${w}" height="${h}"><polyline fill="none" stroke="${up ? "var(--up)" : "var(--dn)"}" stroke-width="1.8" points="${vals.map((v, i) => `${(i * w / (vals.length - 1)).toFixed(1)},${(h - 2 - (h - 4) * (v - mn) / (mx - mn || 1)).toFixed(1)}`).join(" ")}"/></svg>`; };
  const dlt = (c, p) => p > 0 ? `<span class="dl ${c >= p ? "up" : "dn"}">${c >= p ? "▲" : "▼"} ${Math.abs((c - p) / p * 100).toFixed(1)}% <small>직전 기간 대비</small></span>` : `<span class="dl"><small>직전 기간 데이터 없음</small></span>`;

  // ---------- 화면 ----------
  function paint() {
    const R = ROOT; if (!R) return;
    const shopsSel = S.shops, a = S.from, b = S.to, len = Math.round((b - a) / DAY) + 1, pa = a - len * DAY, pe = a - DAY;
    const hasPrev = pe >= M.min;
    const cur = tot(a, b, shopsSel), prv = hasPrev ? tot(pa, pe, shopsSel) : null;
    const cmp = S.cmp && hasPrev;
    const margin = r => r.g > 0 ? r.pf / r.g * 100 : 0;
    const noCost = cur.pn === 0, partialCost = cur.pn > 0 && cur.pn < cur.n;
    const bs = buckets(a, b), pbs = cmp ? bs.map(k => ({ x: k.x - len * DAY, y: k.y - len * DAY })) : null;
    const tile = (cls, l, v, d, n) => `<div class="dd-tile ${cls}"><div class="l">${l}</div><div class="v">${v}</div>${d || ""}<div class="dd-hint">${n || "&nbsp;"}</div></div>`;
    const noteP = [];
    if (cur.norate.size) noteP.push(`수수료율 없는 쇼핑몰(${[...cur.norate].map(H).join(", ")})은 수수료 0%로 계산`);
    if (cur.unk > 0) noteP.push(`입고단가 없는 품목 매출 ${won(cur.unk)} 포함`);
    const dks = []; for (let ms = a; ms <= b; ms += DAY) dks.push(new Date(ms).toISOString().slice(0, 10).replace(/-/g, ""));
    const shipLine = !noCost && M.shipNote && [...shopsSel].some(s => /스마트스토어|N배송/.test(s)) ? M.shipNote(dks) : "";   // N배송 택배비 원가 기준
    const tiles = `<div class="dd-tiles">
      ${tile("", "기간 매출 (택배비 포함)", won(cur.sales), cmp ? dlt(cur.sales, prv.sales) : "", `일평균 ${won(cur.n ? cur.sales / cur.n : 0)} · 택배비 ${won(cur.ship)} 포함`)}
      ${tile("pf", "순수익", noCost ? "원가 미저장" : won(cur.pf), !noCost && cmp && prv.pn ? dlt(cur.pf, prv.pf) : "", noCost ? "정산 파일을 다시 변환하면 계산돼요" : (partialCost ? `원가 저장된 ${cur.pn}/${cur.n}일만 집계` : "수수료·원가 차감 후") + (noteP.length ? " · " + noteP.join(" · ") : ""))}
      ${tile("", "마진율", noCost ? "–" : margin(cur).toFixed(1) + "%", !noCost && cmp && prv.pn ? `<span class="dl ${margin(cur) >= margin(prv) ? "up" : "dn"}">${margin(cur) >= margin(prv) ? "▲" : "▼"} ${Math.abs(margin(cur) - margin(prv)).toFixed(1)}%p <small>직전 기간 대비</small></span>` : "", "순수익 ÷ 매출")}
      ${tile("", "판매 수량", NF.format(cur.qty) + "개", cmp ? dlt(cur.qty, prv.qty) : "", noCost || !cur.qty ? "" : `개당 순수익 ${won(cur.pf / cur.qty)}`)}
    </div>${shipLine ? `<div class="dd-hint" id="dd-ship" style="margin:-4px 2px 14px">※ ${H(shipLine)}</div>` : ""}`;

    // 쇼핑몰 비중
    const per = M.shops.map(s => { const set = new Set([s]), c = tot(a, b, set), p = hasPrev ? tot(pa, pe, set) : null; return { s, c, p }; }).filter(x => x.c.sales > 0 || shopsSel.has(x.s));
    const sumS = Math.max(1, per.reduce((t, x) => t + (shopsSel.has(x.s) ? x.c.sales : 0), 0));
    per.sort((x, y) => y.c.sales - x.c.sales);
    const shareH = per.map(x => `<div class="dd-sh clk" data-act="only" data-s="${H(x.s)}" style="${shopsSel.has(x.s) ? "" : "opacity:.4"}"><b>${H(x.s)}</b><div class="t"><div style="width:${shopsSel.has(x.s) ? x.c.sales / sumS * 100 : 0}%;background:${M.color(x.s)}"></div></div><span class="r">${shopsSel.has(x.s) ? (x.c.sales / sumS * 100).toFixed(1) + "%" : "–"} <small class="dd-hint">· ${x.c.pn ? `순수익 ${cp(x.c.pf)}원 (${x.c.g ? (x.c.pf / x.c.g * 100).toFixed(0) : 0}%)` : "원가 미저장"}</small>${x.p && x.p.sales ? ` <span class="dl ${x.c.sales >= x.p.sales ? "up" : "dn"}">${x.c.sales >= x.p.sales ? "▲" : "▼"}${Math.abs((x.c.sales - x.p.sales) / x.p.sales * 100).toFixed(0)}%</span>` : ""}</span></div>`).join("");

    // 요일별 평균
    const dw = Array(7).fill(0), dc = Array(7).fill(0);
    for (let ms = a; ms <= b; ms += DAY) { if (!M.byDay.has(ms)) continue; const d = new Date(ms).getUTCDay(); dw[d] += mval(tot(ms, ms, shopsSel)); dc[d]++; }
    const av = dw.map((v, i) => dc[i] ? v / dc[i] : 0), amx = Math.max(1, ...av);
    const dowH = [1, 2, 3, 4, 5, 6, 0].map(i => `<div class="dd-sh" style="grid-template-columns:24px minmax(60px,1fr) auto"><b>${DOW[i]}</b><div class="t"><div style="width:${Math.max(0, av[i]) / amx * 100}%;background:${av[i] === amx ? "var(--pri)" : "var(--mut2)"}"></div></div><span class="r">${dc[i] ? fmtV(av[i]) : "–"}</span></div>`).join("");

    const empty = !shopsSel.size ? `<div class="card dd-hint">쇼핑몰을 하나 이상 선택해 주세요.</div>` : "";
    R.innerHTML = `
<div class="card dd-f">
 <div class="row"><span class="lab">쇼핑몰</span>${M.shops.map(s => `<button type="button" class="dd-chip ${shopsSel.has(s) ? "on" : "off"}" data-act="shop" data-s="${H(s)}"><i style="background:${M.color(s)}"></i>${H(s)}</button>`).join("")}<button type="button" class="dd-lnk" data-act="all">전체</button><button type="button" class="dd-lnk" data-act="none">모두 해제</button></div>
 <div class="row"><span class="lab">기간</span><span class="dd-seg">${[["7", "7일"], ["30", "30일"], ["90", "90일"], ["m", "이번 달"], ["all", "전체"]].map(([v, l]) => `<button type="button" data-act="pre" data-v="${v}">${l}</button>`).join("")}</span>
   <input type="date" id="dd-f" value="${ymd(a)}" min="${ymd(M.min)}" max="${ymd(M.max)}"> ~ <input type="date" id="dd-t" value="${ymd(b)}" min="${ymd(M.min)}" max="${ymd(M.max)}">
   <label class="dd-chk"><input type="checkbox" id="dd-cmp" ${S.cmp ? "checked" : ""}> 직전 같은 기간과 비교</label></div>
 <div class="row"><span class="lab">보기</span><span class="dd-seg">${[["d", "일별"], ["w", "주별"], ["m", "월별"]].map(([v, l]) => `<button type="button" class="${S.unit === v ? "on" : ""}" data-act="unit" data-v="${v}">${l}</button>`).join("")}</span>
   <span class="dd-seg">${[["s", "매출"], ["p", "순수익"], ["q", "판매 수량"]].map(([v, l]) => `<button type="button" class="${S.met === v ? "on" : ""}" data-act="met" data-v="${v}">${l}</button>`).join("")}</span>
   <label class="dd-chk"><input type="checkbox" id="dd-stk" ${S.stk ? "checked" : ""}> 쇼핑몰별로 쌓아서 보기</label></div>
</div>
${empty}
${shopsSel.size ? `${tiles}
<div class="card"><h3>${MN[S.met]} 흐름</h3><div class="dd-sub">${ymd(a)} ~ ${ymd(b)} · ${{ d: "일별", w: "주별", m: "월별" }[S.unit]} · ${cur.n}/${len}일 집계${cmp ? " · 점선은 직전 같은 기간" : ""}${S.stk && shopsSel.size > 1 ? " · 색은 쇼핑몰" : ""}</div>${cur.n ? chart("main", bs, pbs, shopsSel, null, 250) : `<div class="dd-hint" style="padding:24px 0">이 기간에는 저장된 집계가 없어요.</div>`}</div>
<div class="dd-g2"><div class="card"><h3>쇼핑몰별 비중</h3><div class="dd-sub">매출 기준 · 줄을 누르면 그 쇼핑몰만 보기</div>${shareH}</div>
 <div class="card"><h3>요일별 평균</h3><div class="dd-sub">${MN[S.met]} · 집계된 날 기준 평균</div>${dowH}</div></div>
<div class="card"><div class="row" style="justify-content:space-between"><div><h3>상품별 판매 현황</h3><div class="dd-sub" style="margin:0">제목을 누르면 정렬 · 행을 누르면 상품 상세 흐름이 아래에 열려요 (택배비 제외)</div></div>
 <span class="row"><input id="dd-q" placeholder="상품명·코드 검색" value="${H(S.q)}" style="width:200px"><span class="dd-seg">${[["all", "전체"], ["hot", "급상승"], ["cold", "급하락"]].map(([v, l]) => `<button type="button" class="${S.flt === v ? "on" : ""}" data-act="flt" data-v="${v}">${l}</button>`).join("")}</span></span></div><div id="dd-prod" style="margin-top:8px;overflow-x:auto"></div></div>
<div id="dd-drill"></div>` : ""}`;
    R.querySelectorAll('[data-act=pre]').forEach(x => x.classList.toggle("on", x.dataset.v === S.pre));
    if (shopsSel.size) { products(a, b, pa, pe, bs, hasPrev); drill(a, b, bs, pbs); }
  }

  function products(a, b, pa, pe, bs, hasPrev) {
    const set = S.shops, idx = new Map(); bs.forEach((k, i) => { for (let ms = k.x; ms <= k.y; ms += DAY) idx.set(ms, i); });
    const P = new Map(), get = c => { let r = P.get(c); if (!r) P.set(c, r = { c, n: "", q: 0, s: 0, p: 0, g: 0, ps: 0, tr: Array(bs.length).fill(0) }); return r; };
    for (let ms = a; ms <= b; ms += DAY) {
      const d = M.byDay.get(ms); if (!d) continue;
      for (const x of d.p) {
        if (!set.has(x.s)) continue; const r = get(x.c); r.n = x.n; r.q += x.q; r.s += x.a;
        let pf = 0; if (d.hasCost) { r.g += x.a; pf = x.a * (1 - M.rate(x.s) / 100) - x.k; r.p += pf; }
        r.tr[idx.get(ms)] += S.met === "s" ? x.a : S.met === "p" ? pf : x.q;
      }
    }
    if (hasPrev) for (let ms = pa; ms <= pe; ms += DAY) { const d = M.byDay.get(ms); if (!d) continue; for (const x of d.p) if (set.has(x.s)) get(x.c).ps += x.a; }
    let rows = [...P.values()].filter(r => r.s || r.ps), totS = Math.max(1, rows.reduce((t, r) => t + r.s, 0));
    for (const r of rows) {
      r.mg = r.g ? r.p / r.g * 100 : 0; r.ch = r.ps ? (r.s - r.ps) / r.ps : (r.s ? 9 : 0);
      const big = Math.max(r.s, r.ps) >= totS * .01; r.st = !hasPrev ? "" : r.ps === 0 && r.s > 0 ? "new" : big && r.ch > .25 ? "hot" : big && r.ch < -.25 ? "cold" : "";
    }
    const dir = S.dir; rows.sort((x, y) => S.sort === "n" ? x.n.localeCompare(y.n) * -dir : (y[S.sort] - x[S.sort]) * (dir === -1 ? 1 : -1));
    const L = rows.filter(r => (!S.q || (r.n + " " + r.c).toLowerCase().includes(S.q.toLowerCase())) && (S.flt === "all" || r.st === S.flt));
    const shown = L.slice(0, S.limit), maxS = Math.max(1, ...shown.map(r => r.s));
    const th = (k, t) => `<th data-act="sort" data-k="${k}" class="${S.sort === k ? "s" : ""}">${t}${S.sort === k ? (S.dir < 0 ? " ▼" : " ▲") : ""}</th>`;
    const noCostAll = rows.every(r => !r.g);
    document.getElementById("dd-prod").innerHTML = `<table><thead><tr><th style="cursor:default">#</th>${th("n", "상품")}${th("q", "수량")}${th("s", "매출")}${th("p", "순수익")}${th("mg", "마진")}${th("ch", "매출 직전 대비")}<th style="cursor:default">흐름</th></tr></thead><tbody>`
      + shown.map((r, i) => `<tr class="r ${S.sel === r.c ? "sel" : ""}" data-act="prod" data-c="${H(r.c)}"><td>${i + 1}</td><td class="nm" title="${H(r.n)}"><b>${H(r.n)}</b> <span class="dd-hint">${H(r.c)}</span>${r.st === "hot" ? '<span class="dd-pill hot">급상승</span>' : r.st === "cold" ? '<span class="dd-pill cold">급하락</span>' : r.st === "new" ? '<span class="dd-pill new">신규</span>' : ""}</td><td>${NF.format(r.q)}</td><td>${won(r.s)}<span class="dd-bar" style="width:${Math.max(2, r.s / maxS * 90)}px"></span></td><td>${r.g ? `<b style="color:var(--gn)">${won(r.p)}</b>` : "–"}</td><td>${r.g ? r.mg.toFixed(1) + "%" : "–"}</td><td class="dl ${r.ch >= 0 ? "up" : "dn"}">${!hasPrev ? "–" : r.st === "new" ? "신규" : (r.ch >= 0 ? "▲ " : "▼ ") + Math.abs(r.ch * 100).toFixed(0) + "%"}</td><td>${spark(r.tr, r.ch >= 0)}</td></tr>`).join("")
      + `</tbody></table>${L.length ? "" : '<div class="dd-hint" style="padding:16px">조건에 맞는 상품이 없어요.</div>'}${noCostAll && rows.length ? '<div class="dd-hint" style="padding:8px 4px">이 기간은 원가가 저장되지 않아 순수익·마진을 표시하지 않아요.</div>' : ""}${L.length > shown.length ? `<button type="button" class="btn ghost dd-more" data-act="more">더 보기 (${L.length - shown.length}개 남음)</button>` : ""}`;
  }

  function drill(a, b, bs, pbs) {
    const el = document.getElementById("dd-drill"); if (!el) return; if (!S.sel) { el.innerHTML = ""; return; }
    const code = S.sel, set = S.shops, r = tot(a, b, set, code);
    if (!r.qty && !r.amt) { el.innerHTML = ""; return; }
    let name = code; for (let ms = b; ms >= a; ms -= DAY) { const d = M.byDay.get(ms); const x = d && d.p.find(y => y.c === code); if (x) { name = x.n; break; } }
    const cs = bs.map(k => ({ k, r: tot(k.x, k.y, set, code) })), best = cs.reduce((m, x) => mval(x.r, code) > mval(m.r, code) ? x : m, cs[0]);
    const per = M.shops.filter(s => set.has(s)).map(s => ({ s, q: tot(a, b, new Set([s]), code).qty })).filter(x => x.q), tq = Math.max(1, r.qty);
    const unitName = { d: "날", w: "주", m: "달" }[S.unit];
    el.innerHTML = `<div class="card dd-drill"><div class="row" style="justify-content:space-between"><div><h3>🔎 ${H(name)} <span class="dd-hint">${H(code)}</span></h3><div class="dd-sub">이 상품만 따로 본 흐름 (위 쇼핑몰·기간 필터 그대로)</div></div><button type="button" class="dd-lnk" data-act="close">닫기 ✕</button></div>
 <div class="dd-tiles" style="margin-bottom:10px">
  <div class="dd-tile"><div class="l">매출</div><div class="v">${won(r.amt)}</div><div class="dd-hint">&nbsp;</div></div>
  <div class="dd-tile pf"><div class="l">순수익</div><div class="v">${r.g ? won(r.pf) : "원가 미저장"}</div><div class="dd-hint">${r.g ? `마진 ${(r.pf / r.g * 100).toFixed(1)}%` : "&nbsp;"}</div></div>
  <div class="dd-tile"><div class="l">판매 수량</div><div class="v">${NF.format(r.qty)}개</div><div class="dd-hint">개당 매출 ${won(r.qty ? r.amt / r.qty : 0)}</div></div>
  <div class="dd-tile"><div class="l">가장 많은 ${unitName}</div><div class="v" style="font-size:17px">${H(blabel(best.k))}</div><div class="dd-hint">${fmtV(mval(best.r, code))}</div></div></div>
 ${chart("drill", bs, S.cmp ? pbs : null, set, code, 200)}
 <div class="dd-sub" style="margin-top:10px">쇼핑몰별 판매 수량</div>${per.map(x => `<div class="dd-sh"><b>${H(x.s)}</b><div class="t"><div style="width:${x.q / tq * 100}%;background:${M.color(x.s)}"></div></div><span class="r">${NF.format(x.q)}개 (${(x.q / tq * 100).toFixed(0)}%)</span></div>`).join("")}</div>`;
  }

  // ---------- 이벤트 ----------
  function preset(v) {
    S.pre = v; S.to = M.max;
    if (v === "all") S.from = M.min; else if (v === "m") { const d = new Date(M.max); S.from = Math.max(M.min, Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)); }
    else S.from = Math.max(M.min, M.max - (+v - 1) * DAY);
  }
  function bind(R) {
    R.addEventListener("click", e => {
      const t = e.target.closest("[data-act]"); if (!t) return; const v = t.dataset.v, act = t.dataset.act;
      if (act === "shop") { const s = t.dataset.s; S.shops.has(s) ? S.shops.delete(s) : S.shops.add(s); }
      else if (act === "all") S.shops = new Set(M.shops); else if (act === "none") S.shops = new Set();
      else if (act === "only") { const s = t.dataset.s; S.shops = (S.shops.size === 1 && S.shops.has(s)) ? new Set(M.shops) : new Set([s]); }
      else if (act === "pre") preset(v); else if (act === "unit") S.unit = v; else if (act === "met") S.met = v;
      else if (act === "flt") { S.flt = v; S.limit = 30; }
      else if (act === "sort") { const k = t.dataset.k; S.dir = S.sort === k ? -S.dir : -1; S.sort = k; }
      else if (act === "prod") { S.sel = S.sel === t.dataset.c ? null : t.dataset.c; paint(); if (S.sel) { const d = document.getElementById("dd-drill"); d && d.scrollIntoView({ behavior: "smooth", block: "nearest" }); } return; }
      else if (act === "close") S.sel = null; else if (act === "more") S.limit += 30;
      paint();
    });
    R.addEventListener("change", e => {
      const t = e.target;
      if (t.id === "dd-f" || t.id === "dd-t") {
        const ms = Date.parse(t.value + "T00:00:00Z"); if (isNaN(ms)) return; S.pre = "";
        if (t.id === "dd-f") S.from = Math.min(Math.max(ms, M.min), S.to); else S.to = Math.max(Math.min(ms, M.max), S.from);
      } else if (t.id === "dd-cmp") S.cmp = t.checked; else if (t.id === "dd-stk") S.stk = t.checked; else return;
      paint();
    });
    R.addEventListener("input", e => { if (e.target.id !== "dd-q") return; S.q = e.target.value; S.limit = 30; const a = S.from, b = S.to, len = Math.round((b - a) / DAY) + 1; products(a, b, a - len * DAY, a - DAY, buckets(a, b), a - DAY >= M.min); });
    R.addEventListener("mousemove", e => {
      const t = e.target.closest && e.target.closest(".dd-hit"); if (!t) return hideTip();
      const h = (TIP[t.dataset.c] || [])[+t.dataset.i]; if (!h) return hideTip();
      if (!tipEl) { tipEl = document.createElement("div"); tipEl.className = "dd-tip"; document.body.append(tipEl); }
      tipEl.innerHTML = h; tipEl.style.display = "block";
      tipEl.style.left = Math.max(4, Math.min(innerWidth - tipEl.offsetWidth - 8, e.clientX + 14)) + "px"; tipEl.style.top = Math.min(innerHeight - tipEl.offsetHeight - 8, e.clientY + 14) + "px";
    });
    R.addEventListener("mouseleave", hideTip);
  }
  const hideTip = () => { if (tipEl) tipEl.style.display = "none"; };

  // ---------- 진입 ----------
  const tabsHtml = (p, on) => `<div class="dd-tabs dd"><a href="#/sales-dash" class="${on === "sum" ? "on" : ""}">요약</a><a href="#/sales-dash?tab=detail" class="${on === "detail" ? "on" : ""}">상세</a></div>`;
  async function mount(p, root) {
    injectCss(); ROOT = root; root.classList.add("dd");
    try {
      const { rows, feeIn, shipNote } = await loadSales(400), rates = await loadRates(p);
      if (ROOT !== root) return;   // 그 사이 다른 화면으로 이동
      M = build(rows, rates, p.weekStartDay ?? 5, feeIn); M.shipNote = shipNote;
      if (!M.byDay.size) { root.innerHTML = `<div class="card">저장된 집계가 없습니다.</div>`; return; }
      const sig = p.id + "|" + M.min + "|" + M.max + "|" + M.shops.join(",");
      if (S.sig !== sig) { Object.assign(S, { sig, shops: new Set(M.shops), sel: null, limit: 30, q: "", flt: "all" }); preset("30"); }
      else { S.shops = new Set([...S.shops].filter(s => M.shops.includes(s))); }
      if (!root._ddBound) { bind(root); root._ddBound = true; }
      paint();
    } catch (e) { root.textContent = "상세 화면을 불러오지 못했습니다: " + (e.message || e); }
  }

  const orig = window.dashView;
  window.dashView = function (p, focus) {
    if (!p || !p.dashboard) return orig.apply(this, arguments);
    const detail = /[?&]tab=detail/.test(location.hash);
    injectCss();
    if (!detail) {
      orig.apply(this, arguments);
      const d = document.getElementById("dash"); if (d) d.insertAdjacentHTML("beforebegin", tabsHtml(p, "sum"));
      return;
    }
    shell("sales-dash", `<div class="ph"><div><h1>매출 대시보드</h1></div><div class="act">${dashUploads()}</div></div>${tabsHtml(p, "detail")}<div id="dd-root"><div class="card mut">불러오는 중...</div></div>`);
    mount(p, document.getElementById("dd-root"));
  };
  window.DashDetail = { build };   // 테스트용
})();
