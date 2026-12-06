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
    : a.kind === "days" ? `<span class="sa-k days">⏳ 재고 소진 임박</span>`
    : a.kind === "surge" ? `<span class="sa-k surge">🔥 판매 급증</span>`
    : `<span class="sa-k chg">${a.change_pct == null ? "📥 입고 (0→)" : (a.change_pct > 0 ? "▲ +" : "▼ ") + Number(a.change_pct).toFixed(1) + "%"}</span>`;
  const tagOf = a => a.kind === "soldout" ? `<span class="tag sold">⛔ 품절</span>`
    : a.kind === "min" ? `<span class="tag min">⚠ 최소수량 이하</span>`
    : a.kind === "days" ? `<span class="tag days">⏳ 소진 임박</span>`
    : a.kind === "surge" ? `<span class="tag surge">🔥 판매 급증</span>`
    : `<span class="tag chg">${a.change_pct == null ? "📥 입고" : (a.change_pct > 0 ? "▲ +" : "▼ ") + Number(a.change_pct).toFixed(1) + "%"}</span>`;
  const moveTxt = a => (a.kind === "days" || a.kind === "surge")
    ? `<b>${num(a.new_stock)}</b><div class="sa-mut" style="font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:300px;margin-left:auto;text-align:right" title="${H(a.detail || "")}">${H(a.detail || "")}</div>`
    : `${num(a.prev_stock)} → <b>${num(a.new_stock)}</b>`;
  const pctTxt = a => a.change_pct == null ? "" : (a.change_pct > 0 ? "+" : "") + Number(a.change_pct).toFixed(1) + "%";

  let me = null, timer = null, ackId = null, busy = false, popupOpen = false;
  let mutes = new Set(), mins = new Map(), settings = { pct_threshold: 50, direction: "both", soldout_always: true, days_enabled: true, days_threshold: 14, surge_enabled: true, surge_mult: 3, surge_min_qty: 10 };
  let myName = null, names = new Map(), muteInfo = new Map();   // 로그인 사용자 이름 · user_id→이름 · 알림 끈 사람/시각
  const plain = r => `${r.name || r.api_idx || ""}${r.color ? ` (${r.color})` : ""}`;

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
.sa-k.days{color:#6d28d9;background:#f5f3ff;border-color:#ddd6fe}.sa-k.surge{color:#c2410c;background:#fff7ed;border-color:#fed7aa}
.sa-who{font-size:11px;color:var(--mut,#6b7280);margin-top:3px;white-space:nowrap}
.sa-fs{border:1px solid var(--line,#e5e7eb);border-radius:10px;padding:12px 14px;margin:0;display:grid;gap:12px}.sa-fs legend{font-weight:700;padding:0 6px;font-size:14px}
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
    const [m, r, st, u] = await Promise.all([
      fetchAll("stock_alert_mutes", "api_idx,muted_by,muted_at"),
      fetchAll("stock_alert_rules", "api_idx,min_qty", q => q.not("min_qty", "is", null)),
      sb.from("stock_alert_settings").select("*").eq("id", 1).maybeSingle(),
      sb.from("stock_alert_users").select("user_id,name"),
    ]);
    names = new Map((u.data || []).map(x => [x.user_id, x.name]));
    if (me && names.get(me.id)) myName = names.get(me.id);
    mutes = new Set(m.map(x => x.api_idx));
    muteInfo = new Map(m.filter(x => x.muted_by || x.muted_at).map(x => [x.api_idx, `${names.get(x.muted_by) || "이름 없음"} · ${when(x.muted_at)}`]));
    mins = new Map(r.map(x => [x.api_idx, x.min_qty]));
    if (st.data) settings = { ...settings, ...st.data };
  };
  // 누가 바꿨는지 기록 (stock_alert_log)
  const logAct = async (action, api_idx, item_label, detail) => {
    try { await sb.from("stock_alert_log").insert({ user_id: me.id, user_name: myName, action, api_idx: api_idx ?? null, item_label: item_label ?? null, detail: detail ?? null }); }
    catch (e) { console.warn("[재고알림] 기록 실패", e); }
  };
  // 이름이 없는 계정은 처음 설정을 바꿀 때(또는 로그인 직후) 스스로 이름을 입력
  async function ensureName() {
    if (myName) return true;
    if (!me) return false;
    const { data } = await sb.from("stock_alert_users").select("name").eq("user_id", me.id).maybeSingle();
    if (data?.name) { myName = data.name; names.set(me.id, myName); return true; }
    return new Promise(resolve => {
      document.querySelector(".sa-name")?.remove();
      const ov = document.createElement("div");
      ov.className = "sa-ov sa-name"; ov.style.zIndex = 1100;
      ov.innerHTML = `<div class="sa-box" style="width:min(420px,100%);margin-top:10vh;max-height:none">
        <div class="sa-hd"><h3>👤 이름을 입력해 주세요</h3></div>
        <div class="sa-bd"><p class="sa-mut" style="margin:0 0 12px;font-size:13px">알림을 끄고 켜거나 기준을 바꿀 때 <b>누가 했는지</b> 기록으로 남겨요. 한 번만 입력하면 돼요.<br><span class="sa-code">${H(me.email || "")}</span></p>
          <input class="sa-in" id="sa-nm" maxlength="20" placeholder="예) 홍길동" style="width:100%;box-sizing:border-box"><div class="sa-st err" id="sa-nm-err" style="margin:8px 0 0"></div></div>
        <div class="sa-ft"><button class="sa-btn g" id="sa-nm-no">나중에</button><button class="sa-btn" id="sa-nm-ok">저장</button></div></div>`;
      document.body.append(ov);
      const inp = ov.querySelector("#sa-nm"), err = ov.querySelector("#sa-nm-err");
      inp.focus();
      const finish = ok => { ov.remove(); resolve(ok); };
      const save = async () => {
        const name = inp.value.trim();
        if (!name) { err.textContent = "이름을 입력해 주세요."; return; }
        const { error } = await sb.from("stock_alert_users").upsert({ user_id: me.id, email: me.email, name, updated_at: new Date().toISOString() });
        if (error) { err.textContent = "저장 실패: " + error.message; return; }
        myName = name; names.set(me.id, name); finish(true);
      };
      ov.querySelector("#sa-nm-ok").onclick = save;
      ov.querySelector("#sa-nm-no").onclick = () => finish(false);
      inp.addEventListener("keydown", e => { if (e.key === "Enter") save(); });
    });
  }
  const setMute = async (api_idx, off, itemLabel) => {
    if (!(await ensureName())) throw new Error("이름을 입력해야 알림 설정을 바꿀 수 있어요.");
    const now = new Date().toISOString();
    const { error } = off
      ? await sb.from("stock_alert_mutes").upsert({ api_idx, muted_by: me.id, muted_at: now })
      : await sb.from("stock_alert_mutes").delete().eq("api_idx", api_idx);
    if (error) throw error;
    if (off) { mutes.add(api_idx); muteInfo.set(api_idx, `${myName} · ${when(now)}`); } else { mutes.delete(api_idx); muteInfo.delete(api_idx); }
    logAct(off ? "알림 끄기" : "알림 켜기", api_idx, itemLabel);
  };
  const setMin = async (api_idx, v, itemLabel) => {
    if (!(await ensureName())) throw new Error("이름을 입력해야 알림 설정을 바꿀 수 있어요.");
    const old = mins.get(api_idx);
    const { error } = v == null
      ? await sb.from("stock_alert_rules").delete().eq("api_idx", api_idx)
      : await sb.from("stock_alert_rules").upsert({ api_idx, min_qty: v, updated_at: new Date().toISOString(), updated_by: me.id });
    if (error) throw error;
    v == null ? mins.delete(api_idx) : mins.set(api_idx, v);
    logAct(v == null ? "최소수량 해제" : "최소수량 설정", api_idx, itemLabel, `${old ?? "없음"} → ${v ?? "해제"}`);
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
  const ruleText = () => [
    `직전 대비 ${DIR[settings.direction] || ""} ${Number(settings.pct_threshold)}% 이상`,
    settings.soldout_always ? "품절 시 항상" : "",
    settings.days_enabled ? `남은 ${Number(settings.days_threshold)}일치 이하` : "",
    settings.surge_enabled ? `일평균의 ${Number(settings.surge_mult)}배 이상 급증` : "",
    `최소수량 ${mins.size}개 상품`].filter(Boolean).join(" · ");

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
      <div class="sa-bd"><table class="sa-t"><thead><tr><th>시각</th><th>상품</th><th class="n">직전 → 현재</th><th>알림</th></tr></thead><tbody>
      ${list.map(a => `<tr>
        <td class="sa-mut">${when(a.created_at)}</td>
        <td>${label(a)}<div class="sa-code">${H(a.code)}</div></td>
        <td class="n">${moveTxt(a)}${a.kind !== "change" && pctTxt(a) ? `<div class="sa-mut" style="font-size:12px">${pctTxt(a)}</div>` : ""}</td>
        <td>${kindBadge(a)}</td></tr>`).join("")}
      </tbody></table></div>
      <div class="sa-ft"><span class="sa-mut" style="margin-right:auto;font-size:12.5px">확인하면 이 알림이 내 화면에서만 닫혀요. 다른 사람 화면은 그대로예요. 알림 끄기·켜기는 설정 열기에서 해요</span>
        <button class="sa-btn g sa-board">설정 열기</button><button class="sa-btn sa-ok">확인</button></div></div>`;
    document.body.append(ov);
    const done = async openAfter => {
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
        <div class="sa-tabs"><button data-t="alerts">알림 내역</button><button data-t="items">상품별 설정</button><button data-t="rules">전체 기준</button><button data-t="log">변경 기록</button></div>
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

    const toggleBtn = id => { const off = mutes.has(id), w = muteInfo.get(id);
      return `<button class="sa-tg ${off ? "off" : ""}" data-id="${H(id)}">${off ? "🔕 알림 꺼짐" : "🔔 알림 받음"}</button>${off && w ? `<div class="sa-who">${H(w)}</div>` : ""}`; };
    const labelOf = id => { const r = items.find(x => x.api_idx === id) || alerts.find(x => x.api_idx === id); return r ? plain(r) : id; };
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
      body.querySelector(".sa-search").style.display = tab === "rules" || tab === "log" ? "none" : "";
      body.querySelector(".sa-cnt").textContent = `최소수량 ${mins.size}개 · 알림 끈 상품 ${mutes.size}개`;
      const opts = tab === "alerts"
        ? [["all", "전체"], ["on", "알림 받는 상품"], ["off", "알림 끈 상품"]]
        : [["all", "전체 상품"], ["min", "최소수량 설정된 상품"], ["below", "최소수량 이하인 상품"], ["zero", "품절(0개) 상품"], ["on", "알림 받는 상품"], ["off", "알림 끈 상품"]];
      if (!opts.some(o => o[0] === itemFilter)) itemFilter = "all";
      sel.innerHTML = opts.map(([v, t]) => `<option value="${v}" ${v === itemFilter ? "selected" : ""}>${t}</option>`).join("");

      if (tab === "rules") return drawRules();
      if (tab === "log") return drawLog();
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
            <td class="n">${moveTxt(a)}</td>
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
            try { await setMin(id, v, labelOf(id)); inp.classList.add("saved"); body.querySelector(".sa-cnt").textContent = `최소수량 ${mins.size}개 · 알림 끈 상품 ${mutes.size}개`; setTimeout(() => inp.classList.remove("saved"), 1200); }
            catch (e) { inp.classList.add("bad"); alert("최소수량 저장 실패: " + (e.message || e)); }
          };
          inp.addEventListener("change", save);
          inp.addEventListener("keydown", e => { if (e.key === "Enter") inp.blur(); });
        });
      }
      list.querySelectorAll(".sa-tg").forEach(b => (b.onclick = async () => {
        const id = b.dataset.id, off = !mutes.has(id);
        b.disabled = true;
        try { await setMute(id, off, labelOf(id)); draw(); } catch (e) { alert("저장 실패: " + (e.message || e)); b.disabled = false; }
      }));
    }

    async function drawLog() {
      list.innerHTML = `<div class="sa-mut">불러오는 중...</div>`;
      const { data, error } = await sb.from("stock_alert_log").select("*").order("id", { ascending: false }).limit(300);
      if (error) { list.innerHTML = `<div class="sa-st err">불러오기 실패: ${H(error.message)}</div>`; return; }
      list.innerHTML = data.length ? `<table class="sa-t"><thead><tr><th>시각</th><th>사용자</th><th>작업</th><th>상품</th><th>내용</th></tr></thead><tbody>
        ${data.map(r => `<tr><td class="sa-mut" style="white-space:nowrap">${when(r.at)}</td><td><b>${H(r.user_name || names.get(r.user_id) || "이름 없음")}</b></td><td style="white-space:nowrap">${H(r.action)}</td><td>${H(r.item_label || "-")}</td><td class="sa-mut">${H(r.detail || "")}</td></tr>`).join("")}</tbody></table>
        <div class="sa-mut" style="font-size:12px;margin-top:8px">알림 끄기·켜기, 최소수량, 전체 기준 변경이 최근 300건까지 표시돼요.</div>`
        : `<div class="sa-empty">아직 변경 기록이 없어요. 지금부터 알림 설정을 바꾸면 누가 언제 했는지 여기에 남아요.</div>`;
    }
    function drawRules() {
      const S = settings, who = S.updated_by ? names.get(S.updated_by) : null;
      list.innerHTML = `<form class="sa-form">
        <fieldset class="sa-fs"><legend>📉 변동률 알림</legend>
          <label>변동률 기준 (%) — 직전 수집(5분 전) 대비 이만큼 이상 바뀌면 알림
            <input class="sa-in" name="pct" type="number" min="1" max="1000" step="1" value="${Number(S.pct_threshold)}" style="width:120px" required></label>
          <label>변동 방향
            <select class="sa-in" name="dir" style="width:200px">${Object.entries(DIR).map(([v, t]) => `<option value="${v}" ${v === S.direction ? "selected" : ""}>${t}</option>`).join("")}</select></label>
          <label class="chk"><input type="checkbox" name="sold" ${S.soldout_always ? "checked" : ""}> 품절(0개)이 되면 변동률과 상관없이 항상 알림</label></fieldset>
        <fieldset class="sa-fs"><legend>⏳ 남은일수 알림</legend>
          <label class="chk"><input type="checkbox" name="days_on" ${S.days_enabled ? "checked" : ""}> 사용</label>
          <label>재고가 며칠치 이하로 남으면 알림
            <input class="sa-in" name="days" type="number" min="1" max="365" step="1" value="${Number(S.days_threshold)}" style="width:120px"></label>
          <div class="sa-mut" style="font-size:12.5px">재고 ÷ 최근 일평균 판매로 계산해요. 기준 아래로 <b>내려가는 순간 한 번</b> 알리고, 재고가 회복됐다가 다시 내려가면 또 알려요. 발주 체크에서 제외·발주 진행 중인 품목은 빼요. 이미 기준 아래에 있는 상품은 대시보드의 '남은일수 부족' 목록에서 볼 수 있어요.</div></fieldset>
        <fieldset class="sa-fs"><legend>🔥 급증 감지</legend>
          <label class="chk"><input type="checkbox" name="surge_on" ${S.surge_enabled ? "checked" : ""}> 사용</label>
          <label>평소(최근 일평균 판매)의 몇 배 이상 나가면 알림
            <input class="sa-in" name="mult" type="number" min="1.1" max="100" step="0.1" value="${Number(S.surge_mult)}" style="width:120px"></label>
          <label>최소 출고수량(개) — 이보다 적게 나간 건 배수가 커도 무시
            <input class="sa-in" name="sq" type="number" min="1" step="1" value="${Number(S.surge_min_qty)}" style="width:120px"></label>
          <div class="sa-mut" style="font-size:12.5px">오늘(한국시간 0시부터) 재고가 줄어든 합계를 기준으로 해요. 같은 날 같은 상품은 출고량이 <b>2배로 늘 때만</b> 다시 알려요. 평소 거의 안 팔리던 상품도 최소 출고수량만 넘으면 알려요.</div></fieldset>
        <div class="sa-mut" style="font-size:12.5px">상품별 <b>최소수량</b>과 <b>알림 끄기</b>는 '상품별 설정' 탭에서 정해요. 한 상품에 여러 조건이 겹치면 품절 → 최소수량 → 변동률 순으로 하나만 알려요(남은일수·급증은 별도).</div>
        <div><button class="sa-btn" type="submit">저장</button> <span class="sa-mut sa-msg" style="font-size:13px;margin-left:8px"></span></div>
        <div class="sa-mut" style="font-size:12px">${S.updated_at ? `마지막 변경: ${H(who || "기록 없음")} · ${when(S.updated_at)}` : ""}</div>
      </form>`;
      const f = list.querySelector("form");
      f.onsubmit = async e => {
        e.preventDefault();
        const msg = f.querySelector(".sa-msg");
        const pct = Number(f.pct.value), days = Number(f.days.value), mult = Number(f.mult.value), sq = Math.floor(Number(f.sq.value));
        if (!(pct > 0)) { msg.textContent = "변동률은 1 이상으로 입력해 주세요."; return; }
        if (!(days >= 1)) { msg.textContent = "남은일수는 1 이상으로 입력해 주세요."; return; }
        if (!(mult > 1)) { msg.textContent = "급증 배수는 1보다 크게 입력해 주세요."; return; }
        if (!(sq >= 1)) { msg.textContent = "최소 출고수량은 1 이상으로 입력해 주세요."; return; }
        if (!(await ensureName())) { msg.textContent = "이름을 입력해야 기준을 바꿀 수 있어요."; return; }
        const row = { pct_threshold: pct, direction: f.dir.value, soldout_always: f.sold.checked, days_enabled: f.days_on.checked, days_threshold: days,
          surge_enabled: f.surge_on.checked, surge_mult: mult, surge_min_qty: sq, updated_at: new Date().toISOString(), updated_by: me.id };
        const { error } = await sb.from("stock_alert_settings").update(row).eq("id", 1);
        if (error) { msg.textContent = "저장 실패: " + error.message; return; }
        Object.assign(settings, row);
        logAct("전체 기준 변경", null, null, `변동률 ${pct}%(${DIR[row.direction]})${row.soldout_always ? " · 품절 항상" : ""} / 남은일수 ${row.days_enabled ? days + "일" : "끔"} / 급증 ${row.surge_enabled ? mult + "배·최소 " + sq + "개" : "끔"}`);
        msg.textContent = "저장했어요. 다음 수집(최대 5분 후)부터 적용돼요.";
      };
    }
    draw();
  }

  // ---------- 첫 화면 대시보드 ----------
  let homeSeq = 0;
  async function renderHome(shell) {
    shell("home", `<div class="ph"><div><h1>재고 알림 대시보드</h1><div class="sub" id="sa-dst"><span>불러오는 중...</span></div></div>
      <div class="act"><button class="btn w" data-open="alerts">알림 내역</button><button class="btn pri" data-open="rules">⚙ 알림 설정</button></div></div>
      <div class="chips" id="sa-chips"></div><div id="sa-dbody"></div>`);
    document.querySelectorAll('.ph [data-open]').forEach(b => b.onclick = () => openBoard(b.dataset.open, b.dataset.open === "alerts" ? "all" : undefined));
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
      const [snap, al, st, , ocv] = await Promise.all([
        fetchAll("stock_snapshot", "api_idx,code,name,color,stock"),
        fetchAll("stock_alerts", "*", q => q.gte("created_at", since.toISOString()).order("id", { ascending: false })),
        sb.from("stock_sync_state").select("*").eq("id", 1).maybeSingle(),
        loadPrefs(),
        sb.from("order_check_view").select("item_name,current_stock,daily_avg,days_left,excluded,ordered").then(r => r.data || [], () => []),
      ]);
      if (seq !== homeSeq || !document.getElementById("sa-dbody")) return;
      const s = st.data;
      const dst = document.getElementById("sa-dst");
      dst.className = "sub";
      dst.innerHTML = `<span><span class="dot ${s?.last_status === "error" ? "bad" : ""}"></span>${s?.last_status === "error" ? "수집기 오류" : "수집기 정상"}</span><span>마지막 수집 ${when(s?.last_run_at)}</span><span>전체 ${num(snap.length)}개 상품</span>`;
      const chips = document.getElementById("sa-chips");
      if (chips) chips.innerHTML = [["📉", `변동률 ${DIR[settings.direction] ? DIR[settings.direction] + " " : ""}${Number(settings.pct_threshold)}%`], settings.soldout_always ? ["⛔", "품절 시 항상"] : null,
        settings.days_enabled ? ["⏳", `남은 ${Number(settings.days_threshold)}일치 이하`] : null, settings.surge_enabled ? ["🔥", `일평균 ${Number(settings.surge_mult)}배 이상 급증`] : null, ["⚠️", `최소수량 ${mins.size}개 상품`]]
        .filter(Boolean).map(([i, t]) => `<span class="chip"><i>${i}</i>${H(t)}</span>`).join("") + `<span class="chip lk" data-act="off"><i>🔕</i>알림 끈 상품 ${num(mutes.size)}개</span>`;
      const today = new Date(); today.setHours(0, 0, 0, 0);
      const live = al.filter(a => !mutes.has(a.api_idx));
      const unread = live.filter(a => a.id > ackId).length;
      const todayN = live.filter(a => new Date(a.created_at) >= today).length;
      const zero = snap.filter(r => r.stock === 0 && !mutes.has(r.api_idx));
      const below = snap.filter(r => mins.has(r.api_idx) && r.stock <= mins.get(r.api_idx) && !mutes.has(r.api_idx)).sort((a, b) => a.stock - b.stock);
      const low = (ocv || []).filter(r => !r.excluded && !r.ordered && Number(r.current_stock) > 0 && r.days_left != null && Number(r.days_left) <= Number(settings.days_threshold)).sort((x, y) => x.days_left - y.days_left);
      const totalAvail = snap.reduce((t, r) => t + (r.stock || 0), 0);

      // 최근 14일 일별 알림 수 (알림 끈 상품 제외)
      const days = [...Array(14)].map((_, i) => { const d = new Date(since); d.setDate(d.getDate() + i); return d; });
      const key = d => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
      const cnt = new Map(days.map(d => [key(d), 0]));
      live.forEach(a => { const k = key(new Date(a.created_at)); if (cnt.has(k)) cnt.set(k, cnt.get(k) + 1); });
      const max = Math.max(1, ...cnt.values());

      const kpi = (cls, ic, l, v, sub, act) => `<div class="card kpi ${cls}" data-act="${act}"><div class="ic">${ic}</div><div class="l">${l}</div><div class="v">${v}</div><div class="s">${sub}</div></div>`;
      const nmCell = (r, code) => `<td class="nm nmc" title="${H(plain(r))}"><b>${H(plain(r))}</b>${code ? `<small>${H(code)}</small>` : ""}</td>`;
      const lowShown = low.slice(0, 100), dmax = Math.max(1, Number(settings.days_threshold) || 14);
      root.innerHTML = `<div class="kpis">
          ${kpi("", "🔔", "확인 안 한 알림", num(unread), "팝업에서 확인하면 0", "alerts")}
          ${kpi("sky", "📅", "오늘 알림", num(todayN), "알림 끈 상품 제외", "alerts")}
          ${kpi("warn", "⚠️", "최소수량 이하", num(below.length), `최소수량 설정 ${num(mins.size)}개 중`, "below")}
          ${kpi("vio", "⏳", "남은일수 부족", num(low.length), `${Number(settings.days_threshold)}일치 이하`, "order")}
          ${kpi("bad", "⛔", "품절 상품", num(zero.length), `전체 ${num(snap.length)}개 중`, "zero")}
          ${kpi("ok", "📦", "출고가능재고 합계", num(totalAvail), "DADA-ERP 기준", "items")}
        </div>
        <div class="g21">
          <div class="card p0"><div class="ch"><h3>최근 알림</h3><span class="cnt">최근 14일</span><a data-act="alerts">전체 보기 →</a></div>
            <div class="scroll2">${live.length ? `<table><thead><tr><th style="width:124px">시각</th><th>상품</th><th class="n" style="width:190px">재고 변화</th><th style="width:150px">유형</th></tr></thead><tbody>${live.slice(0, 30).map(a => `<tr><td style="color:var(--mut)">${when(a.created_at)}</td>${nmCell(a, a.code)}<td class="n">${moveTxt(a)}</td><td>${tagOf(a)}</td></tr>`).join("")}</tbody></table>`
              : `<div class="empty">최근 14일 동안 알림이 없어요.</div>`}</div></div>
          <div class="card p0"><div class="ch"><h3>남은일수 부족</h3><span class="cnt">${num(low.length)}개 · ${Number(settings.days_threshold)}일치 이하</span><a data-act="order">발주 체크 →</a></div>
            <div class="scroll2">${lowShown.length ? `<table><tbody>${lowShown.map(r => `<tr><td class="nm nmc" title="${H(r.item_name)}"><b>${H(r.item_name)}</b><div class="meter" style="width:${Math.max(8, Math.round(100 - Math.min(1, r.days_left / dmax) * 92))}%"><i style="width:100%"></i></div></td><td class="n" style="width:84px"><span class="dayv ${r.days_left < 4 ? "r" : "o"}">${num(r.days_left)}일</span></td></tr>`).join("")}</tbody></table>`
              : `<div class="empty">기준 이하로 남은 상품이 없어요.</div>`}</div></div>
        </div>
        <div class="g11">
          <div class="card"><div class="ch" style="padding-left:0;padding-right:0"><h3>일별 알림 수</h3><span class="cnt">최근 14일</span></div>
            <div class="bars">${days.map(d => { const v = cnt.get(key(d)); return `<div class="${v >= max && v > 0 ? "hi" : ""}" style="height:${Math.max(4, (v / max) * 110)}px" title="${d.getMonth() + 1}/${d.getDate()} · 알림 ${v}건"></div>`; }).join("")}</div>
            <div class="xl">${days.map((d, i) => `<span>${i % 2 ? "" : `${d.getMonth() + 1}/${d.getDate()}`}</span>`).join("")}</div></div>
          <div class="card"><div class="ch" style="padding-left:0;padding-right:0"><h3>품절 상품</h3><span class="cnt">${num(zero.length)}개</span><a data-act="zero">상품별 설정에서 보기 →</a></div>
            ${zero.length ? `<div class="pills">${zero.slice(0, 60).map(r => `<span class="pl" title="${H(plain(r))}">${H(plain(r))}</span>`).join("")}${zero.length > 60 ? `<span class="pl" style="background:none;color:var(--mut)">외 ${num(zero.length - 60)}개</span>` : ""}</div>` : `<div class="empty">품절 상품이 없어요.</div>`}</div>
        </div>`;
      document.querySelectorAll("#sa-chips [data-act], #sa-dbody [data-act]").forEach(el => (el.onclick = () => {
        const a = el.dataset.act;
        if (a === "alerts") openBoard("alerts", "all");
        else if (a === "order") location.hash = "#/util/order";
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
    if (window.setSaUnread) window.setSaUnread(count || 0);
  }

  // ---------- 로그인 상태에 따라 켜고 끄기 ----------
  const tick = () => check().then(refreshBadge).then(() => { if (!popupOpen && !document.querySelector(".sa-ov")) refreshHome(); });
  function start() {
    fab.style.display = "block";
    tick();
    setTimeout(() => ensureName().catch(() => {}), 2500);   // 이름이 없는 계정은 스스로 입력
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
