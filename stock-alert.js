// =====================================================================
// 재고 변동 알림 (DADA-ERP 출고가능재고 → Supabase → 대시보드 · 팝업 · 설정)
//  - 첫 화면(#/home) : 재고 알림 대시보드   (app.js route() 가 StockAlertHome 호출)
//  - 팝업            : 새 알림이 생기면 1분 안에 표시 (로그인 상태에서만)
//  - 설정            : 전체 기준(변동률 %, 방향, 품절) + 상품별 최소수량 · 알림 끄기
// index.html 의 app.js 아래에 <script src="stock-alert.js"></script>
// =====================================================================
(() => {
  const POLL_MS = 60 * 1000;
  const H = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const num = n => Number(n ?? 0).toLocaleString("ko-KR");
  const when = t => t ? new Date(t).toLocaleString("ko-KR", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }) : "-";
  const label = r => H(r.name) + (r.color ? ` <span class="sa-mut">(${H(r.color)})</span>` : "");
  const DIR = { both: "증가·감소 모두", down: "감소만", up: "증가만" };
  const kindBadge = a => a.kind === "soldout" ? `<span class="sa-k sold">⛔ 품절</span>`
    : a.kind === "min" ? `<span class="sa-k min">⚠️ 최소수량(${num(a.min_qty)}) 이하</span>`
    : `<span class="sa-k chg">${a.change_pct == null ? "📥 입고 (0→)" : (a.change_pct > 0 ? "▲ +" : "▼ ") + Number(a.change_pct).toFixed(1) + "%"}</span>`;
  const pctTxt = a => a.change_pct == null ? "" : (a.change_pct > 0 ? "+" : "") + Number(a.change_pct).toFixed(1) + "%";

  let me = null, timer = null, ackId = null, busy = false, popupOpen = false;
  let mutes = new Set(), mins = new Map(), settings = { pct_threshold: 50, direction: "both", soldout_always: true };

  // ---------- 스타일 ----------
  const css = document.createElement("style");
  css.textContent = `
#sa-fab{position:fixed;right:20px;bottom:20px;z-index:900;background:var(--pri,#4f46e5);color:#fff;border:0;border-radius:99px;padding:10px 16px;font:600 14px/1 inherit;box-shadow:0 6px 18px rgba(0,0,0,.2);cursor:pointer;display:none}
#sa-fab .b{display:inline-block;min-width:18px;margin-left:6px;padding:2px 6px;border-radius:99px;background:#ef4444;font-size:12px}
.sa-ov{position:fixed;inset:0;z-index:1000;background:rgba(10,12,20,.55);display:flex;align-items:flex-start;justify-content:center;padding:5vh 16px;overflow:auto}
.sa-box{background:var(--card,#fff);color:var(--tx,#111);border-radius:14px;width:min(980px,100%);box-shadow:0 20px 60px rgba(0,0,0,.35);display:flex;flex-direction:column;max-height:90vh}
.sa-box.pop{width:min(780px,100%);border-top:6px solid #ef4444}
.sa-hd{padding:16px 20px 12px;border-bottom:1px solid var(--line,#e5e7eb);display:flex;gap:12px;align-items:center;flex-wrap:wrap}
.sa-hd h3{margin:0;font-size:18px}.sa-hd .sa-x{margin-left:auto}
.sa-bd{padding:12px 20px;overflow:auto;flex:1}
.sa-ft{padding:12px 20px;border-top:1px solid var(--line,#e5e7eb);display:flex;gap:8px;justify-content:flex-end;align-items:center;flex-wrap:wrap}
.sa-t{border-collapse:collapse;width:100%;font-size:13.5px}
.sa-t th,.sa-t td{padding:7px 8px;border-bottom:1px solid var(--line,#e5e7eb);text-align:left;vertical-align:middle;white-space:normal}
.sa-t th{color:var(--mut,#6b7280);font-weight:500;font-size:12.5px;position:sticky;top:0;background:var(--card,#fff)}
.sa-t td.n,.sa-t th.n{text-align:right;white-space:nowrap}
.sa-mut{color:var(--mut,#6b7280)}.sa-code{font-family:ui-monospace,Menlo,monospace;font-size:12px;color:var(--mut,#6b7280)}
.sa-k{display:inline-block;font-weight:700;font-size:12.5px;white-space:nowrap;padding:2px 8px;border-radius:99px;border:1px solid var(--line,#e5e7eb)}
.sa-k.sold{color:#b91c1c;background:#fef2f2;border-color:#fecaca}.sa-k.min{color:#b45309;background:#fffbeb;border-color:#fde68a}.sa-k.chg{color:var(--tx,#111)}
.sa-tabs{display:flex;gap:6px;flex-wrap:wrap}.sa-tabs button{background:none;color:var(--mut,#6b7280);border:1px solid var(--line,#e5e7eb);padding:6px 12px;border-radius:8px;cursor:pointer;font:inherit}
.sa-tabs button.on{background:var(--pri,#4f46e5);color:#fff;border-color:var(--pri,#4f46e5)}
.sa-tg{border:1px solid var(--line,#e5e7eb);border-radius:99px;padding:4px 10px;font:inherit;font-size:12.5px;cursor:pointer;white-space:nowrap;background:#ecfdf5;color:#047857}
.sa-tg.off{background:#f3f4f6;color:#6b7280}
tr.sa-muted td{opacity:.55}
.sa-tools{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px;align-items:center}
.sa-tools input,.sa-tools select,.sa-in{font:inherit;padding:6px 9px;border:1px solid var(--line,#e5e7eb);border-radius:8px;background:var(--bg,#f5f6f8);color:var(--tx,#111)}
.sa-in.min{width:90px;text-align:right}.sa-in.saved{outline:2px solid #16a34a}.sa-in.bad{outline:2px solid #dc2626}
.sa-st{font-size:12.5px;margin-bottom:10px}.sa-st.err{color:#dc2626}
.sa-btn{font:inherit;background:var(--pri,#4f46e5);color:#fff;border:0;border-radius:8px;padding:8px 14px;cursor:pointer}
.sa-btn.g{background:none;color:var(--tx,#111);border:1px solid var(--line,#e5e7eb)}
.sa-form{display:grid;gap:16px;max-width:560px}.sa-form label{display:block;font-size:13px;color:var(--mut,#6b7280)}.sa-form label>*{display:block;margin-top:6px}
.sa-form .chk{display:flex;gap:8px;align-items:center;color:var(--tx,#111);font-size:14px}.sa-form .chk input{margin:0}
/* ---- 대시보드 ---- */
.sa-dash h2{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.sa-dash h2 .sa-btn{margin-left:auto;font-size:13px;padding:7px 12px}
.sa-tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-bottom:16px}
.sa-tile{background:var(--card,#fff);border:1px solid var(--line,#e5e7eb);border-radius:12px;padding:14px 16px;cursor:pointer}
.sa-tile:hover{border-color:var(--pri,#4f46e5)}.sa-tile .l{font-size:12.5px;color:var(--mut,#6b7280)}.sa-tile .v{font-size:26px;font-weight:800;margin-top:4px;font-variant-numeric:tabular-nums}
.sa-tile .s{font-size:12px;color:var(--mut,#6b7280);margin-top:2px}
.sa-grid2{display:grid;grid-template-columns:1fr 1fr;gap:16px}@media(max-width:1100px){.sa-grid2{grid-template-columns:1fr}}
.sa-card{background:var(--card,#fff);border:1px solid var(--line,#e5e7eb);border-radius:12px;padding:16px 18px;margin-bottom:16px}
.sa-card h3{margin:0 0 10px;font-size:15px;display:flex;align-items:center;gap:8px}.sa-card h3 a{margin-left:auto;font-size:12.5px;font-weight:500;color:var(--pri,#4f46e5);cursor:pointer}
.sa-scroll{max-height:360px;overflow:auto}
.sa-bars{display:flex;align-items:flex-end;gap:2px;height:120px;padding-top:8px;border-bottom:1px solid var(--line,#e5e7eb)}
.sa-bars .c{flex:1;display:flex;flex-direction:column;justify-content:flex-end;height:100%;position:relative}
.sa-bars .c i{display:block;background:var(--pri,#4f46e5);border-radius:4px 4px 0 0;min-height:0}.sa-bars .c:hover i{opacity:.75}
.sa-bars .c span{position:absolute;bottom:calc(100% + 2px);left:50%;transform:translateX(-50%);font-size:11px;color:var(--tx,#111);white-space:nowrap;display:none;background:var(--card,#fff);border:1px solid var(--line,#e5e7eb);border-radius:6px;padding:2px 6px}
.sa-bars .c:hover span{display:block}
.sa-xl{display:flex;gap:2px;font-size:10.5px;color:var(--mut,#6b7280);margin-top:4px}.sa-xl div{flex:1;text-align:center}
.sa-empty{color:var(--mut,#6b7280);font-size:13px;padding:10px 0}`;
  document.head.append(css);

  const fab = document.createElement("button");
  fab.id = "sa-fab";
  fab.innerHTML = `📦 재고알림`;
  fab.onclick = () => openBoard("alerts");
  document.body.append(fab);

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
  const loadPrefs = async () => {
    const [m, r, s] = await Promise.all([
      fetchAll("stock_alert_mutes", "api_idx"),
      fetchAll("stock_alert_rules", "api_idx,min_qty", q => q.not("min_qty", "is", null)),
      sb.from("stock_alert_settings").select("*").eq("id", 1).maybeSingle(),
    ]);
    mutes = new Set(m.map(x => x.api_idx));
    mins = new Map(r.map(x => [x.api_idx, x.min_qty]));
    if (s.data) settings = s.data;
  };
  const setMute = async (api_idx, off) => {
    const { error } = off
      ? await sb.from("stock_alert_mutes").upsert({ api_idx })
      : await sb.from("stock_alert_mutes").delete().eq("api_idx", api_idx);
    if (error) throw error;
    off ? mutes.add(api_idx) : mutes.delete(api_idx);
  };
  const setMin = async (api_idx, v) => {
    const { error } = v == null
      ? await sb.from("stock_alert_rules").delete().eq("api_idx", api_idx)
      : await sb.from("stock_alert_rules").upsert({ api_idx, min_qty: v, updated_at: new Date().toISOString() });
    if (error) throw error;
    v == null ? mins.delete(api_idx) : mins.set(api_idx, v);
  };
  const getAck = async () => {
    const { data } = await sb.from("stock_alert_ack").select("last_ack_id").eq("user_id", me.id).maybeSingle();
    if (data) return data.last_ack_id;
    const { data: top } = await sb.from("stock_alerts").select("id").order("id", { ascending: false }).limit(1);
    const id = top?.[0]?.id ?? 0;
    await saveAck(id);
    return id;
  };
  const saveAck = async id => {
    ackId = id;
    await sb.from("stock_alert_ack").upsert({ user_id: me.id, last_ack_id: id, updated_at: new Date().toISOString() });
  };
  const ruleText = () => `직전 대비 ${DIR[settings.direction] || ""} ${Number(settings.pct_threshold)}% 이상${settings.soldout_always ? " · 품절 시 항상" : ""} · 최소수량 ${mins.size}개 상품`;

  // ---------- 새 알림 확인 → 팝업 ----------
  async function check() {
    if (!me || busy || popupOpen) return;
    busy = true;
    try {
      if (ackId == null) ackId = await getAck();
      const { data, error } = await sb.from("stock_alerts").select("*").gt("id", ackId).order("id", { ascending: false }).limit(1000);
      if (error) throw error;
      if (!data.length) return;
      await loadPrefs();
      const list = data.filter(a => !mutes.has(a.api_idx));
      if (!list.length) { await saveAck(data[0].id); return; }
      showPopup(list, data[0].id);
    } catch (e) { console.warn("[재고알림]", e); }
    finally { busy = false; }
  }

  function showPopup(list, maxId) {
    popupOpen = true;
    const ov = document.createElement("div");
    ov.className = "sa-ov";
    ov.innerHTML = `<div class="sa-box pop">
      <div class="sa-hd"><h3>🔔 재고 알림 ${list.length}건</h3><span class="sa-mut">${H(ruleText())}</span></div>
      <div class="sa-bd"><table class="sa-t"><thead><tr><th>시각</th><th>상품</th><th class="n">직전 → 현재</th><th>알림</th><th><label style="display:flex;gap:4px;align-items:center;cursor:pointer;color:inherit"><input type="checkbox" class="sa-all">알림 끄기</label></th></tr></thead><tbody>
      ${list.map(a => `<tr>
        <td class="sa-mut">${when(a.created_at)}</td>
        <td>${label(a)}<div class="sa-code">${H(a.code)}</div></td>
        <td class="n">${num(a.prev_stock)} → <b>${num(a.new_stock)}</b>${a.kind !== "change" && pctTxt(a) ? `<div class="sa-mut" style="font-size:12px">${pctTxt(a)}</div>` : ""}</td>
        <td>${kindBadge(a)}</td>
        <td><input type="checkbox" class="sa-m" data-id="${H(a.api_idx)}" title="체크하면 이 상품은 앞으로 팝업이 뜨지 않습니다"></td></tr>`).join("")}
      </tbody></table></div>
      <div class="sa-ft"><span class="sa-mut" style="margin-right:auto;font-size:12.5px">체크한 상품은 앞으로 팝업이 뜨지 않아요 (설정에서 다시 켤 수 있어요)</span>
        <button class="sa-btn g sa-board">설정 열기</button><button class="sa-btn sa-ok">확인</button></div></div>`;
    document.body.append(ov);
    ov.querySelector(".sa-all").onchange = e => ov.querySelectorAll(".sa-m").forEach(c => (c.checked = e.target.checked));
    const done = async openAfter => {
      const ids = [...new Set([...ov.querySelectorAll(".sa-m:checked")].map(c => c.dataset.id))];
      try { for (const id of ids) await setMute(id, true); } catch (e) { alert("알림 끄기 저장 실패: " + (e.message || e)); }
      await saveAck(maxId);
      ov.remove(); popupOpen = false; refreshBadge(); refreshHome();
      if (openAfter) openBoard("items");
    };
    ov.querySelector(".sa-ok").onclick = () => done(false);
    ov.querySelector(".sa-board").onclick = () => done(true);
  }

  // ---------- 설정 · 알림 보드 ----------
  //  tab: alerts(알림 내역) | items(상품별 설정) | rules(전체 기준)
  let tab = "alerts", itemFilter = "all";
  async function openBoard(startTab, startFilter) {
    if (startTab) tab = startTab;
    if (startFilter) itemFilter = startFilter;
    document.querySelector(".sa-ov.board")?.remove();
    const ov = document.createElement("div");
    ov.className = "sa-ov board";
    ov.innerHTML = `<div class="sa-box">
      <div class="sa-hd"><h3>⚙️ 재고 알림 설정</h3>
        <div class="sa-tabs"><button data-t="alerts">알림 내역</button><button data-t="items">상품별 설정</button><button data-t="rules">전체 기준</button></div>
        <button class="sa-btn g sa-x">닫기</button></div>
      <div class="sa-bd"><div class="sa-st sa-mut">불러오는 중...</div><div class="sa-body"></div></div></div>`;
    document.body.append(ov);
    const close = () => { ov.remove(); refreshHome(); };
    ov.onclick = e => { if (e.target === ov) close(); };
    ov.querySelector(".sa-x").onclick = close;
    ov.querySelectorAll(".sa-tabs button").forEach(b => (b.onclick = () => { tab = b.dataset.t; draw(); }));

    const st = ov.querySelector(".sa-st"), body = ov.querySelector(".sa-body");
    let alerts = [], items = [], q = "";
    try {
      const [s] = await Promise.all([sb.from("stock_sync_state").select("*").eq("id", 1).maybeSingle(), loadPrefs()]);
      const x = s.data;
      st.className = "sa-st " + (x?.last_status === "error" ? "err" : "sa-mut");
      st.textContent = x ? `수집기 ${x.last_status === "error" ? "오류" : "정상"} · 마지막 수집 ${when(x.last_run_at)} · ${x.last_message || ""}` : "수집기가 아직 한 번도 실행되지 않았어요.";
      const r1 = await sb.from("stock_alerts").select("*").order("id", { ascending: false }).limit(1000);
      if (r1.error) throw r1.error;
      alerts = r1.data;
    } catch (e) { body.innerHTML = `<div class="sa-st err">불러오기 실패: ${H(e.message || e)}</div>`; return; }

    const toggleBtn = id => `<button class="sa-tg ${mutes.has(id) ? "off" : ""}" data-id="${H(id)}">${mutes.has(id) ? "🔕 알림 꺼짐" : "🔔 알림 받음"}</button>`;
    const itemMatch = r => (!q || `${r.name} ${r.code} ${r.color}`.toLowerCase().includes(q)) && (
      itemFilter === "all" ? true : itemFilter === "off" ? mutes.has(r.api_idx) : itemFilter === "on" ? !mutes.has(r.api_idx)
      : itemFilter === "min" ? mins.has(r.api_idx) : itemFilter === "below" ? mins.has(r.api_idx) && r.stock <= mins.get(r.api_idx)
      : itemFilter === "zero" ? r.stock === 0 : true);

    body.innerHTML = `<div class="sa-tools sa-search"><input class="sa-q" placeholder="상품명 · 코드 · 색상 검색" style="flex:1;min-width:200px">
        <select class="sa-f"></select><span class="sa-mut sa-cnt" style="font-size:12.5px"></span></div><div class="sa-list"></div>`;
    const list = body.querySelector(".sa-list"), sel = body.querySelector(".sa-f");
    body.querySelector(".sa-q").addEventListener("input", e => { q = e.target.value.trim().toLowerCase(); draw(); });
    sel.onchange = e => { itemFilter = e.target.value; draw(); };

    async function draw() {
      ov.querySelectorAll(".sa-tabs button").forEach(b => b.classList.toggle("on", b.dataset.t === tab));
      body.querySelector(".sa-search").style.display = tab === "rules" ? "none" : "";
      body.querySelector(".sa-cnt").textContent = `최소수량 ${mins.size}개 · 알림 끈 상품 ${mutes.size}개`;
      const opts = tab === "alerts"
        ? [["all", "전체"], ["on", "알림 받는 상품"], ["off", "알림 끈 상품"]]
        : [["all", "전체 상품"], ["min", "최소수량 설정된 상품"], ["below", "최소수량 이하인 상품"], ["zero", "품절(0개) 상품"], ["on", "알림 받는 상품"], ["off", "알림 끈 상품"]];
      if (!opts.some(o => o[0] === itemFilter)) itemFilter = "all";
      sel.innerHTML = opts.map(([v, t]) => `<option value="${v}" ${v === itemFilter ? "selected" : ""}>${t}</option>`).join("");

      if (tab === "rules") return drawRules();
      if (tab === "items" && !items.length) {
        list.innerHTML = `<div class="sa-mut">상품 목록 불러오는 중...</div>`;
        try { items = await fetchAll("stock_snapshot", "api_idx,code,name,color,stock,discontinued", x => x.order("name", { ascending: true })); }
        catch (e) { list.innerHTML = `<div class="sa-st err">불러오기 실패: ${H(e.message || e)}</div>`; return; }
      }
      if (tab === "alerts") {
        const rows = alerts.filter(itemMatch);
        list.innerHTML = rows.length ? `<table class="sa-t"><thead><tr><th>시각</th><th>상품</th><th class="n">직전 → 현재</th><th>알림</th><th>알림 받기</th></tr></thead><tbody>
          ${rows.map(a => `<tr class="${mutes.has(a.api_idx) ? "sa-muted" : ""}"><td class="sa-mut">${when(a.created_at)}</td>
            <td>${label(a)}<div class="sa-code">${H(a.code)}</div></td>
            <td class="n">${num(a.prev_stock)} → <b>${num(a.new_stock)}</b></td>
            <td>${kindBadge(a)}</td><td>${toggleBtn(a.api_idx)}</td></tr>`).join("")}</tbody></table>
          <div class="sa-mut" style="font-size:12px;margin-top:8px">최근 1,000건까지 표시 · 기록은 90일 보관</div>`
          : `<div class="sa-empty">조건에 맞는 알림 기록이 없어요.</div>`;
      } else {
        const rows = items.filter(itemMatch);
        list.innerHTML = `<p class="sa-mut" style="font-size:12.5px;margin:0 0 8px">최소수량을 입력하면 출고가능재고가 그 수량 <b>이하로 떨어지는 순간</b> 한 번 알림이 떠요. 비우면 해제돼요. (입력 후 Enter 또는 다른 칸 클릭 시 저장)</p>
          <table class="sa-t"><thead><tr><th>상품</th><th>상품코드</th><th class="n">출고가능재고</th><th class="n">최소수량</th><th>알림 받기</th></tr></thead><tbody>
          ${rows.map(r => `<tr class="${mutes.has(r.api_idx) ? "sa-muted" : ""}"><td>${label(r)}${r.discontinued ? ` <span class="sa-mut">· 미사용</span>` : ""}</td>
            <td class="sa-code">${H(r.code)}</td>
            <td class="n" style="${mins.has(r.api_idx) && r.stock <= mins.get(r.api_idx) ? "color:#b45309;font-weight:700" : ""}">${num(r.stock)}</td>
            <td class="n"><input class="sa-in min" type="number" min="0" step="1" inputmode="numeric" data-id="${H(r.api_idx)}" value="${mins.has(r.api_idx) ? mins.get(r.api_idx) : ""}" placeholder="-"></td>
            <td>${toggleBtn(r.api_idx)}</td></tr>`).join("")}
          </tbody></table><div class="sa-mut" style="font-size:12px;margin-top:8px">${num(rows.length)}개 상품</div>`;
        list.querySelectorAll(".sa-in.min").forEach(inp => {
          const save = async () => {
            const raw = inp.value.trim(), id = inp.dataset.id;
            const v = raw === "" ? null : Math.floor(Number(raw));
            if (v != null && (!Number.isFinite(v) || v < 0)) { inp.classList.add("bad"); return; }
            if ((mins.get(id) ?? null) === v) return;
            inp.classList.remove("bad", "saved");
            try { await setMin(id, v); inp.classList.add("saved"); body.querySelector(".sa-cnt").textContent = `최소수량 ${mins.size}개 · 알림 끈 상품 ${mutes.size}개`; setTimeout(() => inp.classList.remove("saved"), 1200); }
            catch (e) { inp.classList.add("bad"); alert("최소수량 저장 실패: " + (e.message || e)); }
          };
          inp.addEventListener("change", save);
          inp.addEventListener("keydown", e => { if (e.key === "Enter") inp.blur(); });
        });
      }
      list.querySelectorAll(".sa-tg").forEach(b => (b.onclick = async () => {
        const id = b.dataset.id, off = !mutes.has(id);
        b.disabled = true;
        try { await setMute(id, off); draw(); } catch (e) { alert("저장 실패: " + (e.message || e)); b.disabled = false; }
      }));
    }

    function drawRules() {
      list.innerHTML = `<form class="sa-form">
        <label>변동률 기준 (%) — 직전 수집(5분 전) 대비 이만큼 이상 바뀌면 알림
          <input class="sa-in" name="pct" type="number" min="1" max="1000" step="1" value="${Number(settings.pct_threshold)}" style="width:120px" required></label>
        <label>변동 방향
          <select class="sa-in" name="dir" style="width:200px">${Object.entries(DIR).map(([v, t]) => `<option value="${v}" ${v === settings.direction ? "selected" : ""}>${t}</option>`).join("")}</select></label>
        <label class="chk"><input type="checkbox" name="sold" ${settings.soldout_always ? "checked" : ""}> 품절(0개)이 되면 변동률과 상관없이 항상 알림</label>
        <div class="sa-mut" style="font-size:12.5px">상품별 <b>최소수량</b>과 <b>알림 끄기</b>는 '상품별 설정' 탭에서 정해요. 한 상품에 여러 조건이 겹치면 품절 → 최소수량 → 변동률 순으로 한 번만 알려요.</div>
        <div><button class="sa-btn" type="submit">저장</button> <span class="sa-mut sa-msg" style="font-size:13px;margin-left:8px"></span></div>
      </form>`;
      const f = list.querySelector("form");
      f.onsubmit = async e => {
        e.preventDefault();
        const pct = Number(f.pct.value), msg = f.querySelector(".sa-msg");
        if (!(pct > 0)) { msg.textContent = "변동률은 1 이상으로 입력해 주세요."; return; }
        const row = { pct_threshold: pct, direction: f.dir.value, soldout_always: f.sold.checked, updated_at: new Date().toISOString(), updated_by: me.id };
        const { error } = await sb.from("stock_alert_settings").update(row).eq("id", 1);
        if (error) { msg.textContent = "저장 실패: " + error.message; return; }
        Object.assign(settings, row);
        msg.textContent = "저장했어요. 다음 수집(최대 5분 후)부터 적용돼요.";
      };
    }
    draw();
  }

  // ---------- 첫 화면 대시보드 ----------
  let homeSeq = 0;
  async function renderHome(shell) {
    shell("home", `<div class="sa-dash" id="sa-dash"><h2>📦 재고 알림 대시보드
      <button class="sa-btn g" data-open="rules">⚙️ 알림 설정</button></h2>
      <div class="sa-st sa-mut" id="sa-dst">불러오는 중...</div><div id="sa-dbody"></div></div>`);
    document.querySelector('#sa-dash [data-open="rules"]').onclick = () => openBoard("rules");
    await fillHome();
  }
  async function fillHome() {
    const root = document.getElementById("sa-dbody");
    if (!root) return;
    if (!me) me = (await sb.auth.getSession()).data.session?.user ?? null;   // app.js 가 먼저 화면을 그린 경우
    if (!me) return;
    const seq = ++homeSeq;
    try {
      if (ackId == null) ackId = await getAck();
      const since = new Date(Date.now() - 13 * 864e5); since.setHours(0, 0, 0, 0);
      const [snap, al, st] = await Promise.all([
        fetchAll("stock_snapshot", "api_idx,code,name,color,stock"),
        fetchAll("stock_alerts", "*", q => q.gte("created_at", since.toISOString()).order("id", { ascending: false })),
        sb.from("stock_sync_state").select("*").eq("id", 1).maybeSingle(),
        loadPrefs(),
      ]);
      if (seq !== homeSeq || !document.getElementById("sa-dbody")) return;
      const s = st.data;
      const dst = document.getElementById("sa-dst");
      dst.className = "sa-st " + (s?.last_status === "error" ? "err" : "sa-mut");
      dst.innerHTML = `${s?.last_status === "error" ? "⚠️ 수집기 오류" : "✅ 수집기 정상"} · 마지막 수집 ${when(s?.last_run_at)} · ${H(s?.last_message || "")}<br>알림 기준: ${H(ruleText())}`;

      const today = new Date(); today.setHours(0, 0, 0, 0);
      const live = al.filter(a => !mutes.has(a.api_idx));
      const unread = live.filter(a => a.id > ackId).length;
      const todayN = live.filter(a => new Date(a.created_at) >= today).length;
      const zero = snap.filter(r => r.stock === 0 && !mutes.has(r.api_idx));
      const below = snap.filter(r => mins.has(r.api_idx) && r.stock <= mins.get(r.api_idx) && !mutes.has(r.api_idx)).sort((a, b) => a.stock - b.stock);
      const totalAvail = snap.reduce((t, r) => t + (r.stock || 0), 0);

      // 최근 14일 일별 알림 수 (알림 끈 상품 제외)
      const days = [...Array(14)].map((_, i) => { const d = new Date(since); d.setDate(d.getDate() + i); return d; });
      const key = d => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
      const cnt = new Map(days.map(d => [key(d), 0]));
      live.forEach(a => { const k = key(new Date(a.created_at)); if (cnt.has(k)) cnt.set(k, cnt.get(k) + 1); });
      const max = Math.max(1, ...cnt.values());

      const tile = (l, v, sub, act) => `<div class="sa-tile" data-act="${act}"><div class="l">${l}</div><div class="v">${v}</div><div class="s">${sub}</div></div>`;
      root.innerHTML = `<div class="sa-tiles">
          ${tile("확인 안 한 알림", num(unread), "팝업에서 확인하면 0", "alerts")}
          ${tile("오늘 알림", num(todayN), "알림 끈 상품 제외", "alerts")}
          ${tile("최소수량 이하", num(below.length), `최소수량 설정 ${num(mins.size)}개 중`, "below")}
          ${tile("품절 상품", num(zero.length), `전체 ${num(snap.length)}개 중`, "zero")}
          ${tile("출고가능재고 합계", num(totalAvail), "DADA-ERP 기준", "items")}
          ${tile("알림 끈 상품", num(mutes.size), "설정에서 다시 켤 수 있어요", "off")}
        </div>
        <div class="sa-grid2">
          <div class="sa-card"><h3>🔔 최근 알림 <a data-act="alerts">전체 보기</a></h3><div class="sa-scroll">
            ${live.length ? `<table class="sa-t"><tbody>${live.slice(0, 30).map(a => `<tr><td class="sa-mut" style="white-space:nowrap">${when(a.created_at)}</td>
              <td>${label(a)}<div class="sa-code">${H(a.code)}</div></td><td class="n">${num(a.prev_stock)} → <b>${num(a.new_stock)}</b></td><td>${kindBadge(a)}</td></tr>`).join("")}</tbody></table>`
              : `<div class="sa-empty">최근 14일 동안 알림이 없어요.</div>`}</div></div>
          <div class="sa-card"><h3>⚠️ 최소수량 이하 상품 <a data-act="min">최소수량 설정</a></h3><div class="sa-scroll">
            ${below.length ? `<table class="sa-t"><thead><tr><th>상품</th><th class="n">출고가능</th><th class="n">최소수량</th></tr></thead><tbody>${below.map(r => `<tr><td>${label(r)}<div class="sa-code">${H(r.code)}</div></td>
              <td class="n" style="color:#b45309;font-weight:700">${num(r.stock)}</td><td class="n">${num(mins.get(r.api_idx))}</td></tr>`).join("")}</tbody></table>`
              : `<div class="sa-empty">${mins.size ? "최소수량 이하로 떨어진 상품이 없어요." : "아직 최소수량을 정한 상품이 없어요. '최소수량 설정'에서 상품별로 입력해 보세요."}</div>`}</div></div>
        </div>
        <div class="sa-card"><h3>📊 최근 14일 일별 알림 수</h3>
          <div class="sa-bars">${days.map(d => { const v = cnt.get(key(d)); return `<div class="c" title="${d.getMonth() + 1}/${d.getDate()} 알림 ${v}건"><span>${d.getMonth() + 1}/${d.getDate()} · ${v}건</span><i style="height:${(v / max) * 100}%"></i></div>`; }).join("")}</div>
          <div class="sa-xl">${days.map((d, i) => `<div>${i % 2 === 1 ? "" : `${d.getMonth() + 1}/${d.getDate()}`}</div>`).join("")}</div>
        </div>
        <div class="sa-card"><h3>⛔ 품절 상품 <span class="sa-mut" style="font-weight:400;font-size:12.5px">(${num(zero.length)}개)</span> <a data-act="zero">상품별 설정에서 보기</a></h3>
          <div class="sa-scroll" style="max-height:220px">${zero.length ? zero.slice(0, 200).map(r => `<span class="sa-k" style="margin:0 6px 6px 0;font-weight:500">${label(r)}</span>`).join("") : `<div class="sa-empty">품절 상품이 없어요.</div>`}</div></div>`;
      root.querySelectorAll("[data-act]").forEach(el => (el.onclick = () => {
        const a = el.dataset.act;
        if (a === "alerts") openBoard("alerts", "all");
        else openBoard("items", a === "items" ? "all" : a);
      }));
    } catch (e) {
      root.innerHTML = `<div class="sa-st err">대시보드를 불러오지 못했어요: ${H(e.message || e)}</div>`;
    }
  }
  function refreshHome() { if (document.getElementById("sa-dbody")) fillHome(); }
  window.StockAlertHome = shell => renderHome(shell);     // app.js 첫 화면에서 호출
  window.StockAlert = { openBoard, refreshHome };

  // ---------- 버튼 배지 ----------
  async function refreshBadge() {
    if (!me || ackId == null) return;
    const { count } = await sb.from("stock_alerts").select("id", { count: "exact", head: true }).gt("id", ackId);
    fab.innerHTML = `📦 재고알림${count ? `<span class="b">${count}</span>` : ""}`;
  }

  // ---------- 로그인 상태에 따라 켜고 끄기 ----------
  const tick = () => check().then(refreshBadge).then(() => { if (!popupOpen && !document.querySelector(".sa-ov")) refreshHome(); });
  function start() {
    fab.style.display = "block";
    tick();
    clearInterval(timer);
    timer = setInterval(tick, POLL_MS);
  }
  function stop() {
    clearInterval(timer); timer = null; ackId = null;
    fab.style.display = "none";
    document.querySelectorAll(".sa-ov").forEach(e => e.remove());
    popupOpen = false;
  }
  document.addEventListener("visibilitychange", () => { if (!document.hidden && me) check(); });
  let startedFor = null;
  sb.auth.onAuthStateChange((_, s) => {
    const u = s?.user ?? null;
    if ((u?.id ?? null) === startedFor) return;
    if (startedFor) stop();
    me = u; ackId = null; startedFor = u?.id ?? null;
    if (me) start();
  });
})();
// =====================================================================
// 재고 변동 알림 (DADA-ERP 출고가능재고 → Supabase → 대시보드 · 팝업 · 설정)
//  - 첫 화면(#/home) : 재고 알림 대시보드   (app.js route() 가 StockAlertHome 호출)
//  - 팝업            : 새 알림이 생기면 1분 안에 표시 (로그인 상태에서만)
//  - 설정            : 전체 기준(변동률 %, 방향, 품절) + 상품별 최소수량 · 알림 끄기
// index.html 의 app.js 아래에 <script src="stock-alert.js"></script>
// =====================================================================
(() => {
  const POLL_MS = 60 * 1000;
  const H = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const num = n => Number(n ?? 0).toLocaleString("ko-KR");
  const when = t => t ? new Date(t).toLocaleString("ko-KR", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }) : "-";
  const label = r => H(r.name) + (r.color ? ` <span class="sa-mut">(${H(r.color)})</span>` : "");
  const DIR = { both: "증가·감소 모두", down: "감소만", up: "증가만" };
  const kindBadge = a => a.kind === "soldout" ? `<span class="sa-k sold">⛔ 품절</span>`
    : a.kind === "min" ? `<span class="sa-k min">⚠️ 최소수량(${num(a.min_qty)}) 이하</span>`
    : `<span class="sa-k chg">${a.change_pct == null ? "📥 입고 (0→)" : (a.change_pct > 0 ? "▲ +" : "▼ ") + Number(a.change_pct).toFixed(1) + "%"}</span>`;
  const pctTxt = a => a.change_pct == null ? "" : (a.change_pct > 0 ? "+" : "") + Number(a.change_pct).toFixed(1) + "%";

  let me = null, timer = null, ackId = null, busy = false, popupOpen = false;
  let mutes = new Set(), mins = new Map(), settings = { pct_threshold: 50, direction: "both", soldout_always: true };

  // ---------- 스타일 ----------
  const css = document.createElement("style");
  css.textContent = `
#sa-fab{position:fixed;right:20px;bottom:20px;z-index:900;background:var(--pri,#4f46e5);color:#fff;border:0;border-radius:99px;padding:10px 16px;font:600 14px/1 inherit;box-shadow:0 6px 18px rgba(0,0,0,.2);cursor:pointer;display:none}
#sa-fab .b{display:inline-block;min-width:18px;margin-left:6px;padding:2px 6px;border-radius:99px;background:#ef4444;font-size:12px}
.sa-ov{position:fixed;inset:0;z-index:1000;background:rgba(10,12,20,.55);display:flex;align-items:flex-start;justify-content:center;padding:5vh 16px;overflow:auto}
.sa-box{background:var(--card,#fff);color:var(--tx,#111);border-radius:14px;width:min(980px,100%);box-shadow:0 20px 60px rgba(0,0,0,.35);display:flex;flex-direction:column;max-height:90vh}
.sa-box.pop{width:min(780px,100%);border-top:6px solid #ef4444}
.sa-hd{padding:16px 20px 12px;border-bottom:1px solid var(--line,#e5e7eb);display:flex;gap:12px;align-items:center;flex-wrap:wrap}
.sa-hd h3{margin:0;font-size:18px}.sa-hd .sa-x{margin-left:auto}
.sa-bd{padding:12px 20px;overflow:auto;flex:1}
.sa-ft{padding:12px 20px;border-top:1px solid var(--line,#e5e7eb);display:flex;gap:8px;justify-content:flex-end;align-items:center;flex-wrap:wrap}
.sa-t{border-collapse:collapse;width:100%;font-size:13.5px}
.sa-t th,.sa-t td{padding:7px 8px;border-bottom:1px solid var(--line,#e5e7eb);text-align:left;vertical-align:middle;white-space:normal}
.sa-t th{color:var(--mut,#6b7280);font-weight:500;font-size:12.5px;position:sticky;top:0;background:var(--card,#fff)}
.sa-t td.n,.sa-t th.n{text-align:right;white-space:nowrap}
.sa-mut{color:var(--mut,#6b7280)}.sa-code{font-family:ui-monospace,Menlo,monospace;font-size:12px;color:var(--mut,#6b7280)}
.sa-k{display:inline-block;font-weight:700;font-size:12.5px;white-space:nowrap;padding:2px 8px;border-radius:99px;border:1px solid var(--line,#e5e7eb)}
.sa-k.sold{color:#b91c1c;background:#fef2f2;border-color:#fecaca}.sa-k.min{color:#b45309;background:#fffbeb;border-color:#fde68a}.sa-k.chg{color:var(--tx,#111)}
.sa-tabs{display:flex;gap:6px;flex-wrap:wrap}.sa-tabs button{background:none;color:var(--mut,#6b7280);border:1px solid var(--line,#e5e7eb);padding:6px 12px;border-radius:8px;cursor:pointer;font:inherit}
.sa-tabs button.on{background:var(--pri,#4f46e5);color:#fff;border-color:var(--pri,#4f46e5)}
.sa-tg{border:1px solid var(--line,#e5e7eb);border-radius:99px;padding:4px 10px;font:inherit;font-size:12.5px;cursor:pointer;white-space:nowrap;background:#ecfdf5;color:#047857}
.sa-tg.off{background:#f3f4f6;color:#6b7280}
tr.sa-muted td{opacity:.55}
.sa-tools{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px;align-items:center}
.sa-tools input,.sa-tools select,.sa-in{font:inherit;padding:6px 9px;border:1px solid var(--line,#e5e7eb);border-radius:8px;background:var(--bg,#f5f6f8);color:var(--tx,#111)}
.sa-in.min{width:90px;text-align:right}.sa-in.saved{outline:2px solid #16a34a}.sa-in.bad{outline:2px solid #dc2626}
.sa-st{font-size:12.5px;margin-bottom:10px}.sa-st.err{color:#dc2626}
.sa-btn{font:inherit;background:var(--pri,#4f46e5);color:#fff;border:0;border-radius:8px;padding:8px 14px;cursor:pointer}
.sa-btn.g{background:none;color:var(--tx,#111);border:1px solid var(--line,#e5e7eb)}
.sa-form{display:grid;gap:16px;max-width:560px}.sa-form label{display:block;font-size:13px;color:var(--mut,#6b7280)}.sa-form label>*{display:block;margin-top:6px}
.sa-form .chk{display:flex;gap:8px;align-items:center;color:var(--tx,#111);font-size:14px}.sa-form .chk input{margin:0}
/* ---- 대시보드 ---- */
.sa-dash h2{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.sa-dash h2 .sa-btn{margin-left:auto;font-size:13px;padding:7px 12px}
.sa-tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-bottom:16px}
.sa-tile{background:var(--card,#fff);border:1px solid var(--line,#e5e7eb);border-radius:12px;padding:14px 16px;cursor:pointer}
.sa-tile:hover{border-color:var(--pri,#4f46e5)}.sa-tile .l{font-size:12.5px;color:var(--mut,#6b7280)}.sa-tile .v{font-size:26px;font-weight:800;margin-top:4px;font-variant-numeric:tabular-nums}
.sa-tile .s{font-size:12px;color:var(--mut,#6b7280);margin-top:2px}
.sa-grid2{display:grid;grid-template-columns:1fr 1fr;gap:16px}@media(max-width:1100px){.sa-grid2{grid-template-columns:1fr}}
.sa-card{background:var(--card,#fff);border:1px solid var(--line,#e5e7eb);border-radius:12px;padding:16px 18px;margin-bottom:16px}
.sa-card h3{margin:0 0 10px;font-size:15px;display:flex;align-items:center;gap:8px}.sa-card h3 a{margin-left:auto;font-size:12.5px;font-weight:500;color:var(--pri,#4f46e5);cursor:pointer}
.sa-scroll{max-height:360px;overflow:auto}
.sa-bars{display:flex;align-items:flex-end;gap:2px;height:120px;padding-top:8px;border-bottom:1px solid var(--line,#e5e7eb)}
.sa-bars .c{flex:1;display:flex;flex-direction:column;justify-content:flex-end;height:100%;position:relative}
.sa-bars .c i{display:block;background:var(--pri,#4f46e5);border-radius:4px 4px 0 0;min-height:0}.sa-bars .c:hover i{opacity:.75}
.sa-bars .c span{position:absolute;bottom:calc(100% + 2px);left:50%;transform:translateX(-50%);font-size:11px;color:var(--tx,#111);white-space:nowrap;display:none;background:var(--card,#fff);border:1px solid var(--line,#e5e7eb);border-radius:6px;padding:2px 6px}
.sa-bars .c:hover span{display:block}
.sa-xl{display:flex;gap:2px;font-size:10.5px;color:var(--mut,#6b7280);margin-top:4px}.sa-xl div{flex:1;text-align:center}
.sa-empty{color:var(--mut,#6b7280);font-size:13px;padding:10px 0}`;
  document.head.append(css);

  const fab = document.createElement("button");
  fab.id = "sa-fab";
  fab.innerHTML = `📦 재고알림`;
  fab.onclick = () => openBoard("alerts");
  document.body.append(fab);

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
  const loadPrefs = async () => {
    const [m, r, s] = await Promise.all([
      fetchAll("stock_alert_mutes", "api_idx"),
      fetchAll("stock_alert_rules", "api_idx,min_qty", q => q.not("min_qty", "is", null)),
      sb.from("stock_alert_settings").select("*").eq("id", 1).maybeSingle(),
    ]);
    mutes = new Set(m.map(x => x.api_idx));
    mins = new Map(r.map(x => [x.api_idx, x.min_qty]));
    if (s.data) settings = s.data;
  };
  const setMute = async (api_idx, off) => {
    const { error } = off
      ? await sb.from("stock_alert_mutes").upsert({ api_idx })
      : await sb.from("stock_alert_mutes").delete().eq("api_idx", api_idx);
    if (error) throw error;
    off ? mutes.add(api_idx) : mutes.delete(api_idx);
  };
  const setMin = async (api_idx, v) => {
    const { error } = v == null
      ? await sb.from("stock_alert_rules").delete().eq("api_idx", api_idx)
      : await sb.from("stock_alert_rules").upsert({ api_idx, min_qty: v, updated_at: new Date().toISOString() });
    if (error) throw error;
    v == null ? mins.delete(api_idx) : mins.set(api_idx, v);
  };
  const getAck = async () => {
    const { data } = await sb.from("stock_alert_ack").select("last_ack_id").eq("user_id", me.id).maybeSingle();
    if (data) return data.last_ack_id;
    const { data: top } = await sb.from("stock_alerts").select("id").order("id", { ascending: false }).limit(1);
    const id = top?.[0]?.id ?? 0;
    await saveAck(id);
    return id;
  };
  const saveAck = async id => {
    ackId = id;
    await sb.from("stock_alert_ack").upsert({ user_id: me.id, last_ack_id: id, updated_at: new Date().toISOString() });
  };
  const ruleText = () => `직전 대비 ${DIR[settings.direction] || ""} ${Number(settings.pct_threshold)}% 이상${settings.soldout_always ? " · 품절 시 항상" : ""} · 최소수량 ${mins.size}개 상품`;

  // ---------- 새 알림 확인 → 팝업 ----------
  async function check() {
    if (!me || busy || popupOpen) return;
    busy = true;
    try {
      if (ackId == null) ackId = await getAck();
      const { data, error } = await sb.from("stock_alerts").select("*").gt("id", ackId).order("id", { ascending: false }).limit(1000);
      if (error) throw error;
      if (!data.length) return;
      await loadPrefs();
      const list = data.filter(a => !mutes.has(a.api_idx));
      if (!list.length) { await saveAck(data[0].id); return; }
      showPopup(list, data[0].id);
    } catch (e) { console.warn("[재고알림]", e); }
    finally { busy = false; }
  }

  function showPopup(list, maxId) {
    popupOpen = true;
    const ov = document.createElement("div");
    ov.className = "sa-ov";
    ov.innerHTML = `<div class="sa-box pop">
      <div class="sa-hd"><h3>🔔 재고 알림 ${list.length}건</h3><span class="sa-mut">${H(ruleText())}</span></div>
      <div class="sa-bd"><table class="sa-t"><thead><tr><th>시각</th><th>상품</th><th class="n">직전 → 현재</th><th>알림</th><th><label style="display:flex;gap:4px;align-items:center;cursor:pointer;color:inherit"><input type="checkbox" class="sa-all">알림 끄기</label></th></tr></thead><tbody>
      ${list.map(a => `<tr>
        <td class="sa-mut">${when(a.created_at)}</td>
        <td>${label(a)}<div class="sa-code">${H(a.code)}</div></td>
        <td class="n">${num(a.prev_stock)} → <b>${num(a.new_stock)}</b>${a.kind !== "change" && pctTxt(a) ? `<div class="sa-mut" style="font-size:12px">${pctTxt(a)}</div>` : ""}</td>
        <td>${kindBadge(a)}</td>
        <td><input type="checkbox" class="sa-m" data-id="${H(a.api_idx)}" title="체크하면 이 상품은 앞으로 팝업이 뜨지 않습니다"></td></tr>`).join("")}
      </tbody></table></div>
      <div class="sa-ft"><span class="sa-mut" style="margin-right:auto;font-size:12.5px">체크한 상품은 앞으로 팝업이 뜨지 않아요 (설정에서 다시 켤 수 있어요)</span>
        <button class="sa-btn g sa-board">설정 열기</button><button class="sa-btn sa-ok">확인</button></div></div>`;
    document.body.append(ov);
    ov.querySelector(".sa-all").onchange = e => ov.querySelectorAll(".sa-m").forEach(c => (c.checked = e.target.checked));
    const done = async openAfter => {
      const ids = [...new Set([...ov.querySelectorAll(".sa-m:checked")].map(c => c.dataset.id))];
      try { for (const id of ids) await setMute(id, true); } catch (e) { alert("알림 끄기 저장 실패: " + (e.message || e)); }
      await saveAck(maxId);
      ov.remove(); popupOpen = false; refreshBadge(); refreshHome();
      if (openAfter) openBoard("items");
    };
    ov.querySelector(".sa-ok").onclick = () => done(false);
    ov.querySelector(".sa-board").onclick = () => done(true);
  }

  // ---------- 설정 · 알림 보드 ----------
  //  tab: alerts(알림 내역) | items(상품별 설정) | rules(전체 기준)
  let tab = "alerts", itemFilter = "all";
  async function openBoard(startTab, startFilter) {
    if (startTab) tab = startTab;
    if (startFilter) itemFilter = startFilter;
    document.querySelector(".sa-ov.board")?.remove();
    const ov = document.createElement("div");
    ov.className = "sa-ov board";
    ov.innerHTML = `<div class="sa-box">
      <div class="sa-hd"><h3>⚙️ 재고 알림 설정</h3>
        <div class="sa-tabs"><button data-t="alerts">알림 내역</button><button data-t="items">상품별 설정</button><button data-t="rules">전체 기준</button></div>
        <button class="sa-btn g sa-x">닫기</button></div>
      <div class="sa-bd"><div class="sa-st sa-mut">불러오는 중...</div><div class="sa-body"></div></div></div>`;
    document.body.append(ov);
    const close = () => { ov.remove(); refreshHome(); };
    ov.onclick = e => { if (e.target === ov) close(); };
    ov.querySelector(".sa-x").onclick = close;
    ov.querySelectorAll(".sa-tabs button").forEach(b => (b.onclick = () => { tab = b.dataset.t; draw(); }));

    const st = ov.querySelector(".sa-st"), body = ov.querySelector(".sa-body");
    let alerts = [], items = [], q = "";
    try {
      const [s] = await Promise.all([sb.from("stock_sync_state").select("*").eq("id", 1).maybeSingle(), loadPrefs()]);
      const x = s.data;
      st.className = "sa-st " + (x?.last_status === "error" ? "err" : "sa-mut");
      st.textContent = x ? `수집기 ${x.last_status === "error" ? "오류" : "정상"} · 마지막 수집 ${when(x.last_run_at)} · ${x.last_message || ""}` : "수집기가 아직 한 번도 실행되지 않았어요.";
      const r1 = await sb.from("stock_alerts").select("*").order("id", { ascending: false }).limit(1000);
      if (r1.error) throw r1.error;
      alerts = r1.data;
    } catch (e) { body.innerHTML = `<div class="sa-st err">불러오기 실패: ${H(e.message || e)}</div>`; return; }

    const toggleBtn = id => `<button class="sa-tg ${mutes.has(id) ? "off" : ""}" data-id="${H(id)}">${mutes.has(id) ? "🔕 알림 꺼짐" : "🔔 알림 받음"}</button>`;
    const itemMatch = r => (!q || `${r.name} ${r.code} ${r.color}`.toLowerCase().includes(q)) && (
      itemFilter === "all" ? true : itemFilter === "off" ? mutes.has(r.api_idx) : itemFilter === "on" ? !mutes.has(r.api_idx)
      : itemFilter === "min" ? mins.has(r.api_idx) : itemFilter === "below" ? mins.has(r.api_idx) && r.stock <= mins.get(r.api_idx)
      : itemFilter === "zero" ? r.stock === 0 : true);

    body.innerHTML = `<div class="sa-tools sa-search"><input class="sa-q" placeholder="상품명 · 코드 · 색상 검색" style="flex:1;min-width:200px">
        <select class="sa-f"></select><span class="sa-mut sa-cnt" style="font-size:12.5px"></span></div><div class="sa-list"></div>`;
    const list = body.querySelector(".sa-list"), sel = body.querySelector(".sa-f");
    body.querySelector(".sa-q").addEventListener("input", e => { q = e.target.value.trim().toLowerCase(); draw(); });
    sel.onchange = e => { itemFilter = e.target.value; draw(); };

    async function draw() {
      ov.querySelectorAll(".sa-tabs button").forEach(b => b.classList.toggle("on", b.dataset.t === tab));
      body.querySelector(".sa-search").style.display = tab === "rules" ? "none" : "";
      body.querySelector(".sa-cnt").textContent = `최소수량 ${mins.size}개 · 알림 끈 상품 ${mutes.size}개`;
      const opts = tab === "alerts"
        ? [["all", "전체"], ["on", "알림 받는 상품"], ["off", "알림 끈 상품"]]
        : [["all", "전체 상품"], ["min", "최소수량 설정된 상품"], ["below", "최소수량 이하인 상품"], ["zero", "품절(0개) 상품"], ["on", "알림 받는 상품"], ["off", "알림 끈 상품"]];
      if (!opts.some(o => o[0] === itemFilter)) itemFilter = "all";
      sel.innerHTML = opts.map(([v, t]) => `<option value="${v}" ${v === itemFilter ? "selected" : ""}>${t}</option>`).join("");

      if (tab === "rules") return drawRules();
      if (tab === "items" && !items.length) {
        list.innerHTML = `<div class="sa-mut">상품 목록 불러오는 중...</div>`;
        try { items = await fetchAll("stock_snapshot", "api_idx,code,name,color,stock,discontinued", x => x.order("name", { ascending: true })); }
        catch (e) { list.innerHTML = `<div class="sa-st err">불러오기 실패: ${H(e.message || e)}</div>`; return; }
      }
      if (tab === "alerts") {
        const rows = alerts.filter(itemMatch);
        list.innerHTML = rows.length ? `<table class="sa-t"><thead><tr><th>시각</th><th>상품</th><th class="n">직전 → 현재</th><th>알림</th><th>알림 받기</th></tr></thead><tbody>
          ${rows.map(a => `<tr class="${mutes.has(a.api_idx) ? "sa-muted" : ""}"><td class="sa-mut">${when(a.created_at)}</td>
            <td>${label(a)}<div class="sa-code">${H(a.code)}</div></td>
            <td class="n">${num(a.prev_stock)} → <b>${num(a.new_stock)}</b></td>
            <td>${kindBadge(a)}</td><td>${toggleBtn(a.api_idx)}</td></tr>`).join("")}</tbody></table>
          <div class="sa-mut" style="font-size:12px;margin-top:8px">최근 1,000건까지 표시 · 기록은 90일 보관</div>`
          : `<div class="sa-empty">조건에 맞는 알림 기록이 없어요.</div>`;
      } else {
        const rows = items.filter(itemMatch);
        list.innerHTML = `<p class="sa-mut" style="font-size:12.5px;margin:0 0 8px">최소수량을 입력하면 출고가능재고가 그 수량 <b>이하로 떨어지는 순간</b> 한 번 알림이 떠요. 비우면 해제돼요. (입력 후 Enter 또는 다른 칸 클릭 시 저장)</p>
          <table class="sa-t"><thead><tr><th>상품</th><th>상품코드</th><th class="n">출고가능재고</th><th class="n">최소수량</th><th>알림 받기</th></tr></thead><tbody>
          ${rows.map(r => `<tr class="${mutes.has(r.api_idx) ? "sa-muted" : ""}"><td>${label(r)}${r.discontinued ? ` <span class="sa-mut">· 미사용</span>` : ""}</td>
            <td class="sa-code">${H(r.code)}</td>
            <td class="n" style="${mins.has(r.api_idx) && r.stock <= mins.get(r.api_idx) ? "color:#b45309;font-weight:700" : ""}">${num(r.stock)}</td>
            <td class="n"><input class="sa-in min" type="number" min="0" step="1" inputmode="numeric" data-id="${H(r.api_idx)}" value="${mins.has(r.api_idx) ? mins.get(r.api_idx) : ""}" placeholder="-"></td>
            <td>${toggleBtn(r.api_idx)}</td></tr>`).join("")}
          </tbody></table><div class="sa-mut" style="font-size:12px;margin-top:8px">${num(rows.length)}개 상품</div>`;
        list.querySelectorAll(".sa-in.min").forEach(inp => {
          const save = async () => {
            const raw = inp.value.trim(), id = inp.dataset.id;
            const v = raw === "" ? null : Math.floor(Number(raw));
            if (v != null && (!Number.isFinite(v) || v < 0)) { inp.classList.add("bad"); return; }
            if ((mins.get(id) ?? null) === v) return;
            inp.classList.remove("bad", "saved");
            try { await setMin(id, v); inp.classList.add("saved"); body.querySelector(".sa-cnt").textContent = `최소수량 ${mins.size}개 · 알림 끈 상품 ${mutes.size}개`; setTimeout(() => inp.classList.remove("saved"), 1200); }
            catch (e) { inp.classList.add("bad"); alert("최소수량 저장 실패: " + (e.message || e)); }
          };
          inp.addEventListener("change", save);
          inp.addEventListener("keydown", e => { if (e.key === "Enter") inp.blur(); });
        });
      }
      list.querySelectorAll(".sa-tg").forEach(b => (b.onclick = async () => {
        const id = b.dataset.id, off = !mutes.has(id);
        b.disabled = true;
        try { await setMute(id, off); draw(); } catch (e) { alert("저장 실패: " + (e.message || e)); b.disabled = false; }
      }));
    }

    function drawRules() {
      list.innerHTML = `<form class="sa-form">
        <label>변동률 기준 (%) — 직전 수집(5분 전) 대비 이만큼 이상 바뀌면 알림
          <input class="sa-in" name="pct" type="number" min="1" max="1000" step="1" value="${Number(settings.pct_threshold)}" style="width:120px" required></label>
        <label>변동 방향
          <select class="sa-in" name="dir" style="width:200px">${Object.entries(DIR).map(([v, t]) => `<option value="${v}" ${v === settings.direction ? "selected" : ""}>${t}</option>`).join("")}</select></label>
        <label class="chk"><input type="checkbox" name="sold" ${settings.soldout_always ? "checked" : ""}> 품절(0개)이 되면 변동률과 상관없이 항상 알림</label>
        <div class="sa-mut" style="font-size:12.5px">상품별 <b>최소수량</b>과 <b>알림 끄기</b>는 '상품별 설정' 탭에서 정해요. 한 상품에 여러 조건이 겹치면 품절 → 최소수량 → 변동률 순으로 한 번만 알려요.</div>
        <div><button class="sa-btn" type="submit">저장</button> <span class="sa-mut sa-msg" style="font-size:13px;margin-left:8px"></span></div>
      </form>`;
      const f = list.querySelector("form");
      f.onsubmit = async e => {
        e.preventDefault();
        const pct = Number(f.pct.value), msg = f.querySelector(".sa-msg");
        if (!(pct > 0)) { msg.textContent = "변동률은 1 이상으로 입력해 주세요."; return; }
        const row = { pct_threshold: pct, direction: f.dir.value, soldout_always: f.sold.checked, updated_at: new Date().toISOString(), updated_by: me.id };
        const { error } = await sb.from("stock_alert_settings").update(row).eq("id", 1);
        if (error) { msg.textContent = "저장 실패: " + error.message; return; }
        Object.assign(settings, row);
        msg.textContent = "저장했어요. 다음 수집(최대 5분 후)부터 적용돼요.";
      };
    }
    draw();
  }

  // ---------- 첫 화면 대시보드 ----------
  let homeSeq = 0;
  async function renderHome(shell) {
    shell("home", `<div class="sa-dash" id="sa-dash"><h2>📦 재고 알림 대시보드
      <button class="sa-btn g" data-open="rules">⚙️ 알림 설정</button></h2>
      <div class="sa-st sa-mut" id="sa-dst">불러오는 중...</div><div id="sa-dbody"></div></div>`);
    document.querySelector('#sa-dash [data-open="rules"]').onclick = () => openBoard("rules");
    await fillHome();
  }
  async function fillHome() {
    const root = document.getElementById("sa-dbody");
    if (!root) return;
    if (!me) me = (await sb.auth.getSession()).data.session?.user ?? null;   // app.js 가 먼저 화면을 그린 경우
    if (!me) return;
    const seq = ++homeSeq;
    try {
      if (ackId == null) ackId = await getAck();
      const since = new Date(Date.now() - 13 * 864e5); since.setHours(0, 0, 0, 0);
      const [snap, al, st] = await Promise.all([
        fetchAll("stock_snapshot", "api_idx,code,name,color,stock"),
        fetchAll("stock_alerts", "*", q => q.gte("created_at", since.toISOString()).order("id", { ascending: false })),
        sb.from("stock_sync_state").select("*").eq("id", 1).maybeSingle(),
        loadPrefs(),
      ]);
      if (seq !== homeSeq || !document.getElementById("sa-dbody")) return;
      const s = st.data;
      const dst = document.getElementById("sa-dst");
      dst.className = "sa-st " + (s?.last_status === "error" ? "err" : "sa-mut");
      dst.innerHTML = `${s?.last_status === "error" ? "⚠️ 수집기 오류" : "✅ 수집기 정상"} · 마지막 수집 ${when(s?.last_run_at)} · ${H(s?.last_message || "")}<br>알림 기준: ${H(ruleText())}`;

      const today = new Date(); today.setHours(0, 0, 0, 0);
      const live = al.filter(a => !mutes.has(a.api_idx));
      const unread = live.filter(a => a.id > ackId).length;
      const todayN = live.filter(a => new Date(a.created_at) >= today).length;
      const zero = snap.filter(r => r.stock === 0 && !mutes.has(r.api_idx));
      const below = snap.filter(r => mins.has(r.api_idx) && r.stock <= mins.get(r.api_idx) && !mutes.has(r.api_idx)).sort((a, b) => a.stock - b.stock);
      const totalAvail = snap.reduce((t, r) => t + (r.stock || 0), 0);

      // 최근 14일 일별 알림 수 (알림 끈 상품 제외)
      const days = [...Array(14)].map((_, i) => { const d = new Date(since); d.setDate(d.getDate() + i); return d; });
      const key = d => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
      const cnt = new Map(days.map(d => [key(d), 0]));
      live.forEach(a => { const k = key(new Date(a.created_at)); if (cnt.has(k)) cnt.set(k, cnt.get(k) + 1); });
      const max = Math.max(1, ...cnt.values());

      const tile = (l, v, sub, act) => `<div class="sa-tile" data-act="${act}"><div class="l">${l}</div><div class="v">${v}</div><div class="s">${sub}</div></div>`;
      root.innerHTML = `<div class="sa-tiles">
          ${tile("확인 안 한 알림", num(unread), "팝업에서 확인하면 0", "alerts")}
          ${tile("오늘 알림", num(todayN), "알림 끈 상품 제외", "alerts")}
          ${tile("최소수량 이하", num(below.length), `최소수량 설정 ${num(mins.size)}개 중`, "below")}
          ${tile("품절 상품", num(zero.length), `전체 ${num(snap.length)}개 중`, "zero")}
          ${tile("출고가능재고 합계", num(totalAvail), "DADA-ERP 기준", "items")}
          ${tile("알림 끈 상품", num(mutes.size), "설정에서 다시 켤 수 있어요", "off")}
        </div>
        <div class="sa-grid2">
          <div class="sa-card"><h3>🔔 최근 알림 <a data-act="alerts">전체 보기</a></h3><div class="sa-scroll">
            ${live.length ? `<table class="sa-t"><tbody>${live.slice(0, 30).map(a => `<tr><td class="sa-mut" style="white-space:nowrap">${when(a.created_at)}</td>
              <td>${label(a)}<div class="sa-code">${H(a.code)}</div></td><td class="n">${num(a.prev_stock)} → <b>${num(a.new_stock)}</b></td><td>${kindBadge(a)}</td></tr>`).join("")}</tbody></table>`
              : `<div class="sa-empty">최근 14일 동안 알림이 없어요.</div>`}</div></div>
          <div class="sa-card"><h3>⚠️ 최소수량 이하 상품 <a data-act="min">최소수량 설정</a></h3><div class="sa-scroll">
            ${below.length ? `<table class="sa-t"><thead><tr><th>상품</th><th class="n">출고가능</th><th class="n">최소수량</th></tr></thead><tbody>${below.map(r => `<tr><td>${label(r)}<div class="sa-code">${H(r.code)}</div></td>
              <td class="n" style="color:#b45309;font-weight:700">${num(r.stock)}</td><td class="n">${num(mins.get(r.api_idx))}</td></tr>`).join("")}</tbody></table>`
              : `<div class="sa-empty">${mins.size ? "최소수량 이하로 떨어진 상품이 없어요." : "아직 최소수량을 정한 상품이 없어요. '최소수량 설정'에서 상품별로 입력해 보세요."}</div>`}</div></div>
        </div>
        <div class="sa-card"><h3>📊 최근 14일 일별 알림 수</h3>
          <div class="sa-bars">${days.map(d => { const v = cnt.get(key(d)); return `<div class="c" title="${d.getMonth() + 1}/${d.getDate()} 알림 ${v}건"><span>${d.getMonth() + 1}/${d.getDate()} · ${v}건</span><i style="height:${(v / max) * 100}%"></i></div>`; }).join("")}</div>
          <div class="sa-xl">${days.map((d, i) => `<div>${i % 2 === 1 ? "" : `${d.getMonth() + 1}/${d.getDate()}`}</div>`).join("")}</div>
        </div>
        <div class="sa-card"><h3>⛔ 품절 상품 <span class="sa-mut" style="font-weight:400;font-size:12.5px">(${num(zero.length)}개)</span> <a data-act="zero">상품별 설정에서 보기</a></h3>
          <div class="sa-scroll" style="max-height:220px">${zero.length ? zero.slice(0, 200).map(r => `<span class="sa-k" style="margin:0 6px 6px 0;font-weight:500">${label(r)}</span>`).join("") : `<div class="sa-empty">품절 상품이 없어요.</div>`}</div></div>`;
      root.querySelectorAll("[data-act]").forEach(el => (el.onclick = () => {
        const a = el.dataset.act;
        if (a === "alerts") openBoard("alerts", "all");
        else openBoard("items", a === "items" ? "all" : a);
      }));
    } catch (e) {
      root.innerHTML = `<div class="sa-st err">대시보드를 불러오지 못했어요: ${H(e.message || e)}</div>`;
    }
  }
  function refreshHome() { if (document.getElementById("sa-dbody")) fillHome(); }
  window.StockAlertHome = shell => renderHome(shell);     // app.js 첫 화면에서 호출
  window.StockAlert = { openBoard, refreshHome };

  // ---------- 버튼 배지 ----------
  async function refreshBadge() {
    if (!me || ackId == null) return;
    const { count } = await sb.from("stock_alerts").select("id", { count: "exact", head: true }).gt("id", ackId);
    fab.innerHTML = `📦 재고알림${count ? `<span class="b">${count}</span>` : ""}`;
  }

  // ---------- 로그인 상태에 따라 켜고 끄기 ----------
  const tick = () => check().then(refreshBadge).then(() => { if (!popupOpen && !document.querySelector(".sa-ov")) refreshHome(); });
  function start() {
    fab.style.display = "block";
    tick();
    clearInterval(timer);
    timer = setInterval(tick, POLL_MS);
  }
  function stop() {
    clearInterval(timer); timer = null; ackId = null;
    fab.style.display = "none";
    document.querySelectorAll(".sa-ov").forEach(e => e.remove());
    popupOpen = false;
  }
  document.addEventListener("visibilitychange", () => { if (!document.hidden && me) check(); });
  let startedFor = null;
  sb.auth.onAuthStateChange((_, s) => {
    const u = s?.user ?? null;
    if ((u?.id ?? null) === startedFor) return;
    if (startedFor) stop();
    me = u; ackId = null; startedFor = u?.id ?? null;
    if (me) start();
  });
})();
