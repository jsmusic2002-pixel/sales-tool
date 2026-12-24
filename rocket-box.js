// =====================================================================
// 업무 유틸리티 > 로켓배송 합포장·송장  (#/util/rocket-box)
//  쉽먼트 원본 → (센터 정렬 · 박스 나누기) → DADA-ERP 업로드 파일 → 송장번호 채우기 → 쿠팡 업로드용 쉽먼트 파일
//  - 핵심 규칙: 쉽먼트 파일과 DADA-ERP 파일은 '행 목록 하나'에서 같이 만들어 행 위치가 항상 같다.
//  - 박스 한도: 패키지 부피 합 약 75L · 약 22kg (과거 2026년 기록 분석 결과). 센터 전체가 한 박스에 들어가면 박스번호는 공란.
//  - DB: lookup ns "rbox/logi" (바코드 → [상품명, 부피L, 무게kg, 입수수량, 패키지크기]) · "rbox/center" (물류센터 → [연락처1, 연락처2, 우편번호, 주소])
// index.html 의 rocket-po.js 아래에 <script src="rocket-box.js"></script>
// =====================================================================
(() => {
  "use strict";
  const NF = new Intl.NumberFormat("ko-KR"), pad = n => String(n).padStart(2, "0");
  const H = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const NS = { logi: "rbox/logi", center: "rbox/center" };
  const ROUTE = "util/rocket-box", CAP = 75, WCAP = 22, LS = "rbox_work_v1";
  const PAL = ["#e8f1ff", "#eaf7ee", "#fff3e0", "#f3e8ff", "#e0f7f6", "#fde8ef", "#f6f3dc", "#e9ecf5"];
  const say = (m, bad) => { try { toast(m, bad); setTimeout(() => toast(""), 2800); } catch (e) {} };
  const str = v => (v == null ? "" : String(v).trim());
  const cmpDesc = (a, b) => (a < b ? 1 : a > b ? -1 : 0);

  const S = { tab: "work", step: 1, name: "", b64: "", rows: [], cen: "", view: "card", logi: new Map(), centers: new Map(), dbLoaded: false, dbAt: {}, inv: null, uid: 1, pop: null, unknown: [] };
  const root = () => document.getElementById("rb-root");
  const hot = () => location.hash.startsWith("#/" + ROUTE);

  // ---------- 스타일 ----------
  const css = document.createElement("style");
  css.textContent = `
.rb-tabs{display:flex;gap:4px;border-bottom:1px solid var(--line);margin:0 0 16px}.rb-tabs button{border:0;background:none;color:var(--mut);height:40px;padding:0 16px;border-radius:0;box-shadow:none;border-bottom:2px solid transparent;font-weight:600}
.rb-tabs button:hover{color:var(--pri);filter:none}.rb-tabs button.on{color:var(--pri);border-color:var(--pri)}
.rb-steps{display:flex;margin-bottom:16px}.rb-st{flex:1;position:relative;padding:11px 12px 11px 50px;background:var(--card);border:1px solid var(--line);cursor:pointer;min-height:64px}
.rb-st:first-child{border-radius:12px 0 0 12px}.rb-st:last-child{border-radius:0 12px 12px 0}.rb-st+.rb-st{border-left:0}
.rb-st .n{position:absolute;left:13px;top:15px;width:27px;height:27px;border-radius:50%;background:var(--line);color:var(--mut);display:grid;place-items:center;font-weight:800;font-size:13px}
.rb-st b{display:block;font-size:14px}.rb-st span{font-size:12px;color:var(--mut)}
.rb-st.cur{background:var(--pri2);border-color:var(--pri)}.rb-st.cur .n{background:var(--pri);color:#fff}
.rb-st.done .n{background:#12a150;color:#fff;font-size:0}.rb-st.done .n:after{content:"✓";font-size:14px}
.rb-guide{background:var(--pri2);border:1px solid #c7d2fe;border-radius:10px;padding:11px 16px;margin-bottom:14px;display:flex;gap:10px}.rb-guide b{color:var(--pri)}
.rb-card{background:var(--card);border:1px solid var(--line);border-radius:var(--r);padding:18px 20px;margin-bottom:14px;box-shadow:var(--sh)}
.rb-drop{border:2px dashed #c7d2fe;background:var(--pri2);border-radius:var(--r);padding:30px 20px;text-align:center;cursor:pointer;color:var(--mut)}.rb-drop:hover,.rb-drop.hot{border-color:var(--pri);color:var(--pri)}
.rb-drop b{display:block;font-size:16px;color:var(--tx);margin-bottom:4px}.rb-drop.has{border-color:#12a150;background:#e5f7ef;border-style:solid}.rb-drop.has b{color:#0f7d3f}
.rb-tiles{display:flex;gap:12px;flex-wrap:wrap;margin-bottom:12px}.rb-tile{flex:1;min-width:140px;background:var(--bg);border:1px solid var(--line);border-radius:10px;padding:9px 14px}.rb-tile .l{font-size:12px;color:var(--mut)}.rb-tile .v{font-size:22px;font-weight:800}
.rb-flex{display:flex;gap:10px;align-items:center;flex-wrap:wrap}.rb-sp{flex:1}.rb-mut{color:var(--mut)}
.rb-lock{display:inline-flex;gap:6px;background:#e5f7ef;color:#0f7d3f;border-radius:8px;padding:4px 10px;font-weight:700;font-size:13px}
.rb-ctabs{display:flex;gap:6px;margin:4px 0 14px;flex-wrap:wrap}.rb-ctab{padding:6px 14px;border:1px solid var(--line);border-radius:99px;cursor:pointer;color:#16181d}.rb-ctab.on{background:var(--pri);color:#fff;border-color:var(--pri)}
.rb-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(360px,1fr));gap:12px}
.rb-box{border:1px solid var(--line);border-radius:12px;background:var(--card);overflow:hidden}.rb-box.over{border-color:#d4382c}
.rb-bh{padding:10px 12px;background:var(--bg);border-bottom:1px solid var(--line)}.rb-bh .t{font-weight:800;display:flex;justify-content:space-between;gap:6px}.rb-bh .t em{font-style:normal;color:var(--pri);font-size:13px}
.rb-bar{height:7px;background:var(--line);border-radius:4px;margin:6px 0 3px;overflow:hidden}.rb-bar i{display:block;height:100%;background:#12a150}.rb-bar i.w{background:#d97706}.rb-bar i.e{background:#d4382c}
.rb-bm{font-size:12px;color:var(--mut);display:flex;justify-content:space-between}
.rb-it{display:grid;grid-template-columns:1fr auto;gap:2px 8px;padding:8px 12px;border-bottom:1px solid var(--line2);align-items:center}.rb-it:last-child{border-bottom:0}
.rb-it .nm{font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.rb-it .no{font-size:11px;color:var(--mut2)}.rb-it .q{font-weight:800;text-align:right}
.rb-it .ac{grid-column:1/3;display:flex;gap:6px;align-items:center;font-size:12px}.rb-it.sp{background:#fffaf0}.rb-it select,.rb-pm select,.rb-pm input{min-height:30px;padding:2px 8px;font-size:12.5px;margin:0;width:auto}
.rb-tag{font-size:11px;background:#fef3c7;color:#92400e;border-radius:5px;padding:0 6px;font-weight:600}.rb-it button.sm,.rb-tw button.sm{height:26px;padding:0 9px;font-size:12px}
.rb-tw{overflow:auto;border:1px solid var(--line);border-radius:var(--r);max-height:62vh}.rb-t{border-collapse:collapse;width:100%}.rb-t th{position:sticky;top:0;background:var(--card);z-index:2;padding:7px 10px;font-size:12px;color:var(--mut);text-align:left;border-bottom:1px solid var(--line);white-space:nowrap}
.rb-t td{padding:6px 10px;border-bottom:1px solid rgba(0,0,0,.05);font-size:13px;white-space:nowrap;color:#16181d;height:auto;max-width:none;overflow:visible}.rb-t td.nm{white-space:normal;min-width:240px}.rb-t select{min-height:28px;padding:1px 6px;font-size:12.5px;margin:0;width:auto}
.rb-chk{display:flex;gap:8px;padding:5px 0}.rb-chk .o{color:#12a150;font-weight:800}.rb-chk .x{color:#d4382c;font-weight:800}
.rb-warn{background:#fff1f0;border:1px solid #f6c7c2;color:#9f1d12;border-radius:var(--r);padding:10px 16px;margin-bottom:12px;font-size:13px}
.rb-ov{position:fixed;inset:0;background:rgba(15,23,42,.45);z-index:100;display:grid;place-items:center}.rb-pm{background:var(--card);border-radius:14px;padding:22px;width:400px;max-width:92vw}
.rb-nav{display:flex;justify-content:space-between;align-items:center;margin-top:14px;gap:10px}.rb-big{height:44px;padding:0 24px;font-size:15px;font-weight:700}
.rb-glob{position:fixed;inset:0;z-index:200;background:rgba(79,70,229,.16);border:4px dashed var(--pri);display:none;align-items:center;justify-content:center;font-size:22px;font-weight:800;color:var(--pri);pointer-events:none}.rb-glob.on{display:flex}
`;
  document.head.appendChild(css);

  // ---------- DB (물류리스트 · 센터DB) ----------
  async function loadDb() {
    const get = async ns => { const out = []; for (let f = 0; ; f += 1000) { const { data, error } = await sb.from("lookup").select("k,v").eq("ns", ns).order("k").range(f, f + 999); if (error) throw error; out.push(...data); if (data.length < 1000) break; } return out; };
    try {
      S.logi = new Map((await get(NS.logi)).map(r => [r.k, r.v])); S.centers = new Map((await get(NS.center)).map(r => [r.k, r.v])); S.dbLoaded = true;
    } catch (e) { say("DB를 불러오지 못했어요: " + (e.message || e), true); }
  }
  const num3 = s => { const m = String(s || "").match(/[\d.]+/g); return m && m.length >= 3 ? m.slice(0, 3).map(Number) : null; };
  function parseLogi(wb) {   // 물류리스트(메인·폰케이스·강화유리 등 모든 시트): 바코드 · 패키지 사이즈 · 무게(g) · 입수수량
    const out = new Map();
    for (const sn of wb.SheetNames) {
      const aoa = XLSX.utils.sheet_to_json(wb.Sheets[sn], { header: 1, defval: null, raw: true });
      const hi = aoa.slice(0, 6).findIndex(r => (r || []).some(c => /바코드/.test(str(c))));
      if (hi < 0) continue;
      const h = aoa[hi].map(c => str(c).replace(/\s+/g, ""));
      const cb = h.findIndex(x => /바코드/.test(x)), cn = h.findIndex(x => /상품명/.test(x)), cp = h.findIndex(x => /사이즈/.test(x)), cw = h.findIndex(x => /무게\(g\)/.test(x)), cq = h.findIndex(x => /입수수량/.test(x));
      if (cb < 0 || cp < 0) continue;
      for (const r of aoa.slice(hi + 1)) {
        const bc = str(r[cb]); if (!/^\d{6,}|^[A-Za-z]\d{5,}/.test(bc)) continue;
        const d = num3(r[cp]), g = Number(r[cw]) || 0, q = Number(r[cq]) || 0;
        out.set(bc, [str(r[cn]), d ? +(d[0] * d[1] * d[2] / 1e6).toFixed(4) : 0, +(g / 1000).toFixed(3), q, d ? d.join("x") : ""]);
      }
    }
    return out;
  }
  function parseCenter(wb) {
    const out = new Map();
    for (const sn of wb.SheetNames) {
      const aoa = XLSX.utils.sheet_to_json(wb.Sheets[sn], { header: 1, defval: null, raw: true });
      const hi = aoa.slice(0, 5).findIndex(r => (r || []).some(c => /물류센터/.test(str(c))));
      if (hi < 0) continue;
      const h = aoa[hi].map(c => str(c));
      const ix = k => h.findIndex(x => x.includes(k));
      for (const r of aoa.slice(hi + 1)) { const k = str(r[ix("물류센터")]); if (!k) continue; out.set(k, [str(r[ix("연락처1")]), str(r[ix("연락처2")]), str(r[ix("우편번호")]), str(r[ix("주소")])]); }
      if (out.size) break;
    }
    return out;
  }
  async function importDb(kind, file) {
    try {
      const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
      const m = kind === "logi" ? parseLogi(wb) : parseCenter(wb);
      if (!m.size) throw new Error(kind === "logi" ? "물류리스트에서 바코드·패키지 사이즈를 찾지 못했어요." : "물류센터DB에서 '물류센터' 열을 찾지 못했어요.");
      const recs = [...m].map(([k, v]) => ({ ns: NS[kind], k, v }));
      for (let i = 0; i < recs.length; i += 500) { const { error } = await sb.from("lookup").upsert(recs.slice(i, i + 500)); if (error) throw error; }
      S[kind === "logi" ? "logi" : "centers"] = new Map([...S[kind === "logi" ? "logi" : "centers"], ...m]);
      S.dbAt[kind] = new Date().toLocaleString("ko-KR"); say(`${kind === "logi" ? "물류리스트" : "물류센터DB"} ${NF.format(m.size)}건을 저장했어요`); draw();
    } catch (e) { say("불러오기 실패: " + (e.message || e), true); }
  }

  // ---------- 쉽먼트 읽기 ----------
  const B64 = {
    enc: buf => { let s = ""; const u = new Uint8Array(buf); for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); },
    dec: b => { const s = atob(b), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u.buffer; } };
  const COLS = ["발주번호", "물류센터", "입고유형", "입고예정일", "상품번호", "상품바코드", "상품이름", "확정수량", "송장번호", "납품수량"];
  function sheetOf(wb) { return wb.SheetNames.includes("상품목록") ? "상품목록" : wb.SheetNames[0]; }
  function readShip(wb) {
    const aoa = XLSX.utils.sheet_to_json(wb.Sheets[sheetOf(wb)], { header: 1, defval: null, raw: true });
    const h = (aoa[0] || []).map(c => str(c).replace(/\s+/g, ""));
    COLS.forEach((c, i) => { if (!(h[i] || "").startsWith(c)) throw new Error(`쉽먼트 파일 형식이 아니에요. ${String.fromCharCode(65 + i)}열은 '${c}'이어야 해요. (상품목록 시트 · 쿠팡에서 받은 ShipmentsUpload 파일)`); });
    const rows = aoa.slice(1).filter(r => r && (str(r[0]) || str(r[5]))).map(r => r.slice(0, 10));
    if (!rows.length) throw new Error("상품목록 시트에 행이 없어요.");
    return rows;
  }
  function mkRow(src) {
    const bc = str(src[5]), L = S.logi.get(bc), q = Number(src[9]) || Number(src[7]) || 0;
    return { id: S.uid++, src: src.map(v => v ?? null), fc: str(src[1]), po: str(src[0]), sku: str(src[4]), bc, name: str(src[6]), conf: Number(src[7]) || 0, qty: q, box: 1,
      vol: L ? L[1] : 0, wt: L ? L[2] : 0, inq: L ? L[3] : 0, known: !!L };
  }

  // ---------- 자동 박스 제안 ----------
  const rowsOf = c => S.rows.filter(r => r.fc === c);
  const centers = () => [...new Set(S.rows.map(r => r.fc))];
  const boxesOf = c => [...new Set(rowsOf(c).map(r => r.box).filter(b => b > 0))].sort((a, b) => a - b);
  const nBox = c => Math.max(1, boxesOf(c).length);
  const label = (c, b) => (boxesOf(c).length <= 1 ? "" : `★(${b}/${boxesOf(c).length})★`);
  const stat = its => { let v = 0, w = 0, p = 0; its.forEach(r => { v += r.qty * r.vol; w += r.qty * r.wt; p += r.qty; }); return { v, w, p }; };
  const cc = c => PAL[centers().indexOf(c) % PAL.length];
  const isSp = r => S.rows.some(o => o.id !== r.id && o.po === r.po && o.sku === r.sku && o.fc === r.fc);
  function renumber(c) { const m = {}; boxesOf(c).forEach((b, i) => { m[b] = i + 1; }); rowsOf(c).forEach(r => { if (r.box > 0) r.box = m[r.box]; }); }

  function propose() {
    const sorted = S.rows.map((r, i) => [r, i]).sort((a, b) => cmpDesc(a[0].fc, b[0].fc) || a[1] - b[1]).map(x => x[0]);
    const out = [];
    for (const c of [...new Set(sorted.map(r => r.fc))]) {
      const items = sorted.filter(r => r.fc === c), tot = stat(items);
      items.forEach(r => { r.box = 1; });
      if (tot.v <= CAP && tot.w <= WCAP) { out.push(...items); continue; }
      const bins = Array.from({ length: Math.max(2, Math.ceil(tot.v / CAP), Math.ceil(tot.w / WCAP)) }, () => ({ v: 0, w: 0, skus: new Set() }));
      const groups = new Map(); items.forEach(r => { (groups.get(r.bc) || groups.set(r.bc, []).get(r.bc)).push(r); });
      const order = [...groups.values()].sort((a, b) => stat(b).v - stat(a).v);
      const res = new Map();   // 원래 행 → 나뉜 행들 (첫 조각이 원래 행)
      const fitUnits = (b, r) => Math.floor(Math.min(r.vol > 0 ? (CAP - b.v) / r.vol : 1e9, r.wt > 0 ? (WCAP - b.w) / r.wt : 1e9) + 1e-9);
      for (const g of order) for (const r0 of g) {
        let remain = r0.qty; const pieces = [];
        while (remain > 0) {
          const need = remain * r0.vol <= CAP && remain * r0.wt <= WCAP ? remain : 1;   // 한 행은 가급적 쪼개지 않고, 안 들어가면 새 박스를 연다 (한 줄이 박스 한도를 넘을 때만 분리)
          const cand = bins.map((b, i) => ({ b, i, u: fitUnits(b, r0) })).filter(x => x.u >= need);
          if (!cand.length) { bins.push({ v: 0, w: 0, skus: new Set() }); continue; }
          cand.sort((x, y) => (y.b.skus.has(r0.bc) - x.b.skus.has(r0.bc)) || ((x.u >= remain ? 0 : 1) - (y.u >= remain ? 0 : 1)) || ((CAP - x.b.v) - (CAP - y.b.v)));
          const pick = cand[0], take = Math.min(remain, pick.u), p = pieces.length ? { ...r0, id: S.uid++ } : r0;
          p.qty = take; p.box = pick.i + 1; pick.b.v += take * r0.vol; pick.b.w += take * r0.wt; pick.b.skus.add(r0.bc); remain -= take; pieces.push(p);
        }
        res.set(r0, pieces);
      }
      const made = []; for (const r of items) made.push(...res.get(r));
      const used = [...new Set(made.map(r => r.box))].sort((x, y) => x - y), m = new Map(used.map((bb, i) => [bb, i + 1]));
      made.forEach(r => { r.box = m.get(r.box); }); out.push(...made);
    }
    S.rows = out; S.cen = centers()[0] || "";
  }

  // ---------- 저장/이어하기 ----------
  const save = () => { try { localStorage.setItem(LS, JSON.stringify({ name: S.name, b64: S.b64, rows: S.rows, step: S.step, uid: S.uid, at: Date.now() })); } catch (e) {} };
  const saved = () => { try { return JSON.parse(localStorage.getItem(LS) || "null"); } catch (e) { return null; } };
  const clearWork = () => { try { localStorage.removeItem(LS); } catch (e) {} };

  async function loadShipFile(f) {
    if (!S.dbLoaded) await loadDb();
    try {
      const buf = await f.arrayBuffer(), wb = XLSX.read(buf, { type: "array" }), src = readShip(wb);
      S.name = f.name; S.b64 = B64.enc(buf); S.inv = null; S.uid = 1; S.rows = src.map(mkRow);
      S.unknown = [...new Set(S.rows.filter(r => !r.known).map(r => r.bc))];
      propose(); S.step = 1; save(); say(`${src.length}행을 읽었어요`); draw();
    } catch (e) { say(e.message || String(e), true); }
  }

  // ---------- 화면 ----------
  const STEPS = [["쉽먼트 올리기", "쿠팡 원본 파일"], ["박스 나누기", "확인 · 수정"], ["DADA-ERP 파일", "받아서 업로드"], ["송장번호 올리기", "DADA에서 받은 파일"], ["쿠팡 업로드 파일", "최종 받기"]];
  const guide = t => `<div class="rb-guide"><div>💡</div><div>${t}</div></div>`;
  function stepsHtml() { return `<div class="rb-steps">${STEPS.map((s, i) => `<div class="rb-st ${S.step === i + 1 ? "cur" : ""} ${S.step > i + 1 ? "done" : ""}" data-act="go" data-n="${i + 1}"><div class="n">${i + 1}</div><b>${s[0]}</b><span>${s[1]}</span></div>`).join("")}</div>`; }
  function draw() {
    const r = root(); if (!r) return;
    r.innerHTML = `<div class="rb-tabs"><button data-act="tab" data-t="work" class="${S.tab === "work" ? "on" : ""}">작업</button><button data-act="tab" data-t="db" class="${S.tab === "db" ? "on" : ""}">DB 관리 (물류리스트 · 센터)</button></div>` +
      (S.tab === "db" ? dbHtml() : S.step === 1 ? p1() : !S.rows.length ? p1() : S.step === 2 ? p2() : S.step === 3 ? p3() : S.step === 4 ? p4() : p5());
    if (S.tab === "work") r.querySelector(".rb-tabs").insertAdjacentHTML("afterend", stepsHtml());
    if (S.pop) r.insertAdjacentHTML("beforeend", popHtml());
  }
  function dbHtml() {
    return guide("<b>처음 한 번만</b> 올려 두면 돼요. 박스 크기·무게 계산과 DADA-ERP 주소 채우기에 쓰여요. 물류리스트가 바뀌면 다시 올리면 새 값으로 덮어씁니다.") +
      `<div class="rb-card"><div class="rb-flex"><div><b style="font-size:15px">물류리스트</b> <span class="rb-mut">(바코드 · 패키지 사이즈 · 무게 · 입수수량)</span><div class="rb-mut">현재 <b>${NF.format(S.logi.size)}</b>개 등록${S.dbAt.logi ? " · 방금 갱신 " + S.dbAt.logi : ""}</div></div><div class="rb-sp"></div><label class="btn w" style="cursor:pointer">물류리스트 엑셀 올리기<input type="file" id="rb-logi" accept=".xlsx,.xls,.xlsm" hidden></label></div></div>
       <div class="rb-card"><div class="rb-flex"><div><b style="font-size:15px">물류센터 DB</b> <span class="rb-mut">(연락처 · 우편번호 · 주소)</span><div class="rb-mut">현재 <b>${NF.format(S.centers.size)}</b>개 센터 등록${S.dbAt.center ? " · 방금 갱신 " + S.dbAt.center : ""}</div></div><div class="rb-sp"></div><label class="btn w" style="cursor:pointer">99.물류센터DB 엑셀 올리기<input type="file" id="rb-cen" accept=".xlsx,.xls,.xlsm" hidden></label></div></div>`;
  }
  function p1() {
    const sv = saved(), has = S.rows.length;
    return guide("<b>1단계</b> 쿠팡에서 받은 <b>쉽먼트 엑셀 파일(행 나누기 전)</b>을 올려 주세요. 올리면 센터별로 자동 정렬하고 박스 나누기를 <b>제안</b>해 줍니다.") +
      (!S.logi.size && S.dbLoaded ? `<div class="rb-warn">⚠ 물류리스트가 아직 등록되지 않았어요. 먼저 <b>DB 관리</b> 탭에서 물류리스트 엑셀을 올려 주세요. (처음 한 번만)</div>` : "") +
      (!has && sv && sv.rows && sv.rows.length ? `<div class="rb-guide" style="background:#fff7e0;border-color:#f1d28a"><div>⏱</div><div>이전에 하던 작업이 있어요: <b>${H(sv.name)}</b> (${sv.rows.length}행) <button class="sm" data-act="resume" style="margin-left:8px">이어서 하기</button></div></div>` : "") +
      `<div class="rb-card"><label class="rb-drop ${has ? "has" : ""}" id="rb-dz" style="display:block">${has ? `<b>✓ ${H(S.name)}</b><div class="rb-mut">${S.rows.length}행 · 센터 ${centers().length}곳 읽었어요 (다른 파일을 올리면 새로 시작해요)</div>` : `<b>파일을 여기에 끌어놓거나 클릭해서 선택</b><div>쿠팡에서 내려받은 ShipmentsUpload 엑셀 (상품목록 시트)</div>`}<input type="file" id="rb-file" accept=".xlsx,.xls" hidden></label>
      <div class="rb-mut" style="margin-top:10px">· 센터는 자동으로 <b>가나다 내림차순</b>으로 정렬해요 (이천4 → 대구3 …) · 물류리스트에 없는 바코드가 있으면 알려드려요</div>
      ${has && S.unknown.length ? `<div class="rb-warn" style="margin-top:10px">⚠ 물류리스트에 없는 바코드 ${S.unknown.length}개: ${H(S.unknown.slice(0, 5).join(", "))}${S.unknown.length > 5 ? " …" : ""} — 부피를 몰라서 박스 계산에서 빠져요. DB 관리에서 물류리스트를 갱신해 주세요.</div>` : ""}
      <div class="rb-nav"><span></span><button class="pri rb-big" data-act="go" data-n="2" ${has ? "" : "disabled"}>다음: 박스 나누기 →</button></div></div>`;
  }
  function boxCard(c, b) {
    const its = rowsOf(c).filter(r => r.box === b), s = stat(its), n = boxesOf(c).length, pct = Math.min(100, s.v / CAP * 100), cls = s.v > CAP || s.w > WCAP ? "e" : s.v > CAP * .85 ? "w" : "";
    const opts = r => boxesOf(c).map(x => `<option value="${x}" ${x === r.box ? "selected" : ""}>${n > 1 ? `★(${x}/${n})★` : "박스 1"}로</option>`).join("") + `<option value="new">새 박스로</option>`;
    return `<div class="rb-box ${s.v > CAP ? "over" : ""}"><div class="rb-bh"><div class="t"><span>${n > 1 ? `★(${b}/${n})★` : `박스 1 <em>(박스번호 공란으로 출고)</em>`}</span><em>${its.length}줄 · ${NF.format(s.p)}개</em></div><div class="rb-bar"><i class="${cls}" style="width:${pct}%"></i></div><div class="rb-bm"><span>부피 ${s.v.toFixed(1)}L / ${CAP}L</span><span>무게 ${s.w.toFixed(1)}kg</span></div>${s.v > CAP || s.w > WCAP ? `<div style="color:#d4382c;font-size:12px;font-weight:700">⚠ 한도(${CAP}L · ${WCAP}kg)를 넘었어요 — 일부를 다른 박스로 옮겨 주세요</div>` : ""}</div>` +
      its.map(r => `<div class="rb-it ${isSp(r) ? "sp" : ""}"><div><div class="nm" title="${H(r.name)}">${H(r.name)}</div><div class="no">${H(r.po)} · ${H(r.bc)}${isSp(r) ? ' <span class="rb-tag">나눈 행</span>' : ""}${r.known ? "" : ' <span class="rb-tag" style="background:#fdebe9;color:#b4281d">물류리스트에 없음</span>'}</div></div><div class="q">${NF.format(r.qty)}개</div>
        <div class="ac"><select data-act="mv" data-id="${r.id}">${opts(r)}</select>${r.qty > 1 ? `<button class="sm" data-act="split" data-id="${r.id}">✂ 나누기</button>` : ""}${isSp(r) ? `<button class="sm" data-act="merge" data-id="${r.id}">합치기</button>` : ""}<span class="rb-mut" style="margin-left:auto">확정 ${NF.format(r.conf)}</span></div></div>`).join("") + `</div>`;
  }
  function p2() {
    const cs = centers(), nb = cs.reduce((a, c) => a + nBox(c), 0), sp = S.rows.filter(isSp).length;
    if (!cs.includes(S.cen)) S.cen = cs[0];
    let h = guide("<b>2단계</b> 자동으로 나눈 박스를 확인하세요. 박스 하나는 <b>약 75L · 22kg</b>까지 들어가요(넘으면 빨간색). 품목의 <b>박스 선택</b>으로 옮기거나 <b>✂ 나누기</b>로 수량을 쪼갤 수 있어요. 박스가 1개뿐인 센터는 박스번호가 <b>공란</b>으로 나가요.");
    h += `<div class="rb-card"><div class="rb-tiles"><div class="rb-tile"><div class="l">센터</div><div class="v">${cs.length}곳</div></div><div class="rb-tile"><div class="l">총 박스</div><div class="v">${nb}개</div></div><div class="rb-tile"><div class="l">전체 행 수</div><div class="v">${S.rows.length}행</div></div><div class="rb-tile"><div class="l">나눠진 행</div><div class="v">${sp}행</div></div></div>
      <div class="rb-flex"><span class="rb-lock">🔗 쉽먼트 파일과 DADA-ERP 파일은 ${S.rows.length}행이 같은 순서로 만들어져요</span><div class="rb-sp"></div><button data-act="repro">↺ 자동 제안으로 되돌리기</button><button data-act="view">${S.view === "table" ? "박스 카드로 보기" : "행 순서 표로 보기"}</button></div></div>`;
    if (S.view === "table") h += tblHtml();
    else h += `<div class="rb-ctabs">${cs.map(c => `<div class="rb-ctab ${c === S.cen ? "on" : ""}" style="${c === S.cen ? "" : "background:" + cc(c)}" data-act="cen" data-c="${H(c)}">${H(c)} · ${nBox(c)}박스</div>`).join("")}</div><div class="rb-grid">${boxesOf(S.cen).map(b => boxCard(S.cen, b)).join("")}</div>`;
    return h + `<div class="rb-nav"><button data-act="go" data-n="1">← 이전</button><button class="pri rb-big" data-act="go" data-n="3">다음: DADA-ERP 파일 만들기 →</button></div>`;
  }
  function tblHtml() {
    const cs = centers();
    return `<div class="rb-card"><div class="rb-mut" style="margin-bottom:8px">이 표의 <b>행 번호 순서 그대로</b> 쉽먼트 파일과 DADA-ERP 파일이 만들어져요. 박스 칸을 바꾸면 박스 카드도 같이 바뀝니다.</div>
      <div class="rb-flex" style="margin-bottom:8px">${cs.map(c => `<span style="background:${cc(c)};border:1px solid #d5dbe6;border-radius:6px;padding:2px 10px;font-weight:700;font-size:12px;color:#16181d">${H(c)} · ${rowsOf(c).length}행</span>`).join("")}</div>
      <div class="rb-tw"><table class="rb-t"><tr><th>행</th><th>센터</th><th>발주번호</th><th>바코드</th><th>상품명</th><th>확정</th><th>납품</th><th>박스번호</th></tr>${S.rows.map((r, i) => `<tr style="background:${cc(r.fc)};${i > 0 && S.rows[i - 1].fc !== r.fc ? "border-top:3px solid #94a3b8;" : ""}"><td>${i + 2}</td><td><b>${H(r.fc)}</b>${isSp(r) ? ' <span class="rb-tag">나눈 행</span>' : ""}</td><td>${H(r.po)}</td><td>${H(r.bc)}</td><td class="nm">${H(r.name)}</td><td>${NF.format(r.conf)}</td><td><b>${NF.format(r.qty)}</b></td><td><select data-act="mv" data-id="${r.id}">${boxesOf(r.fc).map(x => `<option value="${x}" ${x === r.box ? "selected" : ""}>${label(r.fc, x) || "(공란)"}</option>`).join("")}<option value="new">새 박스로</option></select></td></tr>`).join("")}</table></div></div>`;
  }
  const dadaAoa = () => {
    const d = new Date(), ymd = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
    const head = ["주문번호", "택배사", "송장번호", "연락처1", "연락처2", "우편번호", "주소", "물류센터(FC)", "상품바코드(SKU Barcode)", "상품이름(SKU Name)", "납품수량(Shipped Qty)", "박스번호"];
    return [head, ...S.rows.map((r, i) => { const c = S.centers.get(r.fc) || ["", "", "", ""]; return [`${ymd}_CP${String(i + 1).padStart(4, "0")}`, null, null, c[0] || null, c[1] || null, /^\d+$/.test(c[2]) ? Number(c[2]) : (c[2] || null), c[3] || null, r.fc, r.bc, r.name, r.qty, label(r.fc, r.box) || null]; })];
  };
  function p3() {
    const miss = centers().filter(c => !S.centers.has(c)), a = dadaAoa();
    return guide("<b>3단계</b> 아래 버튼으로 DADA-ERP 업로드용 엑셀을 받아서 <b>DADA-ERP에 업로드</b>하세요. DADA-ERP에서 송장번호가 나오면 그 파일을 <b>저장</b>해 두세요. (다음 4단계에서 사용)") +
      (miss.length ? `<div class="rb-warn">⚠ 물류센터DB에 없는 센터: <b>${H(miss.join(", "))}</b> — 연락처·주소가 비어서 나가요. DB 관리 탭에서 물류센터DB를 갱신해 주세요.</div>` : "") +
      `<div class="rb-card"><div class="rb-flex"><div><b style="font-size:16px">DADA-ERP 업로드용 파일</b><div class="rb-mut">연락처·우편번호·주소는 물류센터DB에서 자동으로 채웠어요 · ${S.rows.length}행</div></div><div class="rb-sp"></div><button class="pri rb-big" data-act="dl-dada">⬇ DADA-ERP용 엑셀 받기</button></div><div style="height:10px"></div>
      <div class="rb-tw" style="max-height:320px"><table class="rb-t"><tr><th>행</th><th>주문번호</th><th>송장번호</th><th>연락처2</th><th>주소</th><th>물류센터</th><th>바코드</th><th>상품명</th><th>납품수량</th><th>박스번호</th></tr>${a.slice(1, 15).map((r, i) => `<tr style="background:${cc(r[7])}"><td>${i + 2}</td><td>${r[0]}</td><td class="rb-mut">(비워둠)</td><td>${H(r[4] || "")}</td><td class="nm">${H((r[6] || "").slice(0, 26))}</td><td>${H(r[7])}</td><td>${H(r[8])}</td><td class="nm">${H(String(r[9]).slice(0, 26))}</td><td>${r[10]}</td><td><b>${H(r[11] || "(공란)")}</b></td></tr>`).join("")}</table></div><div class="rb-mut" style="margin-top:6px">… 총 ${S.rows.length}행 (미리보기는 앞 14행)</div>
      <div class="rb-nav"><button data-act="go" data-n="2">← 박스 다시 고치기</button><button class="pri rb-big" data-act="go" data-n="4">DADA-ERP에서 송장번호를 받았어요 →</button></div></div>`;
  }
  function p4() {
    const v = S.inv, ok = v && v.ok;
    return guide("<b>4단계</b> DADA-ERP에서 <b>송장번호를 채운 엑셀</b>을 저장해서 올려 주세요. 올리면 쉽먼트 파일의 <b>I열(송장번호)</b>에 같은 행끼리 자동으로 채워요.") +
      `<div class="rb-card"><label class="rb-drop ${ok ? "has" : ""}" style="display:block">${v ? `<b>${ok ? "✓" : "✕"} ${H(v.file)}</b>` : "<b>송장번호가 들어간 DADA-ERP 파일을 끌어놓거나 클릭</b><div>저장한 엑셀(.xlsx)</div>"}<input type="file" id="rb-inv" accept=".xlsx,.xls" hidden></label>` +
      (v ? `<div style="height:8px"></div>${v.checks.map(c => `<div class="rb-chk"><span class="${c.ok ? "o" : "x"}">${c.ok ? "✓" : "✕"}</span><div>${c.t}</div></div>`).join("")}
        ${v.bad.length ? `<div class="rb-tw" style="max-height:200px;margin-top:8px"><table class="rb-t"><tr><th>행</th><th>문제</th></tr>${v.bad.slice(0, 40).map(b => `<tr><td>${b[0]}</td><td class="nm">${H(b[1])}</td></tr>`).join("")}</table></div>` : ""}
        ${ok ? `<div class="rb-tw" style="max-height:230px;margin-top:10px"><table class="rb-t"><tr><th>센터</th><th>박스번호</th><th>송장번호</th><th>줄 수</th></tr>${v.boxes.map(b => `<tr style="background:${cc(b[0])}"><td>${H(b[0])}</td><td>${H(b[1])}</td><td>${H(b[2])}</td><td>${b[3]}</td></tr>`).join("")}</table></div>` : ""}` : "") +
      `<div class="rb-nav"><button data-act="go" data-n="3">← 이전</button><button class="pri rb-big" data-act="go" data-n="5" ${ok ? "" : "disabled"}>다음 →</button></div><div class="rb-mut" style="margin-top:8px;font-size:12px">⚠ 행이 하나라도 다르면 어느 행이 다른지 알려드리고, 쉽먼트 파일은 만들지 않아요.</div></div>`;
  }
  function p5() {
    const n = S.inv && S.inv.ok ? S.rows.length : 0;
    return guide("<b>5단계(마지막)</b> 받은 파일을 <b>쿠팡 Supplier Hub 쉽먼트 업로드</b>에 올리면 끝이에요.") +
      `<div class="rb-card" style="text-align:center;padding:36px"><div style="font-size:44px">🎉</div><h2 style="margin:6px 0">쿠팡 업로드용 쉽먼트 파일이 준비됐어요</h2><div class="rb-mut" style="margin-bottom:18px">${n}행 · I열 송장번호 ${n}개 · J열 납품수량 입력 완료 · 확정수량은 원본 그대로</div>
      <button class="rb-big" style="background:#12a150;border-color:#12a150;color:#fff" data-act="dl-ship" ${n ? "" : "disabled"}>⬇ ${H(shipName())} 받기</button>
      <div class="rb-nav" style="justify-content:center;gap:12px"><button data-act="go" data-n="4">← 이전</button><button data-act="newwork">새 작업 시작</button></div></div>`;
  }
  const shipName = () => (/^전체_/.test(S.name) ? S.name : "전체_" + S.name);
  function popHtml() {
    const r = S.rows.find(x => x.id === S.pop), n = boxesOf(r.fc).length;
    return `<div class="rb-ov" data-act="popbg"><div class="rb-pm"><h3 style="margin:0 0 6px">✂ 행 나누기</h3><div class="rb-mut" style="margin-bottom:12px">${H(r.name)}<br>현재 ${r.qty}개 (확정수량 ${r.conf}개는 그대로 복사돼요)</div>
      <div class="rb-flex" style="margin-bottom:10px">떼어낼 수량 <input type="number" id="rb-sq" min="1" max="${r.qty - 1}" value="${Math.max(1, Math.floor(r.qty / 2))}" style="width:90px">개를</div>
      <div class="rb-flex" style="margin-bottom:12px"><select id="rb-sb">${boxesOf(r.fc).map(x => `<option value="${x}">${n > 1 ? `★(${x}/${n})★` : "박스 1"}</option>`).join("")}<option value="new">새 박스</option></select>로 보내기</div>
      <div class="rb-mut" style="font-size:12px;margin-bottom:14px">나눈 행은 <b>원래 행 바로 아래</b>에 들어가요. DADA-ERP 파일에도 같은 자리에 들어갑니다.</div>
      <div class="rb-flex" style="justify-content:flex-end"><button data-act="popx">취소</button><button class="pri" data-act="dosplit">나누기</button></div></div></div>`;
  }

  // ---------- 동작 ----------
  function mv(id, v) {
    const r = S.rows.find(x => x.id === id); if (!r) return;
    r.box = v === "new" ? Math.max(0, ...rowsOf(r.fc).map(x => x.box)) + 1 : +v; renumber(r.fc); save(); draw();
  }
  function doSplit() {
    const i = S.rows.findIndex(x => x.id === S.pop), r = S.rows[i], q = Math.min(r.qty - 1, Math.max(1, Math.floor(+document.getElementById("rb-sq").value || 1))), b = document.getElementById("rb-sb").value;
    const nb = b === "new" ? Math.max(0, ...rowsOf(r.fc).map(x => x.box)) + 1 : +b;
    r.qty -= q; S.rows.splice(i + 1, 0, { ...r, id: S.uid++, qty: q, box: nb }); renumber(r.fc); S.pop = null; save(); draw();
  }
  function merge(id) {
    const r = S.rows.find(x => x.id === id), o = S.rows.find(x => x.id !== id && x.po === r.po && x.sku === r.sku && x.fc === r.fc); if (!o) return;
    const keep = S.rows.indexOf(o) < S.rows.indexOf(r) ? o : r, drop = keep === o ? r : o;
    keep.qty += drop.qty; S.rows.splice(S.rows.indexOf(drop), 1); renumber(r.fc); save(); draw();
  }
  function dlDada() {
    const ws = XLSX.utils.aoa_to_sheet(dadaAoa()); ws["!cols"] = [16, 8, 14, 14, 14, 9, 50, 12, 18, 50, 10, 12].map(w => ({ wch: w }));
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "A");
    // 바코드는 문자(텍스트)로 저장
    for (let r = 1; r <= S.rows.length; r++) { const c = ws[XLSX.utils.encode_cell({ r, c: 8 })]; if (c) { c.t = "s"; c.z = "@"; } }
    XLSX.writeFile(wb, "DADAERP_" + S.name.replace(/^전체_/, "")); S.step = 3; save();
  }
  async function readInvoice(f) {
    const checks = [], bad = [];
    try {
      const wb = XLSX.read(await f.arrayBuffer(), { type: "array" }), sn = wb.SheetNames.includes("A") ? "A" : wb.SheetNames[0];
      const aoa = XLSX.utils.sheet_to_json(wb.Sheets[sn], { header: 1, defval: null, raw: true });
      const h = (aoa[0] || []).map(c => str(c)), ci = k => h.findIndex(x => x.includes(k));
      const iI = ci("송장번호"), iC = ci("물류센터"), iB = ci("바코드"), iQ = ci("납품수량");
      if ([iI, iC, iB, iQ].some(x => x < 0)) throw new Error("DADA-ERP 업로드 양식이 아니에요. (송장번호 · 물류센터 · 상품바코드 · 납품수량 열이 필요해요)");
      const dr = aoa.slice(1).filter(r => r && (str(r[iB]) || str(r[iC])));
      const same = dr.length === S.rows.length;
      checks.push({ ok: same, t: same ? `행 수가 같아요 (${dr.length}행 = ${S.rows.length}행)` : `<b>행 수가 달라요</b> — DADA 파일 ${dr.length}행 / 작업 중인 쉽먼트 ${S.rows.length}행. 3단계에서 받은 파일의 행을 지우거나 추가하지 않았는지 확인해 주세요.` });
      const inv = [];
      if (same) dr.forEach((r, i) => {
        const x = S.rows[i], p = [];
        if (str(r[iC]) !== x.fc) p.push(`물류센터 ${str(r[iC])} ≠ ${x.fc}`);
        if (str(r[iB]).replace(/^'/, "") !== x.bc) p.push(`바코드 ${str(r[iB])} ≠ ${x.bc}`);
        if (Number(r[iQ]) !== x.qty) p.push(`납품수량 ${r[iQ]} ≠ ${x.qty}`);
        const v = str(r[iI]).replace(/\.0$/, ""); if (!v) p.push("송장번호가 비어 있어요");
        if (p.length) bad.push([i + 2, p.join(" · ")]); inv.push(v);
      });
      if (same) checks.push({ ok: !bad.length, t: !bad.length ? "모든 행의 물류센터·바코드·납품수량이 쉽먼트 파일과 같고 송장번호도 모두 있어요" : `<b>${bad.length}개 행</b>이 달라요 (아래 표 참고)` });
      const boxes = []; let ok = same && !bad.length;
      if (ok) { for (const c of centers()) for (const b of boxesOf(c)) { const rr = S.rows.map((r, i) => [r, i]).filter(([r]) => r.fc === c && r.box === b), set = new Set(rr.map(([, i]) => inv[i])); boxes.push([c, label(c, b) || "(공란)", [...set].join(" / "), rr.length]); if (set.size > 1) { ok = false; checks.push({ ok: false, t: `<b>${H(c)} ${label(c, b) || "박스 1"}</b>에 송장번호가 여러 개예요: ${H([...set].join(", "))} — DADA-ERP에서 박스번호별로 송장이 나왔는지 확인해 주세요.` }); } } }
      if (ok) { checks.push({ ok: true, t: `박스(송장) ${boxes.length}개 확인` }); S.rows.forEach((r, i) => { r.inv = inv[i]; }); }
      S.inv = { file: f.name, ok, checks, bad, boxes };
    } catch (e) { S.inv = { file: f.name, ok: false, checks: [{ ok: false, t: H(e.message || String(e)) }], bad: [], boxes: [] }; }
    save(); draw();
  }
  function dlShip() {
    const wb = XLSX.read(B64.dec(S.b64), { type: "array" }), sn = sheetOf(wb), ws = wb.Sheets[sn], old = XLSX.utils.decode_range(ws["!ref"] || "A1:L1"), last = Math.max(old.e.r, S.rows.length);
    for (let r = 1; r <= last; r++) for (let c = 0; c < 10; c++) delete ws[XLSX.utils.encode_cell({ r, c })];
    S.rows.forEach((x, i) => {
      const src = x.src.slice(); src[7] = x.src[7]; src[8] = x.inv; src[9] = x.qty;
      src.forEach((v, c) => { if (v == null || v === "") return; const n = typeof v === "number" || c === 9; ws[XLSX.utils.encode_cell({ r: i + 1, c })] = n ? { t: "n", v: Number(v) } : { t: "s", v: String(v) }; });
      // 송장번호·확정수량은 원본 형식 유지: 숫자로 저장된 파일이면 숫자, 아니면 문자
      const iv = ws[XLSX.utils.encode_cell({ r: i + 1, c: 8 })]; if (iv) { iv.t = "s"; iv.v = String(x.inv); }
      if (typeof x.src[7] !== "number") { const cf = ws[XLSX.utils.encode_cell({ r: i + 1, c: 7 })]; if (cf) { cf.t = "s"; cf.v = String(x.src[7]); } }
      if (typeof x.src[9] !== "number") { const cq = ws[XLSX.utils.encode_cell({ r: i + 1, c: 9 })]; if (cq) { cq.t = "s"; cq.v = String(x.qty); } }
    });
    ws["!ref"] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: S.rows.length, c: Math.max(old.e.c, 9) } });
    XLSX.writeFile(wb, shipName());
  }

  // ---------- 이벤트 ----------
  function onClick(e) {
    const t = e.target.closest("[data-act]"); if (!t) return;
    const a = t.dataset.act, id = +t.dataset.id;
    if (a === "popbg") { if (e.target === t) { S.pop = null; draw(); } return; }
    if (a === "tab") { S.tab = t.dataset.t; draw(); }
    else if (a === "go") { const n = +t.dataset.n; if (n > 1 && !S.rows.length) return; if (n === 4 && !S.rows.length) return; S.step = n; if (n >= 2) save(); draw(); window.scrollTo({ top: 0 }); }
    else if (a === "view") { S.view = S.view === "table" ? "card" : "table"; draw(); }
    else if (a === "cen") { S.cen = t.dataset.c; draw(); }
    else if (a === "repro") { if (confirm("직접 고친 박스 구성이 사라지고 자동 제안으로 돌아가요. 계속할까요?")) { const src = readShip(XLSX.read(B64.dec(S.b64), { type: "array" })); S.uid = 1; S.rows = src.map(mkRow); propose(); save(); draw(); } }
    else if (a === "split") { S.pop = id; draw(); }
    else if (a === "popx") { S.pop = null; draw(); }
    else if (a === "dosplit") doSplit();
    else if (a === "merge") merge(id);
    else if (a === "dl-dada") dlDada();
    else if (a === "dl-ship") dlShip();
    else if (a === "resume") { const sv = saved(); if (sv) { if (!S.dbLoaded) loadDb().then(() => { }); S.name = sv.name; S.b64 = sv.b64; S.rows = sv.rows; S.uid = sv.uid || 1000; S.step = sv.step || 2; S.cen = centers()[0] || ""; S.inv = S.rows.length && S.rows.every(r => r.inv) ? { file: "(이전에 확인한 송장번호)", ok: true, checks: [{ ok: true, t: "이전에 확인한 송장번호를 불러왔어요" }], bad: [], boxes: [] } : null; draw(); } }
    else if (a === "newwork") { if (confirm("현재 작업을 지우고 새로 시작할까요?")) { clearWork(); S.rows = []; S.name = ""; S.b64 = ""; S.inv = null; S.step = 1; draw(); } }
  }
  function onChange(e) {
    const t = e.target;
    if (t.dataset && t.dataset.act === "mv") return mv(+t.dataset.id, t.value);
    if (t.id === "rb-file" && t.files[0]) loadShipFile(t.files[0]);
    else if (t.id === "rb-inv" && t.files[0]) readInvoice(t.files[0]);
    else if (t.id === "rb-logi" && t.files[0]) importDb("logi", t.files[0]);
    else if (t.id === "rb-cen" && t.files[0]) importDb("center", t.files[0]);
  }

  // 화면 어디든 끌어다 놓기: 단계에 맞는 파일 자리로
  let glob = null, dragN = 0;
  const hasFiles = e => e.dataTransfer && [...(e.dataTransfer.types || [])].includes("Files");
  document.addEventListener("dragenter", e => { if (!root() || !hasFiles(e) || S.tab !== "work") return; dragN++; if (!glob) { glob = document.createElement("div"); glob.className = "rb-glob"; glob.textContent = "📄 여기에 놓으세요"; document.body.appendChild(glob); } glob.classList.add("on"); });
  document.addEventListener("dragleave", () => { if (!glob) return; dragN = Math.max(0, dragN - 1); if (!dragN) glob.classList.remove("on"); });
  document.addEventListener("dragover", e => { if (root() && hasFiles(e)) e.preventDefault(); });
  document.addEventListener("drop", e => {
    if (!root() || !hasFiles(e) || S.tab !== "work") return; e.preventDefault(); dragN = 0; glob && glob.classList.remove("on");
    const f = [...e.dataTransfer.files].find(x => /\.xlsx?$/i.test(x.name)); if (!f) return say("엑셀 파일(.xlsx)을 놓아 주세요", true);
    if (S.step === 4 && S.rows.length) readInvoice(f); else loadShipFile(f);
  });

  if (window.__RB_TEST) window.__RB_TEST = { S, propose, mkRow, stat, boxesOf, label, dadaAoa, centers, readInvoice, rowsOf, CAP };

  // ---------- 왼쪽 메뉴 + 라우팅 ----------
  const baseRg = window.RgUtil;
  window.RgUtil = a => (baseRg ? baseRg(a) : "") + `<a class="rw ${a === ROUTE ? "on" : ""}" href="#/${ROUTE}" title="로켓배송 합포장·송장"><span class="ic">📮</span><span class="lb">로켓배송 합포장·송장</span></a>`;
  const base = window.QuoteView;
  window.QuoteView = shell => {
    if (!hot()) return base(shell);
    shell(ROUTE, `<div class="ph"><div><h1>로켓배송 합포장 · 송장</h1><div class="sub"><span>쉽먼트 원본 → 박스 나누기 → DADA-ERP 파일 → 송장번호 채우기 → 쿠팡 업로드 파일</span><span>🔒 파일은 이 컴퓨터에서만 처리돼요</span></div></div></div><div id="rb-root"></div>`);
    const r = root(); r.addEventListener("click", onClick); r.addEventListener("change", onChange);
    draw(); if (!S.dbLoaded) loadDb().then(() => { if (root()) draw(); });
  };
})();
