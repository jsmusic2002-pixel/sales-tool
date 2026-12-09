// 업무 유틸리티 > SECRET (로그인 정보 보관함)  (#/util/secret)
//  - 모든 내용은 이 브라우저에서 AES-256-GCM 으로 암호화한 뒤 DB 에 올립니다. (DB·GitHub 에는 암호문만 있음)
//  - 열쇠 = 팀 공용 "마스터 암호" (PBKDF2-SHA256 250,000회). 마스터 암호는 어디에도 저장·전송되지 않습니다.
//  - 10분 동안 아무 동작이 없거나 로그아웃하면 자동 잠금, 복사한 비밀번호는 20초 뒤 클립보드에서 지웁니다.
(function () {
  const NS = "secret/vault", ITER = 250000, LOCK_MS = 10 * 60 * 1000, CLIP_MS = 20000;
  const H = v => esc(v);
  const enc8 = new TextEncoder(), dec8 = new TextDecoder();
  const b64 = u => { let s = ""; u.forEach(c => s += String.fromCharCode(c)); return btoa(s); };
  const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

  // ---------- 암호화 ----------
  async function deriveKey(pass, salt) {
    const base = await crypto.subtle.importKey("raw", enc8.encode(pass), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations: ITER, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  }
  async function seal(key, obj) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc8.encode(JSON.stringify(obj))));
    const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12);
    return b64(out);
  }
  async function open(key, s) {
    const u = unb64(s);
    return JSON.parse(dec8.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: u.slice(0, 12) }, key, u.slice(12))));
  }
  window.SecretCrypto = { deriveKey, seal, open };

  // ---------- 상태 ----------
  let me = "", key = null, recs = [], meta = null, q = "", cat = "", timer = null, clipT = null, shown = new Set(), sk = "ord", sd = 1, flat = false;
  try { flat = localStorage.getItem("sc-flat") === "1"; } catch (e) {}
  const SORTS = [["ord", 1, "엑셀 순서"], ["name", 1, "사이트 가나다순"], ["dt", -1, "수정일 최신순"], ["dt", 1, "수정일 오래된순"], ["by", 1, "수정자순"]];
  const isHere = () => location.hash.startsWith("#/util/secret");
  function lock(redraw = true) {
    key = null; recs = []; shown = new Set(); clearTimeout(timer);
    document.querySelector(".sc-ov")?.remove();
    if (redraw && isHere() && document.getElementById("sc-body")) draw();
  }
  const touch = () => { if (!key) return; clearTimeout(timer); timer = setTimeout(() => { lock(); toast("10분 동안 사용이 없어 자동으로 잠갔어요"); }, LOCK_MS); };
  ["click", "keydown", "mousemove", "touchstart"].forEach(e => document.addEventListener(e, touch, true));
  try { sb.auth.onAuthStateChange((ev, s) => { if (!s) lock(false); }); } catch (e) {}

  // ---------- 데이터 ----------
  async function loadRows() {
    const rows = await fetchNs(NS);
    const m = rows.find(r => r.k === "_meta");
    meta = m ? m.v : null;
    return rows.filter(r => r.k !== "_meta");
  }
  async function decryptAll(rows) {
    const out = [];
    for (const r of rows) { try { out.push({ id: r.k, ...(await open(key, r.v[0])) }); } catch (e) {} }
    recs = out; sortRecs();
  }
  const hue = c => { let h = 0; for (const ch of (c || "기타")) h = (h * 31 + ch.charCodeAt(0)) % 360; return [215, 160, 28, 275, 340, 190, 95, 45][h % 8]; };
  const isAdmin = () => me.toLowerCase() === "joon@haveitall.co.kr";
  const NAMES = { joon: "이준의", jeong: "정아람", "531good": "오상일", psb: "박수빈" };
  const who = e => { e = e || ""; if (!e.includes("@")) return e; const p = e.split("@")[0]; return NAMES[p] || p; };
  const sortRecs = () => recs.sort((a, b) => (a.ord || 1e9) - (b.ord || 1e9) || (a.cat || "").localeCompare(b.cat || "", "ko") || (a.name || "").localeCompare(b.name || "", "ko"));
  const href = u => /^https?:/i.test(u) ? u : "https://" + u;
  const fmt = iso => { if (!iso) return ""; if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso; const d = new Date(iso), p = n => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; };
  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  async function saveRec(r) {
    const { id, ...body } = r;
    const { error } = await sb.from("lookup").upsert({ ns: NS, k: id, v: [await seal(key, body)] });
    if (error) throw error;
  }

  // ---------- 화면 ----------
  const css = document.createElement("style");
  css.textContent = `
.sc-lock{max-width:420px;margin:7vh auto;padding:28px 26px;text-align:center}.sc-lock .big{font-size:38px;margin-bottom:6px}.sc-lock h2{margin:0 0 6px}.sc-lock p{color:var(--mut);font-size:13px;margin:0 0 16px;line-height:1.55}
.sc-lock input{width:100%;margin-bottom:10px;text-align:center}.sc-lock .btn{width:100%}.sc-msg{min-height:18px;font-size:12.5px;margin-top:8px}
.sc-top{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:12px}.sc-top input[type=search]{width:240px}
.sc-chip{border-radius:999px;height:30px;padding:0 12px;font-size:12.5px;background:var(--card);color:var(--tx2);border:1px solid var(--line);box-shadow:none}.sc-chip.on{background:var(--pri);color:#fff;border-color:var(--pri)}
.sc-t{width:100%;border-collapse:collapse;font-size:13px}.sc-t th{text-align:left;padding:8px 10px;color:var(--mut);font-weight:600;border-bottom:1px solid var(--line);white-space:nowrap}
.sc-t td{padding:8px 10px;border-bottom:1px solid var(--line2);vertical-align:middle}.sc-t tr:hover td{background:var(--pri2)}
.sc-t .cp{display:inline-flex;gap:6px;align-items:center}.sc-t code{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:12.5px}
.sc-t .ac{white-space:nowrap;text-align:right}.sc-tag{font-size:11.5px;background:var(--pri2);color:var(--pri);border-radius:6px;padding:2px 8px;white-space:nowrap}
.sc-m{background:var(--card);border-radius:16px;padding:22px;width:min(520px,94vw);box-shadow:0 20px 60px rgba(0,0,0,.35)}.sc-m h3{margin:0 0 14px}.sc-m label{margin-bottom:10px}.sc-m input,.sc-m textarea{width:100%}
.sc-m .ft{display:flex;gap:8px;justify-content:flex-end;margin-top:14px}
.sc-top .btn{box-shadow:none;border:0;color:#fff}.sc-top .b-add{background:#4f46e5}.sc-top .b-imp{background:#059669}.sc-top .b-pw{background:#d97706}.sc-top .b-lk{background:#475569}
.sc-b{height:28px;padding:0 10px;font-size:12px;border-radius:8px;box-shadow:none;border:0}.sc-b.cp{background:rgba(14,165,233,.15);color:#0284c7}.sc-b.eye{background:rgba(100,116,139,.16);color:#64748b}.sc-b.ed{background:rgba(99,102,241,.15);color:#6366f1}.sc-b.rm{background:rgba(239,68,68,.14);color:#dc2626}.sc-b.go{background:rgba(20,184,166,.16);color:#0d9488;text-decoration:none}.sc-b:hover{filter:brightness(.95)}
.sc-t tbody tr td:first-child{box-shadow:inset 3px 0 0 hsl(var(--h) 65% 55%)}.sc-sn{display:flex;gap:8px;align-items:center}.sc-sn b{font-size:13.5px}.sc-tag{background:hsl(var(--h) 70% 50%/.14)!important;color:hsl(var(--h) 65% 45%)!important;margin-top:4px;display:inline-block}
.sc-chip{--h:var(--hh)}.sc-chip.k{border-color:hsl(var(--hh) 65% 55%/.5);color:hsl(var(--hh) 65% 45%);background:hsl(var(--hh) 70% 50%/.08)}.sc-chip.k.on{background:hsl(var(--hh) 65% 50%);color:#fff;border-color:transparent}
.sc-vw{display:flex;gap:6px;align-items:center;font-size:12px;color:var(--mut)}.sc-vw .sc-chip{height:30px}.sc-top select{height:36px}
.sc-t th[data-k]{cursor:pointer;user-select:none}.sc-t th[data-k]:hover{color:var(--pri)}.sc-t th .ar{font-size:10px;margin-left:4px;opacity:.35}.sc-t th.on .ar{opacity:1;color:var(--pri)}
.sc-t tbody tr.gs td{border-top:1px solid var(--line)}.sc-cnt{font-size:11px;font-weight:700;background:var(--pri2);color:var(--pri);border-radius:6px;padding:1px 7px}.sc-t td.sc-site{background:var(--card);min-width:230px}
.sc-who{font-weight:600;color:var(--tx2)}.sc-dt{color:var(--mut);font-size:12px;white-space:nowrap}
.sc-m .ft .btn{box-shadow:none}.sc-m .ft #e-save{background:#4f46e5}.sc-m .ft #e-cancel{background:rgba(100,116,139,.16);color:var(--tx2);border:0}.sc-m .hnt{font-size:12px;color:#d97706;margin:-2px 0 4px}
.sc-note{background:#fff7e6;border:1px solid #fde1a8;color:#8a5a00;border-radius:10px;padding:9px 13px;font-size:12.5px;margin-bottom:12px;line-height:1.55}`;
  document.head.append(css);

  // 업무 유틸리티 맨 위 (app.js 의 util 메뉴가 ${window.UtilTop(active)} 로 불러옴)
  window.UtilTop = a => `<a class="rw ${a === "util/secret" ? "on" : ""}" href="#/util/secret" title="SECRET (로그인 정보)"><span class="ic">🔐</span><span class="lb">SECRET</span></a>`;
  const baseQ = window.QuoteView;
  window.QuoteView = shell => location.hash.startsWith("#/util/secret") ? view(shell) : baseQ(shell);

  async function view(shell) {
    shell("util/secret", `<div class="ph"><div><h1>SECRET</h1><div class="sub"><span>사이트별 로그인 정보 보관함</span><span>🔒 암호화되어 저장돼요 · 마스터 암호가 있어야 열려요</span></div></div></div><div id="sc-body"><div class="mut" style="padding:30px">불러오는 중…</div></div>`);
    try { me = (await sb.auth.getSession()).data.session.user.email || ""; } catch (e) {}
    try { window._scRows = await loadRows(); } catch (e) { document.getElementById("sc-body").innerHTML = `<div class="card sc-lock"><p class="err">불러오지 못했어요: ${H(e.message)}</p></div>`; return; }
    if (key) { try { await decryptAll(window._scRows); } catch (e) { lock(false); } }
    draw();
  }

  function draw() {
    const el = document.getElementById("sc-body"); if (!el) return;
    if (!meta) return isAdmin() ? drawSetup(el) : (el.innerHTML = `<div class="card sc-lock"><div class="big">🔐</div><h2>준비 중이에요</h2><p>관리자가 마스터 암호를 만들면 사용할 수 있어요.</p></div>`);
    if (!key) return drawUnlock(el);
    drawMain(el);
  }

  function drawSetup(el) {
    el.innerHTML = `<div class="card sc-lock"><div class="big">🔐</div><h2>마스터 암호 만들기</h2>
      <p>처음 한 번만 만들어요. 이 암호로 모든 정보가 암호화돼요.<br><b>분실하면 복구할 수 없어요</b> — 꼭 따로 적어 두세요.</p>
      <input type="password" id="sc-p1" placeholder="마스터 암호 (10자 이상)" autocomplete="new-password"><input type="password" id="sc-p2" placeholder="한 번 더 입력" autocomplete="new-password">
      <button class="btn" id="sc-ok">만들기</button><div class="sc-msg err" id="sc-msg"></div></div>`;
    const go = async () => {
      const a = document.getElementById("sc-p1").value, b = document.getElementById("sc-p2").value, m = document.getElementById("sc-msg");
      if (a.length < 10) return m.textContent = "10자 이상으로 만들어 주세요";
      if (a !== b) return m.textContent = "두 암호가 달라요";
      m.className = "sc-msg mut"; m.textContent = "만드는 중…";
      try {
        const salt = crypto.getRandomValues(new Uint8Array(16)); const k = await deriveKey(a, salt);
        const mv = [b64(salt), await seal(k, "ok")];
        const { error } = await sb.from("lookup").upsert({ ns: NS, k: "_meta", v: mv });
        if (error) throw error;
        meta = mv; key = k; recs = []; touch(); draw();
      } catch (e) { m.className = "sc-msg err"; m.textContent = e.message; }
    };
    document.getElementById("sc-ok").onclick = go;
    el.querySelectorAll("input").forEach(i => i.addEventListener("keydown", e => e.key === "Enter" && go()));
    document.getElementById("sc-p1").focus();
  }

  function drawUnlock(el) {
    el.innerHTML = `<div class="card sc-lock"><div class="big">🔒</div><h2>잠겨 있어요</h2><p>마스터 암호를 입력하면 열려요.</p>
      <input type="password" id="sc-p" placeholder="마스터 암호" autocomplete="off"><button class="btn" id="sc-ok">열기</button><div class="sc-msg err" id="sc-msg"></div></div>`;
    const go = async () => {
      const p = document.getElementById("sc-p").value, m = document.getElementById("sc-msg");
      if (!p) return;
      m.className = "sc-msg mut"; m.textContent = "여는 중…";
      try {
        const k = await deriveKey(p, unb64(meta[0]));
        if (await open(k, meta[1]) !== "ok") throw 0;
        key = k; window._scRows = await loadRows(); await decryptAll(window._scRows); touch(); draw();
      } catch (e) { m.className = "sc-msg err"; m.textContent = "마스터 암호가 맞지 않아요"; document.getElementById("sc-p").select(); }
    };
    document.getElementById("sc-ok").onclick = go;
    document.getElementById("sc-p").addEventListener("keydown", e => e.key === "Enter" && go());
    document.getElementById("sc-p").focus();
  }

  const cats = () => { const m = new Map(); recs.forEach(r => { const k = r.cat || "기타"; m.set(k, Math.min(m.has(k) ? m.get(k) : 1e9, r.ord || 1e9)); }); return [...m].sort((a, b) => a[1] - b[1]).map(x => x[0]); };
  const match = r => (!cat || (r.cat || "기타") === cat) && (!q || [r.cat, r.name, r.user, r.memo, who(r.pwBy)].some(v => (v || "").toLowerCase().includes(q.toLowerCase())));

  function drawMain(el) {
    el.innerHTML = `<div class="sc-top"><input type="search" id="sc-q" placeholder="검색 (사이트·아이디·메모)" value="${H(q)}"><span id="sc-chips"></span><span class="sp" style="flex:1"></span>
      <select id="sc-sort" title="정렬">${SORTS.map((x, i) => `<option value="${i}">정렬: ${x[2]}</option>`).join("")}<option value="x" hidden>정렬: 열 제목 기준</option></select>
      <span class="sc-vw">계정 표시 <button class="sc-chip ${flat ? "" : "on"}" style="--hh:230" data-vw="0" title="같은 사이트의 계정을 한 칸으로 묶어서 보여줘요">묶어서</button><button class="sc-chip ${flat ? "on" : ""}" style="--hh:230" data-vw="1" title="계정마다 한 줄씩 사이트명을 보여줘요">한 줄씩</button></span>
      <button class="btn b-add" id="sc-add">＋ 추가</button>${isAdmin() ? `<button class="btn b-imp" id="sc-imp">📥 엑셀 가져오기</button>` : ""}${isAdmin() ? `<button class="btn b-pw" id="sc-pw">🔑 마스터 암호 변경</button>` : ""}<button class="btn b-lk" id="sc-lk">🔒 잠금</button></div>
      <div class="card" style="padding:6px 8px"><div class="wrap" id="sc-list"></div></div>
      <input type="file" id="sc-file" accept=".xlsx,.xls" hidden>`;
    document.getElementById("sc-q").oninput = e => { q = e.target.value; list(); };
    document.getElementById("sc-sort").onchange = e => { const x = SORTS[+e.target.value]; if (x) { sk = x[0]; sd = x[1]; list(); } };
    el.querySelectorAll("[data-vw]").forEach(b => b.onclick = () => { flat = b.dataset.vw === "1"; try { localStorage.setItem("sc-flat", flat ? "1" : "0"); } catch (e) {} el.querySelectorAll("[data-vw]").forEach(x => x.classList.toggle("on", x === b)); list(); });
    document.getElementById("sc-add").onclick = () => editor();
    document.getElementById("sc-lk").onclick = () => lock();
    const pwb = document.getElementById("sc-pw"); if (pwb) pwb.onclick = changePw;
    const imb = document.getElementById("sc-imp"); if (imb) imb.onclick = () => document.getElementById("sc-file").click();
    document.getElementById("sc-file").onchange = e => { const f = e.target.files[0]; e.target.value = ""; if (f) importXlsx(f); };
    chips(); list();
  }
  function chips() {
    const c = document.getElementById("sc-chips"); if (!c) return;
    c.innerHTML = [""].concat(cats()).map(k => `<button class="sc-chip ${k ? "k" : ""} ${cat === k ? "on" : ""}" style="--hh:${hue(k)}" data-c="${H(k)}">${k ? H(k) : "전체"}</button>`).join(" ");
    c.querySelectorAll("button").forEach(b => b.onclick = () => { cat = b.dataset.c; chips(); list(); });
  }
  function groups(rows) {
    let gs;
    if (flat) gs = rows.map(r => [r]);
    else { const m = new Map(); rows.forEach(r => { const k = (r.cat || "기타") + "\u0000" + (r.name || ""); if (!m.has(k)) m.set(k, []); m.get(k).push(r); }); gs = [...m.values()]; }
    gs.forEach(g => g.sort((a, b) => (a.ord || 0) - (b.ord || 0)));
    const mo = g => Math.min(...g.map(r => r.ord || 1e9));
    const val = g => {
      if (sk === "ord") return mo(g);
      if (sk === "name") return g[0].name || "";
      if (sk === "user") return g[0].user || "";
      if (sk === "by") return who(g[0].pwBy);
      const ds = g.map(r => fmt(r.pwAt)).filter(Boolean).sort(); return ds.length ? (sd > 0 ? ds[0] : ds[ds.length - 1]) : "";
    };
    gs.sort((a, b) => {
      const x = val(a), y = val(b), ex = x === "", ey = y === "";
      if (ex !== ey) return ex ? 1 : -1;
      const c = typeof x === "number" ? x - y : String(x).localeCompare(String(y), "ko");
      return c * sd || mo(a) - mo(b);
    });
    return gs;
  }
  function list() {
    const L = document.getElementById("sc-list"); if (!L) return;
    const rows = recs.filter(match);
    const sel = document.getElementById("sc-sort"); if (sel) { const k = SORTS.findIndex(x => x[0] === sk && x[1] === sd); sel.value = k < 0 ? "x" : String(k); }
    if (!rows.length) { L.innerHTML = `<div class="mut" style="padding:28px;text-align:center">${recs.length ? "검색 결과가 없어요" : "아직 저장된 정보가 없어요. ＋ 추가 또는 엑셀 가져오기로 시작하세요"}</div>`; return; }
    const th = (k, l) => `<th data-k="${k}" class="${sk === k ? "on" : ""}">${l}<span class="ar">${sk === k ? (sd > 0 ? "▲" : "▼") : "⇅"}</span></th>`;
    const gl = (u, t) => `<a class="btn sc-b go" href="${H(href(u))}" target="_blank" rel="noopener noreferrer" title="${H(t || "사이트")} 바로가기">바로가기 ↗</a>`;
    const body = groups(rows).map(g => g.map((r, i) => {
      const grouped = !flat && g.length > 1, su = g.find(x => x.url)?.url || "";
      const site = i === 0 || flat ? `<td class="sc-site" style="--h:${hue(r.cat)}"${grouped ? ` rowspan="${g.length}"` : ""}><div class="sc-sn"><b>${H(r.name || r.url)}</b>${grouped ? `<span class="sc-cnt">계정 ${g.length}개</span>` : ""}${(grouped ? su : r.url) ? gl(grouped ? su : r.url, r.name) : ""}</div><span class="sc-tag">${H(r.cat || "기타")}</span></td>` : "";
      return `<tr data-i="${H(r.id)}" class="${i === 0 ? "gs" : ""}" style="--h:${hue(r.cat)}">${site}
      <td><span class="cp"><code>${H(r.user)}</code>${r.user ? `<button class="sc-b cp" data-cp="user" title="아이디 복사">복사</button>` : ""}${grouped && r.url && r.url !== su ? gl(r.url, r.name) : ""}</span></td>
      <td><span class="cp"><code>${shown.has(r.id) ? H(r.pw) : r.pw ? "••••••••" : ""}</code>${r.pw ? `<button class="sc-b eye" data-eye title="보기/숨기기">${shown.has(r.id) ? "숨김" : "보기"}</button><button class="sc-b cp" data-cp="pw" title="비밀번호 복사 (20초 뒤 클립보드 삭제)">복사</button>` : ""}</span></td>
      <td class="sc-who">${H(who(r.pwBy))}</td><td class="sc-dt">${H(fmt(r.pwAt))}</td>
      <td class="mut" style="max-width:240px;white-space:pre-wrap">${H(r.memo)}</td>
      <td class="ac"><button class="sc-b ed" data-ed>수정</button> <button class="sc-b rm" data-rm>삭제</button></td></tr>`;
    }).join("")).join("");
    L.innerHTML = `<table class="sc-t"><thead><tr>${th("name", "사이트")}${th("user", "아이디")}<th>비번</th>${th("by", "수정자")}${th("dt", "수정일자")}<th>비고</th><th></th></tr></thead><tbody>${body}</tbody></table>`;
    L.querySelectorAll("th[data-k]").forEach(t => t.onclick = () => { const k = t.dataset.k; if (sk === k) sd = -sd; else { sk = k; sd = 1; } list(); });
    L.querySelectorAll("tr[data-i]").forEach(tr => {
      const r = recs.find(x => x.id === tr.dataset.i);
      tr.querySelectorAll("[data-cp]").forEach(b => b.onclick = () => copy(r[b.dataset.cp], b.dataset.cp === "pw"));
      const eye = tr.querySelector("[data-eye]"); if (eye) eye.onclick = () => { shown.has(r.id) ? shown.delete(r.id) : shown.add(r.id); list(); };
      tr.querySelector("[data-ed]").onclick = () => editor(r);
      tr.querySelector("[data-rm]").onclick = () => remove(r);
    });
  }
  async function copy(v, wipe) {
    try { await navigator.clipboard.writeText(v); } catch (e) { return toast("복사하지 못했어요", true); }
    toast(wipe ? "비밀번호를 복사했어요 (20초 뒤 클립보드에서 지워요)" : "복사했어요");
    if (wipe) { clearTimeout(clipT); clipT = setTimeout(() => navigator.clipboard.writeText(" ").catch(() => {}), CLIP_MS); }
  }
  async function remove(r) {
    if (!confirm(`'${r.name || r.url || r.user}' 항목을 삭제할까요? 되돌릴 수 없어요.`)) return;
    const { error } = await sb.from("lookup").delete().eq("ns", NS).eq("k", r.id);
    if (error) return toast(error.message, true);
    recs = recs.filter(x => x.id !== r.id); chips(); list(); toast("삭제했어요");
  }
  function editor(r) {
    const o = r || { id: newId(), cat: cat || "", name: "", url: "", user: "", pw: "", memo: "" };
    const ov = document.createElement("div"); ov.className = "oc-ov sc-ov";
    ov.innerHTML = `<div class="sc-m"><h3>${r ? "정보 수정" : "정보 추가"}</h3>
      <label>분류<input id="e-cat" list="e-dl" value="${H(o.cat)}" placeholder="예: 쇼핑몰, 택배, 은행"><datalist id="e-dl">${cats().map(c => `<option value="${H(c)}">`).join("")}</datalist></label>
      <label>사이트 이름<input id="e-name" value="${H(o.name)}"></label><label>주소(URL)<input id="e-url" value="${H(o.url)}" placeholder="https://"></label>
      <label>아이디<input id="e-user" value="${H(o.user)}" autocomplete="off"></label><label>비밀번호<input id="e-pw" value="${H(o.pw)}" autocomplete="off"></label>
      <label>메모<textarea id="e-memo" rows="3">${H(o.memo)}</textarea></label>
      <div class="hnt">🔑 비밀번호를 바꾸면 수정자·수정일이 자동 기록돼요</div><div class="ft"><button class="btn" id="e-cancel">취소</button><button class="btn" id="e-save">저장</button></div></div>`;
    document.body.append(ov);
    const g = i => ov.querySelector("#" + i).value.trim();
    ov.querySelector("#e-cancel").onclick = () => ov.remove();
    ov.querySelector("#e-name").focus();
    ov.querySelector("#e-save").onclick = async () => {
      const n = { id: o.id, cat: g("e-cat"), name: g("e-name"), url: g("e-url"), user: g("e-user"), pw: ov.querySelector("#e-pw").value.replace(/\s+/g, ""), memo: ov.querySelector("#e-memo").value.trim(), ord: r ? r.ord : Math.max(0, ...recs.map(x => x.ord || 0)) + 1 };
      if (!n.name && !n.url) return toast("사이트 이름이나 주소를 입력해 주세요", true);
      const pwc = !r || n.pw !== o.pw; n.pwBy = pwc ? who(me) : o.pwBy; n.pwAt = pwc ? new Date().toISOString() : o.pwAt;
      try { await saveRec(n); } catch (e) { return toast(e.message, true); }
      recs = recs.filter(x => x.id !== n.id).concat(n); sortRecs();
      ov.remove(); chips(); list(); toast("저장했어요");
    };
  }
  async function changePw() {
    if (!isAdmin()) return toast("마스터 암호는 관리자만 변경할 수 있어요", true);
    const cur = prompt("현재 마스터 암호"); if (!cur) return;
    try { const k = await deriveKey(cur, unb64(meta[0])); if (await open(k, meta[1]) !== "ok") throw 0; } catch (e) { return toast("현재 암호가 맞지 않아요", true); }
    const n1 = prompt("새 마스터 암호 (10자 이상)"); if (!n1) return;
    if (n1.length < 10) return toast("10자 이상으로 만들어 주세요", true);
    if (prompt("새 마스터 암호 한 번 더") !== n1) return toast("두 암호가 달라요", true);
    try {
      toast("다시 암호화하는 중… 창을 닫지 마세요");
      const salt = crypto.getRandomValues(new Uint8Array(16)), k = await deriveKey(n1, salt), old = key; key = k;
      const rows = [{ ns: NS, k: "_meta", v: [b64(salt), await seal(k, "ok")] }];
      for (const r of recs) { const { id, ...b } = r; rows.push({ ns: NS, k: id, v: [await seal(k, b)] }); }
      const { error } = await sb.from("lookup").upsert(rows);
      if (error) { key = old; throw error; }
      meta = rows[0].v; toast("마스터 암호를 바꿨어요. 다른 사람에게 새 암호를 알려 주세요");
    } catch (e) { toast(e.message, true); }
  }

  // ---------- 엑셀 가져오기 ----------
  const GUESS = [["cat", /분류|구분|카테고리|종류/], ["by", /수정자|작성자/], ["dt", /수정일|일자/], ["url", /url|주소|링크|홈페이지|바로가기/i], ["name", /사이트|업체|이름|서비스|명칭|제목/], ["user", /아이디|id|계정|로그인|user/i], ["pw", /비밀번호|비번|패스워드|pw|pass/i], ["memo", /메모|비고|참고|설명/]];
  const T = v => String(v ?? "").trim();
  const toDate = v => {
    if (typeof v === "number" && v > 20000 && v < 80000) return new Date(Math.round((v - 25569) * 86400000)).toISOString().slice(0, 10);
    const m = String(v ?? "").match(/(\d{4})[-./](\d{1,2})[-./](\d{1,2})/);
    return m ? `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}` : "";
  };
  const isUrl = t => /^(https?:\/\/|www\.)\S+$/i.test(t) || /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(t);
  async function importXlsx(file) {
    try {
      if (!isAdmin()) return toast("엑셀 가져오기는 관리자만 할 수 있어요", true);
      let buf = await file.arrayBuffer();
      if (window.OfficeCrypto && OfficeCrypto.isEncrypted(buf)) {
        const pw = prompt("엑셀 파일 비밀번호를 입력해 주세요 (저장되지 않아요)"); if (pw == null) return;
        buf = await OfficeCrypto.decrypt(buf, pw);
      }
      const wb = XLSX.read(new Uint8Array(buf), { type: "array" });
      const add = []; let ord = 0, merged = 0;
      for (const sn of wb.SheetNames) {
        const ws = wb.Sheets[sn]; if (!ws["!ref"]) continue;
        const r0 = XLSX.utils.decode_range(ws["!ref"]).s.r, merges = ws["!merges"] || [];
        const rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: "" });
        if (rows.length < 2) continue;
        const head = rows[0].map(h => T(h)), map = {};
        head.forEach((h, i) => { for (const [f, re] of GUESS) if (!(f in map) && re.test(h)) { map[f] = i; break; } });
        const used = new Set(Object.values(map));
        const inM = (r, c) => merges.find(m => r >= m.s.r && r <= m.e.r && c >= m.s.c && c <= m.e.c);
        for (let i = 1; i < rows.length; i++) {
          const row = rows[i]; if (!row.some(c => T(c))) continue;
          const r = r0 + i, raw = f => f in map ? row[map[f]] : "";
          const fill = f => { if (!(f in map)) return { v: "", first: true }; const m = inM(r, map[f]); return m ? { v: (rows[m.s.r - r0] || [])[m.s.c], first: r === m.s.r } : { v: row[map[f]], first: true }; };
          const nm = fill("name"), lines = T(nm.v).split(/\r?\n/);
          const name = T(lines[0]), extra = nm.first ? T(lines.slice(1).join(" ")) : "";
          let user = T(raw("user")), pw = T(raw("pw")).replace(/\s+/g, ""), memo = T(raw("memo"));
          const bd = "user" in map && merges.find(m => m.s.r === r && m.e.r === r && m.s.c === map.user && m.e.c - m.s.c >= 2);
          if (bd) { memo = [user, memo].filter(Boolean).join(" / "); user = ""; pw = ""; merged++; }
          const ul = T(fill("url").v).split(/\r?\n/).map(T).filter(Boolean)[0] || "", tok = ul.split(/\s+/)[0];
          let url = ""; if (ul) { if (isUrl(tok) && ul === tok) url = tok; else if (isUrl(tok)) url = tok; else memo = [memo, ul].filter(Boolean).join(" / "); }
          const rest = head.map((h, k) => used.has(k) || !T(row[k]) ? "" : `${h || "열" + (k + 1)}: ${T(row[k])}`).filter(Boolean);
          const o = { id: newId(), cat: ("cat" in map ? T(raw("cat")) : "") || sn, name, url, user, pw, pwBy: T(raw("by")), pwAt: toDate(raw("dt")), memo: [extra, memo].concat(rest).filter(Boolean).join(" / "), ord: ++ord };
          if (o.name || o.url || o.user || o.pw) add.push(o);
        }
      }
      if (!add.length) return toast("가져올 행을 찾지 못했어요", true);
      if (!confirm(`${add.length}개 항목을 가져옵니다.\n\n⚠ 기존 항목 ${recs.length}개는 모두 삭제되고 이 파일 내용으로 바뀝니다. (마스터 암호는 그대로 유지)\n계속할까요?`)) return;
      toast("암호화하는 중… 창을 닫지 마세요");
      const out = []; for (const r of add) { const { id, ...b } = r; out.push({ ns: NS, k: id, v: [await seal(key, b)] }); }
      const del = await sb.from("lookup").delete().eq("ns", NS).neq("k", "_meta"); if (del.error) throw del.error;
      for (let p = 0; p < out.length; p += 100) { const { error } = await sb.from("lookup").upsert(out.slice(p, p + 100)); if (error) throw error; }
      recs = add; sortRecs(); shown = new Set(); cat = ""; q = "";
      draw(); toast(`${add.length}개를 가져왔어요. 원본 엑셀 파일은 안전한 곳에 보관하거나 삭제하세요`);
    } catch (e) { toast(e.message || "가져오지 못했어요", true); }
  }
})();
