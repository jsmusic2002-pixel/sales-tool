// =====================================================================
// 정아람 > 플레이오토 판독기
//  - 플레이오토 수집 파일(오전·오후 등)과 DADA-ERP 출고등록 파일을 맞춰 보고,
//    출고 누락 · 수량/품목/색상 불일치 · 주소 불일치 · ERP에만 있는 건 · 세트(1+1·선택세트·묶음) 수량을 검증합니다.
//  - 품목 해석은 사이트 DB([DB]품목매칭 emp-ecount/products · [DB]특별매칭 emp-ecount/sets)를 그대로 사용합니다.
//  - 파일은 이 브라우저 안에서만 처리하고, 판독 기록(일시·건수·파일명)만 lookup 'pa-reader/runs' 에 저장합니다.
// 화면 주소: #/util/pa   (index.html 에서 order-check.js 다음에 <script src="pa-reader.js"></script>)
// 코어 함수 PaReader.compare 는 화면과 무관한 순수 함수라 node 에서도 테스트할 수 있습니다.
// =====================================================================
(() => {
  // ---------- 문자열 유틸 ----------
  const S = v => (v == null ? "" : String(v)).trim();
  const digits = v => String(v ?? "").replace(/\D/g, "");
  const H = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const num = n => Number(n || 0).toLocaleString("ko-KR");

  // Ratcliff/Obershelp 유사도 (파이썬 difflib.SequenceMatcher.ratio 와 같은 방식)
  const lcs = (a, al, ah, b, bl, bh) => {
    let best = 0, bi = al, bj = bl, prev = new Array(bh - bl + 1).fill(0);
    for (let i = al; i < ah; i++) {
      const cur = new Array(bh - bl + 1).fill(0);
      for (let j = bl; j < bh; j++) if (a[i] === b[j]) {
        const k = (prev[j - bl] || 0) + 1; cur[j - bl + 1] = k;
        if (k > best) { best = k; bi = i - k + 1; bj = j - k + 1; }
      }
      prev = cur;
    }
    return [bi, bj, best];
  };
  const matched = (a, al, ah, b, bl, bh) => {
    const [i, j, k] = lcs(a, al, ah, b, bl, bh); if (!k) return 0;
    return k + (i > al && j > bl ? matched(a, al, i, b, bl, j) : 0) + (i + k < ah && j + k < bh ? matched(a, i + k, ah, b, j + k, bh) : 0);
  };
  const ratio = (a, b) => { a = [...String(a)]; b = [...String(b)]; return a.length + b.length ? 2 * matched(a, 0, a.length, b, 0, b.length) / (a.length + b.length) : 1; };

  // ---------- 규칙 ----------
  const EXTRA = /전단지|사은품|택배비|QR/;   // 출고등록에 같이 올라가는 부속 품목 (대조 제외)
  const CMAP = [["CtoC케이블", "60W USB C to C 타입 PD 초고속 충전 케이블"], ["Cto8케이블", "USB C to 라이트닝 8핀 PD 고속 충전 케이블"], ["USB C타입 케이블", "USB C타입 고속 충전 케이블"], ["USB 8핀 케이블", "USB 라이트닝 8핀 고속 충전 케이블"]];
  const parseEr = s => [...String(s ?? "").matchAll(/(.+?)\s*-\s*(\d+)\s*(?:개)?(?:\/|$)/g)].map(m => [m[1].trim(), +m[2]]);
  const canon = n => {
    n = String(n).replace(/　/g, " ").replace(/\(NEW\)|\[모락\]|메탈|미니|\s/g, "");
    const m = [...n.matchAll(/\(([^()]*)\)/g)].map(x => x[1]);
    const col = m.length ? m[m.length - 1].split("/").pop().trim() : "";
    const base = n.replace(/\([^()]*\)/g, "").replace(/\(.*$/, "").toLowerCase();
    return base + "\u0001" + col;
  };
  const cbase = k => k.split("\u0001")[0], ccol = k => k.split("\u0001")[1];
  const addTo = (m, k, q) => m.set(k, (m.get(k) || 0) + q);
  const getN = (m, k) => m.get(k) || 0;

  // ---------- 코어: 플레이오토 행 × ERP 행 대조 ----------
  // pa: [{수령자명, 수령자전화번호, 수령자휴대폰번호, 배송지주소, 주문수량, 전체옵션(옵션+추가구매), 판매사이트 주문번호, _src}]
  // er: [{수령자, 연락처1, 연락처2, 주소1, 주소2(상세주소), 주문번호, 상품, 전산등록일}]
  // db: { products: {옵션: [품목코드, 품목명]}, sets: {옵션: [분리수, "옵션\n옵션"]} }
  function compare(pa, er, db) {
    const prod = db.products || {}, sets = db.sets || {};
    const optOf = r => S(r["전체옵션(옵션+추가구매)"]);
    const qtyOf = r => parseInt(S(r["주문수량"]), 10) || 0;
    pa = pa.map(r => ({
      r, opt: optOf(r), q: qtyOf(r), nm: S(r["수령자명"]),
      phones: new Set([digits(r["수령자전화번호"]), digits(r["수령자휴대폰번호"])].filter(Boolean)),
      addr: S(r["배송지주소"]).replace(/[\s,()]/g, ""),
      keys: S(r["판매사이트 주문번호"]).split(/\s+/).filter(Boolean),
    }));
    er = er.map(r => ({
      r, nm: S(r["수령자"]).replace(/\(.*\)/, "").trim(),
      phones: new Set([digits(r["연락처1"]), digits(r["연락처2"])].filter(Boolean)),
      addr: (S(r["주소1"]) + S(r["주소2(상세주소)"])).replace(/[\s,()]/g, ""),
      key: S(r["주문번호"]).replace(/\s+/g, ""), items: parseEr(r["상품"]),
    }));

    // 1) 플레이오토 옵션 → 기대 품목 목록
    const expected = (opt, q) => {
      if (sets[opt]) {
        const out = [];
        for (const n of S(sets[opt][1]).split("\n").map(S).filter(Boolean)) { const pr = prod[n]; if (!pr) return [null, "특별매칭→품목매칭 없음"]; out.push([pr[1], q]); }
        return out.length ? [out, "ok"] : [null, "미해석"];
      }
      if (prod[opt]) return [[[prod[opt][1], q]], "ok"];
      return [null, "미해석"];
    };
    const parseSel = opt => {
      const out = [];
      for (const m of opt.matchAll(/선택\d+:\s*\d+\.\s*모락 츄잉\s*(.+?)\s*\((.+?)\)\/(\d+)개/g)) {
        const c = CMAP.find(x => x[0] === m[1].trim()); if (!c) return null;
        out.push([`모락 츄잉 ${c[1]}(${m[2]})`, +m[3]]);
      }
      return out.length ? out : null;
    };
    const fuzzyKey = opt => {
      const norm = s => s.replace(/★/g, "").replace(/ /g, "").replace(/\//g, "");
      const base = norm(opt.replace(/★1\+1★/g, ""));
      const all = [...Object.keys(sets), ...Object.keys(prod)];
      const hit = Object.keys(prod).find(k => norm(k) === base);
      if (hit) return hit;
      let best = null, bs = 0.85;
      for (const k of all) { const s = ratio(opt, k); if (s >= bs) { bs = s; best = k; } }
      return best;
    };
    for (const p of pa) {
      [p.exp, p.st] = expected(p.opt, p.q); p.tags = [];
      if (p.st !== "ok") {
        const sel = parseSel(p.opt);
        if (sel) { p.exp = sel.map(([n, q]) => [n, q * p.q]); p.st = "선택옵션"; p.tags.push("선택 세트"); }
        else {
          const k = fuzzyKey(p.opt);
          if (k) {
            let [e2] = expected(k, p.q);
            if (e2) { if (p.opt.includes("1+1") && !sets[k] && e2.length === 1) e2 = [[e2[0][0], e2[0][1] * 2]]; p.exp = e2; p.st = "추정"; p.guess = k; p.tags.push("옵션 추정"); }
          }
        }
      }
    }

    // 2) 주문 ↔ ERP 연결 (주문번호 → 이름+전화 → 이름+주소 → 전화+주소) 후 묶음(component) 만들기
    const par = new Map();
    const find = x => { if (!par.has(x)) par.set(x, x); while (par.get(x) !== x) { par.set(x, par.get(par.get(x))); x = par.get(x); } return x; };
    const union = (a, b) => par.set(find(a), find(b));
    const keyHit = (pk, ek) => !!ek && (pk.some(k => k && ek.includes(k)) || pk.join("").includes(ek));
    pa.forEach((p, i) => {
      let hits = er.map((e, j) => [e, j]).filter(([e]) => keyHit(p.keys, e.key)), mode = "주문번호";
      const inter = (a, b) => [...a].some(x => b.has(x));
      if (!hits.length) { hits = er.map((e, j) => [e, j]).filter(([e]) => e.nm === p.nm && inter(e.phones, p.phones)); mode = "이름+전화"; }
      if (!hits.length) { hits = er.map((e, j) => [e, j]).filter(([e]) => e.nm === p.nm && ratio(e.addr, p.addr) > 0.6); mode = "이름+주소"; }
      if (!hits.length) { hits = er.map((e, j) => [e, j]).filter(([e]) => inter(e.phones, p.phones) && ratio(e.addr, p.addr) > 0.7); mode = "전화+주소"; }
      p.mode = hits.length ? mode : "없음"; p.hits = hits.map(h => h[1]);
      find("P" + i); hits.forEach(([, j]) => union("P" + i, "E" + j));
    });
    er.forEach((_, j) => find("E" + j));
    const comps = new Map();
    const comp = id => { const c = find(id); if (!comps.has(c)) comps.set(c, { P: [], E: [] }); return comps.get(c); };
    pa.forEach((_, i) => comp("P" + i).P.push(i)); er.forEach((_, j) => comp("E" + j).E.push(j));

    // 3) 묶음별 품목·수량 비교
    const disp = new Map();
    for (const p of pa) for (const [n] of p.exp || []) disp.set(canon(n), n);
    for (const e of er) for (const [n] of e.items) if (!disp.has(canon(n))) disp.set(canon(n), n);
    const issues = [], compOf = new Map();
    let cid = 0;
    for (const c of comps.values()) {
      c.id = cid++; c.diffs = []; c.unres = []; c.exCnt = new Map(); c.acCnt = new Map(); c.erpExtra = [];
      for (const i of c.P) { if (pa[i].exp) pa[i].exp.forEach(([n, q]) => addTo(c.exCnt, canon(n), q)); else c.unres.push(i); compOf.set("P" + i, c); }
      for (const j of c.E) { for (const [n, q] of er[j].items) { if (EXTRA.test(n)) c.erpExtra.push(n); else addTo(c.acCnt, canon(n), q); } compOf.set("E" + j, c); }
      const ex = c.exCnt, ac = new Map(c.acCnt), ks = new Set([...ex.keys(), ...ac.keys()]);
      const short = [...ks].filter(k => getN(ex, k) !== getN(ac, k)), used = new Set();
      for (const a of short) {      // 같은 옵션이 이름만 조금 다르게 등록된 경우는 짝지어 상쇄
        if (used.has(a) || getN(ex, a) <= getN(ac, a)) continue;
        for (const b of short) {
          if (used.has(b) || b === a || getN(ac, b) <= getN(ex, b)) continue;
          if (ccol(a) === ccol(b) && ratio(cbase(a), cbase(b)) >= 0.88) {
            const t = Math.min(getN(ex, a) - getN(ac, a), getN(ac, b) - getN(ex, b));
            addTo(ac, a, t); addTo(ac, b, -t); c.paired = true;
            if (getN(ex, a) === getN(ac, a)) used.add(a); if (getN(ex, b) === getN(ac, b)) used.add(b);
            break;
          }
        }
      }
      for (const k of ks) if (getN(ex, k) !== getN(ac, k)) c.diffs.push({ name: disp.get(k) || k, exp: getN(ex, k), act: getN(ac, k) });
      c.ac = ac;
    }

    // 4) 문제 목록
    const who = i => ({ name: pa[i].nm, phone: S(pa[i].r["수령자휴대폰번호"]) || S(pa[i].r["수령자전화번호"]), src: pa[i].r._src || "" });
    const lineOf = d => `${d.name} × ${d.exp || d.act}`;
    const push = o => issues.push({ sev: "bad", ...o });
    for (const c of comps.values()) {
      if (!c.P.length) {          // ERP에만 있음
        const names = c.E.flatMap(j => er[j].items.filter(([n]) => !EXTRA.test(n)));
        if (!names.length) continue;
        for (const j of c.E) { const its = er[j].items.filter(([n]) => !EXTRA.test(n)); if (!its.length) continue;
          push({ type: "ERP에만 있음", cid: c.id, name: er[j].nm, phone: S(er[j].r["연락처1"]), src: S(er[j].r["전산등록일"]) + " 등록", item: its.map(([n, q]) => `${n} × ${q}`).join(", "), cmp: "주문 파일에 없음", detail: "수동 등록이거나 파일 수집 이후 들어온 주문일 수 있어요." }); }
        continue;
      }
      const w = who(c.P[0]), itemTxt = pa[c.P[0]].exp ? pa[c.P[0]].exp.map(([n, q]) => `${n} × ${q}`).join(", ") : pa[c.P[0]].opt;
      if (!c.E.length) {          // 출고 누락
        for (const i of c.P) push({ type: "출고 누락", cid: c.id, ...who(i), item: (pa[i].exp || []).map(([n, q]) => `${n} × ${q}`).join(", ") || pa[i].opt, cmp: "ERP에 없음", detail: "주문번호·이름·전화·주소 어느 것으로도 찾을 수 없어요. 출고 등록이 빠졌을 수 있어요." });
        continue;
      }
      for (const i of c.unres) push({ type: "옵션 해석 불가", cid: c.id, ...who(i), item: pa[i].opt, cmp: "DB에 없음", detail: "[DB]품목매칭/특별매칭에 없는 옵션이라 수량을 검증하지 못했어요. 먼저 DB에 등록하세요." });
      const lack = c.diffs.filter(d => d.exp > d.act), over = c.diffs.filter(d => d.act > d.exp && d.exp > 0), add = c.diffs.filter(d => d.act > d.exp && d.exp === 0);
      if (lack.length) push({ type: "수량·품목 부족", cid: c.id, ...w, item: lack.map(d => `${d.name} (기대 ${d.exp} / 출고 ${d.act})`).join(", "), cmp: "ERP가 적음", detail: "주문한 것보다 적게(또는 다른 품목으로) 출고 등록됐어요." });
      if (over.length) push({ type: "수량 초과", cid: c.id, ...w, item: over.map(d => `${d.name} (기대 ${d.exp} / 출고 ${d.act})`).join(", "), cmp: "ERP가 많음", detail: "주문한 것보다 많이 출고 등록됐어요." });
      if (add.length) push({ type: "ERP 추가 품목", sev: "info", cid: c.id, ...w, item: add.map(lineOf).join(", "), cmp: "주문에 없는 품목", detail: "옵션명에 구성품이 적혀 있다면(예: +필터 1세트) 정상일 수 있어요. 아니라면 잘못 추가된 건지 확인하세요." });
      if (c.P.some(i => pa[i].mode !== "이름+주소")) {       // 주소 비교
        for (const i of c.P) { if (pa[i].mode === "이름+주소" || !pa[i].hits.length) continue;
          const best = Math.max(...pa[i].hits.map(j => ratio(er[j].addr, pa[i].addr)));
          if (best < 0.6) push({ type: "주소 다름", cid: c.id, ...who(i), item: itemTxt, cmp: `수량 ${pa[i].q} = ${pa[i].q}`, detail: `<b>주문</b> ${H(S(pa[i].r["배송지주소"]))}<br><b>ERP</b> ${H(S(er[pa[i].hits[0]].r["주소1"]))} ${H(S(er[pa[i].hits[0]].r["주소2(상세주소)"]))}`, html: true, sim: best }); }
      }
    }
    const rank = { "출고 누락": 0, "수량·품목 부족": 1, "수량 초과": 2, "옵션 해석 불가": 3, "주소 다름": 4, "ERP에만 있음": 5, "ERP 추가 품목": 6 };
    issues.sort((a, b) => (rank[a.type] ?? 9) - (rank[b.type] ?? 9));

    // 5) 세트 수량 검증 (옵션명 기준 기대 수량 = ERP 출고 수량)
    const setKind = p => p.tags.includes("선택 세트") ? "선택 세트" : (/1\+1/.test(p.opt) ? "★1+1★" : (sets[p.opt] || (p.guess && sets[p.guess]) ? "묶음 상품" : ""));
    const setStat = { "★1+1★": { rows: 0, exp: 0, act: 0, bad: 0 }, "선택 세트": { rows: 0, exp: 0, act: 0, bad: 0 }, "묶음 상품": { rows: 0, exp: 0, act: 0, bad: 0 } };
    const left = new Map(); for (const c of comps.values()) left.set(c, new Map(c.ac));
    for (const p of pa) {
      const kind = setKind(p); p.kind = kind; if (!kind || !p.exp) continue;
      const c = compOf.get("P" + pa.indexOf(p)), lf = left.get(c); let e = 0, a = 0;
      for (const [n, q] of p.exp) { const k = canon(n), t = Math.min(q, getN(lf, k)); addTo(lf, k, -t); e += q; a += t; }
      const s = setStat[kind]; s.rows++; s.exp += e; s.act += a; if (e !== a) s.bad++;
    }

    // 6) 전체 대조 행 + 요약
    const bad = new Set(issues.filter(x => x.sev === "bad").map(x => x.cid)), info = new Set(issues.filter(x => x.sev === "info").map(x => x.cid));
    const flagOf = new Map(); issues.forEach(x => { const l = flagOf.get(x.cid) || []; l.push(x.type); flagOf.set(x.cid, l); });
    const rows = pa.map((p, i) => {
      const c = compOf.get("P" + i);
      return { name: p.nm, phone: S(p.r["수령자휴대폰번호"]) || S(p.r["수령자전화번호"]), src: p.r._src || "", opt: p.opt, q: p.q, expQty: (p.exp || []).reduce((s, x) => s + x[1], 0),
        erp: c.E.flatMap(j => er[j].items.filter(([n]) => !EXTRA.test(n))).map(([n, q]) => `${n} × ${q}`).join(", ") || "—",
        flags: flagOf.get(c.id) || [], state: bad.has(c.id) ? "bad" : info.has(c.id) ? "info" : "ok", tags: [...p.tags, ...(c.paired ? ["품목명 표기 다름"] : []), ...(p.kind === "★1+1★" ? ["1+1"] : [])], guess: p.guess || "" };
    });
    for (const c of comps.values()) if (!c.P.length) for (const j of c.E) { const its = er[j].items.filter(([n]) => !EXTRA.test(n)); if (its.length) rows.push({ name: er[j].nm, phone: S(er[j].r["연락처1"]), src: "ERP", opt: "—", q: 0, expQty: 0, erp: its.map(([n, q]) => `${n} × ${q}`).join(", "), flags: ["ERP에만 있음"], state: "bad", tags: [] }); }
    const erQty = er.reduce((s, e) => s + e.items.filter(([n]) => !EXTRA.test(n)).reduce((a, [, q]) => a + q, 0), 0);
    const setRows = Object.values(setStat).reduce((s, x) => s + x.rows, 0), setBad = Object.values(setStat).reduce((s, x) => s + x.bad, 0);
    const summary = { paRows: pa.length, paQty: pa.reduce((s, p) => s + p.q, 0), expQty: pa.reduce((s, p) => s + (p.exp || []).reduce((a, x) => a + x[1], 0), 0), erRows: er.length, erQty,
      okRows: rows.filter(r => r.state === "ok" && r.q).length, bad: issues.filter(x => x.sev === "bad").length, info: issues.filter(x => x.sev === "info").length, setRows, setBad, setStat,
      guessed: pa.filter(p => p.guess).length };
    return { issues, rows, summary };
  }

  // ---------- 코어 2: 상품별 출고 수량 비교 (플레이오토 주문 ↔ ERP 통합내역보기) ----------
  // er: [{구분, 상품코드, 상품명, 바코드, 수량}]   db: compare 와 같음
  // 주문별 매칭 없이 "상품별 합계"만 비교하고, 차이가 나는 상품에 의심되는 이유를 붙여 줍니다.
  const EXTRA_Q = /전단지|사은품|택배비|QR|쇼핑백/;
  const bcOf = v => S(v).replace(/\.0+$/, "");
  function compareQty(pa, er, db) {
    const prod = db.products || {}, sets = db.sets || {};
    const byName = {}; for (const v of Object.values(prod)) byName[S(v[1])] = v;
    const items1 = (o, q) => {
      if (sets[o]) { const out = []; for (const n of S(sets[o][1]).split("\n").map(S).filter(Boolean)) { const pr = prod[n]; if (!pr) return null; out.push([pr, q]); } return out.length ? out : null; }
      return prod[o] ? [[prod[o], q]] : null;
    };
    const parseSel = (opt, q) => {
      const out = [];
      for (const m of opt.matchAll(/선택\d+:\s*\d+\.\s*모락 츄잉\s*(.+?)\s*\((.+?)\)\/(\d+)개/g)) {
        const c = CMAP.find(x => x[0] === m[1].trim()); if (!c) return null;
        const nm = `모락 츄잉 ${c[1]}(${m[2]})`; out.push([byName[nm] || ["", nm], +m[3] * q]);
      }
      return out.length ? out : null;
    };
    const fuzzy = opt => {
      const norm = s => s.replace(/★/g, "").replace(/ /g, "").replace(/\//g, "");
      const base = norm(opt.replace(/★1\+1★/g, ""));
      const hit = Object.keys(prod).find(k => norm(k) === base); if (hit) return hit;
      let best = null, bs = 0.85;
      for (const k of [...Object.keys(sets), ...Object.keys(prod)]) { const sc = ratio(opt, k); if (sc >= bs) { bs = sc; best = k; } }
      return best;
    };
    const resolve = (opt, q) => {
      let e = items1(opt, q); if (e) return e;
      e = parseSel(opt, q); if (e) return e;
      const k = fuzzy(opt); if (!k) return null;
      e = items1(k, q); if (!e) return null;
      if (opt.includes("1+1") && !sets[k] && e.length === 1) e = [[e[0][0], e[0][1] * 2]];
      return e;
    };
    const exp = new Map(), got = new Map(), unresolved = [], skipped = new Map();
    let paRows = 0, paQty = 0, expQty = 0, gotQty = 0;
    for (const r of pa) {
      const opt = S(r["전체옵션(옵션+추가구매)"]), q = parseInt(S(r["주문수량"]), 10) || 0; if (!opt && !q) continue;
      paRows++; paQty += q;
      const e = resolve(opt, q);
      if (!e) { unresolved.push({ opt, q, src: r._src || "" }); continue; }
      for (const [pr, qq] of e) {
        const name = S(pr[1]);
        if (EXTRA_Q.test(name)) { addTo(skipped, name, qq); continue; }
        const key = bcOf(pr[0]) || "n:" + canon(name);
        const x = exp.get(key) || { key, name, bar: bcOf(pr[0]), q: 0, from: [] }; x.q += qq; expQty += qq;
        x.from.push({ opt, q: qq, orders: q, src: r._src || "", plus: opt.includes("1+1") }); exp.set(key, x);
      }
    }
    for (const r of er) {
      const name = S(r["상품명"]), q = Number(r["수량"]) || 0; if (!name && !S(r["바코드"])) continue;
      if (EXTRA_Q.test(name)) { addTo(skipped, name, q); continue; }
      const bar = bcOf(r["바코드"]), key = bar || "n:" + canon(name);
      const x = got.get(key) || { key, name, bar, code: S(r["상품코드"]), q: 0 }; x.q += q; gotQty += q; got.set(key, x);
    }
    // 바코드가 달라도 이름이 같은 상품은 한 줄로 합침
    const gByCanon = new Map([...got.values()].map(g => [canon(g.name), g]));
    for (const x of exp.values()) if (!got.has(x.key)) { const g = gByCanon.get(canon(x.name)); if (g && !exp.has(g.key)) { got.delete(g.key); g.key = x.key; got.set(x.key, g); } }
    const lines = [];
    for (const key of new Set([...exp.keys(), ...got.keys()])) {
      const e = exp.get(key), g = got.get(key), ex = e ? e.q : 0, gq = g ? g.q : 0, diff = gq - ex;
      lines.push({ key, name: (g && g.name) || e.name, code: (g && g.code) || "", bar: (e && e.bar) || (g && g.bar) || "", exp: ex, got: gq, diff, from: e ? e.from : [], hints: [], status: diff === 0 ? "ok" : !e ? "erp" : !g ? "miss" : diff < 0 ? "less" : "more" });
    }
    // 의심 사유
    const grp = new Map(); for (const l of lines) if (l.diff) { const b = cbase(canon(l.name)); (grp.get(b) || grp.set(b, []).get(b)).push(l); }
    for (const l of lines) {
      if (!l.diff) continue;
      const n = Math.abs(l.diff), plus = l.from.filter(f => f.plus).reduce((a, f) => a + f.orders, 0);
      if (l.status === "erp") l.hints.push("플레이오토 주문에는 없는 상품이에요 (수동 등록이거나 다른 옵션으로 나갔을 수 있어요)");
      else if (l.status === "miss") l.hints.push("ERP 출고에 없어요 — 출고 누락이 의심돼요");
      if (l.diff < 0 && plus && n === plus) l.hints.push(`★1+1★ ${plus}건이 1개씩만 등록된 것 같아요`);
      const one = l.from.find(f => f.q === n && l.status !== "miss"); if (one) l.hints.push(`'${one.opt}' 주문 ${one.orders}건분(${n}개)이 ${l.diff < 0 ? "빠졌을" : "더 들어갔을"} 수 있어요`);
      const g = grp.get(cbase(canon(l.name))); if (g && g.length > 1 && g.reduce((a, x) => a + x.diff, 0) === 0) l.hints.push("같은 상품의 다른 색상·옵션과 수량이 서로 반대로 어긋나요 — 색상이 바뀌어 나갔는지 확인하세요");
    }
    lines.sort((a, b) => (a.diff ? 0 : 1) - (b.diff ? 0 : 1) || Math.abs(b.diff) - Math.abs(a.diff) || a.name.localeCompare(b.name, "ko"));
    const bad = lines.filter(l => l.diff).length;
    return { mode: "qty", lines, unresolved, skipped: [...skipped].map(([name, q]) => ({ name, q })), summary: { paRows, paQty, expQty, gotQty, items: lines.length, ok: lines.length - bad, bad, unresolvedQty: unresolved.reduce((a, x) => a + x.q, 0) } };
  }

  window.PaReader = { compare, compareQty, ratio };
  if (typeof document === "undefined") return;   // node 테스트용 — 아래는 브라우저 화면

  // =====================================================================
  // 화면
  // =====================================================================
  const NS = "pa-reader/runs";
  const css = document.createElement("style");
  css.textContent = `
.pa-up{display:grid;grid-template-columns:minmax(0,1fr) 400px;gap:18px;align-items:start}@media(max-width:1200px){.pa-up{grid-template-columns:1fr}}
.pa-step{display:flex;gap:14px;padding:18px 22px;border-bottom:1px solid var(--line2)}.pa-step:last-child{border:0}
.pa-no{width:26px;height:26px;border-radius:50%;background:var(--pri-soft,#eef0ff);color:var(--pri);font-weight:800;font-size:13px;display:grid;place-items:center;flex:none;margin-top:1px}
.pa-step h4{margin:0 0 8px;font-size:14px;font-weight:700}.pa-step h4 small{color:var(--mut);font-weight:500}
.pa-drop{display:block;border:1.5px dashed #c3c9e0;border-radius:12px;background:#fafbff;padding:24px 20px;text-align:center;color:var(--mut);cursor:pointer}.pa-drop:hover,.pa-drop.hv{border-color:var(--pri);background:#f3f4ff}
.pa-drop b{display:block;color:var(--tx);font-size:14px;margin-bottom:3px}.pa-drop input{display:none}
.pa-files{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}.pa-f{display:inline-flex;align-items:center;gap:8px;height:34px;padding:0 6px 0 12px;border-radius:10px;background:var(--card);border:1px solid var(--line);font-size:13px;font-weight:600}
.pa-f i{font-style:normal;color:#16a34a}.pa-f small{color:var(--mut2);font-weight:500}.pa-f button{all:unset;cursor:pointer;color:var(--mut2);padding:2px 6px;border-radius:6px}.pa-f button:hover{background:#eef0f6}
.pa-chk{display:grid;gap:10px}.pa-chk div{display:flex;gap:10px;font-size:13px;color:var(--tx2,#475467);line-height:1.45}.pa-chk b{color:var(--tx)}.pa-chk i{font-style:normal;width:22px;height:22px;border-radius:7px;background:var(--pri-soft,#eef0ff);display:grid;place-items:center;font-size:12px;flex:none}
.pa-verdict{display:flex;align-items:center;gap:14px;padding:16px 20px;border-radius:14px;margin-bottom:16px;background:linear-gradient(90deg,#fff5e0,#fff);border:1px solid #fde8b8}.pa-verdict.good{background:linear-gradient(90deg,#e8f7ee,#fff);border-color:#c9ecd6}
.pa-verdict .big{font-size:26px}.pa-verdict b{font-size:15.5px;font-weight:750}.pa-verdict small{display:block;color:var(--mut);font-size:12.5px;margin-top:1px}
.pa-kpis{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:14px;margin-bottom:16px}@media(max-width:1300px){.pa-kpis{grid-template-columns:repeat(3,minmax(0,1fr))}}
.pa-kpi{padding:16px 18px;margin:0}.pa-kpi .l{font-size:12.5px;color:var(--mut);font-weight:550}.pa-kpi .v{font-size:28px;font-weight:750;letter-spacing:-.03em;line-height:1.15;margin-top:2px}.pa-kpi .v small{font-size:14px;font-weight:600;color:var(--mut)}.pa-kpi .s{font-size:12px;color:var(--mut2);margin-top:2px}
.pa-kpi.bad .v{color:#dc2626}.pa-kpi.ok .v{color:#16a34a}
.pa-g{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,1fr);gap:16px;align-items:start}@media(max-width:1300px){.pa-g{grid-template-columns:1fr}}
.pa-t{width:100%;border-collapse:collapse}.pa-t th{text-align:left;font-size:12px;color:var(--mut);font-weight:600;padding:0 14px;height:38px;background:#fafbfe;border-top:1px solid var(--line);border-bottom:1px solid var(--line);white-space:nowrap}
.pa-t td{padding:9px 14px;border-bottom:1px solid var(--line2);vertical-align:middle;font-size:13.5px}.pa-t td.n,.pa-t th.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.pa-t td.c1{max-width:360px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}body.wrapall .pa-t td.c1{white-space:normal}
.pa-t small{display:block;color:var(--mut2);font-size:11.5px;font-family:ui-monospace,Consolas,monospace;margin-top:1px}.pa-t td .dt{color:var(--mut);font-size:12.5px;line-height:1.45;white-space:normal}
.pa-t tr.done td{opacity:.42}.pa-t tr.hold td{background:#fffbe6}
.pa-tag{display:inline-flex;align-items:center;height:22px;padding:0 9px;border-radius:99px;font-size:12px;font-weight:650;white-space:nowrap;background:#eef2f7;color:#475467;margin-right:4px}
.pa-tag.nf{background:#fee2e2;color:#b91c1c}.pa-tag.adr{background:#fff0e6;color:#c2410c}.pa-tag.eo{background:#e0f2fe;color:#0369a1}.pa-tag.ok{background:#e8f7ee;color:#0f7a3d}.pa-tag.q{background:#fef3c7;color:#854d0e}
.pa-btns{display:flex;gap:6px;justify-content:flex-end;white-space:nowrap}.pa-btns button{height:28px;padding:0 10px;font-size:12.5px;border-radius:8px;background:var(--card);color:var(--tx);border:1px solid var(--line)}.pa-btns button.on{background:#fef08a;border-color:#fde047}
.pa-set{display:grid;grid-template-columns:minmax(0,1fr) 54px 60px 60px;gap:8px;align-items:center;padding:11px 0;border-bottom:1px solid var(--line2);font-size:13px}.pa-set:last-child{border:0}.pa-set.h{font-size:11.5px;color:var(--mut2);font-weight:600;padding:2px 0 8px}
.pa-set .n{text-align:right;font-variant-numeric:tabular-nums}.pa-set .g{color:#16a34a;font-weight:700}.pa-set .r{color:#dc2626;font-weight:700}
.pa-bar{height:6px;border-radius:99px;background:#fee2e2;margin-top:6px;overflow:hidden}.pa-bar i{display:block;height:100%;background:#22c55e}
.pa-last{display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px;padding:2px 0 12px}.pa-last small{display:block;font-size:11.5px;color:var(--mut)}.pa-last b{font-size:15px}
.pa-runs{width:100%;border-collapse:collapse}.pa-runs td,.pa-runs th{text-align:left;padding:6px 4px;font-size:12.5px;border-bottom:1px solid var(--line2)}.pa-runs th{color:var(--mut);font-weight:600}
.pa-busy{display:flex;gap:10px;align-items:center;padding:30px;justify-content:center;color:var(--mut)}`;
  document.head.append(css);

  // ---------- 왼쪽 메뉴: 정아람 묶음 (app.js shell 이 호출) ----------
  window.PaNav = active => {
    const extra = window.PaNavLinks || [], mine = ["util/pa"].concat(extra.map(x => x.id));
    const shut = new Set(JSON.parse(localStorage.getItem("sbShut") || "[]")).has("정아람") && !mine.includes(active);
    const link = (id, label) => `<a class="prog ${active === id ? "on" : ""}" href="#/${id}" title="${label}"><span class="d"></span><span class="lb">${label}</span></a>`;
    return `<div class="sec c2 ${shut ? "shut" : ""}" data-sec="정아람"><div class="sh" title="정아람"><div class="av">아</div><span class="nm">정아람</span><span class="cnt">${1 + extra.length}</span><span class="car">▾</span></div><div class="pg">${link("util/pa", "플레이오토 판독기")}${extra.map(x => link(x.id, x.label)).join("")}</div></div>`;
  };

  const base = window.QuoteView;
  window.QuoteView = shell => location.hash.startsWith("#/util/pa") ? view(shell) : base(shell);

  // ---------- 파일 읽기 ----------
  const readSheet = async (file, raw) => {   // raw: 바코드 같은 긴 숫자가 1.2E+12 로 바뀌지 않게 원본 값 그대로
    const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
    return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: "", raw: !!raw });
  };
  const need = (rows, cols, label) => {
    const have = new Set(Object.keys(rows[0] || {})), miss = cols.filter(c => !have.has(c));
    if (!rows.length) throw new Error(`${label}: 데이터가 없습니다.`);
    if (miss.length) throw new Error(`${label}: 필요한 열이 없습니다 → ${miss.join(", ")}`);
  };
  const srcOf = name => /오전/.test(name) ? "오전" : /오후/.test(name) ? "오후" : name.replace(/\.[^.]+$/, "");

  // ---------- 상태 ----------
  let paFiles = [], erFile = null, res = null, tab = "need", q = "", seg = "all", mark = {}, ran = null;

  async function view(shell) {
    shell("util/pa", `<div class="ph"><div><h1>플레이오토 판독기</h1><div class="sub" id="pa-sub"></div></div><div class="act" id="pa-act"></div></div><div id="pa-body"></div>`);
    paint();
  }
  const root = () => document.getElementById("pa-body");

  function paint() {
    if (!root()) return;
    res ? (res.mode === "qty" ? paintQty() : paintResult()) : paintUpload();
  }

  // ---------- ① 업로드 ----------
  async function paintUpload(busy) {
    document.getElementById("pa-sub").innerHTML = `<span>${erFile && erFile.kind === "order" ? "플레이오토 주문과 DADA-ERP 출고등록을 맞춰 보고, 어긋난 출고 수량·품목·주소를 찾아줍니다" : "플레이오토 주문과 DADA-ERP 통합내역보기를 상품별로 비교해, 출고 수량이 의심스러운 상품을 찾아줍니다"}</span><span>🔒 파일은 이 브라우저에서만 처리돼요</span>`;
    document.getElementById("pa-act").innerHTML = "";
    const f = (list, rm) => list.map((x, i) => `<span class="pa-f"><i>✓</i>${H(x.name)} <small>${num(x.n)}행</small><button data-rm="${rm}:${i}" title="빼기">✕</button></span>`).join("");
    root().innerHTML = `<div class="pa-up"><div>
      <div class="card" style="padding:0">
        <div class="pa-step"><div class="pa-no">1</div><div style="flex:1"><h4>플레이오토 수집 파일 <small>· 오전, 오후 등 여러 개를 한꺼번에</small></h4>
          <label class="pa-drop" data-drop="pa"><input type="file" id="pa-in-pa" accept=".xls,.xlsx" multiple><b>파일을 여기에 끌어놓거나 클릭해서 선택</b><span>.xls / .xlsx · 주문 목록 (수령자명·주문수량·전체옵션)</span></label>
          <div class="pa-files">${f(paFiles, "pa")}</div></div></div>
        <div class="pa-step"><div class="pa-no">2</div><div style="flex:1"><h4>DADA-ERP 파일 <small>· 통합내역보기(상품별 수량) 또는 출고등록(주문별)</small></h4>
          <label class="pa-drop" data-drop="er"><input type="file" id="pa-in-er" accept=".xls,.xlsx"><b>파일을 여기에 끌어놓거나 클릭해서 선택</b><span>.xlsx · 통합내역보기_날짜시간.xlsx / 출고등록_날짜시간.xlsx (자동으로 구분해요)</span></label>
          <div class="pa-files">${erFile ? f([erFile], "er") : ""}</div></div></div>
        <div class="pa-step" style="align-items:center"><div class="pa-no">3</div><div style="flex:1"><h4 style="margin:0">판독하기</h4><div class="hint" style="margin-top:2px">${!erFile || erFile.kind === "qty" ? "상품별 출고 수량을 비교해요 (옵션 해석은 사이트에 저장된 품목 DB를 써요)" : "품목코드·특별매칭 DB는 사이트에 저장된 [DB]품목매칭 · [DB]특별매칭을 그대로 사용해요"}</div></div>
          <button class="btn" id="pa-go" style="height:40px;padding:0 22px" ${paFiles.length && erFile && !busy ? "" : "disabled"}>${busy ? "판독 중…" : "판독하기"}</button></div>
      </div><div id="pa-err"></div></div>
      <div style="display:grid;gap:16px">
        <div class="card" style="margin:0"><h3 style="margin:0 0 12px;font-size:15px">🔎 이런 것들을 확인해요</h3><div class="pa-chk">${!erFile || erFile.kind === "qty" ? `
          <div><i>1</i><span><b>상품별 출고 수량</b> 플레이오토 주문(세트·1+1을 풀어서)과 ERP 출고 수량이 같은지</span></div>
          <div><i>2</i><span><b>수량 부족·초과</b> ERP가 모자라거나 넘치는 상품과 차이 수량</span></div>
          <div><i>3</i><span><b>의심되는 이유</b> 1+1 한 개만 등록, 주문 1건분 누락, 색상 뒤바뀜, 출고 누락</span></div>
          <div><i>4</i><span><b>ERP에만 있는 상품</b> 플레이오토 주문에 없는데 출고된 상품</span></div>
          <div><i>5</i><span><b>자동 제외</b> 전단지·쇼핑백·사은품은 비교에서 빼요</span></div>` : `
          <div><i>1</i><span><b>출고 누락</b> 플레이오토에는 있는데 ERP에 등록 안 된 주문</span></div>
          <div><i>2</i><span><b>수량·세트 오류</b> 1+1, 세트, 묶음의 출고 수량이 맞는지</span></div>
          <div><i>3</i><span><b>품목·색상 오류</b> 주문한 옵션과 다른 상품이 나가는지</span></div>
          <div><i>4</i><span><b>주소·수령자 불일치</b> 오배송 위험</span></div>
          <div><i>5</i><span><b>ERP에만 있는 건</b> 파일에 없는 수동 등록 확인</span></div>`}</div></div>
        <div class="card" style="margin:0"><h3 style="margin:0 0 12px;font-size:15px">🕘 최근 판독</h3><div id="pa-runs" class="hint">불러오는 중…</div></div></div></div>`;
    bindUpload(); loadRuns();
  }
  function bindUpload() {
    const err = m => { document.getElementById("pa-err").innerHTML = m ? `<div class="toast bad" style="position:static;margin-top:12px">${H(m)}</div>` : ""; };
    const add = async (kind, files) => {
      try {
        err("");
        for (const file of files) {
          const rows = await readSheet(file);
          if (kind === "pa") { need(rows, ["수령자명", "주문수량", "전체옵션(옵션+추가구매)", "판매사이트 주문번호"], file.name); paFiles = paFiles.filter(x => x.name !== file.name); paFiles.push({ name: file.name, rows, n: rows.length }); }
          else if (rows[0] && "상품명" in rows[0] && "수량" in rows[0] && !("수령자" in rows[0])) {   // 통합내역보기 (상품별 수량)
            const raw = await readSheet(file, true); need(raw, ["상품명", "바코드", "수량"], file.name);
            const data = raw.filter(r => S(r["상품명"]) || S(r["바코드"])); erFile = { name: file.name, kind: "qty", rows: data, n: data.length };
          } else { need(rows, ["수령자", "주문번호", "상품"], file.name); erFile = { name: file.name, kind: "order", rows, n: rows.length }; }
        }
        paintUpload();
      } catch (e) { err(e.message || String(e)); }
    };
    for (const k of ["pa", "er"]) {
      const lab = root().querySelector(`[data-drop="${k}"]`), inp = lab.querySelector("input");
      inp.onchange = () => add(k, [...inp.files]);
      lab.ondragover = e => { e.preventDefault(); lab.classList.add("hv"); }; lab.ondragleave = () => lab.classList.remove("hv");
      lab.ondrop = e => { e.preventDefault(); lab.classList.remove("hv"); add(k, [...e.dataTransfer.files].slice(0, k === "er" ? 1 : 20)); };
    }
    root().querySelectorAll("[data-rm]").forEach(b => b.onclick = () => { const [k, i] = b.dataset.rm.split(":"); k === "pa" ? paFiles.splice(+i, 1) : (erFile = null); paintUpload(); });
    document.getElementById("pa-go").onclick = run;
  }
  async function loadRuns() {
    const el = document.getElementById("pa-runs"); if (!el) return;
    try {
      const { data, error } = await sb.from("lookup").select("k,v").eq("ns", NS).order("k", { ascending: false }).limit(5);
      if (error) throw error;
      if (!data.length) { el.innerHTML = "아직 판독 기록이 없어요."; return; }
      const t = x => new Date(x).toLocaleString("ko-KR", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
      el.className = "";
      el.innerHTML = `<div class="pa-last"><div><small>마지막 판독</small><b>${t(data[0].k)}</b></div><div><small>확인 필요</small><b style="color:var(--pri)">${data[0].v[0]}건</b></div><div><small>대조 행수</small><b>${num(data[0].v[2])}행</b></div></div>
        <table class="pa-runs"><tr><th>판독 일시</th><th>확인 필요</th><th>행수</th></tr>${data.map(d => `<tr title="${H(d.v[3] || "")}"><td>${t(d.k)}</td><td>${d.v[0]}건</td><td>${num(d.v[2])}</td></tr>`).join("")}</table>`;
    } catch (e) { el.textContent = "기록을 불러오지 못했어요."; }
  }

  // ---------- ② 판독 ----------
  async function run() {
    paintUpload(true);
    try {
      const [pr, st] = await Promise.all([fetchNs("emp-ecount/products"), fetchNs("emp-ecount/sets")]);
      const db = { products: Object.fromEntries(pr.map(r => [S(r.k), r.v])), sets: Object.fromEntries(st.map(r => [S(r.k), r.v])) };
      const pa = paFiles.flatMap(f => f.rows.map(r => ({ ...r, _src: srcOf(f.name) })));
      await new Promise(r => setTimeout(r, 30));   // 로딩 표시가 그려질 시간
      res = erFile.kind === "qty" ? compareQty(pa, erFile.rows, db) : compare(pa, erFile.rows, db); res.at = Date.now(); res.files = paFiles.map(f => f.name).concat(erFile.name);
      mark = {}; tab = res.summary.bad ? "need" : "all"; q = ""; seg = "all";
      sb.from("lookup").upsert({ ns: NS, k: new Date(res.at).toISOString(), v: [String(res.summary.bad), String(res.summary.info), String(res.summary.paRows), res.files.join(" · ")] }).then(() => {});
      paint();
    } catch (e) { paintUpload(); const el = document.getElementById("pa-err"); if (el) el.innerHTML = `<div class="toast bad" style="position:static;margin-top:12px">${H(e.message || String(e))}</div>`; }
  }

  // ---------- ③-B 결과: 상품별 수량 ----------
  const QST = { less: ["ERP 부족", "nf"], more: ["ERP 초과", "adr"], miss: ["출고 누락 의심", "nf"], erp: ["ERP에만 있음", "eo"], ok: ["일치", "ok"] };
  const sgn = n => (n > 0 ? "+" : "") + num(n);
  function paintQty() {
    const s = res.summary, t = x => new Date(x).toLocaleString("ko-KR", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
    const bad = !!(s.bad || res.unresolved.length);
    document.getElementById("pa-sub").innerHTML = `<span><i class="dot ${bad ? "bad" : ""}"></i>${bad ? "확인이 필요한 수량 차이가 있어요" : "상품별 출고 수량이 모두 맞아요"}</span><span>${H(res.files.join(" · "))}</span><span>판독 ${t(res.at)}</span>`;
    document.getElementById("pa-act").innerHTML = `<button class="btn w" id="pa-again">↩ 다시 판독</button><button class="btn" id="pa-xls">⬇ 결과 엑셀 저장</button>`;
    const diffQty = res.lines.reduce((a, l) => a + Math.abs(l.diff), 0);
    const un = res.unresolved.length;
    root().innerHTML = `<div class="pa-verdict ${bad ? "" : "good"}"><div class="big">${bad ? "⚠️" : "✅"}</div><div><b>${s.bad ? `의심 가는 상품이 ${s.bad}개 있어요 (수량 차이 합계 ${num(diffQty)}개).` : un ? "수량이 어긋난 상품은 없지만, 비교하지 못한 주문이 있어요." : "플레이오토 주문과 ERP 출고 수량이 모든 상품에서 같아요."}</b><small>${s.ok}/${s.items}개 상품 일치${un ? ` · 상품을 찾지 못한 주문 ${un}건(${num(s.unresolvedQty)}개)은 비교에서 빠졌어요` : ""}${res.skipped.length ? ` · ${res.skipped.map(x => `${x.name.replace(/^\[[^\]]*\]/, "")} ${num(x.q)}개`).join(", ")} 제외` : ""}</small></div></div>
      <div class="pa-kpis" style="grid-template-columns:repeat(4,minmax(0,1fr))">
        <div class="card pa-kpi"><div class="l">플레이오토 주문</div><div class="v">${num(s.paRows)}<small> 행</small></div><div class="s">주문수량 ${num(s.paQty)}개</div></div>
        <div class="card pa-kpi"><div class="l">플레이오토 예상 출고</div><div class="v">${num(s.expQty)}<small> 개</small></div><div class="s">세트·1+1 풀어서 계산</div></div>
        <div class="card pa-kpi ${s.gotQty === s.expQty ? "ok" : ""}"><div class="l">ERP 출고</div><div class="v">${num(s.gotQty)}<small> 개</small></div><div class="s">전단지 등 부속 제외</div></div>
        <div class="card pa-kpi ${s.bad ? "bad" : "ok"}"><div class="l">차이 나는 상품</div><div class="v">${s.bad}<small> / ${s.items}</small></div><div class="s">${s.bad ? "아래에서 이유를 확인하세요" : "모두 일치"}</div></div></div>
      <div class="card p0" style="padding:0;margin:0"><div class="toolbar" id="pa-tb"></div><div class="wrap" id="pa-list"></div></div>`;
    document.getElementById("pa-again").onclick = () => { res = null; paFiles = []; erFile = null; paint(); };
    document.getElementById("pa-xls").onclick = saveQty;
    drawQty();
  }
  function drawQty() {
    const s = res.summary, tabs = [["need", "확인 필요", s.bad + (res.unresolved.length ? 1 : 0), "red"], ["all", "전체 상품", s.items]];
    const tb = document.getElementById("pa-tb");
    tb.innerHTML = `<div class="tabs">${tabs.map(([k, l, n, c]) => `<button class="tab ${tab === k ? "on" : ""}" data-t="${k}">${l} <em ${c && n ? 'style="background:#ef4444;color:#fff"' : ""}>${n}</em></button>`).join("")}</div><span class="sp"></span><div class="search"><input id="pa-q" placeholder="상품명·코드 검색" value="${H(q)}"></div>`;
    tb.querySelectorAll("[data-t]").forEach(b => b.onclick = () => { tab = b.dataset.t; drawQty(); });
    document.getElementById("pa-q").oninput = e => { q = e.target.value.trim(); drawQtyBody(); };
    drawQtyBody();
  }
  function drawQtyBody() {
    const ql = q.toLowerCase(), el = document.getElementById("pa-list");
    const rows = res.lines.filter(l => (tab === "all" || l.diff) && (!ql || [l.name, l.code, l.bar].some(x => String(x).toLowerCase().includes(ql))));
    const srcOf2 = l => { const m = {}; for (const f of l.from) m[f.opt] = (m[f.opt] || 0) + f.q; return Object.entries(m).map(([o, n]) => `${o} ×${n}`).join(" · "); };
    const un = tab === "need" && res.unresolved.length && !ql ? `<tr><td><span class="pa-tag nf">상품 못 찾음</span></td><td colspan="4"><b>플레이오토 옵션을 상품으로 해석하지 못한 주문 ${res.unresolved.length}건</b><div class="dt">${res.unresolved.slice(0, 20).map(x => `${H(x.opt)} ×${x.q}`).join("<br>")}</div></td></tr>` : "";
    el.innerHTML = rows.length || un ? `<table class="pa-t"><thead><tr><th style="width:130px">판정</th><th>상품</th><th class="n" style="width:96px">플레이오토 예상</th><th class="n" style="width:84px">ERP 출고</th><th class="n" style="width:70px">차이</th><th style="width:36%">의심되는 이유</th></tr></thead><tbody>${un}${rows.map(l => `<tr><td><span class="pa-tag ${QST[l.status][1]}">${QST[l.status][0]}</span></td><td>${H(l.name)}<small>${H(l.code || l.bar)}</small>${l.diff ? `<small style="font-family:inherit">주문: ${H(srcOf2(l)) || "-"}</small>` : ""}</td><td class="n">${num(l.exp)}</td><td class="n">${num(l.got)}</td><td class="n" style="font-weight:750;color:${l.diff ? (l.diff < 0 ? "#dc2626" : "#c2410c") : "#16a34a"}">${l.diff ? sgn(l.diff) : "0"}</td><td><div class="dt">${l.hints.map(H).join("<br>") || (l.diff ? "-" : "")}</div></td></tr>`).join("")}</tbody></table>` : `<div class="pa-busy">${tab === "need" ? "🎉 확인할 건이 없어요." : "검색 결과가 없어요."}</div>`;
  }
  function saveQty() {
    const wb = XLSX.utils.book_new(), s = res.summary;
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(res.lines.map(l => ({ 판정: QST[l.status][0], 상품명: l.name, 상품코드: l.code, 바코드: l.bar, 플레이오토예상: l.exp, ERP출고: l.got, 차이: l.diff, 의심이유: l.hints.join(" / "), 플레이오토옵션: l.from.map(f => `${f.opt} ×${f.q}`).join(" · ") }))), "상품별비교");
    if (res.unresolved.length) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(res.unresolved.map(x => ({ 플레이오토옵션: x.opt, 주문수량: x.q, 출처: x.src }))), "상품못찾음");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["항목", "값"], ["플레이오토 주문 행", s.paRows], ["플레이오토 주문수량", s.paQty], ["플레이오토 예상 출고", s.expQty], ["ERP 출고", s.gotQty], ["상품 수", s.items], ["차이 나는 상품", s.bad], ["제외", res.skipped.map(x => `${x.name} ${x.q}개`).join(", ")], ["파일", res.files.join(" · ")]]), "요약");
    const d = new Date(res.at), p2 = n => String(n).padStart(2, "0");
    XLSX.writeFile(wb, `상품별수량비교_${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}.xlsx`);
  }

  // ---------- ③ 결과 ----------
  const TAGC = { "출고 누락": "nf", "수량·품목 부족": "nf", "수량 초과": "nf", "옵션 해석 불가": "nf", "주소 다름": "adr", "ERP에만 있음": "eo", "ERP 추가 품목": "" };
  const tagOf = t => `<span class="pa-tag ${TAGC[t] ?? ""}">${H(t)}</span>`;
  function paintResult() {
    const s = res.summary, t = x => new Date(x).toLocaleString("ko-KR", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
    const open = res.issues.filter(x => x.sev === "bad" && mark[x._i] !== "done").length;
    document.getElementById("pa-sub").innerHTML = `<span><i class="dot ${s.bad ? "bad" : ""}"></i>${s.bad ? "확인 필요한 건이 있어요" : "문제 없이 맞았어요"}</span><span>${H(res.files.join(" · "))}</span><span>판독 ${t(res.at)}</span>`;
    document.getElementById("pa-act").innerHTML = `<button class="btn w" id="pa-again">↩ 다시 판독</button><button class="btn" id="pa-xls">⬇ 결과 엑셀 저장</button>`;
    res.issues.forEach((x, i) => x._i = i);
    const setTxt = s.setRows ? `세트(1+1·선택 세트·묶음) ${s.setRows}행의 출고 수량도 ${s.setBad ? `${s.setBad}행이 맞지 않아요` : "모두 맞았어요"}` : "세트 상품은 없었어요";
    const qtyBad = res.issues.some(x => ["수량·품목 부족", "수량 초과", "옵션 해석 불가", "출고 누락"].includes(x.type));
    root().innerHTML = `<div class="pa-verdict ${s.bad ? "" : "good"}"><div class="big">${s.bad ? "⚠️" : "✅"}</div><div><b>${s.bad ? `${qtyBad ? "" : "수량·품목·색상이 잘못 나간 건은 없어요. "}확인할 건 ${s.bad}건입니다.` : "수량·품목·색상·주소 모두 맞게 출고 등록됐어요."}</b><small>${setTxt}${s.guessed ? ` · 옵션명이 DB와 조금 달라 추정한 행 ${s.guessed}건 포함` : ""}</small></div></div>
      <div class="pa-kpis">
        <div class="card pa-kpi"><div class="l">플레이오토 주문</div><div class="v">${num(s.paRows)}<small> 행</small></div><div class="s">주문 수량 ${num(s.paQty)}개 · 세트 풀면 ${num(s.expQty)}개</div></div>
        <div class="card pa-kpi"><div class="l">ERP 출고</div><div class="v">${num(s.erRows)}<small> 건</small></div><div class="s">출고 수량 ${num(s.erQty)}개 (전단지 등 제외)</div></div>
        <div class="card pa-kpi ok"><div class="l">정확히 일치</div><div class="v">${num(s.okRows)}<small> 행</small></div><div class="s">수량·품목·색상·주소 모두 같음</div></div>
        <div class="card pa-kpi ${s.bad ? "bad" : ""}"><div class="l">확인 필요</div><div class="v">${open}</div><div class="s">${["출고 누락", "주소 다름", "ERP에만 있음"].map(k => [k, res.issues.filter(x => x.type === k).length]).filter(x => x[1]).map(x => `${x[0].replace("ERP에만 있음", "ERP만")} ${x[1]}`).join(" · ") || "&nbsp;"}</div></div>
        <div class="card pa-kpi ${s.setBad ? "bad" : "ok"}"><div class="l">세트 수량 검증</div><div class="v">${s.setRows - s.setBad}/${s.setRows}</div><div class="s">1+1 · 선택 세트 · 묶음</div></div></div>
      <div class="pa-g"><div class="card p0" style="padding:0;margin:0"><div class="toolbar" id="pa-tb"></div><div class="wrap" id="pa-list"></div></div>
        <div class="card" style="margin:0"><h3 style="margin:0 0 4px;font-size:15px">📦 세트 수량 검증</h3><div class="hint" style="margin:0 0 10px">옵션명 기준 기대 수량 = ERP 출고 수량</div>${setPanel()}</div></div>`;
    document.getElementById("pa-again").onclick = () => { res = null; paFiles = []; erFile = null; paint(); };
    document.getElementById("pa-xls").onclick = saveXlsx;
    drawList();
  }
  function setPanel() {
    const st = res.summary.setStat, ent = Object.entries(st).filter(([, x]) => x.rows);
    if (!ent.length) return `<div class="hint">이번 파일에는 세트 상품이 없어요.</div>`;
    const sub = { "★1+1★": "주문수량 × 2", "선택 세트": "츄잉 케이블 선택", "묶음 상품": "한 옵션에 여러 개 들어간 상품" };
    return `<div class="pa-set h"><span>세트 유형</span><span class="n">행</span><span class="n">기대</span><span class="n">출고</span></div>` + ent.map(([k, x]) => `<div class="pa-set"><span><b>${k}</b> <span class="hint">${sub[k]}</span><div class="pa-bar"><i style="width:${x.exp ? Math.min(100, x.act / x.exp * 100) : 100}%"></i></div></span><span class="n">${x.rows}</span><span class="n ${x.exp === x.act ? "g" : "r"}">${num(x.exp)}</span><span class="n ${x.exp === x.act ? "g" : "r"}">${num(x.act)}</span></div>`).join("") + `<div class="hint">기대 수량은 사이트 DB([DB]품목매칭·특별매칭) 기준이에요. DB 자체가 틀렸다면 잡히지 않아요.</div>`;
  }
  function drawList() {
    const bad = res.issues.filter(x => x.sev === "bad"), info = res.issues.filter(x => x.sev === "info");
    const tabs = [["need", "확인 필요", bad.length, "red"], ["info", "참고", info.length], ["all", "전체 대조", res.rows.length]];
    const tb = document.getElementById("pa-tb");
    tb.innerHTML = `<div class="tabs">${tabs.map(([k, l, n, c]) => `<button class="tab ${tab === k ? "on" : ""}" data-t="${k}">${l} <em ${c && n ? 'style="background:#ef4444;color:#fff"' : ""}>${n}</em></button>`).join("")}</div>
      ${tab === "all" ? `<div class="seg sp">${[["all", "전체"], ["오전", "오전"], ["오후", "오후"]].map(([k, l]) => `<button data-s="${k}" class="${seg === k ? "on" : ""}">${l}</button>`).join("")}</div>` : `<span class="sp"></span>`}
      ${window.segHtml ? window.segHtml() : ""}<div class="search"><input id="pa-q" placeholder="수령자·전화·상품 검색" value="${H(q)}"></div>`;
    if (window.bindSeg) window.bindSeg();
    tb.querySelectorAll("[data-t]").forEach(b => b.onclick = () => { tab = b.dataset.t; drawList(); });
    tb.querySelectorAll("[data-s]").forEach(b => b.onclick = () => { seg = b.dataset.s; drawList(); });
    const inp = document.getElementById("pa-q"); inp.oninput = e => { q = e.target.value.trim(); drawBody(); };
    drawBody();
  }
  function drawBody() {
    const ql = q.toLowerCase(), hit = (...a) => !ql || a.some(x => String(x).toLowerCase().includes(ql));
    const el = document.getElementById("pa-list");
    if (tab === "all") {
      const rows = res.rows.filter(r => (seg === "all" || r.src === seg) && hit(r.name, r.phone, r.opt, r.erp));
      el.innerHTML = `<table class="pa-t"><thead><tr><th style="width:140px">수령자</th><th>플레이오토 옵션</th><th class="n" style="width:72px">주문수량</th><th class="n" style="width:84px">기대 출고</th><th>ERP 출고 상품</th><th style="width:230px">결과</th></tr></thead><tbody>${rows.slice(0, 1500).map(r => `<tr><td>${H(r.name)}<small>${H(r.phone)}${r.src ? " · " + H(r.src) : ""}</small></td><td class="c1" title="${H(r.opt)}">${H(r.opt)}</td><td class="n">${r.q}</td><td class="n">${r.expQty}</td><td class="c1" title="${H(r.erp)}">${H(r.erp)}</td><td>${r.state === "ok" ? '<span class="pa-tag ok">일치</span>' : r.flags.map(tagOf).join("")}${r.tags.map(x => `<span class="pa-tag">${H(x)}</span>`).join("")}</td></tr>`).join("") || '<tr><td colspan="6" class="hint" style="padding:20px">검색 결과가 없어요.</td></tr>'}</tbody></table>`;
      return;
    }
    const list = (tab === "need" ? res.issues.filter(x => x.sev === "bad") : res.issues.filter(x => x.sev === "info")).filter(x => hit(x.name, x.phone, x.item, x.type));
    el.innerHTML = list.length ? `<table class="pa-t"><thead><tr><th style="width:120px">구분</th><th style="width:190px">수령자</th><th style="width:250px">상품</th><th style="width:120px">비교</th><th>내용</th><th style="width:150px"></th></tr></thead><tbody>${list.map(x => `<tr class="${mark[x._i] === "done" ? "done" : mark[x._i] === "hold" ? "hold" : ""}"><td>${tagOf(x.type)}</td><td>${H(x.name)}<small>${H(x.phone)}${x.src ? " · " + H(x.src) : ""}</small></td><td>${H(x.item)}</td><td>${H(x.cmp)}</td><td><div class="dt">${x.html ? x.detail : H(x.detail)}</div></td><td><div class="pa-btns"><button data-m="done:${x._i}" class="${mark[x._i] === "done" ? "on" : ""}">확인함</button><button data-m="hold:${x._i}" class="${mark[x._i] === "hold" ? "on" : ""}">보류</button></div></td></tr>`).join("")}</tbody></table>` : `<div class="pa-busy">${tab === "need" ? "🎉 확인할 건이 없어요." : "참고 사항이 없어요."}</div>`;
    el.querySelectorAll("[data-m]").forEach(b => b.onclick = () => { const [k, i] = b.dataset.m.split(":"); mark[i] = mark[i] === k ? "" : k; paintResult(); });
  }

  // ---------- 엑셀 저장 ----------
  function saveXlsx() {
    const wb = XLSX.utils.book_new(), s = res.summary;
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(res.issues.map(x => ({ 구분: x.type, 중요도: x.sev === "bad" ? "확인 필요" : "참고", 수령자: x.name, 연락처: x.phone, 출처: x.src, 상품: x.item, 비교: x.cmp, 내용: x.html ? x.detail.replace(/<br>/g, " / ").replace(/<[^>]+>/g, "") : x.detail, 처리: ({ done: "확인함", hold: "보류" })[mark[x._i]] || "" }))), "확인필요");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(res.rows.map(r => ({ 수령자: r.name, 연락처: r.phone, 출처: r.src, 플레이오토옵션: r.opt, 주문수량: r.q, 기대출고수량: r.expQty, ERP출고상품: r.erp, 결과: r.state === "ok" ? "일치" : r.flags.join(", "), 비고: r.tags.join(", ") }))), "전체대조");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["항목", "값"], ["플레이오토 주문 행", s.paRows], ["플레이오토 주문 수량", s.paQty], ["세트 풀면 기대 출고 수량", s.expQty], ["ERP 출고 건", s.erRows], ["ERP 출고 수량", s.erQty], ["정확히 일치 행", s.okRows], ["확인 필요", s.bad], ["참고", s.info], ...Object.entries(s.setStat).map(([k, x]) => [`세트 ${k} (행/기대/출고)`, `${x.rows} / ${x.exp} / ${x.act}`]), ["파일", res.files.join(" · ")]]), "요약");
    const d = new Date(res.at), p2 = n => String(n).padStart(2, "0");
    XLSX.writeFile(wb, `출고대조_결과_${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}.xlsx`);
  }
})();
