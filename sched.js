// =====================================================================
// 업무 유틸리티 > 스케줄 알리미  (#/util/sched)
//  - 지정한 날짜·시간(분 단위)에 할 일을 알려주는 개인 알리미. 본인에게만 보입니다.  (테이블 sched_items, RLS: 본인만)
//  - 알림 시간이 지나면 팝업 + 상단 배너로 계속 알려주고, '처리완료'를 눌러야만 멈춥니다. ('확인'은 잠시 닫기)
//  - 내용 · 캡처 이미지 붙여넣기(Ctrl+V) · 파일 첨부                                    (저장소 sched-files, 본인 폴더만)
//  - 쇼핑몰 뱃지 · 로고 · 판매자 사이트 바로가기: 전 직원 공통 설정                        (lookup ns "sched/malls")
// index.html 의 rocket-po.js 아래에 <script src="sched.js"></script>
// =====================================================================
(() => {
  "use strict";
  const ROUTE = "util/sched", NS = "sched/malls", BUCKET = "sched-files";
  const pad = n => String(n).padStart(2, "0");
  const H = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const say = (m, bad) => { try { toast(m, bad); setTimeout(() => toast(""), 2600); } catch (e) {} };
  const SNZ = 3 * 3600e3, SK = "sched.snooze";   // 팝업 재알림 간격: 3시간
  const snzGet = () => { try { return JSON.parse(localStorage.getItem(SK)) || { t: 0, ids: [] }; } catch (e) { return { t: 0, ids: [] }; } };
  const snzSet = () => { try { localStorage.setItem(SK, JSON.stringify({ t: Date.now() + SNZ, ids: dueList.map(i => String(i.id)) })); } catch (e) {} };
  const snzClear = () => { try { localStorage.removeItem(SK); } catch (e) {} };
  const popNow = () => { const z = snzGet(); return Date.now() > z.t || dueList.some(i => !z.ids.includes(String(i.id))); };   // 3시간 지났거나, 새로 알림이 생긴 경우
  const ago = t => { const m = Math.max(1, Math.round((Date.now() - new Date(t)) / 6e4)); return m < 60 ? m + "분" : m < 1440 ? Math.floor(m / 60) + "시간 " + (m % 60) + "분" : Math.floor(m / 1440) + "일"; };
  const dstr = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const fmt = d => `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const COLORS = ["#e11d74", "#d9480f", "#15803d", "#0f766e", "#6d28d9", "#0369a1", "#b45309", "#be123c", "#4338ca", "#047857", "#a21caf", "#475569"];
  const colorOf = id => { let h = 0; for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return COLORS[h % COLORS.length]; };
  const DEFAULT_MALLS = [   // 주소는 기본값입니다. 쇼핑몰 설정에서 언제든 고칠 수 있어요. (비어 있으면 '판매자 주소 등록' 버튼이 뜸)
    ["naver", "네이버", "https://sell.smartstore.naver.com"], ["domeggook", "도매꾹", "https://domeggook.com"],
    ["kakao-talk", "카카오(톡스토어)", "https://store-sell.kakao.com"], ["kakao-gift", "카카오(선물하기)", ""],
    ["11st", "11번가", "https://soffice.11st.co.kr"], ["lotteon", "롯데온", "https://store.lotteon.com"],
    ["coupang-rocket", "쿠팡(로켓배송)", "https://supplier.coupang.com"], ["coupang-growth", "쿠팡(로켓그로스)", "https://wing.coupang.com"],
    ["ohouse", "오늘의집", ""], ["ably", "에이블리", "https://my.a-bly.com"], ["toss", "토스", "https://shopping-seller.toss.im"],
    ["alwayz", "올웨이즈", "https://alwayzseller.ilevit.com"], ["wadiz", "와디즈", ""], ["aliexpress", "알리익스프레스", ""],
    ["temu", "테무", "https://seller.temu.com"], ["gmarket", "지마켓", "https://www.esmplus.com"], ["auction", "옥션", "https://www.esmplus.com"]];

  // ---------- 상태 ----------
  const S = { uid: null, items: [], malls: [], mallsLoaded: false, mf: "all", q: "", loaded: false, urls: new Map(), snooze: 0, dueIds: "", showDone: 30 };
  const root = () => document.getElementById("sc-root"), layer = () => { let l = document.getElementById("sc-layer"); if (!l) { l = document.createElement("div"); l.id = "sc-layer"; document.body.appendChild(l); } return l; };
  const active = () => location.hash.startsWith("#/" + ROUTE);
  const mallOf = id => S.malls.find(m => m.id === id) || null;
  const D = i => new Date(i.at), isLate = i => !i.done && D(i) <= new Date();
  const own = () => S.items;

  // ---------- 스타일 ----------
  const css = document.createElement("style");
  css.textContent = `
#sc-root{--sp:var(--pri,#4f46e5);--sp2:var(--pri2,#eef0ff);--sl:var(--line,#e5e7eb);--sm:var(--mut,#6b7280);--sc:var(--card,#fff);--sb:var(--bg,#f5f6f8);--st:var(--tx,#16181d)}
.sc-bar{display:flex;gap:8px;align-items:center;margin-bottom:14px;flex-wrap:wrap}.sc-bar .sp{margin-left:auto;display:flex;gap:8px}
.sc-chip{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--sl,#e5e7eb);background:var(--sc,#fff);border-radius:99px;padding:4px 12px 4px 6px;font-size:13px;color:var(--st,#16181d);cursor:pointer;font-family:inherit}
.sc-chip.t{padding:4px 12px;color:var(--sm,#6b7280)}.sc-chip.on{background:var(--sp2,#eef0ff);border-color:var(--sp,#4f46e5);color:var(--sp,#4f46e5);font-weight:700}
.sc-btn{border:1px solid var(--line,#e5e7eb);background:var(--card,#fff);color:var(--tx,#16181d);border-radius:8px;padding:6px 12px;font-size:13.5px;cursor:pointer;white-space:nowrap;font-family:inherit;text-decoration:none;display:inline-flex;align-items:center;gap:4px}
.sc-btn:hover{border-color:var(--pri,#4f46e5);color:var(--pri,#4f46e5)}.sc-btn.go{color:var(--pri,#4f46e5)}.sc-btn.ok{background:var(--ok,#16a34a);border-color:var(--ok,#16a34a);color:#fff}.sc-btn.dg{color:var(--err,#dc2626)}
.sc-pri{border:0;background:var(--pri,#4f46e5);color:#fff;font-weight:700;border-radius:9px;padding:9px 20px;cursor:pointer;font-family:inherit;font-size:14px}.sc-pri:disabled{background:var(--line,#e5e7eb);color:var(--mut,#6b7280);cursor:not-allowed}
.sc-lg{width:22px;height:22px;border-radius:6px;display:grid;place-items:center;font-size:12px;font-weight:800;color:#fff;flex:none;overflow:hidden;background:var(--c,#64748b)}.sc-lg img{width:100%;height:100%;object-fit:contain;background:#fff}.sc-lg.l{width:34px;height:34px;font-size:16px;border-radius:9px}
.sc-mb{display:inline-flex;align-items:center;gap:6px;border-radius:99px;padding:2px 10px 2px 3px;font-size:12.5px;font-weight:700;background:color-mix(in srgb,var(--c) 14%,var(--card,#fff));color:color-mix(in srgb,var(--c) 80%,var(--tx,#16181d))}
.sc-bd{font-size:12px;padding:2px 8px;border-radius:99px;background:var(--bg,#f5f6f8);color:var(--mut,#6b7280);white-space:nowrap}.sc-bd.late{background:var(--err2,#fdecec);color:var(--err,#dc2626);font-weight:700}.sc-bd.soon{background:var(--warn2,#fff4e0);color:var(--warn,#d97706);font-weight:700}.sc-bd.done{background:var(--ok2,#e9f8ee);color:var(--ok,#16a34a);font-weight:700}
.sc-kb{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;align-items:start}.sc-col{background:var(--bg,#f5f6f8);border:1px solid var(--line,#e5e7eb);border-radius:12px;padding:10px;min-height:300px}
.sc-col h4{margin:2px 4px 10px;display:flex;align-items:center;gap:8px;font-size:14px}.sc-col h4 span{font-size:12px;background:var(--card,#fff);border:1px solid var(--line,#e5e7eb);border-radius:99px;padding:0 8px;color:var(--mut,#6b7280)}
.sc-col.late{border-color:var(--err,#dc2626);background:var(--err2,#fdecec)}.sc-col.late h4{color:var(--err,#dc2626)}
.sc-kc{background:var(--card,#fff);border:1px solid var(--line,#e5e7eb);border-radius:10px;padding:11px;margin-bottom:9px;cursor:pointer}.sc-kc:hover{border-color:var(--pri,#4f46e5)}.sc-kc.dn{opacity:.65}.sc-kc.dn .ttl{text-decoration:line-through}
.sc-kc .r1{display:flex;align-items:center;gap:6px;flex-wrap:wrap}.sc-kc .ttl{font-weight:700;margin:6px 0 2px;word-break:break-all}.sc-kc .tm{font-size:12.5px;color:var(--mut,#6b7280)}
.sc-th{display:flex;gap:6px;margin:8px 0;flex-wrap:wrap}.sc-th i{width:54px;height:40px;border-radius:6px;background:var(--pri2,#eef0ff) center/cover no-repeat;display:grid;place-items:center;font-style:normal;font-size:16px;border:1px solid var(--line,#e5e7eb)}
.sc-ft{display:flex;gap:6px;align-items:center;margin-top:9px;flex-wrap:wrap}.sc-ft .ok{margin-left:auto}
.sc-mo{position:fixed;inset:0;background:rgba(10,12,20,.5);z-index:300;display:grid;place-items:center;padding:12px}.sc-mo .sc-card{width:min(560px,96vw);background:var(--card,#fff);color:var(--tx,#16181d);border-radius:14px;padding:18px;max-height:92vh;overflow:auto;box-shadow:0 20px 60px rgba(0,0,0,.35)}
.sc-cp h3{margin:0 0 12px;font-size:16px}.sc-cp label.l{display:block;font-size:12.5px;color:var(--mut,#6b7280);margin:14px 0 6px;font-weight:600}.sc-cp .ti{width:100%;height:40px;font-size:15px;font-weight:600}
.sc-cp input,.sc-cp select,.sc-cp textarea{font:inherit;color:var(--tx,#16181d);background:var(--bg,#f5f6f8);border:1px solid var(--line,#e5e7eb);border-radius:9px;padding:0 10px;height:36px;max-width:100%}.sc-cp textarea{width:100%;height:120px;padding:10px;resize:vertical}
.sc-when{display:flex;gap:8px;flex-wrap:wrap;align-items:center}.sc-when input[type=date]{width:150px}.sc-when select{width:74px}.sc-qk{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}.sc-malls{display:flex;gap:6px;flex-wrap:wrap;max-height:122px;overflow:auto}
.sc-drop{margin-top:8px;border:1.5px dashed var(--line,#e5e7eb);border-radius:10px;padding:10px;text-align:center;color:var(--mut,#6b7280);font-size:13px}.sc-drop.hv{border-color:var(--pri,#4f46e5);background:var(--pri2,#eef0ff);color:var(--pri,#4f46e5)}
.sc-fl{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}.sc-fc{display:flex;align-items:center;gap:6px;background:var(--bg,#f5f6f8);border:1px solid var(--line,#e5e7eb);border-radius:8px;padding:4px 8px;font-size:12.5px}.sc-fc img{width:44px;height:34px;object-fit:cover;border-radius:5px}.sc-fc button{border:0;background:none;color:var(--mut,#6b7280);cursor:pointer;padding:0 2px}
.sc-cf{display:flex;align-items:center;gap:10px;margin-top:16px}.sc-cf .m{flex:1;font-size:12.5px;color:var(--mut,#6b7280)}
.sc-dt .body{white-space:pre-wrap;word-break:break-all;margin:10px 0}.sc-dt img.big{max-width:100%;border-radius:8px;border:1px solid var(--line,#e5e7eb);display:block;margin:8px 0;cursor:zoom-in}
.sc-ban{position:fixed;top:0;left:0;right:0;z-index:250;background:var(--err,#dc2626);color:#fff;padding:8px 18px;display:flex;gap:12px;align-items:center;flex-wrap:wrap;font-size:14px}.sc-ban .sc-btn{background:rgba(255,255,255,.18);border-color:rgba(255,255,255,.5);color:#fff}.sc-ban .sc-mb{background:#fff;color:#16181d}
body.sc-hasban{padding-top:46px}
.sc-pop .h{background:var(--err,#dc2626);color:#fff;margin:-18px -18px 0;padding:14px 18px;font-weight:800;font-size:16px;border-radius:14px 14px 0 0}.sc-pop .it{padding:12px 0;border-bottom:1px solid var(--line,#e5e7eb);display:flex;gap:10px;align-items:center;flex-wrap:wrap}.sc-pop .it .m{flex:1;min-width:180px}.sc-pop .it .t{font-weight:700}
.sc-pop .f{display:flex;gap:10px;align-items:center;margin-top:14px}.sc-pop .f .m{flex:1;font-size:12.5px;color:var(--mut,#6b7280)}
.sc-hid{display:none!important}.sc-mo .sc-card.sc-wide{width:min(760px,96vw)}
.sc-set h3{display:flex;align-items:baseline;gap:8px}.sc-sub{font-size:12px;font-weight:400;color:var(--mut,#6b7280)}.sc-note{margin:0 0 12px;font-size:13px;line-height:1.6;color:var(--mut,#6b7280)}
.sc-add{display:grid;grid-template-columns:1fr 1.4fr auto;gap:8px;padding:10px;border:1px dashed var(--line,#e5e7eb);border-radius:10px;margin-bottom:12px;background:var(--bg,#f5f6f8)}.sc-add input{background:var(--card,#fff)}.sc-add .sc-pri{height:36px;padding:0 16px}
.sc-sh,.sc-sr{display:grid;grid-template-columns:44px 1.1fr 1.7fr 132px;gap:8px;align-items:center}.sc-sh{font-size:12px;color:var(--mut,#6b7280);font-weight:600;padding:0 4px 6px;border-bottom:1px solid var(--line,#e5e7eb)}
.sc-sl{max-height:min(46vh,420px);overflow:auto;margin-right:-6px;padding-right:6px}.sc-sr{padding:7px 4px;border-bottom:1px solid var(--line,#e5e7eb)}.sc-sr input{width:100%;min-width:0}.sc-sr .nm{font-weight:700}
.sc-lgb{position:relative;display:grid;place-items:center;width:40px;height:40px;border-radius:10px;border:1px dashed var(--line,#e5e7eb);cursor:pointer;margin:0}.sc-lgb:hover{border-color:var(--pri,#4f46e5);background:var(--pri2,#eef0ff)}.sc-lgb i{position:absolute;right:-5px;bottom:-5px;width:16px;height:16px;border-radius:50%;background:var(--pri,#4f46e5);color:#fff;font-size:11px;font-style:normal;display:grid;place-items:center;line-height:1}
.sc-sr .ac{display:flex;gap:4px;justify-content:flex-end}.sc-btn.sm{padding:4px 8px;font-size:12px}.sc-btn.dg.sure{background:var(--err,#dc2626);border-color:var(--err,#dc2626);color:#fff}
.sc-sf{display:flex;align-items:center;gap:10px;margin-top:14px;flex-wrap:wrap}.sc-sf .tip{flex:1 1 260px;font-size:12.5px;line-height:1.55;color:var(--mut,#6b7280)}
.sc-mq{position:relative;margin:0 2px 8px}.sc-mq .bx{display:flex;align-items:center;gap:8px;height:36px;border-radius:10px;padding:0 10px;background:rgba(255,255,255,.1);border:1px solid transparent;color:#e4e7fb}.sc-mq .bx:focus-within{border-color:#818cf8;background:rgba(255,255,255,.14)}
.sc-mq input{flex:1;min-width:0;background:none!important;border:0!important;outline:0;color:#fff;font:inherit;font-size:13px;height:auto!important;padding:0!important;box-shadow:none!important}.sc-mq input::placeholder{color:#9ea5cc}.sc-mq .x{display:none;cursor:pointer;color:#9ea5cc;font-size:12px}.sc-mq.has .x{display:block}
.sc-res{margin:6px 2px 12px;background:#1b1f3d;border:1px solid rgba(255,255,255,.1);border-radius:12px;padding:5px;max-height:300px;overflow:auto;flex:none}.sc-res .it{display:flex;align-items:center;gap:9px;padding:6px 7px;border-radius:9px;cursor:pointer}.sc-res .it:hover,.sc-res .it.sel{background:rgba(255,255,255,.09)}
.sc-res .nm{flex:1;min-width:0;font-size:13px;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.sc-res .nm mark{background:none;color:#a5b4fc;font-weight:800}.sc-res .nm small{display:block;font-size:10.5px;color:#8f95b8;overflow:hidden;text-overflow:ellipsis}
.sc-res .go{border:0;border-radius:7px;padding:5px 9px;font:inherit;font-size:12px;font-weight:700;background:#4f46e5;color:#fff;cursor:pointer;white-space:nowrap;height:auto;box-shadow:none}.sc-res .go.no{background:rgba(255,255,255,.1);color:#b9bfe0;font-weight:600}
.sc-res .empty{padding:12px 8px;font-size:12.5px;color:#9ea5cc;line-height:1.7}.sc-res .empty a{color:#a5b4fc;text-decoration:underline}.sc-res .hint{padding:5px 8px 3px;font-size:11px;color:#7f86ab;display:flex;gap:8px}.sc-res .hint kbd{background:rgba(255,255,255,.1);border-radius:4px;padding:1px 5px;font-size:10px}
.sc-res .sc-lg{width:26px;height:26px}
.sc-empty{color:var(--mut,#6b7280);padding:10px}
@media(max-width:900px){.sc-kb{grid-template-columns:1fr}}`;
  document.head.appendChild(css);

  // ---------- 쇼핑몰 표시 ----------
  const LG = (m, l) => `<span class="sc-lg ${l ? "l" : ""}" style="--c:${m ? colorOf(m.id) : "#64748b"}">${m && m.logo ? `<img src="${H(m.logo)}" alt="">` : H(m ? m.name[0] : "·")}</span>`;
  const MB = m => `<span class="sc-mb" style="--c:${m ? colorOf(m.id) : "#64748b"}">${LG(m)}${H(m ? m.name : "기타")}</span>`;
  const urlOf = m => { const u = (m && m.url || "").trim(); return !u ? "" : /^https?:\/\//i.test(u) ? u : "https://" + u; };
  const GO = (m, cls = "") => !m ? "" : urlOf(m) ? `<a class="sc-btn go ${cls}" href="${H(urlOf(m))}" target="_blank" rel="noopener" title="${H(urlOf(m))}">${H(m.name)} 판매자 사이트 ↗</a>` : `<button class="sc-btn ${cls}" data-a="settings">🔗 판매자 주소 등록</button>`;

  // ---------- 데이터 ----------
  const ko = (a, b) => a.name.localeCompare(b.name, "ko");
  async function loadMalls(force) {
    if (S.mallsLoaded && !force) return;
    let rows = await fetchNs(NS);
    if (!rows.length) {   // 처음 한 번: 기본 쇼핑몰 목록 등록 (전 직원 공통)
      await sb.from("lookup").upsert(DEFAULT_MALLS.map(([k, n, u]) => ({ ns: NS, k, v: [n, u, ""] })));
      rows = await fetchNs(NS);
    }
    S.malls = rows.map(r => ({ id: r.k, name: r.v[0], url: r.v[1] || "", logo: r.v[2] || "" })).sort(ko); S.mallsLoaded = true;
  }
  const saveMall = m => sb.from("lookup").upsert({ ns: NS, k: m.id, v: [m.name, m.url, m.logo] });
  async function loadItems() {
    const { data, error } = await sb.from("sched_items").select("*").order("at", { ascending: true });
    if (error) throw error; S.items = data || []; S.loaded = true;
  }
  async function ensureUid() { if (S.uid) return S.uid; const { data } = await sb.auth.getSession(); S.uid = data && data.session ? data.session.user.id : null; return S.uid; }
  async function signed(paths) {
    const need = paths.filter(p => { const c = S.urls.get(p); return !c || c.exp < Date.now(); }); if (!need.length) return;
    const { data } = await sb.storage.from(BUCKET).createSignedUrls(need, 3600);
    (data || []).forEach(x => { if (x.signedUrl) S.urls.set(x.path, { url: x.signedUrl, exp: Date.now() + 3300e3 }); });
  }
  const urlFor = p => (S.urls.get(p) || {}).url || "";
  const isImg = f => /^image\//.test(f.type || "");

  // ---------- 보드 ----------
  const badge = i => i.done ? `<span class="sc-bd done">처리완료</span>` : isLate(i) ? `<span class="sc-bd late">⏰ 알림 중</span>` : (D(i) - Date.now() < 864e5 ? `<span class="sc-bd soon">오늘·내일</span>` : "");
  const card = i => { const m = mallOf(i.mall), fs = i.files || [];
    return `<div class="sc-kc ${i.done ? "dn" : ""}" data-a="open" data-id="${i.id}"><div class="r1">${MB(m)}${badge(i)}</div><div class="ttl">${H(i.title)}</div><div class="tm">${fmt(D(i))}</div>
      ${fs.length ? `<div class="sc-th">${fs.slice(0, 6).map(f => isImg(f) ? `<i style="background-image:url('${H(urlFor(f.path))}')"></i>` : `<i title="${H(f.name)}">📎</i>`).join("")}</div>` : ""}
      <div class="sc-ft">${!i.done && m ? GO(m) : ""}<button class="sc-btn ${i.done ? "" : "ok"} ok" data-a="done" data-id="${i.id}">${i.done ? "되돌리기" : "✓ 처리완료"}</button></div></div>`; };
  function draw() {
    const r = root(); if (!r) return;
    if (!S.loaded) { r.innerHTML = `<div class="sc-empty">불러오는 중...</div>`; return; }
    const q = S.q.trim().toLowerCase(), f = i => (S.mf === "all" || (S.mf === "none" ? !i.mall : i.mall === S.mf)) && (!q || i.title.toLowerCase().includes(q) || (i.body || "").toLowerCase().includes(q));
    const L = own().filter(i => isLate(i) && f(i)), W = own().filter(i => !i.done && !isLate(i) && f(i)), Dn = own().filter(i => i.done && f(i)).sort((a, b) => D(b) - D(a));
    const used = [...new Set(own().map(i => i.mall).filter(Boolean))].map(mallOf).filter(Boolean).sort(ko);
    r.innerHTML = `<div class="sc-bar"><button class="sc-chip t ${S.mf === "all" ? "on" : ""}" data-a="mf" data-m="all">전체</button>${used.map(m => `<button class="sc-chip ${S.mf === m.id ? "on" : ""}" data-a="mf" data-m="${H(m.id)}">${LG(m)}${H(m.name)}</button>`).join("")}
      <div class="sp"><input id="sc-q" placeholder="🔍 검색" value="${H(S.q)}" style="width:170px;height:34px;border:1px solid var(--line,#e5e7eb);border-radius:9px;padding:0 10px;background:var(--card,#fff);color:var(--tx,#16181d);font:inherit"><button class="sc-btn" data-a="settings">⚙ 쇼핑몰 설정</button><button class="sc-pri" data-a="add">＋ 새 알림</button></div></div>
      <div class="sc-kb"><div class="sc-col late"><h4>⏰ 알림 중 <span>${L.length}</span></h4>${L.map(card).join("") || `<div class="sc-empty">밀린 알림이 없습니다 👍</div>`}</div>
      <div class="sc-col"><h4>📅 예정 <span>${W.length}</span></h4>${W.map(card).join("") || `<div class="sc-empty">예정된 알림이 없습니다</div>`}</div>
      <div class="sc-col"><h4>✅ 처리완료 <span>${Dn.length}</span></h4>${Dn.slice(0, S.showDone).map(card).join("")}${Dn.length > S.showDone ? `<button class="sc-btn" data-a="more" style="width:100%">더 보기 (${Dn.length - S.showDone})</button>` : ""}</div></div>`;
    const qi = document.getElementById("sc-q"); if (qi) qi.oninput = () => { S.q = qi.value; const p = qi.selectionStart; draw(); const n = document.getElementById("sc-q"); n.focus(); n.setSelectionRange(p, p); };
  }
  async function refresh(redraw = true) {
    await Promise.all([loadMalls(), loadItems()]);
    await signed(own().flatMap(i => (i.files || []).filter(isImg).slice(0, 6).map(f => f.path)));
    if (redraw && root()) draw(); due();
  }

  // ---------- 모달 ----------
  const modal = (html, cls = "") => { const m = document.createElement("div"); m.className = "sc-mo"; m.innerHTML = `<div class="sc-card ${cls}">${html}</div>`; layer().appendChild(m); m.addEventListener("mousedown", e => { m._d = e.target === m; }); m.addEventListener("click", e => { if (e.target === m && m._d) m.remove(); }); return m; };
  async function resize(file, max = 96) {   // 로고 이미지를 작게 줄여 저장
    const url = URL.createObjectURL(file); const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = url; });
    const k = Math.min(1, max / Math.max(img.width, img.height)), c = document.createElement("canvas"); c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url); return c.toDataURL("image/png");
  }

  // ---------- 작성 / 수정 ----------
  function openForm(item) {
    const edit = !!item, now = new Date(Date.now() + 36e5); now.setMinutes(Math.ceil(now.getMinutes() / 5) * 5, 0, 0);
    const d0 = edit ? D(item) : now; let sel = edit ? item.mall : (S.mf !== "all" && S.mf !== "none" ? S.mf : (S.malls[0] || {}).id || null);
    const keep = edit ? [...(item.files || [])] : [], pend = [];
    const m = modal(`<div class="sc-cp"><h3>${edit ? "알림 수정" : "새 알림"}</h3><label class="l" style="margin-top:0">쇼핑몰</label><div class="sc-malls"><button class="sc-chip t ${sel ? "" : "on"}" data-s="">없음</button>${S.malls.map(x => `<button class="sc-chip ${x.id === sel ? "on" : ""}" data-s="${H(x.id)}">${LG(x)}${H(x.name)}</button>`).join("")}</div>
      <label class="l">할 일</label><input class="ti" placeholder="무엇을 해야 하나요? (예: 행사 이미지 제거)" value="${H(edit ? item.title : "")}">
      <label class="l">알림 일시</label><div class="sc-when"><input type="date" class="dt" value="${dstr(d0)}"><select class="hh">${[...Array(24)].map((_, x) => `<option ${x === d0.getHours() ? "selected" : ""}>${pad(x)}</option>`).join("")}</select>시<select class="mm">${[...Array(12)].map((_, x) => `<option ${x === Math.floor(d0.getMinutes() / 5) ? "selected" : ""}>${pad(x * 5)}</option>`).join("")}</select>분</div>
      <div class="sc-qk"><button class="sc-chip t" data-q="1h">1시간 뒤</button><button class="sc-chip t" data-q="t18">오늘 18:00</button><button class="sc-chip t" data-q="n9">내일 09:00</button><button class="sc-chip t" data-q="m9">다음 주 월 09:00</button></div>
      <label class="l">내용 · 캡처 이미지는 Ctrl+V 로 바로 붙여넣기</label><textarea class="bd" placeholder="내용을 입력하세요. 캡처 화면을 복사해서 여기에 붙여넣으면 이미지가 첨부됩니다.">${H(edit ? item.body : "")}</textarea>
      <div class="sc-drop">📎 파일을 끌어다 놓거나 <u class="pk" style="cursor:pointer;color:var(--pri,#4f46e5)">파일 선택</u><input type="file" multiple hidden></div><div class="sc-fl"></div>
      <div class="sc-cf"><span class="m">알림은 나에게만 보입니다</span><button class="sc-btn" data-a="x">취소</button><button class="sc-pri sv" disabled>${edit ? "수정 저장" : "저장"}</button></div></div>`);
    const $ = s => m.querySelector(s), ti = $(".ti"), sv = $(".sv"), fl = $(".sc-fl"), dp = $(".sc-drop"), fi = $("input[type=file]"), ta = $(".bd");
    const chk = () => { sv.disabled = !ti.value.trim(); }; ti.oninput = chk; chk(); ti.focus();
    const list = () => { fl.innerHTML = keep.map((f, k) => `<span class="sc-fc">${isImg(f) && urlFor(f.path) ? `<img src="${H(urlFor(f.path))}">` : "📎"} ${H(f.name)}<button data-k="${k}">✕</button></span>`).join("") + pend.map((p, k) => `<span class="sc-fc">${p.prev ? `<img src="${p.prev}">` : "📎"} ${H(p.file.name)}<button data-p="${k}">✕</button></span>`).join("");
      fl.querySelectorAll("button").forEach(b => b.onclick = () => { if (b.dataset.k != null) keep.splice(+b.dataset.k, 1); else { const p = pend.splice(+b.dataset.p, 1)[0]; if (p.prev) URL.revokeObjectURL(p.prev); } list(); }); };
    const add = fs => { [...fs].forEach(f => pend.push({ file: f, prev: /^image\//.test(f.type) ? URL.createObjectURL(f) : "" })); list(); };
    list();
    ta.addEventListener("paste", e => { const fs = [...(e.clipboardData ? e.clipboardData.files : [])]; if (!fs.length) return; e.preventDefault(); add(fs.map((f, k) => f.name && f.name !== "image.png" ? f : new File([f], `캡처_${Date.now()}_${k}.png`, { type: f.type }))); });
    dp.ondragover = e => { e.preventDefault(); dp.classList.add("hv"); }; dp.ondragleave = () => dp.classList.remove("hv"); dp.ondrop = e => { e.preventDefault(); dp.classList.remove("hv"); add(e.dataTransfer.files); };
    $(".pk").onclick = () => fi.click(); fi.onchange = () => { add(fi.files); fi.value = ""; };
    m.querySelectorAll("[data-s]").forEach(b => b.onclick = () => { sel = b.dataset.s || null; m.querySelectorAll("[data-s]").forEach(x => x.classList.toggle("on", x === b)); });
    m.querySelectorAll("[data-q]").forEach(b => b.onclick = () => { const q = b.dataset.q, x = new Date(); if (q === "1h") x.setHours(x.getHours() + 1); if (q === "t18") x.setHours(18, 0); if (q === "n9") { x.setDate(x.getDate() + 1); x.setHours(9, 0); } if (q === "m9") { x.setDate(x.getDate() + ((8 - x.getDay()) % 7 || 7)); x.setHours(9, 0); }
      $(".dt").value = dstr(x); $(".hh").value = pad(x.getHours()); $(".mm").value = pad(Math.floor(x.getMinutes() / 5) * 5); });
    m.querySelector('[data-a="x"]').onclick = () => m.remove();
    sv.onclick = async () => {
      sv.disabled = true; sv.textContent = "저장 중..."; const uid = await ensureUid();
      try {
        const files = [...keep];
        for (const p of pend) { const ext = (p.file.name.match(/\.[A-Za-z0-9]{1,8}$/) || [""])[0], path = `${uid}/${Date.now()}_${Math.random().toString(36).slice(2, 8)}${ext}`;
          const { error } = await sb.storage.from(BUCKET).upload(path, p.file, { contentType: p.file.type || "application/octet-stream" }); if (error) throw error; files.push({ path, name: p.file.name, type: p.file.type || "", size: p.file.size }); }
        const row = { title: ti.value.trim(), mall: sel, at: new Date(`${$(".dt").value}T${$(".hh").value}:${$(".mm").value}`).toISOString(), body: ta.value, files };
        if (edit) { const gone = (item.files || []).filter(f => !keep.some(k => k.path === f.path)).map(f => f.path); const { error } = await sb.from("sched_items").update({ ...row, done: false, done_at: null }).eq("id", item.id); if (error) throw error; if (gone.length) await sb.storage.from(BUCKET).remove(gone); }
        else { const { error } = await sb.from("sched_items").insert(row); if (error) throw error; }
        pend.forEach(p => p.prev && URL.revokeObjectURL(p.prev)); m.remove(); say(edit ? "수정했습니다." : "알림을 저장했습니다."); await refresh();
      } catch (err) { sv.disabled = false; sv.textContent = edit ? "수정 저장" : "저장"; say("저장 실패: " + (err.message || err), true); }
    };
  }

  // ---------- 상세 ----------
  function openDetail(id) {
    const i = own().find(x => String(x.id) === String(id)); if (!i) return; const mm = mallOf(i.mall), fs = i.files || [];
    signed(fs.map(f => f.path)).then(() => { if (m.isConnected) paint(); });
    const m = modal("", "sc-dt");
    const paint = () => { m.firstElementChild.innerHTML = `<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">${MB(mm)}${badge(i)}</div><h3 style="margin:10px 0 2px;font-size:18px;word-break:break-all">${H(i.title)}</h3><div style="color:var(--mut,#6b7280);font-size:13px">${fmt(D(i))}</div>
      ${i.body ? `<div class="body">${H(i.body)}</div>` : ""}${fs.filter(isImg).map(f => `<img class="big" data-a="zoom" src="${H(urlFor(f.path))}" alt="">`).join("")}
      <div class="sc-fl">${fs.filter(f => !isImg(f)).map(f => `<a class="sc-fc" href="${H(urlFor(f.path))}" target="_blank" rel="noopener" download="${H(f.name)}">📎 ${H(f.name)}</a>`).join("")}</div>
      <div class="sc-cf">${mm ? GO(mm) : ""}<span class="m"></span><button class="sc-btn dg" data-x="del">삭제</button><button class="sc-btn" data-x="edit">수정</button><button class="sc-btn ok" data-x="done">${i.done ? "되돌리기" : "✓ 처리완료"}</button></div>`;
      m.querySelector('[data-x="edit"]').onclick = () => { m.remove(); openForm(i); };
      m.querySelector('[data-x="done"]').onclick = async () => { await setDone(i.id, !i.done); m.remove(); };
      const dl = m.querySelector('[data-x="del"]'); dl.onclick = async () => { if (!dl.dataset.s) { dl.dataset.s = 1; dl.textContent = "정말 삭제?"; return; } await removeItem(i); m.remove(); };
      m.querySelectorAll('[data-a="zoom"]').forEach(im => im.onclick = () => window.open(im.src, "_blank", "noopener")); };
    paint();
  }
  async function setDone(id, v) { const { error } = await sb.from("sched_items").update({ done: v, done_at: v ? new Date().toISOString() : null }).eq("id", id); if (error) return say(error.message, true); await refresh(); }
  async function removeItem(i) { const { error } = await sb.from("sched_items").delete().eq("id", i.id); if (error) return say(error.message, true); const ps = (i.files || []).map(f => f.path); if (ps.length) await sb.storage.from(BUCKET).remove(ps); say("삭제했습니다."); await refresh(); }

  // ---------- 쇼핑몰 설정 (추가 · 삭제 · 이름/주소/로고) ----------
  const resort = () => S.malls.sort(ko);
  function openSettings() {
    const m = modal("", "sc-wide"), keepScroll = () => { const l = m.querySelector(".sc-sl"); return l ? l.scrollTop : 0; };
    const paint = (top) => {
      m.firstElementChild.innerHTML = `<div class="sc-cp sc-set"><h3>쇼핑몰 설정 <span class="sc-sub">전 직원 공통 · ${S.malls.length}개</span></h3>
        <p class="sc-note">쇼핑몰을 추가·삭제하고 이름, 판매자 사이트 주소, 로고를 관리합니다.<br>여기서 바꾸면 모든 직원의 알리미와 왼쪽 「쇼핑몰 바로가기」에 바로 반영돼요.</p>
        <div class="sc-add"><input class="an" placeholder="새 쇼핑몰 이름 (예: 무신사)"><input class="au" placeholder="판매자 사이트 주소 (선택)"><button class="sc-pri ad" disabled>＋ 추가</button></div>
        <div class="sc-sh"><span>로고</span><span>쇼핑몰</span><span>판매자 사이트 주소</span><span></span></div>
        <div class="sc-sl">${S.malls.map((x, k) => `<div class="sc-sr"><label class="sc-lgb" title="클릭해서 로고 이미지 올리기">${LG(x, 1)}<i>＋</i><input class="sc-hid" type="file" accept="image/*" data-k="${k}"></label>
          <input class="nm" data-n="${k}" value="${H(x.name)}"><input class="ur" data-u="${k}" value="${H(x.url)}" placeholder="https://">
          <span class="ac">${x.logo ? `<button class="sc-btn sm" data-rl="${k}">로고 삭제</button>` : ""}<button class="sc-btn sm dg" data-del="${k}">삭제</button></span></div>`).join("") || `<div class="sc-empty">등록된 쇼핑몰이 없습니다. 위에서 추가해 주세요.</div>`}</div>
        <div class="sc-sf"><span class="tip">💡 로고 칸을 누르면 이미지를 올릴 수 있어요. 파일 이름을 쇼핑몰 이름으로(예: 네이버.png) 만들면 여러 개를 한 번에 올릴 수 있어요.</span>
        <label class="sc-btn">🖼 로고 한 번에 올리기<input class="sc-hid" type="file" accept="image/*" multiple id="sc-bulk"></label><button class="sc-pri" data-x="close">닫기</button></div></div>`;
      const sl = m.querySelector(".sc-sl"); if (top) sl.scrollTop = top;
      const $ = s => m.querySelector(s), an = $(".an"), au = $(".au"), ad = $(".ad"); an.oninput = () => { ad.disabled = !an.value.trim(); };
      const add = async () => { const n = an.value.trim(); if (!n) return; if (S.malls.some(x => x.name === n)) return say("이미 있는 쇼핑몰 이름입니다.", true);
        const x = { id: "m" + Date.now().toString(36), name: n, url: au.value.trim(), logo: "" }; const { error } = await saveMall(x); if (error) return say("추가 실패: " + error.message, true);
        S.malls.push(x); resort(); say(`${n} 추가 완료`); paint(); draw(); sbDraw(); }; ad.onclick = add; an.onkeydown = au.onkeydown = e => { if (e.key === "Enter") add(); };
      $('[data-x="close"]').onclick = () => m.remove();
      m.querySelectorAll("[data-k]").forEach(i => i.onchange = async () => { const f = i.files[0]; if (!f) return; const x = S.malls[+i.dataset.k]; try { x.logo = await resize(f); await saveMall(x); say(`${x.name} 로고 저장`); paint(keepScroll()); draw(); sbDraw(); } catch (e) { say("로고 저장 실패: " + (e.message || e), true); } });
      m.querySelectorAll("[data-rl]").forEach(b => b.onclick = async () => { const x = S.malls[+b.dataset.rl]; x.logo = ""; await saveMall(x); paint(keepScroll()); draw(); sbDraw(); });
      m.querySelectorAll("[data-u]").forEach(i => i.onchange = async () => { const x = S.malls[+i.dataset.u]; x.url = i.value.trim(); const { error } = await saveMall(x); if (error) return say(error.message, true); say(`${x.name} 주소 저장`); draw(); sbDraw(); });
      m.querySelectorAll("[data-n]").forEach(i => i.onchange = async () => { const x = S.malls[+i.dataset.n], v = i.value.trim(); if (!v) { i.value = x.name; return; } if (S.malls.some(y => y !== x && y.name === v)) { i.value = x.name; return say("이미 있는 이름입니다.", true); }
        x.name = v; const { error } = await saveMall(x); if (error) return say(error.message, true); resort(); say("이름 저장"); paint(keepScroll()); draw(); sbDraw(); });
      m.querySelectorAll("[data-del]").forEach(b => b.onclick = async () => { const x = S.malls[+b.dataset.del]; if (!b.dataset.s) { b.dataset.s = 1; b.textContent = "정말 삭제?"; b.classList.add("sure"); setTimeout(() => { if (b.isConnected) { delete b.dataset.s; b.textContent = "삭제"; b.classList.remove("sure"); } }, 3000); return; }
        const { error } = await sb.from("lookup").delete().eq("ns", NS).eq("k", x.id); if (error) return say("삭제 실패: " + error.message, true);
        S.malls.splice(S.malls.indexOf(x), 1); if (S.mf === x.id) S.mf = "all"; say(`${x.name} 삭제 (기존 알림은 「기타」로 표시돼요)`); paint(keepScroll()); draw(); sbDraw(); });
      $("#sc-bulk").onchange = async ev => { const norm = s => s.replace(/\.[^.]+$/, "").replace(/[\s()（）_\-]/g, "").toLowerCase(); let n = 0, miss = [];
        for (const f of ev.target.files) { const nm = norm(f.name), x = S.malls.find(y => norm(y.name) === nm) || S.malls.find(y => nm && (norm(y.name).includes(nm) || nm.includes(norm(y.name)))); if (!x) { miss.push(f.name); continue; } try { x.logo = await resize(f); await saveMall(x); n++; } catch (e) { miss.push(f.name); } }
        say(`로고 ${n}개 저장${miss.length ? ` · 이름이 맞지 않아 건너뜀: ${miss.join(", ")}` : ""}`, !!miss.length && !n); paint(keepScroll()); draw(); sbDraw(); };
    };
    paint();
  }

  // ---------- 왼쪽 메뉴 맨 위: 쇼핑몰 바로가기 검색 ----------
  const CHO = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ", cho = t => [...t].map(c => { const k = c.charCodeAt(0) - 44032; return k >= 0 && k < 11172 ? CHO[Math.floor(k / 588)] : c; }).join("");
  const sb_ = { sel: 0, list: [], at: 0 };
  const hl = (n, t) => { const i = t ? n.toLowerCase().indexOf(t.toLowerCase()) : -1; return i < 0 ? H(n) : H(n.slice(0, i)) + "<mark>" + H(n.slice(i, i + t.length)) + "</mark>" + H(n.slice(i + t.length)); };
  function sbDraw() {
    const inp = document.getElementById("sc-mqi"), res = document.getElementById("sc-mres"), box = document.getElementById("sc-mq"); if (!inp || !res) return;
    const t = inp.value.trim(), tl = t.toLowerCase(); box.classList.toggle("has", !!inp.value);
    if (!box.classList.contains("open")) { res.style.display = "none"; return; }
    sb_.list = S.malls.filter(x => !t || x.name.toLowerCase().includes(tl) || cho(x.name).includes(t) || (x.url || "").toLowerCase().includes(tl)); if (sb_.sel >= sb_.list.length) sb_.sel = 0;
    res.style.display = "block";
    res.innerHTML = sb_.list.length ? `<div class="hint"><span>${t ? sb_.list.length + "개 찾음" : "전체 " + sb_.list.length + "개"}</span><span style="margin-left:auto"><kbd>↑↓</kbd> <kbd>Enter</kbd> 열기</span></div>` + sb_.list.map((x, i) => `<div class="it ${i === sb_.sel ? "sel" : ""}" data-i="${i}">${LG(x)}<span class="nm">${hl(x.name, t)}<small>${x.url ? H(x.url.replace(/^https?:\/\//, "")) : "주소 미등록"}</small></span>${urlOf(x) ? `<button class="go">이동 ↗</button>` : `<button class="go no">주소 등록</button>`}</div>`).join("")
      : `<div class="empty">「${H(t)}」와 맞는 쇼핑몰이 없어요.<br><a href="#/${ROUTE}" data-sbset>쇼핑몰 설정에서 추가하기</a></div>`;
  }
  function sbOpen(x) {
    if (!x) return; const inp = document.getElementById("sc-mqi"), box = document.getElementById("sc-mq");
    if (urlOf(x)) window.open(urlOf(x), "_blank", "noopener"); else { S.openSet = true; if (active() && root()) { S.openSet = false; openSettings(); } else location.hash = "#/" + ROUTE; }
    if (inp) { inp.value = ""; inp.blur(); } if (box) box.classList.remove("open"); sbDraw();
  }
  function mountSb() {
    const f = document.getElementById("sbfind"); if (!f || document.getElementById("sc-mq")) return;
    f.insertAdjacentHTML("beforebegin", `<div class="sc-mq" id="sc-mq"><div class="bx">🛒<input id="sc-mqi" placeholder="쇼핑몰 바로가기" autocomplete="off"><span class="x">✕</span></div></div><div class="sc-res" id="sc-mres" style="display:none"></div>`);
    const inp = document.getElementById("sc-mqi"), box = document.getElementById("sc-mq"), res = document.getElementById("sc-mres");
    const reload = () => { if (Date.now() - sb_.at > 30e3) { sb_.at = Date.now(); loadMalls(true).then(sbDraw).catch(() => {}); } };
    inp.onfocus = () => { box.classList.add("open"); sb_.sel = 0; sbDraw(); reload(); };
    inp.oninput = () => { sb_.sel = 0; box.classList.add("open"); sbDraw(); };
    inp.onkeydown = e => { if (e.key === "ArrowDown") { sb_.sel = Math.min(sb_.list.length - 1, sb_.sel + 1); sbDraw(); e.preventDefault(); } else if (e.key === "ArrowUp") { sb_.sel = Math.max(0, sb_.sel - 1); sbDraw(); e.preventDefault(); } else if (e.key === "Enter") sbOpen(sb_.list[sb_.sel]); else if (e.key === "Escape") { box.classList.remove("open"); inp.blur(); sbDraw(); } };
    box.querySelector(".x").onclick = () => { inp.value = ""; inp.focus(); sbDraw(); };
    res.onclick = e => { if (e.target.closest("[data-sbset]")) { e.preventDefault(); S.openSet = true; box.classList.remove("open"); if (active() && root()) { S.openSet = false; openSettings(); } else location.hash = "#/" + ROUTE; sbDraw(); return; } const i = e.target.closest(".it"); if (i) sbOpen(sb_.list[+i.dataset.i]); };
    document.addEventListener("mousedown", e => { if (!e.target.closest("#sc-mq,#sc-mres") && box.isConnected) { box.classList.remove("open"); sbDraw(); } });
    if (!S.mallsLoaded) ensureUid().then(u => u && loadMalls()).then(sbDraw).catch(() => {});
  }
  let raf = 0; new MutationObserver(() => { if (raf) return; raf = requestAnimationFrame(() => { raf = 0; mountSb(); }); }).observe(document.body, { childList: true, subtree: true });
  mountSb();

  // ---------- 알림: 팝업 + 배너 (사이트 어느 화면에서든) ----------
  let dueList = [], watching = false;
  async function due() {
    if (!(await ensureUid())) return;
    const { data, error } = await sb.from("sched_items").select("id,title,mall,at,done").eq("done", false).lte("at", new Date().toISOString()).order("at", { ascending: true });
    if (error) return; dueList = data || []; paintDue();
  }
  const dueKey = () => dueList.map(i => i.id).join(",");
  function paintDue() {
    let b = document.getElementById("sc-ban"); const n = dueList.length;
    document.querySelectorAll('a[href="#/' + ROUTE + '"] .r').forEach(e => { e.innerHTML = n ? `<span class="sc-bd late" style="background:#dc2626;color:#fff">${n}</span>` : ""; });
    if (!n) { if (b) b.remove(); document.body.classList.remove("sc-hasban"); closePop(); snzClear(); return; }
    if (!b) { b = document.createElement("div"); b.id = "sc-ban"; b.className = "sc-ban"; document.body.appendChild(b); }
    document.body.classList.add("sc-hasban");
    b.innerHTML = `<b>🔔 처리하지 않은 알림 ${n}건</b>${dueList.slice(0, 2).map(i => `<span style="display:inline-flex;gap:6px;align-items:center">${MB(mallOf(i.mall))} ${H(i.title)}</span>`).join("")}${n > 2 ? `<span>외 ${n - 2}건</span>` : ""}<span style="margin-left:auto;display:flex;gap:8px">${active() ? "" : `<a class="sc-btn" href="#/${ROUTE}">스케줄 알리미로 이동</a>`}<button class="sc-btn" data-b="pop">알림 보기</button></span>`;
    b.querySelector('[data-b="pop"]').onclick = () => showPop(true);
    if (popNow() && !document.getElementById("sc-pop")) showPop(false);
  }
  const closePop = () => { const p = document.getElementById("sc-pop"); if (p) p.remove(); };
  async function showPop() {
    if (!dueList.length) return; await loadMalls().catch(() => {}); closePop();
    const m = modal(`<div class="sc-pop"><div class="h">🔔 처리하지 않은 알림 ${dueList.length}건</div>${dueList.map(i => { const mm = mallOf(i.mall); return `<div class="it">${MB(mm)}<div class="m"><div class="t">${H(i.title)}</div><div style="font-size:12.5px;color:var(--mut,#6b7280)">${fmt(new Date(i.at))} · ${ago(i.at)} 지남</div></div>${GO(mm)}<button class="sc-btn ok" data-d="${i.id}">✓ 처리완료</button></div>`; }).join("")}
      <div class="f"><span class="m">확인을 눌러도 처리완료 전까지 3시간마다 다시 알려드려요</span><button class="sc-btn" data-p="ok">확인</button><a class="sc-pri" href="#/${ROUTE}" data-p="go" style="text-decoration:none">알리미로 이동</a></div></div>`, "sc-pop");
    m.id = "sc-pop"; m.style.zIndex = 400;
    const snooze = () => { snzSet(); m.remove(); };
    m.querySelector('[data-p="ok"]').onclick = snooze; m.querySelector('[data-p="go"]').onclick = snooze;
    m.addEventListener("click", e => { if (e.target === m) snzSet(); });
    m.querySelectorAll("[data-d]").forEach(b => b.onclick = async () => { b.disabled = true; const { error } = await sb.from("sched_items").update({ done: true, done_at: new Date().toISOString() }).eq("id", b.dataset.d); if (error) { b.disabled = false; return say(error.message, true); } if (S.loaded) { const it = S.items.find(x => String(x.id) === b.dataset.d); if (it) it.done = true; if (root()) draw(); } await due(); if (dueList.length) showPop(); });
  }
  function startWatch() {
    if (watching) return; watching = true;
    const tick = () => { due().catch(() => {}); }; setInterval(tick, 30e3);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) tick(); });
    sb.auth.onAuthStateChange((_, s) => { if (!s) { dueList = []; S.uid = null; S.loaded = false; S.items = []; paintDue(); } else setTimeout(tick, 500); });
    setTimeout(tick, 1500);
    window.addEventListener("hashchange", () => { setTimeout(paintDue, 50); });
  }

  // ---------- 화면 이벤트 ----------
  function onClick(e) {
    const t = e.target.closest("[data-a]"); if (!t) return; const a = t.dataset.a;
    if (a === "mf") { S.mf = t.dataset.m; draw(); } else if (a === "add") openForm(); else if (a === "settings") openSettings(); else if (a === "more") { S.showDone += 30; draw(); }
    else if (a === "done") { e.stopPropagation(); const i = own().find(x => String(x.id) === t.dataset.id); if (i) setDone(i.id, !i.done); }
    else if (a === "open") { if (e.target.closest("a,button")) return; openDetail(t.dataset.id); }
  }

  // ---------- 왼쪽 메뉴 + 라우팅 ----------
  const link = a => `<a class="rw ${a === ROUTE ? "on" : ""}" href="#/${ROUTE}" title="스케줄 알리미"><span class="ic">🗓</span><span class="lb">스케줄 알리미</span><span class="r">${dueList.length ? `<span class="sc-bd late" style="background:#dc2626;color:#fff">${dueList.length}</span>` : ""}</span></a>`;
  const baseTop = window.UtilTop;
  window.UtilTop = a => (baseTop ? baseTop(a) : "") + link(a);
  const base = window.QuoteView;
  window.QuoteView = shell => {
    if (!location.hash.startsWith("#/" + ROUTE)) return base(shell);
    shell(ROUTE, `<div class="ph"><div><h1>스케줄 알리미</h1><div class="sub"><span>정한 시간에 할 일을 알려드려요. 처리완료를 눌러야 알림이 멈추고, 내가 쓴 알림은 나에게만 보여요.</span></div></div></div><div id="sc-root"></div>`);
    const r = root(); r.addEventListener("click", onClick); S.mf = "all";
    draw(); if (S.openSet) { S.openSet = false; setTimeout(() => loadMalls().then(openSettings), 0); }
    ensureUid().then(() => refresh()).catch(err => { if (root()) root().innerHTML = `<div class="sc-empty">불러오지 못했습니다: ${H(err.message || err)}</div>`; });
  };
  startWatch();
})();
