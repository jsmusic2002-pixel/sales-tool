// =====================================================================
// 업무 유틸리티 > 견적서
//  - 왼쪽 메뉴 '업무 유틸리티' 섹션 (app.js shell() 에서 window.UtilNav 호출)
//  - 화면 주소: #/util/quote            (app.js route() 에서 window.QuoteView 호출)
//  - 이카운트 기초자료(emp-ecount/master)에서 SKU 선택 → 품명·바코드(=품목코드) 자동 입력
//  - SKU별 과거 견적 이력(날짜/업체명/수량/단가) 조회 → 단가 바로 적용
//  - A4 세로 1장 견적서 + 2장 사업자등록증 + 3장 통장사본 미리보기 · 인쇄(PDF 저장) · 엑셀 저장
// 저장 위치 (Supabase lookup 표, 로그인한 직원만 읽기/쓰기)
//  quote/settings  main      : 공급자·참고사항·결제 안내 기본값
//  quote/assets    logo|seal|bizreg|bank : 이미지 (data URL)
//  quote/quotes    <견적ID>  : 견적서 내용
//  quote/images    <견적ID>  : 견적서 제품 이미지
//  quote/items     <SKU>|<날짜>|<견적ID>|<줄번호> : SKU 이력 [날짜, 업체명, 수량, 단가, 견적ID, 품명, 바코드]
//  quote/barcodes  <SKU>     : 품목코드와 다른 바코드를 직접 입력했을 때 기억
// =====================================================================
(() => {
  const MASTER_NS = "emp-ecount/master";   // 이카운트 기초자료: k = 품목코드(= 바코드), v = [품목명, 입고단가, 검색창내용, 사용구분, 품목그룹1명]
  const RED = "#C1272D";
  const H = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const won = n => (Math.round(+n || 0)).toLocaleString("ko-KR");
  // 입력창용 천 단위 콤마 (소수점 입력은 그대로 유지)
  const fmtN = v => { if (v === "" || v == null) return ""; const [a, b] = String(v).split("."); return a.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (b !== undefined ? "." + b : ""); };
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const korDate = s => s ? `${s.slice(0, 4)}년 ${+s.slice(5, 7)}월 ${+s.slice(8, 10)}일` : "";
  const newId = () => { const d = new Date(), p = n => String(n).padStart(2, "0"); return `Q${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`; };
  const ns = n => `quote/${n}`;
  const upsert = async rows => { for (let i = 0; i < rows.length; i += 500) { const { error } = await sb.from("lookup").upsert(rows.slice(i, i + 500)); if (error) throw error; } };
  const del = async (n, keys) => { for (let i = 0; i < keys.length; i += 100) { const { error } = await sb.from("lookup").delete().eq("ns", n).in("k", keys.slice(i, i + 100)); if (error) throw error; } };

  const DEFAULT_SETTINGS = {
    supplier: { regno: "", name: "", ceo: "", addr: "", biz: "", item: "" },
    notes: "",
    contact: [["입금계좌", ""], ["담 당 자", ""], ["제품링크", ""], ["요청사항", ""]],
    footer: "",
  };

  // ---------- 상태 ----------
  let S = null;            // 설정
  let A = {};              // 이미지 자산 {logo, seal, bizreg, bank}
  let Q = null;            // 편집 중인 견적
  let list = [];           // 저장된 견적 목록
  let lpage = 1;           // 견적 기록 페이지 (100건 단위)
  let master = [];         // 기초자료
  let barcodes = {};       // SKU → 직접 입력 바코드
  let dirty = false;

  const blankQuote = () => ({
    id: null, date: today(), customer: "", vatIncl: true,
    items: [{ sku: "", name: "", barcode: "", qty: "", price: "" }],
    imgCount: 0, imgs: ["", "", ""], caps: ["", "", ""],
    notes: S.notes, contact: S.contact.map(r => [...r]),
    attachBiz: true, attachBank: true, itemKeys: [],
  });

  // ---------- 금액 계산 (기존 엑셀과 동일: 단가는 VAT 포함, 원 단위 반올림) ----------
  const calc = it => {
    const q = +it.qty || 0, p = +it.price || 0;
    // VAT 포함 단가: 합계 = 수량×단가 그대로, 공급가액 = 합계/1.1 반올림, 세액 = 합계 − 공급가액 (합계가 항상 수량×단가와 일치)
    if (Q.vatIncl) { const total = Math.round(p * q), supply = Math.round(total / 1.1); return { supply, tax: total - supply, total }; }
    const supply = Math.round(p * q), tax = Math.round(supply * 0.1);
    return { supply, tax, total: supply + tax };
  };
  const totals = () => Q.items.filter(it => it.name || it.sku).reduce((a, it) => { const c = calc(it); a.supply += c.supply; a.tax += c.tax; a.total += c.total; return a; }, { supply: 0, tax: 0, total: 0 });

  // ---------- 스타일 ----------
  const css = document.createElement("style");
  css.textContent = `
.qt-wrap{display:grid;grid-template-columns:minmax(420px,1fr) auto;gap:20px;align-items:start}
@media(max-width:1250px){.qt-wrap{grid-template-columns:1fr}}.qt-wrap>*{min-width:0}
.qt-form .card{padding:14px 16px}.qt-form h3{margin:0 0 10px;font-size:15px;display:flex;align-items:center;gap:8px}
.qt-form h3 .sp{flex:1}.qt-form label{font-size:12px}
.qt-it{width:100%;border-collapse:collapse;font-size:13px}.qt-it th{font-size:11.5px;padding:4px 3px;white-space:nowrap}.qt-it td{padding:3px;border-bottom:1px solid var(--line);white-space:normal;vertical-align:middle}
.qt-it input{width:100%;box-sizing:border-box;padding:5px 6px;font-size:13px}.qt-it td:nth-child(2){min-width:180px}.qt-it input.n{text-align:right;min-width:64px}.qt-it input[data-f=barcode]{min-width:112px}
.qt-it .ctl{white-space:nowrap;width:1%}.qt-it .ctl button{padding:3px 6px;font-size:12px;background:none;color:var(--mut);border:1px solid var(--line)}
.qt-it .sku{font-size:11px;color:var(--mut)}.qt-it tr.hist td{background:var(--pri2)}
.qt-hist{width:100%;font-size:12.5px;border-collapse:collapse}.qt-hist td,.qt-hist th{padding:4px 6px;border-bottom:1px solid var(--line)}.qt-hist tr.me td{font-weight:700;color:var(--pri)}.qt-hist td:first-child{white-space:nowrap}
.qt-bar{position:sticky;top:0;z-index:5;display:flex;gap:8px;flex-wrap:wrap;align-items:center;background:var(--bg);padding:8px 0 10px}
.qt-bar .st{font-size:12.5px;color:var(--mut);margin-left:auto}
.qt-prev{position:sticky;top:12px;max-height:calc(100vh - 24px);overflow:auto;padding:4px 10px 10px 4px}
.qt-prev .zoomer{display:flex;gap:6px;align-items:center;font-size:12px;color:var(--mut);margin-bottom:6px}
.qt-warn{background:#fee2e2;color:#b91c1c;border-radius:8px;padding:7px 10px;font-size:12.5px;margin-bottom:8px}
.qt-slot-in{display:grid;gap:8px}.qt-slot-in>div{border:1px dashed var(--line);border-radius:8px;padding:8px}
.qt-slot-in img{max-width:100%;max-height:90px;display:block;margin:4px 0}
.qt-list td{font-size:13px}.qt-list tr:hover td{background:var(--pri2)}
.qt-cbox{position:relative}.qt-cdd{position:absolute;left:0;right:0;top:100%;margin-top:4px;z-index:30;background:var(--card);border:1px solid var(--line);border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.14);max-height:260px;overflow:auto;padding:4px;display:none;font-size:13px;font-weight:400}
.qt-cdd.on{display:block}.qt-cdd .o{padding:6px 10px;border-radius:6px;cursor:pointer;display:flex;gap:8px;align-items:center;color:var(--tx)}.qt-cdd .o.hl,.qt-cdd .o:hover{background:var(--pri2)}
.qt-cdd .o small{margin-left:auto;color:var(--mut);font-size:11.5px;white-space:nowrap}.qt-cdd .e{padding:8px 10px;color:var(--mut);font-size:12.5px}
.qt-pager{display:flex;gap:4px;flex-wrap:wrap;justify-content:center;align-items:center;margin-top:10px}.qt-pager button{min-width:32px;padding:4px 8px;font-size:12.5px;background:none;color:var(--tx);border:1px solid var(--line)}
.qt-pager button.on{background:var(--pri);color:#fff;border-color:var(--pri)}.qt-pager button:disabled{opacity:.4;cursor:default}.qt-pager .gap{padding:0 2px;color:var(--mut)}
.qt-ov{position:fixed;inset:0;z-index:1000;background:rgba(10,12,20,.55);display:flex;justify-content:center;align-items:flex-start;padding:4vh 16px;overflow:auto}
.qt-modal{background:var(--card);color:var(--tx);border-radius:14px;width:min(760px,100%);padding:18px 20px;box-shadow:0 20px 60px rgba(0,0,0,.35)}
.qt-modal h3{margin:0 0 12px}.qt-modal .g{display:grid;grid-template-columns:1fr 1fr;gap:10px}.qt-modal input,.qt-modal textarea{width:100%}
.qt-modal .imgs{display:grid;grid-template-columns:repeat(4,1fr);gap:10px}.qt-modal .imgs img{max-width:100%;max-height:80px;display:block;margin:4px 0;background:#fff}

/* ---- A4 페이지 (모던 미니멀) ---- */
.qp{width:210mm;height:297mm;background:#fff;color:#222;font-family:"Malgun Gothic","맑은 고딕","Pretendard",sans-serif;box-sizing:border-box;padding:12mm 12mm 10mm;position:relative;overflow:hidden;margin-bottom:8mm;box-shadow:0 2px 12px rgba(0,0,0,.18)}
.qp *{box-sizing:border-box}
.qp .hd{display:flex;align-items:flex-end;justify-content:space-between;border-bottom:1.2mm solid ${RED};padding-bottom:3mm}
.qp .hd img{height:15mm;display:block}.qp .hd .logo-txt{font-size:20pt;font-weight:800;color:${RED}}
.qp .hd .tt{text-align:right}.qp .hd .tt b{display:block;color:${RED};font-size:24pt;letter-spacing:6mm;margin-right:-6mm;line-height:1.1}.qp .hd .tt small{color:#8c8c8c;font-size:8pt;letter-spacing:.6mm}
.qp table{border-collapse:collapse;width:100%}
.qp .info{display:grid;grid-template-columns:38fr 82fr;gap:0;margin-top:5mm}
.qp .info th,.qp .info td{border:.25mm solid #d9d9d9;font-size:8.6pt;padding:0 2.5mm;height:6.2mm;text-align:left}
.qp .info th{font-weight:400;color:#7f7f7f;text-align:center;white-space:nowrap;width:17mm}
.qp .info .cap th{background:#f2f2f2;color:#222;font-weight:700;letter-spacing:1mm}
.qp .info .to{font-size:11pt;font-weight:700}
.qp .info .lead{border:0;color:#595959;font-size:8.6pt;vertical-align:bottom;padding:0 2.5mm 1.5mm}
.qp .info .bold{font-weight:700}
.qp .seal{position:absolute;width:13mm;height:13mm;top:50%;transform:translateY(-50%);left:22mm;opacity:.92}
.qp .sum{display:flex;align-items:center;border:.5mm solid ${RED};margin-top:4mm;height:11mm}
.qp .sum .l{width:38%;color:${RED};font-weight:700;font-size:10pt;text-align:center}
.qp .sum .r{flex:1;text-align:right;color:${RED};font-weight:800;font-size:15pt;padding-right:5mm}
.qp .items{margin-top:4mm}
.qp .items th{background:#f2f2f2;font-size:8.2pt;font-weight:700;border:.25mm solid #d9d9d9;border-bottom:.5mm solid ${RED};height:8.5mm;line-height:1.15;padding:0 1mm}
.qp .items td{border:.25mm solid #d9d9d9;font-size:8.6pt;height:6.3mm;padding:0 2mm;text-align:right;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.qp .items td.c{text-align:center;color:#7f7f7f}.qp .items td.l{text-align:left;white-space:normal;line-height:1.2}.qp .items td.bc{text-align:center;font-family:Consolas,"Malgun Gothic",monospace;font-size:8pt;color:#404040}
.qp .items td.b{font-weight:700}
.qp .items tr.tot td{background:#f7f7f7;font-weight:700;border-top:.5mm solid ${RED};border-bottom:.5mm solid ${RED};height:7.5mm}
.qp .items tr.tot td.red{color:${RED}}
.qp .sec{color:${RED};font-weight:700;font-size:9.5pt;border-bottom:.3mm solid ${RED};padding-bottom:1mm;margin-top:3.6mm}
.qp .imgs{display:grid;gap:3mm;margin-top:2.5mm}
.qp .imgs .slot{height:44mm;background:#fafafa;border:.25mm dashed #bfbfbf;display:flex;align-items:center;justify-content:center;overflow:hidden;color:#a6a6a6;font-size:8pt}
.qp .imgs .slot img{max-width:100%;max-height:100%;object-fit:contain;display:block}
.qp .imgs .cap{text-align:center;font-size:7.8pt;color:#8c8c8c;margin-top:1mm;min-height:3mm}
.qp .notes{font-size:8.3pt;color:#404040;margin-top:1.2mm;white-space:pre-line;line-height:1.45;padding-left:2mm}
.qp .ct{margin-top:2mm}.qp .ct th,.qp .ct td{border:.25mm solid #d9d9d9;font-size:8.3pt;height:5.6mm;padding:0 2.5mm;text-align:left}
.qp .ct th{background:#f7f7f7;color:#7f7f7f;font-weight:400;width:19mm;text-align:center;white-space:nowrap}.qp .ct tr:first-child td{font-weight:700}
.qp .ft{position:absolute;left:12mm;right:12mm;bottom:7mm;text-align:center;font-size:7.5pt;color:#8c8c8c}
.qp .att{margin-top:6mm;height:238mm;display:flex;align-items:flex-start;justify-content:center}
.qp .att img{max-width:100%;max-height:100%;object-fit:contain;display:block}
.qp .att .empty{border:.3mm dashed #bfbfbf;width:100%;height:100%;display:flex;align-items:center;justify-content:center;color:#a6a6a6;font-size:10pt;text-align:center;line-height:1.7}
#qt-printroot{display:none}
@media print{
  @page{size:A4 portrait;margin:0}
  html,body{background:#fff!important;margin:0!important;padding:0!important}
  body>*:not(#qt-printroot){display:none!important}
  #qt-printroot{display:block!important}
  #qt-printroot .qp{margin:0;box-shadow:none;break-after:page;page-break-after:always}
  #qt-printroot .qp:last-child{break-after:auto;page-break-after:auto}
  #qt-printroot .qp .imgs .slot.blank{background:#fff}
}`;
  document.head.appendChild(css);
  // 인쇄: 미리보기 페이지를 body 바로 아래로 복사해서 인쇄 (Ctrl+P 도 동일)
  const preparePrint = () => {
    const host = document.getElementById("qt-print"); if (!host) return;
    drawPreview();
    let root = document.getElementById("qt-printroot");
    if (!root) { root = document.createElement("div"); root.id = "qt-printroot"; document.body.appendChild(root); }
    root.innerHTML = host.innerHTML;
  };
  window.addEventListener("beforeprint", preparePrint);
  window.addEventListener("afterprint", () => { const r = document.getElementById("qt-printroot"); if (r) r.innerHTML = ""; });

  // ---------- 이미지 축소 (data URL) ----------
  const shrink = (file, max = 1100, type = "image/jpeg") => new Promise((ok, bad) => {
    const fr = new FileReader();
    fr.onerror = bad;
    fr.onload = () => { const im = new Image(); im.onerror = bad; im.onload = () => {
      const r = Math.min(1, max / Math.max(im.width, im.height)), c = document.createElement("canvas");
      c.width = Math.round(im.width * r); c.height = Math.round(im.height * r);
      const g = c.getContext("2d"); if (type === "image/jpeg") { g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); }
      g.drawImage(im, 0, 0, c.width, c.height); ok(c.toDataURL(type, 0.85)); }; im.src = fr.result; };
    fr.readAsDataURL(file);
  });
  const pdfToImg = async file => {   // PDF(통장사본 등) 첫 페이지 → 이미지
    if (!window.pdfjsLib) await new Promise((ok, bad) => { const s = document.createElement("script"); s.src = "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js"; s.onload = ok; s.onerror = bad; document.head.appendChild(s); });
    pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js";
    const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise, pg = await pdf.getPage(1), vp = pg.getViewport({ scale: 2 });
    const c = document.createElement("canvas"); c.width = vp.width; c.height = vp.height;
    await pg.render({ canvasContext: c.getContext("2d"), viewport: vp }).promise;
    const blob = await new Promise(ok => c.toBlob(ok, "image/png"));
    return shrink(new File([blob], "p.png"), 1600);
  };
  const fileToImg = (f, max, type) => /pdf$/i.test(f.type) || /\.pdf$/i.test(f.name) ? pdfToImg(f) : shrink(f, max, type);

  // ---------- 데이터 ----------
  async function loadAll() {
    const [st, as, qs, bc] = await Promise.all([fetchNs(ns("settings")), fetchNs(ns("assets")), fetchNs(ns("quotes")), fetchNs(ns("barcodes"))]);
    const s0 = st.find(r => r.k === "main");
    S = Object.assign(JSON.parse(JSON.stringify(DEFAULT_SETTINGS)), s0 ? s0.v[0] : {});
    A = Object.fromEntries(as.map(r => [r.k, r.v[0]]));
    list = qs.map(r => r.v[0]).filter(Boolean).sort((a, b) => (b.date + b.id).localeCompare(a.date + a.id));
    barcodes = Object.fromEntries(bc.map(r => [r.k, r.v[0]]));
    try { master = (await getNs(MASTER_NS)).filter(r => r.v[3] !== "NO"); } catch (e) { master = []; }
  }
  const masterBarcode = sku => barcodes[sku] || sku;   // 바코드 = 이카운트 품목코드 (직접 바꿔 저장한 값이 있으면 그 값)
  async function history(sku) {
    const { data, error } = await sb.from("lookup").select("k,v").eq("ns", ns("items")).gte("k", sku + "|").lt("k", sku + "|\uffff");
    if (error) throw error;
    return data.map(r => r.v).sort((a, b) => String(b[0]).localeCompare(String(a[0])));
  }

  // ---------- 왼쪽 메뉴 ----------
  window.UtilNav = active => {
    const on = active.startsWith("util/");
    return `<div class="hd">업무 유틸리티</div><div class="sec c2"><details class="${on ? "on" : ""}" ${on ? "open" : ""}><summary><span class="d"></span>업무 유틸리티</summary><div class="sm">
      <a href="#/util/quote" class="${active === "util/quote" ? "on" : ""}">견적서</a></div></details></div>`;
  };

  // ---------- 화면 ----------
  window.QuoteView = async shell => {
    shell("util/quote", `<h2>견적서</h2><div class="card mut">불러오는 중...</div>`);
    const main = document.querySelector("main"); main.style.maxWidth = "none";
    try { await loadAll(); } catch (e) { return toast("불러오기 실패: " + (e.message || e), true); }
    if (!Q) Q = blankQuote();
    render();
  };
  window.addEventListener("beforeunload", e => { if (dirty && location.hash.startsWith("#/util/quote")) { e.preventDefault(); e.returnValue = ""; } });

  let zoom = +(localStorage.getItem("qt-zoom") || 0.62);
  function render() {
    const main = document.querySelector("main");
    main.innerHTML = `<div id="toast"></div>
      <div class="qt-bar"><h2 style="margin:0 8px 0 0">견적서</h2>
        <button id="qt-save">저장</button><button id="qt-print-btn" class="btn ghost">인쇄 / PDF</button><button id="qt-xlsx" class="btn ghost">엑셀 저장</button>
        <button id="qt-new" class="btn ghost">새 견적</button><button id="qt-copy" class="btn ghost">복사해서 새로</button>
        <button id="qt-set" class="sub">⚙ 양식 설정</button>
        <span class="st" id="qt-st">${Q.id ? `편집 중: ${H(Q.id)}` : "새 견적 (저장 전)"}</span></div>
      <div class="qt-wrap"><div class="qt-form" id="qt-form"></div>
        <div class="qt-prev"><div class="zoomer">미리보기 <input type="range" id="qt-zoom" min="0.4" max="1" step="0.02" value="${zoom}" style="width:120px"> <span id="qt-zv">${Math.round(zoom * 100)}%</span></div>
        <div id="qt-over"></div><div id="qt-print" style="zoom:${zoom}"></div></div></div>
      <div class="card" style="margin-top:16px"><h3 style="margin:0 0 10px;font-size:15px">견적 기록 <span class="mut" style="font-weight:400;font-size:12.5px">${list.length}건</span></h3>
        <input id="qt-lq" placeholder="업체명 · 품명 · SKU 검색" style="width:100%;margin-bottom:8px"><div class="wrap"><table class="qt-list"><thead><tr><th>견적일</th><th>업체명</th><th>품목</th><th style="text-align:right">합계 (VAT포함)</th><th></th></tr></thead><tbody id="qt-lrows"></tbody></table></div><div class="qt-pager" id="qt-pager"></div></div>`;
    $("#qt-zoom").oninput = e => { zoom = +e.target.value; $("#qt-print").style.zoom = zoom; $("#qt-zv").textContent = Math.round(zoom * 100) + "%"; localStorage.setItem("qt-zoom", zoom); };
    $("#qt-save").onclick = save;
    $("#qt-xlsx").onclick = exportXlsx;
    $("#qt-print-btn").onclick = () => { preparePrint(); setTimeout(() => window.print(), 50); };
    $("#qt-new").onclick = () => { if (dirty && !confirm("저장하지 않은 내용이 있습니다. 새 견적을 시작할까요?")) return; Q = blankQuote(); dirty = false; render(); };
    $("#qt-copy").onclick = () => { Q = JSON.parse(JSON.stringify(Q)); Q.id = null; Q.itemKeys = []; Q.date = today(); dirty = true; render(); toast("복사했습니다. 업체명·날짜를 확인하고 저장하세요."); };
    $("#qt-set").onclick = settingsModal;
    $("#qt-lq").oninput = () => { lpage = 1; drawList(); };
    renderForm(); renderPreview(); drawList();
  }
  const touch = () => { dirty = true; const st = $("#qt-st"); if (st) st.textContent = (Q.id ? `편집 중: ${Q.id}` : "새 견적") + " · 저장 안 됨"; renderPreview(); };

  // ---------- 입력 폼 ----------
  function renderForm() {
    // 수신 업체 목록: 가나다순 + 견적 건수·최근 견적일
    const cmap = {}; list.forEach(q => { if (!q.customer) return; const c = cmap[q.customer] || (cmap[q.customer] = { n: 0, last: "" }); c.n++; if (q.date > c.last) c.last = q.date; });
    const ckey = c => c.replace(/^[\s\-]*(\(주\)|㈜|\(유\)|주식회사|유한회사)?\s*/, "") || "\uffff";
    const customers = Object.keys(cmap).sort((a, b) => ckey(a).localeCompare(ckey(b), "ko") || a.localeCompare(b, "ko"));
    const f = $("#qt-form");
    f.innerHTML = `
      <div class="card"><h3>견적 정보</h3><div class="row">
        <label style="flex:0 0 160px">견적일<input type="date" id="qf-date" value="${H(Q.date)}" style="width:100%"></label>
        <label class="qt-cbox" style="flex:1 1 220px">수신 업체명 (귀하 자동)<input id="qf-cust" value="${H(Q.customer)}" style="width:100%" autocomplete="off" placeholder="업체명 입력 또는 목록에서 선택"><div class="qt-cdd" id="qf-cdd"></div></label>
        <label style="flex:0 0 150px">단가 기준<select id="qf-vat" style="width:100%"><option value="1" ${Q.vatIncl ? "selected" : ""}>VAT 포함 단가</option><option value="0" ${Q.vatIncl ? "" : "selected"}>VAT 별도 단가</option></select></label>
      </div></div>
      <div class="card"><h3>품목 <span class="sp"></span><span class="mut" style="font-weight:400;font-size:12px">이카운트 기초자료 ${master.length.toLocaleString()}개</span></h3>
        <input id="qf-sku" placeholder="🔍 SKU 검색 — 품목명 또는 품목코드 입력 후 선택하면 아래에 추가됩니다" style="width:100%" autocomplete="off"><div class="plist" id="qf-skul"></div>
        ${master.length ? "" : `<div class="mut" style="font-size:12.5px;margin-top:6px">기초자료가 비어 있습니다. ★메인DB &gt; [DB]품목코드 에서 이카운트 품목 엑셀을 올려주세요.</div>`}
        <div class="wrap" style="margin-top:10px"><table class="qt-it"><thead><tr><th style="width:22px">#</th><th>품명</th><th style="width:118px">바코드</th><th style="width:70px">수량</th><th style="width:84px">단가</th><th style="width:84px;text-align:right">합계</th><th></th></tr></thead><tbody id="qf-items"></tbody></table></div>
        <div style="margin-top:8px;display:flex;gap:8px;align-items:center"><button type="button" class="btn sm ghost" id="qf-add">+ 빈 줄 추가</button><span class="mut" id="qf-tot" style="margin-left:auto;font-size:13px"></span></div></div>
      <div class="card"><h3>제품 이미지 <span class="sp"></span><select id="qf-ic">${[0, 1, 2, 3].map(n => `<option value="${n}" ${Q.imgCount === n ? "selected" : ""}>${n ? n + "개" : "사용 안 함"}</option>`).join("")}</select></h3><div class="qt-slot-in" id="qf-imgs"></div></div>
      <div class="card"><h3>참고사항 <span class="sp"></span><button type="button" class="sub" id="qf-nreset">기본값으로</button></h3><textarea id="qf-notes" rows="6" style="width:100%">${H(Q.notes)}</textarea></div>
      <div class="card"><h3>결제 및 담당자 안내 <span class="sp"></span><button type="button" class="sub" id="qf-creset">기본값으로</button></h3><div id="qf-ct"></div></div>
      <div class="card"><h3>첨부 페이지</h3><label style="display:flex;gap:8px;align-items:center;font-size:13.5px;color:var(--tx)"><input type="checkbox" id="qf-ab" ${Q.attachBiz ? "checked" : ""} style="margin:0">2장 사업자등록증 ${A.bizreg ? "" : `<span class="err" style="font-size:12px">(이미지 없음 — 양식 설정에서 올려주세요)</span>`}</label>
        <label style="display:flex;gap:8px;align-items:center;font-size:13.5px;color:var(--tx);margin-top:6px"><input type="checkbox" id="qf-ak" ${Q.attachBank ? "checked" : ""} style="margin:0">3장 통장사본 ${A.bank ? "" : `<span class="err" style="font-size:12px">(이미지 없음 — 양식 설정에서 올려주세요)</span>`}</label></div>`;
    $("#qf-date").oninput = e => { Q.date = e.target.value; touch(); };
    $("#qf-cust").oninput = e => { Q.customer = e.target.value.trim(); touch(); drawItems(); };
    bindCust(customers, cmap);
    $("#qf-vat").onchange = e => { Q.vatIncl = e.target.value === "1"; touch(); drawItems(); };
    $("#qf-add").onclick = () => { Q.items.push({ sku: "", name: "", barcode: "", qty: "", price: "" }); drawItems(); touch(); };
    $("#qf-ic").onchange = e => { Q.imgCount = +e.target.value; drawImgs(); touch(); };
    $("#qf-notes").oninput = e => { Q.notes = e.target.value; touch(); };
    $("#qf-nreset").onclick = () => { Q.notes = S.notes; $("#qf-notes").value = Q.notes; touch(); };
    $("#qf-creset").onclick = () => { Q.contact = S.contact.map(r => [...r]); drawContact(); touch(); };
    $("#qf-ab").onchange = e => { Q.attachBiz = e.target.checked; touch(); };
    $("#qf-ak").onchange = e => { Q.attachBank = e.target.checked; touch(); };
    bindSkuSearch(); drawItems(); drawImgs(); drawContact();
  }

  function bindSkuSearch() {
    const inp = $("#qf-sku"), box = $("#qf-skul"); let hit = [];
    inp.oninput = () => {
      const tk = inp.value.toLowerCase().split(/\s+/).filter(Boolean);
      hit = tk.length ? master.filter(r => { const h = `${r.k} ${r.v[0]} ${r.v[2] || ""}`.toLowerCase(); return tk.every(x => h.includes(x)); }) : [];
      const more = hit.length - 40; hit = hit.slice(0, 40);
      box.innerHTML = hit.map((r, i) => `<div class="pick" data-i="${i}"><b>${H(r.v[0])}</b> <span class="mut">${H(r.k)}${+r.v[1] ? " · 입고 " + won(r.v[1]) : ""}</span></div>`).join("")
        + (more > 0 ? `<div class="mut" style="padding:6px 10px">외 ${more}건 — 단어를 더 입력해 좁혀 보세요</div>` : "") + (tk.length && !hit.length ? `<div class="mut" style="padding:6px 10px">일치하는 품목이 없습니다</div>` : "");
      box.querySelectorAll(".pick").forEach(el => el.onclick = () => {
        const r = hit[+el.dataset.i];
        const empty = Q.items.findIndex(it => !it.sku && !it.name && !it.qty && !it.price);
        const row = { sku: r.k, name: r.v[0], barcode: masterBarcode(r.k), qty: "", price: "" };
        let idx; if (empty >= 0) { Q.items[empty] = row; idx = empty; } else { Q.items.push(row); idx = Q.items.length - 1; }
        inp.value = ""; box.innerHTML = ""; drawItems(idx); touch();
        const q = document.querySelector(`#qf-items input[data-i="${idx}"][data-f="qty"]`); if (q) q.focus();
      });
    };
    inp.onkeydown = e => { if (e.key === "Enter" && hit.length) { e.preventDefault(); box.querySelector(".pick").click(); } };
  }

  let openHist = -1;
  function drawItems(showHist) {
    if (showHist !== undefined) openHist = showHist;
    const tb = $("#qf-items"); if (!tb) return;
    tb.innerHTML = Q.items.map((it, i) => `<tr>
      <td class="mut" style="text-align:center">${i + 1}</td>
      <td><input data-i="${i}" data-f="name" value="${H(it.name)}" placeholder="품명">${it.sku ? `<div class="sku">SKU ${H(it.sku)}</div>` : ""}</td>
      <td><input data-i="${i}" data-f="barcode" value="${H(it.barcode)}" placeholder="바코드"></td>
      <td><input class="n" data-i="${i}" data-f="qty" value="${H(fmtN(it.qty))}" inputmode="numeric"></td>
      <td><input class="n" data-i="${i}" data-f="price" value="${H(fmtN(it.price))}" inputmode="numeric"></td>
      <td style="text-align:right" data-tot="${i}">${it.name || it.sku ? won(calc(it).total) : ""}</td>
      <td class="ctl">${it.sku ? `<button type="button" data-h="${i}" title="이 SKU의 과거 견적 이력">이력</button>` : ""}<button type="button" data-up="${i}" title="위로">↑</button><button type="button" data-dn="${i}" title="아래로">↓</button><button type="button" data-x="${i}" title="삭제" style="color:var(--err)">✕</button></td></tr>
      ${openHist === i && it.sku ? `<tr class="hist"><td></td><td colspan="6" id="qf-hist">이력 불러오는 중...</td></tr>` : ""}`).join("");
    tb.querySelectorAll("input").forEach(el => el.oninput = () => {
      const i = +el.dataset.i, f = el.dataset.f; let v = el.value;
      if (f === "qty" || f === "price") {
        const nd = v.slice(0, el.selectionStart).replace(/[^\d.]/g, "").length;
        v = v.replace(/[^\d.]/g, ""); const s = fmtN(v);
        if (el.value !== s) { el.value = s; let k = 0, p = 0; while (p < s.length && k < nd) { if (s[p] !== ",") k++; p++; } el.setSelectionRange(p, p); }
      }
      Q.items[i][f] = v; const td = tb.querySelector(`[data-tot="${i}"]`); const it = Q.items[i];
      if (td) td.textContent = it.name || it.sku ? won(calc(it).total) : "";
      drawTotal(); touch();
    });
    tb.querySelectorAll("input.n").forEach(el => el.onblur = () => { el.value = fmtN(Q.items[+el.dataset.i][el.dataset.f]); });
    tb.querySelectorAll("[data-h]").forEach(b => b.onclick = () => drawItems(openHist === +b.dataset.h ? -1 : +b.dataset.h));
    tb.querySelectorAll("[data-x]").forEach(b => b.onclick = () => { Q.items.splice(+b.dataset.x, 1); if (!Q.items.length) Q.items.push({ sku: "", name: "", barcode: "", qty: "", price: "" }); openHist = -1; drawItems(); touch(); });
    tb.querySelectorAll("[data-up]").forEach(b => b.onclick = () => { const i = +b.dataset.up; if (i > 0) { [Q.items[i - 1], Q.items[i]] = [Q.items[i], Q.items[i - 1]]; openHist = -1; drawItems(); touch(); } });
    tb.querySelectorAll("[data-dn]").forEach(b => b.onclick = () => { const i = +b.dataset.dn; if (i < Q.items.length - 1) { [Q.items[i + 1], Q.items[i]] = [Q.items[i], Q.items[i + 1]]; openHist = -1; drawItems(); touch(); } });
    drawTotal();
    if (openHist >= 0 && Q.items[openHist] && Q.items[openHist].sku) drawHist(openHist);
  }
  const drawTotal = () => { const t = totals(), el = $("#qf-tot"); if (el) el.innerHTML = `공급가액 ${won(t.supply)} · 세액 ${won(t.tax)} · <b style="color:var(--tx)">합계 ${won(t.total)}원</b>`; };

  async function drawHist(i) {
    const it = Q.items[i], cell = $("#qf-hist"); if (!cell) return;
    try {
      const h = (await history(it.sku)).filter(r => r[4] !== Q.id);
      if (!$("#qf-hist") || openHist !== i) return;
      const m = master.find(r => r.k === it.sku);
      const head = `<div style="margin-bottom:6px;font-size:12.5px"><b>${H(it.name)}</b> <span class="mut">SKU ${H(it.sku)}${m && +m.v[1] ? ` · 입고단가 ${won(m.v[1])}원` : ""}</span></div>`;
      if (!h.length) { cell.innerHTML = head + `<span class="mut" style="font-size:12.5px">이 SKU로 저장된 과거 견적이 없습니다.</span>`; return; }
      const cust = Q.customer.trim();
      cell.innerHTML = head + `<table class="qt-hist"><tr><th>날짜</th><th>업체명</th><th style="text-align:right">수량</th><th style="text-align:right">단가</th><th></th></tr>`
        + h.slice(0, 15).map((r, j) => `<tr class="${cust && r[1] === cust ? "me" : ""}"><td>${H(r[0])}</td><td>${H(r[1])}</td><td style="text-align:right">${won(r[2])}</td><td style="text-align:right">${won(r[3])}</td>
          <td style="text-align:right;white-space:nowrap"><button type="button" class="btn sm ghost" data-ap="${j}" style="padding:2px 8px;font-size:12px">단가 적용</button> <button type="button" class="btn sm ghost" data-ld="${H(r[4])}" style="padding:2px 8px;font-size:12px">견적 열기</button></td></tr>`).join("")
        + `</table>${h.length > 15 ? `<div class="mut" style="font-size:12px;margin-top:4px">최근 15건 표시 (전체 ${h.length}건)</div>` : ""}`;
      cell.querySelectorAll("[data-ap]").forEach(b => b.onclick = () => { const r = h[+b.dataset.ap]; Q.items[i].price = String(r[3]); if (!Q.items[i].qty) Q.items[i].qty = String(r[2]); drawItems(i); touch(); });
      cell.querySelectorAll("[data-ld]").forEach(b => b.onclick = () => openQuote(b.dataset.ld));
    } catch (e) { cell.innerHTML = `<span class="err">이력 불러오기 실패: ${H(e.message || e)}</span>`; }
  }

  function drawImgs() {
    const box = $("#qf-imgs"); if (!box) return;
    box.style.gridTemplateColumns = `repeat(${Math.max(1, Q.imgCount)},1fr)`;
    box.innerHTML = Q.imgCount ? [...Array(Q.imgCount)].map((_, i) => `<div><div style="font-size:12.5px;font-weight:600">이미지 ${i + 1}</div>
        ${Q.imgs[i] ? `<img src="${Q.imgs[i]}">` : `<div class="mut" style="font-size:12px;margin:4px 0">파일을 선택하거나 이 칸에 이미지를 붙여넣기(Ctrl+V) 하세요</div>`}
        <input type="file" accept="image/*" data-i="${i}" style="width:100%;font-size:12px;padding:4px">
        <input data-c="${i}" value="${H(Q.caps[i])}" placeholder="이미지 설명 (선택)" style="width:100%;margin-top:4px;font-size:12.5px;padding:5px 7px">
        ${Q.imgs[i] ? `<button type="button" class="del" data-rm="${i}" style="margin-top:4px;font-size:12px">이미지 삭제</button>` : ""}</div>`).join("")
      : `<div class="mut" style="font-size:12.5px;border:0;padding:0">견적서에 이미지 칸을 넣지 않습니다. 개수를 고르면 칸이 생깁니다 (1개: 넓게, 2개: 반씩, 3개: 3등분).</div>`;
    const setImg = async (i, f) => { try { Q.imgs[i] = await shrink(f, 1100); drawImgs(); touch(); } catch (e) { toast("이미지를 읽지 못했습니다.", true); } };
    box.querySelectorAll("input[type=file]").forEach(el => el.onchange = () => { if (el.files[0]) setImg(+el.dataset.i, el.files[0]); });
    box.querySelectorAll("[data-c]").forEach(el => el.oninput = () => { Q.caps[+el.dataset.c] = el.value; touch(); });
    box.querySelectorAll("[data-rm]").forEach(el => el.onclick = () => { Q.imgs[+el.dataset.rm] = ""; drawImgs(); touch(); });
    box.querySelectorAll(":scope>div").forEach((el, i) => { if (!Q.imgCount) return; el.tabIndex = 0; el.onpaste = e => { const f = [...(e.clipboardData?.files || [])].find(x => x.type.startsWith("image/")); if (f) { e.preventDefault(); setImg(i, f); } }; });
  }

  function drawContact() {
    const box = $("#qf-ct"); if (!box) return;
    box.innerHTML = Q.contact.map((r, i) => `<div class="row" style="margin-bottom:6px;gap:6px;flex-wrap:nowrap"><input data-ci="${i}" data-j="0" value="${H(r[0])}" style="flex:0 0 96px;font-size:13px;padding:6px 8px"><input data-ci="${i}" data-j="1" value="${H(r[1])}" style="flex:1;font-size:13px;padding:6px 8px"><button type="button" class="del" data-cx="${i}">✕</button></div>`).join("")
      + `<button type="button" class="btn sm ghost" id="qf-cadd">+ 줄 추가</button>`;
    box.querySelectorAll("[data-ci]").forEach(el => el.oninput = () => { Q.contact[+el.dataset.ci][+el.dataset.j] = el.value; touch(); });
    box.querySelectorAll("[data-cx]").forEach(el => el.onclick = () => { Q.contact.splice(+el.dataset.cx, 1); drawContact(); touch(); });
    $("#qf-cadd").onclick = () => { Q.contact.push(["", ""]); drawContact(); touch(); };
  }

  // ---------- 미리보기 (A4) ----------
  let rTimer = null;
  function renderPreview() { clearTimeout(rTimer); rTimer = setTimeout(drawPreview, 60); }
  const header = (title, sub) => `<div class="hd">${A.logo ? `<img src="${A.logo}">` : `<div class="logo-txt">${H(S.supplier.name || "회사 로고")}</div>`}<div class="tt"><b>${title}</b><small>${sub}</small></div></div>`;
  function drawPreview() {
    const host = $("#qt-print"); if (!host) return;
    const sp = S.supplier, t = totals(), items = Q.items.filter(it => it.name || it.sku);
    const minRows = Q.imgCount ? 5 : 12, pad = Math.max(0, minRows - items.length);
    const vatTxt = Q.vatIncl ? "VAT포함" : "VAT별도";
    const p1 = `<div class="qp">${header("견적서", "QUOTATION")}
      <div class="info"><table><tr class="cap"><th colspan="2">견 적 정 보</th></tr>
          <tr><th>견 적 일</th><td>${H(korDate(Q.date))}</td></tr>
          <tr><th>수&nbsp;&nbsp;&nbsp;&nbsp;신</th><td class="to">${H(Q.customer)}${Q.customer ? "&nbsp; 귀하" : ""}</td></tr>
          <tr><td colspan="2" class="lead" style="height:${6.2 * 4}mm">아래와 같이 견적합니다.</td></tr></table>
        <table><tr class="cap"><th colspan="2">공 급 자</th></tr>
          <tr><th>등록번호</th><td>${H(sp.regno)}</td></tr><tr><th>상&nbsp;&nbsp;&nbsp;&nbsp;호</th><td class="bold">${H(sp.name)}</td></tr>
          <tr><th>대 표 자</th><td style="position:relative">${H(sp.ceo)}&nbsp;&nbsp;(인)${A.seal ? `<img class="seal" src="${A.seal}">` : ""}</td></tr>
          <tr><th>주&nbsp;&nbsp;&nbsp;&nbsp;소</th><td style="font-size:8.2pt">${H(sp.addr)}</td></tr><tr><th>업&nbsp;&nbsp;&nbsp;&nbsp;태</th><td>${H(sp.biz)}</td></tr><tr><th>종&nbsp;&nbsp;&nbsp;&nbsp;목</th><td>${H(sp.item)}</td></tr></table></div>
      <div class="sum"><div class="l">합계금액&nbsp; (공급가액 + 세액)</div><div class="r">₩ ${won(t.total)}&nbsp; <span style="font-size:11pt">(VAT 포함)</span></div></div>
      <table class="items"><colgroup><col style="width:8mm"><col><col style="width:27mm"><col style="width:15mm"><col style="width:19mm"><col style="width:21mm"><col style="width:18mm"><col style="width:22mm"></colgroup>
        <tr><th>No</th><th>품&nbsp;&nbsp;&nbsp;명</th><th>바코드</th><th>수 량</th><th>단 가<br>(${vatTxt})</th><th>공급가액</th><th>세 액</th><th>합 계<br>(VAT포함)</th></tr>
        ${items.map((it, i) => { const c = calc(it); return `<tr><td class="c">${i + 1}</td><td class="l">${H(it.name)}</td><td class="bc">${H(it.barcode)}</td><td>${won(it.qty)}</td><td>${won(it.price)}</td><td>${c.supply ? won(c.supply) : "-"}</td><td>${c.tax ? won(c.tax) : "-"}</td><td class="b">${c.total ? won(c.total) : "-"}</td></tr>`; }).join("")}
        ${"<tr><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr>".repeat(pad)}
        <tr class="tot"><td colspan="5" style="text-align:center;letter-spacing:4mm;color:#7f7f7f">합계</td><td>${won(t.supply)}</td><td>${won(t.tax)}</td><td class="red">${won(t.total)}</td></tr></table>
      ${Q.imgCount ? `<div class="sec">■ 제품 이미지</div><div class="imgs" style="grid-template-columns:repeat(${Q.imgCount},1fr)">${[...Array(Q.imgCount)].map((_, i) => `<div><div class="slot ${Q.imgs[i] ? "" : "blank"}">${Q.imgs[i] ? `<img src="${Q.imgs[i]}">` : `이미지 ${i + 1}`}</div><div class="cap">${H(Q.caps[i])}</div></div>`).join("")}</div>` : ""}
      ${Q.notes.trim() ? `<div class="sec">■ 참고사항</div><div class="notes">${H(Q.notes.trim())}</div>` : ""}
      ${Q.contact.some(r => r[1]) ? `<div class="sec">■ 결제 및 담당자 안내</div><table class="ct">${Q.contact.filter(r => r[0] || r[1]).map(r => `<tr><th>${H(r[0])}</th><td>${H(r[1])}</td></tr>`).join("")}</table>` : ""}
      <div class="ft">${H(S.footer || ([Q.attachBiz && "① 사업자등록증", Q.attachBank && "② 통장사본"].filter(Boolean).length ? "첨부 : " + [Q.attachBiz && "① 사업자등록증", Q.attachBank && "② 통장사본"].filter(Boolean).join("   ") + "   |   " + sp.name : sp.name))}</div></div>`;
    const att = (title, sub, img, msg) => `<div class="qp">${header(title, sub)}<div class="att">${img ? `<img src="${img}">` : `<div class="empty">${msg}<br>⚙ 양식 설정에서 이미지를 올려주세요</div>`}</div><div class="ft">${H(sp.name)} · 견적 및 거래 확인 용도</div></div>`;
    host.innerHTML = p1 + (Q.attachBiz ? att("사업자등록증", "BUSINESS REGISTRATION", A.bizreg, "사업자등록증 이미지가 없습니다") : "") + (Q.attachBank ? att("통장사본", "BANK ACCOUNT", A.bank, "통장사본 이미지가 없습니다") : "");
    // 1장 넘침 확인
    const pg = host.querySelector(".qp"), last = pg && [...pg.children].filter(c => !c.classList.contains("ft")).pop();
    const over = pg && last && last.offsetTop + last.offsetHeight > pg.clientHeight - 38;
    $("#qt-over").innerHTML = over ? `<div class="qt-warn">내용이 A4 1장을 넘습니다. 이미지 수나 참고사항 줄을 줄여주세요.</div>` : "";
  }


  // ---------- 엑셀 저장 (ExcelJS: 서식 · 이미지 · 수식 포함, A4 세로 1장씩) ----------
  const loadExcelJS = () => window.ExcelJS ? Promise.resolve() : new Promise((ok, bad) => {
    const s = document.createElement("script"); s.src = "https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js";
    s.onload = ok; s.onerror = () => bad(new Error("엑셀 라이브러리를 불러오지 못했습니다")); document.head.appendChild(s);
  });
  const imgSize = src => new Promise(ok => { const im = new Image(); im.onload = () => ok({ w: im.naturalWidth, h: im.naturalHeight }); im.onerror = () => ok(null); im.src = src; });
  const XW = { A: 2, B: 8, C: 34, D: 16, E: 9, F: 12, G: 13, H: 11, I: 14, J: 2 };   // 열 너비 (B~I = 본문)
  const colPx = w => Math.round(w * 7 + 5);
  async function exportXlsx() {
    const btn = $("#qt-xlsx"); btn.disabled = true; toast("엑셀 파일 만드는 중...");
    try {
      await loadExcelJS();
      const wb = new ExcelJS.Workbook(); wb.creator = S.supplier.name || ""; wb.calcProperties.fullCalcOnLoad = true;
      const RD = "FFC1272D", GR = "FFD9D9D9";
      const F = (o = {}) => ({ name: "맑은 고딕", size: 10, color: { argb: "FF222222" }, ...o });
      const thin = { style: "thin", color: { argb: GR } }, box = { top: thin, left: thin, bottom: thin, right: thin };
      const fill = c => ({ type: "pattern", pattern: "solid", fgColor: { argb: c } });
      const C = { horizontal: "center", vertical: "middle", wrapText: true }, L = { horizontal: "left", vertical: "middle", wrapText: true, indent: 1 }, R = { horizontal: "right", vertical: "middle", indent: 1 };
      const addImg = (ws, src, tl, w, h) => { const id = wb.addImage({ base64: src, extension: /^data:image\/png/.test(src) ? "png" : "jpeg" }); ws.addImage(id, { tl, ext: { width: w, height: h }, editAs: "oneCell" }); };
      const newSheet = name => {
        const ws = wb.addWorksheet(name, { views: [{ showGridLines: false }] });
        ws.columns = Object.entries(XW).map(([k, w]) => ({ key: k, width: w }));
        ws.properties.defaultRowHeight = 18;
        return ws;
      };
      const setup = (ws, last) => {
        ws.pageSetup = { paperSize: 9, orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 1, horizontalCentered: true,
          margins: { left: 0.4, right: 0.4, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 }, printArea: `A1:J${last}` };
      };
      const header = async (ws, title, sub) => {   // 1~5행: 로고 + 제목 + 빨간 선
        ws.getRow(1).height = 8; [2, 3, 4].forEach(r => ws.getRow(r).height = 20); ws.getRow(5).height = 6;
        ws.mergeCells("F2:I3"); ws.getCell("F2").value = title.split("").join(title.length > 3 ? " " : "   "); ws.getCell("F2").font = F({ size: 22, bold: true, color: { argb: RD } }); ws.getCell("F2").alignment = { horizontal: "right", vertical: "middle" };
        ws.mergeCells("F4:I4"); ws.getCell("F4").value = sub; ws.getCell("F4").font = F({ size: 8, color: { argb: "FF8C8C8C" } }); ws.getCell("F4").alignment = { horizontal: "right", vertical: "top" };
        for (let c = 2; c <= 9; c++) ws.getCell(5, c).border = { bottom: { style: "thick", color: { argb: RD } } };
        if (A.logo) { const z = await imgSize(A.logo); if (z) addImg(ws, A.logo, { col: 1, row: 1.15 }, Math.round(z.w * 52 / z.h), 52); }
        else { ws.getCell("B2").value = S.supplier.name; ws.getCell("B2").font = F({ size: 18, bold: true, color: { argb: RD } }); }
      };
      const section = (ws, r, text) => {
        ws.mergeCells(`B${r}:I${r}`); ws.getCell(`B${r}`).value = text; ws.getCell(`B${r}`).font = F({ size: 10.5, bold: true, color: { argb: RD } });
        for (let c = 2; c <= 9; c++) ws.getCell(r, c).border = { bottom: { style: "thin", color: { argb: RD } } };
        ws.getRow(r).height = 20;
      };

      // ===== 1장: 견적서 =====
      const ws = newSheet("견적서"); await header(ws, "견적서", "QUOTATION");
      const sp = S.supplier, lab = F({ size: 9, color: { argb: "FF7F7F7F" } });
      ws.getRow(6).height = 10;
      ws.mergeCells("B7:C7"); ws.mergeCells("D7:I7");
      ws.getCell("B7").value = "견 적 정 보"; ws.getCell("D7").value = "공  급  자";
      for (let c = 2; c <= 9; c++) { const x = ws.getCell(7, c); x.fill = fill("FFF2F2F2"); x.border = box; x.font = F({ size: 9.5, bold: true }); x.alignment = C; }
      ws.getRow(7).height = 20;
      const sup = [["등록번호", sp.regno], ["상    호", sp.name], ["대 표 자", `${sp.ceo}   (인)`], ["주    소", sp.addr], ["업    태", sp.biz], ["종    목", sp.item]];
      sup.forEach(([k, v], i) => {
        const r = 8 + i; ws.getRow(r).height = 20;
        Object.assign(ws.getCell(`D${r}`), { value: k }); ws.getCell(`D${r}`).font = lab; ws.getCell(`D${r}`).alignment = C; ws.getCell(`D${r}`).border = box;
        ws.mergeCells(`E${r}:I${r}`); ws.getCell(`E${r}`).value = v; ws.getCell(`E${r}`).font = F({ size: k === "주    소" ? 9 : 10, bold: k === "상    호" }); ws.getCell(`E${r}`).alignment = L;
        for (let c = 5; c <= 9; c++) ws.getCell(r, c).border = box;
      });
      [["견 적 일", korDate(Q.date)], ["수    신", Q.customer ? `${Q.customer}  귀하` : ""]].forEach(([k, v], i) => {
        const r = 8 + i;
        ws.getCell(`B${r}`).value = k; ws.getCell(`B${r}`).font = lab; ws.getCell(`B${r}`).alignment = C; ws.getCell(`B${r}`).border = box;
        ws.getCell(`C${r}`).value = v; ws.getCell(`C${r}`).font = F({ size: i ? 12 : 10, bold: !!i }); ws.getCell(`C${r}`).alignment = L; ws.getCell(`C${r}`).border = box;
      });
      ws.mergeCells("B10:C13"); ws.getCell("B10").value = "아래와 같이 견적합니다."; ws.getCell("B10").font = F({ color: { argb: "FF595959" } }); ws.getCell("B10").alignment = { horizontal: "left", vertical: "bottom", indent: 1 };
      if (A.seal) addImg(ws, A.seal, { col: 5.85, row: 9.05 }, 40, 38);   // 대표자 (인) 위

      const items = Q.items.filter(it => it.name || it.sku);
      const nRows = Math.max(items.length, Q.imgCount ? 5 : 12);
      const hr = 17, first = hr + 1, last = hr + nRows, tr = last + 1;
      ws.getRow(14).height = 8; ws.getRow(15).height = 30; ws.getRow(16).height = 8;
      ws.mergeCells("B15:C15"); ws.mergeCells("D15:I15");
      ws.getCell("B15").value = "합계금액  (공급가액 + 세액)"; ws.getCell("B15").font = F({ size: 11, bold: true, color: { argb: RD } }); ws.getCell("B15").alignment = C;
      const tot = totals();
      ws.getCell("D15").value = { formula: `I${tr}`, result: tot.total }; ws.getCell("D15").numFmt = '"₩ "#,##0"  (VAT 포함)"';
      ws.getCell("D15").font = F({ size: 15, bold: true, color: { argb: RD } }); ws.getCell("D15").alignment = { horizontal: "right", vertical: "middle", indent: 2 };
      const med = { style: "medium", color: { argb: RD } };
      for (let c = 2; c <= 9; c++) ws.getCell(15, c).border = { top: med, bottom: med, left: c === 2 ? med : undefined, right: c === 9 ? med : undefined };

      const heads = ["No", "품    명", "바코드", "수 량", `단 가\n(${Q.vatIncl ? "VAT포함" : "VAT별도"})`, "공급가액", "세 액", "합 계\n(VAT포함)"];
      heads.forEach((h, i) => { const x = ws.getCell(hr, 2 + i); x.value = h; x.font = F({ size: 9.5, bold: true }); x.alignment = C; x.fill = fill("FFF2F2F2"); x.border = { top: thin, left: thin, right: thin, bottom: med }; });
      ws.getRow(hr).height = 28;
      const money = '#,##0;-#,##0;"-"';
      for (let i = 0; i < nRows; i++) {
        const r = first + i, it = items[i], c = it ? calc(it) : null; ws.getRow(r).height = 20;
        ws.getCell(`B${r}`).value = { formula: `IF(C${r}="","",ROW()-${hr})`, result: it ? i + 1 : "" };
        ws.getCell(`C${r}`).value = it ? it.name : null;
        ws.getCell(`D${r}`).value = it && it.barcode ? String(it.barcode) : null;
        ws.getCell(`E${r}`).value = it && it.qty !== "" ? +it.qty : null;
        ws.getCell(`F${r}`).value = it && it.price !== "" ? +it.price : null;
        ws.getCell(`G${r}`).value = { formula: Q.vatIncl ? `IF(C${r}="","",ROUND(ROUND(F${r}*E${r},0)/1.1,0))` : `IF(C${r}="","",ROUND(F${r}*E${r},0))`, result: c ? c.supply : "" };
        ws.getCell(`H${r}`).value = { formula: Q.vatIncl ? `IF(C${r}="","",ROUND(F${r}*E${r},0)-G${r})` : `IF(C${r}="","",ROUND(G${r}*0.1,0))`, result: c ? c.tax : "" };
        ws.getCell(`I${r}`).value = { formula: `IF(C${r}="","",G${r}+H${r})`, result: c ? c.total : "" };
        for (let col = 2; col <= 9; col++) { const x = ws.getCell(r, col); x.border = box; x.font = F({ size: 9.5, bold: col === 9, color: { argb: col === 2 ? "FF7F7F7F" : "FF222222" } }); x.alignment = col === 3 ? L : col <= 4 ? C : R; if (col >= 5) x.numFmt = col <= 6 ? "#,##0" : money; }
      }
      ws.mergeCells(`B${tr}:F${tr}`); ws.getCell(`B${tr}`).value = "합    계"; ws.getRow(tr).height = 24;
      ws.getCell(`G${tr}`).value = { formula: `SUM(G${first}:G${last})`, result: tot.supply };
      ws.getCell(`H${tr}`).value = { formula: `SUM(H${first}:H${last})`, result: tot.tax };
      ws.getCell(`I${tr}`).value = { formula: `SUM(I${first}:I${last})`, result: tot.total };
      for (let c = 2; c <= 9; c++) { const x = ws.getCell(tr, c); x.fill = fill("FFF7F7F7"); x.border = { left: thin, right: thin, top: med, bottom: med }; x.font = F({ bold: true, color: { argb: c === 9 ? RD : c === 2 ? "FF7F7F7F" : "FF222222" } }); x.alignment = c === 2 ? C : R; if (c >= 7) x.numFmt = money; }

      let r = tr + 2;
      if (Q.imgCount) {
        section(ws, r, "■ 제품 이미지");
        const r1 = r + 1, NR = 9; for (let k = 0; k < NR; k++) ws.getRow(r1 + k).height = 20;
        const SLOTS = { 1: [[1, 8]], 2: [[1, 3], [4, 8]], 3: [[1, 2], [3, 5], [6, 8]] }[Q.imgCount], keys = Object.keys(XW);
        for (let n = 0; n < SLOTS.length; n++) {
          const [c1, c2] = SLOTS[n], src = Q.imgs[n];
          const sw = keys.slice(c1, c2 + 1).reduce((a, k) => a + colPx(XW[k]), 0) - 12, sh = NR * 20 * 4 / 3 - 8;
          if (src) { const z = await imgSize(src); if (z) { const k = Math.min(sw / z.w, sh / z.h); addImg(ws, src, { col: c1 + 0.05, row: r1 - 1 + 0.1 }, Math.round(z.w * k), Math.round(z.h * k)); } }
          const capRow = r1 + NR; ws.mergeCells(capRow, c1 + 1, capRow, c2 + 1);
          const cc = ws.getCell(capRow, c1 + 1); cc.value = Q.caps[n] || ""; cc.font = F({ size: 8.5, color: { argb: "FF8C8C8C" } }); cc.alignment = C;
        }
        r = r1 + NR + 2;
      }
      if (Q.notes.trim()) {
        section(ws, r, "■ 참고사항"); r++;
        for (const line of Q.notes.trim().split("\n")) { ws.mergeCells(`B${r}:I${r}`); ws.getCell(`B${r}`).value = line; ws.getCell(`B${r}`).font = F({ size: 9.5, color: { argb: "FF404040" } }); ws.getCell(`B${r}`).alignment = { horizontal: "left", vertical: "middle", indent: 1 }; ws.getRow(r).height = 16.5; r++; }
        r++;
      }
      const ct = Q.contact.filter(x => x[0] || x[1]);
      if (ct.length) {
        section(ws, r, "■ 결제 및 담당자 안내"); r++;
        ct.forEach(([k, v], i) => {
          ws.getCell(`B${r}`).value = k; ws.getCell(`B${r}`).font = F({ size: 9, color: { argb: "FF7F7F7F" } }); ws.getCell(`B${r}`).alignment = C; ws.getCell(`B${r}`).fill = fill("FFF7F7F7");
          ws.mergeCells(`C${r}:I${r}`); ws.getCell(`C${r}`).value = v; ws.getCell(`C${r}`).font = F({ size: 9.5, bold: i === 0 }); ws.getCell(`C${r}`).alignment = L;
          for (let c = 2; c <= 9; c++) ws.getCell(r, c).border = box; ws.getRow(r).height = 19; r++;
        });
      }
      r++; ws.mergeCells(`B${r}:I${r}`);
      const att = [Q.attachBiz && A.bizreg && "① 사업자등록증", Q.attachBank && A.bank && "② 통장사본"].filter(Boolean);
      ws.getCell(`B${r}`).value = S.footer || (att.length ? `첨부 : ${att.join("   ")}   |   ${sp.name}` : sp.name);
      ws.getCell(`B${r}`).font = F({ size: 8.5, color: { argb: "FF8C8C8C" } }); ws.getCell(`B${r}`).alignment = C;
      setup(ws, r);

      // ===== 2장 · 3장: 첨부 =====
      const attach = async (name, title, sub, src) => {
        const w2 = newSheet(name); await header(w2, title, sub); w2.getRow(6).height = 10;
        const z = await imgSize(src); if (!z) return;
        const total = "BCDEFGHI".split("").reduce((a, k) => a + colPx(XW[k]), 0) - 16;
        let w = total, h = Math.round(total * z.h / z.w); if (h > 1080) { h = 1080; w = Math.round(1080 * z.w / z.h); }
        addImg(w2, src, { col: 1.05, row: 6.1 }, w, h);
        const n = Math.ceil(h / (20 * 4 / 3)) + 1; for (let k = 0; k < n; k++) w2.getRow(7 + k).height = 20;
        const fr = 7 + n + 1; w2.mergeCells(`B${fr}:I${fr}`); w2.getCell(`B${fr}`).value = `${sp.name} · 견적 및 거래 확인 용도`;
        w2.getCell(`B${fr}`).font = F({ size: 8.5, color: { argb: "FF8C8C8C" } }); w2.getCell(`B${fr}`).alignment = C;
        setup(w2, fr);
      };
      if (Q.attachBiz && A.bizreg) await attach("사업자등록증", "사업자등록증", "BUSINESS REGISTRATION", A.bizreg);
      if (Q.attachBank && A.bank) await attach("통장사본", "통장사본", "BANK ACCOUNT", A.bank);

      const buf = await wb.xlsx.writeBuffer();
      const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      a.download = `견적서_${(Q.customer || "업체").replace(/[\\/:*?"<>|]/g, "")}_${Q.date}.xlsx`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      toast(`엑셀 파일을 저장했습니다: ${a.download}` + (Q.attachBiz && !A.bizreg || Q.attachBank && !A.bank ? " (첨부 이미지가 없는 장은 빠졌습니다)" : ""));
    } catch (e) { toast("엑셀 저장 실패: " + (e.message || e), true); }
    btn.disabled = false;
  }

  // ---------- 저장 / 불러오기 ----------
  async function save() {
    const items = Q.items.filter(it => it.name || it.sku);
    if (!Q.customer) return toast("수신 업체명을 입력하세요.", true);
    if (!items.length) return toast("품목을 1개 이상 입력하세요.", true);
    const btn = $("#qt-save"); btn.disabled = true; toast("저장 중...");
    try {
      const isNew = !Q.id; if (isNew) Q.id = newId();
      const t = totals();
      const keys = [], hist = [];
      items.forEach((it, i) => { if (!it.sku) return; const k = `${it.sku}|${Q.date}|${Q.id}|${String(i).padStart(2, "0")}`; keys.push(k);
        hist.push({ ns: ns("items"), k, v: [Q.date, Q.customer, +it.qty || 0, +it.price || 0, Q.id, it.name, it.barcode] }); });
      const old = (Q.itemKeys || []).filter(k => !keys.includes(k));
      if (old.length) await del(ns("items"), old);
      if (hist.length) await upsert(hist);
      // 직접 입력한 바코드 기억 (기초자료에 바코드가 없는 SKU만)
      const bcs = items.filter(it => it.sku && it.barcode && it.barcode !== masterBarcode(it.sku)).map(it => ({ ns: ns("barcodes"), k: it.sku, v: [it.barcode] }));
      if (bcs.length) { await upsert(bcs); bcs.forEach(r => barcodes[r.k] = r.v[0]); }
      const { imgs, ...body } = Q;
      const rec = { ...body, items, itemKeys: keys, total: t.total, updated: new Date().toISOString(), by: (user && user.email || "").split("@")[0] };
      await upsert([{ ns: ns("quotes"), k: Q.id, v: [rec] }]);
      const used = imgs.slice(0, Q.imgCount);
      if (used.some(Boolean)) await upsert([{ ns: ns("images"), k: Q.id, v: imgs }]);
      else await del(ns("images"), [Q.id]);
      Q.itemKeys = keys; Q.items = items.length ? items : Q.items;
      list = [rec, ...list.filter(q => q.id !== Q.id)].sort((a, b) => (b.date + b.id).localeCompare(a.date + a.id));
      dirty = false; $("#qt-st").textContent = `편집 중: ${Q.id} · ✓ 저장됨 ${new Date().toTimeString().slice(0, 5)}`;
      toast(isNew ? "새 견적을 저장했습니다. SKU 이력에도 기록되었습니다." : "수정 내용을 저장했습니다."); drawList(); drawItems();
    } catch (e) { toast("저장 실패: " + (e.message || e), true); }
    btn.disabled = false;
  }
  async function openQuote(id) {
    if (dirty && Q.id !== id && !confirm("저장하지 않은 내용이 있습니다. 다른 견적을 열까요?")) return;
    const rec = list.find(q => q.id === id); if (!rec) return toast("견적을 찾을 수 없습니다.", true);
    let imgs = ["", "", ""];
    try { const r = (await fetchNs(ns("images"))).find(x => x.k === id); if (r) imgs = r.v; } catch (e) { }
    Q = Object.assign(blankQuote(), JSON.parse(JSON.stringify(rec)), { imgs });
    openHist = -1; dirty = false; render(); window.scrollTo(0, 0); toast(`${rec.date} · ${rec.customer} 견적을 불러왔습니다.`);
  }
  async function removeQuote(id) {
    const rec = list.find(q => q.id === id); if (!rec || !confirm(`${rec.date} ${rec.customer} 견적을 삭제할까요? (SKU 이력에서도 빠집니다)`)) return;
    try {
      if (rec.itemKeys && rec.itemKeys.length) await del(ns("items"), rec.itemKeys);
      await del(ns("images"), [id]); await del(ns("quotes"), [id]);
      list = list.filter(q => q.id !== id); if (Q.id === id) { Q = blankQuote(); render(); } else drawList();
      toast("삭제했습니다.");
    } catch (e) { toast("삭제 실패: " + (e.message || e), true); }
  }
  // 수신 업체명 드롭다운 (단어 일부만 맞아도 검색, 방향키·Enter 선택)
  function bindCust(customers, cmap) {
    const inp = $("#qf-cust"), dd = $("#qf-cdd"); if (!inp || !dd) return;
    let hl = -1, shown = [];
    const norm = s => String(s || "").toLowerCase().replace(/\s+/g, "");
    const draw = () => {
      const q = inp.value.trim().toLowerCase(), toks = q.split(/\s+/).filter(Boolean), qn = norm(q);
      shown = !q ? customers : customers.filter(c => { const l = c.toLowerCase(); return toks.every(t => l.includes(t)) || norm(c).includes(qn); });
      hl = -1;
      dd.innerHTML = shown.length ? shown.map((c, i) => `<div class="o" data-i="${i}"><span>${H(c)}</span><small>${cmap[c].n}건 · ${H(cmap[c].last)}</small></div>`).join("")
        : `<div class="e">${customers.length ? "일치하는 업체가 없습니다. 입력한 이름 그대로 저장됩니다." : "저장된 업체가 없습니다."}</div>`;
      dd.classList.add("on");
    };
    const pick = i => { const c = shown[i]; if (c == null) return; inp.value = c; Q.customer = c; dd.classList.remove("on"); touch(); drawItems(); };
    const mark = () => dd.querySelectorAll(".o").forEach((el, i) => { el.classList.toggle("hl", i === hl); if (i === hl) el.scrollIntoView({ block: "nearest" }); });
    inp.addEventListener("focus", draw); inp.addEventListener("click", draw); inp.addEventListener("input", draw);
    inp.addEventListener("blur", () => setTimeout(() => dd.classList.remove("on"), 150));
    inp.addEventListener("keydown", e => {
      if (!dd.classList.contains("on")) { if (e.key === "ArrowDown") draw(); return; }
      if (e.key === "ArrowDown") { e.preventDefault(); hl = Math.min(shown.length - 1, hl + 1); mark(); }
      else if (e.key === "ArrowUp") { e.preventDefault(); hl = Math.max(0, hl - 1); mark(); }
      else if (e.key === "Enter" && hl >= 0) { e.preventDefault(); pick(hl); }
      else if (e.key === "Escape") dd.classList.remove("on");
    });
    dd.addEventListener("mousedown", e => { e.preventDefault(); const o = e.target.closest(".o"); if (o) pick(+o.dataset.i); });
  }
  function drawList() {
    const tb = $("#qt-lrows"); if (!tb) return;
    const f = ($("#qt-lq")?.value || "").toLowerCase().trim();
    const all = list.filter(q => !f || `${q.customer} ${q.items.map(it => it.name + " " + it.sku).join(" ")}`.toLowerCase().includes(f));
    const pages = Math.max(1, Math.ceil(all.length / 100)); if (lpage > pages) lpage = pages; if (lpage < 1) lpage = 1;
    const rows = all.slice((lpage - 1) * 100, lpage * 100);
    tb.innerHTML = rows.map(q => `<tr style="${q.id === Q.id ? "background:var(--pri2)" : ""}"><td style="white-space:nowrap">${H(q.date)}</td><td><b>${H(q.customer)}</b></td>
      <td class="mut" style="white-space:normal">${H(q.items[0] ? q.items[0].name : "")}${q.items.length > 1 ? ` 외 ${q.items.length - 1}건` : ""}</td><td style="text-align:right">${won(q.total)}</td>
      <td style="white-space:nowrap;width:1%"><button class="btn sm ghost" data-o="${H(q.id)}">불러오기</button> <button class="del" data-d="${H(q.id)}">삭제</button></td></tr>`).join("")
      || `<tr><td colspan="5" class="mut">${list.length ? "검색 결과가 없습니다." : "아직 저장된 견적이 없습니다."}</td></tr>`;
    tb.querySelectorAll("[data-o]").forEach(b => b.onclick = () => openQuote(b.dataset.o));
    tb.querySelectorAll("[data-d]").forEach(b => b.onclick = () => removeQuote(b.dataset.d));
    // 페이지 번호 (100건 단위)
    const pg = $("#qt-pager"); if (!pg) return;
    if (pages <= 1) { pg.innerHTML = ""; return; }
    const nums = []; for (let p = 1; p <= pages; p++) { if (p === 1 || p === pages || Math.abs(p - lpage) <= 3) nums.push(p); else if (nums[nums.length - 1] !== 0) nums.push(0); }
    pg.innerHTML = `<button type="button" data-p="${lpage - 1}" ${lpage === 1 ? "disabled" : ""}>‹</button>`
      + nums.map(p => p ? `<button type="button" data-p="${p}" class="${p === lpage ? "on" : ""}">${p}</button>` : `<span class="gap">…</span>`).join("")
      + `<button type="button" data-p="${lpage + 1}" ${lpage === pages ? "disabled" : ""}>›</button><span class="mut" style="font-size:12px;margin-left:6px">${((lpage - 1) * 100 + 1).toLocaleString()}–${Math.min(lpage * 100, all.length).toLocaleString()} / ${all.length.toLocaleString()}건</span>`;
    pg.querySelectorAll("[data-p]").forEach(b => b.onclick = () => { lpage = +b.dataset.p; drawList(); tb.closest(".card").scrollIntoView({ block: "start", behavior: "smooth" }); });
  }

  // ---------- 양식 설정 ----------
  function settingsModal() {
    const s = JSON.parse(JSON.stringify(S)), a = { ...A }, sp = s.supplier;
    const ov = document.createElement("div"); ov.className = "qt-ov";
    const F = [["regno", "등록번호"], ["name", "상호"], ["ceo", "대표자"], ["addr", "주소"], ["biz", "업태"], ["item", "종목"]];
    const IM = [["logo", "회사 로고", 800, "image/png"], ["seal", "법인 도장 (배경 투명 PNG 권장)", 400, "image/png"], ["bizreg", "사업자등록증", 1600, "image/jpeg"], ["bank", "통장사본 (이미지 또는 PDF)", 1600, "image/jpeg"]];
    ov.innerHTML = `<div class="qt-modal"><h3>⚙ 견적서 양식 설정 <span class="mut" style="font-weight:400;font-size:12.5px">— 모든 직원에게 공통 적용</span></h3>
      <div style="font-weight:600;margin:4px 0 6px">공급자 정보</div><div class="g">${F.map(([k, l]) => `<label style="${k === "addr" ? "grid-column:1/-1" : ""}">${l}<input data-s="${k}" value="${H(sp[k])}"></label>`).join("")}</div>
      <div style="font-weight:600;margin:14px 0 6px">기본 참고사항 <span class="mut" style="font-weight:400;font-size:12px">새 견적을 만들 때 자동으로 들어갑니다</span></div><textarea id="qs-notes" rows="6">${H(s.notes)}</textarea>
      <div style="font-weight:600;margin:14px 0 6px">기본 결제 및 담당자 안내</div><div id="qs-ct"></div>
      <label style="margin-top:10px">하단 문구 (비우면 첨부 안내 자동)<input id="qs-ft" value="${H(s.footer)}"></label>
      <div style="font-weight:600;margin:14px 0 6px">이미지</div><div class="imgs">${IM.map(([k, l]) => `<div><div style="font-size:12.5px">${l}</div><div id="qs-pv-${k}">${a[k] ? `<img src="${a[k]}">` : `<span class="mut" style="font-size:12px">없음</span>`}</div><input type="file" data-im="${k}" accept="image/*${k === "bank" || k === "bizreg" ? ",application/pdf" : ""}" style="width:100%;font-size:11.5px;padding:3px"></div>`).join("")}</div>
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:16px"><button type="button" class="sub" id="qs-cancel">닫기</button><button type="button" id="qs-save">설정 저장</button></div></div>`;
    document.body.appendChild(ov);
    const drawCt = () => { const box = ov.querySelector("#qs-ct"); box.innerHTML = s.contact.map((r, i) => `<div class="row" style="margin-bottom:6px;gap:6px;flex-wrap:nowrap"><input data-ci="${i}" data-j="0" value="${H(r[0])}" style="flex:0 0 100px"><input data-ci="${i}" data-j="1" value="${H(r[1])}" style="flex:1"><button type="button" class="del" data-cx="${i}">✕</button></div>`).join("") + `<button type="button" class="btn sm ghost" id="qs-cadd">+ 줄 추가</button>`;
      box.querySelectorAll("[data-ci]").forEach(el => el.oninput = () => s.contact[+el.dataset.ci][+el.dataset.j] = el.value);
      box.querySelectorAll("[data-cx]").forEach(el => el.onclick = () => { s.contact.splice(+el.dataset.cx, 1); drawCt(); });
      box.querySelector("#qs-cadd").onclick = () => { s.contact.push(["", ""]); drawCt(); }; };
    drawCt();
    ov.querySelectorAll("[data-s]").forEach(el => el.oninput = () => sp[el.dataset.s] = el.value);
    ov.querySelectorAll("[data-im]").forEach(el => el.onchange = async () => {
      const k = el.dataset.im, spec = IM.find(x => x[0] === k), f = el.files[0]; if (!f) return;
      try { a[k] = await fileToImg(f, spec[2], spec[3]); ov.querySelector("#qs-pv-" + k).innerHTML = `<img src="${a[k]}">`; } catch (e) { alert("이미지를 읽지 못했습니다: " + (e.message || e)); }
    });
    const close = () => ov.remove();
    ov.querySelector("#qs-cancel").onclick = close;
    ov.querySelector("#qs-save").onclick = async () => {
      s.notes = ov.querySelector("#qs-notes").value; s.footer = ov.querySelector("#qs-ft").value.trim();
      try {
        await upsert([{ ns: ns("settings"), k: "main", v: [s] }]);
        const ch = IM.map(x => x[0]).filter(k => a[k] && a[k] !== A[k]).map(k => ({ ns: ns("assets"), k, v: [a[k]] }));
        if (ch.length) await upsert(ch);
        const wasBlank = !Q.id && !dirty;
        S = s; A = a; if (wasBlank) Q = blankQuote();
        close(); render(); toast("양식 설정을 저장했습니다.");
      } catch (e) { alert("저장 실패: " + (e.message || e)); }
    };
  }
})();
