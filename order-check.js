// =====================================================================
// 업무 유틸리티 > 발주 체크
//  - 이카운트 판매현황(품목별, 최근 N일) 일평균 × 목표일수 − 현재고(DADA-ERP 출고가능재고, 바코드 연결)
//  - 발주가 필요한 품목 수를 왼쪽 메뉴 '발주 체크' 옆에 숫자로 표시 (5분마다 갱신)
//  - 필요 없는 품목은 '제외' → order_check_excludes
//  - 발주한 품목은 '발주함' → order_check_ordered (감시 재개를 누를 때까지 알림 숫자에서 빠짐)
//  - 발주필요량이 적어 일단 두는 품목은 '보류' → order_check_holds (목록·숫자에는 남고 NEW 표시만 빠짐)
//  - 메뉴 숫자 옆 NEW: 발주함·보류·제외 중 아무 처리도 안 한 품목이 있으면 표시
// Supabase: order_check_view · order_check_excludes · order_check_ordered · order_check_holds · order_check_settings · ecount_sync_state
// index.html 에서 quote.js 다음에 <script src="order-check.js"></script>
// =====================================================================
(() => {
  const H = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const num = (n, d = 0) => n == null ? "-" : Number(n).toLocaleString("ko-KR", { maximumFractionDigits: d });
  const when = t => t ? new Date(t).toLocaleString("ko-KR", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }) : "-";
  let count = null, newCount = 0, timer = null;

  const css = document.createElement("style");
  css.textContent = `
.oc-b{display:inline-block;min-width:15px;padding:0 5px;border-radius:99px;background:#ef4444;color:#fff;font-size:10px;font-weight:700;text-align:center;line-height:15px}
aside .sm a [data-oc-badge],aside summary [data-oc-badge]{margin-left:auto;display:inline-flex;align-items:center;flex:none}aside .sec summary{white-space:nowrap}
.oc-top{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:12px}.oc-top h2{margin:0 8px 0 0}
.oc-info{display:flex;gap:22px;flex-wrap:wrap;font-size:12.5px;color:var(--mut)}.oc-info b{color:var(--tx);font-size:14px;display:block}
.oc-tabs{display:flex;gap:6px;flex-wrap:wrap;margin:4px 0 12px}.oc-tabs button{background:none;color:var(--mut);border:1px solid var(--line);padding:6px 12px;border-radius:99px;font-size:13px}
.oc-tabs button.on{background:var(--pri);color:#fff;border-color:var(--pri)}
.oc-t td.n,.oc-t th.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}.oc-t td{white-space:normal}.oc-t .code{font-family:ui-monospace,Consolas,monospace;font-size:12.5px;color:var(--mut)}
.oc-need{color:#dc2626;font-weight:800}.oc-low{color:#b45309;font-weight:700}.oc-t tr.ex td{opacity:.45}
.oc-new{display:inline-block;margin-left:3px;padding:0 4px;border-radius:99px;background:#f59e0b;color:#fff;font-size:8.5px;font-weight:800;line-height:15px;letter-spacing:.2px}
.oc-hold{background:#facc15!important;color:#422006!important;border:0!important}.oc-unhold{background:#fef9c3!important;color:#854d0e!important;border:1px solid #fde047!important}.oc-ht{display:inline-block;margin-left:4px;padding:0 6px;border-radius:99px;background:#fde047;color:#713f12;font-size:10.5px;font-weight:800;line-height:17px;vertical-align:1px}
.oc-in{color:#16a34a;font-weight:700;font-size:12px}.oc-btns{white-space:nowrap;display:flex;gap:6px;justify-content:flex-end}.oc-btns button{padding:4px 10px;font-size:12.5px}
.oc-ov{position:fixed;inset:0;z-index:1000;background:rgba(10,12,20,.55);display:flex;align-items:flex-start;justify-content:center;padding:12vh 16px}
.oc-box{background:var(--card);color:var(--tx);border-radius:14px;padding:20px;width:min(420px,100%);box-shadow:0 20px 60px rgba(0,0,0,.35)}.oc-box h3{margin:0 0 14px}.oc-box label{margin-bottom:12px}.oc-box input{width:100%}
.oc-t th[data-k]{cursor:pointer;user-select:none;white-space:nowrap}.oc-t th[data-k]:hover{color:var(--tx)}.oc-t th .oc-s{display:inline-block;min-width:10px;margin-left:3px;font-size:10px;color:var(--pri)}`;
  document.head.append(css);

  // ---------- 데이터 ----------
  const fetchAll = async (table, cols, build = q => q) => {
    const all = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await build(sb.from(table).select(cols)).range(from, from + 999);
      if (error) throw error;
      all.push(...data);
      if (data.length < 1000) return all;
    }
  };
  // 발주 필요: 제외·발주 진행 중이 아님 + 재고가 연결됨 + 발주필요량 > 0
  const isNeed = r => !r.excluded && !r.ordered && r.current_stock != null && Number(r.need_qty) > 0;
  const isNew = r => isNeed(r) && !r.held;     // 아직 아무 처리(발주함·보류·제외)도 안 한 품목
  const restocked = r => r.ordered && r.current_stock != null && r.stock_at_order != null && Number(r.current_stock) > Number(r.stock_at_order);

  // ---------- 메뉴 숫자 ----------
  const badge = () => (count ? `<span class="oc-b">${count}</span>` : "") + (newCount ? `<span class="oc-new">NEW</span>` : "");
  async function refreshCount() {
    try {
      const q = () => sb.from("order_check_view").select("item_code", { count: "exact", head: true })
        .eq("excluded", false).eq("ordered", false).not("current_stock", "is", null).gt("need_qty", 0);
      const [a, b] = await Promise.all([q(), q().eq("held", false)]);
      if (a.error || b.error) throw a.error || b.error;
      count = a.count || 0; newCount = b.count || 0;
    } catch (e) { console.warn("발주 체크 건수", e); return; }
    document.querySelectorAll("[data-oc-badge]").forEach(el => el.innerHTML = badge());
  }

  // 견적서 메뉴 아래에 '발주 체크' 추가
  const baseNav = window.UtilNav;
  window.UtilNav = active => {
    let h = baseNav ? baseNav(active) : `<div class="hd">업무 유틸리티</div><div class="sec c2"><details><summary><span class="d"></span>업무 유틸리티</summary><div class="sm"></div></details></div>`;
    const link = `<a href="#/util/order" class="${active === "util/order" ? "on" : ""}">발주 체크<span data-oc-badge>${badge()}</span></a>`;
    h = h.replace(/(<div class="sm">[\s\S]*?)(<\/div><\/details>)/, `$1${link}$2`);
    h = h.replace(/(업무 유틸리티)(<\/summary>)/, `$1<span data-oc-badge style="margin-left:auto">${badge()}</span>$2`);
    return h;
  };

  // util/order 는 이 화면, 나머지 util/* 는 원래대로 견적서
  const baseView = window.QuoteView;
  window.QuoteView = shell => location.hash.startsWith("#/util/order") ? view(shell) : baseView(shell);

  // ---------- 화면 ----------
  let rows = [], cfg = { lookback_days: 90, target_days: 90 }, tab = "need", q = "";

  // ---------- 정렬 (탭마다 따로 기억 · 열 제목 클릭: ▲오름차순 → ▼내림차순 → 기본 순서) ----------
  const sortBy = {};
  const nOrNull = v => v == null || v === "" ? null : Number(v);
  const SORT_VAL = {
    item_code: r => String(r.item_code ?? ""), item_name: r => String(r.item_name ?? ""),
    current_stock: r => nOrNull(r.current_stock), daily_avg: r => nOrNull(r.daily_avg),
    days_left: r => r.current_stock == null ? null : nOrNull(r.days_left), target_days: r => nOrNull(r.target_days),
    need_qty: r => r.current_stock == null ? null : nOrNull(r.need_qty),
    ordered_at: r => r.ordered_at || null, ordered_qty: r => nOrNull(r.ordered_qty), order_memo: r => r.order_memo || null,
  };
  const sorted = (list, t = tab) => {
    const st = sortBy[t]; if (!st || !SORT_VAL[st.k]) return list;
    const f = SORT_VAL[st.k];
    return [...list].sort((a, b) => {
      const x = f(a), y = f(b);
      if (x == null || y == null) return x == null && y == null ? 0 : x == null ? 1 : -1;   // 빈 값은 항상 맨 아래
      return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "ko", { numeric: true })) * st.d;
    });
  };
  const th = (k, label, n) => {
    const st = sortBy[tab], on = st && st.k === k;
    return `<th data-k="${k}"${n ? ' class="n"' : ""} title="눌러서 정렬">${label}<span class="oc-s">${on ? (st.d > 0 ? "▲" : "▼") : ""}</span></th>`;
  };
  async function view(shell) {
    shell("util/order", `<div class="oc-top"><h2>발주 체크</h2>
      <input id="oc-q" placeholder="품목코드·품목명 검색" style="width:220px">
      <button class="sub" id="oc-xls">엑셀 저장</button><button class="sub" id="oc-cfg">⚙ 설정</button></div>
      <div class="card" id="oc-info"><span class="mut">불러오는 중...</span></div>
      <div class="oc-tabs" id="oc-tabs"></div><div class="card"><div class="wrap" id="oc-list"></div></div>`);
    document.querySelector("main").style.maxWidth = "1200px";
    document.getElementById("oc-q").oninput = e => { q = e.target.value.trim().toLowerCase(); draw(); };
    document.getElementById("oc-cfg").onclick = openSettings;
    document.getElementById("oc-xls").onclick = saveXlsx;
    await load();
  }

  async function load() {
    try {
      const [v, s, st, ss] = await Promise.all([
        fetchAll("order_check_view", "*"),
        sb.from("order_check_settings").select("*").eq("id", 1).maybeSingle(),
        sb.from("ecount_sync_state").select("*").eq("id", 1).maybeSingle(),
        sb.from("stock_sync_state").select("last_run_at,last_status").eq("id", 1).maybeSingle(),
      ]);
      rows = v; if (s.data) cfg = s.data;
      const last = await sb.from("ecount_sales").select("sale_date").order("sale_date", { ascending: false }).limit(1);
      const info = document.getElementById("oc-info");
      if (info) info.innerHTML = `<div class="oc-info">
        <div>판매 기준 기간<b>최근 ${num(cfg.lookback_days)}일</b></div>
        <div>목표일수<b>${num(cfg.target_days)}일</b></div>
        <div>판매 데이터 (이카운트)<b>${st.data?.last_run_at ? when(st.data.last_run_at) + (st.data.ok === false ? " ⚠ 실패" : "") : "수동 업로드"}</b>마지막 판매일 ${H(last.data?.[0]?.sale_date ?? "-")}</div>
        <div>재고 (DADA-ERP)<b>${when(ss.data?.last_run_at)}${ss.data?.last_status === "error" ? " ⚠ 실패" : ""}</b>5분마다 갱신</div></div>
        <div class="mut" style="font-size:12px;margin-top:10px">발주필요량 = 일평균판매 × 목표일수 − 현재고 · 남은일수 = 현재고 ÷ 일평균판매</div>`;
      count = rows.filter(isNeed).length; newCount = rows.filter(isNew).length;
      document.querySelectorAll("[data-oc-badge]").forEach(el => el.innerHTML = badge());
      draw();
    } catch (e) {
      const l = document.getElementById("oc-list");
      if (l) l.innerHTML = `<div class="err">불러오지 못했어요: ${H(e.message || e)}</div>`;
    }
  }

  const lists = () => ({
    need: rows.filter(isNeed).sort((a, b) => (a.held - b.held) || (a.days_left ?? 0) - (b.days_left ?? 0)),   // 처리 안 한 품목 먼저, 보류는 아래로
    ordered: rows.filter(r => r.ordered && !r.excluded).sort((a, b) => String(a.ordered_at).localeCompare(String(b.ordered_at))),
    all: rows.filter(r => !r.excluded).sort((a, b) => (a.days_left ?? 1e9) - (b.days_left ?? 1e9)),
    nostock: rows.filter(r => !r.excluded && r.current_stock == null).sort((a, b) => b.daily_avg - a.daily_avg),
    ex: rows.filter(r => r.excluded).sort((a, b) => String(a.item_name).localeCompare(String(b.item_name))),
  });
  const TABS = [["need", "발주 필요"], ["ordered", "발주 진행 중"], ["all", "전체 판매 품목"], ["nostock", "재고 미연결"], ["ex", "제외 품목"]];

  function draw() {
    const L = lists(), t = document.getElementById("oc-tabs"), box = document.getElementById("oc-list");
    if (!t || !box) return;
    const rs = L.ordered.filter(restocked).length;
    t.innerHTML = TABS.map(([k, n]) => `<button data-t="${k}" class="${tab === k ? "on" : ""}">${n} ${num(L[k].length)}${k === "ordered" && rs ? ` · 입고 ${rs}` : ""}${k === "need" && newCount ? ` · NEW ${newCount}` : ""}</button>`).join("");
    t.querySelectorAll("button").forEach(b => b.onclick = () => { tab = b.dataset.t; draw(); });
    const list = sorted(L[tab].filter(r => !q || String(r.item_code).toLowerCase().includes(q) || String(r.item_name).toLowerCase().includes(q)));
    const note = tab === "nostock" ? `<p class="mut" style="font-size:12.5px;margin:0 0 8px">DADA-ERP에서 같은 바코드를 찾지 못한 품목이에요. 현재고를 몰라서 발주 필요 건수에는 넣지 않아요. 필요 없는 품목이면 제외하세요.</p>`
      : tab === "ordered" ? `<p class="mut" style="font-size:12.5px;margin:0 0 8px">발주한 품목은 재입고될 때까지 알림 숫자에서 빠져요. 입고가 끝나면 <b>감시 재개</b>를 눌러 다시 발주 체크 대상으로 돌려 주세요. 발주 당시보다 재고가 늘면 <span class="oc-in">▲ 입고됨</span>이 표시돼요.</p>` : "";
    if (!list.length) { box.innerHTML = note + `<div class="mut" style="padding:20px 0;text-align:center">${tab === "need" ? "발주가 필요한 품목이 없어요 👍" : tab === "ordered" ? "발주 진행 중인 품목이 없어요." : "해당하는 품목이 없어요."}</div>`; return; }
    const day = t => t ? new Date(t).toLocaleDateString("ko-KR", { month: "2-digit", day: "2-digit" }) : "-";
    const btns = r => r.excluded ? `<button class="sub" data-a="unex" data-x="${H(r.item_code)}">다시 포함</button>`
      : r.ordered ? `<button class="sub" data-a="unorder" data-x="${H(r.item_code)}">감시 재개</button>`
      : r.held ? `<button class="oc-unhold" data-a="unhold" data-x="${H(r.item_code)}" title="${H(day(r.held_at))} 보류 — 누르면 다시 NEW 로">보류 해제</button>`
      : `<button data-a="order" data-x="${H(r.item_code)}">발주함</button>`
        + `<button class="oc-hold" data-a="hold" data-x="${H(r.item_code)}" title="감시는 계속하고 NEW 표시만 끔">보류</button>`
        + `<button class="del" data-a="ex" data-x="${H(r.item_code)}">제외</button>`;
    box.innerHTML = note + (tab === "ordered"
      ? `<table class="oc-t"><thead><tr>${th("item_code", "품목코드")}${th("item_name", "품목명")}${th("ordered_at", "발주일")}${th("ordered_qty", "발주수량", 1)}${th("current_stock", "발주 당시 재고 → 현재고", 1)}${th("daily_avg", "일평균판매", 1)}${th("order_memo", "메모")}<th></th></tr></thead><tbody>
      ${list.map(r => `<tr><td class="code">${H(r.item_code)}</td><td>${H(r.item_name)}</td><td>${day(r.ordered_at)}</td>
        <td class="n">${num(r.ordered_qty)}</td>
        <td class="n">${num(r.stock_at_order)} → <b>${r.current_stock == null ? "-" : num(r.current_stock)}</b>${restocked(r) ? ` <span class="oc-in">▲ 입고됨</span>` : ""}</td>
        <td class="n">${num(r.daily_avg)}</td><td>${H(r.order_memo)}</td>
        <td><div class="oc-btns">${btns(r)}</div></td></tr>`).join("")}</tbody></table>`
      : `<table class="oc-t"><thead><tr>${th("item_code", "품목코드")}${th("item_name", "품목명")}${th("current_stock", "현재고", 1)}${th("daily_avg", "일평균판매", 1)}${th("days_left", "남은일수", 1)}${th("target_days", "목표일수", 1)}${th("need_qty", "발주필요량", 1)}<th></th></tr></thead><tbody>
      ${list.map(r => `<tr class="${r.excluded ? "ex" : ""}"><td class="code">${H(r.item_code)}</td><td>${H(r.item_name)}${r.ordered ? ` <span class="oc-in">· 발주 진행 중</span>` : r.held && !r.excluded ? ` <span class="oc-ht">보류</span>` : isNew(r) ? ` <span class="oc-new">NEW</span>` : ""}</td>
        <td class="n">${r.current_stock == null ? `<span class="mut">미연결</span>` : num(r.current_stock)}</td>
        <td class="n">${num(r.daily_avg)}</td>
        <td class="n ${r.current_stock != null && r.days_left != null && r.days_left < r.target_days ? "oc-low" : ""}">${r.current_stock == null || r.days_left == null ? "-" : num(r.days_left) + "일"}</td>
        <td class="n">${num(r.target_days)}일</td>
        <td class="n ${isNeed(r) ? "oc-need" : ""}">${r.current_stock == null ? "-" : num(r.need_qty)}</td>
        <td><div class="oc-btns">${btns(r)}</div></td></tr>`).join("")}
      </tbody></table>`) + `<div class="mut" style="font-size:12px;margin-top:8px">${num(list.length)}개 품목 · 열 제목을 누르면 정렬돼요 (▲ 오름차순 → ▼ 내림차순 → 기본 순서)</div>`;
    box.querySelectorAll("button[data-a]").forEach(b => b.onclick = () => act(b.dataset.a, b.dataset.x, b));
    box.querySelectorAll("th[data-k]").forEach(h => h.onclick = () => {
      const k = h.dataset.k, st = sortBy[tab];
      sortBy[tab] = !st || st.k !== k ? { k, d: 1 } : st.d === 1 ? { k, d: -1 } : null;
      draw();
    });
  }

  const keyOf = s => String(s).replace(/^0+/, "");
  const sameItem = code => rows.filter(x => keyOf(x.item_code) === keyOf(code));
  const afterChange = () => { count = rows.filter(isNeed).length; newCount = rows.filter(isNew).length; document.querySelectorAll("[data-oc-badge]").forEach(el => el.innerHTML = badge()); draw(); };

  async function act(a, code, btn) {
    const r = rows.find(x => x.item_code === code); if (!r) return;
    if (a === "ex" || a === "unex") return toggleExclude(r, btn);
    if (a === "order") return openOrder(r);
    if (a === "hold" || a === "unhold") {
      btn.disabled = true;
      const { error } = a === "hold"
        ? await sb.from("order_check_holds").upsert({ item_code: r.item_code, item_name: r.item_name, held_at: new Date().toISOString(), need_at_hold: r.need_qty })
        : await sb.from("order_check_holds").delete().in("item_code", [code, keyOf(code)]);
      if (error) { btn.disabled = false; return alert("저장 실패: " + error.message); }
      sameItem(code).forEach(x => Object.assign(x, a === "hold" ? { held: true, held_at: new Date().toISOString(), need_at_hold: r.need_qty } : { held: false, held_at: null, need_at_hold: null }));
      return afterChange();
    }
    if (a === "unorder") {
      if (!confirm(`'${r.item_name}' 을(를) 다시 발주 체크 대상으로 돌릴까요?`)) return;
      btn.disabled = true;
      const { error } = await sb.from("order_check_ordered").delete().in("item_code", [code, keyOf(code)]);
      if (error) { btn.disabled = false; return alert("저장 실패: " + error.message); }
      sameItem(code).forEach(x => Object.assign(x, { ordered: false, ordered_at: null, ordered_qty: null, stock_at_order: null, order_memo: null }));
      afterChange();
    }
  }

  function openOrder(r) {
    const ov = document.createElement("div");
    ov.className = "oc-ov";
    ov.innerHTML = `<div class="oc-box"><h3>발주함으로 표시</h3>
      <p style="margin:0 0 12px"><b>${H(r.item_name)}</b><br><span class="mut" style="font-size:12.5px">${H(r.item_code)} · 현재고 ${num(r.current_stock)} · 발주필요량 ${num(r.need_qty)}</span></p>
      <label>발주수량<input id="oc-oq" type="number" min="0" value="${Number(r.need_qty) || ""}"></label>
      <label>메모 (선택)<input id="oc-om" placeholder="예: 12/20 입고 예정, 거래처명"></label>
      <p class="mut" style="font-size:12px;margin:0 0 14px">감시 재개를 누를 때까지 알림 숫자에서 빠지고 '발주 진행 중' 탭에서 볼 수 있어요.</p>
      <div style="display:flex;gap:8px;justify-content:flex-end"><button class="sub" id="oc-cancel">취소</button><button id="oc-save">저장</button></div></div>`;
    document.body.append(ov);
    ov.onclick = e => { if (e.target === ov) ov.remove(); };
    ov.querySelector("#oc-cancel").onclick = () => ov.remove();
    ov.querySelector("#oc-oq").focus();
    ov.querySelector("#oc-save").onclick = async () => {
      const q = ov.querySelector("#oc-oq").value, memo = ov.querySelector("#oc-om").value.trim();
      const row = { item_code: r.item_code, item_name: r.item_name, ordered_at: new Date().toISOString(), ordered_qty: q === "" ? null : Number(q), stock_at_order: r.current_stock, memo: memo || null };
      const { error } = await sb.from("order_check_ordered").upsert(row);
      if (error) return alert("저장 실패: " + error.message);
      if (r.held) { await sb.from("order_check_holds").delete().in("item_code", [r.item_code, keyOf(r.item_code)]); sameItem(r.item_code).forEach(x => x.held = false); }
      sameItem(r.item_code).forEach(x => Object.assign(x, { ordered: true, ordered_at: row.ordered_at, ordered_qty: row.ordered_qty, stock_at_order: row.stock_at_order, order_memo: row.memo }));
      ov.remove(); afterChange();
    };
  }

  async function toggleExclude(r, btn) {
    btn.disabled = true;
    const { error } = r.excluded
      ? await sb.from("order_check_excludes").delete().in("item_code", [r.item_code, keyOf(r.item_code)])
      : await sb.from("order_check_excludes").upsert({ item_code: r.item_code, item_name: r.item_name });
    if (error) { btn.disabled = false; return alert("저장 실패: " + error.message); }
    const v = !r.excluded;
    if (v && r.held) { await sb.from("order_check_holds").delete().in("item_code", [r.item_code, keyOf(r.item_code)]); sameItem(r.item_code).forEach(x => x.held = false); }
    sameItem(r.item_code).forEach(x => x.excluded = v);
    afterChange();
  }

  function openSettings() {
    const ov = document.createElement("div");
    ov.className = "oc-ov";
    ov.innerHTML = `<div class="oc-box"><h3>⚙ 발주 체크 설정 <span class="mut" style="font-weight:400;font-size:12.5px">— 모든 직원 공통</span></h3>
      <label>판매 기준 기간 (오늘 기준 최근 N일)<input id="oc-lb" type="number" min="1" max="730" value="${cfg.lookback_days}"></label>
      <label>목표일수 (이 기간 동안 버틸 재고 확보)<input id="oc-td" type="number" min="1" max="730" value="${cfg.target_days}"></label>
      <p class="mut" style="font-size:12px;margin:0 0 14px">판매 데이터는 최근 90일치를 수집해요. 기준 기간을 90일보다 길게 하면 평균이 낮게 나올 수 있어요.</p>
      <div style="display:flex;gap:8px;justify-content:flex-end"><button class="sub" id="oc-cancel">취소</button><button id="oc-save">저장</button></div></div>`;
    document.body.append(ov);
    ov.onclick = e => { if (e.target === ov) ov.remove(); };
    ov.querySelector("#oc-cancel").onclick = () => ov.remove();
    ov.querySelector("#oc-save").onclick = async () => {
      const lb = parseInt(ov.querySelector("#oc-lb").value, 10), td = parseInt(ov.querySelector("#oc-td").value, 10);
      if (!(lb > 0) || !(td > 0)) return alert("1 이상의 숫자를 넣어 주세요.");
      const { error } = await sb.from("order_check_settings").update({ lookback_days: lb, target_days: td, updated_at: new Date().toISOString() }).eq("id", 1);
      if (error) return alert("저장 실패: " + error.message);
      ov.remove(); await load();
    };
  }

  function saveXlsx() {
    const name = TABS.find(t => t[0] === tab)[1];
    const data = sorted(lists()[tab]).map(r => ({
      품목코드: r.item_code, 품목명: r.item_name, 현재고: r.current_stock, 일평균판매: r.daily_avg == null ? null : Math.round(Number(r.daily_avg)),
      남은일수: r.current_stock == null || r.days_left == null ? null : Math.round(Number(r.days_left)), 목표일수: r.target_days,
      발주필요량: r.current_stock == null || r.need_qty == null ? null : Math.round(Number(r.need_qty)), 상태: r.excluded ? "제외" : r.ordered ? "발주 진행 중" : r.held ? "보류" : isNew(r) ? "NEW" : "",
      발주일: r.ordered_at ? r.ordered_at.slice(0, 10) : "", 발주수량: r.ordered_qty ?? null, 발주당시재고: r.stock_at_order ?? null, 메모: r.order_memo ?? "",
    }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(data), name);
    XLSX.writeFile(wb, `발주체크_${name}_${new Date().toISOString().slice(0, 10)}.xlsx`);
  }

  // ---------- 로그인하면 5분마다 건수 갱신 ----------
  sb.auth.onAuthStateChange((_, s) => {
    clearInterval(timer); timer = null;
    if (s?.user) { refreshCount(); timer = setInterval(refreshCount, 5 * 60 * 1000); } else count = null;
  });
})();
