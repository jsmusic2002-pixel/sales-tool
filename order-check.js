// =====================================================================
// 업무 유틸리티 > 발주 체크
//  - 이카운트 판매현황(품목별, 최근 N일) 일평균 × 목표일수 − 현재고(DADA-ERP 출고가능재고, 바코드 연결)
//  - 발주가 필요한 품목 수를 왼쪽 메뉴 '발주 체크' 옆에 숫자로 표시 (5분마다 갱신)
//  - 필요 없는 품목은 '제외' → order_check_excludes
// Supabase: order_check_view · order_check_excludes · order_check_settings · ecount_sync_state
// index.html 에서 quote.js 다음에 <script src="order-check.js"></script>
// =====================================================================
(() => {
  const H = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const num = (n, d = 0) => n == null ? "-" : Number(n).toLocaleString("ko-KR", { maximumFractionDigits: d });
  const when = t => t ? new Date(t).toLocaleString("ko-KR", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }) : "-";
  let count = null, timer = null;

  const css = document.createElement("style");
  css.textContent = `
.oc-b{display:inline-block;min-width:18px;margin-left:auto;padding:1px 7px;border-radius:99px;background:#ef4444;color:#fff;font-size:11px;font-weight:700;text-align:center;line-height:16px}
aside .sm a .oc-b{margin-left:auto}
.oc-top{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:12px}.oc-top h2{margin:0 8px 0 0}
.oc-info{display:flex;gap:22px;flex-wrap:wrap;font-size:12.5px;color:var(--mut)}.oc-info b{color:var(--tx);font-size:14px;display:block}
.oc-tabs{display:flex;gap:6px;flex-wrap:wrap;margin:4px 0 12px}.oc-tabs button{background:none;color:var(--mut);border:1px solid var(--line);padding:6px 12px;border-radius:99px;font-size:13px}
.oc-tabs button.on{background:var(--pri);color:#fff;border-color:var(--pri)}
.oc-t td.n,.oc-t th.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}.oc-t td{white-space:normal}.oc-t .code{font-family:ui-monospace,Consolas,monospace;font-size:12.5px;color:var(--mut)}
.oc-need{color:#dc2626;font-weight:800}.oc-low{color:#b45309;font-weight:700}.oc-t tr.ex td{opacity:.45}
.oc-ov{position:fixed;inset:0;z-index:1000;background:rgba(10,12,20,.55);display:flex;align-items:flex-start;justify-content:center;padding:12vh 16px}
.oc-box{background:var(--card);color:var(--tx);border-radius:14px;padding:20px;width:min(420px,100%);box-shadow:0 20px 60px rgba(0,0,0,.35)}.oc-box h3{margin:0 0 14px}.oc-box label{margin-bottom:12px}.oc-box input{width:100%}`;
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
  // 발주 필요: 제외 안 됨 + 재고가 연결됨 + 발주필요량 > 0
  const isNeed = r => !r.excluded && r.current_stock != null && Number(r.need_qty) > 0;

  // ---------- 메뉴 숫자 ----------
  const badge = () => count ? `<span class="oc-b">${count}</span>` : "";
  async function refreshCount() {
    try {
      const { count: c, error } = await sb.from("order_check_view").select("item_code", { count: "exact", head: true })
        .eq("excluded", false).not("current_stock", "is", null).gt("need_qty", 0);
      if (error) throw error;
      count = c || 0;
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
      count = rows.filter(isNeed).length;
      document.querySelectorAll("[data-oc-badge]").forEach(el => el.innerHTML = badge());
      draw();
    } catch (e) {
      const l = document.getElementById("oc-list");
      if (l) l.innerHTML = `<div class="err">불러오지 못했어요: ${H(e.message || e)}</div>`;
    }
  }

  const lists = () => ({
    need: rows.filter(isNeed).sort((a, b) => (a.days_left ?? 0) - (b.days_left ?? 0)),
    all: rows.filter(r => !r.excluded).sort((a, b) => (a.days_left ?? 1e9) - (b.days_left ?? 1e9)),
    nostock: rows.filter(r => !r.excluded && r.current_stock == null).sort((a, b) => b.daily_avg - a.daily_avg),
    ex: rows.filter(r => r.excluded).sort((a, b) => String(a.item_name).localeCompare(String(b.item_name))),
  });
  const TABS = [["need", "발주 필요"], ["all", "전체 판매 품목"], ["nostock", "재고 미연결"], ["ex", "제외 품목"]];

  function draw() {
    const L = lists(), t = document.getElementById("oc-tabs"), box = document.getElementById("oc-list");
    if (!t || !box) return;
    t.innerHTML = TABS.map(([k, n]) => `<button data-t="${k}" class="${tab === k ? "on" : ""}">${n} ${num(L[k].length)}</button>`).join("");
    t.querySelectorAll("button").forEach(b => b.onclick = () => { tab = b.dataset.t; draw(); });
    const list = L[tab].filter(r => !q || String(r.item_code).toLowerCase().includes(q) || String(r.item_name).toLowerCase().includes(q));
    const note = tab === "nostock" ? `<p class="mut" style="font-size:12.5px;margin:0 0 8px">DADA-ERP에서 같은 바코드를 찾지 못한 품목이에요. 현재고를 몰라서 발주 필요 건수에는 넣지 않아요. 필요 없는 품목이면 제외하세요.</p>` : "";
    if (!list.length) { box.innerHTML = note + `<div class="mut" style="padding:20px 0;text-align:center">${tab === "need" ? "발주가 필요한 품목이 없어요 👍" : "해당하는 품목이 없어요."}</div>`; return; }
    box.innerHTML = note + `<table class="oc-t"><thead><tr><th>품목코드</th><th>품목명</th><th class="n">현재고</th><th class="n">일평균판매</th><th class="n">남은일수</th><th class="n">목표일수</th><th class="n">발주필요량</th><th></th></tr></thead><tbody>
      ${list.map(r => `<tr class="${r.excluded ? "ex" : ""}"><td class="code">${H(r.item_code)}</td><td>${H(r.item_name)}</td>
        <td class="n">${r.current_stock == null ? `<span class="mut">미연결</span>` : num(r.current_stock)}</td>
        <td class="n">${num(r.daily_avg, 2)}</td>
        <td class="n ${r.current_stock != null && r.days_left != null && r.days_left < r.target_days ? "oc-low" : ""}">${r.current_stock == null || r.days_left == null ? "-" : num(r.days_left, 1) + "일"}</td>
        <td class="n">${num(r.target_days)}일</td>
        <td class="n ${isNeed(r) ? "oc-need" : ""}">${r.current_stock == null ? "-" : num(r.need_qty)}</td>
        <td style="white-space:nowrap"><button class="${r.excluded ? "sub" : "del"}" data-x="${H(r.item_code)}" data-n="${H(r.item_name)}">${r.excluded ? "다시 포함" : "제외"}</button></td></tr>`).join("")}
      </tbody></table><div class="mut" style="font-size:12px;margin-top:8px">${num(list.length)}개 품목</div>`;
    box.querySelectorAll("button[data-x]").forEach(b => b.onclick = () => toggleExclude(b.dataset.x, b.dataset.n, b));
  }

  async function toggleExclude(code, name, btn) {
    const r = rows.find(x => x.item_code === code); if (!r) return;
    btn.disabled = true;
    const key = s => String(s).replace(/^0+/, "");
    const { error } = r.excluded
      ? await sb.from("order_check_excludes").delete().in("item_code", [code, key(code)])
      : await sb.from("order_check_excludes").upsert({ item_code: code, item_name: name });
    if (error) { btn.disabled = false; return alert("저장 실패: " + error.message); }
    rows.filter(x => key(x.item_code) === key(code)).forEach(x => x.excluded = !r.excluded);
    count = rows.filter(isNeed).length;
    document.querySelectorAll("[data-oc-badge]").forEach(el => el.innerHTML = badge());
    draw();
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
    const data = lists()[tab].map(r => ({
      품목코드: r.item_code, 품목명: r.item_name, 현재고: r.current_stock, 일평균판매: Number(r.daily_avg),
      남은일수: r.current_stock == null ? null : Number(r.days_left), 목표일수: r.target_days,
      발주필요량: r.current_stock == null ? null : Number(r.need_qty), 제외: r.excluded ? "Y" : "",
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
