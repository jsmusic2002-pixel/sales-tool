// 업무 유틸리티 > 로켓그로스 입고생성  (#/util/rgin)
//  센터별로 [센터 연락처·주소 텍스트] + [쿠팡 상품목록(박스별) 복사 텍스트]를 붙여넣으면 DADA-ERP 입고 엑셀로 변환합니다.
//  - 박스 1개 = 1행, 주소2(박스번호) = ★(박스번호/총박스수)★, 발주서번호 = 날짜(YYYYMMDD)+무작위 6자리
//  - 한 박스에 상품 2종 이상 → 상품마다 1행, 주소2 공란 + 경고
//  - 파일명: YYYYMMDD출고_센터명_N박스.xlsx
//  - 센터 주소는 lookup 'rg-inbound/centers' 에 저장해 다음부터 센터명만 쓰면 자동 입력
(() => {
  const S = v => (v == null ? "" : String(v)).trim();
  const H = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // ---------- 코어 ----------
  // 쿠팡 '상품목록 > 박스별' 복사 텍스트 → [{n, declared, items:[{name, optId, qty}]}]
  function parseBoxes(text) {
    const lines = String(text || "").split(/\r?\n|\t/).map(S).filter(Boolean);
    const boxes = []; let box = null, last = "", pend = null;
    if (lines.includes("입고생성") && !lines.some(l => /^박스\s*\d+$/.test(l))) {   // 합포장(1박스) 양식: 상품명 / 옵션ID / 소비기한 / 제조일자 / 입고생성 N / 입고완료 N / 판매개시 N
      box = { n: 1, declared: null, items: [] }; boxes.push(box); let want = false;
      for (const l of lines) {
        if (/^(등록상품명,?\s*옵션명|소비기한|제조일자|상품수|해당없음|입고완료|판매개시)$/.test(l)) continue;
        if (/^옵션\s*ID/i.test(l)) { pend = { name: last, optId: (l.match(/\d+/) || [""])[0], qty: null }; box.items.push(pend); want = false; continue; }
        if (l === "입고생성") { want = true; continue; }
        if (/^[\d,]+$/.test(l)) { if (want && pend && pend.qty == null) { pend.qty = +l.replace(/,/g, ""); pend = null; want = false; } continue; }
        if (!pend) last = l;
      }
      return boxes;
    }
    for (const l of lines) {
      let m;
      if (/^(박스명|등록상품명,?\s*옵션명|상품수)$/.test(l)) continue;
      if ((m = l.match(/^박스\s*(\d+)$/))) { box = { n: +m[1], declared: null, items: [] }; boxes.push(box); last = ""; pend = null; continue; }
      if (!box) continue;
      if ((m = l.match(/^상품\s*\d+\s*,\s*상품수량\s*([\d,]+)/))) { box.declared = +m[1].replace(/,/g, ""); continue; }
      if ((m = l.match(/^옵션\s*ID\s*[:：]?\s*(\d*)/i))) { pend = { name: last, optId: m[1], qty: null }; box.items.push(pend); continue; }
      if (/^[\d,]+$/.test(l)) { if (pend && pend.qty == null) { pend.qty = +l.replace(/,/g, ""); pend = null; } continue; }
      if (!pend) last = l;      // 옵션ID 앞 줄 = 상품명 (옵션ID 뒤 'Small' 같은 줄은 무시)
    }
    return boxes;
  }
  // 센터 연락처·주소 텍스트 → {name, addr, zip, phone}
  function parseCenter(text) {
    const t = String(text || ""), lines = t.split(/\r?\n/).map(S).filter(Boolean);
    const at = k => { const l = lines.find(x => x.startsWith(k)); return l ? S(l.slice(k.length)) : ""; };
    const i = lines.findIndex(x => /^연락처\s*및\s*주소/.test(x));
    const nm = i >= 0 && lines[i + 1] && !/^(주소|우편번호|전화번호)/.test(lines[i + 1]) ? lines[i + 1] : "";
    const ph = (at("전화번호").match(/\d{2,4}-\d{3,4}-\d{4}/) || [""])[0];
    return { name: nm, addr: at("주소"), zip: at("우편번호"), phone: ph };
  }
  const pad = (n, w) => String(n).padStart(w, "0");
  const ymd = d => d.getFullYear() + pad(d.getMonth() + 1, 2) + pad(d.getDate(), 2);
  const used = new Set();
  const rand6 = () => { for (;;) { const a = new Uint32Array(1); crypto.getRandomValues(a); const s = pad(a[0] % 1e6, 6); if (!used.has(s)) { used.add(s); return s; } } };

  // 센터 1곳 → { rows, warns, errs }
  function build(c, date) {
    const warns = [], errs = [], boxes = parseBoxes(c.items), name = S(c.name);
    const info = c.addrText ? parseCenter(c.addrText) : { addr: c.saved?.[0] || "", phone: c.saved?.[2] || "" };
    const addr = info.addr || c.saved?.[0] || "", phone = info.phone || c.saved?.[2] || "";
    if (!name) errs.push("센터명을 입력하세요.");
    if (!addr) errs.push("센터 주소를 읽지 못했어요. '주소' 줄이 포함되게 붙여넣으세요.");
    if (!phone) warns.push("전화번호를 읽지 못했어요. 연락처 칸이 비게 됩니다.");
    if (!boxes.length) errs.push("박스 정보를 읽지 못했어요. 쿠팡 '상품목록 > 박스별' 화면을 복사해 붙여넣으세요.");
    const total = +c.total || boxes.length;
    if (c.total && boxes.length && +c.total !== boxes.length) warns.push(`입력한 박스 수(${c.total})와 붙여넣은 박스 수(${boxes.length})가 달라요. 파일명·★(n/총수)★ 는 입력한 박스 수(${total}) 기준입니다.`);
    const nums = boxes.map(b => b.n), dup = nums.filter((n, i) => nums.indexOf(n) !== i);
    if (dup.length) warns.push(`박스 번호가 중복됐어요: ${[...new Set(dup)].join(", ")}`);
    const miss = []; for (let i = 1; i <= total; i++) if (!nums.includes(i)) miss.push(i);
    if (boxes.length && miss.length) warns.push(`붙여넣기에 없는 박스 번호: ${miss.join(", ")}`);
    const rows = [];
    for (const b of boxes) {
      const multi = b.items.length > 1;
      if (!b.items.length) { warns.push(`박스 ${b.n}: 상품을 읽지 못했어요.`); continue; }
      if (multi) warns.push(`박스 ${b.n}: 상품 ${b.items.length}종이 들어 있어 ${b.items.length}행으로 나누고 주소2(박스번호)를 비웠어요. 센터에서 박스를 구분하지 못할 수 있으니 확인하세요.`);
      const sum = b.items.reduce((s, x) => s + (x.qty || 0), 0);
      if (b.declared != null && b.declared !== sum) warns.push(`박스 ${b.n}: 박스 상품수량(${b.declared})과 상품 수량 합(${sum})이 달라요.`);
      for (const it of b.items) {
        if (it.qty == null) errs.push(`박스 ${b.n}: '${it.name}' 수량을 읽지 못했어요.`);
        if (!it.name) errs.push(`박스 ${b.n}: 상품명을 읽지 못했어요.`);
        rows.push({ no: date + rand6(), center: name, addr, box: multi ? "" : `★(${b.n}/${total})★`, phone, name: it.name, opt: "", qty: it.qty ?? "", boxNo: b.n });
      }
    }
    return { rows, warns, errs, total, file: `${date}출고_${name}_${total}박스.xlsx` };
  }
  window.RgInbound = { parseBoxes, parseCenter, build };
  if (typeof document === "undefined") return;

  // ---------- 화면 ----------
  const css = document.createElement("style");
  css.textContent = `
.rg-top{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:14px}.rg-top label{font-size:13px;color:var(--mut);display:flex;gap:6px;align-items:center}
.rg-c{padding:16px 18px;margin-bottom:14px}.rg-ch{display:flex;gap:10px;align-items:center;margin-bottom:12px;flex-wrap:wrap}.rg-ch b{font-size:14px}
.rg-ch input.nm{width:150px}.rg-ch input.bx{width:70px}.rg-ch .x{margin-left:auto}
.rg-g{display:grid;grid-template-columns:1fr 1.4fr;gap:12px}@media(max-width:1100px){.rg-g{grid-template-columns:1fr}}
.rg-g label{display:block;font-size:12px;color:var(--mut);margin-bottom:4px;font-weight:600}.rg-g textarea{width:100%;height:150px;font-size:12.5px;resize:vertical}
.rg-warn{background:#fff7e6;border:1px solid #fde1a8;color:#8a5a00;border-radius:10px;padding:10px 14px;margin:0 0 10px;font-size:13px}.rg-warn b{display:block;margin-bottom:4px}.rg-warn li{margin:2px 0}
.rg-err{background:#fee2e2;border:1px solid #fecaca;color:#991b1b}
.rg-t{width:100%;border-collapse:collapse;font-size:13px}.rg-t th{text-align:left;color:var(--mut);font-weight:600;padding:7px 8px;background:#fafbfe;border-bottom:1px solid var(--line);white-space:nowrap}
.rg-t td{padding:4px 6px;border-bottom:1px solid var(--line2)}.rg-t input{width:100%;border:1px solid transparent;background:transparent;padding:4px 6px;border-radius:6px}.rg-t input:hover,.rg-t input:focus{border-color:var(--line);background:#fff}
.rg-t td.n input{text-align:right;width:70px}.rg-t tr.multi td{background:#fffbea}
.rg-ok{display:flex;gap:8px;align-items:center;font-size:13px;margin:8px 0}`;
  document.head.append(css);
  window.RgUtil = active => `<a class="rw ${active === "util/rgin" ? "on" : ""}" href="#/util/rgin" title="로켓그로스 입고생성"><span class="ic">🚚</span><span class="lb">로켓그로스 입고생성</span></a>`;
  const base = window.QuoteView;
  window.QuoteView = shell => location.hash.startsWith("#/util/rgin") ? view(shell) : base(shell);

  let date = ymd(new Date()), cards = [{ name: "", total: "", addrText: "", items: "" }], out = null, saved = {};
  const dateIso = () => `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6)}`;

  async function view(shell) {
    shell("util/rgin", `<div class="ph"><div><h1>로켓그로스 입고생성</h1><div class="sub"><span>센터별 입고 정보를 붙여넣으면 DADA-ERP 입고 엑셀로 변환해요</span><span>🔒 파일은 이 브라우저에서만 처리돼요</span></div></div></div><div id="rg-body"></div>`);
    try { saved = Object.fromEntries((await fetchNs("rg-inbound/centers")).map(r => [r.k, r.v])); } catch (e) { saved = {}; }
    draw();
  }
  const sync = () => document.querySelectorAll("[data-c]").forEach(el => { const [i, k] = el.dataset.c.split(":"); if (cards[+i]) cards[+i][k] = el.value; });

  function draw() {
    const el = document.getElementById("rg-body"); if (!el) return;
    el.innerHTML = `<div class="rg-top"><label>날짜 <input type="date" id="rg-d" value="${dateIso()}"></label><button class="btn w" id="rg-add">＋ 센터 추가</button><span class="sp"></span><button class="btn" id="rg-go">변환하기</button></div>
      <datalist id="rg-dl">${Object.keys(saved).map(k => `<option value="${H(k)}">`).join("")}</datalist>
      ${cards.map((c, i) => `<div class="card rg-c"><div class="rg-ch"><b>센터 ${i + 1}</b><input class="nm" list="rg-dl" placeholder="센터명 (예: 안산3)" data-c="${i}:name" value="${H(c.name)}"><input class="bx" type="number" min="1" placeholder="박스 수" data-c="${i}:total" value="${H(c.total)}"><span class="hint">${saved[S(c.name)] ? "✓ 저장된 주소가 있어요 (비워두면 자동 사용)" : ""}</span><button class="btn w x" data-rm="${i}">삭제</button></div>
        <div class="rg-g"><div><label>① 센터 연락처·주소 (텍스트 복사 붙여넣기)</label><textarea data-c="${i}:addrText" placeholder="연락처 및 주소&#10;안산3&#10;주소 …&#10;우편번호 …&#10;전화번호 …">${H(c.addrText)}</textarea></div>
        <div><label>② 쿠팡 상품목록 복사 붙여넣기 (박스별 화면 · 1박스 합포장 화면 모두 가능)</label><textarea data-c="${i}:items" placeholder="박스 1&#10;상품 1, 상품수량 120&#10;상품명, 옵션명&#10;옵션ID: …&#10;120">${H(c.items)}</textarea></div></div></div>`).join("")}
      <div id="rg-out"></div>`;
    document.getElementById("rg-d").onchange = e => { date = e.target.value.replace(/-/g, "") || date; };
    document.getElementById("rg-add").onclick = () => { sync(); cards.push({ name: "", total: "", addrText: "", items: "" }); out = null; draw(); };
    document.getElementById("rg-go").onclick = () => { sync(); convert(); };
    el.querySelectorAll("[data-rm]").forEach(b => b.onclick = () => { sync(); cards.splice(+b.dataset.rm, 1); if (!cards.length) cards.push({ name: "", total: "", addrText: "", items: "" }); out = null; draw(); });
    el.querySelectorAll('[data-c$=":name"]').forEach(inp => inp.onchange = () => { sync(); const h = inp.parentElement.querySelector(".hint"); if (h) h.textContent = saved[S(inp.value)] ? "✓ 저장된 주소가 있어요 (비워두면 자동 사용)" : ""; });
    if (out) drawOut();
  }

  function convert() {
    used.clear();
    const filled = cards.filter(c => S(c.name) || S(c.items) || S(c.addrText));
    const names = filled.map(c => S(c.name)).filter(Boolean), dupN = names.filter((n, i) => names.indexOf(n) !== i);
    out = filled.map(c => ({ c, ...build({ ...c, saved: saved[S(c.name)] }, date), ack: false }));
    out.forEach(o => { if (dupN.includes(S(o.c.name))) o.warns.unshift(`같은 센터명(${o.c.name})이 여러 번 입력됐어요. 파일명이 겹칩니다.`); });
    if (!out.length) { document.getElementById("rg-out").innerHTML = `<div class="rg-warn rg-err">입력된 센터가 없어요.</div>`; return; }
    drawOut();
    document.getElementById("rg-out").scrollIntoView({ behavior: "smooth" });
  }
  const COLS = ["발주서번호", "물류센터", "주소", "주소2(박스번호)", "연락처", "상품명", "옵션명", "수량"];
  function drawOut() {
    const box = document.getElementById("rg-out");
    box.innerHTML = `<div class="rg-top" style="margin-top:6px"><h3 style="margin:0">변환 결과 ${out.length}개 센터</h3><span class="sp"></span><button class="btn w" id="rg-re" title="발주서번호의 무작위 6자리를 새로 만듭니다">🎲 번호 다시 생성</button><button class="btn" id="rg-all">⬇ 전체 저장 (${out.length}개 파일)</button></div>` + out.map((o, i) => `<div class="card rg-c">
      <div class="rg-ch"><b>${H(o.c.name || "(센터명 없음)")}</b><span class="hint">${o.rows.length}행 · 박스 ${o.total} · ${H(o.file)}</span><button class="btn x" data-save="${i}">⬇ 이 센터만 저장</button></div>
      ${o.errs.length ? `<div class="rg-warn rg-err"><b>⛔ 오류 ${o.errs.length}건 — 고쳐야 저장할 수 있어요</b><ul>${o.errs.map(x => `<li>${H(x)}</li>`).join("")}</ul></div>` : ""}
      ${o.warns.length ? `<div class="rg-warn"><b>⚠️ 경고 ${o.warns.length}건 — 확인해 주세요</b><ul>${o.warns.map(x => `<li>${H(x)}</li>`).join("")}</ul><label class="rg-ok"><input type="checkbox" data-ack="${i}" ${o.ack ? "checked" : ""}> 경고 내용을 확인했어요</label></div>` : ""}
      <div class="wrap"><table class="rg-t"><thead><tr>${COLS.map(c => `<th>${c}</th>`).join("")}</tr></thead><tbody>${o.rows.map((r, j) => `<tr class="${r.box ? "" : "multi"}"><td><input data-r="${i}:${j}:no" value="${H(r.no)}"></td><td><input data-r="${i}:${j}:center" value="${H(r.center)}"></td><td><input data-r="${i}:${j}:addr" value="${H(r.addr)}"></td><td><input data-r="${i}:${j}:box" value="${H(r.box)}" style="width:90px"></td><td><input data-r="${i}:${j}:phone" value="${H(r.phone)}"></td><td><input data-r="${i}:${j}:name" value="${H(r.name)}"></td><td><input data-r="${i}:${j}:opt" value="${H(r.opt)}" style="width:60px"></td><td class="n"><input data-r="${i}:${j}:qty" value="${H(r.qty)}"></td></tr>`).join("")}</tbody></table></div></div>`).join("");
    box.querySelectorAll("[data-r]").forEach(inp => inp.oninput = () => { const [i, j, k] = inp.dataset.r.split(":"); out[+i].rows[+j][k] = inp.value; });
    box.querySelectorAll("[data-ack]").forEach(cb => cb.onchange = () => { out[+cb.dataset.ack].ack = cb.checked; });
    box.querySelectorAll("[data-save]").forEach(b => b.onclick = () => save([+b.dataset.save]));
    document.getElementById("rg-all").onclick = () => save(out.map((_, i) => i));
    document.getElementById("rg-re").onclick = () => { used.clear(); out.forEach(o => o.rows.forEach(r => { r.no = date + (() => { for (;;) { const a = new Uint32Array(1); crypto.getRandomValues(a); const s = pad(a[0] % 1e6, 6); if (!used.has(s)) { used.add(s); return s; } } })(); })); drawOut(); };
  }
  async function save(idx) {
    const bad = idx.filter(i => out[i].errs.length || (out[i].warns.length && !out[i].ack));
    if (bad.length) { alert(bad.map(i => `• ${out[i].c.name || "센터 " + (i + 1)}: ${out[i].errs.length ? "오류를 먼저 고쳐 주세요" : "경고 확인 체크가 필요해요"}`).join("\n")); return; }
    for (const i of idx) {
      const o = out[i], aoa = [COLS, ...o.rows.map(r => [r.no, r.center, r.addr, r.box, r.phone, r.name, r.opt, r.qty === "" ? "" : Number(r.qty)])];
      const ws = XLSX.utils.aoa_to_sheet(aoa); ws["!cols"] = [18, 10, 52, 12, 15, 52, 10, 8].map(w => ({ wch: w }));
      const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "Sheet1"); XLSX.writeFile(wb, o.file);
      const info = parseCenter(o.c.addrText);
      if (S(o.c.name) && (info.addr || o.c.addrText)) { try { await sb.from("lookup").upsert({ ns: "rg-inbound/centers", k: S(o.c.name), v: [info.addr, info.zip, info.phone] }); saved[S(o.c.name)] = [info.addr, info.zip, info.phone]; } catch (e) {} }
      await new Promise(r => setTimeout(r, 400));   // 연속 다운로드 간격
    }
  }
})();
