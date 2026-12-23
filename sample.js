// =====================================================================
// 업무 유틸리티 > 샘플 현황  (#/util/sample)
//  - 신규 진행 예정 상품의 샘플 일정·내용을 한눈에. 전 직원 공통 목록 (테이블 sample_items)
//  - 보기: 일정순 목록(기본) / 단계 보드 / 표(바로 수정).   단계 목록은 ⚙ 에서 수정 (lookup ns "sample/stages", 마지막 단계 = 완료)
//  - 담당자 여러 명 · 캡처 이미지 Ctrl+V 붙여넣기 (저장소 sample-files, 자동 축소)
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
  const S = { uid: null, me: "", users: [], items: [], stages: ["입고전", "입고완료"], loaded: false, view: localStorage.getItem(VK) || "A", f: "act", q: "", urls: new Map(), notes: [] };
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
.sp-row{display:flex;align-items:center;gap:12px;background:var(--card,#fff);border:1px solid var(--line,#e5e7eb);border-radius:12px;padding:10px 14px;margin-bottom:7px;cursor:pointer}.sp-row:hover{border-color:var(--pri,#4f46e5)}
.sp-row .n{flex:1;min-width:0;font-weight:700}.sp-row .n small{display:block;color:var(--mut,#6b7280);font-weight:400;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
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
    const { data: nn } = await sb.from("sample_notes").select("*").order("created_at", { ascending: false }).limit(40); S.notes = nn || [];
    signed(S.items.flatMap(i => (i.files || []).slice(0, 3).map(f => f.path)));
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
      if (old.memo !== neu.memo) msgs.push("메모 수정"); if ((old.files || []).length !== (neu.files || []).length) msgs.push("이미지 변경");
    }
    if (!msgs.length) return false;
    const now = new Date(), tag = `${now.getMonth() + 1}/${now.getDate()} ${S.me}: ${msgs.join(", ")}`, log = [tag, ...((old && old.log) || [])].slice(0, 30);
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
  const who = i => `<span class="sp-who">${(i.owners || []).length ? i.owners.map(o => `<span class="sp-av" title="${H(nm(o))}">${H([...nm(o)][0])}</span>`).join("") + `<span>${H(i.owners.map(nm).join(", "))}</span>` : `<span style="color:var(--mut,#6b7280)">담당 미정</span>`}</span>`;
  const recent = i => i.changed && Date.now() - new Date(i.updated_at) < 3 * 864e5 ? `<span class="sp-chg">일정 변경됨</span>` : "";
  const thumbs = i => { const f = i.files || []; return f.length ? `<span class="sp-th">${f.slice(0, 3).map(x => `<i style="background-image:url('${H(urlFor(x.path))}')"></i>`).join("")}${f.length > 3 ? `<em>+${f.length - 3}</em>` : ""}</span>` : ""; };
  const nextBtn = i => { const k = S.stages.indexOf(i.stage); return k >= 0 && k < S.stages.length - 1 ? `<button class="sp-btn s" data-a="next" data-id="${i.id}" title="다음 단계(${H(S.stages[k + 1])})로">${H(S.stages[k + 1])} ✓</button>` : ""; };
  function filt() {
    const q = S.q.trim().toLowerCase();
    return S.items.filter(i => (S.f === "all" || (S.f === "act" && !isDone(i)) || (S.f === "me" && (i.owners || []).includes(S.uid) && !isDone(i)) || (S.f === "wk" && !isDone(i) && i.eta && dd(i.eta) >= 0 && dd(i.eta) <= 7) || (S.f === "late" && !isDone(i) && i.eta && dd(i.eta) < 0) || (S.f === "done" && isDone(i))) && (!q || (i.name + " " + (i.memo || "") + " " + (i.owners || []).map(nm).join(" ")).toLowerCase().includes(q)));
  }
  function vA(L) {
    const gs = [["지연", i => !isDone(i) && i.eta && dd(i.eta) < 0], ["오늘", i => !isDone(i) && i.eta && dd(i.eta) === 0], ["이번 주", i => !isDone(i) && i.eta && dd(i.eta) > 0 && dd(i.eta) <= 7], ["그 이후", i => !isDone(i) && i.eta && dd(i.eta) > 7], ["일정 미정", i => !isDone(i) && !i.eta], ["완료", isDone]];
    const out = gs.map(([t, f]) => { const a = L.filter(f).sort((p, q) => (p.eta || "9") > (q.eta || "9") ? 1 : -1); return a.length ? `<div class="sp-grp">${t}<small>${a.length}건</small></div>` + a.map(i => `<div class="sp-row" data-a="open" data-id="${i.id}">${ddb(i)}<div class="n">${H(i.name)}${recent(i)}${i.memo ? `<small>${H(i.memo)}</small>` : ""}</div>${thumbs(i)}<span class="sp-st ${stCls(i.stage)}">${H(i.stage)}</span>${who(i)}<span class="sp-date">${md(i.eta)}</span>${isDone(i) ? "" : `${nextBtn(i)}<button class="sp-btn s" data-a="plus" data-id="${i.id}">+1일</button>`}</div>`).join("") : ""; }).join("");
    return out || `<div class="sp-empty">해당하는 샘플이 없어요</div>`;
  }
  function vB(L) {
    const known = new Set(S.stages), cols = [...S.stages, ...(L.some(i => !known.has(i.stage)) ? ["기타"] : [])];
    return `<div class="sp-board">${cols.map((s, k) => { const a = L.filter(i => s === "기타" ? !known.has(i.stage) : i.stage === s).sort((p, q) => (p.eta || "9") > (q.eta || "9") ? 1 : -1);
      return `<div class="sp-col"><h3>${H(s)}<span>${a.length}</span></h3>${a.map(i => `<div class="sp-cd"><b data-a="open" data-id="${i.id}">${H(i.name)}${recent(i)}</b>${thumbs(i)}<div class="m">${ddb(i)}<span>${md(i.eta)}</span></div><div class="m">${who(i)}</div>${i.memo ? `<div style="font-size:12px;margin-top:6px">${H(i.memo)}</div>` : ""}<div class="mv"><button class="sp-btn s" ${k < 1 || s === "기타" ? "disabled" : ""} data-a="mv" data-d="-1" data-id="${i.id}">◀</button><button class="sp-btn s" ${k >= S.stages.length - 1 || s === "기타" ? "disabled" : ""} data-a="mv" data-d="1" data-id="${i.id}">▶</button></div></div>`).join("")}</div>`; }).join("")}</div>`;
  }
  function vC(L) {
    return `<table class="sp-tb"><tr><th>상품명</th><th style="width:150px">담당자</th><th style="width:120px">단계</th><th style="width:150px">도착 예정일</th><th style="width:84px">남은 일</th><th>메모</th></tr>` + L.sort((p, q) => (p.eta || "9") > (q.eta || "9") ? 1 : -1).map(i => `<tr><td><b style="cursor:pointer" data-a="open" data-id="${i.id}">${H(i.name)}</b>${recent(i)}</td><td data-a="open" data-id="${i.id}" style="cursor:pointer">${who(i)}</td><td><select data-c="stage" data-id="${i.id}">${(S.stages.includes(i.stage) ? S.stages : [...S.stages, i.stage]).map(s => `<option ${s === i.stage ? "selected" : ""}>${H(s)}</option>`).join("")}</select></td><td><input type="date" data-c="eta" data-id="${i.id}" value="${H(i.eta || "")}"></td><td>${ddb(i)}</td><td><input data-c="memo" data-id="${i.id}" value="${H(i.memo || "")}" placeholder="메모"></td></tr>`).join("") + `</table>`;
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
    let keep = it ? [...(it.files || [])] : [], pend = [];
    signed(keep.map(f => f.path));
    const m = modal(`<h2>${it ? "샘플 수정" : "샘플 추가"}</h2>
      <div class="sp-f"><label>상품명</label><input class="nm" value="${H(cur.name)}" placeholder="예) 무선 핸디 청소기 H3"></div>
      <div class="sp-f"><label>담당자 (여러 명 선택 가능)</label><div class="sp-own">${S.users.map(u => `<button type="button" data-o="${u.id}" class="${cur.owners.includes(u.id) ? "on" : ""}">${H(u.name)}</button>`).join("")}</div></div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px"><div class="sp-f"><label>단계</label><select class="stg">${(S.stages.includes(cur.stage) ? S.stages : [...S.stages, cur.stage]).map(s => `<option ${s === cur.stage ? "selected" : ""}>${H(s)}</option>`).join("")}</select></div>
      <div class="sp-f"><label>도착(입고) 예정일</label><input type="date" class="eta" value="${H(cur.eta)}"></div></div>
      <div class="sp-f"><label>메모 · 내용</label><textarea class="mm" rows="3" placeholder="샘플 관련 내용을 적어주세요">${H(cur.memo)}</textarea></div>
      <div class="sp-f"><label>이미지 (캡처 후 Ctrl+V 로 바로 붙여넣기)</label><div class="sp-drop">여기를 누른 뒤 <b>Ctrl+V</b> · 이미지를 끌어다 놓기 · <a href="#" class="pk">파일 선택</a><input type="file" accept="image/*" multiple hidden class="fi"></div><div class="sp-imgs"></div></div>
      ${it && (it.log || []).length ? `<div class="sp-log"><b>변경 이력</b><br>${it.log.map(H).join("<br>")}</div>` : ""}
      <div class="sp-ft">${it ? `<button class="sp-btn d l" data-x="del">삭제</button>` : ""}<button class="sp-btn" data-x="no">닫기</button><button class="sp-btn p" data-x="ok">저장${it ? "" : " · 담당자에게 알림"}</button></div>`);
    const $ = s => m.querySelector(s), im = $(".sp-imgs"), dp = $(".sp-drop"), fi = $(".fi"), sv = $('[data-x="ok"]');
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
    const del = $('[data-x="del"]'); if (del) del.onclick = async () => { if (del.dataset.s !== "1") { del.dataset.s = "1"; del.textContent = "정말 삭제"; return; }
      const { error } = await sb.from("sample_items").delete().eq("id", it.id); if (error) return say(error.message, true); const ps = (it.files || []).map(f => f.path); if (ps.length) await sb.storage.from(BK).remove(ps); m.remove(); say("삭제했어요"); refresh(); };
    sv.onclick = async () => {
      const name = $(".nm").value.trim(); if (!name) { $(".nm").focus(); return say("상품명을 입력해 주세요", true); }
      sv.disabled = true; sv.textContent = "저장 중...";
      try {
        const files = [...keep]; for (const p of pend) { const f = await shrink(p.file), ext = (f.name.match(/\.[A-Za-z0-9]{1,8}$/) || [".png"])[0], path = `${S.uid}/${Date.now()}_${Math.random().toString(36).slice(2, 8)}${ext}`;
          const { error } = await sb.storage.from(BK).upload(path, f, { contentType: f.type || "image/png" }); if (error) throw error; files.push({ path, name: f.name, size: f.size }); }
        const neu = { name, stage: $(".stg").value, eta: $(".eta").value || null, owners: cur.owners, memo: $(".mm").value, files };
        const ok = await commit(it, neu);
        if (it) { const gone = (it.files || []).filter(f => !keep.some(k => k.path === f.path)).map(f => f.path); if (gone.length) await sb.storage.from(BK).remove(gone); }
        pend.forEach(p => URL.revokeObjectURL(p.prev)); document.removeEventListener("paste", onPaste); m.remove(); say(ok ? (neu.owners.some(o => o !== S.uid) ? "저장했어요 · 담당자에게 알림이 전달됩니다" : "저장했어요") : "바뀐 내용이 없어요"); await refresh();
      } catch (e) { sv.disabled = false; sv.textContent = "저장"; say("저장 실패: " + (e.message || e), true); }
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
    refresh().catch(err => { if (root()) root().innerHTML = `<div class="sp-empty">불러오지 못했습니다: ${H(err.message || err)}</div>`; });
  };
  setInterval(() => { if (active() && root() && S.loaded && !document.querySelector(".sp-mo") && !document.activeElement.closest?.(".sp-tb,.sp-chips")) refresh().catch(() => {}); }, 60e3);
  startWatch();
})();
