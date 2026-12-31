// =====================================================================
// 진석원 > 체험단 통합 관리   (#/util/trial · /sales · /items)
//  - 월간 계획 : 언제·어느 플랫폼·어떤 상품·몇 명 → 원가 + 택배비 + 플랫폼 이용료(1명당) 예산, 오늘 할 일(메뉴에 숫자·NEW, 처리해야 사라짐)
//  - 판매 변화 : 매출입력 때 저장되는 하루 집계(<프로그램>/sales)만 사용, 2027-01-01부터 품목 단위로 합산
//  - 품목 묶기 : 이카운트 품목코드의 모델명이 같으면 자동으로 한 품목, 길이 등은 직접 묶음
// 저장: lookup ns "trial/campaigns"(k=번호, v=[{...}]) · "trial/settings"(k=main, fees) · "trial/groups"(직접 묶은 품목) · "trial/split"(모델명 자동 묶음을 푼 것)
// index.html 에서 pa-reader.js · app.js 다음에 <script src="trial.js"></script>
// =====================================================================
(() => {
  const ROUTE = "util/trial", START = "2027-01-01", DAY = 864e5, SHIP_CODE = "01921";
  const H = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const won = n => Math.round(n).toLocaleString("ko-KR") + "원", nf = n => Math.round(n).toLocaleString("ko-KR");
  const num = v => Number(String(v ?? "").replace(/[^0-9.]/g, "")) || 0, blank = v => v === null || v === undefined || String(v).trim() === "";
  const el = id => document.getElementById(id);
  // ---------- 날짜 ("YYYY-MM-DD" 글자로 다룸) ----------
  const ms = d => Date.parse(d + "T00:00:00Z"), key = t => new Date(t).toISOString().slice(0, 10), add = (d, n) => key(ms(d) + n * DAY);
  const dow = d => new Date(ms(d)).getUTCDay(), md = d => `${+d.slice(5, 7)}/${+d.slice(8, 10)}`, mdw = d => `${md(d)}(${"일월화수목금토"[dow(d)]})`;
  const biz = (d, n) => { while (n > 0) { d = add(d, 1); if (dow(d) % 6) n--; } return d; };   // 주말을 뺀 n일 뒤
  const addMonth = (d, n) => { const t = +d.slice(0, 4) * 12 + (+d.slice(5, 7) - 1) + n, y = Math.floor(t / 12), m = t % 12, last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); return `${y}-${String(m + 1).padStart(2, "0")}-${String(Math.min(+d.slice(8, 10), last)).padStart(2, "0")}`; };
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const gap = (a, b) => Math.round((ms(b) - ms(a)) / DAY);

  // ---------- 상태 ----------
  const DEF = { ship: "", close: 5, pick: 1, send: 2, review: 14, analyze: 3, line: 15000, low: "5명", high: "2~3명", platforms: ["링블", "레뷰"], media: ["블로그", "인스타 릴스", "유튜브 쇼츠"] };
  let C = [], set = { ...DEF }, fees = {}, items = [], byCode = new Map(), master = new Map(), stock = new Map(), groups = [], split = new Set(), sales = null;
  let month = null, plat = "", later = "", busy = false, sCamp = "", sq = "", sPlat = "", sSort = "new", sOff = new Set(), sRange = "camp", gq = "", picked = new Set();
  const tab = () => (location.hash.split("/")[3] || "plan").split("?")[0];
  const say = (m, bad) => { const t = el("toast"); if (t) { t.innerHTML = m ? `<div class="toast ${bad ? "bad" : ""}">${H(m)}</div>` : ""; if (m) t.scrollIntoView({ block: "nearest" }); } };

  // ---------- 품목: SKU → 품목 ----------
  const base = n => String(n || "").replace(/\s*\([^)]*\)\s*$/, "").trim();                            // 끝의 (색상) 제거
  const bare = n => base(n).replace(/\d+(\.\d+)?\s*(cm|mm|m)(?![a-z0-9])/gi, "").replace(/\s+/g, " ").trim();   // 길이까지 제거
  function buildItems() {
    const m = new Map(), inG = new Map(); byCode = new Map();
    groups.forEach(g => g.keys.forEach(k => inG.set(k, g)));
    for (const [code, v] of master) {
      const model = String(v[2] || "").trim().toUpperCase(), unit = model && !split.has(model) ? "m:" + model : "c:" + code, g = inG.get(unit), id = g ? "g:" + g.id : unit;
      if (!m.has(id)) m.set(id, { id, name: g ? g.name : split.has(model) ? v[0] : base(v[0]), codes: [], units: new Set(), models: new Set(), group: g || null });
      const it = m.get(id); it.codes.push(code); it.units.add(unit); if (model) it.models.add(model); byCode.set(code, it);
    }
    items = [...m.values()];
  }
  const itemOf = c => byCode.get(c.code) || { id: "x:" + c.code, name: c.name, codes: [c.code], units: new Set(), models: new Set() };
  const nameOf = c => (byCode.get(c.code) || {}).name || c.name;
  const costOf = code => num((master.get(code) || [])[1]), stockOf = it => it.codes.some(c => stock.has(c)) ? it.codes.reduce((t, c) => t + (stock.get(c) || 0), 0) : null;
  const optOf = code => { const n = (master.get(code) || [code])[0], x = /\(([^)]*)\)\s*$/.exec(n), g = (byCode.get(code) || {}).group, l = g && /\d+(\.\d+)?\s*(cm|mm|m)(?![a-z0-9])/i.exec(n); return ((l ? l[0] + " " : "") + (x ? x[1] : l ? "" : n)).trim(); };
  const shipUnit = () => blank(set.ship) ? costOf(SHIP_CODE) || 3193 : num(set.ship);

  // ---------- 비용 · 단계 ----------
  const qtyOf = c => blank(c.qty) ? num(c.people) : num(c.qty);
  const money = c => { const q = qtyOf(c), p = num(c.people), cost = num(c.cost) * q, ship = num(c.ship) * q, fee = num(c.fee) * p; return { cost, ship, fee, total: cost + ship + fee, noFee: blank(c.fee) }; };
  const counts = c => !(c.stop && !c.done.send);                       // 중단했어도 이미 발송한 비용은 남김
  const monthOf = c => (c.send || "").slice(0, 7);
  const STEPS = [["apply", "모집 신청", "신청함"], ["pick", "리뷰어 선정", "선정함"], ["send", "상품 발송", "발송함"], ["review", "리뷰 확인", "확인함"], ["analyze", "성과 확인", "확인함"]];
  const ready = c => !!(c.apply && c.send && c.due && num(c.people) && c.platform && c.media);
  function nextStep(c) {
    if (c.stop || !ready(c)) return null;
    const s = STEPS.find(x => !c.done[x[0]]); if (!s) return null;
    return { key: s[0], label: s[1], btn: s[2], due: (c.later || {})[s[0]] || (s[0] === "review" ? c.due : s[0] === "analyze" ? addMonth(c.due, set.analyze) : c[s[0]]) };   // later: 확인만 미룬 날짜(리뷰 마감일은 그대로)
  }
  const todayList = () => { const T = today(); return C.map(c => ({ c, s: nextStep(c) })).filter(x => x.s && x.s.due <= T).sort((a, b) => a.s.due < b.s.due ? -1 : 1); };   // 오늘 + 지난 날짜에 처리하지 않은 일
  const autoDates = a => { const close = add(a, set.close), pick = biz(close, set.pick), send = biz(pick, set.send); return { close, pick, send, due: add(send, set.review) }; };

  // ---------- 불러오기 · 저장 ----------
  async function load() {
    const [c, s, ms_, g, sp] = await Promise.all([fetchNs("trial/campaigns"), fetchNs("trial/settings"), fetchNs("emp-ecount/master"), fetchNs("trial/groups"), fetchNs("trial/split")]);
    C = c.map(r => ({ done: {}, ...r.v[0], id: r.k }));
    const S = Object.fromEntries(s.map(r => [r.k, r.v[0]])); set = { ...DEF, ...(S.main || {}) }; fees = S.fees || {};
    master = new Map(ms_.map(r => [r.k, r.v])); groups = g.map(r => ({ id: r.k, ...r.v[0] })); split = new Set(sp.map(r => r.k));
    buildItems(); paintBadge();
    try {
      const m = new Map();
      for (let from = 0; ; from += 1000) { const { data, error } = await sb.from("stock_snapshot").select("barcode,stock").order("api_idx").range(from, from + 999); if (error) throw error; (data || []).forEach(r => { if (r.barcode) m.set(String(r.barcode).trim(), (m.get(String(r.barcode).trim()) || 0) + (r.stock || 0)); }); if (!data || data.length < 1000) break; }
      stock = m;
    } catch (e) { console.warn("체험단 재고", e); }
  }
  const put = async (ns, k, v) => { const { error } = await sb.from("lookup").upsert({ ns, k, v: [v] }); if (error) throw error; };
  const del = async (ns, k) => { const { error } = await sb.from("lookup").delete().eq("ns", ns).eq("k", k); if (error) throw error; };
  async function saveCamp(c) { const { id, ...v } = c; await put("trial/campaigns", id, v); const i = C.findIndex(x => x.id === id); if (i < 0) C.push(c); else C[i] = c; paintBadge(); }
  async function saveFee(c) { if (blank(c.fee) || !c.platform || !c.media) return; const k = c.platform + "|" + c.media; if (fees[k] === num(c.fee)) return; fees = { ...fees, [k]: num(c.fee) }; await put("trial/settings", "fees", fees); }

  // ---------- 화면 틀 ----------
  const CSS = `
.tr{display:flex;flex-direction:column;gap:16px}.tr .card{margin:0}
.tr-tabs{display:flex;gap:4px;border-bottom:1px solid var(--line);margin:-6px 0 16px;overflow-x:auto}.tr-tabs a{padding:10px 16px;font-weight:700;font-size:14.5px;color:var(--mut);text-decoration:none;border-bottom:3px solid transparent;white-space:nowrap}.tr-tabs a.on{color:var(--pri);border-color:var(--pri)}
.tr .n,.tr-dlg .n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.tr-mon{display:flex;gap:8px;align-items:center}.tr-mon strong{font-size:17px;min-width:104px;text-align:center}
.tr .btn.w,.tr-dlg .btn.w,.ph .btn.w{background:var(--card);color:var(--tx2);border-color:var(--line);box-shadow:none}
.tr-sum{display:flex;flex-wrap:wrap;gap:18px 28px;align-items:center}.tr-sum>div{flex:1 1 130px}.tr-sum>div:first-child{flex:1.6 1 230px}
.tr-sum small,.tr-k small{display:block;color:var(--mut);font-size:12.5px}.tr-sum b{display:block;font-size:21px;font-weight:800;letter-spacing:-.02em;font-variant-numeric:tabular-nums}.tr-sum .big{font-size:34px;line-height:1.2;color:var(--pri);letter-spacing:-.03em}
.tr h3{margin:0;font-size:16px}.tr-todo{display:grid;grid-template-columns:repeat(auto-fill,minmax(290px,1fr));gap:10px;margin-top:8px}
.tr-td{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:11px 13px;display:flex;gap:12px;align-items:center}.tr-td .d{font-weight:800;font-size:15px;min-width:44px;color:var(--tx2)}.tr-td .d.w{color:#b45309}.tr-td .d.l{color:var(--err)}.tr-td .x{flex:1;min-width:0}.tr-td .x b{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.tr-td small{color:var(--mut);font-size:12.5px}
.tr table{width:100%;border-collapse:separate;border-spacing:0}.tr th,.tr td{text-align:left;padding:11px 8px;border-bottom:1px solid var(--line2);vertical-align:middle;max-width:none}.tr thead th{color:var(--mut);font-size:12.5px;font-weight:600}.tr tfoot td{font-weight:700;border:0;background:var(--bg)}.tr tbody tr:last-child td{border-bottom-color:var(--line)}
.tr th.n{text-align:right}.tr-plan{min-width:960px;table-layout:fixed}.tr-plan tbody tr{cursor:pointer}.tr-plan tbody tr:hover td{background:var(--pri2)}.tr-plan td b.nm{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.tr-plan td small{color:var(--mut);font-size:12.5px}.tr-plan tr.stop{opacity:.5}
.tr-plan td.g{padding:0 8px}.tr-g{position:relative;height:62px}.tr-g i{position:absolute;top:0;bottom:0;background:var(--line2)}.tr-g i.now{width:2px;background:#ef4444}
.tr-g span{position:absolute;top:18px;height:26px;border-radius:6px;font-size:12px;font-weight:700;display:grid;place-items:center;white-space:nowrap;overflow:hidden;border-right:2px solid var(--card);box-sizing:border-box}
.tr .p1,.tr-lg .p1{background:#4f46e5;color:#fff}.tr .p2,.tr-lg .p2{background:#f59e0b;color:#3b2500}.tr .p3,.tr-lg .p3{background:#a7e3cf;color:#0b4a38}
.tr-ax{position:relative;height:18px}.tr-ax span{position:absolute;font-variant-numeric:tabular-nums}
.tr-lg{display:flex;flex-wrap:wrap;gap:14px;color:var(--mut);font-size:12.5px}.tr-lg i{display:inline-block;width:12px;height:12px;border-radius:3px;margin-right:6px;vertical-align:-1px}
.tr-hd{display:flex;flex-wrap:wrap;gap:10px;justify-content:space-between;align-items:center;margin-bottom:6px}
.tr-ch{display:flex;flex-wrap:wrap;gap:6px}.tr-ch button{background:var(--card);color:var(--tx2);border-color:var(--line);box-shadow:none}.tr-ch button.on{background:var(--pri);color:#fff;border-color:var(--pri)}.tr-ch button.off{opacity:.45;text-decoration:line-through}.tr-ch button i{width:12px;height:12px;border-radius:3px}
.tr-ks{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;margin:14px 0}.tr-k{background:var(--bg);border-radius:12px;padding:12px 16px}.tr-k b{font-size:23px;font-weight:800;letter-spacing:-.02em}.tr-k em{font-style:normal;font-size:16px;font-weight:800;margin-left:8px}
.tr-cw{display:flex;gap:8px}.tr-y{position:relative;width:30px;height:300px;margin-top:46px;color:var(--mut);font-size:12px}.tr-y span{position:absolute;right:0;transform:translateY(50%)}
.tr-c{position:relative;height:346px;flex:1;min-width:0}.tr-c .band{position:absolute;top:0;bottom:0;border-left:2px solid #0b8f68;background:rgba(16,185,129,.14)}.tr-c .band span{position:absolute;top:2px;left:6px;font-size:12px;font-weight:700;color:#0b8f68;white-space:nowrap}.tr-c .band.l2 span{top:20px}
.tr-pl{position:absolute;left:0;right:0;bottom:0;height:300px}.tr-pl hr{position:absolute;left:0;right:0;margin:0;border:0;border-top:1px solid var(--line)}.tr-bs{position:absolute;inset:0;display:flex;align-items:flex-end}.tr-bs div{flex:1 1 0;min-width:0;height:100%;padding:0 1px;box-sizing:border-box;display:flex;flex-direction:column;justify-content:flex-end}.tr-bs.t div{padding:0}.tr-bs div:hover{background:rgba(99,102,241,.12)}.tr-bs i{display:block}
.tr-x{position:relative;height:20px;margin:6px 0 0 38px;color:var(--mut);font-size:12px}.tr-x span{position:absolute;white-space:nowrap}
.tr-note{background:#fff4e5;color:#8a4b00;border-radius:10px;padding:10px 14px;font-size:13px;margin-top:12px}
aside .sec:not(.shut) .tr-hb{display:none}aside .tr-hb{margin-left:auto}aside .tr-hb:not(:empty)+.cnt{margin-left:6px}.tr-now{border:2px solid var(--pri)}.tr-now.none{border:1px solid var(--line);padding:13px 18px}.tr-new{display:inline-block;padding:0 6px;border-radius:99px;background:#f59e0b;color:#fff;font-size:10.5px;font-weight:800;line-height:17px;margin-right:6px;vertical-align:1px}.tr-now .tr-td{flex-wrap:wrap}.tr-now .tr-todo{grid-template-columns:repeat(auto-fill,minmax(380px,1fr))}.tr-lt{flex-basis:100%;display:flex;gap:6px;align-items:center;flex-wrap:wrap;border-top:1px solid var(--line2);padding-top:9px}.tr-lt input{min-height:30px;padding:3px 8px}
.tr-ls{max-height:372px;overflow:auto}.tr-ls table{min-width:900px}.tr-ls thead th{position:sticky;top:0;background:var(--card);z-index:1}.tr-ls tbody tr{cursor:pointer}.tr-ls tbody tr:hover td{background:var(--pri2)}.tr-ls tbody tr.on td{background:var(--pri2)}.tr-ls tbody tr.on td:first-child{box-shadow:inset 3px 0 0 var(--pri)}
@media(max-width:640px){.tr-now .tr-todo{grid-template-columns:minmax(0,1fr)}}
.tr-em{text-align:center;padding:36px 16px;color:var(--mut)}
.tr-ov{position:fixed;inset:0;z-index:950;background:rgba(10,12,20,.55);display:flex;justify-content:center;align-items:flex-start;padding:4vh 14px;overflow:auto}
.tr-dlg{background:var(--card);color:var(--tx);border-radius:16px;width:100%;max-width:600px;padding:22px 24px;display:flex;flex-direction:column;gap:16px;box-shadow:0 20px 60px rgba(0,0,0,.3)}.tr-dlg h2{margin:0;font-size:20px}.tr-dlg .f>span{display:block;font-weight:700;font-size:13.5px;margin-bottom:6px}.tr-dlg .f small{display:block;color:var(--mut);font-size:12.5px;margin-top:5px}.tr-dlg input:not([type=checkbox]),.tr-dlg textarea{width:100%;margin:0}.tr-dlg .g2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px 16px}.tr-dlg .g4{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}
.tr-dlg .ls{border:1px solid var(--line);border-radius:10px;max-height:230px;overflow:auto;margin-top:6px}.tr-dlg .ls button{display:flex;width:100%;height:auto;justify-content:space-between;gap:10px;background:none;border:0;border-bottom:1px solid var(--line2);border-radius:0;color:var(--tx);box-shadow:none;padding:9px 12px;text-align:left;white-space:normal;font-weight:500}.tr-dlg .ls button:hover{background:var(--pri2);filter:none}
.tr-st{display:flex;align-items:center;gap:6px}.tr-st input{text-align:center;font-weight:700;font-size:16px}.tr-st button{width:36px;padding:0;flex:none}
.tr-est{background:var(--pri2);border-radius:12px;padding:14px 16px}.tr-est div{display:flex;justify-content:space-between;align-items:baseline}.tr-est strong{font-size:25px;color:var(--pri);letter-spacing:-.02em}.tr-est small{color:var(--tx2);font-size:13px}
.tr-ft{display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap}.tr-ft .sp{margin-right:auto}
.tr-done{display:flex;flex-wrap:wrap;gap:6px 16px}.tr-done label{display:flex;gap:6px;align-items:center;font-size:13px;color:var(--tx)}.tr-done label>*{margin:0}
@media(max-width:640px){.tr-dlg .g4{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(prefers-color-scheme:dark){.tr-note{background:#3a2a10;color:#fcd9a0}.tr-c .band span{color:#6ee7b7}}`;
  const st = document.createElement("style"); st.textContent = CSS; document.head.append(st);
  const chip = (attr, v, l, on, extra = "") => `<button type="button" ${attr}="${H(v)}" class="${on ? "on" : ""} ${extra}" aria-pressed="${on}">${l}</button>`;

  function draw() {
    const r = el("tr-root"), act = el("tr-act"); if (!r) return;
    const t = tab(); act.innerHTML = t === "plan" ? `<div class="tr-mon"><button class="btn w" data-a="mon" data-v="-1" aria-label="이전 달">◀</button><strong>${+month.slice(0, 4)}년 ${+month.slice(5)}월</strong><button class="btn w" data-a="mon" data-v="1" aria-label="다음 달">▶</button></div><button class="btn w" data-a="cfg">⚙ 설정</button><button class="btn" data-a="new">＋ 계획 추가</button>` : "";
    if (t === "sales") drawSales(r); else if (t === "items") drawItems(r); else drawPlan(r);
  }

  // ---------- 월간 계획 ----------
  function drawPlan(r) {
    const T = today(), first = month + "-01", last = add(addMonth(first, 1), -1), N = gap(first, last) + 1, inM = c => monthOf(c) === month && counts(c);
    const okP = c => !plat || c.platform === plat, all = C.filter(ready), wait = C.filter(c => !ready(c) && !c.stop);
    const mine = all.filter(inM).filter(okP), tot = mine.reduce((t, c) => { const m = money(c); t.cost += m.cost; t.ship += m.ship; t.fee += m.fee; t.total += m.total; t.people += num(c.people); if (c.done.send) t.sent += m.total; if (m.noFee) t.nf++; return t; }, { cost: 0, ship: 0, fee: 0, total: 0, people: 0, sent: 0, nf: 0 });
    const pm = addMonth(first, -1).slice(0, 7), prev = all.filter(c => monthOf(c) === pm && counts(c)).filter(okP), prevT = prev.reduce((t, c) => t + money(c).total, 0);
    const rows = all.filter(okP).filter(c => monthOf(c) === month || (c.apply <= last && c.due >= first)).sort((a, b) => a.apply < b.apply ? -1 : a.apply > b.apply ? 1 : 0);
    const todo = todayList(), next = todo.length ? "" : C.map(nextStep).filter(x => x && x.due > T).map(x => x.due).sort()[0] || "";
    const job = ({ c, s }) => { const d = gap(s.due, T); return `<div class="tr-td"><div class="x"><b title="${H(nameOf(c))}"><span class="tr-new">NEW</span>${H(nameOf(c))}</b><small>${H(c.platform)} ${H(c.media)} ${nf(c.people)}명 · <b style="display:inline;color:var(--tx)">${s.label}</b>${s.key === "review" ? " 후 옥토퍼스 기록" : ""}${d ? ` · <span class="err">${d}일 지남</span>` : ""}</small></div><button class="btn w sm" data-a="later" data-v="${H(c.id)}">미루기</button><button class="btn sm" data-a="step" data-v="${H(c.id)}">${s.btn}</button>${later === c.id ? `<div class="tr-lt"><span class="mut" style="font-size:12.5px">언제로 미룰까요?</span><input type="date" id="tr-ld" min="${add(T, 1)}" value="${biz(T, 1)}" aria-label="미룰 날짜"><button class="btn sm" data-a="dolater" data-v="${H(c.id)}">미루기 적용</button></div>` : ""}</div>`; };
    const P = 100 / N, bar = (a, b, k, l) => { const x = Math.max(gap(first, a), 0), y = Math.min(gap(first, b) + 1, N); return y > x ? `<span class="${k}" style="left:${x * P}%;width:${(y - x) * P}%" title="${H(l[1])}">${H((y - x) * P > (l[2] || 8) ? l[0] : "")}</span>` : ""; };
    let grid = ""; for (let i = 0; i < N; i++) if (dow(add(first, i)) % 6 === 0) grid += `<i style="left:${i * P}%;width:${P}%"></i>`;
    if (T >= first && T <= last) grid += `<i class="now" style="left:${(gap(first, T) + .5) * P}%" title="오늘"></i>`;
    const row = c => {
      const m = money(c), own = monthOf(c) === month, s = nextStep(c), stT = c.stop ? "중단" : s ? s.label + " 전" : "완료";
      const g = `<div class="tr-g">${grid}${bar(c.apply, c.close, "p1", [`${md(c.apply)}~${md(c.close)}`, `모집 ${mdw(c.apply)} ~ ${mdw(c.close)}`, 14])}${bar(add(c.close, 1), c.send, "p2", [c.done.send ? "발송 ✓" : "발송", `선정 ${mdw(c.pick)} · 발송 ${mdw(c.send)}`, 6])}${bar(add(c.send, 1), c.due, "p3", [`~${md(c.due)}`, `리뷰 마감 ${mdw(c.due)}`, 9])}</div>`;
      const cost = !own ? `<td class="n"><small>${+monthOf(c).slice(5)}월 집계</small></td><td></td><td></td><td></td>` : !counts(c) ? `<td class="n"><small>집계 제외</small></td><td></td><td></td><td></td>` : `<td class="n">${nf(m.cost)}</td><td class="n">${nf(m.ship)}</td><td class="n">${m.noFee ? `<span style="color:#b45309;font-size:12.5px;font-weight:700">미입력</span>` : nf(m.fee)}</td><td class="n"><b>${nf(m.total)}</b></td>`;
      return `<tr data-a="edit" data-v="${H(c.id)}" class="${c.stop ? "stop" : ""}" tabindex="0" title="눌러서 수정"><td><b class="nm" title="${H(nameOf(c))}">${H(nameOf(c))}</b><small>${H(c.platform)} · ${H(c.media)} · ${stT}</small></td><td class="n">${nf(c.people)}명</td>${cost}<td class="g">${g}</td></tr>`;
    };
    let ax = ""; for (const d of [1, 5, 10, 15, 20, 25, 30]) if (d <= N) ax += `<span style="left:${(d - 1) * P}%">${d}</span>`;
    r.innerHTML = `<div class="card tr-now ${todo.length ? "" : "none"}">${todo.length ? `<h3>오늘 할 일 ${todo.length}건 <small class="mut" style="font-weight:500;font-size:12.5px">${mdw(T)} · 처리하거나 미뤄야 사라집니다</small></h3><div class="tr-todo">${todo.map(job).join("")}</div>` : `<b>오늘 할 일이 없습니다.</b>${next ? ` <span class="mut">다음 일정은 ${mdw(next)}입니다.</span>` : ""}`}</div>
    <div class="card tr-sum" id="tr-sum"><div><small>${+month.slice(5)}월 체험단 예산</small><b class="big">${won(tot.total)}</b><small>${tot.sent ? `발송 완료 ${won(tot.sent)} · 남은 계획 ${won(tot.total - tot.sent)}` : `${+pm.slice(5)}월 ${won(prevT)} · ${prev.length}건`}</small></div>
      <div><small>상품 원가</small><b>${won(tot.cost)}</b><small>입고단가 × 인원</small></div><div><small>택배비</small><b>${won(tot.ship)}</b><small>1건 ${won(shipUnit())} 기준</small></div>
      <div><small>플랫폼 이용료</small><b>${won(tot.fee)}</b><small>${tot.nf ? `<span style="color:#b45309">미입력 ${tot.nf}건</span>` : "1명당 금액 × 인원"}</small></div><div><small>모집 인원</small><b>${nf(tot.people)}명</b><small>${mine.length}건</small></div></div>
    <div class="card"><div class="tr-hd"><h3>${+month.slice(5)}월 계획</h3><div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap"><div class="tr-lg"><span><i class="p1"></i>모집</span><span><i class="p2"></i>선정·발송</span><span><i class="p3"></i>리뷰</span></div><select data-a="plat" aria-label="플랫폼 필터" style="min-height:32px;padding:4px 8px"><option value="">플랫폼 전체</option>${[...new Set([...set.platforms, ...C.map(c => c.platform).filter(Boolean)])].map(p => `<option ${p === plat ? "selected" : ""}>${H(p)}</option>`).join("")}</select></div></div>
      ${rows.length ? `<div class="wrap"><table class="tr-plan"><thead><tr><th style="width:23%">상품 · 플랫폼</th><th class="n" style="width:6%">인원</th><th class="n" style="width:8%">원가</th><th class="n" style="width:7%">택배비</th><th class="n" style="width:7%">이용료</th><th class="n" style="width:8%">합계</th><th style="width:41%"><div class="tr-ax">${ax}</div></th></tr></thead><tbody>${rows.map(row).join("")}</tbody><tfoot><tr><td>${+month.slice(5)}월 합계</td><td class="n">${nf(tot.people)}명</td><td class="n">${nf(tot.cost)}</td><td class="n">${nf(tot.ship)}</td><td class="n">${nf(tot.fee)}</td><td class="n" style="color:var(--pri)">${nf(tot.total)}</td><td><small class="mut" style="font-weight:500">상품을 발송하는 달의 예산으로 집계합니다</small></td></tr></tfoot></table></div>` : `<div class="tr-em">이 달에는 계획이 없습니다.<br><button class="btn" style="margin-top:12px" data-a="new">＋ 계획 추가</button></div>`}</div>
    ${wait.length ? `<div class="card"><h3>계획 대기 ${wait.length}건 <small class="mut" style="font-weight:500;font-size:12.5px">플랫폼·인원·신청일을 정하면 월간 계획에 들어갑니다</small></h3><div class="tr-todo">${wait.map(c => `<div class="tr-td"><div class="x"><b title="${H(nameOf(c))}">${H(nameOf(c))}</b><small>원가 ${won(num(c.cost))} · 권장 ${H(num(c.cost) >= set.line ? set.high : set.low)}</small></div><button class="btn sm" data-a="edit" data-v="${H(c.id)}">계획 잡기</button></div>`).join("")}</div></div>` : ""}`;
  }

  async function doStep(id, b) {
    const c = C.find(x => x.id === id), s = c && nextStep(c); if (!s) return;
    const T = today(), n = { ...c, done: { ...c.done, [s.key]: T } }; let msg = `${nameOf(c)}: ${s.label} 완료로 기록했습니다.`;
    // 실제로 끝낸 날에 맞춰 뒤 일정을 다시 잡음
    if (s.key === "pick") { n.pick = T; n.send = biz(T, set.send); n.due = add(n.send, gap(c.send, c.due)); }
    if (s.key === "send") { n.send = T; n.due = add(T, gap(c.send, c.due)); }
    if (n.close > n.pick) n.close = n.pick;
    if (n.due !== c.due) msg += ` 리뷰 마감 예정일이 ${mdw(n.due)}로 바뀌었습니다.`;
    b.disabled = busy = true;
    try { await saveCamp(n); draw(); say(msg + " 잘못 눌렀다면 월간 계획 표에서 상품을 눌러 되돌릴 수 있습니다."); } catch (e) { b.disabled = false; say("저장하지 못했습니다: " + (e.message || e), true); }
    busy = false;
  }
  // 미루기: 신청·선정·발송은 계획 날짜를 옮기고 뒤 일정도 함께, 리뷰·성과 확인은 확인할 날만 옮김
  async function doLater(id, b) {
    const c = C.find(x => x.id === id), s = c && nextStep(c), d = (el("tr-ld") || {}).value; if (!s) return;
    if (!d || d <= today()) return say("오늘보다 뒤 날짜를 골라 주세요.", true);
    const n = { ...c }, len = gap(c.send, c.due);
    if (s.key === "apply") { const a = autoDates(d); Object.assign(n, a, { apply: d, due: add(a.send, len) }); } else if (s.key === "pick") { n.pick = d; n.send = biz(d, set.send); n.due = add(n.send, len); } else if (s.key === "send") { n.send = d; n.due = add(d, len); } else n.later = { ...(c.later || {}), [s.key]: d };
    b.disabled = busy = true;
    try { await saveCamp(n); later = ""; draw(); say(`${nameOf(c)}: ${s.label}을 ${mdw(d)}로 미뤘습니다.${n.due !== c.due ? ` 리뷰 마감 예정일은 ${mdw(n.due)}입니다.` : ""}`); } catch (e) { b.disabled = false; say("저장하지 못했습니다: " + (e.message || e), true); }
    busy = false;
  }

  // ---------- 계획 추가 · 수정 창 ----------
  const overlay = html => { const o = document.createElement("div"); o.className = "tr-ov"; o.innerHTML = `<div class="tr-dlg" role="dialog" aria-modal="true">${html}</div>`; document.body.append(o); const close = () => { o.remove(); document.removeEventListener("keydown", esc_); }, esc_ = e => { if (e.key === "Escape") close(); }; document.addEventListener("keydown", esc_); addEventListener("hashchange", close, { once: true }); return { o, close }; };
  function openForm(id) {
    const old = id && C.find(x => x.id === id), f = old ? JSON.parse(JSON.stringify(old)) : { id: "T" + Date.now().toString(36), code: "", name: "", platform: set.platforms[0], media: set.media[0], people: "", cost: "", ship: shipUnit(), fee: null, qty: "", apply: "", close: "", pick: "", send: "", due: "", done: {}, stop: false, memo: "" };
    if (old && !ready(old)) { f.platform = f.platform || set.platforms[0]; f.media = f.media || set.media[0]; if (blank(f.ship)) f.ship = shipUnit(); if (blank(f.people)) f.people = num(f.cost) >= set.line ? 3 : 5; }
    const memFee = () => { const v = fees[f.platform + "|" + f.media]; return v === undefined ? null : v; };
    let feeTouched = !!old && !blank(old.fee), q = "", D = ["close", "pick", "send", "due"], touched = new Set();
    if (!feeTouched && !(old && ready(old))) f.fee = memFee();
    if (f.apply) { const a = autoDates(f.apply); D.forEach(k => { if (f[k] && f[k] !== a[k]) touched.add(k); }); }
    const { o, close } = overlay(""), dlg = o.firstChild, $q = s => dlg.querySelector(s);
    const recalc = () => { if (!f.apply) return D.forEach(k => { if (!touched.has(k)) f[k] = ""; }); if (!touched.has("close")) f.close = add(f.apply, set.close); if (!touched.has("pick")) f.pick = biz(f.close, set.pick); if (!touched.has("send")) f.send = biz(f.pick, set.send); if (!touched.has("due")) f.due = add(f.send, set.review); };
    const est = () => {
      const m = money(f), n = qtyOf(f); $q("#tf-total").textContent = won(m.total); $q("#tf-calc").textContent = `원가 ${won(m.cost)} + 택배비 ${won(m.ship)} + 이용료 ${won(m.fee)}${m.noFee ? " (미입력)" : ` (${won(num(f.fee))} × ${num(f.people)}명)`}`;
      const k = `${f.platform} · ${f.media}`; $q("#tf-fn").textContent = memFee() === null ? `${k} 첫 입력 · 저장하면 다음부터 자동으로 들어갑니다` : `${k} 마지막 값 ${won(memFee())}`;
      $q("#tf-ok").textContent = f.apply && num(f.people) ? (old && ready(old) ? "저장" : `${+f.send.slice(5, 7)}월 계획에 넣기`) : "대기 목록에 저장";
      D.forEach(x => { const i = $q("#tf-" + x); if (document.activeElement !== i) i.value = f[x] || ""; }); return n;
    };
    const list = () => {
      const w = q.toLowerCase().split(/\s+/).filter(Boolean), box = $q("#tf-ls"); if (!w.length) { box.hidden = true; return; }
      const hit = items.filter(it => { const t = (it.name + " " + it.codes.join(" ") + " " + [...it.models].join(" ") + " " + it.codes.map(c => master.get(c)[0]).join(" ")).toLowerCase(); return w.every(x => t.includes(x)); }).slice(0, 30);
      box.hidden = false; box.innerHTML = hit.map(it => { const s = stockOf(it); return `<button type="button" data-id="${H(it.id)}"><span>${H(it.name)}${it.codes.length > 1 ? ` <small style="display:inline;color:var(--mut)">SKU ${it.codes.length}개</small>` : ""}</span><small class="n" style="margin:0">${won(costOf(it.codes[0]))}${s === null ? "" : ` · 재고 ${nf(s)}`}</small></button>`; }).join("") || `<div class="tr-em" style="padding:14px">일치하는 상품이 없습니다</div>`;
      box.querySelectorAll("button").forEach(b => b.onclick = () => choose(items.find(x => x.id === b.dataset.id)));
    };
    const choose = (it, code) => { f.code = code || it.codes[0]; f.name = it.name; f.cost = costOf(f.code); if (!old || !num(f.people)) f.people = f.cost >= set.line ? 3 : 5; q = ""; paint(); };
    const paint = () => {
      const it = f.code ? itemOf(f) : null, s = it && stockOf(it), costs = it ? [...new Set(it.codes.map(costOf))] : [];
      const recent = [...new Map(C.map(c => [itemOf(c).id, itemOf(c)])).values()].filter(x => byCode.has(x.codes[0])).slice(-6);
      dlg.innerHTML = `<div class="tr-hd" style="margin:0"><h2>${old ? "체험단 계획 수정" : "체험단 계획 추가"}</h2><button class="btn w sm" id="tf-x" aria-label="닫기">✕</button></div>
      <div class="f"><span>1. 어떤 상품을</span>${it ? `<div class="tr-td"><div class="x"><b style="white-space:normal">${H(it.name)}</b><small style="margin:0">${it.codes.length > 1 ? "SKU " + it.codes.length + "개 합산" : "단일 SKU"}${s === null ? "" : ` · 재고 ${nf(s)}개`}</small></div><button class="btn w sm" id="tf-re">변경</button></div>` : `<input id="tf-q" placeholder="상품명·모델명·품목코드 검색" autocomplete="off" value="${H(q)}"><div class="ls" id="tf-ls" hidden></div>${recent.length ? `<small>최근 상품</small><div class="tr-ch" style="margin-top:4px">${recent.map(x => chip("data-r", x.id, H(x.name), false, "sm")).join("")}</div>` : ""}`}</div>
      <div class="g2"><div class="f"><span>2. 어느 플랫폼에서</span><div class="tr-ch">${[...new Set([...set.platforms, f.platform].filter(Boolean))].map(p => chip("data-p", p, H(p), p === f.platform)).join("")}</div></div><div class="f"><span>유형</span><div class="tr-ch">${[...new Set([...set.media, f.media].filter(Boolean))].map(p => chip("data-m", p, H(p), p === f.media)).join("")}</div></div>
      <label class="f"><span style="color:var(--tx)">3. 몇 명 모집</span><div class="tr-st"><button type="button" class="btn w" data-n="-1" aria-label="한 명 줄이기">−</button><input id="tf-people" inputmode="numeric" value="${H(f.people)}"><button type="button" class="btn w" data-n="1" aria-label="한 명 늘리기">+</button></div><small>권장 ${H(num(f.cost) >= set.line ? set.high : set.low)}</small></label>
      <label class="f"><span style="color:var(--tx)">4. 언제 신청</span><input type="date" id="tf-apply" value="${H(f.apply)}"><small>비워 두면 대기 목록에 저장됩니다</small></label>
      <label class="f"><span style="color:var(--tx)">개당 원가</span><input id="tf-cost" inputmode="numeric" value="${blank(f.cost) ? "" : nf(num(f.cost))}"><small>${costs.length > 1 ? `SKU마다 다름 (${costs.map(won).join(", ")})` : "이카운트 입고단가"}</small></label>
      <label class="f"><span style="color:var(--tx)">택배비 (1건당)</span><input id="tf-ship" inputmode="numeric" value="${nf(num(f.ship))}"></label>
      <label class="f"><span style="color:var(--tx)">플랫폼 이용료 (1명당)</span><input id="tf-fee" inputmode="numeric" placeholder="없으면 0" value="${blank(f.fee) ? "" : nf(num(f.fee))}"><small id="tf-fn"></small></label>
      <label class="f"><span style="color:var(--tx)">실제 발송 수량</span><input id="tf-qty" inputmode="numeric" placeholder="모집 인원과 같음" value="${H(f.qty)}"><small>다를 때만 입력</small></label></div>
      <div class="tr-est"><div><b>예상 비용</b><strong class="n" id="tf-total"></strong></div><small id="tf-calc"></small></div>
      <div class="f"><span>이후 일정 (자동 계산, 고칠 수 있음)</span><div class="g4">${[["close", "모집 마감"], ["pick", "선정"], ["send", "발송"], ["due", "리뷰 마감"]].map(([k, l]) => `<label>${l}<input type="date" id="tf-${k}" value="${H(f[k])}" style="padding:6px 6px;font-size:13px"></label>`).join("")}</div></div>
      ${old && ready(old) ? `<div class="f"><span>끝낸 단계</span><div class="tr-done">${STEPS.map(([k, l]) => `<label><input type="checkbox" data-d="${k}" ${f.done[k] ? "checked" : ""}>${l}${f.done[k] ? ` <small style="margin:0;display:inline">${md(f.done[k])}</small>` : ""}</label>`).join("")}<label><input type="checkbox" id="tf-stop" ${f.stop ? "checked" : ""}>중단된 체험단</label></div></div>` : ""}
      <label class="f"><span style="color:var(--tx)">메모</span><textarea id="tf-memo" rows="2" placeholder="자료 위치, 리뷰 링크 등">${H(f.memo)}</textarea></label>
      <div class="err" id="tf-err" role="alert" hidden></div>
      <div class="tr-ft">${old ? `<button class="del sp" id="tf-del" style="height:36px">삭제</button>` : ""}<button class="btn w" id="tf-no">취소</button><button class="btn" id="tf-ok"></button></div>`;
      $q("#tf-x").onclick = $q("#tf-no").onclick = close;
      if (it) $q("#tf-re").onclick = () => { f.code = ""; paint(); $q("#tf-q").focus(); }; else { $q("#tf-q").oninput = e => { q = e.target.value; list(); }; dlg.querySelectorAll("[data-r]").forEach(b => b.onclick = () => choose(items.find(x => x.id === b.dataset.r))); }
      const sw = () => { if (!feeTouched) f.fee = memFee(); paint(); };
      dlg.querySelectorAll("[data-p]").forEach(b => b.onclick = () => { if (f.platform !== b.dataset.p) { f.platform = b.dataset.p; feeTouched = false; sw(); } }); dlg.querySelectorAll("[data-m]").forEach(b => b.onclick = () => { if (f.media !== b.dataset.m) { f.media = b.dataset.m; feeTouched = false; sw(); } });
      dlg.querySelectorAll("[data-n]").forEach(b => b.onclick = e => { e.preventDefault(); f.people = Math.max(1, num(f.people) + +b.dataset.n); $q("#tf-people").value = f.people; est(); });
      const N = (id, k, empty) => { const i = $q(id); i.oninput = () => { const v = i.value.replace(/[^0-9]/g, ""); f[k] = v === "" ? empty : +v; i.value = v === "" ? "" : k === "people" || k === "qty" ? String(+v) : nf(+v); if (k === "fee") feeTouched = v !== ""; est(); }; };
      N("#tf-people", "people", ""); N("#tf-cost", "cost", ""); N("#tf-ship", "ship", 0); N("#tf-fee", "fee", null); N("#tf-qty", "qty", "");
      $q("#tf-apply").onchange = e => { f.apply = e.target.value; recalc(); est(); }; D.forEach(k => { $q("#tf-" + k).onchange = e => { f[k] = e.target.value; if (f[k]) touched.add(k); else touched.delete(k); recalc(); est(); }; });
      $q("#tf-memo").oninput = e => { f.memo = e.target.value; }; if ($q("#tf-stop")) $q("#tf-stop").onchange = e => { f.stop = e.target.checked; };
      dlg.querySelectorAll("[data-d]").forEach(b => b.onchange = () => { if (b.checked) f.done[b.dataset.d] = today(); else delete f.done[b.dataset.d]; });
      if ($q("#tf-del")) $q("#tf-del").onclick = async () => { if (!confirm(`"${nameOf(old)}" 체험단 계획을 삭제할까요?\n삭제하면 되돌릴 수 없습니다. 취소된 체험단은 '중단된 체험단'에 체크하면 기록이 남습니다.`)) return; try { await del("trial/campaigns", old.id); C = C.filter(x => x.id !== old.id); close(); paintBadge(); draw(); say("삭제했습니다."); } catch (e) { fail(e.message || e); } };
      const fail = m => { const x = $q("#tf-err"); x.hidden = false; x.textContent = m; };
      $q("#tf-ok").onclick = async e => {
        if (!f.code) return fail("상품을 선택해 주세요.");
        const seq = [["신청", f.apply], ["모집 마감", f.close], ["선정", f.pick], ["발송", f.send], ["리뷰 마감", f.due]];
        if (f.apply) for (let i = 1; i < 5; i++) if (!seq[i][1] || seq[i][1] < seq[i - 1][1]) return fail(`${seq[i][0]} 날짜가 ${seq[i - 1][0]} 날짜보다 빠르거나 비어 있습니다.`);
        const gapS = STEPS.findIndex(s => !f.done[s[0]]), after = gapS >= 0 && STEPS.slice(gapS).find(s => f.done[s[0]]); if (after) return fail(`${STEPS[gapS][1]} 단계가 비어 있어 ${after[1]}을(를) 끝낸 것으로 저장할 수 없습니다.`);
        e.target.disabled = true;
        if (old && ["apply", "send", "due"].some(k => old[k] !== f[k])) delete f.later;   // 날짜를 고치면 미룬 날짜는 초기화
        try { f.name = nameOf(f) || f.name; if (f.apply && !blank(f.fee) && (!old || !ready(old) || num(old.fee) !== num(f.fee) || blank(old.fee) || old.platform !== f.platform || old.media !== f.media)) await saveFee(f); await saveCamp(f); if (ready(f)) month = monthOf(f); close(); draw(); say(ready(f) ? `${f.name} 계획을 저장했습니다.` : `${f.name}을(를) 계획 대기에 저장했습니다.`); } catch (x) { e.target.disabled = false; fail("저장하지 못했습니다: " + (x.message || x)); }
      };
      recalc(); est();
    };
    paint(); if (!f.code) $q("#tf-q").focus();
  }

  function openCfg() {
    const combos = set.platforms.flatMap(p => set.media.map(m => p + "|" + m));
    const { o, close } = overlay(`<h2>체험단 설정</h2><div class="g2"><label class="f"><span style="color:var(--tx)">택배비 (1건당)</span><input id="tc-ship" inputmode="numeric" value="${blank(set.ship) ? "" : nf(num(set.ship))}" placeholder="${nf(costOf(SHIP_CODE) || 3193)} (이카운트 단가)"><small>비우면 이카운트 택배비(100물류) 단가</small></label><label class="f"><span style="color:var(--tx)">권장 인원을 나누는 원가</span><input id="tc-line" inputmode="numeric" value="${nf(set.line)}"><small>미만 ${H(set.low)}, 이상 ${H(set.high)}</small></label></div>
      <div class="f"><span>자동 일정 기준</span><div class="g4">${[["close", "모집 기간(일)"], ["pick", "선정(영업일)"], ["send", "발송(영업일)"], ["review", "리뷰 기간(일)"]].map(([k, l]) => `<label>${l}<input id="tc-${k}" inputmode="numeric" value="${set[k]}"></label>`).join("")}</div></div>
      <div class="g2"><label class="f"><span style="color:var(--tx)">플랫폼 (쉼표로 구분)</span><input id="tc-platforms" value="${H(set.platforms.join(", "))}"></label><label class="f"><span style="color:var(--tx)">유형 (쉼표로 구분)</span><input id="tc-media" value="${H(set.media.join(", "))}"></label></div>
      <div class="f"><span>플랫폼 이용료 마지막 값 (1명당, 원)</span><div class="g2">${combos.map(k => `<label>${H(k.replace("|", " · "))}<input data-fee="${H(k)}" inputmode="numeric" placeholder="미입력" value="${fees[k] === undefined ? "" : nf(fees[k])}"></label>`).join("")}</div><small>여기서 바꿔도 이미 등록한 계획의 금액은 그대로입니다</small></div>
      <div class="err" id="tc-err" hidden></div><div class="tr-ft"><button class="btn w" id="tc-no">취소</button><button class="btn" id="tc-ok">저장</button></div>`);
    const v = id => o.querySelector("#tc-" + id).value, ls = s => [...new Set(s.split(",").map(x => x.trim()).filter(Boolean))];
    o.querySelector("#tc-no").onclick = close;
    o.querySelector("#tc-ok").onclick = async e => {
      const p = ls(v("platforms")), m = ls(v("media")), er = o.querySelector("#tc-err"); if (!p.length || !m.length) { er.hidden = false; er.textContent = "플랫폼과 유형을 하나 이상 입력해 주세요."; return; }
      const s = { ...set, ship: blank(v("ship")) ? "" : num(v("ship")), line: num(v("line")) || DEF.line, platforms: p, media: m }; ["close", "pick", "send", "review"].forEach(k => { s[k] = blank(v(k)) ? DEF[k] : Math.min(90, num(v(k))); });
      const fs = { ...fees }; o.querySelectorAll("[data-fee]").forEach(i => { if (blank(i.value)) delete fs[i.dataset.fee]; else fs[i.dataset.fee] = num(i.value); });
      e.target.disabled = true; try { await put("trial/settings", "main", s); await put("trial/settings", "fees", fs); set = s; fees = fs; close(); draw(); say("설정을 저장했습니다."); } catch (x) { e.target.disabled = false; er.hidden = false; er.textContent = "저장하지 못했습니다: " + (x.message || x); }
    };
  }

  // ---------- 판매 변화 ----------
  const SRC = () => PLUGINS.filter(p => p.dashSource).map(p => ({ id: p.id, label: p.dashSource.label, daily: p.dashSource.daily !== false }));
  const BUCKET = [["emp-ecount", "플레이오토", "#4f46e5"], ["coupang-ecount", "로켓그로스", "#f59e0b"], ["", "N배송·테무 등 기타", "#94a3b8"]];
  async function loadSalesRows() {   // 매출입력 때 저장된 하루 집계만, 2027-01-01부터
    const src = SRC(), from = START.replace(/-/g, ""), out = new Map(), days = new Map(src.map(s => [s.id, new Set()]));
    await Promise.all(src.map(async s => {
      for (let i = 0; ; i += 500) {
        const { data, error } = await sb.from("lookup").select("k,v").eq("ns", s.id + "/sales").gte("k", from).order("k").range(i, i + 499); if (error) throw error;
        for (const r of data || []) {
          if (r.k < from) continue; const v = r.v && r.v[0]; if (!v || !Array.isArray(v.sales)) continue;
          const d = `${r.k.slice(0, 4)}-${r.k.slice(4, 6)}-${r.k.slice(6, 8)}`; days.get(s.id).add(d); const b = Math.max(0, BUCKET.findIndex(x => x[0] === s.id)) || (s.id === "emp-ecount" ? 0 : 2);
          for (const x of v.sales) { const c = String(x[1]); if (!out.has(c)) out.set(c, new Map()); const m = out.get(c); if (!m.has(d)) m.set(d, [0, 0, 0]); m.get(d)[b] += Number(x[3]) || 0; }
        }
        if (!data || data.length < 500) break;
      }
    }));
    sales = { out, days, src };
  }
  function drawSales(r) {
    if (!sales) { r.innerHTML = `<div class="card mut">판매 자료를 불러오는 중...</div>`; loadSalesRows().then(() => tab() === "sales" && draw()).catch(e => { r.innerHTML = `<div class="card err">판매 자료를 불러오지 못했습니다: ${H(e.message || e)}</div>`; }); return; }
    const live = C.filter(c => ready(c) && c.done.send);
    if (!live.length) { r.innerHTML = `<div class="card tr-em">아직 진행한 체험단이 없습니다. 상품을 발송하면 여기에 목록으로 나타납니다.</div>`; return; }
    live.sort((a, b) => a.send < b.send ? 1 : a.send > b.send ? -1 : 0); const c = live.find(x => x.id === sCamp) || live[0], it = itemOf(c), cs = live.filter(x => itemOf(x).id === it.id), T = today(); sCamp = c.id;
    const all = [...sales.days.values()].flatMap(x => [...x]), lastD = all.length ? all.reduce((a, b) => a > b ? a : b) : "", mx_ = (a, b) => a > b ? a : b, mn_ = (a, b) => a < b ? a : b;
    const valOf = (it, d) => it.codes.reduce((t, k) => { const m = sales.out.get(k), v = m && m.get(d); return v ? [t[0] + v[0], t[1] + v[1], t[2] + v[2]] : t; }, [0, 0, 0]), val = d => valOf(it, d), show = i => !sOff.has(i), use = v => v.reduce((t, x, i) => t + (show(i) ? x : 0), 0);
    // 일평균: 매일 입력하는 매출처(플레이오토·로켓그로스)는 입력된 날만 나눔
    const avgOf = (it, a, b, show) => { a = mx_(a, START); b = mn_(b, lastD || "0"); if (!lastD || a > b) return null; const n = gap(a, b) + 1; let t = 0, any = false; [0, 1, 2].forEach(i => { if (!show(i)) return; const S = i < 2 ? sales.days.get(BUCKET[i][0]) : null; let q = 0, k = 0; for (let j = 0; j < n; j++) { const d = add(a, j); if (S && !S.has(d)) continue; k++; q += valOf(it, d)[i]; } if (k) { any = true; t += q / k; } }); return any ? { v: t, a, b, n } : null; }, avg = (a, b) => avgOf(it, a, b, show);
    const stat = x => { const i = itemOf(x), y = () => true, b = avgOf(i, add(x.send, -28), add(x.send, -1), y), a = avgOf(i, add(x.due, 1), add(x.due, 91), y); return { b, a, d: b && a && b.v > 0 ? Math.round((a.v / b.v - 1) * 100) : null }; };
    const before = avg(add(c.send, -28), add(c.send, -1)), mid = avg(c.send, c.due), after = avg(add(c.due, 1), add(c.due, 91)), f1 = v => (Math.round(v * 10) / 10).toFixed(1) + "개";
    const diff = before && after && before.v > 0 ? Math.round((after.v / before.v - 1) * 100) : null, per = x => `${md(x.a)}~${md(x.b)} (${x.n}일)`;
    const kpi = (l, x, none, ex = "") => `<div class="tr-k"><small>${l}</small><b>${x ? f1(x.v) : none}</b>${ex}<small>${x ? per(x) : "&nbsp;"}</small></div>`;
    let a = START, b = mx_(T, START); if (sRange === "camp") { a = mx_(START, add(c.send, -28)); b = mx_(mx_(mn_(T, add(c.due, 91)), c.due), add(a, 13)); } else if (sRange !== "all") a = mx_(START, add(b, -(+sRange - 1))); if (b < add(a, 13)) b = add(a, 13);
    const N = gap(a, b) + 1, rows = Array.from({ length: N }, (_, i) => ({ d: add(a, i), v: val(add(a, i)) })), mx = Math.max(4, ...rows.map(x => use(x.v))), step = [1, 2, 5, 10, 20, 50, 100, 200, 500].find(x => mx / x <= 5) || 1000, top = Math.ceil(mx / step) * step, pc = v => Math.max(0, v) / top * 100, px = d => gap(a, d) / N * 100;
    const bands = cs.filter(x => x.send <= b && x.due >= a).map((x, i) => { const s = mx_(x.send, a), e = mn_(x.due, b); return `<div class="band ${i % 2 ? "l2" : ""}" style="left:${px(s)}%;width:${(gap(s, e) + 1) / N * 100}%"><span>${md(x.send)} 발송 · ${H(x.platform)} ${H(x.media)} ${nf(x.people)}명</span></div>`; }).join("");
    let ys = "", hr = ""; for (let v = 0; v <= top; v += step) { ys += `<span style="bottom:${pc(v)}%">${nf(v)}</span>`; hr += `<hr style="bottom:${pc(v)}%">`; }
    const every = Math.max(1, Math.ceil(N / 10)), xs = rows.filter((_, i) => i % every === 0 && i <= N - every / 2).map(x => `<span style="left:${px(x.d)}%">${md(x.d)}</span>`).join("");
    const miss = lastD ? BUCKET.slice(0, 2).map(([id, l]) => { const S = sales.days.get(id) || new Set(), m = []; for (let d = mx_(a, START); d <= mn_(b, lastD); d = add(d, 1)) if (!S.has(d)) m.push(d); return m.length ? `${l} ${m.slice(0, 5).map(md).join(", ")}${m.length > 5 ? ` 외 ${m.length - 5}일` : ""}` : ""; }).filter(Boolean) : [];
    const opts = it.codes.length > 1 ? `${it.codes.map(k => H(optOf(k))).slice(0, 6).join(" · ")}${it.codes.length > 6 ? " 등" : ""} ${it.codes.length}개 SKU 합산` : "단일 SKU";
    const st_ = new Map(live.map(x => [x.id, stat(x)])), state = x => x.done.review ? "리뷰 완료" : T > x.due ? "리뷰 확인 필요" : "리뷰 진행 중";
    const listHtml = () => {
      const w = sq.toLowerCase().split(/\s+/).filter(Boolean), txt = x => { const i = itemOf(x); return [nameOf(x), x.platform, x.media, state(x), x.memo, x.send, `${+x.send.slice(0, 4)}년 ${+x.send.slice(5, 7)}월`, ...i.models, ...i.codes, ...i.codes.map(k => (master.get(k) || [""])[0])].join(" ").toLowerCase(); };
      const l = live.filter(x => (!sPlat || x.platform === sPlat) && w.every(k => txt(x).includes(k))); if (sSort !== "new") l.sort((a, b) => { const p = st_.get(a.id).d, q = st_.get(b.id).d; return p === null ? (q === null ? 0 : 1) : q === null ? -1 : sSort === "up" ? q - p : p - q; });
      const v = x => x ? f1(x.v) : `<span class="mut">–</span>`;
      return `<div class="mut" style="font-size:12.5px;margin:2px 0 6px">${l.length}건${l.length < live.length ? ` / 전체 ${live.length}건` : ""} · 누르면 아래에 그래프가 나옵니다</div>` + (l.length ? `<div class="tr-ls"><table><thead><tr><th>상품</th><th>플랫폼 · 유형</th><th class="n">인원</th><th>발송일</th><th>리뷰 마감</th><th class="n">발송 전 일평균</th><th class="n">리뷰 후 일평균</th><th class="n">변화</th><th>상태</th></tr></thead><tbody>${l.map(x => { const k = st_.get(x.id); return `<tr data-a="camp" data-v="${H(x.id)}" tabindex="0" class="${x.id === c.id ? "on" : ""}"><td><b>${H(nameOf(x))}</b></td><td>${H(x.platform)} · ${H(x.media)}</td><td class="n">${nf(x.people)}명</td><td class="num">${x.send.slice(2).replace(/-/g, ".")}</td><td class="num">${x.due.slice(2).replace(/-/g, ".")}</td><td class="n">${v(k.b)}</td><td class="n">${v(k.a)}</td><td class="n">${k.d === null ? `<span class="mut">–</span>` : `<b style="color:${k.d >= 0 ? "var(--ok)" : "var(--err)"}">${k.d >= 0 ? "+" : ""}${k.d}%</b>`}</td><td>${state(x)}</td></tr>`; }).join("")}</tbody></table></div>` : `<div class="tr-em">조건에 맞는 체험단이 없습니다.</div>`);
    };
    r.innerHTML = `<div class="card"><div class="tr-hd"><h3>진행한 체험단</h3><div style="display:flex;gap:8px;flex-wrap:wrap;flex:1 1 420px;justify-content:flex-end"><input id="tr-sq" placeholder="상품명·플랫폼·모델명·발송월(예: 1월) 검색" value="${H(sq)}" autocomplete="off" style="flex:1 1 240px;max-width:380px"><select id="tr-sp" aria-label="플랫폼 필터"><option value="">플랫폼 전체</option>${[...new Set(live.map(x => x.platform))].map(p => `<option ${p === sPlat ? "selected" : ""}>${H(p)}</option>`).join("")}</select><select id="tr-ss" aria-label="정렬">${[["new", "최근 발송순"], ["up", "많이 오른 순"], ["down", "많이 내린 순"]].map(([k, l]) => `<option value="${k}" ${k === sSort ? "selected" : ""}>${l}</option>`).join("")}</select></div></div><div id="tr-sl">${listHtml()}</div></div>
    <div class="card" id="tr-gph" style="scroll-margin-top:12px"><div class="tr-hd"><div><h3 style="font-size:19px">${H(it.name)}</h3><span class="mut" style="font-size:13px">${opts}</span></div><div class="tr-ch">${BUCKET.map(([, l, k], i) => `<button type="button" data-src="${i}" class="${show(i) ? "" : "off"}" aria-pressed="${show(i)}"><i style="background:${k}"></i>${l}</button>`).join("")}</div></div>
      <div class="tr-hd"><span class="mut" style="font-size:13px">${H(c.platform)} ${H(c.media)} ${nf(c.people)}명 · ${mdw(c.send)} 발송 · ${mdw(c.due)} 리뷰 마감${cs.length > 1 ? ` · 같은 상품 체험단 ${cs.length}건을 그래프에 함께 표시` : ""}</span><div class="tr-ch">${[["camp", "체험단 전후"], ["30", "최근 30일"], ["90", "90일"], ["all", "전체"]].map(([v, l]) => chip("data-range", v, l, v === sRange, "sm")).join("")}</div></div>
      <div class="tr-ks">${kpi("발송 전 일평균 (최대 28일)", before, c.send <= START ? "자료 없음" : "집계 전")}${kpi("리뷰 기간 일평균", mid, "집계 전")}${kpi("리뷰 끝난 뒤 일평균", after, "집계 전", diff === null ? "" : `<em style="color:${diff >= 0 ? "var(--ok)" : "var(--err)"}">${diff >= 0 ? "+" : ""}${diff}%</em>`)}</div>
      ${!lastD ? `<div class="tr-em"><b>아직 표시할 판매 자료가 없습니다.</b><br>2027년 1월 1일부터 매출입력 메뉴에서 변환한 자료가 여기에 날짜별로 쌓입니다.</div>` : `<div class="tr-cw"><div class="tr-y">${ys}</div><div class="tr-c">${bands}<div class="tr-pl">${hr}<div class="tr-bs ${N > 150 ? "t" : ""}">${rows.map(x => `<div title="${mdw(x.d)} ${nf(use(x.v))}개&#10;${BUCKET.map(([, l], i) => l + " " + nf(x.v[i])).join("&#10;")}">${[2, 1, 0].map(i => show(i) && x.v[i] > 0 ? `<i style="height:${pc(x.v[i])}%;background:${BUCKET[i][2]}"></i>` : "").join("")}</div>`).join("")}</div></div></div></div><div class="tr-x">${xs}</div>`}
      ${miss.length ? `<div class="tr-note">매출자료 미입력: ${miss.map(H).join(" / ")} — 입력되지 않은 날은 일평균에서 뺍니다.</div>` : ""}
      <p class="mut" style="font-size:12.5px;margin:12px 0 0">매출입력 자료 기준이며 쿠팡 반품 재판매 수량은 넣지 않습니다. 다른 행사나 광고도 판매량에 영향을 줄 수 있어 체험단 효과만의 수치는 아닙니다.</p></div>`;
    const re = () => { el("tr-sl").innerHTML = listHtml(); }; el("tr-sq").oninput = e => { sq = e.target.value; re(); }; el("tr-sp").onchange = e => { sPlat = e.target.value; re(); }; el("tr-ss").onchange = e => { sSort = e.target.value; re(); };
  }

  // ---------- 품목 묶기 ----------
  function suggestions() {
    const m = new Map(); items.filter(i => !i.group && i.models.size).forEach(i => { const k = bare(i.name); if (k && k !== i.name) { if (!m.has(k)) m.set(k, []); m.get(k).push(i); } });
    return [...m].filter(([, l]) => l.length > 1);
  }
  function drawItems(r) {   // 검색칸은 그대로 두고 결과만 다시 그림 (한글 입력이 끊기지 않게)
    r.innerHTML = `<div class="card"><h3>색상은 자동으로, 길이는 한 번만 눌러서 묶습니다</h3><p class="mut" style="margin:6px 0 12px">이카운트 품목코드의 모델명이 같으면 한 품목으로 봅니다. 길이가 달라 모델명이 나뉜 상품은 검색해서 묶어 주세요. 묶은 결과는 판매 변화 그래프에 바로 반영됩니다.</p><input id="tr-gq" placeholder="상품명·모델명·품목코드 검색" value="${H(gq)}" style="width:100%" autocomplete="off"></div><div class="tr" id="tr-gr"></div>`;
    const q = el("tr-gq"); q.oninput = () => { gq = q.value; paintItems(el("tr-gr")); }; paintItems(el("tr-gr"));
  }
  function paintItems(r) {
    const camp = new Set(C.map(c => itemOf(c).id)), w = gq.toLowerCase().split(/\s+/).filter(Boolean), txt = i => (i.name + " " + i.codes.map(c => c + " " + master.get(c)[0]).join(" ") + " " + [...i.models].join(" ")).toLowerCase();
    const base_ = w.length ? items.filter(i => w.every(x => txt(i).includes(x))) : items.filter(i => i.group || camp.has(i.id) || picked.has(i.id)), rows = base_.slice(0, 60), sug = suggestions().filter(([k, l]) => w.length ? w.every(x => (k + l.map(txt)).toLowerCase().includes(x)) : l.some(i => camp.has(i.id)));
    r.innerHTML = `${sug.slice(0, 6).map(([k, l]) => `<div class="card" style="border-color:var(--pri);display:flex;gap:14px;align-items:center;flex-wrap:wrap"><div style="flex:1 1 320px"><b>${H(k)}</b><div class="mut" style="font-size:13px">길이만 다른 것으로 보이는 품목 ${l.length}개: ${l.map(i => H([...i.models].join(", "))).join(" / ")}</div></div><button class="btn" data-a="sug" data-v="${H(k)}">한 품목으로 묶기</button></div>`).join("")}
    <div class="card"><div class="tr-hd"><h3>${w.length ? `검색 결과 ${base_.length}개` : "체험단에 쓰는 품목"}</h3><button class="btn" data-a="merge" ${picked.size < 2 ? "disabled" : ""}>선택한 ${picked.size}개 묶기</button></div>
      ${rows.length ? `<div class="wrap"><table style="min-width:720px"><thead><tr><th style="width:36px"></th><th>품목</th><th>모델명</th><th>포함된 SKU</th><th class="n">상태</th></tr></thead><tbody>${rows.map(i => `<tr><td>${i.group ? "" : `<input type="checkbox" data-pick="${H(i.id)}" ${picked.has(i.id) ? "checked" : ""} aria-label="${H(i.name)} 선택">`}</td><td><b>${H(i.name)}</b>${camp.has(i.id) ? ` <span class="pill ok">체험단</span>` : ""}</td><td>${H([...i.models].join(", ") || "없음")}</td><td title="${H(i.codes.map(c => master.get(c)[0]).join("\n"))}">${i.codes.length > 1 ? `${H(i.codes.map(optOf).slice(0, 4).join(" · "))}${i.codes.length > 4 ? ` 외 ${i.codes.length - 4}개` : ""}` : "단일 SKU"}</td><td class="n">${i.group ? `<button class="btn w sm" data-a="ungroup" data-v="${H(i.group.id)}">묶음 풀기</button>` : i.codes.length > 1 ? `자동 묶음 <button class="btn w sm" data-a="split" data-v="${H([...i.models][0])}">SKU 따로</button>` : split.has([...i.models][0]) ? `<button class="btn w sm" data-a="unsplit" data-v="${H([...i.models][0])}">다시 자동 묶음</button>` : "단일"}</td></tr>`).join("")}</tbody></table></div>${base_.length > 60 ? `<p class="mut">${base_.length}개 중 60개만 표시했습니다. 검색어를 더 입력해 주세요.</p>` : ""}` : `<div class="tr-em">${w.length ? "일치하는 품목이 없습니다." : "체험단에 등록한 품목이 여기에 표시됩니다."}</div>`}</div>`;
  }
  async function merge(list, name) {
    const units = [...new Set(list.flatMap(i => [...i.units]))], g = { id: "G" + Date.now().toString(36), name, keys: units }, { id, ...v } = g;
    await put("trial/groups", id, v); groups.push(g); picked.clear(); buildItems(); draw(); say(`${name}: SKU ${list.reduce((t, i) => t + i.codes.length, 0)}개를 한 품목으로 묶었습니다.`);
  }

  // ---------- 이벤트 ----------
  async function onClick(e) {
    const p = e.target.closest("[data-src],[data-range]");
    if (p) { const d = p.dataset; if (d.range !== undefined) sRange = d.range; else { const i = +d.src; sOff.has(i) ? sOff.delete(i) : sOff.add(i); } return draw(); }
    const b = e.target.closest("[data-a]"); if (!b || b.tagName === "SELECT") return; const { a, v } = b.dataset;
    if (a === "mon") { month = addMonth(month + "-01", +v).slice(0, 7); return draw(); } if (a === "new") return openForm(); if (a === "cfg") return openCfg(); if (a === "edit") return openForm(v); if (a === "later") { later = later === v ? "" : v; return draw(); } if (a === "dolater") return doLater(v, b); if (a === "camp") { sCamp = v; draw(); const g = el("tr-gph"); if (g) g.scrollIntoView({ behavior: "smooth", block: "start" }); return; } if (a === "step") return doStep(v, b);
    b.disabled = true;
    try {
      if (a === "sug") { const s = suggestions().find(x => x[0] === v); if (s) await merge(s[1], v); }
      if (a === "merge") { const l = items.filter(i => picked.has(i.id)), n = prompt("묶은 품목의 이름을 정해 주세요.", bare(l[0].name)); if (n && n.trim()) await merge(l, n.trim()); else b.disabled = false; }
      if (a === "ungroup") { await del("trial/groups", v); groups = groups.filter(g => g.id !== v); buildItems(); draw(); say("묶음을 풀었습니다."); }
      if (a === "split") { await put("trial/split", v, {}); split.add(v); buildItems(); draw(); say(`${v} 모델은 SKU별로 따로 집계합니다.`); }
      if (a === "unsplit") { await del("trial/split", v); split.delete(v); buildItems(); draw(); }
    } catch (x) { b.disabled = false; say("저장하지 못했습니다: " + (x.message || x), true); }
  }
  function onChange(e) { const t = e.target; if (t.dataset.a === "plat") { plat = t.value; draw(); } if (t.dataset.pick !== undefined) { t.checked ? picked.add(t.dataset.pick) : picked.delete(t.dataset.pick); draw(); } }

  // ---------- 왼쪽 메뉴 · 라우팅 ----------
  const badge = () => { const n = todayList().length; return n ? `<span class="oc-b" title="오늘 할 일 ${n}건">${n}</span><span class="oc-new">NEW</span>` : ""; };   // 발주 체크와 같은 모양. 처리(완료·미루기)해야 사라짐
  function paintBadge() { document.querySelectorAll("[data-tr-badge]").forEach(x => { x.innerHTML = badge(); }); }
  const baseNav = window.PaNav;
  window.PaNav = a => {
    const shut = new Set(JSON.parse(localStorage.getItem("sbShut") || "[]")).has("진석원") && a !== ROUTE;
    if (window.__menuIdx) window.__menuIdx.push({ l: "체험단 통합 관리", g: "진석원", h: "#/" + ROUTE }, { l: "체험단 판매 변화", g: "진석원", h: `#/${ROUTE}/sales` });
    return (baseNav ? baseNav(a) : "") + `<div class="sec c3 ${shut ? "shut" : ""}" data-sec="진석원"><div class="sh" title="진석원"><div class="av">진</div><span class="nm">진석원</span><span class="tr-hb" data-tr-badge>${badge()}</span><span class="cnt">1</span><span class="car">▾</span></div><div class="pg"><a class="prog ${a === ROUTE ? "on" : ""}" href="#/${ROUTE}" title="체험단 통합 관리"><span class="d"></span><span class="lb">체험단 통합 관리</span><span data-tr-badge>${badge()}</span></a></div></div>`;
  };
  const baseView = window.QuoteView;
  window.QuoteView = shell => {
    if (!location.hash.startsWith("#/" + ROUTE)) return baseView(shell);
    if (!month) month = today().slice(0, 7); const t = tab(); sales = null;
    shell(ROUTE, `<div class="ph" style="margin-bottom:14px"><div><h1>체험단 통합 관리</h1></div><div class="act" id="tr-act"></div></div><nav class="tr-tabs">${[["plan", "월간 계획", ""], ["sales", "판매 변화", "/sales"], ["items", "품목 묶기", "/items"]].map(([k, l, h]) => `<a href="#/${ROUTE}${h}" class="${t === k ? "on" : ""}">${l}</a>`).join("")}</nav><div class="tr" id="tr-root"><div class="card mut">불러오는 중...</div></div>`);
    const root = el("tr-root"), act = el("tr-act"); root.addEventListener("click", onClick); act.addEventListener("click", onClick); root.addEventListener("change", onChange);
    root.addEventListener("keydown", e => { if (e.key === "Enter" && e.target.matches("tr[data-a]")) e.target.click(); });
    load().then(draw).catch(e => { const r = el("tr-root"); if (r) r.innerHTML = `<div class="card err">불러오지 못했습니다: ${H(e.message || e)}</div>`; });
  };
  // 5분마다 확인: 메뉴 숫자·NEW 갱신, 날짜가 바뀌거나 다른 사람이 처리했으면 월간 계획 화면도 다시 그림
  let seen = "";
  const tick = async () => {
    try {
      if (!document.querySelector("[data-tr-badge]") || busy || document.querySelector(".tr-ov")) return;
      const c = (await fetchNs("trial/campaigns")).map(r => ({ done: {}, ...r.v[0], id: r.k })); if (busy || document.querySelector(".tr-ov")) return;
      C = c; paintBadge(); const k = today() + JSON.stringify(c), ch = seen && seen !== k; seen = k;
      if (ch && !later && el("tr-sum") && location.hash.startsWith("#/" + ROUTE) && tab() === "plan") draw();
    } catch (_) {}
  };
  setTimeout(tick, 2500); setInterval(tick, 300e3);
})();
