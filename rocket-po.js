// =====================================================================
// 업무 유틸리티 > 로켓배송 발주확정  (#/util/rocket)
//  - 쿠팡 발주서(PO_FOR_CONFIRM.xlsx)를 올리면 DADA-ERP 출고가능재고(stock_snapshot, 5분마다 수집) 기준으로
//    확정수량을 자동으로 채우고, 결과를 PO_재고체크완료.xlsx 로 저장합니다.
//  - 알림 SKU : 재고가 있어도 특정일까지 내보내면 안 되는 상품 + 납품부족사유 미리 지정   (lookup ns "rocket/hold")
//  - 이전 기록: 저장할 때마다 보존, 불러오기·삭제                                      (lookup ns "rocket/hist" 요약 · "rocket/histdata" 본문)
//  - 수동 연결: 바코드로 못 찾은 상품을 ERP 상품에 직접 연결                              (lookup ns "rocket/map")
// index.html 의 ship-log.js 아래에 <script src="rocket-po.js"></script>
// =====================================================================
(() => {
  "use strict";
  const NF = new Intl.NumberFormat("ko-KR"), pad = n => String(n).padStart(2, "0");
  const H = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const NS = { hold: "rocket/hold", hist: "rocket/hist", data: "rocket/histdata", map: "rocket/map" };
  const ROUTE = "util/rocket";
  const REASONS = ["제조사 생산중단 혹은 공급사 취급중단 - 제품 리뉴얼/모델 변경", "제조사 생산중단 혹은 공급사 취급중단 - 시장 단종", "제조사 생산중단 혹은 공급사 취급중단 - 사업자변경",
    "협력사 재고부족 - 수요예측 오류", "협력사 재고부족 - 생산캐파 부족 (설비라인/원자재/인력/휴무… 등등)", "협력사 재고부족 - 품질적 이슈 (유해물질 발견 / 유통기한 미달)",
    "협력사 재고부족 - 재고 할당정책", "협력사 재고부족 - 수입상품 입고지연 (선적/통관지연)", "FC 입고기준 미달로 회송", "가격 이슈 (Price) - 매입가 인하 협상 중",
    "가격 이슈 (Price) - 매입가 인상 협상 중", "가격 이슈 (Price) - 쿠팡 최저가 매칭", "최소발주량 변경 필요 (MOQ)", "쿠팡 요청 미납", "시즌상품으로 다음 시즌전까지 생산 혹은 취급중단",
    "천재지변/재난과 같은 불가항력적인 사유로 미납", "업체 휴무", "재무 관련 사유", "FC 입고 이슈 - FC 슬롯 예약 불가", "FC 입고 이슈 - 밀크런 예약불가"];
  const short = t => String(t || "").split(" - ").pop().replace(/\s*\(.*$/, "");
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const stamp = () => { const d = new Date(); return `${today()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
  const md = s => String(s || "").slice(5, 10).replace("-", "/");
  const say = (m, bad) => { try { toast(m, bad); setTimeout(() => toast(""), 2600); } catch (e) {} };
  const uid = () => Math.random().toString(36).slice(2, 8);

  // ---------- 상태 ----------
  const S = {
    tab: "work", stock: [], byIdx: new Map(), byBc: new Map(), byCode: new Map(), hasBc: false, stockAt: null, stockErr: false, stockLoaded: false,
    holds: [], maps: new Map(), hist: [], histLoaded: false,
    file: null, rows: [], res: [], MAN: {}, RS: {}, order: "due", short: "zero", filter: "all", q: "", ct: "", sort: { k: null, d: 1 },
    curId: null, curKey: null, loadedNote: null, busy: false, delArm: null };

  // ---------- 스타일 ----------
  const css = document.createElement("style");
  css.textContent = `
.rk-tabs{display:flex;gap:4px;border-bottom:1px solid var(--line);margin:0 0 16px}.rk-tabs button{border:0;background:none;color:var(--mut);height:40px;padding:0 16px;border-radius:0;box-shadow:none;border-bottom:2px solid transparent;margin-bottom:-1px;font-weight:600}
.rk-tabs button:hover{color:var(--pri);filter:none}.rk-tabs button.on{color:var(--pri);border-color:var(--pri)}.rk-tabs i{font-style:normal;background:var(--pri2);color:var(--pri);border-radius:99px;font-size:11.5px;padding:1px 8px;margin-left:6px}
.rk-card{background:var(--card);border:1px solid var(--line);border-radius:var(--r);padding:14px 18px;margin-bottom:14px;box-shadow:var(--sh)}
.rk-flex{display:flex;gap:12px;align-items:center;flex-wrap:wrap}.rk-sp{flex:1}
.rk-dot{width:9px;height:9px;border-radius:50%;background:var(--ok);display:inline-block;margin-right:8px;box-shadow:0 0 0 0 rgba(18,161,80,.5);animation:rkp 2s infinite}.rk-dot.bad{background:var(--err);animation:none}
@keyframes rkp{70%{box-shadow:0 0 0 8px rgba(18,161,80,0)}100%{box-shadow:0 0 0 0 rgba(18,161,80,0)}}
.rk-sub{font-size:12.5px;color:var(--mut)}
.rk-drop{border:2px dashed #c7d2fe;background:var(--pri2);border-radius:var(--r);padding:30px 20px;text-align:center;cursor:pointer;margin-bottom:14px;color:var(--mut);transition:.15s}
.rk-drop:hover,.rk-drop.hot{border-color:var(--pri);color:var(--pri)}.rk-drop b{display:block;font-size:16px;color:var(--tx);margin-bottom:4px}.rk-drop.hot b{color:var(--pri)}
.rk-file{display:flex;align-items:center;gap:12px}.rk-file .ic{width:38px;height:38px;border-radius:9px;background:#e5f7ef;color:#0f9d6b;display:grid;place-items:center;font-weight:800;font-size:12px}
.rk-glob{position:fixed;inset:0;z-index:200;background:rgba(79,70,229,.16);border:4px dashed var(--pri);display:none;align-items:center;justify-content:center;font-size:22px;font-weight:800;color:var(--pri);pointer-events:none}.rk-glob.on{display:flex}
.rk-opt{display:flex;align-items:center;gap:6px;font-size:13px;color:var(--mut);margin:0;font-weight:500}.rk-opt select{margin:0;min-height:32px;padding:4px 8px}
.rk-alert{background:#fff7e0;border:1px solid #f1d28a;border-radius:var(--r);padding:12px 16px;margin-bottom:14px;display:flex;gap:12px;color:#6b4a06}.rk-alert b{color:#9a5b06}.rk-alert ul{margin:6px 0 0;padding-left:18px}.rk-alert li{margin:2px 0;font-size:13px}
.rk-note{background:var(--pri2);border:1px solid #c7d2fe;border-radius:var(--r);padding:10px 16px;margin-bottom:14px;display:flex;gap:12px;align-items:center;flex-wrap:wrap}
.rk-warn{background:#fff1f0;border:1px solid #f6c7c2;color:#9f1d12;border-radius:var(--r);padding:10px 16px;margin-bottom:14px;font-size:13px}
@media(prefers-color-scheme:dark){.rk-alert{background:#2a2113;border-color:#5a431a;color:#e6d3a8}.rk-alert b{color:#f0b95a}.rk-warn{background:#3a1b18;border-color:#6a2f29;color:#f3b4ad}}
.rk-tiles{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:12px;margin-bottom:14px}@media(max-width:1000px){.rk-tiles{grid-template-columns:repeat(2,minmax(0,1fr))}}
.rk-tile{background:var(--card);border:1px solid var(--line);border-radius:var(--r);padding:12px 16px;cursor:pointer;box-shadow:var(--sh);transition:.15s}.rk-tile:hover{border-color:#c7d2fe}.rk-tile.on{border-color:var(--pri);box-shadow:0 0 0 3px var(--pri2)}
.rk-tile .l{font-size:12.5px;color:var(--mut)}.rk-tile .v{font-size:24px;font-weight:750;font-variant-numeric:tabular-nums}.rk-tile .s{font-size:11.5px;color:var(--mut2)}.rk-tile.ok .v{color:var(--ok)}.rk-tile.warn .v{color:#c27803}.rk-tile.bad .v{color:var(--err)}
.rk-tools{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:10px}
.rk-chip{border:1px solid var(--line);background:var(--card);color:var(--mut);border-radius:99px;height:30px;padding:0 13px;font-size:13px;box-shadow:none}.rk-chip:hover{border-color:var(--pri);color:var(--pri);filter:none}.rk-chip.on{background:var(--tx);color:var(--card);border-color:var(--tx)}
.rk-tw{overflow:auto;border:1px solid var(--line);border-radius:var(--r);background:var(--card);max-height:64vh}
.rk-t{border-collapse:collapse;width:100%;min-width:1180px}
.rk-t th{position:sticky;top:0;z-index:2;background:var(--card);height:38px;padding:0 10px;font-size:12px;color:var(--mut);font-weight:600;text-align:left;border-bottom:1px solid var(--line);white-space:nowrap;border-top:0;user-select:none}
.rk-t th.so{cursor:pointer}.rk-t th.so:hover{color:var(--pri)}.rk-t th.on{color:var(--pri)}.rk-t th .ar{font-size:10px;margin-left:3px;opacity:.35}.rk-t th.on .ar{opacity:1}
.rk-t td{padding:8px 10px;border-bottom:1px solid var(--line2);vertical-align:middle;height:auto;white-space:normal;max-width:none;overflow:visible;font-size:13.5px}.rk-t td.n,.rk-t th.n{text-align:right;font-variant-numeric:tabular-nums}
.rk-t tr:hover td{background:rgba(79,70,229,.035)}.rk-t tr.hold td{background:#fffaf0}.rk-t tr.hold td:first-child{box-shadow:inset 3px 0 0 #f0a920}
@media(prefers-color-scheme:dark){.rk-t tr.hold td{background:#2a2113}}
.rk-nm{font-weight:600;min-width:260px;max-width:380px}.rk-bc{color:var(--mut2);font-size:11.5px}
.rk-b{display:inline-block;padding:2px 9px;border-radius:99px;font-size:12px;font-weight:700;white-space:nowrap}.rk-b.ok{background:#e5f7ef;color:#0f9d6b}.rk-b.part{background:#fff4dc;color:#b45309}.rk-b.zero{background:#fdebe9;color:#d4382c}.rk-b.hold{background:#fde7b8;color:#8a5600}
.rk-q{width:74px;text-align:right;font-weight:700;min-height:32px;padding:4px 8px}.rk-q.chg{background:var(--pri2);border-color:var(--pri)}
.rk-rs{min-width:240px;width:100%;font-size:12.5px;min-height:32px;padding:4px 8px}.rk-rs.need{border-color:var(--err);background:#fdebe9}
.rk-st small{color:var(--mut2)}
.rk-ico{border:0;background:none;color:var(--mut);cursor:pointer;font-size:15px;padding:4px 6px;height:auto;box-shadow:none;opacity:.55}.rk-ico:hover{opacity:1;background:var(--pri2);filter:none}.rk-ico.on{opacity:1}
.rk-foot{position:sticky;bottom:0;z-index:5;background:var(--card);border:1px solid var(--line);border-radius:var(--r);padding:11px 16px;margin-top:12px;display:flex;gap:12px;align-items:center;flex-wrap:wrap;box-shadow:0 -4px 18px rgba(20,30,60,.08)}
.rk-foot select{max-width:280px;margin:0;min-height:34px}
.rk-hc{display:grid;grid-template-columns:minmax(0,1.5fr) repeat(4,minmax(0,.7fr)) auto;gap:14px;align-items:center;background:var(--card);border:1px solid var(--line);border-radius:var(--r);padding:13px 18px;margin-bottom:10px;box-shadow:var(--sh)}
.rk-hc .k{font-size:11.5px;color:var(--mut2)}.rk-hc .v{font-weight:700;font-size:15px}@media(max-width:1100px){.rk-hc{grid-template-columns:1fr 1fr}}
.rk-btn-d{color:var(--err)!important}.rk-btn-d.go{background:var(--err)!important;color:#fff!important;border-color:var(--err)!important}
.rk-ov{position:fixed;inset:0;background:rgba(15,18,40,.45);display:flex;align-items:center;justify-content:center;z-index:80;padding:16px}
.rk-md{background:var(--card);color:var(--tx);border-radius:16px;width:560px;max-width:100%;max-height:92vh;overflow:auto;padding:20px 22px}.rk-md h3{margin:0 0 6px;font-size:17px}
.rk-fg{display:grid;gap:10px;background:var(--bg);border:1px dashed var(--line);border-radius:12px;padding:12px;margin:12px 0}.rk-fg .two{display:grid;grid-template-columns:1fr 1fr;gap:10px}.rk-fg input,.rk-fg select{width:100%}
.rk-pl{max-height:220px;overflow:auto;border:1px solid var(--line);border-radius:10px;margin-top:6px}.rk-pl div{padding:8px 12px;border-bottom:1px solid var(--line2);cursor:pointer;font-size:13.5px}.rk-pl div:hover{background:var(--pri2)}.rk-pl div:last-child{border:0}.rk-pl small{color:var(--mut)}
.rk-hi{border:1px solid var(--line);border-radius:10px;padding:10px 13px;margin-bottom:8px}.rk-hi.off{opacity:.5}.rk-hi .t{display:flex;gap:8px;align-items:center}.rk-hi .m{color:var(--mut);font-size:12.5px;margin-top:3px}
.rk-empty{text-align:center;color:var(--mut);padding:36px 0}
`;
  document.head.append(css);

  // ---------- DB ----------
  const fetchAll = async (table, cols, f) => {
    const all = [];
    for (let from = 0; ; from += 1000) {
      let q = sb.from(table).select(cols); if (f) q = f(q);
      const { data, error } = await q.range(from, from + 999);
      if (error) throw error;
      all.push(...data); if (data.length < 1000) return all;
    }
  };
  async function loadStock() {
    try {
      let data;
      try { data = await fetchAll("stock_snapshot", "api_idx,code,name,color,stock,barcode"); S.hasBc = data.some(r => r.barcode); }
      catch (e) { data = await fetchAll("stock_snapshot", "api_idx,code,name,color,stock"); S.hasBc = false; }
      S.stock = data.map(r => ({ idx: String(r.api_idx), code: String(r.code ?? ""), name: String(r.name ?? ""), color: String(r.color ?? ""), stock: Math.max(0, Number(r.stock) || 0), bc: String(r.barcode ?? "").trim() }));
      S.byIdx = new Map(S.stock.map(r => [r.idx, r])); S.byBc = new Map(); S.byCode = new Map();
      S.stock.forEach(r => { if (r.bc) { const a = S.byBc.get(r.bc) || []; a.push(r); S.byBc.set(r.bc, a); } if (r.code && !S.byCode.has(r.code)) S.byCode.set(r.code, r); });
      const st = await sb.from("stock_sync_state").select("last_run_at,last_status").eq("id", 1).maybeSingle();
      S.stockAt = st.data?.last_run_at || null; S.stockErr = st.data?.last_status === "error"; S.stockLoaded = true;
    } catch (e) { console.warn("[로켓배송] 재고 불러오기 실패", e); S.stockErr = true; say("ERP 재고를 불러오지 못했어요: " + (e.message || e), true); }
  }
  async function loadHolds() {
    const { data, error } = await sb.from("lookup").select("k,v").eq("ns", NS.hold);
    if (error) { say("알림 SKU를 불러오지 못했어요", true); return; }
    S.holds = (data || []).map(x => (x.v || [])[0]).filter(Boolean);
  }
  async function loadMaps() {
    const { data } = await sb.from("lookup").select("k,v").eq("ns", NS.map);
    S.maps = new Map((data || []).map(x => [x.k, String((x.v || [])[0] ?? "")]));
  }
  async function loadHist() {
    const { data, error } = await sb.from("lookup").select("k,v").eq("ns", NS.hist).order("k", { ascending: false }).limit(300);
    if (error) { say("이전 기록을 불러오지 못했어요", true); return; }
    S.hist = (data || []).map(x => ({ ...(x.v || [])[0], _k: x.k })).filter(x => x.id).sort((a, b) => String(b.at).localeCompare(String(a.at)));
    S.histLoaded = true;
  }

  // ---------- 발주서 읽기 ----------
  const cell = v => v == null ? "" : String(v).trim();
  function parseAoa(aoa) {
    const hi = aoa.findIndex(r => r && r.map(cell).includes("발주번호") && r.map(cell).includes("상품바코드"));
    if (hi < 0) throw new Error("쿠팡 발주서 형식이 아니에요 (‘발주번호’, ‘상품바코드’ 열을 찾지 못했어요).");
    const hd = aoa[hi].map(cell), col = n => hd.indexOf(n);
    const c = { po: col("발주번호"), ct: col("물류센터"), ty: col("입고유형"), pid: col("상품번호"), bc: col("상품바코드"), nm: col("상품이름"), qty: col("발주수량"), conf: col("확정수량"), rs: col("납품부족사유"), due: col("입고예정일"), at: col("발주등록일시") };
    ["qty", "conf", "rs"].forEach(k => { if (c[k] < 0) throw new Error(`‘${k === "qty" ? "발주수량" : k === "conf" ? "확정수량" : "납품부족사유"}’ 열이 없어요.`); });
    const rows = [];
    for (let ai = hi + 1; ai < aoa.length; ai++) {
      const r = aoa[ai] || []; if (!cell(r[c.po]) && !cell(r[c.bc])) continue;
      rows.push({ ai, po: cell(r[c.po]), ct: cell(r[c.ct]), ty: cell(r[c.ty]), pid: cell(r[c.pid]), bc: cell(r[c.bc]), nm: cell(r[c.nm]), q: parseInt(cell(r[c.qty]).replace(/,/g, ""), 10) || 0, due: cell(r[c.due]), at: cell(r[c.at]).slice(0, 16) });
    }
    return { hi, c, rows };
  }
  async function readFile(f) {
    if (!/\.xlsx?$/i.test(f.name)) { say("엑셀 파일(.xlsx)을 올려 주세요", true); return; }
    try {
      const wb = XLSX.read(await f.arrayBuffer(), { type: "array" });
      const sn = wb.SheetNames.includes("상품목록") ? "상품목록" : wb.SheetNames[0];
      const aoa = XLSX.utils.sheet_to_json(wb.Sheets[sn], { header: 1, defval: null, raw: true });
      const p = parseAoa(aoa); if (!p.rows.length) { say("발주 행이 없는 파일이에요 (머리글만 있어요)", true); return; }
      let hs = []; if (wb.Sheets.hiddenSheet) hs = XLSX.utils.sheet_to_json(wb.Sheets.hiddenSheet, { header: 1, defval: null }).map(r => cell(r[0])).filter(Boolean);
      S.file = { name: f.name, aoa, hs: hs.length ? hs : REASONS.slice(), ...p }; S.rows = p.rows;
      S.MAN = {}; S.RS = {}; S.curId = null; S.curKey = null; S.loadedNote = null; S.filter = "all"; S.q = ""; S.ct = ""; S.sort = { k: null, d: 1 };
      await Promise.all([loadStock(), loadHolds(), loadMaps()]);
      S.tab = "work"; draw(); say(`${f.name} — ${p.rows.length}행을 불러왔어요`);
    } catch (e) { console.error(e); say("파일을 읽지 못했어요: " + (e.message || e), true); }
  }

  // ---------- 계산 ----------
  const skuOf = bc => { const m = S.maps.get(bc); if (m && S.byIdx.has(m)) return S.byIdx.get(m); const a = S.byBc.get(bc); if (a) return a.length > 1 ? a.slice().sort((x, y) => y.stock - x.stock)[0] : a[0]; return S.byCode.get(bc) || null; };
  const dupBc = bc => (S.byBc.get(bc) || []).length > 1 && !S.maps.has(bc);
  const holdOf = sku => { if (!sku) return null; const t = today(); return S.holds.find(h => String(h.key) === sku.idx && h.until >= t) || null; };
  function calc() {
    const rem = new Map(); S.stock.forEach(r => rem.set(r.idx, r.stock));
    const rows = S.rows, ord = S.order, part = S.short === "part";
    const sk = rows.map(r => skuOf(r.bc));
    const idx = rows.map((r, i) => i).sort((a, b) => { const x = rows[a], y = rows[b]; return ord === "due" ? (x.due.localeCompare(y.due) || x.at.localeCompare(y.at) || a - b) : (x.at.localeCompare(y.at) || a - b); });
    S.res = new Array(rows.length);
    idx.forEach(i => {
      const r = rows[i], e = sk[i], h = holdOf(e), have = e ? rem.get(e.idx) : 0; let c, auto = true;
      if (S.MAN[i] != null) { c = Math.min(S.MAN[i], r.q); auto = false; }
      else if (h && h.mode === "block") c = 0;
      else c = have >= r.q ? r.q : (part ? Math.max(have, 0) : 0);
      if (e) rem.set(e.idx, Math.max(0, rem.get(e.idx) - c));
      S.res[i] = { c, left: e ? rem.get(e.idx) : null, start: e ? e.stock : null, h, auto, e };
    });
  }
  const stOf = i => { const c = S.res[i].c, q = S.rows[i].q; return c >= q ? "full" : c > 0 ? "part" : "zero"; };
  const effRs = i => S.RS[i] || (S.res[i] && S.res[i].h && S.res[i].h.rs) || "";
  const needRs = i => stOf(i) !== "full" && !effRs(i);
  const reasons = () => (S.file && S.file.hs && S.file.hs.length ? S.file.hs : REASONS);

  // ---------- 화면 틀 ----------
  const root = () => document.getElementById("rk-root");
  function draw() {
    const r = root(); if (!r) return;
    r.innerHTML = `<div class="rk-tabs"><button data-tab="work" class="${S.tab === "work" ? "on" : ""}">발주확정 작업</button><button data-tab="hist" class="${S.tab === "hist" ? "on" : ""}">이전 기록<i>${S.hist.length}</i></button></div>${S.tab === "work" ? workHtml() : histHtml()}`;
    if (S.tab === "work") { if (S.file) { calc(); paintWork(); } } else paintHist();
  }
  function stockBar() {
    const ago = S.stockAt ? Math.max(0, Math.round((Date.now() - new Date(S.stockAt)) / 60000)) : null;
    const when = S.stockAt ? new Date(S.stockAt).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" }) : "-";
    const act = S.holds.filter(h => h.until >= today()).length;
    return `<div class="rk-card rk-flex"><div class="rk-flex" style="gap:0"><span class="rk-dot ${S.stockErr ? "bad" : ""}"></span><div><b>DADA-ERP 재고 ${S.stockErr ? "— 수집 오류 또는 불러오기 실패" : "연동 중"}</b><div class="rk-sub">5분마다 자동 갱신 · 마지막 수집 ${when}${ago != null ? ` (${ago}분 전)` : ""} · ERP 상품 ${NF.format(S.stock.length)}종</div></div></div>
      <span class="rk-sp"></span><button class="btn ghost" data-act="refresh">↻ 지금 새로고침</button><button class="btn ghost" data-act="holds">🔔 알림 SKU 관리 <b style="margin-left:4px">${act}</b></button></div>`;
  }
  function workHtml() {
    const f = S.file;
    const dz = f ? `<div class="rk-card rk-flex"><div class="rk-file"><div class="ic">XLS</div><div><b>${H(f.name)}</b><div class="rk-sub">${S.rows.length}행 · 발주 ${new Set(S.rows.map(r => r.po)).size}건</div></div></div><span class="rk-sp"></span>
        <label class="rk-opt">재고 배분 순서<select data-opt="order"><option value="due" ${S.order === "due" ? "selected" : ""}>입고예정일 빠른 순</option><option value="po" ${S.order === "po" ? "selected" : ""}>발주등록 빠른 순</option></select></label>
        <label class="rk-opt">재고 부족 시<select data-opt="short"><option value="zero" ${S.short === "zero" ? "selected" : ""}>전량 미확정(0)</option><option value="part" ${S.short === "part" ? "selected" : ""}>가능한 만큼 부분 확정</option></select></label>
        <button class="btn ghost" data-act="pick">다른 파일 올리기</button></div>`
      : `<div class="rk-drop" id="rk-dz" data-act="pick"><b>쿠팡 발주서(PO_FOR_CONFIRM.xlsx)를 여기로 끌어다 놓으세요</b>또는 클릭해서 파일 선택 · 화면 어디에 놓아도 돼요</div>`;
    return `<input type="file" id="rk-file" accept=".xls,.xlsx" hidden>${stockBar()}${dz}${f ? `<div id="rk-loaded"></div><div id="rk-warn"></div><div id="rk-alert"></div><div class="rk-tiles" id="rk-tiles"></div>
      <div class="rk-tools"><span id="rk-chips"></span><span class="rk-sp"></span><select id="rk-ct" data-opt="ct"><option value="">물류센터 전체</option>${[...new Set(S.rows.map(r => r.ct))].sort().map(c => `<option ${S.ct === c ? "selected" : ""}>${H(c)}</option>`).join("")}</select>
        <input type="text" id="rk-q" placeholder="상품명 · 바코드 · 발주번호 검색" style="width:250px" value="${H(S.q)}"></div>
      <div class="rk-tw"><table class="rk-t"><thead id="rk-th"></thead><tbody id="rk-tb"></tbody></table></div>
      <div class="rk-sub" style="margin:8px 2px">열 제목을 누르면 정렬돼요(오름차순 → 내림차순 → 원래 순서). 확정수량을 고치면 남은 재고가 다시 계산되고, 파란 칸은 직접 수정한 값이에요.</div>
      <div class="rk-foot"><div id="rk-fsum" class="rk-sub"></div><span class="rk-sp"></span><button class="btn ghost" data-act="reset">자동값으로 되돌리기</button>
        <select id="rk-bulk"><option value="">사유 일괄 적용…</option>${reasons().map(t => `<option>${H(t)}</option>`).join("")}</select><button class="btn" data-act="save">⬇ 엑셀로 저장 (PO_재고체크완료.xlsx)</button></div>` : ""}`;
  }
  const COLS = [["po", "발주번호"], ["ct", "센터"], ["nm", "상품"], ["due", "입고예정"], ["q", "발주", "n"], ["left", "ERP 가용재고", "n"], ["c", "확정수량", "n"], ["rs", "납품부족사유"], ["st", "상태"]];
  function paintWork() {
    if (!S.file || S.tab !== "work") return;
    const rows = S.rows, res = S.res, all = rows.map((r, i) => ({ r, i, x: res[i], s: stOf(i) }));
    const cnt = { full: 0, part: 0, zero: 0, hold: 0, need: 0 };
    all.forEach(a => { cnt[a.s]++; if (a.x.h) cnt.hold++; if (needRs(a.i)) cnt.need++; });
    const sq = rows.reduce((t, r) => t + r.q, 0), sc = res.reduce((t, x) => t + x.c, 0), unm = all.filter(a => !a.x.e).length;
    const $ = id => document.getElementById(id);
    $("rk-tiles").innerHTML = [["all", "발주 행", rows.length, `발주수량 ${NF.format(sq)}개`, ""], ["full", "전량 확정", cnt.full, `확정 ${NF.format(sc)}개 (${sq ? Math.round(sc / sq * 100) : 0}%)`, "ok"],
      ["part", "부분 확정", cnt.part, "일부만 확정", "warn"], ["zero", "미확정", cnt.zero, "재고 부족·보류", "bad"], ["need", "사유 선택 필요", cnt.need, "저장 전 입력", cnt.need ? "bad" : "ok"]]
      .map(t => `<div class="rk-tile ${t[4]} ${S.filter === t[0] ? "on" : ""}" data-f="${t[0]}"><div class="l">${t[1]}</div><div class="v">${t[2]}</div><div class="s">${t[3]}</div></div>`).join("");
    $("rk-chips").innerHTML = [["all", "전체"], ["hold", "⚠ 알림 SKU"], ["nomatch", "ERP 미매칭"], ["full", "전량 확정"], ["part", "부분 확정"], ["zero", "미확정"], ["need", "사유 필요"]]
      .map(c => `<button class="rk-chip ${S.filter === c[0] ? "on" : ""}" data-f="${c[0]}">${c[1]}</button>`).join(" ");
    // 알림 SKU 경고
    const hs = new Map(); all.filter(a => a.x.h).forEach(a => { const k = a.x.h.key, o = hs.get(k) || { h: a.x.h, n: 0, q: 0, nm: a.r.nm }; o.n++; o.q += a.r.q; hs.set(k, o); });
    $("rk-alert").innerHTML = hs.size ? `<div class="rk-alert"><div style="font-size:22px">⚠</div><div><b>알림 SKU ${hs.size}종이 이 발주서에 포함되어 있어요</b><ul>${[...hs.values()].map(o => `<li><b>${H(o.nm.slice(0, 40))}</b> — ${H(o.h.rs ? "사유 " + short(o.h.rs) + " · " : "")}~${md(o.h.until)}까지 · ${o.n}건/${o.q}개 · ${o.h.mode === "block" ? "확정수량 0으로 자동 처리됨" : "알림만 표시"}</li>`).join("")}</ul></div></div>` : "";
    $("rk-warn").innerHTML = unm ? `<div class="rk-warn">⚠ ERP 상품과 연결되지 않은 행이 <b>${unm}행</b> 있어요. 이 행은 재고 0으로 보고 미확정 처리돼요. 행의 <b>연결</b> 버튼으로 ERP 상품을 한 번 지정하면 다음부터 자동으로 연결돼요.${S.hasBc ? "" : " (ERP 재고 데이터에 바코드 열이 없어, 상품코드가 바코드와 같은 상품만 자동 연결됩니다.)"}</div>` : "";
    $("rk-loaded").innerHTML = S.loadedNote ? `<div class="rk-note"><span style="font-size:18px">📂</span><div><b>${H(S.loadedNote)} 저장본을 불러왔어요</b><div class="rk-sub">확정수량·사유가 저장 당시 값 그대로예요. 최신 ERP 재고로 다시 계산하려면 오른쪽 버튼을 누르세요.</div></div><span class="rk-sp"></span><button class="btn sm ghost" data-act="recalc">현재 재고로 재계산</button><button class="btn sm ghost" data-act="closenote">닫기</button></div>` : "";
    // 머리글
    $("rk-th").innerHTML = `<tr>${COLS.map(c => `<th class="so ${c[2] || ""} ${S.sort.k === c[0] ? "on" : ""}" data-sort="${c[0]}">${c[1]}<span class="ar">${S.sort.k === c[0] ? (S.sort.d > 0 ? "▲" : "▼") : "↕"}</span></th>`).join("")}<th></th></tr>`;
    // 행
    const q = S.q.trim().toLowerCase();
    let list = all.filter(a => (S.filter === "all" || (S.filter === "hold" ? a.x.h : S.filter === "need" ? needRs(a.i) : S.filter === "nomatch" ? !a.x.e : a.s === S.filter)) && (!S.ct || a.r.ct === S.ct) && (!q || (a.r.nm + " " + a.r.bc + " " + a.r.po).toLowerCase().includes(q)));
    if (S.sort.k) {
      const k = S.sort.k, d = S.sort.d, ord = { full: 2, part: 1, zero: 0 };
      const val = a => k === "left" ? (a.x.left ?? -1) : k === "c" ? a.x.c : k === "q" ? a.r.q : k === "st" ? ord[a.s] : k === "rs" ? effRs(a.i) : String(a.r[k] ?? "");
      list = list.slice().sort((a, b) => { const x = val(a), y = val(b); return (typeof x === "number" ? x - y : String(x).localeCompare(String(y), "ko")) * d || a.i - b.i; });
    }
    $("rk-tb").innerHTML = list.map(({ r, i, x, s }) => {
      const e = x.e, rs = effRs(i), pre = x.h && x.h.rs && !S.RS[i];
      return `<tr class="${x.h ? "hold" : ""}"><td>${H(r.po)}</td><td>${H(r.ct)}</td>
        <td><div class="rk-nm">${H(r.nm)}</div><div class="rk-bc">${H(r.bc)}${e ? " · ERP " + H(e.code) : ""}${dupBc(r.bc) ? ` · <span style="color:#b45309" title="ERP에 같은 바코드의 상품이 2개 이상 있어 재고가 더 많은 쪽을 썼어요. 다르면 ‘연결’로 지정하세요.">바코드 중복</span>` : ""}</div>${x.h ? `<div style="margin-top:3px"><span class="rk-b hold">⚠ 알림 SKU · ~${md(x.h.until)}까지${x.h.rs ? " · 사유 미리 지정" : ""}</span></div>` : ""}</td>
        <td>${H(r.due.replace(/^(\d{4})(\d\d)(\d\d)$/, "$2/$3"))}</td><td class="n">${r.q}</td>
        <td class="n rk-st">${e ? `${NF.format(x.left)}<br><small>시작 ${NF.format(x.start)}</small>` : `<span class="rk-b zero">ERP 미매칭</span><br><button class="btn sm ghost" data-map="${i}" style="margin-top:4px">연결</button>`}${e && dupBc(r.bc) ? `<br><button class="btn sm ghost" data-map="${i}" style="margin-top:4px">변경</button>` : ""}</td>
        <td class="n"><input class="rk-q ${x.auto ? "" : "chg"}" type="number" min="0" max="${r.q}" value="${x.c}" data-q="${i}"></td>
        <td>${s !== "full" ? `<select class="rk-rs ${rs ? "" : "need"}" data-rs="${i}"><option value="">사유 선택…</option>${reasons().map(t => `<option ${rs === t ? "selected" : ""}>${H(t)}</option>`).join("")}</select>${pre ? `<div class="rk-bc" style="color:#b45309">알림 SKU에서 미리 지정됨</div>` : ""}` : `<span class="rk-bc">-</span>`}</td>
        <td><span class="rk-b ${s === "full" ? "ok" : s === "part" ? "part" : "zero"}">${s === "full" ? "전량" : s === "part" ? "부분" : "미확정"}</span></td>
        <td>${e ? `<button class="rk-ico ${x.h ? "on" : ""}" data-bell="${i}" title="알림 SKU로 등록">🔔</button>` : ""}</td></tr>`;
    }).join("") || `<tr><td colspan="10" class="rk-empty">조건에 맞는 행이 없어요</td></tr>`;
    $("rk-fsum").innerHTML = `확정 <b style="color:var(--tx)">${NF.format(sc)}</b> / 발주 ${NF.format(sq)}개 · 사유 미선택 <b style="color:${cnt.need ? "var(--err)" : "var(--ok)"}">${cnt.need}건</b>`;
  }

  // ---------- 이전 기록 ----------
  const sumOf = h => ({ pct: h.q ? Math.round(h.c / h.q * 100) : 0 });
  function histHtml() {
    return `<div class="rk-sub" style="margin-bottom:12px">저장한 발주확정 결과가 여기에 계속 보존돼요. 불러오면 작업 화면에서 이어서 수정하고 다시 엑셀로 받을 수 있어요.</div>
      <div class="rk-tools"><input type="text" id="rk-hq" placeholder="파일명 · 날짜 검색 (예: 12-07)" style="width:260px"><span class="rk-sp"></span><span class="rk-sub" id="rk-hsum"></span></div><div id="rk-hl"></div>`;
  }
  function paintHist() {
    const el = document.getElementById("rk-hl"); if (!el) return;
    const q = (document.getElementById("rk-hq")?.value || "").trim().toLowerCase();
    const l = S.hist.filter(h => !q || (h.file + h.at).toLowerCase().includes(q));
    document.getElementById("rk-hsum").textContent = S.hist.length ? `총 ${S.hist.length}건 보존 중` : "";
    el.innerHTML = !S.histLoaded ? `<div class="rk-card rk-empty">불러오는 중…</div>` : l.map(h => {
      const p = sumOf(h);
      return `<div class="rk-hc"><div><div class="k">${H(h.at.slice(0, 16))} 저장</div><div class="v" style="font-size:14px">${H(h.file)}</div>${h.id === S.curId ? `<span class="rk-b ok" style="margin-top:3px">현재 작업 중</span>` : ""}</div>
        <div><div class="k">발주 / 행</div><div class="v">${h.po}건 / ${h.n}행</div></div><div><div class="k">확정 / 발주수량</div><div class="v">${NF.format(h.c)} / ${NF.format(h.q)}개</div></div>
        <div><div class="k">확정률</div><div class="v" style="color:${p.pct >= 90 ? "var(--ok)" : "#c27803"}">${p.pct}%</div></div><div><div class="k">미확정·부분 / 알림 SKU</div><div class="v">${h.miss}행 / ${h.hold}행</div></div>
        <div class="rk-flex" style="gap:6px;flex-wrap:nowrap"><button class="btn sm" data-hl="${H(h.id)}">불러오기</button><button class="btn sm ghost" data-hx="${H(h.id)}">⬇ 엑셀</button><button class="btn sm ghost rk-btn-d" data-hd="${H(h.id)}">삭제</button></div></div>`;
    }).join("") || `<div class="rk-card rk-empty">${S.hist.length ? "검색 결과가 없어요" : "아직 저장된 기록이 없어요. 작업 화면에서 엑셀로 저장하면 여기에 쌓여요."}</div>`;
  }
  async function readData(id) {
    const { data, error } = await sb.from("lookup").select("k,v").eq("ns", NS.data).eq("k", id);
    if (error || !data || !data[0]) throw new Error("저장된 본문을 찾지 못했어요");
    return data[0].v[0];
  }
  async function loadRec(id) {
    try {
      const h = S.hist.find(x => x.id === id), d = await readData(id), p = parseAoa(d.aoa);
      S.file = { name: h.file, aoa: d.aoa, hs: d.hs && d.hs.length ? d.hs : REASONS.slice(), ...p }; S.rows = p.rows;
      S.MAN = {}; S.RS = {}; (d.conf || []).forEach((c, i) => S.MAN[i] = c); (d.rs || []).forEach((v, i) => { if (v) S.RS[i] = v; });
      S.order = d.order || "due"; S.short = d.short || "zero"; S.curId = id; S.curKey = h._k; S.loadedNote = h.at.slice(0, 16);
      S.filter = "all"; S.q = ""; S.ct = ""; S.sort = { k: null, d: 1 }; S.tab = "work";
      await Promise.all([loadStock(), loadHolds(), loadMaps()]); draw(); say("이전 기록을 불러왔어요");
    } catch (e) { say("불러오지 못했어요: " + (e.message || e), true); }
  }
  async function delRec(id) {
    const h = S.hist.find(x => x.id === id);
    try {
      let r = await sb.from("lookup").delete().eq("ns", NS.hist).eq("k", h._k); if (r.error) throw r.error;
      r = await sb.from("lookup").delete().eq("ns", NS.data).eq("k", id); if (r.error) throw r.error;
      S.hist = S.hist.filter(x => x.id !== id); if (S.curId === id) { S.curId = null; S.curKey = null; }
      draw(); say("기록을 삭제했어요");
    } catch (e) { say("삭제하지 못했어요: " + (e.message || e), true); }
  }

  // ---------- 엑셀 저장 ----------
  function buildWb(aoa0, hs, rows, conf, rsv, c) {
    const aoa = aoa0.map(r => (r || []).slice()), w = Math.max(c.conf, c.rs) + 1;
    rows.forEach((r, i) => {
      const row = aoa[r.ai]; while (row.length < w) row.push(null);
      const asStr = typeof aoa0[r.ai][c.qty] === "string";
      row[c.conf] = asStr ? String(conf[i]) : conf[i];
      row[c.rs] = conf[i] < r.q && rsv[i] ? rsv[i] : null;
    });
    const ws = XLSX.utils.aoa_to_sheet(aoa); ws["!cols"] = (aoa[0] || []).map((v, i) => ({ wch: i === c.nm ? 50 : i === c.rs ? 40 : 14 }));
    const ws2 = XLSX.utils.aoa_to_sheet(hs.map(t => [t])), wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "상품목록"); XLSX.utils.book_append_sheet(wb, ws2, "hiddenSheet");
    wb.Workbook = { Sheets: [{ Hidden: 0 }, { Hidden: 1 }] };
    return wb;
  }
  async function save() {
    if (!S.file || S.busy) return;
    const n = S.rows.filter((r, i) => needRs(i)).length;
    if (n) { S.filter = "need"; paintWork(); say(`납품부족사유가 비어 있는 ${n}건이 있어요. 먼저 선택해 주세요`, true); return; }
    S.busy = true;
    try {
      const conf = S.res.map(x => x.c), rsv = S.rows.map((r, i) => effRs(i));
      XLSX.writeFile(buildWb(S.file.aoa, S.file.hs, S.rows, conf, rsv, S.file.c), "PO_재고체크완료.xlsx");
      const q = S.rows.reduce((t, r) => t + r.q, 0), c = conf.reduce((t, v) => t + v, 0);
      const id = S.curId || uid(), k = S.curKey || `${stamp()}_${id}`;
      const sum = { id, at: stamp(), file: S.file.name, n: S.rows.length, po: new Set(S.rows.map(r => r.po)).size, q, c, miss: S.rows.filter((r, i) => conf[i] < r.q).length, hold: S.res.filter(x => x.h).length };
      let r = await sb.from("lookup").upsert({ ns: NS.data, k: id, v: [{ aoa: S.file.aoa, hs: S.file.hs, conf, rs: rsv, order: S.order, short: S.short }] }); if (r.error) throw r.error;
      r = await sb.from("lookup").upsert({ ns: NS.hist, k, v: [sum] }); if (r.error) throw r.error;
      S.curId = id; S.curKey = k; await loadHist(); draw(); say("엑셀로 저장하고 ‘이전 기록’에도 보존했어요");
    } catch (e) { console.error(e); say("기록 저장 중 문제가 생겼어요: " + (e.message || e), true); }
    S.busy = false;
  }
  async function dlRec(id) {
    try {
      const d = await readData(id), p = parseAoa(d.aoa), h = S.hist.find(x => x.id === id);
      XLSX.writeFile(buildWb(d.aoa, d.hs && d.hs.length ? d.hs : REASONS, p.rows, d.conf, d.rs, p.c), "PO_재고체크완료.xlsx"); say("엑셀을 다시 만들었어요");
    } catch (e) { say("엑셀을 만들지 못했어요: " + (e.message || e), true); }
  }

  // ---------- 모달 : 알림 SKU / 수동 연결 ----------
  function overlay(html) {
    closeOv(); const o = document.createElement("div"); o.className = "rk-ov"; o.id = "rk-ov"; o.innerHTML = `<div class="rk-md">${html}</div>`; document.body.append(o);
    o.addEventListener("mousedown", e => { if (e.target === o) closeOv(); }); return o;
  }
  const closeOv = () => { document.getElementById("rk-ov")?.remove(); };
  const skuLbl = r => `${H(r.name)}${r.color ? ` <small>(${H(r.color)})</small>` : ""}`;
  const search = (t, n = 8) => { const q = t.trim().toLowerCase(); if (!q) return []; return S.stock.filter(r => (r.name + " " + r.code + " " + r.color + " " + r.bc).toLowerCase().includes(q)).slice(0, n); };
  let pickSku = null;
  function holdModal(pre) {
    pickSku = pre || null;
    const o = overlay(`<div class="rk-flex"><h3>🔔 알림 SKU 관리</h3><span class="rk-sp"></span><button class="btn sm ghost" data-x="1">닫기</button></div>
      <div class="rk-sub">재고가 있어도 특정일까지 내보내면 안 되는 상품을 미리 등록하세요. 발주서에 해당 SKU가 있으면 표시·경고하고, 지정해 둔 납품부족사유를 자동으로 채웁니다. 기간이 지나면 자동으로 꺼져요.</div>
      <div class="rk-fg"><label>SKU (ERP 상품 검색)<input type="text" id="rkh-s" placeholder="상품명 / 상품코드 / 바코드" autocomplete="off"></label><div id="rkh-pl" class="rk-pl" style="display:none"></div><div id="rkh-pk" class="rk-sub"></div>
        <div class="two"><label>~ 까지 보류<input type="date" id="rkh-u"></label><label>적용 방식<select id="rkh-m"><option value="warn">알림만 표시</option><option value="block">확정수량 0 자동 처리</option></select></label></div>
        <label>납품부족사유 (미리 지정)<select id="rkh-r"><option value="">지정 안 함 (발주 시 직접 선택)</option>${reasons().map(t => `<option>${H(t)}</option>`).join("")}</select></label>
        <button class="btn" data-hadd="1">＋ 알림 SKU 추가</button></div><div id="rkh-l"></div>`);
    o.querySelector("[data-x]").onclick = closeOv; paintPick(); paintHolds();
    const s = o.querySelector("#rkh-s"); s.addEventListener("input", () => {
      const l = search(s.value), pl = o.querySelector("#rkh-pl"); pl.style.display = l.length ? "" : "none";
      pl.innerHTML = l.map(r => `<div data-pk="${H(r.idx)}"><b>${skuLbl(r)}</b><br><small>${H(r.code)} · 재고 ${NF.format(r.stock)}개</small></div>`).join("");
    });
    o.addEventListener("click", e => {
      const pk = e.target.closest("[data-pk]"); if (pk) { pickSku = S.byIdx.get(pk.dataset.pk); o.querySelector("#rkh-pl").style.display = "none"; s.value = ""; paintPick(); return; }
      if (e.target.closest("[data-hadd]")) return addHold();
      const hd = e.target.closest("[data-hdel]"); if (hd) delHold(hd.dataset.hdel);
    });
  }
  function paintPick() { const el = document.getElementById("rkh-pk"); if (el) el.innerHTML = pickSku ? `선택됨: <b style="color:var(--tx)">${skuLbl(pickSku)}</b> · ${H(pickSku.code)} · 현재 재고 ${NF.format(pickSku.stock)}개` : ""; }
  function paintHolds() {
    const el = document.getElementById("rkh-l"); if (!el) return; const t = today();
    el.innerHTML = S.holds.slice().sort((a, b) => (b.until >= t) - (a.until >= t) || a.until.localeCompare(b.until)).map(h => { const on = h.until >= t, e = S.byIdx.get(String(h.key));
      return `<div class="rk-hi ${on ? "" : "off"}"><div class="t"><b>${H((h.name || "").slice(0, 34))}</b><span class="rk-sp"></span><span class="rk-b ${on ? "hold" : "zero"}">${on ? "~" + md(h.until) + "까지" : "기간 만료"}</span><button class="btn sm ghost rk-btn-d" data-hdel="${H(h.key)}">삭제</button></div>
        <div class="m">${H(h.code || "")} · 현재 ERP 재고 ${e ? NF.format(e.stock) + "개" : "-"} · ${h.mode === "block" ? "확정 0 자동 처리" : "알림만"}<br>납품부족사유: ${h.rs ? `<b>${H(h.rs)}</b>` : "지정 안 함"}</div></div>`; }).join("") || `<div class="rk-empty">등록된 알림 SKU가 없어요</div>`;
  }
  async function addHold() {
    const u = document.getElementById("rkh-u").value, m = document.getElementById("rkh-m").value, rs = document.getElementById("rkh-r").value;
    if (!pickSku) return say("SKU를 검색해서 선택해 주세요", true); if (!u) return say("보류 기한(날짜)을 입력해 주세요", true);
    if (m === "block" && !rs) return say("확정수량 0 자동 처리는 납품부족사유를 지정해 주세요", true);
    const rec = { key: pickSku.idx, code: pickSku.code, name: pickSku.name + (pickSku.color ? ` (${pickSku.color})` : ""), until: u, mode: m, rs, at: stamp() };
    const { error } = await sb.from("lookup").upsert({ ns: NS.hold, k: rec.key, v: [rec] });
    if (error) return say("저장하지 못했어요: " + error.message, true);
    S.holds = S.holds.filter(h => String(h.key) !== rec.key).concat(rec); pickSku = null; paintPick(); paintHolds(); paintBar(); document.getElementById("rkh-s").value = "";
    if (S.file) { calc(); paintWork(); } say("알림 SKU를 저장했어요");
  }
  async function delHold(key) {
    const { error } = await sb.from("lookup").delete().eq("ns", NS.hold).eq("k", String(key)); if (error) return say("삭제하지 못했어요: " + error.message, true);
    S.holds = S.holds.filter(h => String(h.key) !== String(key)); paintHolds(); paintBar(); if (S.file) { calc(); paintWork(); } say("삭제했어요");
  }
  function mapModal(i) {
    const r = S.rows[i];
    const o = overlay(`<div class="rk-flex"><h3>ERP 상품 연결</h3><span class="rk-sp"></span><button class="btn sm ghost" data-x="1">닫기</button></div>
      <div class="rk-sub">쿠팡 상품: <b style="color:var(--tx)">${H(r.nm)}</b><br>바코드 ${H(r.bc)} — 한 번 연결해 두면 다음 발주서부터 자동으로 연결돼요.</div>
      <div class="rk-fg"><label>ERP 상품 검색<input type="text" id="rkm-s" placeholder="상품명 / 상품코드" autocomplete="off"></label><div id="rkm-pl" class="rk-pl" style="display:none"></div></div>`);
    o.querySelector("[data-x]").onclick = closeOv; const s = o.querySelector("#rkm-s"); s.focus();
    s.value = (r.nm.match(/[A-Z]{2}-[A-Z0-9-]+/) || [""])[0]; const fill = () => { const l = search(s.value, 10), pl = o.querySelector("#rkm-pl"); pl.style.display = l.length ? "" : "none"; pl.innerHTML = l.map(x => `<div data-mp="${H(x.idx)}"><b>${skuLbl(x)}</b><br><small>${H(x.code)} · 재고 ${NF.format(x.stock)}개</small></div>`).join(""); };
    s.addEventListener("input", fill); fill();
    o.addEventListener("click", async e => {
      const mp = e.target.closest("[data-mp]"); if (!mp) return;
      const { error } = await sb.from("lookup").upsert({ ns: NS.map, k: r.bc, v: [mp.dataset.mp] }); if (error) return say("저장하지 못했어요: " + error.message, true);
      S.maps.set(r.bc, mp.dataset.mp); closeOv(); calc(); paintWork(); say("연결했어요");
    });
  }

  // ---------- 이벤트 ----------
  function onClick(e) {
    const t = e.target, g = s => t.closest(s);
    let el;
    if ((el = g("[data-tab]"))) { S.tab = el.dataset.tab; if (S.tab === "hist" && !S.histLoaded) loadHist().then(() => { if (S.tab === "hist") draw(); }); draw(); return; }
    if ((el = g("[data-act]"))) {
      const a = el.dataset.act;
      if (a === "pick") return document.getElementById("rk-file").click();
      if (a === "refresh") return refresh(true);
      if (a === "holds") return holdModal();
      if (a === "reset") { S.MAN = {}; S.RS = {}; S.loadedNote = null; calc(); paintWork(); return say("자동 계산값으로 되돌렸어요"); }
      if (a === "recalc") { S.MAN = {}; S.loadedNote = null; refresh(true).then(() => say("현재 ERP 재고로 다시 계산했어요")); return; }
      if (a === "closenote") { S.loadedNote = null; return paintWork(); }
      if (a === "save") return save();
    }
    if ((el = g("[data-f]"))) { S.filter = el.dataset.f; return paintWork(); }
    if ((el = g("[data-sort]"))) { const k = el.dataset.sort; S.sort = S.sort.k !== k ? { k, d: 1 } : S.sort.d === 1 ? { k, d: -1 } : { k: null, d: 1 }; return paintWork(); }
    if ((el = g("[data-map]"))) return mapModal(+el.dataset.map);
    if ((el = g("[data-bell]"))) { const x = S.res[+el.dataset.bell]; return holdModal(x && x.e); }
    if ((el = g("[data-hl]"))) return loadRec(el.dataset.hl);
    if ((el = g("[data-hx]"))) return dlRec(el.dataset.hx);
    if ((el = g("[data-hd]"))) {
      const id = el.dataset.hd; if (S.delArm !== id) { S.delArm = id; paintHist(); const b = document.querySelector(`[data-hd="${id}"]`); if (b) { b.classList.add("go"); b.textContent = "정말 삭제?"; } setTimeout(() => { if (S.delArm === id) { S.delArm = null; if (S.tab === "hist") paintHist(); } }, 2500); return; }
      S.delArm = null; return delRec(id);
    }
  }
  function onChange(e) {
    const t = e.target;
    if (t.id === "rk-file") { if (t.files[0]) readFile(t.files[0]); t.value = ""; return; }
    if (t.id === "rk-bulk") { const v = t.value; if (!v) return; S.rows.forEach((r, i) => { if (needRs(i)) S.RS[i] = v; }); paintWork(); return say("사유 미선택 행에 일괄 적용했어요"); }
    if (t.dataset.opt) { const k = t.dataset.opt; S[k] = t.value; if (k === "ct") return paintWork(); calc(); return paintWork(); }
    if (t.dataset.q != null) { const i = +t.dataset.q; S.MAN[i] = Math.max(0, Math.min(+t.value || 0, S.rows[i].q)); calc(); return paintWork(); }
    if (t.dataset.rs != null) { S.RS[+t.dataset.rs] = t.value; return paintWork(); }
  }
  function onInput(e) { const t = e.target; if (t.id === "rk-q") { S.q = t.value; paintWork(); } else if (t.id === "rk-hq") paintHist(); }

  // ---------- 새로고침 (5분마다) ----------
  const paintBar = () => { const st = document.querySelector("#rk-root > .rk-card"); if (st && S.tab === "work") st.outerHTML = stockBar(); };
  async function refresh(manual) {
    if (!root() || !S.file && !manual) return;
    await loadStock(); if (S.tab === "work" && root()) { paintBar(); if (S.file) { calc(); paintWork(); } }
    if (manual) say("ERP 재고를 다시 불러왔어요");
  }
  setInterval(() => { if (location.hash.startsWith("#/" + ROUTE) && !document.hidden && !document.getElementById("rk-ov")) refresh(false); }, 5 * 60 * 1000);

  // ---------- 끌어다 놓기 (화면 어디든) ----------
  let glob = null, dragN = 0;
  const active = () => !!root(), hasFiles = e => e.dataTransfer && [...(e.dataTransfer.types || [])].includes("Files");
  document.addEventListener("dragenter", e => { if (!active() || !hasFiles(e)) return; dragN++; if (!glob) { glob = document.createElement("div"); glob.className = "rk-glob"; glob.textContent = "📄 여기에 놓으면 발주서를 불러와요"; document.body.append(glob); } glob.classList.add("on"); });
  document.addEventListener("dragleave", e => { if (!glob) return; dragN = Math.max(0, dragN - 1); if (!dragN) glob.classList.remove("on"); });
  document.addEventListener("dragover", e => { if (active() && hasFiles(e)) e.preventDefault(); });
  document.addEventListener("drop", e => {
    if (!active() || !hasFiles(e)) return; e.preventDefault(); dragN = 0; glob && glob.classList.remove("on");
    if (S.tab !== "work") { S.tab = "work"; draw(); } const f = [...e.dataTransfer.files].find(x => /\.xlsx?$/i.test(x.name)); if (f) readFile(f); else say("엑셀 파일(.xlsx)을 놓아 주세요", true);
  });

  // ---------- 왼쪽 메뉴 + 라우팅 ----------
  const baseRg = window.RgUtil;
  window.RgUtil = a => (baseRg ? baseRg(a) : "") + `<a class="rw ${a === ROUTE ? "on" : ""}" href="#/${ROUTE}" title="로켓배송 발주확정"><span class="ic">🚀</span><span class="lb">로켓배송 발주확정</span></a>`;
  const base = window.QuoteView;
  window.QuoteView = shell => {
    if (!location.hash.startsWith("#/" + ROUTE)) return base(shell);
    shell(ROUTE, `<div class="ph"><div><h1>로켓배송 발주확정</h1><div class="sub"><span>쿠팡 발주서를 올리면 DADA-ERP 출고가능재고 기준으로 확정수량을 채우고, 결과를 엑셀로 저장해요.</span></div></div></div><div id="rk-root"></div>`);
    const r = root(); r.addEventListener("click", onClick); r.addEventListener("change", onChange); r.addEventListener("input", onInput);
    draw();
    Promise.all([loadStock(), loadHolds(), loadMaps(), S.histLoaded ? 0 : loadHist()]).then(() => { if (root()) draw(); });
  };
})();
