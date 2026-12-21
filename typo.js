// =====================================================================
// 업무 유틸리티 > 패키지 오타 검수  (#/util/typo)
//  - 정답 문구 엑셀 ↔ 실제 인쇄물(PDF·이미지·붙여넣은 글) 을 비교해 틀린 글자를 찾습니다.
//  - 파일은 이 브라우저 안에서만 처리하며 서버로 보내거나 저장하지 않습니다.
//  - 저장되는 것은 결과 요약(문제 항목 문구·메모)뿐입니다.            (테이블 typo_records, 90일 뒤 자동 정리)
// index.html 의 sched.js 아래에 <script src="typo.js"></script>
// =====================================================================
(() => {
  "use strict";
  const ROUTE = "util/typo", KEEP_DAYS = 90;
  const pad = n => String(n).padStart(2, "0");
  const H = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const say = (m, bad) => { try { toast(m, bad); setTimeout(() => toast(""), 2800); } catch (e) {} };
  const fmtDt = s => { const d = new Date(s); return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const size = n => n > 1048576 ? (n / 1048576).toFixed(1) + "MB" : Math.max(1, Math.round(n / 1024)) + "KB";
  const tick = () => new Promise(r => setTimeout(r, 0));
  const active = () => location.hash.startsWith("#/" + ROUTE);
  const root = () => document.getElementById("ty-root");
  const $ = s => root() && root().querySelector(s);

  // ---------- 상태 (파일 원본은 메모리에만 있다가 화면을 떠나면 사라집니다) ----------
  const T = { tab: "new", xl: null, xlName: "", sheet: 0, keyCol: 0, txtCol: 1, header: true, items: [], prints: [], paste: "", opt: { ws: true, ci: true, pn: false },
    res: null, F: "all", S: -1, q: "", title: "", recs: null, recOpen: null, delArm: null, busy: "", prog: 0, P: null, saved: false, myName: "" };
  const reset = () => { Object.assign(T, { xl: null, xlName: "", sheet: 0, keyCol: 0, txtCol: 1, header: true, items: [], prints: [], paste: "", res: null, F: "all", S: -1, q: "", title: "", busy: "", prog: 0, P: null, saved: false }); };

  // ---------- 스타일 ----------
  const css = document.createElement("style");
  css.textContent = `
.ty-priv{display:flex;gap:10px;align-items:flex-start;background:var(--ok2,#e9f8ee);border:1px solid #bfe8cc;border-radius:12px;padding:10px 14px;margin-bottom:14px;color:#14532d;line-height:1.6;font-size:13.5px}
.ty-tabs{display:flex;gap:4px;border-bottom:1px solid var(--line,#e5e7eb);margin:0 0 16px}.ty-tabs button{border:0;background:none;color:var(--mut,#6b7280);height:40px;padding:0 16px;font:inherit;font-weight:600;cursor:pointer;border-bottom:2px solid transparent;box-shadow:none}
.ty-tabs button.on{color:var(--pri,#4f46e5);border-color:var(--pri,#4f46e5)}.ty-tabs small{color:var(--mut,#6b7280)}
.ty-card{background:var(--card,#fff);border:1px solid var(--line,#e5e7eb);border-radius:14px;padding:16px;margin-bottom:14px}.ty-g2{display:grid;grid-template-columns:1fr 1fr;gap:14px}.ty-g2 .ty-card{margin:0}
.ty-step{display:flex;align-items:center;gap:8px;font-weight:800;margin-bottom:10px}.ty-step b{width:24px;height:24px;border-radius:50%;background:var(--pri,#4f46e5);color:#fff;display:grid;place-items:center;font-size:12px}
.ty-drop{border:2px dashed var(--line,#e5e7eb);border-radius:12px;padding:20px 12px;text-align:center;color:var(--mut,#6b7280);cursor:pointer;line-height:1.7;font-size:13.5px}.ty-drop:hover,.ty-drop.hv{border-color:var(--pri,#4f46e5);background:var(--pri2,#eef0ff);color:var(--pri,#4f46e5)}.ty-drop .big{font-size:26px}
.ty-file{display:flex;align-items:center;gap:10px;background:var(--pri2,#eef0ff);border-radius:10px;padding:9px 12px;margin-bottom:6px;font-size:13.5px}.ty-file small{color:var(--mut,#6b7280)}.ty-file .x{margin-left:auto;cursor:pointer;color:var(--mut,#6b7280);padding:0 4px}
.ty-sel{display:flex;gap:10px;flex-wrap:wrap;margin-top:10px;font-size:13px;align-items:center}.ty-sel select,.ty-card input[type=text],.ty-card textarea{font:inherit;background:var(--bg,#f5f6f8);color:var(--tx,#16181d);border:1px solid var(--line,#e5e7eb);border-radius:8px;padding:5px 8px;max-width:100%}
.ty-opts{display:flex;gap:16px;flex-wrap:wrap;margin:6px 0 4px}.ty-opts label{display:flex;gap:6px;align-items:center;cursor:pointer;font-size:13.5px}
.ty-btn{border:1px solid var(--line,#e5e7eb);background:var(--card,#fff);color:var(--tx,#16181d);border-radius:9px;padding:6px 13px;cursor:pointer;font:inherit;font-size:13.5px;font-weight:600;display:inline-flex;align-items:center;gap:5px;box-shadow:none}.ty-btn:hover{border-color:var(--pri,#4f46e5);color:var(--pri,#4f46e5)}
.ty-pri{border:0;background:var(--pri,#4f46e5);color:#fff;border-radius:10px;padding:11px 26px;font:inherit;font-weight:800;cursor:pointer;font-size:15px;box-shadow:none}.ty-pri:disabled{background:var(--line,#e5e7eb);color:var(--mut,#6b7280);cursor:not-allowed}
.ty-prog{height:8px;background:var(--line,#e5e7eb);border-radius:99px;overflow:hidden;margin-top:10px}.ty-prog i{display:block;height:100%;background:var(--pri,#4f46e5);transition:width .2s}
.ty-sum{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-bottom:14px}.ty-sc{background:var(--card,#fff);border:1px solid var(--line,#e5e7eb);border-radius:12px;padding:12px 14px}.ty-sc small{color:var(--mut,#6b7280)}.ty-sc b{display:block;font-size:24px;margin-top:2px}.ty-sc.e b{color:var(--err,#dc2626)}.ty-sc.o b{color:var(--ok,#16a34a)}.ty-sc.w b{color:#d97706}
.ty-bar{display:flex;gap:8px;align-items:center;margin-bottom:10px;flex-wrap:wrap}.ty-chip{border:1px solid var(--line,#e5e7eb);background:var(--card,#fff);border-radius:99px;padding:5px 13px;cursor:pointer;font:inherit;font-weight:600;color:var(--mut,#6b7280);box-shadow:none;font-size:13px}.ty-chip.on{background:var(--pri2,#eef0ff);border-color:var(--pri,#4f46e5);color:var(--pri,#4f46e5)}
.ty-bar input{height:34px;border:1px solid var(--line,#e5e7eb);border-radius:9px;padding:0 10px;font:inherit;width:190px;margin-left:auto;background:var(--card,#fff);color:var(--tx,#16181d)}
.ty-wrap{display:grid;grid-template-columns:minmax(0,1.5fr) minmax(0,1fr);gap:14px;align-items:start}
.ty-list{background:var(--card,#fff);border:1px solid var(--line,#e5e7eb);border-radius:14px;overflow:hidden}
.ty-row{display:grid;grid-template-columns:96px 1fr 84px;gap:10px;padding:11px 12px;border-bottom:1px solid var(--line,#e5e7eb);cursor:pointer;align-items:start}.ty-row:hover{background:var(--pri2,#eef0ff)}.ty-row.sel{background:var(--pri2,#eef0ff)}
.ty-row .k{font-weight:700;font-size:13px;word-break:break-all}.ty-row .k small{display:block;color:var(--mut,#6b7280);font-weight:400}
.ty-ln{font-size:13px;line-height:1.7;word-break:break-all}.ty-ln .lb{display:inline-block;width:46px;color:var(--mut,#6b7280);font-size:11.5px}
.ty-ln del{background:#fecaca;color:#991b1b;text-decoration:none;border-radius:3px;padding:0 1px}.ty-ln ins{background:#bbf7d0;color:#166534;text-decoration:none;border-radius:3px;padding:0 1px;font-weight:700}
.ty-tg{font-size:12px;font-weight:700;border-radius:99px;padding:3px 9px;white-space:nowrap;justify-self:end}.ty-tg.ok{background:var(--ok2,#e9f8ee);color:var(--ok,#16a34a)}.ty-tg.er{background:var(--err2,#fdecec);color:var(--err,#dc2626)}.ty-tg.mi{background:#fff4e0;color:#d97706}.ty-tg.cf{background:#e5e7eb;color:#374151}.ty-tg.fx{background:#ede9fe;color:#6d28d9}
.ty-pv{position:sticky;top:12px}.ty-pv h4{margin:0 0 8px;font-size:15px}.ty-paper{background:var(--bg,#f5f6f8);border:1px solid var(--line,#e5e7eb);border-radius:10px;padding:12px;font-size:13px;line-height:1.85;max-height:300px;overflow:auto;word-break:break-all;white-space:pre-wrap}
.ty-paper mark{background:#fde68a;border-radius:3px;outline:2px solid #f59e0b;outline-offset:1px;color:inherit}.ty-where{font-size:12px;color:var(--mut,#6b7280);margin:0 0 6px}
.ty-act{display:flex;gap:6px;margin-top:10px;flex-wrap:wrap}.ty-note{margin-top:10px;width:100%;height:56px;resize:none}
.ty-tbl{width:100%;border-collapse:collapse}.ty-tbl th{text-align:left;color:var(--mut,#6b7280);font-size:12px;padding:8px 10px;border-bottom:1px solid var(--line,#e5e7eb)}.ty-tbl td{padding:11px 10px;border-bottom:1px solid var(--line,#e5e7eb);font-size:13.5px}.ty-tbl tr.h{cursor:pointer}.ty-tbl tr.h:hover{background:var(--pri2,#eef0ff)}
.ty-tbl .dt td{background:var(--bg,#f5f6f8);font-size:13px;line-height:1.85}.ty-kb{font-size:12px;color:var(--mut,#6b7280)}.ty-hide{display:none}
@media(max-width:1000px){.ty-g2,.ty-wrap{grid-template-columns:1fr}.ty-sum{grid-template-columns:1fr 1fr}}`;
  document.head.appendChild(css);

  // ---------- 글자 비교 엔진 ----------
  const prep = (s, o) => {   // 비교용으로 다듬은 글자(t)와, 각 글자가 원문 몇 번째였는지(map)
    let t = "", map = []; s = String(s ?? "");
    for (let i = 0; i < s.length; i++) { let c = s[i]; if (o.ws && /\s/.test(c)) continue; if (o.pn && /[\p{P}\p{S}]/u.test(c)) continue; if (o.ci) c = c.toLowerCase(); t += c; map.push(i); }
    return { t, map };
  };
  const lcsLen = (a, b) => {
    let p = new Uint16Array(b.length + 1), q = new Uint16Array(b.length + 1);
    for (let i = 1; i <= a.length; i++) { for (let j = 1; j <= b.length; j++) q[j] = a[i - 1] === b[j - 1] ? p[j - 1] + 1 : (p[j] > q[j - 1] ? p[j] : q[j - 1]); [p, q] = [q, p]; q.fill(0); }
    return p[b.length];
  };
  const diffSt = (a, b) => {   // 글자별 상태: sa[i]=1 이면 정답에만 있는 글자(빠짐/바뀜), sb[j]=1 이면 인쇄물에만 있는 글자(끼어듦/바뀜)
    const n = a.length, m = b.length, sa = new Uint8Array(n), sb = new Uint8Array(m);
    if (n * m > 9e6) { sa.fill(1); sb.fill(1); return { sa, sb, big: true }; }
    const W = m + 1, L = new Uint16Array((n + 1) * W);
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i * W + j] = a[i] === b[j] ? L[(i + 1) * W + j + 1] + 1 : Math.max(L[(i + 1) * W + j], L[i * W + j + 1]);
    let i = 0, j = 0;
    while (i < n && j < m) { if (a[i] === b[j]) { i++; j++; } else if (L[(i + 1) * W + j] >= L[i * W + j + 1]) sa[i++] = 1; else sb[j++] = 1; }
    while (i < n) sa[i++] = 1; while (j < m) sb[j++] = 1;
    return { sa, sb };
  };
  const paint = (orig, map, st, tag) => {   // 원문 글자 모양을 살리면서 다른 글자만 표시
    const mark = new Map(); map.forEach((oi, k) => { if (st[k]) mark.set(oi, 1); });
    let out = "", open = false;
    for (let i = 0; i < orig.length; i++) { const on = mark.has(i); if (on && !open) { out += `<${tag}>`; open = true; } if (!on && open && !/\s/.test(orig[i])) { out += `</${tag}>`; open = false; } out += H(orig[i]); }
    if (open) out += `</${tag}>`; return out;
  };
  const cmpPair = (a, b, o) => {   // 정답 문구 a 와 인쇄물 문구 b 를 직접 비교
    a = String(a).normalize("NFKC"); b = String(b).normalize("NFKC");
    const A = prep(a, o), B = prep(b, o);
    if (A.t === B.t) return { st: "ok", ha: H(a), hb: H(b) };
    const d = diffSt(A.t, B.t);
    return { st: "er", ha: paint(a, A.map, d.sa, "del"), hb: paint(b, B.map, d.sb, "ins") };
  };
  const buildIndex = P => {   // 인쇄물 전체 글자의 3글자 조각 위치표 (비슷한 부분을 빨리 찾기 위함)
    const g = new Map(); for (let i = 0; i + 3 <= P.t.length; i++) { const k = P.t.substr(i, 3); const l = g.get(k); if (l) { if (l.length < 60) l.push(i); } else g.set(k, [i]); } return g;
  };
  const locate = (a, o, P, G) => {   // 정답 문구 a 가 인쇄물 어디에 있는지 찾고 비교
    a = String(a).normalize("NFKC"); const A = prep(a, o); if (!A.t.length) return null;
    const ex = P.t.indexOf(A.t);
    if (ex >= 0) return { st: "ok", ha: H(a), hb: H(a), s: ex, e: ex + A.t.length };
    if (A.t.length < 3) return { st: "mi", ha: H(a), hb: "", s: -1, e: -1 };
    const votes = new Map(); for (let i = 0; i + 3 <= A.t.length; i++) { const l = G.get(A.t.substr(i, 3)); if (l) for (const p of l) { const off = p - i; votes.set(off, (votes.get(off) || 0) + 1); } }
    const cand = [...votes.entries()].sort((x, y) => y[1] - x[1]).slice(0, 4).map(x => x[0]);
    let best = null;
    for (const off of cand) {
      const s = Math.max(0, off - 4), e = Math.min(P.t.length, off + A.t.length + 4); if (e - s < 2) continue;
      const w = P.t.slice(s, e), l = lcsLen(A.t, w), score = l / Math.max(A.t.length, w.length);
      if (!best || score > best.score) best = { s, e, w, l, score };
    }
    if (!best || best.l / A.t.length < 0.5) return { st: "mi", ha: H(a), hb: "", s: -1, e: -1 };
    const d = diffSt(A.t, best.w); let f = d.sb.findIndex(x => !x), l = d.sb.length - 1; while (l >= 0 && d.sb[l]) l--;
    if (f < 0) return { st: "mi", ha: H(a), hb: "", s: -1, e: -1 };
    let ta = 0, la = 0; for (let i = d.sa.length - 1; i >= 0 && d.sa[i]; i--) ta++; for (let i = 0; i < d.sa.length && d.sa[i]; i++) la++;   // 끝·앞에서 바뀐 글자 수만큼은 인쇄물 쪽도 포함
    l = Math.min(d.sb.length - 1, l + ta); f = Math.max(0, f - la);
    const s = best.s + f, e = best.s + l + 1;   // 인쇄물에서 실제로 겹치는 구간만
    const sb = d.sb.slice(f, l + 1), ow = P.src.slice(P.map[s], P.map[e - 1] + 1), mp = P.map.slice(s, e).map(x => x - P.map[s]);
    return { st: "er", ha: paint(a, A.map, d.sa, "del"), hb: paint(ow, mp, sb, "ins"), raw: ow, s, e };
  };

  // ---------- 파일 읽기 (엑셀 · PDF · 이미지) ----------
  const libs = {};
  const loadJs = url => libs[url] || (libs[url] = new Promise((ok, no) => { const s = document.createElement("script"); s.src = url; s.onload = ok; s.onerror = () => { delete libs[url]; no(new Error("라이브러리를 불러오지 못했습니다 (인터넷 연결 확인)")); }; document.head.appendChild(s); }));
  const PDFJS = "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/", TESS = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js";
  const getOcr = async (setMsg) => {
    if (T._ocr) return T._ocr; await loadJs(TESS);
    T._ocr = await Tesseract.createWorker("kor+eng", 1, { logger: m => { if (m.status === "recognizing text" && setMsg) setMsg(Math.round(m.progress * 100)); } }); return T._ocr;
  };
  const ocr = async (img, setMsg) => { const w = await getOcr(setMsg); const r = await w.recognize(img); return (r.data.text || "").trim(); };
  const readPrint = async (p, say2) => {   // 반환: [{label,text}]
    const f = p.file, name = f.name, ext = (name.split(".").pop() || "").toLowerCase();
    if (/^image\//.test(f.type) || /^(jpg|jpeg|png|bmp|webp|tif|tiff)$/.test(ext)) { say2(`${name} 글자 인식 중...`); const url = URL.createObjectURL(f); try { return [{ label: name, text: await ocr(url, n => say2(`${name} 글자 인식 중... ${n}%`)) }]; } finally { URL.revokeObjectURL(url); } }
    if (ext === "pdf") {
      await loadJs(PDFJS + "pdf.min.js"); pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS + "pdf.worker.min.js";
      const doc = await pdfjsLib.getDocument({ data: new Uint8Array(await f.arrayBuffer()) }).promise, out = [];
      for (let i = 1; i <= doc.numPages; i++) {
        say2(`${name} ${i}/${doc.numPages}쪽 읽는 중...`); const pg = await doc.getPage(i), tc = await pg.getTextContent(); let txt = "", lastY = null;
        for (const it of tc.items) { const y = it.transform[5]; if (lastY !== null && Math.abs(y - lastY) > 2) txt += "\n"; else if (txt && !/\s$/.test(txt)) txt += " "; txt += it.str; lastY = y; }
        if (txt.replace(/\s/g, "").length < 15) {   // 글자가 없는 그림 PDF → 화면처럼 그려서 글자 인식
          const vp = pg.getViewport({ scale: 2.5 }), cv = document.createElement("canvas"); cv.width = vp.width; cv.height = vp.height;
          await pg.render({ canvasContext: cv.getContext("2d"), viewport: vp }).promise; say2(`${name} ${i}/${doc.numPages}쪽 글자 인식 중...`); txt = await ocr(cv, n => say2(`${name} ${i}/${doc.numPages}쪽 글자 인식 중... ${n}%`)); cv.width = cv.height = 0;
        }
        out.push({ label: doc.numPages > 1 ? `${name} ${i}쪽` : name, text: txt });
      }
      return out;
    }
    return [{ label: name, text: await f.text() }];
  };
  const readExcel = async f => {
    T.xl = XLSX.read(await f.arrayBuffer(), { type: "array" }); T.xlName = f.name; T.sheet = 0; T.title = T.title || f.name.replace(/\.[^.]+$/, "").replace(/[_\s]*(문구|정답)$/, ""); pickSheet();
  };
  const sheetRows = () => { const n = T.xl.SheetNames[T.sheet]; return XLSX.utils.sheet_to_json(T.xl.Sheets[n], { header: 1, defval: "", raw: false }).map(r => r.map(c => String(c ?? "").trim())).filter(r => r.some(c => c)); };
  const pickSheet = () => {
    const r = sheetRows(), w = Math.max(0, ...r.map(x => x.length)); T.header = r.length > 1 && r[0].filter(c => c).length >= 1 && r[0].every(c => isNaN(Number(c)));
    T.keyCol = w > 1 ? 0 : -1; T.txtCol = w > 1 ? 1 : 0; mkItems();
  };
  const mkItems = () => { const r = sheetRows().slice(T.header ? 1 : 0); T.items = r.map((x, i) => ({ id: i, k: T.keyCol >= 0 ? (x[T.keyCol] || "") : "", a: x[T.txtCol] || "" })).filter(x => x.a); };

  // ---------- 검수 실행 ----------
  const run = async () => {
    if (T.busy || !T.items.length) return;
    const total = T.prints.length + (T.paste.trim() ? 1 : 0) || 1; let done = 0, msg = "";
    const setBusy = (m, p) => { T.busy = m; T.prog = p; const e = $("#ty-st"); if (e) e.innerHTML = `${H(m)}<div class="ty-prog"><i style="width:${Math.round(p)}%"></i></div>`; };
    try {
      setBusy("준비 중...", 2); const segs = [];
      for (const p of T.prints) {
        if (!p.parts) p.parts = await readPrint(p, m => setBusy(m, (done / total) * 70 + 5));
        p.parts.forEach(x => segs.push(x)); done++; setBusy(`${p.file.name} 완료`, (done / total) * 70 + 5); await tick();
      }
      if (T.paste.trim()) segs.push({ label: "붙여넣은 글", text: T.paste });
      let src = "", marks = []; for (const s of segs) { marks.push({ at: src.length, label: s.label }); src += s.text + "\n"; }
      src = src.normalize("NFKC"); T.src = src; T.marks = marks;
      if (src.replace(/\s/g, "").length < 5) throw new Error("인쇄물에서 읽은 글자가 거의 없습니다. 사진이 흐리거나 글자가 없는 파일일 수 있어요.");
      const P = prep(src, T.opt); P.src = src; T.P = P; const G = buildIndex(P), out = [];
      for (let i = 0; i < T.items.length; i++) {
        const it = T.items[i], r = locate(it.a, T.opt, P, G) || { st: "mi", ha: H(it.a), hb: "", s: -1, e: -1 };
        out.push({ ...it, ...r, raw: r.raw ?? (r.st === "ok" ? it.a : ""), orig: r.st, memo: "", mark: "" }); if (i % 5 === 0) { setBusy(`비교 중... ${i + 1}/${T.items.length}`, 75 + (i / T.items.length) * 25); await tick(); }
      }
      T.res = out; T.F = "bad"; T.S = Math.max(0, out.findIndex(x => x.st !== "ok")); T.saved = false;
      if (!out.some(x => x.st !== "ok")) T.F = "all";
    } catch (e) { say("검수 실패: " + (e.message || e), true); } finally { T.busy = ""; draw(); const r = $("#ty-res"); if (r && T.res) r.scrollIntoView({ behavior: "smooth", block: "start" }); }
  };

  // ---------- 화면 ----------
  const cnt = () => { const R = T.res || []; return { n: R.length, ok: R.filter(x => x.st === "ok" || x.mark === "cf").length, er: R.filter(x => x.st === "er" && x.mark !== "cf").length, mi: R.filter(x => x.st === "mi" && x.mark !== "cf").length }; };
  const stOf = x => x.mark === "cf" ? "cf" : x.mark === "fx" ? "fx" : x.st;
  const TG = { ok: "일치", er: "글자 다름", mi: "못 찾음", cf: "확인 완료", fx: "수정 필요" };
  const drawXl = () => {
    const c = $("#ty-c1"); if (!c) return;
    if (!T.xl) { c.innerHTML = `<div class="ty-drop" data-d="xl"><div class="big">📊</div>엑셀 파일을 끌어다 놓거나 <u>선택</u><br><span class="ty-kb">.xlsx · .xls · .csv / 항목명과 문구가 들어있는 표</span></div><input type="file" id="ty-fx" accept=".xlsx,.xls,.csv" hidden>`; return; }
    const r = sheetRows(), w = Math.max(1, ...r.map(x => x.length)), col = i => `${String.fromCharCode(65 + i)}열${T.header && r[0][i] ? " · " + H(r[0][i].slice(0, 12)) : ""}`;
    c.innerHTML = `<div class="ty-file"><span style="font-size:22px">📊</span><div><b>${H(T.xlName)}</b><br><small>${T.items.length}개 문구 읽음 · 브라우저에서만 처리</small></div><span class="x" data-a="xl-x" title="빼기">✕</span></div>
      <div class="ty-sel">${T.xl.SheetNames.length > 1 ? `시트 <select data-a="sheet">${T.xl.SheetNames.map((n, i) => `<option value="${i}" ${i === T.sheet ? "selected" : ""}>${H(n)}</option>`).join("")}</select>` : ""}
      항목명 <select data-a="kc"><option value="-1" ${T.keyCol < 0 ? "selected" : ""}>(없음)</option>${[...Array(w)].map((_, i) => `<option value="${i}" ${i === T.keyCol ? "selected" : ""}>${col(i)}</option>`).join("")}</select>
      정답 문구 <select data-a="tc">${[...Array(w)].map((_, i) => `<option value="${i}" ${i === T.txtCol ? "selected" : ""}>${col(i)}</option>`).join("")}</select>
      <label style="display:flex;gap:5px;align-items:center"><input type="checkbox" data-a="hd" ${T.header ? "checked" : ""}>첫 줄은 제목</label></div>
      <div class="ty-kb" style="margin-top:8px">미리보기: ${T.items.slice(0, 2).map(x => `<b>${H(x.k || "·")}</b> ${H(x.a.slice(0, 24))}${x.a.length > 24 ? "…" : ""}`).join(" / ") || "읽힌 문구가 없어요. 열을 바꿔보세요."}</div>`;
  };
  const drawPr = () => {
    const c = $("#ty-c2"); if (!c) return;
    c.innerHTML = `${T.prints.map((p, i) => `<div class="ty-file"><span style="font-size:20px">${/pdf/i.test(p.file.name) ? "📄" : "🖼️"}</span><div><b>${H(p.file.name)}</b><br><small>${size(p.file.size)} · ${p.parts ? "읽기 완료" : "대기"}</small></div><span class="x" data-a="pr-x" data-i="${i}">✕</span></div>`).join("")}
      <div class="ty-drop" data-d="pr" style="${T.prints.length ? "padding:12px" : ""}"><div class="big">${T.prints.length ? "" : "🖨️"}</div>인쇄 PDF 또는 사진·스캔 이미지를 끌어다 놓거나 <u>선택</u> (여러 장 가능)<br><span class="ty-kb">.pdf · .jpg · .png / 이미지는 글자를 자동으로 인식해요</span></div><input type="file" id="ty-fp" accept=".pdf,image/*,.txt" multiple hidden>
      <details style="margin-top:10px" ${T.paste ? "open" : ""}><summary class="ty-kb" style="cursor:pointer">또는 인쇄 문구를 직접 붙여넣기</summary><textarea id="ty-paste" style="width:100%;height:80px;margin-top:6px" placeholder="PDF에서 복사한 글을 여기에 붙여넣어도 됩니다">${H(T.paste)}</textarea></details>`;
  };
  const drawOpt = () => {
    const c = $("#ty-opt"); if (!c) return; const ok = T.items.length && (T.prints.length || T.paste.trim());
    c.innerHTML = `<div class="ty-step"><b>3</b>비교 방법</div><div class="ty-opts"><label><input type="checkbox" data-o="ws" ${T.opt.ws ? "checked" : ""}>띄어쓰기·줄바꿈 무시</label><label><input type="checkbox" data-o="ci" ${T.opt.ci ? "checked" : ""}>대소문자 무시</label><label><input type="checkbox" data-o="pn" ${T.opt.pn ? "checked" : ""}>특수문자(·,-,/) 무시</label></div>
      <div style="display:flex;gap:10px;align-items:center;margin-top:12px;flex-wrap:wrap"><button class="ty-pri" data-a="run" ${ok && !T.busy ? "" : "disabled"}>🔎 검수 시작</button><span class="ty-kb" id="ty-st">${T.busy ? H(T.busy) : ok ? "준비 완료!" : "엑셀과 인쇄물을 모두 올리면 시작할 수 있어요"}</span></div>`;
  };
  const drawRes = () => {
    const c = $("#ty-res"); if (!c) return; if (!T.res) { c.innerHTML = ""; return; }
    const n = cnt(), q = T.q.trim().toLowerCase();
    const L = T.res.filter(x => { const s = stOf(x); return (T.F === "all" || (T.F === "bad" ? (s === "er" || s === "mi" || s === "fx") : s === T.F)) && (!q || (x.k + x.a + (x.raw || "")).toLowerCase().includes(q)); });
    const cur = T.res[T.S];
    c.innerHTML = `<div class="ty-sum"><div class="ty-sc"><small>검수 항목</small><b>${n.n}</b></div><div class="ty-sc o"><small>일치·확인</small><b>${n.ok}</b></div><div class="ty-sc e"><small>글자가 다름</small><b>${n.er}</b></div><div class="ty-sc w"><small>인쇄물에서 못 찾음</small><b>${n.mi}</b></div></div>
      <div class="ty-bar">${[["all", "전체"], ["bad", "문제 있는 것만"], ["er", "글자 다름"], ["mi", "못 찾음"], ["fx", "수정 필요"], ["cf", "확인 완료"]].map(([k, l]) => `<button class="ty-chip ${T.F === k ? "on" : ""}" data-a="f" data-f="${k}">${l}</button>`).join("")}<input id="ty-q" placeholder="🔍 항목·문구 검색" value="${H(T.q)}"></div>
      <div class="ty-wrap"><div class="ty-list">${L.map(x => { const s = stOf(x); return `<div class="ty-row ${x.id === T.S ? "sel" : ""}" data-a="sel" data-id="${x.id}"><div class="k">${H(x.k || "문구")}<small>#${x.id + 1}</small></div><div class="ty-ln"><div><span class="lb">엑셀</span>${x.ha}</div><div><span class="lb">인쇄물</span>${x.st === "mi" ? '<span style="color:#d97706">— 인쇄물에서 이 문구를 찾지 못했어요 —</span>' : x.hb}</div></div><span class="ty-tg ${s}">${TG[s]}</span></div>`; }).join("") || '<div style="padding:20px;color:var(--mut,#6b7280)">조건에 맞는 항목이 없어요 👍</div>'}</div>
      <div class="ty-card ty-pv">${cur ? pvHtml(cur) : "항목을 선택하세요"}</div></div>
      <div class="ty-card" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:14px"><label style="font-size:13px">제품명 <input type="text" id="ty-title" value="${H(T.title)}" placeholder="예: 수분크림 단상자" style="width:200px"></label><button class="ty-pri" data-a="save" ${T.saved ? "disabled" : ""}>${T.saved ? "✓ 저장됨" : "💾 결과 기록 저장"}</button><button class="ty-btn" data-a="dl">⬇ 불일치 목록 엑셀</button><span class="ty-kb">원본 파일은 저장되지 않아요 · 문제 항목 문구와 메모만 기록돼요</span></div>`;
    const qi = $("#ty-q"); if (qi) qi.oninput = () => { T.q = qi.value; const p = qi.selectionStart; drawRes(); const n2 = $("#ty-q"); n2.focus(); n2.setSelectionRange(p, p); };
  };
  const pvHtml = x => {
    let ctx = "", where = "";
    if (x.s >= 0 && T.P) {
      const o1 = T.P.map[x.s], o2 = T.P.map[x.e - 1] + 1, a = Math.max(0, o1 - 70), b = Math.min(T.src.length, o2 + 70), seg = [...T.marks].reverse().find(m => m.at <= o1);
      ctx = `${H(T.src.slice(a, o1))}<mark>${H(T.src.slice(o1, o2))}</mark>${H(T.src.slice(o2, b))}`; where = seg ? `📍 ${H(seg.label)}` : "";
    } else ctx = '<span class="ty-kb">인쇄물에서 비슷한 글을 찾지 못했어요. 아래에 인쇄물 글자를 직접 적어 다시 비교할 수 있어요.</span>';
    return `<h4>인쇄물에서 읽은 글 ${x.k ? `· ${H(x.k)}` : ""}</h4>${where ? `<div class="ty-where">${where}</div>` : ""}<div class="ty-paper">${ctx}</div>
      <div class="ty-kb" style="margin:10px 0 4px">인식이 틀렸다면 인쇄물 문구를 고치고 다시 비교하세요</div><textarea id="ty-fix" style="width:100%;height:54px">${H(x.raw ?? "")}</textarea><div class="ty-act"><button class="ty-btn" data-a="redo">↻ 다시 비교</button></div>
      <div class="ty-act"><button class="ty-btn" data-a="mark" data-m="cf">✓ 문제 없음(확인)</button><button class="ty-btn" data-a="mark" data-m="fx">✏️ 수정 필요</button>${x.mark ? `<button class="ty-btn" data-a="mark" data-m="">↺ 표시 해제</button>` : ""}</div>
      <textarea id="ty-memo" class="ty-note" style="width:100%" placeholder="메모 (예: 디자이너에게 전달)">${H(x.memo)}</textarea><div class="ty-kb" style="margin-top:6px">확인·수정 표시와 메모는 기록에 함께 저장돼요</div>`;
  };
  const drawNew = () => { drawXl(); drawPr(); drawOpt(); drawRes(); };
  const drawHist = async () => {
    const c = $("#ty-hist"); if (!c) return;
    if (!T.recs) { c.innerHTML = `<div class="ty-kb" style="padding:14px">불러오는 중...</div>`; await loadRecs(); if (!$("#ty-hist")) return; }
    const me = T._uid;
    c.innerHTML = `<div class="ty-card" style="padding:6px 10px"><div class="ty-kb" style="padding:8px">기록은 요약만 저장돼요 · ${KEEP_DAYS}일이 지난 내 기록은 자동으로 정리됩니다</div>
      <table class="ty-tbl"><tr><th>검수일시</th><th>검수자</th><th>제품 / 파일</th><th>항목</th><th>다름</th><th>못 찾음</th><th>결과</th></tr>
      ${T.recs.map(r => `<tr class="h" data-a="ro" data-id="${r.id}"><td>${fmtDt(r.created_at)}</td><td>${H(r.by_name)}</td><td><b>${H(r.title || "(제목 없음)")}</b><br><span class="ty-kb">${H(r.excel_name)}${r.print_names ? " · " + H(r.print_names) : ""}</span></td><td>${r.total}</td><td>${r.n_diff}</td><td>${r.n_miss}</td><td><span class="ty-tg ${r.status}">${r.status === "ok" ? "이상 없음" : r.status === "fx" ? "수정 필요" : r.status === "cf" ? "확인 완료" : "확인 필요"}</span></td></tr>
      ${T.recOpen === r.id ? `<tr class="dt"><td colspan="7">${(r.items || []).map(i => `• <b>${H(i.k || "문구")}</b>: 엑셀「${H(i.a)}」 → ${i.st === "mi" ? "인쇄물에서 찾지 못함" : `인쇄물「${H(i.b)}」`}${i.m === "cf" ? " · <b>확인(문제 없음)</b>" : i.m === "fx" ? " · <b>수정 필요</b>" : ""}${i.n ? ` · 메모: ${H(i.n)}` : ""}`).join("<br>") || "문제 항목이 없어 상세 기록이 없습니다."}${r.user_id === me ? `<div style="margin-top:8px"><button class="ty-btn" data-a="rdel" data-id="${r.id}">${T.delArm === r.id ? "정말 삭제?" : "🗑 기록 삭제"}</button></div>` : ""}</td></tr>` : ""}`).join("") || `<tr><td colspan="7" style="padding:20px;color:var(--mut,#6b7280)">아직 저장된 검수 기록이 없어요</td></tr>`}</table></div>`;
    const t = $("#ty-tabh"); if (t) t.innerHTML = `검수 기록 <small>(${T.recs.length})</small>`;
  };
  const loadRecs = async () => {
    try { const { data: s } = await sb.auth.getSession(); T._uid = s && s.session ? s.session.user.id : null;
      await sb.from("typo_records").delete().lt("created_at", new Date(Date.now() - KEEP_DAYS * 864e5).toISOString());
      const { data, error } = await sb.from("typo_records").select("*").order("created_at", { ascending: false }).limit(100); if (error) throw error; T.recs = data || [];
    } catch (e) { T.recs = []; say("기록을 불러오지 못했습니다: " + (e.message || e), true); }
  };
  const draw = () => {
    const r = root(); if (!r) return;
    r.innerHTML = `<div class="ty-tabs"><button class="${T.tab === "new" ? "on" : ""}" data-a="tab" data-t="new">새 검수</button><button id="ty-tabh" class="${T.tab === "hist" ? "on" : ""}" data-a="tab" data-t="hist">검수 기록 ${T.recs ? `<small>(${T.recs.length})</small>` : ""}</button></div>
      <div id="ty-new" class="${T.tab === "new" ? "" : "ty-hide"}"><div class="ty-priv">🔒<div><b>파일은 서버에 올라가지 않아요.</b> 올린 엑셀·PDF·이미지는 <b>이 브라우저 안에서만</b> 읽고 비교하며, 이 화면을 떠나면 사라집니다.<br>저장되는 것은 검수 결과 요약(날짜·검수자·파일명·문제 항목 문구·메모) 뿐이고, 한 건당 약 1KB입니다.</div></div>
      <div class="ty-g2"><div class="ty-card"><div class="ty-step"><b>1</b>정답 문구 엑셀</div><div id="ty-c1"></div></div><div class="ty-card"><div class="ty-step"><b>2</b>실제 인쇄물</div><div id="ty-c2"></div></div></div>
      <div class="ty-card" style="margin-top:14px" id="ty-opt"></div><div id="ty-res"></div></div><div id="ty-hist" class="${T.tab === "hist" ? "" : "ty-hide"}"></div>`;
    drawNew(); if (T.tab === "hist") drawHist();
  };

  // ---------- 동작 ----------
  const addPrints = fs => { [...fs].forEach(f => T.prints.push({ file: f })); drawPr(); drawOpt(); };
  const onClick = async e => {
    const d = e.target.closest("[data-d]"); if (d) { const i = $(d.dataset.d === "xl" ? "#ty-fx" : "#ty-fp"); if (i) i.click(); return; }
    const t = e.target.closest("[data-a]"); if (!t) return; const a = t.dataset.a, R = T.res;
    if (a === "tab") { T.tab = t.dataset.t; if (T.tab === "hist") T.recs = null; draw(); }
    else if (a === "xl-x") { T.xl = null; T.items = []; T.xlName = ""; T.res = null; drawXl(); drawOpt(); drawRes(); }
    else if (a === "pr-x") { T.prints.splice(+t.dataset.i, 1); drawPr(); drawOpt(); }
    else if (a === "run") run();
    else if (a === "f") { T.F = t.dataset.f; drawRes(); }
    else if (a === "sel") { T.S = +t.dataset.id; drawRes(); }
    else if (a === "mark") { const x = R[T.S]; x.memo = ($("#ty-memo") || {}).value ?? x.memo; x.mark = t.dataset.m; T.saved = false; drawRes(); }
    else if (a === "redo") { const x = R[T.S], v = $("#ty-fix").value; x.memo = ($("#ty-memo") || {}).value ?? x.memo; if (!v.trim()) return say("인쇄물 문구를 입력하세요.", true); const r = cmpPair(x.a, v, T.opt); Object.assign(x, { st: r.st, ha: r.ha, hb: r.hb, raw: v }); T.saved = false; drawRes(); say(r.st === "ok" ? "이제 일치합니다 ✓" : "아직 다른 글자가 있어요"); }
    else if (a === "save") save();
    else if (a === "dl") download();
    else if (a === "ro") { T.recOpen = T.recOpen === t.dataset.id ? null : t.dataset.id; T.delArm = null; drawHist(); }
    else if (a === "rdel") { const id = t.dataset.id; if (T.delArm !== id) { T.delArm = id; drawHist(); return; } const { error } = await sb.from("typo_records").delete().eq("id", id); if (error) return say(error.message, true); T.recs = T.recs.filter(r => r.id !== id); T.delArm = null; T.recOpen = null; say("기록을 삭제했습니다."); drawHist(); }
  };
  const onChange = async e => {
    const t = e.target, a = t.dataset.a;
    try {
      if (t.id === "ty-fx") { if (t.files[0]) { await readExcel(t.files[0]); drawXl(); drawOpt(); } }
      else if (t.id === "ty-fp") { addPrints(t.files); t.value = ""; }
      else if (a === "sheet") { T.sheet = +t.value; pickSheet(); drawXl(); drawOpt(); }
      else if (a === "kc") { T.keyCol = +t.value; mkItems(); drawXl(); drawOpt(); }
      else if (a === "tc") { T.txtCol = +t.value; mkItems(); drawXl(); drawOpt(); }
      else if (a === "hd") { T.header = t.checked; mkItems(); drawXl(); drawOpt(); }
      else if (t.dataset.o) { T.opt[t.dataset.o] = t.checked; }
    } catch (err) { say("파일을 읽지 못했습니다: " + (err.message || err), true); }
  };
  const onInput = e => { if (e.target.id === "ty-paste") { T.paste = e.target.value; drawOpt(); } else if (e.target.id === "ty-title") T.title = e.target.value; else if (e.target.id === "ty-memo" && T.res && T.res[T.S]) { T.res[T.S].memo = e.target.value; T.saved = false; } };
  const myName = () => { const b = document.querySelector("aside .me b"); return b ? b.textContent : ""; };
  const save = async () => {
    if (!T.res) return; const R = T.res, n = cnt(), bad = R.filter(x => x.orig !== "ok" || x.mark || x.memo);
    const status = n.er + n.mi === 0 ? (R.some(x => x.mark === "cf") ? "cf" : "ok") : R.some(x => x.mark === "fx") ? "fx" : "er";
    const { error } = await sb.from("typo_records").insert({ by_name: myName(), title: T.title.trim(), excel_name: T.xlName, print_names: T.prints.map(p => p.file.name).join(", ").slice(0, 300), total: n.n, n_ok: n.ok, n_diff: R.filter(x => x.st === "er").length, n_miss: R.filter(x => x.st === "mi").length, status,
      items: bad.map(x => ({ k: x.k, a: x.a.slice(0, 400), b: (x.raw || "").slice(0, 400), st: x.st, m: x.mark, n: x.memo.slice(0, 200) })) });
    if (error) return say("저장 실패: " + error.message, true); T.saved = true; T.recs = null; say("검수 기록을 저장했습니다."); drawRes();
  };
  const download = () => {
    const R = (T.res || []).filter(x => x.st !== "ok" || x.mark), rows = [["항목", "엑셀(정답) 문구", "인쇄물 문구", "상태", "메모"], ...R.map(x => [x.k, x.a, x.raw || "", TG[stOf(x)], x.memo])];
    if (rows.length < 2) return say("내려받을 불일치 항목이 없어요.");
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), "불일치"); XLSX.writeFile(wb, `${T.title || "패키지검수"}_불일치.xlsx`);
  };

  // ---------- 왼쪽 메뉴 + 라우팅 ----------
  const link = a => `<a class="rw ${a === ROUTE ? "on" : ""}" href="#/${ROUTE}" title="패키지 오타 검수"><span class="ic">🔎</span><span class="lb">패키지 오타 검수</span></a>`;
  const baseTop = window.UtilTop; window.UtilTop = a => (baseTop ? baseTop(a) : "") + link(a);
  const base = window.QuoteView;
  window.QuoteView = shell => {
    if (!location.hash.startsWith("#/" + ROUTE)) return base(shell);
    shell(ROUTE, `<div class="ph"><div><h1>패키지 오타 검수</h1><div class="sub"><span>엑셀에 적어둔 정답 문구와 실제 인쇄물을 비교해서, 틀린 글자를 찾아드려요.</span></div></div></div><div id="ty-root"></div>`);
    const r = root(); r.addEventListener("click", onClick); r.addEventListener("change", onChange); r.addEventListener("input", onInput);
    ["dragover", "dragleave", "drop"].forEach(ev => r.addEventListener(ev, e => {
      const d = e.target.closest("[data-d]"); if (!d) return; e.preventDefault();
      if (ev === "dragover") d.classList.add("hv"); else d.classList.remove("hv");
      if (ev === "drop") { const fs = e.dataTransfer.files; if (d.dataset.d === "xl") { if (fs[0]) readExcel(fs[0]).then(() => { drawXl(); drawOpt(); }).catch(err => say("파일을 읽지 못했습니다: " + err.message, true)); } else addPrints(fs); }
    }));
    T.tab = "new"; draw();
  };
  window.TypoCheck = { T, cmpPair, locate, prep, buildIndex, run, draw, addPrints, readExcel };   // 점검용
})();
