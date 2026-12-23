// =====================================================================
// 업무 유틸리티 > 샘플 현황  (#/util/sample)
//  - 신규 진행 예정 상품의 샘플 일정·내용을 한눈에. 전 직원 공통 목록 (테이블 sample_items)
//  - 보기: 일정순 목록(기본) / 단계 보드 / 표(바로 수정).   단계 목록은 ⚙ 에서 수정 (lookup ns "sample/stages", 마지막 단계 = 완료)
//  - 담당자 여러 명 · 캡처 이미지 Ctrl+V 붙여넣기 (저장소 sample-files, 자동 축소)
//  - 재요청: 입고완료 후 같은 상품을 다시 요청하면 2차·3차…로 쌓이고, 이전 차수는 이력으로 보관 (사유: 보완/추가/색상·사양/불량/KC인증용/기타)
//  - 일정·단계·담당자가 바뀌면 담당자에게 알림 (테이블 sample_notes) + 도착 3일 전/당일/지연 알림. 팝업은 3시간마다 한 번.
// index.html 의 sched.js 아래에 <script src="sample.js"></script>
// =====================================================================
(() => {
  "use strict";
  const ROUTE = "util/sample", NS = "sample/stages", BK = "sample-files", SNZ = 3 * 3600e3, SK = "sample.snooze", VK = "sample.view";
  const pad = n => String(n).padStart(2, "0");
  const H = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const say = (m, bad) => { try { toast(m, bad); setTimeout(() => toast(""), 2600); } catch (e) {} };
  const dstr = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const dd = s => Math.round((new Date(s + "T00:00") - new Date(dstr(new Date()) + "T00:00")) / 864e5);
  const md = s => s ? `${+s.slice(5, 7)}/${+s.slice(8, 10)}(${"일월화수목금토"[new Date(s + "T00:00").getDay()]})` : "미정";
  const mdS = s => s ? `${+s.slice(5, 7)}/${+s.slice(8, 10)}` : "미정";
  const addD = (s, n) => { const d = new Date((s || dstr(new Date())) + "T00:00"); d.setDate(d.getDate() + n); return dstr(d); };
  const S = { uid: null, me: "", users: [], items: [], stages: ["입고전", "입고완료"], loaded: false, view: localStorage.getItem(VK) || "A", f: "act", q: "", urls: new Map(), notes: [], open: {} };
  const last = () => S.stages[S.stages.length - 1], isDone = i => i.stage === last();
  const nm = id => (S.users.find(u => u.id === id) || { name: "(알 수 없음)" }).name;
  const root = () => document.getElementById("sp-root"), active = () => location.hash.startsWith("#/" + ROUTE);
  const layer = () => { let l = document.getElementById("sp-layer"); if (!l) { l = document.createElement("div"); l.id = "sp-layer"; document.body.appendChild(l); } return l; };
  const modal = (html, cls = "") => { const m = document.createElement("div"); m.className = "sp-mo"; m.innerHTML = `<div class="sp-card ${cls}">${html}</div>`; layer().appendChild(m); m.addEventListener("mousedown", e => { m._d = e.target === m; }); m.addEventListener("click", e => { if (e.target === m && m._d) m.remove(); }); return m; };

  const css = document.createElement("style");
  css.textContent = `
#sp-root{--l:var(--line,#e5e7eb);--m:var(--mut,#6b7280);--c:var(--card,#fff);--p:var(--pri,#4f46e5);--p2:var(--pri2,#eef0ff)}
.sp-btn{border:1px solid var(--line,#e5e7eb);background:var(--card,#fff);color:var(--tx,#16181d);border-radius:8px;padding:6px 12px;font-size:13.5px;cursor:pointer;white-space:nowrap;font-family:inherit;display:inline-flex;align-items:center;gap:4px;text-decoration:none}
.sp-btn:hover{border-color:var(--pri,#4f46e5)}.sp-btn.p{background:var(--pri,#4f46e5);border-color:var(--pri,#4f46e5);color:#fff;font-weight:700}.sp-btn.s{padding:2px 8px;font-size:12px;border-radius:7px}.sp-btn.d{color:var(--err,#dc2626)}.sp-btn:disabled{opacity:.5;cursor:default}
#sp-root .bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:12px}#sp-root .bar .sp{flex:1}
.sp-seg{display:inline-flex;border:1px solid var(--line,#e5e7eb);border-radius:9px;overflow:hidden}.sp-seg button{border:0;background:var(--card,#fff);padding:6px 12px;font-size:13px;cursor:pointer;color:var(--mut,#6b7280);font-family:inherit}.sp-seg button.on{background:var(--pri,#4f46e5);color:#fff;font-weight:700}
.sp-sum{display:flex;gap:10px;margin-bottom:12px;flex-wrap:wrap}.sp-sum div{flex:1;min-width:110px;background:var(--card,#fff);border:1px solid var(--line,#e5e7eb);border-radius:12px;padding:9px 14px;color:var(--mut,#6b7280);font-size:13px}.sp-sum b{display:block;font-size:22px;color:var(--tx,#16181d)}
.sp-chips{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:10px}.sp-chip{border:1px solid var(--line,#e5e7eb);background:var(--card,#fff);border-radius:99px;padding:3px 12px;font-size:13px;cursor:pointer;font-family:inherit;color:var(--tx,#16181d)}.sp-chip.on{background:var(--pri2,#eef0ff);border-color:var(--pri,#4f46e5);color:var(--pri,#4f46e5);font-weight:700}
.sp-q{border:1px solid var(--line,#e5e7eb);border-radius:99px;padding:5px 14px;margin-left:auto;background:var(--card,#fff);color:var(--tx,#16181d);font-family:inherit;min-width:180px}
.sp-st{display:inline-block;border-radius:99px;padding:2px 10px;font-size:12px;font-weight:700;white-space:nowrap}.sp-st.f{background:#fef3c7;color:#92400e}.sp-st.m{background:#dbeafe;color:#1e40af}.sp-st.l{background:#dcfce7;color:#166534}
.sp-dd{font-weight:800;min-width:62px;text-align:center;border-radius:8px;padding:3px 6px;font-size:13px;display:inline-block;white-space:nowrap}.sp-dd.late{background:#fee2e2;color:#dc2626}.sp-dd.soon{background:#fef3c7;color:#b45309}.sp-dd.ok{background:#f3f4f6;color:#374151}.sp-dd.dn{background:#dcfce7;color:#16a34a}
.sp-grp{margin:16px 0 7px;font-weight:800;display:flex;gap:8px;align-items:baseline}.sp-grp small{color:var(--mut,#6b7280);font-weight:500}
.sp-lh,.sp-row{display:grid;grid-template-columns:minmax(230px,1fr) 92px 170px 175px 150px;gap:12px;align-items:center}
.sp-lh{padding:6px 14px;font-size:12px;font-weight:700;color:var(--mut,#6b7280);border-bottom:1px solid var(--line,#e5e7eb);margin-bottom:6px}
.sp-itm{background:var(--card,#fff);border:1px solid var(--line,#e5e7eb);border-radius:12px;margin-bottom:6px;overflow:hidden}.sp-itm:hover{border-color:var(--pri,#4f46e5)}.sp-itm.sky,.sp-cd.sky{background:#e0f2fe;border-color:#bae6fd;color:#16181d}.sp-tb tr.sky td{background:#e0f2fe;color:#16181d}
.sp-row{padding:8px 14px;cursor:pointer}.sp-pn{display:flex;gap:10px;align-items:center;min-width:0}.sp-im2{width:46px;height:46px;border-radius:8px;flex:none;background:#e5e7eb center/cover;display:grid;place-items:center;font-size:20px;border:1px solid rgba(0,0,0,.1)}
.sp-row .n{min-width:0;font-weight:700}.sp-row .n b{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.sp-row .n small{display:block;color:var(--mut,#6b7280);font-weight:400;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.sp-row .n small a{color:var(--pri,#4f46e5)}.sp-act{display:flex;gap:4px;justify-content:flex-end}
.sp-rd{display:inline-block;background:#fef3c7;color:#92400e;border-radius:6px;font-size:11px;font-weight:800;padding:1px 7px;margin-left:6px}.sp-btn.w{border-color:#f59e0b;color:#b45309;background:#fffbeb}
.sp-hist{border-top:1px dashed var(--line,#e5e7eb);padding:8px 14px 10px 70px;background:rgba(0,0,0,.03);font-size:13px}.sp-hist div{display:grid;grid-template-columns:44px 1fr 92px 128px;gap:10px;padding:3px 0}.sp-hist b{color:var(--pri,#4f46e5)}
.sp-rh{margin:6px 0 4px 6px;padding-left:16px;border-left:2px solid #c7d2fe}.sp-rh>div{background:var(--bg,#f9fafb);border:1px solid var(--line,#e5e7eb);border-radius:10px;padding:8px 10px;margin-bottom:8px;font-size:13px}.sp-rh h5{margin:0 0 2px;font-size:13px}.sp-rh .th{display:flex;gap:4px;margin-top:5px}.sp-rh .th i{width:40px;height:40px;border-radius:6px;background:#e5e7eb center/cover;cursor:zoom-in}
.sp-rs{display:flex;gap:6px;flex-wrap:wrap}.sp-rs button{border:1px solid var(--line,#e5e7eb);background:var(--card,#fff);border-radius:99px;padding:4px 12px;font-size:13px;font-family:inherit;color:var(--tx,#16181d)}.sp-rs button.on{background:var(--pri,#4f46e5);border-color:var(--pri,#4f46e5);color:#fff;font-weight:700}
@media(max-width:860px){.sp-lh{display:none}.sp-row{grid-template-columns:1fr 1fr}}
.sp-who{display:inline-flex;align-items:center;gap:4px;font-size:13px;min-width:70px;flex-wrap:wrap}.sp-av{width:22px;height:22px;border-radius:50%;background:var(--pri2,#eef0ff);color:var(--pri,#4f46e5);font-size:11px;font-weight:800;display:inline-grid;place-items:center;flex:none}
.sp-date{color:var(--mut,#6b7280);font-size:13px;min-width:78px;text-align:right}.sp-chg{background:#fff7ed;color:#c2410c;border-radius:6px;font-size:11px;font-weight:700;padding:1px 6px;margin-left:6px}
.sp-th{display:flex;gap:3px}.sp-th i{width:34px;height:34px;border-radius:6px;background:#eee center/cover;border:1px solid var(--line,#e5e7eb);display:block}.sp-th em{font-style:normal;font-size:12px;color:var(--mut,#6b7280);align-self:center}
.sp-board{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(230px,1fr);gap:10px;overflow:auto;padding-bottom:8px}.sp-col{background:var(--bg,#f1f2f8);border:1px solid var(--line,#e5e7eb);border-radius:12px;padding:8px;min-height:240px}.sp-col h3{margin:4px 6px 8px;font-size:13px;display:flex;justify-content:space-between}
.sp-cd{background:var(--card,#fff);border:1px solid var(--line,#e5e7eb);border-radius:10px;padding:10px;margin-bottom:8px}.sp-cd b{cursor:pointer;display:block;margin-bottom:3px}.sp-cd .m{display:flex;justify-content:space-between;align-items:center;margin-top:6px;font-size:12px;color:var(--mut,#6b7280);gap:6px}.sp-cd .mv{display:flex;gap:4px;margin-top:8px}.sp-cd .mv button{flex:1}
.sp-tb{width:100%;border-collapse:collapse;background:var(--card,#fff);border:1px solid var(--line,#e5e7eb);border-radius:12px;overflow:hidden}.sp-tb th,.sp-tb td{padding:6px 9px;border-bottom:1px solid var(--line,#e5e7eb);text-align:left;vertical-align:middle}.sp-tb th{background:var(--bg,#f9fafb);font-size:12px;color:var(--mut,#6b7280)}
.sp-tb input,.sp-tb select{border:1px solid transparent;background:transparent;border-radius:7px;padding:4px 6px;width:100%;color:var(--tx,#16181d);font-family:inherit;font-size:13.5px}.sp-tb input:hover,.sp-tb select:hover{border-color:var(--line,#e5e7eb)}.sp-tb input:focus,.sp-tb select:focus{outline:2px solid var(--pri,#4f46e5);background:var(--card,#fff)}
.sp-empty{padding:40px;text-align:center;color:var(--mut,#6b7280)}
.sp-mo{position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:300;display:grid;place-items:center;padding:12px}.sp-card{background:var(--card,#fff);color:var(--tx,#16181d);border-radius:16px;padding:20px;width:min(520px,96vw);max-height:92vh;overflow:auto}.sp-card h2{margin:0 0 12px;font-size:17px}
.sp-f{display:grid;gap:4px;margin-bottom:11px}.sp-f>label{font-size:12px;color:var(--mut,#6b7280);font-weight:700}.sp-f input,.sp-f select,.sp-f textarea{border:1px solid var(--line,#e5e7eb);border-radius:9px;padding:8px 10px;width:100%;background:var(--card,#fff);color:var(--tx,#16181d);font-family:inherit;font-size:14px}
.sp-own{display:flex;gap:6px;flex-wrap:wrap}.sp-own button{border:1px solid var(--line,#e5e7eb);background:var(--card,#fff);border-radius:99px;padding:3px 12px;cursor:pointer;font-family:inherit;color:var(--tx,#16181d);font-size:13px}.sp-own button.on{background:var(--pri,#4f46e5);border-color:var(--pri,#4f46e5);color:#fff;font-weight:700}
.sp-drop{border:2px dashed var(--line,#d1d5db);border-radius:10px;padding:10px;text-align:center;color:var(--mut,#6b7280);font-size:13px}.sp-drop.hv{border-color:var(--pri,#4f46e5);background:var(--pri2,#eef0ff)}
.sp-imgs{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}.sp-im{position:relative;width:84px;height:84px;border-radius:8px;border:1px solid var(--line,#e5e7eb);background:#eee center/cover;cursor:zoom-in}.sp-im button{position:absolute;top:-6px;right:-6px;width:20px;height:20px;border-radius:50%;border:0;background:#dc2626;color:#fff;cursor:pointer;font-size:11px;line-height:1}
.sp-card.sp-wide{width:min(980px,97vw);padding:0;overflow:hidden}.sp-two{display:grid;grid-template-columns:1fr 340px;height:min(720px,92vh)}.sp-lf{padding:18px 22px 0;overflow:auto;display:flex;flex-direction:column;min-height:0}.sp-lf>.sp-ft{position:sticky;bottom:0;margin:auto -22px 0;padding:12px 22px;background:var(--card,#fff);border-top:1px solid var(--line,#e5e7eb)}.sp-fl{font-size:12px;color:var(--mut,#6b7280);margin-left:auto}.sp-lf>.sp-ft .l{margin-right:0}.sp-rt{min-height:0;background:var(--bg,#f8f9fc);border-left:1px solid var(--line,#e5e7eb);padding:20px 16px;overflow:auto;max-height:92vh}.sp-rt h3{margin:0 0 2px;font-size:15px}.sp-rt>p{margin:0 0 10px;color:var(--mut,#6b7280);font-size:12px}
.sp-rec{border:1px solid #c7d2fe;border-radius:12px;background:var(--pri2,#fafaff);padding:10px 12px;margin-bottom:12px}.sp-rec>label{display:flex;justify-content:space-between;font-size:13px;font-weight:800;color:var(--pri,#4f46e5);margin-bottom:6px}.sp-rec>label small{font-weight:600;color:var(--mut,#6b7280)}.sp-rec textarea{width:100%;min-height:150px;border:1px solid #c7d2fe;border-radius:9px;padding:9px 11px;background:var(--card,#fff);color:var(--tx,#16181d);resize:vertical;line-height:1.6;font-family:inherit;font-size:14px}.sp-rec .h{font-size:12px;color:var(--mut,#6b7280);margin-top:5px}
.sp-lg{display:grid;grid-template-columns:62px 1fr;gap:8px;padding:7px 0;border-top:1px dashed var(--line,#e5e7eb);font-size:12.5px}.sp-lg:first-of-type{border-top:0}.sp-lg time{color:var(--mut,#6b7280);font-size:11.5px;line-height:1.4}.sp-lg time b{display:block;color:var(--tx,#16181d);font-size:12px}.sp-tg{display:inline-block;border-radius:5px;font-size:11px;font-weight:800;padding:0 6px;margin-right:4px;background:#e5e7eb;color:#374151}.sp-tg.c{background:#dbeafe;color:#1d4ed8}.sp-tg.m{background:#dbeafe;color:#1d4ed8}.sp-tg.o{background:#fce7f3;color:#be185d}.sp-tg.s{background:#fef3c7;color:#92400e}.sp-lg q{display:block;margin-top:3px;background:rgba(0,0,0,.04);border-left:3px solid #c7d2fe;padding:3px 8px;border-radius:0 6px 6px 0;quotes:none;white-space:pre-wrap}
#sp-hv{position:fixed;z-index:400;width:360px;max-height:70vh;overflow:auto;background:var(--card,#fff);color:var(--tx,#16181d);border:1px solid #c7d2fe;border-radius:12px;box-shadow:0 10px 30px rgba(17,24,39,.18);padding:10px 12px;display:none;pointer-events:none}#sp-hv h5{margin:0 0 6px;font-size:13px;display:flex;justify-content:space-between;gap:8px}#sp-hv h5 span{color:var(--mut,#6b7280);font-weight:600}
.sp-tabs{display:flex;gap:4px;border-bottom:2px solid var(--line,#e5e7eb);margin-bottom:14px}.sp-tabs button{border:0;border-radius:0;box-shadow:none;background:none;padding:8px 16px;font-weight:700;color:var(--mut,#6b7280);border-bottom:3px solid transparent;margin-bottom:-2px;font-family:inherit;font-size:14px;cursor:pointer}.sp-tabs button.on{color:var(--pri,#4f46e5);border-color:var(--pri,#4f46e5)}.sp-tabs button:disabled{opacity:.45;cursor:not-allowed}.sp-tabs i{font-style:normal;background:var(--pri2,#eef2ff);color:var(--pri,#4f46e5);border-radius:99px;font-size:11px;padding:0 7px;margin-left:5px}
.sp-p{display:none}.sp-p.on{display:block}.sp-cbox{border:1px solid #c7d2fe;border-radius:12px;background:var(--pri2,#fafaff);padding:12px}.sp-cbox>label{display:block;font-size:13px;font-weight:800;color:var(--pri,#4f46e5);margin-bottom:6px}.sp-cbox textarea{width:100%;min-height:130px;border:1px solid #c7d2fe;border-radius:9px;padding:9px 11px;background:var(--card,#fff);color:var(--tx,#16181d);resize:vertical;line-height:1.6;font-family:inherit;font-size:14px}.sp-cbox .r{display:flex;align-items:center;gap:8px;margin-top:8px}.sp-cbox .r small{color:var(--mut,#6b7280);flex:1}.sp-hn{color:var(--mut,#6b7280);font-size:12.5px;margin:10px 2px}
.sp-cc{display:inline-block;margin-left:6px;font-size:11px;font-weight:700;color:var(--pri,#4f46e5);background:var(--pri2,#eef2ff);border-radius:99px;padding:0 7px}.sp-ed{color:var(--mut,#6b7280);font-size:11px;margin-left:4px}.sp-ca{display:inline-flex;gap:2px;margin-left:6px}.sp-ca button{border:0!important;background:none!important;box-shadow:none!important;min-height:0!important;line-height:1.4;color:var(--mut,#6b7280);font-size:11.5px;padding:0 4px;border-radius:5px;cursor:pointer;font-family:inherit}.sp-ca button:hover{background:rgba(0,0,0,.07)}.sp-ca button.x{color:#dc2626}.sp-ce{margin-top:4px}.sp-ce textarea{width:100%;min-height:70px;border:1px solid #93c5fd;border-radius:8px;padding:6px 8px;background:var(--card,#fff);color:var(--tx,#16181d);font-family:inherit}.sp-ce div{display:flex;gap:6px;justify-content:flex-end;margin-top:4px}
@media(max-width:820px){.sp-two{grid-template-columns:1fr;overflow:auto;height:auto;max-height:94vh}.sp-rt{border-left:0;border-top:1px solid var(--line,#e5e7eb);max-height:none}.sp-lf{max-height:none}}
.sp-log{font-size:12px;color:var(--mut,#6b7280);background:var(--bg,#f9fafb);border-radius:9px;padding:8px 10px;margin:8px 0;max-height:110px;overflow:auto}
.sp-ft{display:flex;gap:8px;justify-content:flex-end;margin-top:6px;align-items:center}.sp-ft .l{margin-right:auto}
.sp-nt{border-bottom:1px solid var(--line,#e5e7eb);padding:8px 0;font-size:13.5px}.sp-nt.un{font-weight:700}.sp-nt small{color:var(--mut,#6b7280);font-weight:400;display:block}
.sp-sr{display:flex;gap:6px;margin-bottom:6px}.sp-sr input{flex:1;border:1px solid var(--line,#e5e7eb);border-radius:8px;padding:6px 10px;background:var(--card,#fff);color:var(--tx,#16181d);font-family:inherit}
.sp-lb{position:fixed;inset:0;background:rgba(0,0,0,.85);z-index:500;display:grid;place-items:center;cursor:zoom-out}.sp-lb img{max-width:94vw;max-height:94vh;border-radius:8px}
.sp-bd{display:inline-block;min-width:18px;text-align:center;border-radius:99px;background:#dc2626;color:#fff;font-size:11px;font-weight:800;padding:0 6px}
`;
  document.head.appendChild(css);

  // ---------- 데이터 ----------
  async function ensureUid() { if (S.uid) return S.uid; const { data } = await sb.auth.getSession(); S.uid = data && data.session ? data.session.user.id : null; return S.uid; }
  async function loadBase() {
    if (!S.users.length) { const { data } = await sb.from("stock_alert_users").select("user_id,name"); S.users = (data || []).map(u => ({ id: u.user_id, name: u.name })).sort((a, b) => a.name.localeCompare(b.name, "ko")); S.me = nm(S.uid); }
    const { data: st } = await sb.from("lookup").select("v").eq("ns", NS).eq("k", "list").maybeSingle();
    if (st && Array.isArray(st.v) && st.v.length > 1) S.stages = st.v; else if (!st) await sb.from("lookup").upsert({ ns: NS, k: "list", v: S.stages });
  }
  async function loadItems() {
    const { data, error } = await sb.from("sample_items").select("*").order("eta", { ascending: true, nullsFirst: false }); if (error) throw error;
    S.items = data || []; S.loaded = true;
    { const { data: cc } = await sb.from("sample_comments").select("*").order("created_at", { ascending: false }); S.cm = {}; (cc || []).forEach(c => (S.cm[c.item_id] = S.cm[c.item_id] || []).push(c)); }
    const { data: nn } = await sb.from("sample_notes").select("*").order("created_at", { ascending: false }).limit(40); S.notes = nn || [];
    signed(S.items.flatMap(i => [...(i.files || []).slice(0, 3), ...(i.rounds || []).map(r => (r.files || [])[0])].filter(Boolean).map(f => f.path)));
  }
  async function signed(paths) {
    const need = paths.filter(p => { const c = S.urls.get(p); return !c || c.exp < Date.now(); }); if (!need.length) return;
    const { data } = await sb.storage.from(BK).createSignedUrls(need, 3600);
    (data || []).forEach(x => { if (x.signedUrl) S.urls.set(x.path, { url: x.signedUrl, exp: Date.now() + 3300e3 }); }); if (root()) draw();
  }
  const urlFor = p => (S.urls.get(p) || {}).url || "";
  async function shrink(file) {   // 캡처 이미지는 긴 변 1600px 이하 JPEG 로 줄여 저장 (용량 절약)
    if (!/^image\/(png|jpe?g|webp|bmp)$/.test(file.type)) return file;
    const url = URL.createObjectURL(file); try {
      const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = url; });
      const k = Math.min(1, 1600 / Math.max(img.width, img.height)), c = document.createElement("canvas"); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
      const b = await new Promise(r => c.toBlob(r, "image/jpeg", 0.85)); return b && b.size < file.size ? new File([b], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" }) : file;
    } catch (e) { return file; } finally { URL.revokeObjectURL(url); }
  }

  // ---------- 저장 (변경 내용 기록 + 담당자 알림) ----------
  async function commit(old, neu, newFiles) {
    const msgs = [];
    if (!old) msgs.push("새 샘플 등록");
    else {
      if ((old.eta || "") !== (neu.eta || "")) msgs.push(`도착예정 ${mdS(old.eta)} → ${mdS(neu.eta)}`);
      if (old.stage !== neu.stage) msgs.push(`단계 ${old.stage} → ${neu.stage}`);
      if (old.name !== neu.name) msgs.push(`이름 변경`);
      const ad = neu.owners.filter(o => !old.owners.includes(o)), rm = old.owners.filter(o => !neu.owners.includes(o));
      if (ad.length) msgs.push(`담당 추가: ${ad.map(nm).join(", ")}`); if (rm.length) msgs.push(`담당 제외: ${rm.map(nm).join(", ")}`);
      if ((old.files || []).length !== (neu.files || []).length) msgs.push("이미지 변경");
    }
    if (!msgs.length) return false;
    const now = new Date(), stamp = `${now.getMonth() + 1}/${now.getDate()} ${hm(now)}`, log = [...msgs.map(x => `${stamp} ${S.me}: ${x}`), ...((old && old.log) || [])].slice(0, 80);
    const etaCh = old && (old.eta || "") !== (neu.eta || "");
    const row = { ...neu, log, changed: etaCh ? true : !!(old && old.changed), updated_at: now.toISOString() };
    let id = old && old.id;
    if (old) { const { error } = await sb.from("sample_items").update(row).eq("id", id); if (error) throw error; }
    else { const { data, error } = await sb.from("sample_items").insert(row).select("id").single(); if (error) throw error; id = data.id; }
    const to = [...new Set([...(neu.owners || []), ...((old && old.owners) || [])])].filter(u => u !== S.uid);
    if (to.length) await sb.from("sample_notes").insert(to.map(u => ({ user_id: u, item_id: id, text: `[${neu.name}] ${msgs.join(", ")}`, by_name: S.me })));
    return true;
  }
  const mutate = async (it, patch) => { try { const ok = await commit(it, { name: it.name, stage: it.stage, eta: it.eta, owners: it.owners, memo: it.memo, files: it.files, ...patch }); if (ok) say(`저장했어요${(it.owners.length ? " · 담당자에게 알림이 전달됩니다" : "")}`); await refresh(); } catch (e) { say("저장 실패: " + (e.message || e), true); } };

  // ---------- 화면 ----------
  const stCls = s => { const k = S.stages.indexOf(s); return k === S.stages.length - 1 ? "l" : k <= 0 ? "f" : "m"; };
  const ddb = i => { if (isDone(i)) return `<span class="sp-dd dn">${H(i.stage)}</span>`; if (!i.eta) return `<span class="sp-dd ok">일정 미정</span>`; const k = dd(i.eta); return k < 0 ? `<span class="sp-dd late">D+${-k} 지연</span>` : k === 0 ? `<span class="sp-dd soon">오늘</span>` : `<span class="sp-dd ${k <= 3 ? "soon" : "ok"}">D-${k}</span>`; };
  const who = i => `<span class="sp-who">${(i.owners || []).length ? `<span>${H(i.owners.map(nm).join(", "))}</span>` : `<span style="color:var(--mut,#6b7280)">담당 미정</span>`}</span>`;
  const recent = i => i.changed && Date.now() - new Date(i.updated_at) < 3 * 864e5 ? `<span class="sp-chg">일정 변경됨</span>` : "";
  const thumbs = i => { const f = i.files || []; return f.length ? `<span class="sp-th">${f.slice(0, 3).map(x => `<i style="background-image:url('${H(urlFor(x.path))}')"></i>`).join("")}${f.length > 3 ? `<em>+${f.length - 3}</em>` : ""}</span>` : ""; };
  const nextBtn = i => { const k = S.stages.indexOf(i.stage); return k >= 0 && k < S.stages.length - 1 ? `<button class="sp-btn s" data-a="next" data-id="${i.id}" title="다음 단계(${H(S.stages[k + 1])})로">${H(S.stages[k + 1])} ✓</button>` : ""; };
  function filt() {
    const q = S.q.trim().toLowerCase();
    return S.items.filter(i => (S.f === "all" || (S.f === "act" && !isDone(i)) || (S.f === "me" && (i.owners || []).includes(S.uid) && !isDone(i)) || (S.f === "wk" && !isDone(i) && i.eta && dd(i.eta) >= 0 && dd(i.eta) <= 7) || (S.f === "late" && !isDone(i) && i.eta && dd(i.eta) < 0) || (S.f === "done" && isDone(i))) && (!q || (i.name + " " + cmOf(i).map(c => c.text).join(" ") + " " + (i.owners || []).map(nm).join(" ")).toLowerCase().includes(q)));
  }
  const isSky = i => !/^(스플리|모락)/.test((i.name || "").trim());   // 스플리·모락으로 시작하지 않는 상품은 하늘색 행
  const rdb = i => (i.round || 1) > 1 ? `<span class="sp-rd">${i.round}차 재요청</span>` : "";
  const img0 = i => { const f = (i.files || [])[0] || (i.rounds || []).slice().reverse().map(r => (r.files || [])[0]).find(Boolean); return f ? `<span class="sp-im2" style="background-image:url('${H(urlFor(f.path))}')"></span>` : `<span class="sp-im2">🧪</span>`; };
  const hm = d => String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  const cmOf = i => (S.cm || {})[i.id] || [], ce = { e: null, d: null };
  const ccb = i => cmOf(i).length ? `<span class="sp-cc">💬 ${cmOf(i).length}</span>` : "";
  const entries = i => {
    const now = new Date(), out = (i.log || []).map(s => { const m = /^(\d+)\/(\d+)(?: (\d\d):(\d\d))? ([^:\n]+): ([^\n]*)(?:\n([\s\S]*))?$/.exec(s); if (!m) return { ts: 0, raw: s };
      let ts = new Date(now.getFullYear(), +m[1] - 1, +m[2], +(m[3] || 0), +(m[4] || 0)); if (ts - now > 864e5) ts = new Date(now.getFullYear() - 1, +m[1] - 1, +m[2], +(m[3] || 0), +(m[4] || 0));
      return { ts: +ts, d: `${m[1]}/${m[2]}`, t: m[3] ? `${m[3]}:${m[4]}` : "", u: m[5], x: m[6], q: m[7] }; });
    cmOf(i).forEach(c => { const d = new Date(c.created_at); out.push({ ts: +d, c, d: `${d.getMonth() + 1}/${d.getDate()}`, t: hm(d) }); });
    return out.sort((a, b) => b.ts - a.ts);
  };
  const cmLine = (e, own) => { const c = e.c, mine = own && c.user_id && c.user_id === S.uid, ed = ce.e === c.id, ask = ce.d === c.id, et = c.edited_at ? new Date(c.edited_at) : null;
    const head = `<span class="sp-tg c">코멘트</span><b>${H(c.user_name)}</b>${et ? `<span class="sp-ed">· 수정됨 ${hm(et)}</span>` : ""}${mine && !ed ? `<span class="sp-ca">${ask ? `<button class="x" data-cx="dy" data-id="${c.id}">정말 삭제</button><button data-cx="dn">취소</button>` : `<button data-cx="ed" data-id="${c.id}">✎ 수정</button><button class="x" data-cx="dl" data-id="${c.id}">🗑 삭제</button>`}</span>` : ""}`;
    const body = ed ? `<div class="sp-ce"><textarea class="ce-t">${H(c.text)}</textarea><div><button class="sp-btn s" data-cx="ec">취소</button><button class="sp-btn s p" data-cx="es" data-id="${c.id}">수정 저장</button></div></div>` : `<q>${H(c.text)}</q>`;
    return `<div class="sp-lg"><time><b>${e.t}</b>${e.d}</time><div>${head}${body}${c.migrated ? `<div class="sp-ed" style="margin-top:2px">※ 기존 「내용 기록」에서 옮겨온 코멘트</div>` : ""}</div></div>`; };
  const entHtml = (i, own) => entries(i).map(e => { if (e.raw !== undefined) return `<div class="sp-lg"><time></time><div>${H(e.raw)}</div></div>`; if (e.c) return cmLine(e, own);
    const k = /^(내용|메모)/.test(e.x) ? ["m", "내용"] : /^\d+차 재요청/.test(e.x) ? ["s", "재요청"] : /^담당/.test(e.x) ? ["o", "담당"] : ["s", "일정·단계"];
    return `<div class="sp-lg"><time><b>${e.t}</b>${e.d}</time><div><span class="sp-tg ${k[0]}">${k[1]}</span><b>${H(e.u)}</b> · ${H(e.x)}${e.q ? `<q>${H(e.q)}</q>` : ""}</div></div>`; }).join("") || `<div style="color:var(--mut,#6b7280)">아직 이력이 없어요</div>`;
  const histRows = i => [{ k: i.round || 1, why: i.why, memo: i.memo, stage: i.stage, eta: i.eta, d: i.req_at }, ...(i.rounds || []).slice().reverse()].map(r => `<div><b>${r.k}차</b><span>${H(r.why || "")}${r.memo ? " — " + H(r.memo) : ""}</span><span>요청 ${mdS(r.d || r.req_at)}</span><span>${H(r.stage)} · ${mdS(r.eta)}</span></div>`).join("");
  function vA(L) {
    const gs = [["지연", i => !isDone(i) && i.eta && dd(i.eta) < 0], ["오늘", i => !isDone(i) && i.eta && dd(i.eta) === 0], ["이번 주", i => !isDone(i) && i.eta && dd(i.eta) > 0 && dd(i.eta) <= 7], ["그 이후", i => !isDone(i) && i.eta && dd(i.eta) > 7], ["일정 미정", i => !isDone(i) && !i.eta], ["완료", isDone]];
    const out = gs.map(([t, f]) => { const a = L.filter(f).sort((p, q) => (p.eta || "9") > (q.eta || "9") ? 1 : -1); return a.length ? `<div class="sp-grp">${t}<small>${a.length}건</small></div>` + a.map(i => `<div class="sp-itm ${isSky(i) ? "sky" : ""}"><div class="sp-row" data-a="open" data-id="${i.id}"><div class="sp-pn">${img0(i)}<div class="n"><b>${H(i.name)}${rdb(i)}${recent(i)}${ccb(i)}</b><small>${(i.round || 1) > 1 ? H(i.why) : ""}${(i.rounds || []).length ? ` ${(i.round || 1) > 1 ? "· " : ""}<a href="#" data-a="hist" data-id="${i.id}">${S.open[i.id] ? "▾" : "▸"} 이력 ${(i.rounds || []).length + 1}건</a>` : ""}</small></div></div><div><span class="sp-st ${stCls(i.stage)}">${H(i.stage)}</span></div>${who(i)}<div class="sp-dt">${ddb(i)} <span class="sp-date">${md(i.eta)}</span></div><div class="sp-act">${isDone(i) ? `<button class="sp-btn s w" data-a="re" data-id="${i.id}">↻ 재요청</button>` : `${nextBtn(i)}<button class="sp-btn s" data-a="plus" data-id="${i.id}">+1일</button>`}</div></div>${S.open[i.id] ? `<div class="sp-hist">${histRows(i)}</div>` : ""}</div>`).join("") : ""; }).join("");
    return out ? `<div class="sp-lh"><span>이미지 · 상품명</span><span>상태</span><span>담당자</span><span>도착 예정</span><span></span></div>` + out : `<div class="sp-empty">해당하는 샘플이 없어요</div>`;
  }
  function vB(L) {
    const known = new Set(S.stages), cols = [...S.stages, ...(L.some(i => !known.has(i.stage)) ? ["기타"] : [])];
    return `<div class="sp-board">${cols.map((s, k) => { const a = L.filter(i => s === "기타" ? !known.has(i.stage) : i.stage === s).sort((p, q) => (p.eta || "9") > (q.eta || "9") ? 1 : -1);
      return `<div class="sp-col"><h3>${H(s)}<span>${a.length}</span></h3>${a.map(i => `<div class="sp-cd ${isSky(i) ? "sky" : ""}"><b data-a="open" data-id="${i.id}">${H(i.name)}${rdb(i)}${recent(i)}${ccb(i)}</b>${thumbs(i)}<div class="m">${ddb(i)}<span>${md(i.eta)}</span></div><div class="m">${who(i)}</div><div class="mv"><button class="sp-btn s" ${k < 1 || s === "기타" ? "disabled" : ""} data-a="mv" data-d="-1" data-id="${i.id}">◀</button><button class="sp-btn s" ${k >= S.stages.length - 1 || s === "기타" ? "disabled" : ""} data-a="mv" data-d="1" data-id="${i.id}">▶</button></div></div>`).join("")}</div>`; }).join("")}</div>`;
  }
  function vC(L) {
    return `<table class="sp-tb"><tr><th>상품명</th><th style="width:150px">담당자</th><th style="width:120px">단계</th><th style="width:150px">도착 예정일</th><th style="width:84px">남은 일</th></tr>` + L.sort((p, q) => (p.eta || "9") > (q.eta || "9") ? 1 : -1).map(i => `<tr class="${isSky(i) ? "sky" : ""}"><td><b style="cursor:pointer" data-a="open" data-id="${i.id}">${H(i.name)}</b>${rdb(i)}${recent(i)}${ccb(i)}</td><td data-a="open" data-id="${i.id}" style="cursor:pointer">${who(i)}</td><td><select data-c="stage" data-id="${i.id}">${(S.stages.includes(i.stage) ? S.stages : [...S.stages, i.stage]).map(s => `<option ${s === i.stage ? "selected" : ""}>${H(s)}</option>`).join("")}</select></td><td><input type="date" data-c="eta" data-id="${i.id}" value="${H(i.eta || "")}"></td><td>${ddb(i)}</td></tr>`).join("") + `</table>`;
  }
  function draw() {
    const r = root(); if (!r) return; if (!S.loaded) { r.innerHTML = `<div class="sp-empty">불러오는 중...</div>`; return; }
    const act = S.items.filter(i => !isDone(i)), L = filt(), un = S.notes.filter(n => !n.read).length;
    const late = act.filter(i => i.eta && dd(i.eta) < 0).length, today = act.filter(i => i.eta && dd(i.eta) === 0).length, wk = act.filter(i => i.eta && dd(i.eta) > 0 && dd(i.eta) <= 7).length;
    const FL = [["act", "진행 중"], ["me", "내 담당"], ["wk", "이번 주 도착"], ["late", "지연"], ["done", "완료"], ["all", "전체"]];
    r.innerHTML = `<div class="bar"><button class="sp-btn p" data-a="add">＋ 샘플 추가</button><span class="sp"></span>
      <div class="sp-seg">${[["A", "목록"], ["B", "보드"], ["C", "표"]].map(([k, t]) => `<button data-a="view" data-v="${k}" class="${S.view === k ? "on" : ""}">${t}</button>`).join("")}</div>
      <button class="sp-btn" data-a="notes">🔔 알림${un ? ` <span class="sp-bd">${un}</span>` : ""}</button><button class="sp-btn" data-a="stages" title="단계 이름·개수 수정">⚙ 단계 설정</button></div>
      <div class="sp-sum"><div>진행 중<b>${act.length}</b></div><div>오늘 도착<b style="color:#b45309">${today}</b></div><div>이번 주 예정<b>${wk}</b></div><div>지연<b style="color:#dc2626">${late}</b></div></div>
      <div class="sp-chips">${FL.map(([k, t]) => `<button class="sp-chip ${S.f === k ? "on" : ""}" data-a="f" data-f="${k}">${t}</button>`).join("")}<input class="sp-q" placeholder="상품명·담당자·메모 검색" value="${H(S.q)}"></div>
      <div id="sp-view">${{ A: vA, B: vB, C: vC }[S.view](L)}</div>`;
    const q = r.querySelector(".sp-q"); q.oninput = () => { S.q = q.value; const v = document.getElementById("sp-view"); if (v) v.innerHTML = { A: vA, B: vB, C: vC }[S.view](filt()); };
  }
  async function refresh() { await ensureUid(); await loadBase(); await loadItems(); draw(); paintBadge(); }

  // ---------- 등록/수정 창 ----------
  function openForm(id) {
    const it = id ? S.items.find(x => x.id === id) : null; if (id && !it) return;
    const cur = { name: it ? it.name : "", stage: it ? it.stage : S.stages[0], eta: it ? it.eta || "" : "", owners: it ? [...it.owners] : [S.uid].filter(Boolean), memo: it ? it.memo : "" };
    ce.e = ce.d = null; let keep = it ? [...(it.files || [])] : [], pend = [];
    signed([...keep, ...(it ? (it.rounds || []).flatMap(r => r.files || []) : [])].map(f => f.path));
    const m = modal(`<div class="sp-two"><div class="sp-lf"><h2>${it ? "샘플 수정" : "샘플 추가"}${it && (it.round || 1) > 1 ? ` <span class="sp-rd">${it.round}차 · ${H(it.why)}</span>` : ""}</h2>
      <div class="sp-tabs"><button type="button" class="on" data-t="1">기본 정보</button><button type="button" data-t="2" ${it ? "" : 'disabled title="저장한 뒤 코멘트를 남길 수 있어요"'}>코멘트<i class="cn">${it ? cmOf(it).length : 0}</i></button></div><div class="sp-p on" data-p="1">
      <div class="sp-f"><label>상품명</label><input class="nm" value="${H(cur.name)}" placeholder="예) 무선 핸디 청소기 H3"></div>
      <div class="sp-f"><label>담당자 (여러 명 선택 가능)</label><div class="sp-own">${S.users.map(u => `<button type="button" data-o="${u.id}" class="${cur.owners.includes(u.id) ? "on" : ""}">${H(u.name)}</button>`).join("")}</div></div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px"><div class="sp-f"><label>단계</label><select class="stg">${(S.stages.includes(cur.stage) ? S.stages : [...S.stages, cur.stage]).map(s => `<option ${s === cur.stage ? "selected" : ""}>${H(s)}</option>`).join("")}</select></div>
      <div class="sp-f"><label>도착(입고) 예정일</label><input type="date" class="eta" value="${H(cur.eta)}"></div></div>
      <div class="sp-f"><label>이미지 (캡처 후 Ctrl+V 로 바로 붙여넣기)</label><div class="sp-drop">여기를 누른 뒤 <b>Ctrl+V</b> · 이미지를 끌어다 놓기 · <a href="#" class="pk">파일 선택</a><input type="file" accept="image/*" multiple hidden class="fi"></div><div class="sp-imgs"></div></div>
      ${it && (it.rounds || []).length ? `<div class="sp-f"><label>이전 차수 이력 (보관만 되고 수정되지 않아요)</label><div class="sp-rh">${it.rounds.slice().reverse().map(r => `<div><h5>${r.k}차 · ${H(r.why || "")} <span style="font-weight:400;color:var(--mut,#6b7280)">요청 ${mdS(r.req_at || r.d)} · ${H(r.stage)} ${mdS(r.eta)}</span></h5>${r.memo ? H(r.memo) : ""}${(r.files || []).length ? `<div class="th">${r.files.map(f => `<i data-zl="${H(f.path)}" style="background-image:url('${H(urlFor(f.path))}')"></i>`).join("")}</div>` : ""}</div>`).join("")}</div></div>` : ""}</div>
      <div class="sp-p" data-p="2"><div class="sp-cbox"><label>💬 새 코멘트</label><textarea class="ct" placeholder="샘플 관련 내용을 남겨주세요 (예: 패키지 검수 결과, 업체 전달 사항)"></textarea><div class="r"><small>등록하면 오른쪽 변경 이력에 쌓이고, 다른 담당자에게 알림이 가요.<br>※ 아래 「저장」과는 별개예요.</small><button type="button" class="sp-btn p" data-x="cadd">코멘트 등록</button></div></div><p class="sp-hn">내가 쓴 코멘트는 오른쪽 변경 이력에서 ✎ 수정 · 🗑 삭제할 수 있어요. 남이 쓴 코멘트는 볼 수만 있어요.</p></div>
      <div class="sp-ft">${it ? `<button class="sp-btn d l" data-x="del">삭제</button>` : ""}${it && it.stage === last() ? `<button class="sp-btn w" data-x="re">↻ 재요청</button>` : ""}<span class="sp-fl"></span><button class="sp-btn" data-x="no">닫기</button><button class="sp-btn p" data-x="ok">저장${it ? "" : " · 담당자에게 알림"}</button></div></div><div class="sp-rt"><h3>🕘 변경 이력</h3><p class="sp-rts"></p><div class="sp-rtb"></div></div></div>`, "sp-wide");
    const $ = s => m.querySelector(s), im = $(".sp-imgs"), dp = $(".sp-drop"), fi = $(".fi"), sv = $('[data-x="ok"]');
    const rtp = () => { const n = it ? entries(it).length : 0; $(".sp-rts").textContent = it ? `${n}건 · 최신순` : "저장하면 여기에 이력이 쌓여요"; $(".sp-rtb").innerHTML = it ? entHtml(it, true) : ""; const cn = $(".cn"); if (cn) cn.textContent = it ? cmOf(it).length : 0; }; rtp();
    const tab = n => { m.querySelectorAll(".sp-tabs button").forEach(b => b.classList.toggle("on", +b.dataset.t === n)); m.querySelectorAll(".sp-p").forEach(p => p.classList.toggle("on", +p.dataset.p === n)); ["ok", "del", "re"].forEach(x => { const b = $(`[data-x="${x}"]`); if (b) b.style.display = n === 1 ? "" : "none"; }); $(".sp-fl").textContent = n === 1 ? "" : "코멘트는 「코멘트 등록」으로 올려요 (이 탭에는 저장이 필요 없어요)"; if (n === 2) setTimeout(() => $(".ct").focus(), 30); }; tab(1);
    m.addEventListener("click", async e => { const t = e.target.closest("[data-t],[data-cx],[data-x='cadd']"); if (!t || !it) return;
      try {
        if (t.dataset.t) return tab(+t.dataset.t);
        if (t.dataset.x === "cadd") { const tx = $(".ct").value.trim(); if (!tx) return say("코멘트 내용을 입력해 주세요", true); t.disabled = true;
          const row = { item_id: it.id, user_id: S.uid, user_name: S.me, text: tx }; const { data, error } = await sb.from("sample_comments").insert(row).select("*").single(); t.disabled = false; if (error) throw error;
          (S.cm[it.id] = S.cm[it.id] || []).unshift({ created_at: new Date().toISOString(), ...row, ...(data || {}) }); $(".ct").value = "";
          const to = (it.owners || []).filter(u => u !== S.uid); if (to.length) await sb.from("sample_notes").insert(to.map(u => ({ user_id: u, item_id: it.id, text: `[${it.name}] 새 코멘트: ${tx.length > 40 ? tx.slice(0, 40) + "…" : tx}`, by_name: S.me })));
          rtp(); draw(); return say(`코멘트를 등록했어요${to.length ? " · 담당자에게 알림이 전달됩니다" : ""}`); }
        const a = t.dataset.cx, id = t.dataset.id, c = cmOf(it).find(x => x.id === id);
        if (a === "ed") { ce.e = id; ce.d = null; rtp(); const ta = $(".ce-t"); if (ta) ta.focus(); } else if (a === "ec") { ce.e = null; rtp(); } else if (a === "dl") { ce.d = id; rtp(); } else if (a === "dn") { ce.d = null; rtp(); }
        else if (a === "es" && c) { const tx = $(".ce-t").value.trim(); if (!tx) return say("내용을 입력해 주세요", true); const ed = new Date().toISOString(); const { error } = await sb.from("sample_comments").update({ text: tx, edited_at: ed }).eq("id", id).eq("user_id", S.uid); if (error) throw error; c.text = tx; c.edited_at = ed; ce.e = null; rtp(); say("코멘트를 수정했어요 · 「수정됨」으로 표시돼요"); }
        else if (a === "dy" && c) { const { error } = await sb.from("sample_comments").delete().eq("id", id).eq("user_id", S.uid); if (error) throw error; S.cm[it.id] = cmOf(it).filter(x => x.id !== id); ce.d = null; rtp(); draw(); say("코멘트를 삭제했어요"); }
      } catch (er) { say("실패: " + (er.message || er), true); }
    });
    const list = () => { im.innerHTML = keep.map((f, k) => `<div class="sp-im" data-z="${H(f.path)}" style="background-image:url('${H(urlFor(f.path))}')"><button data-k="${k}">✕</button></div>`).join("") + pend.map((p, k) => `<div class="sp-im" data-zu="${H(p.prev)}" style="background-image:url('${p.prev}')"><button data-p="${k}">✕</button></div>`).join("");
      im.querySelectorAll("button").forEach(b => b.onclick = e => { e.stopPropagation(); if (b.dataset.k != null) keep.splice(+b.dataset.k, 1); else { const p = pend.splice(+b.dataset.p, 1)[0]; URL.revokeObjectURL(p.prev); } list(); });
      im.querySelectorAll(".sp-im").forEach(d => d.onclick = () => lightbox(d.dataset.zu || urlFor(d.dataset.z))); };
    const add = fs => { [...fs].filter(f => /^image\//.test(f.type)).forEach(f => pend.push({ file: f, prev: URL.createObjectURL(f) })); list(); };
    list(); setTimeout(() => { if (m.isConnected && !it) $(".nm").focus(); }, 30);
    const onPaste = e => { if (!m.isConnected) return document.removeEventListener("paste", onPaste); const fs = [...(e.clipboardData ? e.clipboardData.files : [])].filter(f => /^image\//.test(f.type)); if (!fs.length) return; e.preventDefault(); add(fs.map((f, k) => new File([f], `캡처_${Date.now()}_${k}.png`, { type: f.type }))); say("이미지를 붙여넣었어요"); };
    document.addEventListener("paste", onPaste);
    dp.ondragover = e => { e.preventDefault(); dp.classList.add("hv"); }; dp.ondragleave = () => dp.classList.remove("hv"); dp.ondrop = e => { e.preventDefault(); dp.classList.remove("hv"); add(e.dataTransfer.files); };
    $(".pk").onclick = e => { e.preventDefault(); fi.click(); }; fi.onchange = () => { add(fi.files); fi.value = ""; };
    m.querySelectorAll("[data-o]").forEach(b => b.onclick = () => { const o = b.dataset.o, k = cur.owners.indexOf(o); k < 0 ? cur.owners.push(o) : cur.owners.splice(k, 1); b.classList.toggle("on", k < 0); });
    $('[data-x="no"]').onclick = () => m.remove();
    const reb = $('[data-x="re"]'); if (reb) reb.onclick = () => { m.remove(); openRe(it.id); };
    m.querySelectorAll("[data-zl]").forEach(d => d.onclick = () => lightbox(urlFor(d.dataset.zl)));
    const del = $('[data-x="del"]'); if (del) del.onclick = async () => { if (del.dataset.s !== "1") { del.dataset.s = "1"; del.textContent = "정말 삭제"; return; }
      const { error } = await sb.from("sample_items").delete().eq("id", it.id); if (error) return say(error.message, true); const ps = [...(it.files || []), ...(it.rounds || []).flatMap(r => r.files || [])].map(f => f.path); if (ps.length) await sb.storage.from(BK).remove(ps); m.remove(); say("삭제했어요"); refresh(); };
    sv.onclick = async () => {
      const name = $(".nm").value.trim(); if (!name) { $(".nm").focus(); return say("상품명을 입력해 주세요", true); }
      sv.disabled = true; sv.textContent = "저장 중...";
      try {
        const files = [...keep]; for (const p of pend) { const f = await shrink(p.file), ext = (f.name.match(/\.[A-Za-z0-9]{1,8}$/) || [".png"])[0], path = `${S.uid}/${Date.now()}_${Math.random().toString(36).slice(2, 8)}${ext}`;
          const { error } = await sb.storage.from(BK).upload(path, f, { contentType: f.type || "image/png" }); if (error) throw error; files.push({ path, name: f.name, size: f.size }); }
        const neu = { name, stage: $(".stg").value, eta: $(".eta").value || null, owners: cur.owners, memo: it ? it.memo : "", files };
        const ok = await commit(it, neu);
        if (it) { const gone = (it.files || []).filter(f => !keep.some(k => k.path === f.path)).map(f => f.path); if (gone.length) await sb.storage.from(BK).remove(gone); }
        pend.forEach(p => URL.revokeObjectURL(p.prev)); document.removeEventListener("paste", onPaste); m.remove(); say(ok ? (neu.owners.some(o => o !== S.uid) ? "저장했어요 · 담당자에게 알림이 전달됩니다" : "저장했어요") : "바뀐 내용이 없어요"); await refresh();
      } catch (e) { sv.disabled = false; sv.textContent = "저장"; say("저장 실패: " + (e.message || e), true); }
    };
  }
  // ---------- 재요청 (같은 상품을 다시 요청 → 2차·3차…, 이전 차수는 이력으로 보관) ----------
  const REASONS = ["보완 요청", "추가 요청(수량·옵션)", "색상·사양 변경", "불량·파손 재발송", "KC인증용", "기타"];
  function openRe(id) {
    const it = S.items.find(x => x.id === id); if (!it) return; let why = REASONS[0]; const pend = [], nx = (it.round || 1) + 1;
    const m = modal(`<h2>↻ 샘플 재요청</h2><div style="margin:0 0 12px;color:var(--mut,#6b7280);font-size:13px">「${H(it.name)}」 ${nx - 1}차 → <b>${nx}차</b> 샘플을 다시 요청합니다. 이전 차수는 그대로 이력에 남아요.</div>
      <div class="sp-f"><label>재요청 사유</label><div class="sp-rs">${REASONS.map((r, k) => `<button type="button" class="${k ? "" : "on"}">${H(r)}</button>`).join("")}</div></div>
      <div class="sp-f"><label>코멘트 (선택 · 변경 이력에 코멘트로 남아요)</label><textarea class="mm" rows="3" placeholder="예) 손잡이 강도 보완 후 재발송 / KC 인증 시험용 3개"></textarea></div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px"><div class="sp-f"><label>새 도착(입고) 예정일</label><input type="date" class="eta" value="${addD(dstr(new Date()), 7)}"></div><div class="sp-f"><label>담당자 (이전 차수 그대로)</label><input disabled value="${H((it.owners || []).map(nm).join(", ") || "미정")}"></div></div>
      <div class="sp-f"><label>이미지 (Ctrl+V 로 붙여넣기)</label><div class="sp-drop">여기를 누른 뒤 <b>Ctrl+V</b> · 이미지를 끌어다 놓기 · <a href="#" class="pk">파일 선택</a><input type="file" accept="image/*" multiple hidden class="fi"></div><div class="sp-imgs"></div></div>
      <div class="sp-ft"><button class="sp-btn" data-x="no">닫기</button><button class="sp-btn p" data-x="ok">재요청 등록 · 담당자에게 알림</button></div>`);
    const $ = s => m.querySelector(s), im = $(".sp-imgs"), dp = $(".sp-drop"), fi = $(".fi"), sv = $('[data-x="ok"]');
    const list = () => { im.innerHTML = pend.map((p, k) => `<div class="sp-im" style="background-image:url('${p.prev}')"><button data-p="${k}">✕</button></div>`).join(""); im.querySelectorAll("button").forEach(b => b.onclick = () => { URL.revokeObjectURL(pend.splice(+b.dataset.p, 1)[0].prev); list(); }); };
    const add = fs => { [...fs].filter(f => /^image\//.test(f.type)).forEach(f => pend.push({ file: f, prev: URL.createObjectURL(f) })); list(); };
    const onPaste = e => { if (!m.isConnected) return document.removeEventListener("paste", onPaste); const fs = [...(e.clipboardData ? e.clipboardData.files : [])].filter(f => /^image\//.test(f.type)); if (!fs.length) return; e.preventDefault(); add(fs.map((f, k) => new File([f], `캡처_${Date.now()}_${k}.png`, { type: f.type }))); };
    document.addEventListener("paste", onPaste);
    dp.ondragover = e => { e.preventDefault(); dp.classList.add("hv"); }; dp.ondragleave = () => dp.classList.remove("hv"); dp.ondrop = e => { e.preventDefault(); dp.classList.remove("hv"); add(e.dataTransfer.files); };
    $(".pk").onclick = e => { e.preventDefault(); fi.click(); }; fi.onchange = () => { add(fi.files); fi.value = ""; };
    m.querySelectorAll(".sp-rs button").forEach(b => b.onclick = () => { why = b.textContent; m.querySelectorAll(".sp-rs button").forEach(x => x.classList.toggle("on", x === b)); });
    $('[data-x="no"]').onclick = () => m.remove();
    sv.onclick = async () => {
      sv.disabled = true; sv.textContent = "저장 중...";
      try {
        const files = []; for (const p of pend) { const f = await shrink(p.file), ext = (f.name.match(/\.[A-Za-z0-9]{1,8}$/) || [".png"])[0], path = `${S.uid}/${Date.now()}_${Math.random().toString(36).slice(2, 8)}${ext}`;
          const { error } = await sb.storage.from(BK).upload(path, f, { contentType: f.type || "image/png" }); if (error) throw error; files.push({ path, name: f.name, size: f.size }); }
        const eta = $(".eta").value || null, memo = $(".mm").value, now = new Date(), old = { k: it.round || 1, why: it.why, req_at: it.req_at, eta: it.eta, stage: it.stage, memo: it.memo, files: it.files || [] };
        const tag = `${now.getMonth() + 1}/${now.getDate()} ${hm(now)} ${S.me}: ${nx}차 재요청 (${why})`;
        const { error } = await sb.from("sample_items").update({ round: nx, why, rounds: [...(it.rounds || []), old], stage: S.stages[0], eta, memo: "", files, req_at: dstr(now), log: [tag, ...(it.log || [])].slice(0, 80), changed: false, updated_at: now.toISOString() }).eq("id", it.id); if (error) throw error;
        if (memo.trim()) await sb.from("sample_comments").insert({ item_id: it.id, user_id: S.uid, user_name: S.me, text: memo.trim() });
        const to = (it.owners || []).filter(u => u !== S.uid);
        if (to.length) await sb.from("sample_notes").insert(to.map(u => ({ user_id: u, item_id: it.id, text: `[${it.name}] ${nx}차 재요청 · ${why} · 도착예정 ${mdS(eta)}`, by_name: S.me })));
        pend.forEach(p => URL.revokeObjectURL(p.prev)); document.removeEventListener("paste", onPaste); m.remove(); S.open[it.id] = true; say(`${nx}차 재요청을 등록했어요${to.length ? " · 담당자에게 알림이 전달됩니다" : ""}`); await refresh();
      } catch (e) { sv.disabled = false; sv.textContent = "재요청 등록 · 담당자에게 알림"; say("저장 실패: " + (e.message || e), true); }
    };
  }
  function lightbox(u) { if (!u) return; const l = document.createElement("div"); l.className = "sp-lb"; l.innerHTML = `<img src="${H(u)}">`; l.onclick = () => l.remove(); layer().appendChild(l); }

  // ---------- 단계 설정 ----------
  function openStages() {
    let L = [...S.stages]; const orig = [...S.stages];
    const m = modal(`<h2>⚙ 단계 설정</h2><div style="font-size:13px;color:var(--mut,#6b7280);margin-bottom:10px">이름을 바꾸거나 단계를 추가·삭제할 수 있어요. <b>맨 마지막 단계는 '완료'로 취급</b>되어 알림이 멈춰요.</div><div class="lst"></div>
      <button class="sp-btn s" data-x="add" style="margin-top:4px">＋ 단계 추가</button><div class="sp-ft"><button class="sp-btn" data-x="no">취소</button><button class="sp-btn p" data-x="ok">저장</button></div>`);
    const lst = m.querySelector(".lst"), paint = () => { lst.innerHTML = L.map((s, k) => `<div class="sp-sr"><input value="${H(s)}" data-k="${k}"><button class="sp-btn s" data-u="${k}" ${k ? "" : "disabled"}>↑</button><button class="sp-btn s" data-w="${k}" ${k < L.length - 1 ? "" : "disabled"}>↓</button><button class="sp-btn s d" data-r="${k}" ${L.length > 2 ? "" : "disabled"}>✕</button></div>`).join("") + `<div style="font-size:12px;color:var(--mut,#6b7280)">✔ 마지막: <b>${H(L[L.length - 1] || "")}</b> = 완료</div>`;
      lst.querySelectorAll("input").forEach(i => i.oninput = () => { L[+i.dataset.k] = i.value; });
      lst.querySelectorAll("[data-u]").forEach(b => b.onclick = () => { const k = +b.dataset.u;[L[k - 1], L[k]] = [L[k], L[k - 1]]; paint(); });
      lst.querySelectorAll("[data-w]").forEach(b => b.onclick = () => { const k = +b.dataset.w;[L[k + 1], L[k]] = [L[k], L[k + 1]]; paint(); });
      lst.querySelectorAll("[data-r]").forEach(b => b.onclick = () => { L.splice(+b.dataset.r, 1); paint(); }); };
    paint();
    m.querySelector('[data-x="add"]').onclick = () => { L.splice(L.length - 1, 0, "새 단계"); paint(); };
    m.querySelector('[data-x="no"]').onclick = () => m.remove();
    m.querySelector('[data-x="ok"]').onclick = async () => {
      L = L.map(s => s.trim()); if (L.some(s => !s) || new Set(L).size !== L.length) return say("단계 이름은 비워두거나 겹치게 할 수 없어요", true);
      try {
        for (const o of orig) if (!L.includes(o)) { const to = L.length === orig.length ? L[orig.indexOf(o)] : L[0]; await sb.from("sample_items").update({ stage: to }).eq("stage", o); }   // 이름을 바꾸면 기존 샘플도 따라가고, 삭제한 단계의 샘플은 첫 단계로
        const { error } = await sb.from("lookup").upsert({ ns: NS, k: "list", v: L }); if (error) throw error; S.stages = L; m.remove(); say("단계를 저장했어요"); await refresh();
      } catch (e) { say("저장 실패: " + (e.message || e), true); }
    };
  }

  // ---------- 알림 목록 ----------
  async function openNotes() {
    const un = S.notes.filter(n => !n.read).map(n => n.id);
    const m = modal(`<h2>🔔 받은 알림</h2><div style="font-size:12.5px;color:var(--mut,#6b7280);margin-bottom:6px">내가 담당인 샘플의 일정·단계가 바뀌면 여기와 팝업으로 알려드려요.</div>${S.notes.length ? S.notes.map(n => { const d = new Date(n.created_at); return `<div class="sp-nt ${n.read ? "" : "un"}">${H(n.text)}<small>${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())} · ${H(n.by_name || "")} ${n.read ? "" : "· 새 알림"}</small></div>`; }).join("") : `<div class="sp-empty">아직 받은 알림이 없어요</div>`}<div class="sp-ft"><button class="sp-btn" data-x="no">닫기</button></div>`);
    m.querySelector('[data-x="no"]').onclick = () => m.remove();
    if (un.length) { await sb.from("sample_notes").update({ read: true }).in("id", un); S.notes.forEach(n => { n.read = true; }); draw(); paintBadge(); }
  }

  // ---------- 알림: 팝업 + 메뉴 배지 (사이트 어느 화면에서든) ----------
  let due = { notes: [], items: [] }, watching = false, stgAt = 0;
  const snzGet = () => { try { return JSON.parse(localStorage.getItem(SK)) || { t: 0, ids: [] }; } catch (e) { return { t: 0, ids: [] }; } };
  const keys = () => [...due.notes.map(n => "n" + n.id), ...due.items.map(i => "d" + i.id)];
  const popNow = () => { const z = snzGet(), k = keys(); return Date.now() > z.t || k.some(x => !z.ids.includes(x)); };
  const snzSet = () => { try { localStorage.setItem(SK, JSON.stringify({ t: Date.now() + SNZ, ids: keys() })); } catch (e) {} };
  const cnt = () => due.notes.length + due.items.length;
  function paintBadge() {
    document.querySelectorAll('a[href="#/' + ROUTE + '"] .r').forEach(e => { e.innerHTML = cnt() ? `<span class="sp-bd">${cnt()}</span>` : ""; });
    if (!cnt()) { const p = document.getElementById("sp-pop"); if (p) p.remove(); try { localStorage.removeItem(SK); } catch (e) {} return; }
    if (popNow() && !document.getElementById("sp-pop")) showPop();
  }
  async function poll() {
    if (!(await ensureUid())) return;
    if (Date.now() - stgAt > 120e3) { stgAt = Date.now(); const { data } = await sb.from("lookup").select("v").eq("ns", NS).eq("k", "list").maybeSingle(); if (data && Array.isArray(data.v) && data.v.length > 1) S.stages = data.v; if (!S.users.length) await loadBase().catch(() => {}); }
    const [a, b] = await Promise.all([sb.from("sample_notes").select("*").eq("read", false).order("created_at", { ascending: false }), sb.from("sample_items").select("id,name,stage,eta,owners").contains("owners", [S.uid])]);
    if (a.error || b.error) return;
    due = { notes: a.data || [], items: (b.data || []).filter(i => i.stage !== last() && i.eta && dd(i.eta) <= 3).sort((p, q) => p.eta > q.eta ? 1 : -1) };
    if (active() && root() && S.loaded && (a.data || []).some(n => !S.notes.some(x => x.id === n.id))) refresh().catch(() => {});
    paintBadge();
  }
  function showPop() {
    const m = modal(`<h2>🧪 샘플 알림 ${cnt()}건</h2>${due.notes.map(n => `<div class="sp-nt un">${H(n.text)}<small>${H(n.by_name || "")}님이 변경</small></div>`).join("")}${due.items.map(i => `<div class="sp-nt">${ddb({ ...i, stage: "" })} <b>${H(i.name)}</b> <span style="color:var(--mut,#6b7280)">· 도착 예정 ${md(i.eta)}${dd(i.eta) < 0 ? " · 입고 처리가 안 됐어요" : ""}</span></div>`).join("")}
      <div class="sp-ft"><span style="margin-right:auto;font-size:12px;color:var(--mut,#6b7280)">처리 전까지 3시간마다 다시 알려드려요</span><button class="sp-btn" data-x="ok">확인</button><a class="sp-btn p" href="#/${ROUTE}" data-x="go">샘플 현황으로 이동</a></div>`);
    m.id = "sp-pop"; m.style.zIndex = 390;
    const done = async () => { snzSet(); const ids = due.notes.map(n => n.id); m.remove(); if (ids.length) { await sb.from("sample_notes").update({ read: true }).in("id", ids); due.notes = []; paintBadge(); if (active() && root()) refresh().catch(() => {}); } };
    m.querySelector('[data-x="ok"]').onclick = done; m.querySelector('[data-x="go"]').onclick = done;
  }
  function startWatch() {
    if (watching) return; watching = true; setInterval(() => poll().catch(() => {}), 45e3);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) poll().catch(() => {}); });
    sb.auth.onAuthStateChange((_, s) => { if (!s) { due = { notes: [], items: [] }; S.uid = null; S.loaded = false; S.users = []; paintBadge(); } else setTimeout(() => poll().catch(() => {}), 600); });
    setTimeout(() => poll().catch(() => {}), 1800); window.addEventListener("hashchange", () => setTimeout(paintBadge, 50));
  }

  // ---------- 이벤트 · 라우팅 ----------
  function onClick(e) {
    const t = e.target.closest("[data-a]"); if (!t) return; const a = t.dataset.a, it = S.items.find(x => x.id === t.dataset.id);
    if (a === "add") openForm(); else if (a === "view") { S.view = t.dataset.v; localStorage.setItem(VK, S.view); draw(); } else if (a === "f") { S.f = t.dataset.f; draw(); }
    else if (a === "hist") { e.preventDefault(); e.stopPropagation(); S.open[t.dataset.id] = !S.open[t.dataset.id]; draw(); }
    else if (a === "re") { e.stopPropagation(); openRe(t.dataset.id); }
    else if (a === "open") openForm(t.dataset.id); else if (a === "notes") openNotes(); else if (a === "stages") openStages();
    else if (a === "plus" && it) { e.stopPropagation(); mutate(it, { eta: addD(it.eta, 1) }); }
    else if (a === "next" && it) { e.stopPropagation(); mutate(it, { stage: S.stages[S.stages.indexOf(it.stage) + 1] }); }
    else if (a === "mv" && it) { const k = S.stages.indexOf(it.stage) + +t.dataset.d; if (S.stages[k]) mutate(it, { stage: S.stages[k] }); }
  }
  function onChange(e) { const t = e.target.closest("[data-c]"); if (!t) return; const it = S.items.find(x => x.id === t.dataset.id); if (!it) return; const c = t.dataset.c; mutate(it, { [c]: c === "eta" ? (t.value || null) : t.value }); }
  const link = a => `<a class="rw ${a === ROUTE ? "on" : ""}" href="#/${ROUTE}" title="샘플 현황"><span class="ic">🧪</span><span class="lb">샘플 현황</span><span class="r">${cnt() ? `<span class="sp-bd">${cnt()}</span>` : ""}</span></a>`;
  const baseTop = window.UtilTop; window.UtilTop = a => (baseTop ? baseTop(a) : "") + link(a);
  const base = window.QuoteView;
  window.QuoteView = shell => {
    if (!location.hash.startsWith("#/" + ROUTE)) return base(shell);
    shell(ROUTE, `<div class="ph"><div><h1>샘플 현황</h1><div class="sub"><span>신규 진행 예정 상품의 샘플 일정·내용을 한눈에 봅니다. 줄을 누르면 수정, 바뀐 내용은 담당자에게 알림이 가요.</span></div></div></div><div id="sp-root"></div>`);
    const r = root(); r.addEventListener("click", onClick); r.addEventListener("change", onChange); draw();
    let pop = document.getElementById("sp-hv"); if (!pop) { pop = document.createElement("div"); pop.id = "sp-hv"; document.body.appendChild(pop); }
    const hide = () => { pop.style.display = "none"; pop.dataset.k = ""; };
    r.addEventListener("mouseleave", hide);
    r.addEventListener("mousemove", e => { const el = e.target.closest(".sp-itm,.sp-cd,.sp-tb tr"), d = el && el.querySelector("[data-id]"), it = d && S.items.find(x => x.id === d.dataset.id);
      if (!it || document.querySelector(".sp-mo") || e.target.closest("input,select")) return hide();
      const k = it.id + "|" + (it.log || []).length + "|" + it.updated_at + "|" + cmOf(it).map(c => c.id + (c.edited_at || "")).join(); if (pop.dataset.k !== k) { pop.dataset.k = k; pop.innerHTML = `<h5>🕘 변경 이력 <span>${entries(it).length}건 · ${H(it.name.length > 14 ? it.name.slice(0, 14) + "…" : it.name)}</span></h5>` + entHtml(it, false); }
      pop.style.display = "block"; const W = pop.offsetWidth, Hh = pop.offsetHeight; let l = e.clientX + 18, t = e.clientY + 14; if (l + W > innerWidth - 8) l = e.clientX - W - 18; if (t + Hh > innerHeight - 8) t = Math.max(8, innerHeight - Hh - 8); pop.style.left = l + "px"; pop.style.top = t + "px"; });
    refresh().catch(err => { if (root()) root().innerHTML = `<div class="sp-empty">불러오지 못했습니다: ${H(err.message || err)}</div>`; });
  };
  setInterval(() => { if (active() && root() && S.loaded && !document.querySelector(".sp-mo") && !document.activeElement.closest?.(".sp-tb,.sp-chips")) refresh().catch(() => {}); }, 60e3);
  startWatch();
})();
