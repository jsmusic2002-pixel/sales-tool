const sb = supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY);
const $ = (s, e = document) => e.querySelector(s);
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const app = $("#app");
let user = null, last = null; // last: 마지막 변환 결과(프로그램별 다시 받기용)

const fetchNs = async ns => {            // 1000행 제한을 넘기는 테이블도 전부 가져오기
  const all = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from("lookup").select("k,v").eq("ns", ns).order("k").range(from, from + 999);
    if (error) throw error;
    all.push(...data);
    if (data.length < 1000) return all;
  }
};
const fetchRecent = async (ns, n) => {   // 최신 날짜부터 n개 (대시보드용)
  const { data, error } = await sb.from("lookup").select("k,v").eq("ns", ns).order("k", { ascending: false }).range(0, n - 1);
  if (error) throw error;
  return data;
};
// ---------- N배송 3PL 이용료 → 택배 1건당 원가 ----------
// 저장: lookup ns "naver-ecount/n3pl", k = YYYYMM, v = [이용료(부가세 별도, 청구서 금액), 건수(비우면 자동)]. 매출·원가가 부가세 포함이라 계산할 때 10%를 더함. 저장된 집계는 그대로 두고 불러올 때마다 계산하므로 이용료를 넣거나 고치면 지난 날짜에도 바로 반영됨
const N3PL = "naver-ecount/n3pl", N3PL_CODE = "02096", OLD_SHIP_COST = 3193, N3PL_VAT = 1.1;   // OLD_SHIP_COST: 2026-12-30 이전 플레이오토 집계에 쓰인 일반 택배비(01921) 입고단가
const monthAdd = (m, d) => { const t = +m.slice(0, 4) * 12 + (+m.slice(4, 6) - 1) + d; return String(Math.floor(t / 12)) + String(t % 12 + 1).padStart(2, "0"); };
const monthLabel = m => `${+m.slice(0, 4) !== new Date().getFullYear() ? m.slice(0, 4) + "년 " : ""}${+m.slice(4, 6)}월`;
const toNum = v => Number(String(v ?? "").replace(/[^0-9.]/g, "")) || 0;
// 하루 집계의 택배비 한 줄에서 N배송 건수 (예전 집계에는 건수가 따로 없어 '전체 건수 − 일반 택배 원가 ÷ 3,193원'으로 되살림)
const n3plCount = (p, x) => x.length > 4 ? x[4] || 0 : p.id === "naver-ecount" ? x[1] : p.id === "emp-ecount" && x.length > 3 && /^스마트스토어/.test(x[0]) ? Math.max(0, Math.round(x[1] - x[3] / OLD_SHIP_COST)) : 0;
const load3pl = async (dashCount = {}) => {
  const fees = (await fetchNs(N3PL)).map(r => ({ m: r.k, fee: toNum(r.v[0]), n: toNum(r.v[1]) })).filter(x => /^\d{6}$/.test(x.m) && x.fee > 0).sort((a, b) => a.m < b.m ? -1 : 1);
  await Promise.all(fees.map(async x => {
    x.auto = !x.n; if (x.n) return;
    const a = `${x.m.slice(0, 4)}-${x.m.slice(4)}-01`, nx = monthAdd(x.m, 1), { data, error } = await sb.from("ecount_sales").select("qty").eq("item_code", N3PL_CODE).gte("sale_date", a).lt("sale_date", `${nx.slice(0, 4)}-${nx.slice(4)}-01`).limit(1000);
    if (error) throw error;
    x.n = Math.max((data || []).reduce((t, r) => t + Number(r.qty || 0), 0), dashCount[x.m] || 0);   // 이카운트 수집이 밀렸으면 대시보드 건수 사용
  }));
  const ok = fees.filter(x => x.n > 0); ok.forEach(x => { x.unit = x.fee * N3PL_VAT / x.n; });
  // 그 달 이용료가 있으면 실제 단가, 없으면 그 이전 가장 최근 달의 단가(추정)
  const of = day => { const m = day.slice(0, 6), hit = ok.filter(x => x.m <= m).pop(); return hit ? { ...hit, est: hit.m !== m } : null; };
  return { fees: ok, of, has: m => fees.some(x => x.m === m) };
};
// 월이 바뀌었는데 전월 이용료가 없으면 입력칸을, 있으면 적용 중인 건당 원가를 보여줌. day = YYYYMMDD
const draw3pl = async (host, day, after) => {
  if (!host) return;
  const token = host._t = {};
  try {
    const F = await load3pl(); if (host._t !== token) return;
    const m = day.slice(0, 6), prev = monthAdd(m, -1), u = F.of(day), won = x => Math.round(x).toLocaleString() + "원";
    const link = `<a href="#/naver-ecount/t/n3pl">이용료 보기·수정</a>`;
    const line = u ? `N배송 택배 원가: 건당 <b>${won(u.unit)}</b> (${monthLabel(u.m)} 3PL 이용료 ${won(u.fee)} + 부가세 10% = ${won(u.fee * N3PL_VAT)} ÷ ${u.n.toLocaleString()}건)${u.est ? ` · ${monthLabel(m)} 이용료를 입력하기 전까지 쓰는 추정값` : ""}` : "";
    const need = F.fees.length && prev >= F.fees[0].m && !F.has(prev) && !F.has(m);
    if (!need) { host.innerHTML = line ? `<p class="mut" style="margin:0 0 12px;font-size:13px">${line} · ${link}</p>` : ""; return; }
    host.innerHTML = `<div role="alert" style="background:#fff4e5;color:#8a4b00;border:1px solid #f3c98b;border-radius:10px;padding:12px 14px;margin:0 0 14px;font-size:13.5px">
      <b>${monthLabel(prev)} N배송 3PL 이용료를 입력해 주세요 (부가세 별도 금액)</b>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:8px 0"><input id="n3fee" inputmode="numeric" placeholder="예: 12,165,436" aria-label="${monthLabel(prev)} N배송 3PL 이용료 (부가세 별도)" style="width:170px;margin:0;text-align:right"> 원 <button class="btn sm" type="button" id="n3save">저장</button><span id="n3vat"></span></div>
      <div>아직 청구 전이면 비워 두고 그대로 진행하세요. ${line}</div></div>`;
    const inp = host.querySelector("#n3fee"), btn = host.querySelector("#n3save");
    inp.oninput = () => { const v = inp.value.replace(/\D/g, ""); inp.value = v ? Number(v).toLocaleString() : ""; host.querySelector("#n3vat").textContent = v ? `부가세 포함 ${won(v * N3PL_VAT)}으로 계산` : ""; };
    inp.onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); btn.click(); } };
    btn.onclick = async () => {
      const fee = toNum(inp.value); if (!fee) return toast("이용료 금액을 입력하세요.", true);
      btn.disabled = true;
      const { error } = await sb.from("lookup").upsert({ ns: N3PL, k: prev, v: [String(fee), ""] });
      if (error) { btn.disabled = false; return toast("저장하지 못했습니다: " + error.message, true); }
      toast(`${monthLabel(prev)} N배송 3PL 이용료를 저장했습니다.`); if (after) after(); else draw3pl(host, day);
    };
  } catch (e) { if (host._t === token) host.innerHTML = `<p class="mut" style="margin:0 0 12px">N배송 3PL 이용료를 불러오지 못했습니다: ${esc(e.message || e)}</p>`; }
};
const todayKey = () => { const d = new Date(); return "" + d.getFullYear() + String(d.getMonth() + 1).padStart(2, "0") + String(d.getDate()).padStart(2, "0"); };
// 매출 대시보드: 매출처(플레이오토·로켓그로스)별로 따로 저장된 하루 집계를 날짜별로 합침 → { rows, sources, feeIn }
const loadSales = async n => {
  const src = PLUGINS.filter(p => p.dashSource), got = await Promise.all(src.map(p => fetchRecent(`${p.id}/sales`, n))), by = new Map();
  got.forEach((rows, i) => rows.forEach(r => { const v = r.v && r.v[0]; if (v && Array.isArray(v.sales)) { if (!by.has(r.k)) by.set(r.k, []); by.get(r.k).push({ i, v }); } }));
  const costed = v => v.sales.some(x => x.length > 5);
  const cnt = {}; for (const [k, list] of by) for (const x of list) for (const s of x.v.ship || []) cnt[k.slice(0, 6)] = (cnt[k.slice(0, 6)] || 0) + n3plCount(src[x.i], s);
  const F = await load3pl(cnt);
  const shipOf = (k, x) => (x.v.ship || []).map(s => {   // N배송 택배비 원가 = 건수 × 건당 원가
    const n = n3plCount(src[x.i], s), u = n && F.of(k); return s.length < 4 ? s : [s[0], s[1], s[2], Math.round(s[3] + (u ? n * u.unit : 0))];
  });
  const rows = [...by].map(([k, list]) => {
    const cost = list.every(x => costed(x.v) || !x.v.sales.length);   // 원가가 저장되지 않은 매출처가 섞인 날은 순수익을 계산하지 않음(원가 0으로 부풀려지지 않게)
    return { k, v: [{ sales: list.flatMap(x => cost ? x.v.sales : x.v.sales.map(s => s.slice(0, 5))), ship: list.flatMap(x => shipOf(k, x)) }] };
  });
  // 고른 날짜들의 N배송 택배비 원가 기준 안내문 (N배송 건이 없거나 순수익을 계산하지 않은 날만 있으면 빈 문자열)
  const shipNote = ks => {
    const use = new Map();
    for (const k of ks) { const u = F.of(k), list = by.get(k); if (u && list && list.some(x => (x.v.ship || []).some(s => s.length > 3 && n3plCount(src[x.i], s) > 0))) use.set(k.slice(0, 6), u); }
    const base = (m, u) => !u.est ? `해당 월(${monthLabel(m)})` : u.m === monthAdd(m, -1) ? `전월(${monthLabel(u.m)})` : `최근 입력 월(${monthLabel(u.m)})`, list = [...use].sort((x, y) => x[0] < y[0] ? -1 : 1);
    if (!list.length) return "";
    return `스마트스토어 순수익의 N배송 택배비 원가는 ${list.length === 1 ? base(...list[0]) : list.map(([m, u]) => `${monthLabel(m)}분은 ${base(m, u)}`).join(", ")} N배송 3PL 이용료의 건당 평균값으로 산정했습니다`;
  };
  return { rows, shipNote, feeIn: src.flatMap(p => p.dashSource.feeIn || []), sources: src.map((p, i) => ({ id: p.id, label: p.dashSource.label, daily: p.dashSource.daily !== false, days: got[i].map(r => r.k) })) };
};
window.loadSales = loadSales;
// 쇼핑몰별 수수료율(%) — [DB]거래처 기준. 네이버 N배송은 같은 스토어의 수수료율을 따름(dashSource.rateOf)
const loadRates = async p => {
  const rates = {};
  if (p.dashRates) for (const r of await fetchNs(`${p.id}/${p.dashRates.ns}`)) rates[r.k] = Number(r.v[p.dashRates.index]) || 0;
  for (const x of PLUGINS) for (const [shop, base] of Object.entries((x.dashSource || {}).rateOf || {})) if (!(shop in rates)) rates[shop] = rates[base] || 0;
  return rates;
};
window.loadRates = loadRates;
// 이카운트 결과 행 → 대시보드 집계 { sales: [쇼핑몰, 품목코드, 품목명, 수량, 금액, 원가, 원가없음], ship: [쇼핑몰, 건수, 금액, 원가] }
const statsFromOut = (p, r, maps, master) => {
  const d = p.dashSource, shipCode = d.ship ? String((maps.settings["택배비 품목코드"] || [])[0] || d.ship).trim() : null;
  const cost = c => { const x = Number(String((master[c] || [])[1] ?? "").replace(/,/g, "")); return x > 0 ? x : 0; };
  const sale = new Map(), ship = new Map(), noCost = new Map();
  for (const x of r.out) {
    const code = String(x[10] ?? "").trim(), shop = d.shop || r.shops[x[2]], q = Number(x[12]) || 0, amt = (Number(x[15]) || 0) + (Number(x[16]) || 0), u = cost(code);
    if (shipCode && code === shipCode) { const e = ship.get(shop) || [shop, 0, 0, 0, 0]; e[1] += q; e[2] += amt; if (d.n3pl) e[4] += q; else e[3] += q * u; ship.set(shop, e); continue; }
    const k = shop + "\u0000" + code, nm = String(x[11] || (master[code] || [])[0] || (d.nameOf && d.nameOf(code, maps)) || code);
    let e = sale.get(k); if (!e) sale.set(k, e = [shop, code, nm, 0, 0, 0, 0]);
    e[3] += q; e[4] += amt; e[5] += q * u; if (!u) { e[6] = 1; noCost.set(code, nm); }
  }
  if (noCost.size) r.notes.push(`입고단가가 없거나 0인 품목 ${noCost.size}개는 원가 0으로 계산되어 대시보드 순수익이 실제보다 높게 나옵니다: ${[...noCost.values()].slice(0, 5).join(", ")}${noCost.size > 5 ? " 외" : ""} ([DB]품목코드의 입고단가를 확인하세요)`);
  return { sales: [...sale.values()], ship: [...ship.values()] };
};
// 하루 집계 저장. 같은 파일을 다시 변환하면 그 파일 몫만 바꾸고, 다른 파일이면 새로 덮어쓴 뒤 이전 몫을 돌려줌(화면에서 '합치기' 가능)
const saveDash = async (p, date, stats, files, old) => {
  const ns = `${p.id}/sales`, f = [...files].sort().join(" | "), cur = { f, sales: stats.sales, ship: stats.ship };
  let parts = [cur], replaced = null;
  if (p.dashSource && p.dashSource.fromOut) {
    if (old) parts = [...old, cur];
    else {
      const { data, error } = await sb.from("lookup").select("v").eq("ns", ns).eq("k", date).maybeSingle(); if (error) throw error;
      const v = data && data.v && data.v[0], was = v ? (v.parts || [{ f: v.f || "", sales: v.sales, ship: v.ship || [] }]) : [];
      if (was.some(x => x.f === f)) parts = was.map(x => x.f === f ? cur : x); else if (was.length) replaced = was;
    }
  }
  const v = { sales: parts.flatMap(x => x.sales), ship: parts.flatMap(x => x.ship || []), f }; if (parts.length > 1) v.parts = parts;
  const { error } = await sb.from("lookup").upsert({ ns, k: date, v: [v] }); if (error) throw error;
  return { replaced, n: parts.length };
};
const toast = (m, bad) => { const t = $("#toast"); if (t) t.innerHTML = m ? `<div class="toast ${bad ? "bad" : ""}">${esc(m)}</div>` : ""; };

// ---------- 로그인 ----------
function loginView(msg = "") {
  app.innerHTML = `<form class="card login"><h2>로그인</h2>${msg ? `<div class="toast bad">${esc(msg)}</div>` : ""}
    <input id="id" placeholder="아이디" autocomplete="username" required><input id="pw" type="password" placeholder="비밀번호" autocomplete="current-password" required>
    <button style="width:100%">로그인</button></form>`;
  $("form").onsubmit = async e => {
    e.preventDefault();
    let email = $("#id").value.trim(); if (!email.includes("@")) email += "@" + CONFIG.ID_DOMAIN;
    const { error } = await sb.auth.signInWithPassword({ email, password: $("#pw").value });
    if (error) loginView("아이디 또는 비밀번호가 올바르지 않습니다.");
  };
}

// ---------- 레이아웃 ----------
function shell(active, body) {
  const mainT = PLUGINS.flatMap(p => p.tables.filter(t => t.main).map(t => ({ p, t })));   // 모든 프로그램이 같이 쓰는 표 → 맨 위 '메인DB' 메뉴
  const dashNav = PLUGINS.some(p => p.dashboard) ? `<a class="rw ${active === "sales-dash" ? "on" : ""}" href="#/sales-dash" title="매출 대시보드"><span class="ic">📊</span><span class="lb">매출 대시보드</span></a>` : "";   // 모든 매출을 모아 보는 화면 → 공통
  const mainNav = mainT.length ? `<div class="grp">공통</div>${dashNav}<div class="maindb"><div class="mh"><span>★</span><span class="lb">메인DB</span><i>공통</i></div>` + mainT.map(({ p, t }) => `<a href="#/${p.id}/t/${t.ns}" class="${active === p.id + "/t/" + t.ns ? "on" : ""}" title="${esc(t.title)}"><span>${esc(t.title)}</span><small>${esc(t.mainNote || "")}</small></a>`).join("") + `</div>` : "";
  // 담당자별 섹션 (새 프로그램을 추가하면 아래 items 에 플러그인 id 와 메뉴 이름만 넣으면 됩니다)
  const SECTIONS = [
    { title: "이준의", icon: "준", items: [["emp-ecount", "플레이오토 (EMP)"], ["coupang-ecount", "쿠팡 (로켓그로스)"], ["coupang-rocket-ecount", "쿠팡 (로켓배송)"]] },
    { title: "오상일", icon: "531", items: [["naver-ecount", "네이버 (N배송)"], ["temu-ecount", "테무"], ["appstory-ecount", "앱스토리몰"], ["marketfriends-ecount", "마켓프렌즈"]] },
  ];
  const listed = new Set(SECTIONS.flatMap(x => x.items.map(i => i[0])));
  const extra = PLUGINS.filter(p => !listed.has(p.id));
  const secs = extra.length ? [...SECTIONS, { title: "기타", icon: "…", items: extra.map(p => [p.id, p.name]) }] : SECTIONS;
  const shut = new Set(JSON.parse(localStorage.getItem("sbShut") || "[]"));
  const idx = [{ l: "재고 알림 대시보드", g: "홈", h: "#/home" }, { l: "매출 대시보드", g: "공통", h: "#/sales-dash" }];   // Ctrl+K 검색 목록
  mainT.forEach(({ p, t }) => idx.push({ l: t.title, g: "메인DB", h: `#/${p.id}/t/${t.ns}` }));
  const progNav = (p, label, n) => {
    const mine = active.startsWith(p.id + "/"), tbls = p.tables.filter(t => !t.main);
    idx.push({ l: label + " · 파일 업로드", g: "변환", h: `#/${p.id}/run` });
    tbls.forEach(t => idx.push({ l: label + " · " + t.title, g: "DB 관리", h: `#/${p.id}/t/${t.ns}` }));
    const head = `<a class="prog ${mine ? "on" : ""}" href="#/${p.id}/run" data-pid="${p.id}" title="${esc(label)}"><span class="d"></span><span class="lb">${esc(label)}</span><span class="st pill mut" data-st>…</span></a>`;
    if (!mine) return head;
    return head + `<div class="open"><a class="sub ${active === p.id + "/run" ? "on" : ""}" href="#/${p.id}/run">파일 업로드</a>
      ${tbls.length ? `<div class="sub" style="cursor:default">${esc(p.dbLabel || "DB 관리")}<span class="r pill mut">${tbls.length}</span></div><div class="chips2">${tbls.map(t => `<a href="#/${p.id}/t/${t.ns}" class="${active === p.id + "/t/" + t.ns ? "on" : ""}" title="${esc(t.title)}">${esc(t.title)}</a>`).join("")}</div>` : ""}</div>`;
  };
  const nav = `<div class="grp">이카운트 매출 변환</div>` + secs.map((sec, n) => {
    const items = sec.items.map(([id, label]) => [PLUGINS.find(p => p.id === id), label]).filter(([p]) => p);
    return `<div class="sec c${n % 4} ${shut.has(sec.title) && !items.some(([p]) => active.startsWith(p.id + "/")) ? "shut" : ""}" data-sec="${esc(sec.title)}"><div class="sh" title="${esc(sec.title)}"><div class="av ${sec.icon.length > 2 ? "n" : ""}">${esc(sec.icon)}</div><span class="nm">${esc(sec.title)}</span><span class="cnt">${items.length}</span><span class="car">▾</span></div><div class="pg">${items.map(([p, l]) => progNav(p, l, n)).join("")}</div></div>`;
  }).join("");
  idx.push({ l: "견적서", g: "업무 유틸리티", h: "#/util/quote" }, { l: "발주 체크", g: "업무 유틸리티", h: "#/util/order" }, { l: "플레이오토 판독기", g: "정아람", h: "#/util/pa" }, { l: "테무 발주서 변환기", g: "정아람", h: "#/util/temu-po" }, { l: "로켓그로스 입고생성", g: "업무 유틸리티", h: "#/util/rgin" });
  window.__menuIdx = idx;
  const util = `<div class="grp">업무 유틸리티</div>${window.UtilTop ? window.UtilTop(active) : ""}
    <a class="rw ${active === "util/quote" ? "on" : ""}" href="#/util/quote" title="견적서"><span class="ic">🧾</span><span class="lb">견적서</span></a>
    <a class="rw ${active === "util/order" ? "on" : ""}" href="#/util/order" title="발주 체크"><span class="ic">📦</span><span class="lb">발주 체크</span><span class="r" data-oc-badge>${window.OcBadge ? window.OcBadge() : ""}</span></a>`;
  const nick = (meName || user.email.split("@")[0]);
  document.body.classList.toggle("wrapall", localStorage.getItem("wrapAll") === "1");
  app.innerHTML = `<div class="layout"><aside>
    <div class="top"><a href="#/home" class="bt" title="홈(재고 알림 대시보드)으로 이동"><div class="logo">📈</div><span class="ttl">영업팀 업무 허브</span></a></div>
    <div class="find" id="sbfind" title="메뉴 검색 (Ctrl+K)">⌕ <span>메뉴 검색</span><kbd>Ctrl K</kbd></div>
    <div class="scroll">
      <a class="rw ${active === "home" ? "on" : ""}" href="#/home" title="재고 알림 대시보드"><span class="ic">🏠</span><span class="lb">재고 알림 대시보드</span><span class="r" data-sa-badge>${saBadge()}</span></a>
      ${mainNav}${nav}${window.PaNav ? window.PaNav(active) : ""}${util}${window.RgUtil ? window.RgUtil(active) : ""}
    </div>
    <div class="me"><div class="av">${esc([...nick][0] || "")}</div><div><b>${esc(nick)}</b><small>${esc(user.email)}</small></div><a href="#" class="out" id="out" title="로그아웃">⎋</a></div></aside><main><div id="toast"></div>${body}</main></div>`;
  $("#out").onclick = e => { e.preventDefault(); sb.auth.signOut(); };
  $("#sbfind").onclick = openFind;
  document.querySelectorAll("aside .sec .sh").forEach(h => h.onclick = () => {
    const s = h.parentElement, on = s.classList.toggle("shut"), set = new Set(JSON.parse(localStorage.getItem("sbShut") || "[]"));
    on ? set.add(s.dataset.sec) : set.delete(s.dataset.sec); localStorage.setItem("sbShut", JSON.stringify([...set]));
  });
  paintStatus(); loadStatus(); loadMeName();
}

// ---- 표 보기 (한 줄 / 이름 전체) 전환 버튼 — 표가 있는 화면의 도구줄에서 사용 ----
const segHtml = () => { const w = localStorage.getItem("wrapAll") === "1"; return `<div class="seg" data-wrapseg title="긴 품목명을 한 줄로 줄일지, 전체를 줄바꿈해서 볼지 선택"><button type="button" data-w="0" class="${w ? "" : "on"}">한 줄</button><button type="button" data-w="1" class="${w ? "on" : ""}">이름 전체</button></div>`; };
const bindSeg = () => document.querySelectorAll("[data-wrapseg] button").forEach(b => b.onclick = () => { localStorage.setItem("wrapAll", b.dataset.w); document.body.classList.toggle("wrapall", b.dataset.w === "1"); document.querySelectorAll("[data-wrapseg] button").forEach(x => x.classList.toggle("on", x === b)); });
window.segHtml = segHtml; window.bindSeg = bindSeg;

// ---- 메뉴: 프로그램별 '최근 변환' 상태 표시 (오늘 ✓ / N일 전 / 기록 없음) ----
let stMap = null, stAt = 0, meName = null, saUnread = 0;
const saBadge = () => (saUnread ? `<span class="pill red">${saUnread > 99 ? "99+" : saUnread}</span>` : "");
window.setSaUnread = n => { saUnread = n || 0; document.querySelectorAll("[data-sa-badge]").forEach(el => el.innerHTML = saBadge()); };
function paintStatus() {
  document.querySelectorAll("aside [data-st]").forEach(el => {
    const t = stMap && stMap[el.closest("[data-pid]").dataset.pid];
    if (!stMap) { el.textContent = ""; el.className = "st"; return; }
    if (!t) { el.textContent = "기록 없음"; el.className = "st pill mut"; return; }
    const d0 = x => { const d = new Date(x); d.setHours(0, 0, 0, 0); return d.getTime(); }, days = Math.round((d0(Date.now()) - d0(t)) / 864e5);
    el.textContent = days <= 0 ? "오늘 ✓" : `${days}일 전`; el.className = "st pill " + (days <= 0 ? "ok" : "warn");
    el.title = "마지막 변환 " + fmtT(t);
  });
}
async function loadStatus(force) {
  if (!force && stMap && Date.now() - stAt < 60000) return;
  try {
    const { data, error } = await sb.from("lookup").select("ns,v").eq("k", "runs").in("ns", PLUGINS.map(p => p.id + "/_meta"));
    if (error) throw error;
    const m = {}; for (const r of data) { const t = r.v && r.v[0] && r.v[0].t; if (t) m[r.ns.split("/")[0]] = t; }
    stMap = m; stAt = Date.now(); paintStatus();
  } catch (e) { console.warn("변환 상태", e); }
}
async function loadMeName() {
  if (meName || !user) return;
  try {
    const { data } = await sb.from("stock_alert_users").select("name").eq("user_id", user.id).maybeSingle();
    if (data && data.name) { meName = data.name; const b = $("aside .me b"), a = $("aside .me .av"); if (b) b.textContent = meName; if (a) a.textContent = [...meName][0]; }
  } catch (e) { /* 이름이 없으면 이메일 앞부분 */ }
}

// ---- Ctrl+K 메뉴 검색 ----
function openFind() {
  if ($("#kov")) return;
  const ov = document.createElement("div"); ov.id = "kov";
  ov.innerHTML = `<div id="kbox"><input id="kin" placeholder="이동할 메뉴를 입력하세요 (예: 쿠팡, 품목, 발주)" autocomplete="off"><div id="klist"></div></div>`;
  document.body.append(ov);
  const inp = $("#kin"), list = $("#klist"); let cur = 0, hit = [];
  const draw = () => {
    const q = inp.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    hit = (window.__menuIdx || []).filter(x => q.every(w => (x.l + " " + x.g).toLowerCase().includes(w))).slice(0, 30);
    if (cur >= hit.length) cur = 0;
    list.innerHTML = hit.map((x, i) => `<a href="${x.h}" class="${i === cur ? "on" : ""}">${esc(x.l)}<small>${esc(x.g)}</small></a>`).join("") || `<div class="e">일치하는 메뉴가 없어요</div>`;
    list.querySelectorAll("a").forEach(a => a.onclick = close);
  };
  const close = () => { ov.remove(); document.removeEventListener("keydown", key, true); };
  const key = e => {
    if (e.key === "Escape") { e.preventDefault(); close(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); cur = Math.min(cur + 1, hit.length - 1); draw(); list.querySelector(".on")?.scrollIntoView({ block: "nearest" }); }
    else if (e.key === "ArrowUp") { e.preventDefault(); cur = Math.max(cur - 1, 0); draw(); list.querySelector(".on")?.scrollIntoView({ block: "nearest" }); }
    else if (e.key === "Enter" && hit[cur]) { e.preventDefault(); location.hash = hit[cur].h; close(); }
  };
  ov.onmousedown = e => { if (e.target === ov) close(); };
  document.addEventListener("keydown", key, true); inp.oninput = () => { cur = 0; draw(); }; draw(); inp.focus();
}
document.addEventListener("keydown", e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k" && user) { e.preventDefault(); openFind(); } });
// 긴 글이 '…' 로 잘린 칸에 마우스를 올리면 전체 내용을 말풍선(title)으로 보여줌
document.addEventListener("mouseover", e => { const td = e.target.closest && e.target.closest("td"); if (td && !td.title && td.scrollWidth > td.clientWidth + 1) td.title = td.textContent.trim(); });

// ---------- 변환 화면 ----------
// ---- 매칭 실패 품목: 변환 화면 안에서 바로 등록 (메뉴 이동 없음) ----
// errorLinks 항목: { label, ns, when(정규식|함수: 이 버튼을 권장), solo(함수: true 면 이 버튼만 표시), inline: {kind:"pick"|"set", master:{plugin,ns}, items:"표이름"} }
const tokOf = t => String(t).toLowerCase().replace(/선택\s*\d+\s*[:：]\s*\d*\s*\./g, " ").replace(/\/\s*\d+\s*개\s*$/, "").replace(/[★☆\[\]()]/g, " ").split(/[\s\/,+]+/).filter(Boolean);
const rankBy = (tk, items, hay, n = 8) => {   // 단어가 많이 겹치는 순으로 후보 정렬 (모두 겹치면 '일치')
  const out = [];
  for (const it of items) { const h = hay(it).toLowerCase(); let c = 0; for (const x of tk) if (h.includes(x)) c++; if (c) out.push([c, it]); }
  out.sort((a, b) => b[0] - a[0] || hay(a[1]).length - hay(b[1]).length);
  return out.slice(0, n).map(([c, it]) => ({ it, full: c === tk.length }));
};
const lkTest = (w, e) => !w ? false : typeof w === "function" ? !!w(e) : w.test(e);
const nsCache = {};
const getNs = async key => nsCache[key] || (nsCache[key] = await fetchNs(key));
function parseSegs(e) {   // 쉼표로 구분된 '이름/N개' → 세트 구성 후보
  const parts = e.split(/,\s*/).map(x => x.trim()).filter(Boolean);
  if (parts.length > 1) return parts.map(x => ({ src: x, qty: +((x.match(/\/\s*(\d+)\s*개\s*$/) || [])[1] || 1), q: tokOf(x).join(" "), name: null }));
  const m = e.match(/(\d+(?:\s*\+\s*\d+)+)/);   // ★1+1★ 같은 표기
  return [{ src: e, qty: m ? m[1].split("+").reduce((a, b) => a + (+b || 0), 0) : 2, q: tokOf(e.replace(/\d+(?:\s*\+\s*\d+)+/, " ")).join(" "), name: null }];
}
async function renderErrs(p) {
  const box = $("#errbox"); if (!box) return;
  if (!last || last.pid !== p.id || !last.errors.length) { box.innerHTML = ""; return; }
  const E = last.errors, done = last.done, n = E.filter(e => done[e]).length, all = n === E.length, links = p.errorLinks || [];
  box.innerHTML = `<h4 class="${all ? "ok" : "err"}" style="display:flex;gap:12px;flex-wrap:wrap;align-items:baseline">${all ? `매칭 실패 ${E.length}건 모두 등록 완료` : p.errorTitle ? esc(p.errorTitle(E.length)) : `매칭 실패 ${E.length}건 (결과 파일에서 빠져 있음)`}
      <span class="mut" style="font-weight:400;font-size:13.5px">처리 ${n} / ${E.length}</span>
      <label style="font-weight:400;font-size:13.5px;color:var(--mut);margin-left:auto"><input type="checkbox" id="eopen" ${last.onlyOpen ? "checked" : ""}> 미처리만 보기</label></h4>
    ${all ? `<p><button id="rerun">다시 변환하기</button> <span class="mut">같은 파일로 바로 다시 변환합니다</span></p>` : `<p class="mut" style="margin-top:0">${p.errorHelp ? esc(p.errorHelp) : "버튼을 누르면 이 자리에서 바로 등록할 수 있습니다. 모두 등록한 뒤 '다시 변환하기'를 누르세요."}</p>`}
    <table>` + E.map((e, i) => {
      if (last.onlyOpen && done[e]) return "";
      const avail = links.filter(l => (!l.only || l.only(e)) && !(l.skip && l.skip(e))), solo = avail.find(l => lkTest(l.solo, e)), show = solo ? [solo] : avail, pri = solo || avail.find(l => lkTest(l.when, e)) || avail[0];
      return `<tr style="${done[e] ? "background:var(--pri2)" : ""}"><td style="white-space:normal;word-break:break-all">${done[e] ? `<span class="ok" style="font-weight:700">✓ 처리 완료</span> ` : ""}${esc(e)}${done[e] ? `<div class="mut" style="margin-top:2px">→ ${esc(done[e].label)}</div>` : ""}</td>
        <td style="white-space:nowrap;width:1%">${done[e] ? `<button class="btn sm ghost" data-undo="${i}">되돌리기</button>` : show.map(l => `<button class="btn sm ${l === pri ? "" : "ghost"}" data-reg="${i}" data-l="${links.indexOf(l)}">${esc(l.label)}</button>`).join(" ")}</td></tr>
        <tr id="ep${i}" hidden><td colspan="2" style="white-space:normal"></td></tr>`;
    }).join("") + `</table>`;
  $("#eopen").onchange = ev => { last.onlyOpen = ev.target.checked; renderErrs(p); };
  if ($("#rerun")) $("#rerun").onclick = () => $(last && last.mode === "ec" ? "#goec" : "#go").click();
  box.querySelectorAll("[data-undo]").forEach(b => b.onclick = async () => {
    const e = E[+b.dataset.undo], d = done[e]; if (!d) return;
    const { error } = await sb.from("lookup").delete().eq("ns", d.ns).eq("k", d.k || e); if (error) return toast(error.message, true);
    delete nsCache[d.ns]; delete done[e]; toast("등록을 되돌렸습니다."); renderErrs(p);
  });
  box.querySelectorAll("[data-reg]").forEach(b => b.onclick = async () => {
    const i = +b.dataset.reg, l = links[+b.dataset.l], row = $("#ep" + i), cell = row.firstElementChild;
    if (!row.hidden && row.dataset.l === b.dataset.l) { row.hidden = true; return; }
    row.hidden = false; row.dataset.l = b.dataset.l; cell.innerHTML = `<span class="mut">불러오는 중...</span>`;
    const e = E[i], full = `${p.id}/${l.ns}`;
    const finishAs = async (k, v, label) => {
      const { error } = await sb.from("lookup").upsert({ ns: full, k, v }); if (error) return toast(error.message, true);
      delete nsCache[full]; done[e] = { ns: full, k, label }; toast("등록했습니다."); renderErrs(p);
    };
    const finish = (v, label) => finishAs(e, v, label);
    const open = `<a class="btn sm ghost" href="#/${p.id}/t/${l.ns}?new=${encodeURIComponent(p.errorKey ? p.errorKey(e) : e)}">DB 표에서 직접 열기 →</a>`;
    try {
      if (l.inline && ["pick", "price", "set"].includes(l.inline.kind)) {
        // ── 통일 패널: 제목 · 입력 · 진행/저장 (품목매칭 · 특별매칭 · 판매가 공통) ──
        const kind = l.inline.kind;
        const PANEL = (ic, ti, body, foot) => `<div class="mp"><div class="mp-h"><div class="mp-ic">${ic}</div><h4>${ti}</h4><span class="mp-src" title="${esc(e)}">${esc(e)}</span></div><div class="mp-b">${body}</div><div class="mp-f">${foot}</div></div><div style="margin-top:8px">${open}</div>`;
        const STEP = (key, v, sm) => `<div class="mp-st${sm ? " sm" : ""}" data-s="${key}"><button type="button" data-d="-1">−</button><input type="number" min="1" value="${v}"><button type="button" data-d="1">+</button></div>`;
        const PROG = (ok, all, extra) => `<div class="mp-prog"><div class="mp-bar"><i style="width:${all ? ok / all * 100 : 0}%"></i></div><span>${ok} / ${all} ${extra}</span></div>`;
        const wireStep = (key, get, set) => { const w = cell.querySelector(`[data-s="${key}"]`); if (!w) return; w.querySelectorAll("button").forEach(b => b.onclick = () => set(get() + +b.dataset.d)); w.querySelector("input").onchange = ev => set(+ev.target.value || 1); };
        const wireSearch = (inp, dd, list, onPick) => {
          const draw = () => { const h = list(inp.value); dd.hidden = false;
            dd.innerHTML = h.map((o, j) => `<div data-j="${j}"><span>${esc(o.label)}</span>${o.code ? `<span class="cd">${esc(o.code)}</span>` : ""}${o.full ? `<small>일치</small>` : ""}</div>`).join("") || `<div class="emp">일치하는 SKU가 없습니다</div>`;
            dd.querySelectorAll("[data-j]").forEach(d => d.onmousedown = ev => { ev.preventDefault(); onPick(h[+d.dataset.j]); }); };
          inp.oninput = draw; inp.onfocus = draw; inp.onblur = () => setTimeout(() => { dd.hidden = true; }, 120);
        };
        const SKUROW = (k, st, qtyCol, canDel, ph) => `<div class="mp-rw${qtyCol ? "" : " one"}"><div class="mp-no${st.name ? " ok" : ""}">${qtyCol ? k + 1 : ""}</div>${st.name
          ? `<div class="mp-ch"><span class="ck">✓</span><b title="${esc(st.name)}">${esc(st.name)}</b>${st.code ? `<span class="mut" style="font-size:12px">${esc(st.code)}</span>` : ""}<button type="button" data-re="${k}">변경</button></div>`
          : `<div class="mp-cb"><input class="mp-q" data-k="${k}" placeholder="${ph}" title="${esc(st.src || "")}" value="${esc(st.q || "")}" autocomplete="off"><div class="mp-dd" data-dd="${k}" hidden></div></div>`}
          ${qtyCol ? `<div class="mp-qt">${STEP("q" + k, st.qty, true)}<span class="mut">개</span></div>${canDel ? `<button type="button" class="mp-rm" title="삭제" data-del="${k}">✕</button>` : "<span></span>"}` : ""}</div>`;
        if (kind === "pick") {
          const m = (await getNs(`${l.inline.master.plugin || p.id}/${l.inline.master.ns}`)).filter(r => r.v[3] !== "NO");
          const st = { name: null, code: "", r: null, q: tokOf(e).join(" ") };
          const draw = () => {
            cell.innerHTML = PANEL("🔎", "SKU 선택", `<div class="mp-cols" style="grid-template-columns:30px 1fr"><span></span><span>SKU</span></div>${SKUROW(0, st, false, false, "SKU 이름·코드 검색")}`,
              PROG(st.name ? 1 : 0, 1, "선택") + `<button type="button" class="mp-save" ${st.name ? "" : "disabled"}>저장</button>`);
            const inp = cell.querySelector(".mp-q"), re = cell.querySelector("[data-re]");
            if (re) re.onclick = () => { st.name = null; draw(); };
            if (inp) { wireSearch(inp, cell.querySelector("[data-dd]"), q => { st.q = q; return rankBy(tokOf(q), m, r => `${r.k} ${r.v[0]} ${r.v[2] || ""}`, 8).map(h => ({ label: h.it.v[0], code: h.it.k, full: h.full, r: h.it })); }, o => { st.name = o.label; st.code = o.code; st.r = o.r; draw(); }); inp.focus(); }
            cell.querySelector(".mp-save").onclick = () => { const r = st.r; finish([r.k, r.v[0]], `${r.v[0]} (${r.k})`); };
          };
          draw();
        } else if (kind === "price") {
          const pr = l.inline.parse(e); let val = "";
          const num = () => +val.replace(/,/g, "") || 0;
          cell.innerHTML = PANEL("₩", "판매가 입력", `<div class="mp-cols" style="grid-template-columns:1fr"><span>판매가 (VAT 포함 단가)</span></div><div class="mp-pr"><input type="text" inputmode="numeric" placeholder="0"><b>원</b></div>`,
            `<div class="mp-prog"><div class="mp-bar"><i style="width:0"></i></div><span class="mp-pn">0 / 1 입력</span></div><button type="button" class="mp-save" disabled>저장</button>`);
          const inp = cell.querySelector(".mp-pr input"), sv = cell.querySelector(".mp-save"), bar = cell.querySelector(".mp-bar i"), pn = cell.querySelector(".mp-pn");
          const go = () => { if (!(num() > 0)) return toast("판매가를 입력하세요.", true); finishAs(pr.k, [pr.name, num()], `${num().toLocaleString()}원`); };
          inp.oninput = () => { const d = inp.value.replace(/\D/g, ""); val = d ? (+d).toLocaleString() : ""; inp.value = val; sv.disabled = !(num() > 0); bar.style.width = num() > 0 ? "100%" : "0"; pn.textContent = `${num() > 0 ? 1 : 0} / 1 입력`; };
          inp.onkeydown = ev => { if (ev.key === "Enter") go(); }; sv.onclick = go; inp.focus();
        } else {
          const names = (await getNs(`${p.id}/${l.inline.items}`)).map(r => r.k), segs = parseSegs(e); let split = null;
          const total = () => segs.reduce((a, g) => a + Math.max(1, g.qty), 0);
          const setN = n => { n = Math.min(20, Math.max(1, n)); while (segs.length < n) segs.push({ src: "", qty: 1, q: "", name: null }); segs.length = n; draw(); };
          const draw = () => {
            const ok = segs.filter(g => g.name).length, tot = total(), sp = split ?? tot, all = ok === segs.length;
            cell.innerHTML = PANEL("🧩", "특별매칭",
              `<div class="mp-cnt"><label>구성 품목 수</label>${STEP("n", segs.length)}<span class="mut">종류</span></div>
               <div class="mp-cols"><span></span><span>SKU</span><span>수량</span><span></span></div>${segs.map((g, k) => SKUROW(k, g, true, segs.length > 1, "SKU 이름·코드 검색")).join("")}`,
              PROG(ok, segs.length, `선택 · 총 ${tot}개`) + `<div class="mp-sp">금액 나누기${STEP("sp", sp, true)}행</div><button type="button" class="mp-save" ${all ? "" : "disabled"}>저장</button>`);
            wireStep("n", () => segs.length, setN); wireStep("sp", () => split ?? tot, v => { split = Math.max(1, v); draw(); });
            segs.forEach((g, k) => wireStep("q" + k, () => g.qty, v => { g.qty = Math.max(1, v); draw(); }));
            cell.querySelectorAll("[data-del]").forEach(b => b.onclick = () => { segs.splice(+b.dataset.del, 1); draw(); });
            cell.querySelectorAll("[data-re]").forEach(b => b.onclick = () => { segs[+b.dataset.re].name = null; draw(); });
            cell.querySelectorAll(".mp-q").forEach(inp => { const k = +inp.dataset.k; wireSearch(inp, cell.querySelector(`[data-dd="${k}"]`), q => { segs[k].q = q; return rankBy(tokOf(q), names, n => n, 8).map(h => ({ label: h.it, code: "", full: h.full })); }, o => { segs[k].name = o.label; draw(); }); });
            cell.querySelector(".mp-save").onclick = () => { const items = segs.flatMap(g => Array(Math.max(1, g.qty)).fill(g.name)), sp2 = split ?? tot; finish([String(sp2), items.join("\n")], `특별매칭 ${items.length}개 품목 (분리수 ${sp2})`); };
          };
          draw();
        }
      } else cell.innerHTML = `<div class="mut" style="margin-bottom:8px">이 항목은 DB 표에서 등록합니다.</div>${open}`;
    } catch (err) { cell.innerHTML = `<span class="err">불러오기 실패: ${esc(err.message || err)}</span>`; }
  });
}
// 엑셀 비밀번호: 이 탭 메모리에만 잠시 보관 (브라우저·서버 어디에도 저장 안 함, 새로고침하면 사라짐)
const PW = {};
function runView(p) {
  const today = new Date().toISOString().slice(0, 10);
  const prev = last && last.pid === p.id ? last : null;
  const dbT = p.tables.find(t => !t.main);
  const inputs = p.inputs || [{ id: "file", label: p.input }];
  shell(p.id + "/run", `<div class="ph"><div><h1>${esc(p.name)}</h1><div class="sub"><span>${esc(p.name)} 파일을 이카운트 웹자료올리기 양식으로 변환합니다</span><span>🔒 파일은 이 컴퓨터에서만 처리돼요</span></div></div>
    <div class="act">${p.dashboard ? `<a class="btn w" href="#/sales-dash">매출 대시보드</a>` : ""}${dbT ? `<a class="btn w" href="#/${p.id}/t/${dbT.ns}">${esc(p.dbLabel || "DB 관리")}</a>` : ""}</div></div>
    <div class="runlay"><div class="runmain"><div class="card p0">
      <div class="step"><div class="no">1</div><div style="flex:1">${inputs.map(i => `<h4>${esc(i.label)}</h4>
        <label class="drop" data-for="in_${i.id}"><input type="file" id="in_${i.id}" accept=".xls,.xlsx,.csv" ${i.multiple ? "multiple" : ""}><b>파일을 여기에 끌어놓거나 클릭해서 선택</b><span class="fn">선택된 파일 없음</span></label>
        ${i.password ? `<div class="filepw"><input type="password" id="pw_${i.id}" class="pwin" placeholder="🔒 엑셀 비밀번호 (걸려 있으면 입력)" autocomplete="new-password" value="${esc(PW[p.id + "/" + i.id] || "")}"></div>` : ""}`).join('<div style="height:12px"></div>')}</div></div>
      <div class="step"><div class="no">2</div><div><h4>${esc(p.dateLabel || "정산 날짜")}</h4><input type="date" id="date" value="${today}"><div class="hint">${esc(p.dateHint || "이카운트 일자와 파일명에 사용돼요")}</div>${p.dashSource && p.dashSource.n3pl ? `<div id="n3pl" style="margin-top:10px"></div>` : ""}</div></div>
      <div class="step" style="align-items:center"><div class="no">3</div><div style="flex:1"><h4 style="margin:0">변환하기</h4></div><div style="display:flex;gap:8px;flex-wrap:wrap"><button id="go" class="pri" style="height:40px;padding:0 22px">변환하기 (엑셀)</button><button id="goec" class="pri" style="height:40px;padding:0 22px;background:#059669;border-color:#059669" title="이카운트 웹 자료올리기 화면에 붙여넣을 수 있게 복사해요">변환하기 (이카운트)</button></div></div>
    </div><div id="res">${prev ? prev.html : ""}</div>${p.dashboard ? "" : `<div id="dash"></div>`}</div><div class="runrail"><div id="meta" class="metawrap"></div></div></div>`);
  if ($("#n3pl")) { const f = () => { const d = $("#date").value.replace(/-/g, ""); if (d.length === 8) draw3pl($("#n3pl"), d); }; $("#date").addEventListener("change", f); f(); }
  document.querySelectorAll(".drop").forEach(d => {   // 파일 끌어놓기 + 선택한 파일 이름 표시
    const inp = d.querySelector("input"), fn = d.querySelector(".fn");
    const show = () => { const n = [...inp.files].map(f => f.name); fn.textContent = n.length ? n.join(", ") : "선택된 파일 없음"; d.classList.toggle("has", n.length > 0); };
    inp.onchange = () => { show(); const m = p.dateFromFile && inp.files[0] && inp.files[0].name.match(p.dateFromFile); if (m) { const d = m[1]; $("#date").value = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`; } };
    ["dragenter", "dragover"].forEach(ev => d.addEventListener(ev, e => { e.preventDefault(); d.classList.add("over"); }));
    ["dragleave", "drop"].forEach(ev => d.addEventListener(ev, e => { e.preventDefault(); d.classList.remove("over"); }));
    d.addEventListener("drop", e => { if (e.dataTransfer.files.length) { inp.files = e.dataTransfer.files; inp.onchange(); } });
  });
  metaPanel(p);
  document.querySelectorAll(".pwin").forEach(el => el.oninput = () => { PW[p.id + "/" + el.id.slice(3)] = el.value; });
  if (prev) { bindMerge(p, prev); bindDownload(prev); bindCopy(prev); renderErrs(p); if (prev.dashDate) showDash(p, prev.dashDate); }
  const conv = async mode => {
    const specs = p.inputs || [{ id: "file", required: true }], date = $("#date").value.replace(/-/g, "");
    if (!date || specs.some(i => i.required && !$("#in_" + i.id).files.length)) return toast("필수 파일과 날짜를 선택하세요.", true);
    $("#go").disabled = $("#goec").disabled = true; toast("변환 중...");
    try {
      const readBook = async (f, pw) => {   // CSV 는 글자 깨짐 방지를 위해 직접 해석(UTF-8 → 안 되면 EUC-KR)
        let buf = await f.arrayBuffer();
        if (!/\.csv$/i.test(f.name)) {
          if (window.OfficeCrypto && OfficeCrypto.isEncrypted(buf)) {   // 비밀번호가 걸린 엑셀 → 이 브라우저 안에서 풀어서 읽음
            if (pw === undefined) throw new Error(`'${f.name}' 은(는) 비밀번호가 걸린 파일이에요. 엑셀에서 비밀번호를 해제해 저장한 뒤 올려 주세요.`);
            if (!pw) throw new Error(`'${f.name}' 은(는) 비밀번호가 걸린 파일이에요. 파일 선택 옆 칸에 비밀번호를 입력해 주세요.`);
            try { buf = await OfficeCrypto.decrypt(buf, pw); }
            catch (e) { throw new Error(e.code === "WRONG_PASSWORD" ? `'${f.name}' 비밀번호가 맞지 않아요. 다시 확인해 주세요.` : `'${f.name}' 을(를) 열지 못했어요: ${e.message || e}`); }
          }
          return XLSX.read(buf, { type: "array" });
        }
        let txt; try { txt = new TextDecoder("utf-8", { fatal: true }).decode(buf); } catch (e) { txt = new TextDecoder("euc-kr").decode(buf); }
        return XLSX.read(txt.replace(/^\uFEFF/, ""), { type: "string" });
      };
      const sheetRows = ws => {   // 첫 줄이 안내문(셀 1~2개)이고 바로 아래에 진짜 머리글이 있으면 그 줄을 머리글로 사용
        const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null }), cnt = r => (r || []).filter(x => x != null && String(x).trim() !== "").length;
        const mx = Math.max(...aoa.slice(0, 12).map(cnt)), hi = cnt(aoa[0]) < 3 ? aoa.slice(0, 12).findIndex(r => cnt(r) >= Math.max(3, mx * 0.8)) : 0;
        if (hi <= 0) return XLSX.utils.sheet_to_json(ws, { defval: null });
        const seen = {}, keys = aoa[hi].map((h, i) => { let k = h == null || String(h).trim() === "" ? `__EMPTY_${i}` : String(h).trim(); const n = seen[k] = (seen[k] ?? -1) + 1; return n ? `${k}_${n}` : k; });
        return aoa.slice(hi + 1).filter(r => cnt(r)).map(r => Object.fromEntries(keys.map((k, i) => [k, r[i] ?? null])));
      };
      const readFile = async (f, pw) => ({ name: f.name, rows: sheetRows((wb => wb.Sheets[wb.SheetNames[0]])(await readBook(f, pw))) });
      const inputs = {};
      for (const i of specs) { const pw = i.password ? ($("#pw_" + i.id)?.value || "") : undefined; inputs[i.id] = await Promise.all([...$("#in_" + i.id).files].map(f => readFile(f, pw))); }
      const rows = p.inputs ? null : inputs.file[0].rows;
      const maps = {};
      for (const t of p.tables) maps[t.ns] = Object.fromEntries((await fetchNs(`${p.id}/${t.ns}`)).map(r => [r.k, r.v]));
      for (const x of p.extraNs || []) maps[x.key] = Object.fromEntries((await fetchNs(x.ns)).map(r => [r.k, r.v]));
      const r = p.run({ rows, inputs, maps, date });
      let dashDate = null, dashMsg = "", merge = null;
      if (!r.stats && p.dashSource && p.dashSource.fromOut && (r.out.length || r.errors.length)) r.stats = statsFromOut(p, r, maps, Object.fromEntries((await fetchNs("emp-ecount/master")).map(x => [x.k, x.v])));
      if (r.stats) {
        if (r.errors.length && !(p.dashSource && p.dashSource.partial)) dashMsg = "매칭 실패 품목을 모두 등록하고 다시 변환하면 매출 대시보드에 반영됩니다.";
        else {
          const ymd = `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6)}`, files = specs.flatMap(i => [...$("#in_" + i.id).files].map(f => f.name));
          try {
            const { replaced, n } = await saveDash(p, date, r.stats, files); dashDate = date;
            const total = v => v.reduce((t, x) => t + x.sales.reduce((a, s) => a + s[4], 0) + (x.ship || []).reduce((a, s) => a + s[2], 0), 0);
            dashMsg = `${ymd} 집계를 대시보드에 저장했습니다. 매출 ${total([r.stats]).toLocaleString()}원 (택배비 포함)${n > 1 ? ` · 이 날짜는 파일 ${n}개 합계` : ""} (같은 날짜를 다시 변환하면 덮어씁니다)`;
            if (replaced) merge = { date, ymd, stats: r.stats, files, old: replaced, text: `${ymd}에는 다른 파일로 저장된 집계(${total(replaced).toLocaleString()}원)가 있어 새 파일로 바꿨습니다. 두 파일이 서로 다른 매출이면 합쳐 주세요.` };
          } catch (e) { dashDate = null; dashMsg = "대시보드 저장에 실패했습니다: " + (e.message || e); }
        }
      }
      const out = XLSX.utils.book_new();
      const ws = XLSX.utils.aoa_to_sheet([r.headers, ...r.out]);
      for (const [ci, z] of Object.entries(r.numFmt || {})) r.out.forEach((_, ri) => { const cell = ws[XLSX.utils.encode_cell({ r: ri + 1, c: +ci })]; if (cell && cell.t === "n") cell.z = z; });
      XLSX.utils.book_append_sheet(out, ws, "웹자료올리기");
      const name = p.outputName(date);
      const tsv = toTsv(r.out), tsvH = toTsv([r.headers, ...r.out]);
      const xlHead = '<h3 style="margin-top:0" class="ok">변환 완료 · ' + r.out.length + '행</h3><button id="dl">' + esc(name) + ' 받기</button>';
      const ecHead = '<h3 style="margin-top:0" class="ok">변환 완료 · ' + r.out.length + '행 <span id="cpst" class="mut" style="font-size:13px;font-weight:500"></span></h3><div style="display:flex;gap:8px;flex-wrap:wrap"><button id="cpy">📋 다시 복사</button><button id="cpyh" class="sub">머리글 포함해서 복사</button><button id="dl" class="sub">' + esc(name) + ' 받기</button></div><div class="mut" style="margin-top:8px">이카운트 웹 자료올리기 화면에서 Ctrl+V 로 붙여넣으세요. (머리글 제외 · ' + r.headers.length + '열)</div>';
      const html = `<div class="card">${mode === "ec" ? ecHead : xlHead}
        ${(r.info || []).concat(dashMsg ? [dashMsg] : []).map(n => `<div class="mut" style="margin-top:10px">${esc(n)}</div>`).join("")}${dashDate ? `<p style="margin:10px 0 0"><a class="btn sm ghost" href="#/sales-dash?focus=${dashDate}">대시보드에서 보기 →</a></p>` : ""}${merge ? `<div id="dmerge" class="mut" style="margin-top:10px;background:#fff4e5;color:#8a4b00;border:1px solid #f3c98b;border-radius:8px;padding:8px 12px">${esc(merge.text)} <button class="btn sm ghost" type="button" style="margin-left:6px">이전 집계와 합치기</button></div>` : ""}
        ${r.notes.length ? `<h4 class="err">확인 필요</h4>` + r.notes.map(n => `<div>${esc(n)}</div>`).join("") : ""}
        ${(r.warns || []).length ? `<h4 class="err">경고 ${r.warns.length}건</h4><table>` + r.warns.map(w => `<tr><td style="white-space:normal;word-break:break-all">${esc(w.text)}</td><td style="white-space:nowrap;width:1%"><a class="btn sm" href="#/${p.id}/t/${w.ns}?new=${encodeURIComponent(w.key)}">${esc(w.label || "수정")}</a></td></tr>`).join("") + `</table>` : ""}
        ${(r.folds || []).map(f => `<details style="margin-top:12px"><summary style="cursor:pointer;font-size:13.5px"><b>${esc(f.title)}</b> <span class="mut">목록 보기</span></summary><div class="wrap"><table>${f.rows.map(x => `<tr>${x.map((v, i) => `<td style="${i === 1 ? "white-space:normal" : "white-space:nowrap"}${i > 1 ? ";text-align:right" : ""}">${esc(v)}</td>`).join("")}</tr>`).join("")}</table></div></details>`).join("")}
        <div id="errbox"></div></div>`;
      recordRun(p, date, specs.flatMap(i => [...$("#in_" + i.id).files].map(f => f.name)), r.out.length, r.errors.length);
      last = { pid: p.id, html, out, name, dashDate, errors: r.errors, done: {}, onlyOpen: false }; $("#res").innerHTML = html; last.tsv = tsv; last.tsvH = tsvH; last.mode = mode; last.merge = merge; bindMerge(p, last); bindDownload(last); bindCopy(last); renderErrs(p); toast("");
      if (mode === "ec") doCopy(tsv);
      if (dashDate) await showDash(p, dashDate); else if ($("#dash")) $("#dash").replaceChildren();
    } catch (e) { toast("변환 실패: " + (e.message || e), true); }
    $("#go").disabled = $("#goec").disabled = false;
  };
  $("#go").onclick = () => conv("xlsx"); $("#goec").onclick = () => conv("ec");
}
// ---------- 작업 기록 + 메모 (프로그램별, ns: <id>/_meta) ----------
const fmtD = d => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
const fmtT = iso => { const t = new Date(iso); return isNaN(t) ? "" : `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")} ${String(t.getHours()).padStart(2, "0")}:${String(t.getMinutes()).padStart(2, "0")}`; };
const dow = d => "일월화수목금토"[new Date(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8)).getDay()];
async function recordRun(p, date, files, n, errCount) {   // 변환 성공 시 최근 작업 기록(최대 10건) 저장
  try {
    const cur = (await fetchNs(`${p.id}/_meta`)).find(r => r.k === "runs");
    let runs = cur ? cur.v : [];
    const now = Date.now(), top = runs[0];
    if (top && top.d === date && now - new Date(top.t).getTime() < 30 * 60000) runs = runs.slice(1);   // 같은 정산일 재변환은 한 건으로
    runs.unshift({ t: new Date().toISOString(), d: date, f: files, n, e: errCount });
    const { error } = await sb.from("lookup").upsert({ ns: `${p.id}/_meta`, k: "runs", v: runs.slice(0, 10) });
    if (error) throw error;
  } catch (e) { console.warn("작업 기록 저장 실패", e); }
  metaPanel(p, true); loadStatus(true);
}
async function metaPanel(p, onlyRuns) {
  const host = $("#meta"); if (!host) return;
  let runs = [], memo = "", mstyle = {};
  try { for (const r of await fetchNs(`${p.id}/_meta`)) { if (r.k === "runs") runs = r.v; if (r.k === "memo") memo = r.v[0] || ""; if (r.k === "memo_style") mstyle = r.v[0] || {}; } } catch (e) { host.innerHTML = `<div class="card mut">작업 기록을 불러오지 못했습니다: ${esc(e.message || e)}</div>`; return; }
  const runsHtml = runs.length ? `<div class="lastrun"><div><span class="lb">마지막 업로드</span><b>${fmtT(runs[0].t)}</b></div><div><span class="lb">정산 날짜</span><b class="hl">${fmtD(runs[0].d)} (${dow(runs[0].d)})</b></div><div><span class="lb">변환 행수</span><b>${runs[0].n}행${runs[0].e ? ` <span class="err">· 미매칭 ${runs[0].e}</span>` : ""}</b></div></div>
    ${runs[0].f && runs[0].f.length ? `<div class="runfiles">${runs[0].f.map(f => `<div title="${esc(f)}">${esc(f)}</div>`).join("")}</div>` : ""}
    <table class="runlog"><tr><th>업로드 일시</th><th>정산 날짜</th><th>행수</th></tr>${runs.length > 1 ? runs.slice(1, 6).map(r => `<tr><td>${fmtT(r.t)}</td><td>${fmtD(r.d)} (${dow(r.d)})</td><td>${r.n}</td></tr>`).join("") : `<tr><td colspan="3" class="mut" style="text-align:center">이전 작업 기록이 아직 없어요</td></tr>`}</table>`
    : `<p class="mut" style="margin:0">아직 변환 기록이 없습니다. 파일을 변환하면 여기에 업로드 일시와 정산 날짜가 남습니다.</p>`;
  if (onlyRuns && $("#runs")) { $("#runs").innerHTML = runsHtml; return; }
  host.innerHTML = `<div class="metagrid"><div class="card"><h3>🕘 최근 작업</h3><div id="runs">${runsHtml}</div></div>
    <div class="card"><h3>📝 메모 <span id="memost" class="mut" style="font-weight:400;font-size:12px;margin-left:6px"></span>
      <span class="memocol"><label title="메모 배경색">배경<input type="color" id="memobg"></label><label title="메모 글자색">글자<input type="color" id="memofg"></label><button type="button" class="sub" id="memoreset" title="기본 색으로 되돌리기">기본</button></span></h3>
    <textarea id="memo" placeholder="자유롭게 적어두세요. 입력하면 자동으로 저장됩니다." spellcheck="false">${esc(memo)}</textarea></div></div>`;
  const ta = $("#memo"), st = $("#memost"); let timer = null, dirty = false;
  // 메모 배경·글자 색 (프로그램별로 저장, 모든 직원 공통)
  const MEMO_BG = "#fffef6", MEMO_FG = "#16181d", hex = v => /^#[0-9a-f]{6}$/i.test(v || "") ? v : null;
  const paint = () => { ta.style.background = hex(mstyle.bg) || ""; ta.style.color = hex(mstyle.fg) || ""; $("#memobg").value = hex(mstyle.bg) || MEMO_BG; $("#memofg").value = hex(mstyle.fg) || MEMO_FG; };
  const saveStyle = async () => {
    const { error } = await sb.from("lookup").upsert({ ns: `${p.id}/_meta`, k: "memo_style", v: [mstyle] });
    st.style.color = error ? "#c0392b" : ""; st.textContent = error ? "색상 저장 실패: " + error.message : "✓ 색상 저장됨";
  };
  paint();
  $("#memobg").oninput = e => { mstyle = { ...mstyle, bg: e.target.value }; paint(); };
  $("#memofg").oninput = e => { mstyle = { ...mstyle, fg: e.target.value }; paint(); };
  $("#memobg").onchange = $("#memofg").onchange = saveStyle;
  $("#memoreset").onclick = () => { mstyle = {}; paint(); saveStyle(); };
  const save = async () => {
    clearTimeout(timer); if (!dirty) return; dirty = false; st.textContent = "저장 중…";
    const { error } = await sb.from("lookup").upsert({ ns: `${p.id}/_meta`, k: "memo", v: [ta.value] });
    if (error) { dirty = true; st.textContent = "저장 실패: " + error.message; st.style.color = "#c0392b"; }
    else { st.style.color = ""; st.textContent = "✓ 저장됨 " + new Date().toTimeString().slice(0, 5); }
  };
  ta.oninput = () => { dirty = true; st.style.color = ""; st.textContent = "입력 중…"; clearTimeout(timer); timer = setTimeout(save, 600); };
  ta.onblur = save;
  window.addEventListener("hashchange", save, { once: true });
}
async function showDash(p, focus) {   // 저장된 최근 집계를 불러와 대시보드를 그림
  const host = $("#dash"); if (!host || !p.dashboard) return;
  try {
    const { rows, sources, feeIn, shipNote } = await loadSales(150), rates = await loadRates(p);
    Dashboard.mount(host, rows, { weekStart: p.weekStartDay ?? 5, focus, rates, sources, feeIn, shipNote,
    onDelete: async (k, srcId) => {   // 날짜·매출처별 집계 삭제 후 대시보드 새로고침
      const { error } = await sb.from("lookup").delete().eq("ns", `${srcId}/sales`).eq("k", k);
      if (error) throw error; toast(`${k} 집계를 삭제했습니다.`); await showDash(p);
    } }); }
  catch (e) { host.textContent = "대시보드를 불러오지 못했습니다: " + (e.message || e); }
}
function toTsv(rows) { const q = v => { const s = v == null ? "" : String(v); return /[\t\r\n"]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }; return rows.map(r => r.map(q).join("\t")).join("\r\n"); }
async function doCopy(text) {   // 이카운트 웹 자료올리기에 붙여넣을 표(탭 구분)를 클립보드로 복사
  let ok = false;
  try { await navigator.clipboard.writeText(text); ok = true; } catch (e) {
    const ta = document.createElement("textarea"); ta.value = text; ta.style.cssText = "position:fixed;top:0;left:0;opacity:0"; document.body.append(ta); ta.select();
    try { ok = document.execCommand("copy"); } catch (e2) {} ta.remove();
  }
  const st = $("#cpst"); if (st) { st.textContent = ok ? "· 클립보드에 복사했어요 ✓" : "· 자동 복사에 실패했어요. [다시 복사] 를 눌러 주세요"; st.style.color = ok ? "" : "#c0392b"; }
  return ok;
}
function bindCopy(l) { const a = $("#cpy"), b = $("#cpyh"); if (a) a.onclick = () => doCopy(l.tsv); if (b) b.onclick = () => doCopy(l.tsvH); }
function bindMerge(p, l) {   // 같은 날짜에 다른 파일로 저장돼 있던 집계와 합치기
  const box = $("#dmerge"), m = l.merge; if (!box) return;
  const done = () => { box.textContent = `${m.ymd} 집계에 이전 파일을 합쳤습니다. (파일 ${m.old.length + 1}개 합계)`; };
  if (m.done) return done();
  box.querySelector("button").onclick = async e => { e.target.disabled = true; try { await saveDash(p, m.date, m.stats, m.files, m.old); m.done = true; done(); } catch (x) { e.target.disabled = false; toast("합치지 못했습니다: " + (x.message || x), true); } };
}
function bindDownload(l) { const b = $("#dl"); if (b) b.onclick = () => XLSX.writeFile(l.out, l.name); }

// ---------- 매핑 관리 화면 ----------
const LIMIT = 40;   // 후보 목록에 한 번에 보여줄 최대 개수 (목록은 스크롤)
async function tableView(p, t, q) {
  shell(`${p.id}/t/${t.ns}`, `<div class="ph"><div><h1>${esc(t.title)}</h1></div></div><div class="card mut">로딩 중...</div>`);
  const ns = `${p.id}/${t.ns}`, ro = !!t.readonly;
  let rows, master = [], names = []; const refs = {};
  try { rows = await fetchNs(ns);
    if (t.seed && (!t.seedIfEmpty || !rows.length)) {   // 설정 기본값이 없으면 처음 열 때 자동 입력 (seedIfEmpty: 표가 비어 있을 때만)
      const add = t.seed.filter(([k]) => !rows.some(r => r.k === k)).map(([k, ...v]) => ({ ns, k, v }));
      if (add.length) { const { error } = await sb.from("lookup").upsert(add); if (error) throw error; rows = [...rows, ...add.map(({ k, v }) => ({ k, v }))].sort((a, b) => (a.k < b.k ? -1 : 1)); }
    }
    for (const fl of t.fields) if (fl.ref && !refs[fl.ref]) refs[fl.ref] = Object.fromEntries((await fetchNs(`${p.id}/${fl.ref}`)).map(r => [r.k, r.v[0]]));   // 코드 → 이름
    if (t.pick) master = await fetchNs(`${t.pick.plugin || p.id}/${t.pick.ns}`);
    // 선택 카드: t.picks = [{label, fill:{필드번호:"k"|"v0"}, save:{설정키:"k"|"v0"}}] (t.pick 은 카드 1개짜리 약식)
    // fill = 아래 입력칸 채우기, save = 선택 즉시 해당 행(설정값)을 저장
    const sgf0 = t.fields.find(fl => fl.suggest); if (sgf0) names = (await fetchNs(`${p.id}/${sgf0.suggest}`)).map(r => r.k); } catch (e) { return toast("불러오기 실패: " + e.message, true); }
  const preset = new URLSearchParams(q).get("new") || "";
  // 상태별 탭 (t.tabs): 탭에 속하지 않는 값이 있으면 "기타" 탭을 추가
  let tabs = null, tab = 0;
  const tabRows = i => rows.filter(r => tabs[i].values ? tabs[i].values.includes(r.v[t.tabs.field]) : !t.tabs.list.some(x => x.values.includes(r.v[t.tabs.field])));
  const drawTabs = () => {
    if (!t.tabs) return;
    tabs = t.tabs.list.slice(); if (rows.some(r => !t.tabs.list.some(x => x.values.includes(r.v[t.tabs.field])))) tabs.push({ label: "기타" });
    if (tab >= tabs.length) tab = 0;
    $("#tabs").innerHTML = tabs.map((x, i) => `<button type="button" class="tab ${i === tab ? "on" : ""}" data-i="${i}">${esc(x.label)} <em>${tabRows(i).length}</em></button>`).join("");
    $("#tabs").querySelectorAll("button").forEach(b => b.onclick = () => { tab = +b.dataset.i; draw($("#q").value); });
  };
  const fmt = (fl, x) => { const t0 = x == null ? "" : String(x); if (!fl || t0 === "") return t0; if (fl.ref && refs[fl.ref] && refs[fl.ref][t0]) return `${t0} · ${refs[fl.ref][t0]}`; return fl.suffix ? t0 + fl.suffix : t0; };
  const draw = (filter = "") => {
    drawTabs();
    const f = filter.toLowerCase(), base = t.tabs ? tabRows(tab) : rows, shown = base.filter(r => !f || (r.k + " " + r.v.map((x, i) => fmt(t.fields[i + 1], x)).join(" ")).toLowerCase().includes(f)).slice(0, 200);
    $("#rows").innerHTML = shown.map(r => `<tr><td class="${/코드/.test(t.fields[0].l) ? "code" : ""}">${esc(r.k)}</td>${r.v.map((x, i) => `<td class="${/코드/.test((t.fields[i + 1] || {}).l || "") ? "code" : ""}">${esc(fmt(t.fields[i + 1], x))}</td>`).join("")}${ro ? "" : `<td><div class="btns"><button class="btn sm ghost ed" data-k="${esc(r.k)}">수정</button><button class="del" data-k="${esc(r.k)}">삭제</button></div></td>`}</tr>`).join("") || `<tr><td class="mut">결과 없음</td></tr>`;
    $("#cnt").textContent = (t.tabs ? `${tabs[tab].label} ${base.length}행 (전체 ${rows.length}행)` : `전체 ${rows.length}행`) + (shown.length === 200 ? " · 200행까지 표시, 검색을 이용하세요" : "");
    document.querySelectorAll(".ed").forEach(b => b.onclick = () => { fillForm(b.dataset.k); });
    document.querySelectorAll(".del").forEach(b => b.onclick = async () => {
      if (!confirm("삭제할까요?")) return;
      const { error } = await sb.from("lookup").delete().eq("ns", ns).eq("k", b.dataset.k);
      if (error) return toast(error.message, true);
      rows = rows.filter(r => r.k !== b.dataset.k); draw($("#q").value);
    });
  };
  const importCard = t.import ? `<div class="card"><div class="mut" style="margin-bottom:8px">${esc(t.import.label)} — 전체 목록을 올리면 기존 데이터와 비교해 신규·변경·삭제를 반영합니다</div>
    <div class="row"><input type="file" id="imp" accept=".xlsx,.xls,.xlsm"><button id="impgo">비교하기</button></div><div id="impres" style="margin-top:12px"></div></div>` : "";
  const picks = t.pick ? (t.picks || [{ fill: t.pick.fill }]) : [];
  const pickCard = picks.length ? `<div class="card"><div class="mut" style="margin-bottom:8px">${master.length ? "이카운트 품목(기초자료)에서 찾기 — 품목명이나 코드를 입력하면 일치하는 품목이 나타나고, 선택하면 " + (picks.some(x => x.save) ? "바로 저장됩니다" : "아래 입력칸이 자동으로 채워집니다") : `기초자료가 비어 있습니다. 먼저 <a href="#/${t.pick.plugin || p.id}/t/${t.pick.ns}">[DB]품목코드</a>에서 이카운트 품목 엑셀을 올려주세요.`}</div>
    ${picks.map((x, n) => `<div style="margin-bottom:${n < picks.length - 1 ? 10 : 0}px">${x.label ? `<div style="font-weight:600;margin-bottom:4px">${esc(x.label)}</div>` : ""}<input class="pq" data-n="${n}" placeholder="품목명 또는 코드 (여러 단어는 공백으로)" style="width:100%"><div class="plist pr" data-n="${n}"></div></div>`).join("")}</div>` : "";
  const formCard = ro ? "" : `<div class="card"><div class="mut" style="margin-bottom:8px">추가 / 수정 — 첫 번째 값이 같으면 덮어씁니다</div><form id="f" class="row">
      ${t.fields.map((fl, i) => `<label style="flex:${fl.lines ? "1 1 100%" : i === 0 || /품목명/.test(fl.l) ? "2 1 420px" : "1 1 160px"}">${esc(fl.l)}${fl.lines ? `<textarea rows="5" name="f${i}" style="width:100%"></textarea>${fl.suggest ? '<div id="sgbox" class="plist"></div><div id="sgwarn" class="err" style="font-size:12.5px"></div>' : ""}` : `<input name="f${i}" style="width:100%" ${fl.number ? 'type="number" step="any" min="0" inputmode="decimal"' : ""} ${fl.ref ? `list="dl${i}" autocomplete="off"` : ""} ${i === 0 ? `value="${esc(preset)}"` : ""}>${fl.ref ? `<datalist id="dl${i}">${Object.entries(refs[fl.ref]).map(([k, v]) => `<option value="${esc(k)}">${esc(v)}</option>`).join("")}</datalist>` : ""}`}</label>`).join("")}<button>저장</button></form></div>`;
  const showAdd = !!(preset || picks.some(x => x.save) || (!ro && !rows.length));
  $("main").innerHTML = `<div id="toast"></div><div class="ph"><div><h1>${esc(t.title)}</h1><div class="sub"><span id="cnt"></span>${t.note ? `<span>${esc(t.note)}</span>` : ""}</div></div>
    <div class="act">${t.import ? `<button class="btn w" id="impbtn">⬆ 엑셀로 비교·가져오기</button>` : ""}${!ro ? `<button class="btn pri" id="addbtn">＋ 추가</button>` : ""}</div></div>
    <div id="impwrap" hidden>${importCard}</div><div id="addwrap" ${showAdd ? "" : "hidden"}>${pickCard}${formCard}</div>
    <div class="card p0"><div class="toolbar">${t.tabs ? `<div class="tabs" id="tabs"></div>` : ""}<div class="search"><input id="q" placeholder="검색" style="width:380px"></div><div class="sp"></div><span class="hint" style="margin:0 8px 0 0">긴 이름은 마우스를 올리면 전체가 보여요</span>${segHtml()}</div>
    <div class="wrap"><table><thead><tr>${t.fields.map(fl => `<th>${esc(fl.l)}</th>`).join("")}${ro ? "" : "<th></th>"}</tr></thead><tbody id="rows"></tbody></table></div></div>`;
  bindSeg();
  if ($("#impbtn")) $("#impbtn").onclick = () => { const w = $("#impwrap"); w.hidden = !w.hidden; };
  if ($("#addbtn")) $("#addbtn").onclick = () => { const w = $("#addwrap"); w.hidden = !w.hidden; if (!w.hidden && $("#f") && $("#f").f0) $("#f").f0.focus(); };
  $("#q").oninput = e => draw(e.target.value);

  function fillForm(k) {   // 기존 행을 입력칸에 불러와 수정
    const r = rows.find(x => x.k === k), f = $("#f"); if (!r || !f) return;
    [r.k, ...r.v].forEach((v, i) => { if (f["f" + i]) f["f" + i].value = v ?? ""; });
    $("#addwrap").hidden = false; f.scrollIntoView({ block: "center", behavior: "smooth" }); if (f.f0) f.f0.focus();
  }
  let sgRefresh = () => {};
  const sgf = t.fields.find(fl => fl.suggest);
  if (sgf && !ro) {   // 커서가 있는 줄을 기준으로 부분 일치 후보 표시 → 선택하면 그 줄을 교체
    const ta = $("#f")["f" + t.fields.indexOf(sgf)], box = $("#sgbox"), warn = $("#sgwarn"), known = new Set(names);
    let hit = [];
    const cur = () => { const v = ta.value, pos = ta.selectionStart, s = v.lastIndexOf("\n", pos - 1) + 1; let e = v.indexOf("\n", pos); if (e < 0) e = v.length; return { v, s, e, line: v.slice(s, e).trim() }; };
    sgRefresh = () => {
      const { line } = cur(), tk = line.toLowerCase().split(/\s+/).filter(Boolean);
      hit = tk.length && !known.has(line) ? names.filter(n => { const h = n.toLowerCase(); return tk.every(x => h.includes(x)); }) : [];
      const more = hit.length - LIMIT; hit = hit.slice(0, LIMIT);
      box.innerHTML = hit.map((n, i) => `<div class="pick" data-i="${i}">${esc(n)}</div>`).join("") + (more > 0 ? `<div class="mut" style="padding:6px 10px">외 ${more}건 — 단어를 더 입력해 좁혀 보세요</div>` : "");
      const bad = ta.value.split("\n").map(x => x.trim()).filter(x => x && !known.has(x));
      warn.textContent = bad.length ? "[DB]품목매칭에 없는 이름: " + bad.join(", ") : "";
      box.querySelectorAll(".pick").forEach(el => el.onmousedown = ev => {
        ev.preventDefault();
        const { v, s, e } = cur(), n = hit[el.dataset.i];
        ta.value = v.slice(0, s) + n + (e >= v.length ? "\n" : v.slice(e));
        ta.focus(); const pos = s + n.length + (e >= v.length ? 1 : 0); ta.setSelectionRange(pos, pos); sgRefresh();
      });
    };
    ["input", "click", "keyup"].forEach(ev => ta.addEventListener(ev, sgRefresh));
  }
  if (picks.length) {   // 기초자료 검색 → 선택 시 입력칸 자동 채움 / 설정값 저장 (사용구분 NO인 품목은 제외)
    const usable = master.filter(r => r.v[3] !== "NO");
    picks.forEach((pk, n) => {
      const inp = document.querySelector(`.pq[data-n="${n}"]`), box = document.querySelector(`.pr[data-n="${n}"]`); let hit = [];
      inp.oninput = () => {
        const tk = inp.value.toLowerCase().split(/\s+/).filter(Boolean);
        hit = tk.length ? usable.filter(r => { const h = `${r.k} ${r.v[0]} ${r.v[2] || ""}`.toLowerCase(); return tk.every(x => h.includes(x)); }) : [];
        const more = hit.length - LIMIT; hit = hit.slice(0, LIMIT);
        box.innerHTML = hit.map((r, i) => `<div class="pick" data-i="${i}"><b>${esc(r.v[0])}</b> <span class="mut">${esc(r.k)}</span></div>`).join("") + (more > 0 ? `<div class="mut" style="padding:6px 10px">외 ${more}건 — 단어를 더 입력해 좁혀 보세요</div>` : "") + (tk.length && !hit.length ? `<div class="mut" style="padding:6px 10px">일치하는 품목이 없습니다</div>` : "");
        box.querySelectorAll(".pick").forEach(el => el.onclick = async () => {
          const r = hit[el.dataset.i], val = src => src === "k" ? r.k : r.v[0];
          if (pk.save) {
            const recs = Object.entries(pk.save).map(([k, src]) => ({ ns, k, v: [val(src)] }));
            const { error } = await sb.from("lookup").upsert(recs); if (error) return toast(error.message, true);
            for (const rc of recs) rows = [...rows.filter(x => x.k !== rc.k), { k: rc.k, v: rc.v }].sort((a, b) => (a.k < b.k ? -1 : 1));
            toast(`저장했습니다: ${r.v[0]} (${r.k})`); draw($("#q").value);
          } else for (const [i, src] of Object.entries(pk.fill)) { const f = $("#f")["f" + i]; f.value = val(src); }
          box.innerHTML = ""; inp.value = "";
          if (!pk.save) { const f = $("#f"); f.scrollIntoView({ block: "center", behavior: "smooth" }); }
        });
      };
    });
  }
  // 가져오기(병합형): 파일에 있는 항목만 비교 — 바뀐 값·신규를 보여주고 체크한 것만 반영 (삭제 없음)
  function mergeUi(next, cur, add, chg, warn) {
    const old = k => JSON.parse(cur.get(k))[0], fm = x => Number(x).toLocaleString();
    const same = next.length - add.length - chg.length;
    $("#impres").innerHTML = `<b>매입가 변동 ${chg.length}건 · 신규 ${add.length}건</b> <span class="mut">(변동 없음 ${same} · 파일 내 바코드 ${next.length}개)</span>
      ${(warn || []).map(w => `<div class="err" style="margin-top:6px">${esc(w)}</div>`).join("")}
      ${chg.length ? `<table style="margin-top:10px"><tr><th><input type="checkbox" class="mg-all" data-g="c" checked></th><th>바코드</th><th>상품명</th><th style="text-align:right">기존</th><th style="text-align:right">새 매입가</th><th>변동</th></tr>${chg.map((r, i) => { const o = +old(r.k), n = +r.v[0], up = n > o; return `<tr><td><input type="checkbox" class="mg-c" data-i="${i}" checked></td><td>${esc(r.k)}</td><td style="white-space:normal">${esc(r.v[1] || "")}</td><td style="text-align:right">${fm(o)}</td><td style="text-align:right"><b>${fm(n)}</b></td><td class="${up ? "err" : "ok"}" style="font-weight:700;white-space:nowrap">${up ? "▲" : "▼"} ${fm(Math.abs(n - o))} (${(Math.abs(n - o) / o * 100).toFixed(1)}%)</td></tr>`; }).join("")}</table>` : ""}
      ${add.length ? `<div style="margin-top:12px;font-weight:600">신규 바코드 (DB에 없음)</div><table><tr><th><input type="checkbox" class="mg-all" data-g="a" checked></th><th>바코드</th><th>상품명</th><th style="text-align:right">매입가</th></tr>${add.slice(0, 300).map((r, i) => `<tr><td><input type="checkbox" class="mg-a" data-i="${i}" checked></td><td>${esc(r.k)}</td><td style="white-space:normal">${esc(r.v[1] || "")}</td><td style="text-align:right">${fm(r.v[0])}</td></tr>`).join("")}</table>${add.length > 300 ? `<div class="mut">신규 ${add.length}건 중 300건만 표시 — 아래 버튼은 체크된 표시 항목 + 나머지 전체를 반영합니다.</div>` : ""}` : ""}
      ${chg.length + add.length ? `<p style="margin-top:12px"><button id="apply">선택한 항목 DB에 반영</button></p>` : `<div class="ok" style="margin-top:8px">바뀐 매입가도, 새 바코드도 없습니다. DB가 이미 최신이에요.</div>`}`;
    document.querySelectorAll(".mg-all").forEach(b => b.onchange = () => document.querySelectorAll(".mg-" + b.dataset.g).forEach(x => { x.checked = b.checked; }));
    const ap = $("#apply"); if (!ap) return;
    ap.onclick = async () => {
      const pick = (cls, arr) => arr.filter((_, i) => { const x = document.querySelector(`.mg-${cls}[data-i="${i}"]`); return x ? x.checked : true; });
      const sel = [...pick("c", chg), ...pick("a", add)];
      if (!sel.length) return toast("반영할 항목을 선택하세요.", true);
      ap.disabled = true;
      try {
        const up = sel.map(r => ({ ns, k: r.k, v: r.v }));
        for (let i = 0; i < up.length; i += 500) { const { error } = await sb.from("lookup").upsert(up.slice(i, i + 500)); if (error) throw error; }
        const m = new Map(rows.map(r => [r.k, r])); sel.forEach(r => m.set(r.k, { k: r.k, v: r.v }));
        rows = [...m.values()].sort((a, b) => (a.k < b.k ? -1 : 1)); delete nsCache[ns];
        $("#impres").innerHTML = `<div class="ok"><b>반영 완료</b> — 매입가 변경 ${pick("c", chg).length}건 · 신규 ${pick("a", add).length}건</div>`; toast("반영했습니다."); draw($("#q").value);
      } catch (e) { toast("반영 실패: " + (e.message || e), true); ap.disabled = false; }
    };
  }
  if (t.import) {
    $("#impgo").onclick = async () => {
      const file = $("#imp").files[0]; if (!file) return toast("파일을 선택하세요.", true);
      try {
        const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
        const want = [].concat(t.import.sheet || []), sn = !want.length ? wb.SheetNames[0] : want.find(x => wb.SheetNames.includes(x)) || (wb.SheetNames.length === 1 ? wb.SheetNames[0] : null);
        if (!sn) throw new Error(`'${[].concat(t.import.sheet).join("' 또는 '")}' 시트를 찾을 수 없습니다. (파일의 시트: ${wb.SheetNames.join(", ")})`);
        const next = t.import.parse(XLSX.utils.sheet_to_json(wb.Sheets[sn], { header: 1, defval: null, raw: true }));
        if (!next.length) throw new Error("읽을 데이터가 없습니다.");
        const cur = new Map(rows.map(r => [r.k, JSON.stringify(r.v)])), nk = new Set(next.map(r => r.k));
        const add = next.filter(r => !cur.has(r.k)), chg = next.filter(r => cur.has(r.k) && cur.get(r.k) !== JSON.stringify(r.v)), del = rows.filter(r => !nk.has(r.k));
        const merge = !!t.import.merge; if (merge) del.length = 0;
        const big = cur.size > 0 && del.length > cur.size * 0.3;
        if (merge) return mergeUi(next, cur, add, chg.filter(r => JSON.parse(cur.get(r.k))[0] !== r.v[0]), next.warn);
        $("#impres").innerHTML = `<b>신규 ${add.length} · 변경 ${chg.length} · 삭제 ${del.length}</b> <span class="mut">(변동 없음 ${next.length - add.length - chg.length})</span>
          ${big ? `<div class="err">삭제가 많습니다(${del.length}건). 파일이 전체 목록이 맞는지 확인하세요.</div>` : ""}
          ${add.length ? `<div class="mut" style="margin:6px 0">신규 예: ${add.slice(0, 5).map(r => esc(r.v[0])).join(", ")}${add.length > 5 ? " …" : ""}</div>` : ""}
          <button id="apply" ${add.length + chg.length + del.length ? "" : "disabled"}>반영하기</button>`;
        $("#apply").onclick = async () => {
          $("#apply").disabled = true;
          try {
            const up = [...add, ...chg].map(r => ({ ns, k: r.k, v: r.v }));
            for (let i = 0; i < up.length; i += 500) { const { error } = await sb.from("lookup").upsert(up.slice(i, i + 500)); if (error) throw error; }
            for (let i = 0; i < del.length; i += 100) { const { error } = await sb.from("lookup").delete().eq("ns", ns).in("k", del.slice(i, i + 100).map(r => r.k)); if (error) throw error; }
            rows = next.map(r => ({ k: r.k, v: r.v })).sort((a, b) => (a.k < b.k ? -1 : 1));
            $("#impres").innerHTML = ""; toast(`반영 완료: 신규 ${add.length}, 변경 ${chg.length}, 삭제 ${del.length}`); draw($("#q").value);
          } catch (e) { toast("반영 실패: " + (e.message || e), true); $("#apply").disabled = false; }
        };
      } catch (e) { toast(e.message || String(e), true); }
    };
  }
  if (!ro) $("#f").onsubmit = async e => {
    e.preventDefault();
    const vals = t.fields.map((fl, i) => { const v = e.target["f" + i].value; return fl.lines ? v.split("\n").map(x => x.trim()).filter(Boolean).join("\n") : v.trim(); });
    if (!vals[0]) return toast("첫 번째 값은 필수입니다.", true);
    const rec = { ns, k: vals[0], v: vals.slice(1) };
    const { error } = await sb.from("lookup").upsert(rec);
    if (error) return toast(error.message, true);
    rows = [...rows.filter(r => r.k !== rec.k), { k: rec.k, v: rec.v }].sort((a, b) => (a.k < b.k ? -1 : 1));
    e.target.reset(); sgRefresh(); toast("저장했습니다."); draw($("#q").value);
  };
  draw();
  if (preset && rows.some(r => r.k === preset)) fillForm(preset);
  if (preset) { const fo = $("#pq") || (sgf && $("#f") && $("#f")["f" + t.fields.indexOf(sgf)]); if (fo) fo.focus(); }
}

// ---------- 대시보드 (변환 없이 언제든 열람) ----------
const dashUploads = () => `<select aria-label="매출 파일 업로드" style="width:auto" onchange="if(this.value)location.hash=this.value"><option value="">매출 파일 업로드…</option>${PLUGINS.filter(x => x.dashSource).map(x => `<option value="#/${x.id}/run">${esc(x.dashSource.label)}</option>`).join("")}</select>`;
function dashView(p, focus) {
  shell("sales-dash", `<div class="ph"><div><h1>매출 대시보드</h1></div><div class="act">${dashUploads()}</div></div><div id="n3pl"></div><div id="dash"><div class="card mut">불러오는 중...</div></div>`);
  draw3pl($("#n3pl"), todayKey(), () => dashView(p, focus));
  showDash(p, focus);
}

// ---------- 라우팅 ----------
async function route() {
  if (!user) return;
  const home = location.hash.slice(2);   // 첫 화면(#/home 또는 주소 없음) → 재고 알림 대시보드 (stock-alert.js)
  if ((!home || home === "home") && window.StockAlertHome) return window.StockAlertHome(shell);
  if (home.startsWith("util/") && window.QuoteView) return window.QuoteView(shell);   // 업무 유틸리티 > 견적서 (quote.js)
  const [path, q = ""] = location.hash.slice(2).split("?"), [pid, kind, ns] = path.split("/");
  const p = PLUGINS.find(x => x.id === pid) || PLUGINS[0];
  if (kind === "t" && p.tables.some(t => t.ns === ns)) return tableView(p, p.tables.find(t => t.ns === ns), q);
  if (pid === "sales-dash") return dashView(PLUGINS.find(x => x.dashboard), new URLSearchParams(q).get("focus") || undefined);   // 공통 > 매출 대시보드
  if (kind === "dash" && p.dashboard) return dashView(p, new URLSearchParams(q).get("focus") || undefined);
  runView(p);
}
window.addEventListener("hashchange", route);
sb.auth.onAuthStateChange((_, s) => {
  const u = s?.user ?? null, same = (u && user && u.id === user.id) || (!u && !user);
  user = u;
  if (same) return; // 파일 선택 창을 닫을 때 등 같은 사용자의 이벤트로는 화면을 다시 그리지 않음
  user ? route() : loginView();
});
sb.auth.getSession().then(({ data }) => { if (!data.session) loginView(); });
