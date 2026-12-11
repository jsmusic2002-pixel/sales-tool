// =====================================================================
// 정아람 · 테무 발주서 변환기  (#/util/temu-po)
//  - '테무 발주 매크로.exe'(파이썬)와 똑같은 규칙으로 테무 주문 CSV를 정제합니다.
//  - 파일은 이 브라우저 안에서만 처리되고, 같은 파일명으로 내려받습니다(원본 대신 이 파일을 쓰면 됨).
//  규칙 (1행 = 제목 줄, 2행부터 처리 · 열이 55칸보다 적으면 빈칸으로 채움)
//   O  : 숫자만 남김 (비어 있으면 그대로)
//   U  : "+82 " 제거
//   AU : '원'·쉼표·공백 제거 후 숫자 (비어 있으면 그대로)
//   AW : '원'·쉼표·공백 제거 후 숫자 (비어 있으면 그대로)
//   AZ2: "배송건수 : " + 반올림((AU 합계 + AW 합계) / 3000)
//   AM : (AN + AT) / O        (O가 0이면 0)
//   AX : AA & Z & " " & V & " " & W
//   AY : (AP + AV × 1.1) / O  (O가 0이면 0)
// index.html 의 ship-log.js 아래에 <script src="temu-po.js"></script>
// =====================================================================
(() => {
  "use strict";
  const ROUTE = "util/temu-po", LABEL = "테무 발주서 변환기";
  const H = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const NF = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 2 });

  // ---------- 왼쪽 메뉴 (정아람 묶음에 추가: pa-reader.js 의 PaNav 가 읽음) ----------
  window.PaNavLinks = (window.PaNavLinks || []).concat([{ id: ROUTE, label: LABEL }]);

  // ---------- 열 번호 (0부터) ----------
  const C = { V: 21, W: 22, U: 20, O: 14, Z: 25, AA: 26, AM: 38, AN: 39, AP: 41, AT: 45, AU: 46, AV: 47, AW: 48, AX: 49, AY: 50, AZ: 51 };
  const colName = i => { let s = ""; for (i++; i; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + (i - 1) % 26) + s; return s; };

  // ---------- 파이썬과 같은 숫자 읽기·쓰기 ----------
  // float("...") : 공백 허용, 숫자 사이 '_' 허용, inf/nan 허용, 그 외는 오류
  const pyFloat = raw => {
    const s = String(raw).trim();
    if (/^[+-]?(inf|infinity)$/i.test(s)) return s[0] === "-" ? -Infinity : Infinity;
    if (/^[+-]?nan$/i.test(s)) return NaN;
    const m = /^[+-]?(\d(?:_?\d)*)?(?:\.(\d(?:_?\d)*)?)?(?:[eE][+-]?\d(?:_?\d)*)?$/.exec(s);
    if (!s || !m || !(m[1] || m[2])) throw new Error(`숫자로 바꿀 수 없는 값: '${raw}'`);
    return Number(s.replace(/_/g, ""));
  };
  // str(float) : 1234 → "1234.0", 1e-05 / 1e+16 같은 표기까지 파이썬과 동일
  const pyStr = x => {
    if (Number.isNaN(x)) return "nan";
    if (!Number.isFinite(x)) return x < 0 ? "-inf" : "inf";
    if (x === 0) return Object.is(x, -0) ? "-0.0" : "0.0";
    const a = Math.abs(x);
    if (a >= 1e16 || a < 1e-4) { const [m, e] = x.toExponential().split("e"); const sg = e[0] === "-" ? "-" : "+", d = e.replace(/^[+-]/, ""); return `${m}e${sg}${d.padStart(2, "0")}`; }
    const s = String(x); return /[.e]/.test(s) ? s : s + ".0";
  };
  const roundHalfEven = x => { const f = Math.floor(x), d = x - f; return d > 0.5 ? f + 1 : d < 0.5 ? f : (f % 2 === 0 ? f : f + 1); };
  const money = v => String(v).replace(/[원,\s]/g, "");

  // ---------- CSV (파이썬 csv 모듈과 같은 방식) ----------
  function parseCsv(t) {
    const rows = []; let row = [], f = "", q = false, i = 0, any = false;
    const endField = () => { row.push(f); f = ""; }, endRow = () => { endField(); rows.push(row.length === 1 && row[0] === "" && !any ? [] : row); row = []; any = false; };
    while (i < t.length) {
      const c = t[i];
      if (q) {
        if (c === '"') { if (t[i + 1] === '"') { f += '"'; i += 2; continue; } q = false; i++; continue; }
        f += c; i++; continue;
      }
      if (c === '"' && f === "") { q = true; any = true; i++; continue; }
      if (c === ",") { endField(); any = true; i++; continue; }
      if (c === "\r" || c === "\n") { endRow(); i += c === "\r" && t[i + 1] === "\n" ? 2 : 1; continue; }
      f += c; i++;
    }
    if (f !== "" || row.length || any) endRow();
    return rows;
  }
  const csvCell = v => /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  const toCsv = rows => rows.map(r => r.length === 1 && r[0] === "" ? '""' : r.map(csvCell).join(",")).join("\r\n") + (rows.length ? "\r\n" : "");

  // 인코딩: UTF-8(BOM 포함) 먼저, 안 되면 cp949(=euc-kr)
  async function readText(file) {
    const buf = await file.arrayBuffer();
    try { return { text: new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(buf), enc: "UTF-8" }; }
    catch (e) { return { text: new TextDecoder("euc-kr").decode(buf), enc: "CP949" }; }
  }

  // ---------- 변환 (exe 의 process_csv 와 동일) ----------
  function convert(rows) {
    if (!rows.length) throw new Error("파일이 비어 있거나 읽을 수 없습니다.");
    let auSum = 0, awSum = 0;
    for (let i = 1; i < rows.length; i++) {
      const r = rows[i];
      while (r.length < 55) r.push("");
      if (r[C.O]) { const n = r[C.O].replace(/[^0-9]/g, ""); r[C.O] = n ? n.replace(/^0+(?=\d)/, "") : "0"; }
      if (r[C.U]) r[C.U] = r[C.U].split("+82 ").join("");
      if (r[C.AU]) {
        const s = money(r[C.AU]); let v = 0;
        try { v = s ? pyFloat(s) : 0; } catch (e) { throw new Error(`${i + 1}행 AU열: ${e.message}`); }
        r[C.AU] = s ? pyStr(v) : "0"; auSum += v;
      }
      if (r[C.AW]) {
        let v = 0; const has = !!r[C.AW].trim();
        try { v = has ? pyFloat(money(r[C.AW])) : 0; } catch (e) { throw new Error(`${i + 1}행 AW열: ${e.message}`); }
        r[C.AW] = has ? pyStr(v) : "0"; awSum += v;
      }
    }
    const count = roundHalfEven((auSum + awSum) / 3000);
    if (rows.length > 1) rows[1][C.AZ] = "배송건수 : " + count;
    for (let i = 1; i < rows.length; i++) {
      const r = rows[i];
      let o = 0; try { o = r[C.O].trim() ? pyFloat(r[C.O]) : 0; } catch (e) { o = 0; }
      const cv = k => { if (!r[k]) return 0; try { return pyFloat(money(r[k])); } catch (e) { return 0; } };
      r[C.AM] = o === 0 ? "0" : pyStr((cv(C.AN) + cv(C.AT)) / o);
      r[C.AX] = `${r[C.AA]}${r[C.Z]} ${r[C.V]} ${r[C.W]}`.trim();
      r[C.AY] = o === 0 ? "0" : pyStr((cv(C.AP) + cv(C.AV) * 1.1) / o);
    }
    return { rows, auSum, awSum, count };
  }

  // ---------- 스타일 ----------
  const css = document.createElement("style");
  css.textContent = `
.tp-grid{display:grid;grid-template-columns:minmax(0,1.25fr) minmax(0,1fr);gap:16px}@media(max-width:900px){.tp-grid{grid-template-columns:minmax(0,1fr)}}
.tp-rules{display:grid;gap:7px;font-size:13px}.tp-rules div{display:flex;gap:10px;align-items:baseline}.tp-rules b{flex:none;min-width:44px;font-family:ui-monospace,Consolas,monospace;color:var(--pri);font-size:12.5px}
.tp-tiles{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin:16px 0}@media(max-width:760px){.tp-tiles{grid-template-columns:repeat(2,minmax(0,1fr))}}
.tp-tile{background:var(--card);border:1px solid var(--line);border-radius:var(--r);padding:12px 16px;box-shadow:var(--sh)}.tp-tile .l{font-size:12.5px;color:var(--mut)}.tp-tile .v{font-size:22px;font-weight:700;font-variant-numeric:tabular-nums}.tp-tile.hl .v{color:var(--pri)}
.tp-err{margin-top:10px;padding:10px 14px;border-radius:10px;background:#fee2e2;color:#b91c1c;font-size:13px;white-space:pre-wrap}
.tp-ok{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:12px;padding:10px 14px;border-radius:10px;background:#e8f7ee;color:#0f7a3d;font-size:13px}
.tp-wrap{overflow:auto;max-height:460px;border:1px solid var(--line);border-radius:10px}
.tp-tb{width:100%;border-collapse:collapse;font-size:12.5px}.tp-tb th{position:sticky;top:0;background:var(--card);text-align:left;padding:7px 10px;border-bottom:1px solid var(--line);color:var(--mut);font-weight:600;white-space:nowrap}.tp-tb th small{display:block;font-weight:500;color:var(--mut2);font-size:11px}
.tp-tb td{padding:6px 10px;border-bottom:1px solid var(--line2);white-space:nowrap;max-width:280px;overflow:hidden;text-overflow:ellipsis}.tp-tb td.n{text-align:right;font-variant-numeric:tabular-nums}`;
  document.head.append(css);

  // ---------- 상태·화면 ----------
  let file = null, res = null, err = "";
  const root = () => document.getElementById("tp-body");

  function paint() {
    if (!root()) return;
    const head = res ? res.rows[0] || [] : [];
    const hn = i => head[i] ? `<small>${H(head[i])}</small>` : "";
    const show = res ? res.rows.slice(1, 201) : [];
    root().innerHTML = `<div class="tp-grid">
      <div class="card" style="margin:0">
        <h3 style="margin:0 0 12px;font-size:15px">테무 주문 CSV 올리기</h3>
        <label class="drop ${file ? "has" : ""}" id="tp-drop"><input type="file" id="tp-in" accept=".csv,text/csv">
          <b>${file ? `<span class="fn">${H(file.name)}</span>` : "CSV 파일을 여기에 끌어놓거나 클릭해서 선택"}</b>
          <span>${file ? "다른 파일로 바꾸려면 다시 끌어놓거나 클릭" : ".csv · UTF-8 / CP949(엑셀 한글) 모두 가능"}</span></label>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
          <button class="btn" id="tp-go" style="height:40px;padding:0 22px" ${file ? "" : "disabled"}>변환하고 내려받기</button>
          ${res ? `<button class="btn ghost" id="tp-dl" style="height:40px">다시 내려받기</button>` : ""}
          <span class="hint">🔒 파일은 이 브라우저에서만 처리돼요</span></div>
        ${err ? `<div class="tp-err">${H(err)}</div>` : ""}
        ${res ? `<div class="tp-ok">✓ 변환 완료 · <b>${H(file.name)}</b> 로 내려받았어요 (${H(res.enc)} → UTF-8)</div>` : ""}
      </div>
      <div class="card" style="margin:0">
        <h3 style="margin:0 0 12px;font-size:15px">🔧 이렇게 바꿔요 <span class="hint" style="font-weight:500">· 2행부터</span></h3>
        <div class="tp-rules">
          <div><b>O</b><span>숫자만 남기기</span></div>
          <div><b>U</b><span>전화번호 앞 "+82 " 지우기</span></div>
          <div><b>AU·AW</b><span>'원'·쉼표·공백 지우고 숫자로</span></div>
          <div><b>AZ2</b><span>배송건수 = (AU 합계 + AW 합계) ÷ 3,000 반올림</span></div>
          <div><b>AM</b><span>(AN + AT) ÷ O</span></div>
          <div><b>AX</b><span>AA·Z·V·W 이어 붙인 주소</span></div>
          <div><b>AY</b><span>(AP + AV × 1.1) ÷ O</span></div>
        </div>
        <div class="hint" style="margin-top:12px">기존 '테무 발주 매크로.exe'와 같은 계산이에요. 다만 원본 파일을 덮어쓰지 않고, 같은 이름으로 내려받습니다.</div>
      </div></div>
      ${res ? `<div class="tp-tiles">
        <div class="tp-tile hl"><div class="l">배송건수 (AZ2)</div><div class="v">${NF.format(res.count)}</div></div>
        <div class="tp-tile"><div class="l">주문 행</div><div class="v">${NF.format(res.rows.length - 1)}</div></div>
        <div class="tp-tile"><div class="l">AU 합계</div><div class="v">${NF.format(res.auSum)}</div></div>
        <div class="tp-tile"><div class="l">AW 합계</div><div class="v">${NF.format(res.awSum)}</div></div></div>
      <div class="card" style="margin:0"><h3 style="margin:0 0 12px;font-size:15px">미리보기 <span class="hint" style="font-weight:500">· 바뀐 열만${res.rows.length - 1 > 200 ? ` · 앞 200행` : ""}</span></h3>
        <div class="tp-wrap"><table class="tp-tb"><thead><tr><th>행</th>
          ${[["O", C.O], ["U", C.U], ["AU", C.AU], ["AW", C.AW], ["AM", C.AM], ["AY", C.AY], ["AX", C.AX]].map(([n, i]) => `<th>${n}${hn(i)}</th>`).join("")}</tr></thead>
          <tbody>${show.map((r, k) => `<tr><td class="n">${k + 2}</td><td class="n">${H(r[C.O])}</td><td>${H(r[C.U])}</td><td class="n">${H(r[C.AU])}</td><td class="n">${H(r[C.AW])}</td><td class="n">${H(r[C.AM])}</td><td class="n">${H(r[C.AY])}</td><td title="${H(r[C.AX])}">${H(r[C.AX])}</td></tr>`).join("")}</tbody></table></div></div>` : ""}`;
    bind();
  }

  function bind() {
    const drop = document.getElementById("tp-drop"), inp = document.getElementById("tp-in");
    const pick = f => { if (!f) return; if (!/\.csv$/i.test(f.name)) { err = "CSV 파일(.csv)만 넣을 수 있어요."; return paint(); } file = f; res = null; err = ""; paint(); };
    inp.onchange = () => pick(inp.files[0]);
    drop.ondragover = e => { e.preventDefault(); drop.classList.add("over"); };
    drop.ondragleave = () => drop.classList.remove("over");
    drop.ondrop = e => { e.preventDefault(); drop.classList.remove("over"); pick(e.dataTransfer.files[0]); };
    document.getElementById("tp-go").onclick = run;
    const dl = document.getElementById("tp-dl"); if (dl) dl.onclick = download;
  }

  async function run() {
    if (!file) return;
    err = ""; res = null;
    try {
      const { text, enc } = await readText(file);
      res = { ...convert(parseCsv(text)), enc };
      download();
    } catch (e) { err = "처리 중 오류가 발생했습니다:\n" + (e.message || e); res = null; }
    paint();
  }

  function download() {
    if (!res) return;
    const blob = new Blob(["\ufeff" + toCsv(res.rows)], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = file.name;
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  // ---------- 라우팅 ----------
  const base = window.QuoteView;
  window.QuoteView = shell => {
    if (!location.hash.startsWith("#/" + ROUTE)) return base(shell);
    shell(ROUTE, `<div class="ph"><div><h1>${LABEL}</h1><div class="sub"><span>테무 주문 CSV를 발주용으로 정제해요 (숫자 정리·배송건수·단가 계산)</span></div></div></div><div id="tp-body"></div>`);
    paint();
  };

  // 테스트용 (브라우저 밖)
  if (typeof module !== "undefined") module.exports = { parseCsv, toCsv, convert, pyStr, pyFloat };
})();
