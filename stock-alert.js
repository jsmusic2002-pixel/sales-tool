// =====================================================================
// 재고 변동 알림 (해브잇올 → Supabase → 팝업 + 관리 보드)
//  - 로그인한 상태에서만 동작
//  - 직전 재고 대비 ±50% 이상 변동이 생기면 팝업
//  - 오른쪽 아래 [📦 재고알림] 버튼 → 관리 보드 (상품별 알림 켜기/끄기)
//  - 알림을 끈 상품은 다시 켜기 전까지 팝업에 나오지 않음
// index.html 의 app.js 아래에 <script src="stock-alert.js"></script> 한 줄 추가
// =====================================================================
(() => {
  const POLL_MS = 60 * 1000;              // 새 알림 확인 주기 (1분)
  const H = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const num = n => Number(n ?? 0).toLocaleString("ko-KR");
  const pctTxt = a => a.change_pct == null ? "입고 (0→)" : (a.change_pct > 0 ? "+" : "") + Number(a.change_pct).toFixed(1) + "%";
  const pctCls = a => a.change_pct == null || a.change_pct > 0 ? "up" : "down";
  const when = t => t ? new Date(t).toLocaleString("ko-KR", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }) : "-";
  const label = r => H(r.name) + (r.color ? ` <span class="sa-mut">(${H(r.color)})</span>` : "");

  let me = null, timer = null, ackId = null, busy = false, popupOpen = false, mutes = new Set();

  // ---------- 스타일 ----------
  const css = document.createElement("style");
  css.textContent = `
#sa-fab{position:fixed;right:20px;bottom:20px;z-index:900;background:var(--pri,#4f46e5);color:#fff;border:0;border-radius:99px;padding:10px 16px;font:600 14px/1 inherit;box-shadow:0 6px 18px rgba(0,0,0,.2);cursor:pointer;display:none}
#sa-fab .b{display:inline-block;min-width:18px;margin-left:6px;padding:2px 6px;border-radius:99px;background:#ef4444;font-size:12px}
.sa-ov{position:fixed;inset:0;z-index:1000;background:rgba(10,12,20,.55);display:flex;align-items:flex-start;justify-content:center;padding:5vh 16px;overflow:auto}
.sa-box{background:var(--card,#fff);color:var(--tx,#111);border-radius:14px;width:min(980px,100%);box-shadow:0 20px 60px rgba(0,0,0,.35);display:flex;flex-direction:column;max-height:90vh}
.sa-box.pop{width:min(760px,100%);border-top:6px solid #ef4444}
.sa-hd{padding:16px 20px 12px;border-bottom:1px solid var(--line,#e5e7eb);display:flex;gap:12px;align-items:center;flex-wrap:wrap}
.sa-hd h3{margin:0;font-size:18px}.sa-hd .sa-x{margin-left:auto}
.sa-bd{padding:12px 20px;overflow:auto;flex:1}
.sa-ft{padding:12px 20px;border-top:1px solid var(--line,#e5e7eb);display:flex;gap:8px;justify-content:flex-end;align-items:center;flex-wrap:wrap}
.sa-box table{border-collapse:collapse;width:100%;font-size:13.5px}
.sa-box th,.sa-box td{padding:7px 8px;border-bottom:1px solid var(--line,#e5e7eb);text-align:left;vertical-align:middle;white-space:normal}
.sa-box th{color:var(--mut,#6b7280);font-weight:500;font-size:12.5px;position:sticky;top:0;background:var(--card,#fff)}
.sa-box td.n{text-align:right;white-space:nowrap}
.sa-mut{color:var(--mut,#6b7280)}.sa-code{font-family:ui-monospace,Menlo,monospace;font-size:12px;color:var(--mut,#6b7280)}
.sa-pct{font-weight:700;white-space:nowrap}.sa-pct.up{color:#2563eb}.sa-pct.down{color:#dc2626}
.sa-tabs{display:flex;gap:6px}.sa-tabs button{background:none;color:var(--mut,#6b7280);border:1px solid var(--line,#e5e7eb);padding:6px 12px;border-radius:8px;cursor:pointer;font:inherit}
.sa-tabs button.on{background:var(--pri,#4f46e5);color:#fff;border-color:var(--pri,#4f46e5)}
.sa-tg{border:1px solid var(--line,#e5e7eb);border-radius:99px;padding:4px 10px;font:inherit;font-size:12.5px;cursor:pointer;white-space:nowrap;background:#ecfdf5;color:#047857}
.sa-tg.off{background:#f3f4f6;color:#6b7280}
tr.sa-muted td{opacity:.55}
.sa-tools{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px;align-items:center}
.sa-tools input,.sa-tools select{font:inherit;padding:6px 9px;border:1px solid var(--line,#e5e7eb);border-radius:8px;background:var(--bg,#f5f6f8);color:var(--tx,#111)}
.sa-st{font-size:12.5px;margin-bottom:10px}.sa-st.err{color:#dc2626}
.sa-btn{font:inherit;background:var(--pri,#4f46e5);color:#fff;border:0;border-radius:8px;padding:8px 14px;cursor:pointer}
.sa-btn.g{background:none;color:var(--tx,#111);border:1px solid var(--line,#e5e7eb)}`;
  document.head.append(css);

  const fab = document.createElement("button");
  fab.id = "sa-fab";
  fab.innerHTML = `📦 재고알림`;
  fab.onclick = () => openBoard();
  document.body.append(fab);

  // ---------- 데이터 ----------
  const fetchAll = async (table, cols, order) => {
    const all = [];
    for (let from = 0; ; from += 1000) {
      let q = sb.from(table).select(cols).range(from, from + 999);
      if (order) q = q.order(order, { ascending: true });
      const { data, error } = await q;
      if (error) throw error;
      all.push(...data);
      if (data.length < 1000) return all;
    }
  };
  const loadMutes = async () => { mutes = new Set((await fetchAll("stock_alert_mutes", "api_idx")).map(r => r.api_idx)); };
  const setMute = async (api_idx, off) => {
    const { error } = off
      ? await sb.from("stock_alert_mutes").upsert({ api_idx })
      : await sb.from("stock_alert_mutes").delete().eq("api_idx", api_idx);
    if (error) throw error;
    off ? mutes.add(api_idx) : mutes.delete(api_idx);
  };
  const getAck = async () => {
    const { data } = await sb.from("stock_alert_ack").select("last_ack_id").eq("user_id", me.id).maybeSingle();
    if (data) return data.last_ack_id;
    // 처음 쓰는 사용자 → 지금까지의 기록은 이미 본 것으로 처리
    const { data: top } = await sb.from("stock_alerts").select("id").order("id", { ascending: false }).limit(1);
    const id = top?.[0]?.id ?? 0;
    await saveAck(id);
    return id;
  };
  const saveAck = async id => {
    ackId = id;
    await sb.from("stock_alert_ack").upsert({ user_id: me.id, last_ack_id: id, updated_at: new Date().toISOString() });
  };

  // ---------- 새 알림 확인 → 팝업 ----------
  async function check() {
    if (!me || busy || popupOpen) return;
    busy = true;
    try {
      if (ackId == null) ackId = await getAck();
      const { data, error } = await sb.from("stock_alerts").select("*").gt("id", ackId).order("id", { ascending: false }).limit(1000);
      if (error) throw error;
      if (!data.length) return;
      await loadMutes();
      const list = data.filter(a => !mutes.has(a.api_idx));
      if (!list.length) { await saveAck(data[0].id); return; }    // 전부 알림 끈 상품 → 조용히 넘김
      showPopup(list, data[0].id);
    } catch (e) { console.warn("[재고알림]", e); }
    finally { busy = false; }
  }

  function showPopup(list, maxId) {
    popupOpen = true;
    const ov = document.createElement("div");
    ov.className = "sa-ov";
    ov.innerHTML = `<div class="sa-box pop">
      <div class="sa-hd"><h3>⚠️ 재고 급변동 ${list.length}건</h3><span class="sa-mut">직전 재고 대비 ±50% 이상</span></div>
      <div class="sa-bd"><table><thead><tr><th>시각</th><th>상품</th><th class="n">직전 → 현재</th><th class="n">변동</th><th><label style="display:flex;gap:4px;align-items:center;cursor:pointer;color:inherit"><input type="checkbox" class="sa-all">알림 끄기</label></th></tr></thead><tbody>
      ${list.map(a => `<tr>
        <td class="sa-mut">${when(a.created_at)}</td>
        <td>${label(a)}<div class="sa-code">${H(a.code)}</div></td>
        <td class="n">${num(a.prev_stock)} → <b>${num(a.new_stock)}</b></td>
        <td class="n"><span class="sa-pct ${pctCls(a)}">${pctTxt(a)}</span></td>
        <td><input type="checkbox" class="sa-m" data-id="${H(a.api_idx)}" title="체크하면 이 상품은 앞으로 팝업이 뜨지 않습니다"></td></tr>`).join("")}
      </tbody></table></div>
      <div class="sa-ft"><span class="sa-mut" style="margin-right:auto;font-size:12.5px">체크한 상품은 앞으로 팝업이 뜨지 않습니다 (보드에서 다시 켤 수 있어요)</span>
        <button class="sa-btn g sa-board">보드 열기</button><button class="sa-btn sa-ok">확인</button></div></div>`;
    document.body.append(ov);
    ov.querySelector(".sa-all").onchange = e => ov.querySelectorAll(".sa-m").forEach(c => (c.checked = e.target.checked));
    const done = async openAfter => {
      const ids = [...new Set([...ov.querySelectorAll(".sa-m:checked")].map(c => c.dataset.id))];
      try { for (const id of ids) await setMute(id, true); } catch (e) { alert("알림 끄기 저장 실패: " + (e.message || e)); }
      await saveAck(maxId);
      ov.remove(); popupOpen = false; refreshBadge();
      if (openAfter) openBoard();
    };
    ov.querySelector(".sa-ok").onclick = () => done(false);
    ov.querySelector(".sa-board").onclick = () => done(true);
  }

  // ---------- 관리 보드 ----------
  let tab = "alerts";
  async function openBoard() {
    document.querySelector(".sa-ov.board")?.remove();
    const ov = document.createElement("div");
    ov.className = "sa-ov board";
    ov.innerHTML = `<div class="sa-box">
      <div class="sa-hd"><h3>📦 재고 변동 알림 보드</h3>
        <div class="sa-tabs"><button data-t="alerts">알림 내역</button><button data-t="items">상품별 알림 설정</button></div>
        <button class="sa-btn g sa-x">닫기</button></div>
      <div class="sa-bd"><div class="sa-st sa-mut">불러오는 중...</div><div class="sa-body"></div></div></div>`;
    document.body.append(ov);
    ov.onclick = e => { if (e.target === ov) ov.remove(); };
    ov.querySelector(".sa-x").onclick = () => ov.remove();
    ov.querySelectorAll(".sa-tabs button").forEach(b => (b.onclick = () => { tab = b.dataset.t; draw(); }));

    const st = ov.querySelector(".sa-st"), body = ov.querySelector(".sa-body");
    let alerts = [], items = [], q = "", filter = "all";

    const { data: s } = await sb.from("stock_sync_state").select("*").eq("id", 1).maybeSingle();
    st.className = "sa-st " + (s?.last_status === "error" ? "err" : "sa-mut");
    st.textContent = s ? `수집기 ${s.last_status === "error" ? "오류" : "정상"} · 마지막 실행 ${when(s.last_run_at)} · 해브잇올 동기화 ${s.last_synced_at || "-"} · ${s.last_message || ""}` : "수집기가 아직 한 번도 실행되지 않았어요.";

    try {
      await loadMutes();
      const r1 = await sb.from("stock_alerts").select("*").order("id", { ascending: false }).limit(1000);
      if (r1.error) throw r1.error;
      alerts = r1.data;
    } catch (e) { body.innerHTML = `<div class="sa-st err">불러오기 실패: ${H(e.message || e)}</div>`; return; }

    const toggleBtn = id => `<button class="sa-tg ${mutes.has(id) ? "off" : ""}" data-id="${H(id)}">${mutes.has(id) ? "🔕 알림 꺼짐" : "🔔 알림 받음"}</button>`;
    const match = r => (!q || `${r.name} ${r.code} ${r.color}`.toLowerCase().includes(q)) &&
      (filter === "all" || (filter === "on" ? !mutes.has(r.api_idx) : mutes.has(r.api_idx)));

    body.innerHTML = `<div class="sa-tools"><input class="sa-q" placeholder="상품명 · 코드 · 색상 검색" style="flex:1;min-width:200px">
        <select class="sa-f"><option value="all">전체</option><option value="on">알림 받는 상품</option><option value="off">알림 끈 상품</option></select>
        <span class="sa-mut sa-cnt" style="font-size:12.5px"></span></div><div class="sa-list"></div>`;
    const list = body.querySelector(".sa-list");
    body.querySelector(".sa-q").addEventListener("input", e => { q = e.target.value.trim().toLowerCase(); draw(); });
    body.querySelector(".sa-f").onchange = e => { filter = e.target.value; draw(); };

    async function draw() {
      ov.querySelectorAll(".sa-tabs button").forEach(b => b.classList.toggle("on", b.dataset.t === tab));
      body.querySelector(".sa-cnt").textContent = `알림 끈 상품 ${mutes.size}개`;
      if (tab === "items" && !items.length) {
        list.innerHTML = `<div class="sa-mut">상품 목록 불러오는 중...</div>`;
        try { items = await fetchAll("stock_snapshot", "api_idx,code,name,color,stock,discontinued", "name"); }
        catch (e) { list.innerHTML = `<div class="sa-st err">불러오기 실패: ${H(e.message || e)}</div>`; return; }
      }
      if (tab === "alerts") {
        const rows = alerts.filter(match);
        list.innerHTML = (rows.length ? `<table><thead><tr><th>시각</th><th>상품</th><th class="n">직전 → 현재</th><th class="n">변동</th><th>알림</th></tr></thead><tbody>
          ${rows.map(a => `<tr class="${mutes.has(a.api_idx) ? "sa-muted" : ""}"><td class="sa-mut">${when(a.created_at)}</td>
            <td>${label(a)}<div class="sa-code">${H(a.code)}</div></td>
            <td class="n">${num(a.prev_stock)} → <b>${num(a.new_stock)}</b></td>
            <td class="n"><span class="sa-pct ${pctCls(a)}">${pctTxt(a)}</span></td>
            <td>${toggleBtn(a.api_idx)}</td></tr>`).join("")}</tbody></table>
          <div class="sa-mut" style="font-size:12px;margin-top:8px">최근 1,000건까지 표시 · 기록은 90일 보관</div>`
          : `<div class="sa-mut">조건에 맞는 알림 기록이 없어요.</div>`);
      } else {
        const rows = items.filter(match);
        list.innerHTML = `<table><thead><tr><th>상품</th><th>상품코드</th><th class="n">현재 재고</th><th>알림</th></tr></thead><tbody>
          ${rows.map(r => `<tr class="${mutes.has(r.api_idx) ? "sa-muted" : ""}"><td>${label(r)}${r.discontinued ? ` <span class="sa-mut">· 단종</span>` : ""}</td>
            <td class="sa-code">${H(r.code)}</td><td class="n">${num(r.stock)}</td><td>${toggleBtn(r.api_idx)}</td></tr>`).join("")}
          </tbody></table><div class="sa-mut" style="font-size:12px;margin-top:8px">${num(rows.length)}개 상품</div>`;
      }
      list.querySelectorAll(".sa-tg").forEach(b => (b.onclick = async () => {
        const id = b.dataset.id, off = !mutes.has(id);
        b.disabled = true;
        try { await setMute(id, off); draw(); } catch (e) { alert("저장 실패: " + (e.message || e)); b.disabled = false; }
      }));
    }
    draw();
  }

  // ---------- 버튼 배지 (확인 안 한 알림 수) ----------
  async function refreshBadge() {
    if (!me || ackId == null) return;
    const { count } = await sb.from("stock_alerts").select("id", { count: "exact", head: true }).gt("id", ackId);
    fab.innerHTML = `📦 재고알림${count ? `<span class="b">${count}</span>` : ""}`;
  }

  // ---------- 로그인 상태에 따라 켜고 끄기 ----------
  function start() {
    fab.style.display = "block";
    check().then(refreshBadge);
    clearInterval(timer);
    timer = setInterval(() => check().then(refreshBadge), POLL_MS);
  }
  function stop() {
    clearInterval(timer); timer = null; ackId = null;
    fab.style.display = "none";
    document.querySelectorAll(".sa-ov").forEach(e => e.remove());
    popupOpen = false;
  }
  document.addEventListener("visibilitychange", () => { if (!document.hidden && me) check(); });
  sb.auth.onAuthStateChange((_, s) => {
    const u = s?.user ?? null;
    if ((u && me && u.id === me.id) || (!u && !me)) return;
    me = u;
    me ? start() : stop();
  });
})();
