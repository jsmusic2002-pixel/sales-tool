// =====================================================================
// 업무 유틸리티 > 에이블리 광고 비서
//  - Claude 비서가 평일 9:30~18:30 매시간 에이블리 판매자센터(my.a-bly.com)를 읽어 Supabase에 기록
//  - 실주문 ROAS = 광고한 날의 상품 결제금액(취소·반품 제외) ÷ 그 상품 광고비 (최근 N일, 어제까지)
//  - 조정안(ably_actions): 비서가 제안 → 허브 '승인' 표시 → 비서가 다음 순찰 때 Claude 대화로 한 번 더 확인받고 반영
//    (직접 바꿨으면 '직접 반영함', 미루면 '보류')
//  - 비서와 대화(ably_messages): 질문·피드백을 남기면 비서가 다음 근무 때 답을 달아줌
// Supabase: ably_settings · ably_campaigns · ably_ad_daily · ably_sales_daily · ably_actions · ably_agent_log · ably_messages
//           뷰 ably_product_roas · ably_daily_summary
// index.html 에서 sched.js 다음에 <script src="ably-ads.js"></script>
// =====================================================================
(() => {
  const ROUTE = "util/ably";
  const H = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const won = n => n == null ? "-" : Math.round(Number(n)).toLocaleString("ko-KR");
  const pct = n => n == null ? "-" : Number(n).toLocaleString("ko-KR", { maximumFractionDigits: 0 }) + "%";
  const when = t => t ? new Date(t).toLocaleString("ko-KR", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }) : "-";
  const short = s => { s = String(s || ""); return s.length > 46 ? s.slice(0, 46) + "…" : s; };
  const say = (m, bad) => (typeof toast === "function" ? toast(m, bad) : alert(m));
  let pending = 0;

  const css = document.createElement("style");
  css.textContent = `
.ab-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;margin-bottom:12px}
.ab-k{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px 14px}.ab-k small{color:var(--mut);font-size:12px}.ab-k b{display:block;font-size:20px;margin-top:4px;font-variant-numeric:tabular-nums}.ab-k i{font-style:normal;font-size:12px;color:var(--mut)}
.ab-good{color:#16a34a}.ab-mid{color:#b45309}.ab-bad{color:#dc2626}
.ab-tabs{display:flex;gap:6px;flex-wrap:wrap}.ab-tabs button{background:none;color:var(--mut);border:1px solid var(--line);padding:6px 12px;border-radius:99px;font-size:13px}.ab-tabs button.on{background:var(--pri);color:#fff;border-color:var(--pri)}
.ab-t td.n,.ab-t th.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}.ab-t td{white-space:normal}
.ab-v{display:inline-block;padding:1px 8px;border-radius:99px;font-size:11.5px;font-weight:700;white-space:nowrap}
.ab-v.up{background:#dcfce7;color:#166534}.ab-v.keep{background:#e0e7ff;color:#3730a3}.ab-v.down{background:#fef3c7;color:#92400e}.ab-v.off{background:#fee2e2;color:#991b1b}.ab-v.wait{background:#f1f5f9;color:#475569}
.ab-act{border:1px solid var(--line);border-radius:12px;padding:12px 14px;margin:10px 12px;background:var(--card)}.ab-act h4{margin:0 0 4px;font-size:14.5px}.ab-act p{margin:4px 0;color:var(--mut);font-size:13px;white-space:pre-wrap}
.ab-act .f{display:flex;gap:6px;align-items:center;margin-top:8px;flex-wrap:wrap}.ab-act .f button{padding:4px 10px;font-size:12.5px}.ab-act .f .m{color:var(--mut);font-size:12px;margin-right:auto}
.ab-st{display:inline-block;margin-left:6px;padding:0 7px;border-radius:99px;font-size:11px;font-weight:700;line-height:18px}.ab-st.proposed{background:#fde68a;color:#78350f}.ab-st.applied{background:#bbf7d0;color:#14532d}.ab-st.rejected{background:#e2e8f0;color:#475569}.ab-st.approved{background:#bfdbfe;color:#1e3a8a}
.ab-log{padding:10px 14px;border-bottom:1px solid var(--line);font-size:13px}.ab-log small{color:var(--mut)}.ab-log div{white-space:pre-wrap;margin-top:3px}
.ab-empty{padding:28px;text-align:center;color:var(--mut)}
.ab-ov{position:fixed;inset:0;z-index:1000;background:rgba(10,12,20,.55);display:flex;align-items:flex-start;justify-content:center;padding:12vh 16px}
.ab-box{background:var(--card);color:var(--tx);border-radius:14px;padding:20px;width:min(440px,100%);box-shadow:0 20px 60px rgba(0,0,0,.35)}.ab-box h3{margin:0 0 14px}.ab-box label{display:block;margin-bottom:12px;font-size:13px}.ab-box input{width:100%}.ab-box .f{display:flex;gap:8px;justify-content:flex-end}
.ab-ask{padding:12px 14px;border-bottom:1px solid var(--line);display:flex;flex-direction:column;gap:8px}.ab-ask textarea{width:100%;min-height:74px;resize:vertical}.ab-ask .f{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.ab-ask .f .m{color:var(--mut);font-size:12px;margin-right:auto}
.ab-msg{padding:10px 14px;border-bottom:1px solid var(--line);font-size:13px}.ab-msg small{color:var(--mut)}.ab-msg .q{white-space:pre-wrap;margin-top:3px}.ab-msg .a{white-space:pre-wrap;margin-top:6px;padding:8px 10px;border-radius:10px;background:rgba(99,102,241,.08)}.ab-msg .w{margin-top:6px;color:var(--mut);font-size:12px}
.ab-approve{background:#16a34a!important;color:#fff!important;border-color:#16a34a!important}
.ab-b{display:inline-block;min-width:15px;padding:0 5px;border-radius:99px;background:#f59e0b;color:#fff;font-size:10px;font-weight:700;text-align:center;line-height:15px}`;
  document.head.append(css);

  let cfg = { daily_budget: 70000, target_roas: 800, window_days: 7, min_spend_for_off: 10000 };
  let prod = [], days = [], acts = [], logs = [], camps = [], msgs = [], tab = "act";

  // 비서와 같은 기준으로 화면에서도 판정 (참고용 — 실제 조정안은 비서가 ably_actions 에 올림)
  const verdict = r => {
    const t = Number(cfg.target_roas), roas = r.real_roas == null ? null : Number(r.real_roas), sp = Number(r.spend || 0);
    if (sp < Number(cfg.min_spend_for_off) && (roas == null || roas < t)) return ["wait", "데이터 쌓는 중"];
    if (roas >= t * 1.25) return ["up", "예산 증액 후보"];
    if (roas >= t) return ["keep", "유지"];
    if (roas >= t * 0.5) return ["down", "예산 축소"];
    return ["off", "OFF 후보"];
  };
  const roasCls = v => v == null ? "" : Number(v) >= cfg.target_roas ? "ab-good" : Number(v) >= cfg.target_roas * 0.5 ? "ab-mid" : "ab-bad";

  async function load() {
    const [s, p, d, a, l, c, m] = await Promise.all([
      sb.from("ably_settings").select("*").eq("id", 1).maybeSingle(),
      sb.from("ably_product_roas").select("*").order("spend", { ascending: false }),
      sb.from("ably_daily_summary").select("*").order("d", { ascending: false }).limit(31),
      sb.from("ably_actions").select("*").order("created_at", { ascending: false }).limit(200),
      sb.from("ably_agent_log").select("*").order("at", { ascending: false }).limit(60),
      sb.from("ably_campaigns").select("*").order("is_on", { ascending: false }),
      sb.from("ably_messages").select("*").order("at", { ascending: false }).limit(100),
    ]);
    const err = [s, p, d, a, l, c, m].find(x => x.error); if (err) throw err.error;
    if (s.data) cfg = s.data; prod = p.data; days = d.data; acts = a.data; logs = l.data; camps = c.data; msgs = m.data;
    pending = acts.filter(x => x.status === "proposed").length; paintBadge();
  }

  function kpis() {
    const win = days.filter(x => x.ad_spend > 0).slice(0, cfg.window_days);
    const sp = win.reduce((a, x) => a + Number(x.ad_spend), 0), adPaid = win.reduce((a, x) => a + Number(x.ad_goods_paid), 0), store = win.reduce((a, x) => a + Number(x.store_paid), 0);
    const roas = sp ? adPaid / sp * 100 : null, mer = sp ? store / sp * 100 : null;
    const y = days[0], onBudget = camps.filter(x => x.is_on).reduce((a, x) => a + Number(x.daily_budget || 0), 0);
    return `<div class="ab-kpis">
      <div class="ab-k"><small>실주문 ROAS (광고 상품, 최근 ${win.length}일)</small><b class="${roasCls(roas)}">${pct(roas)}</b><i>목표 ${pct(cfg.target_roas)}</i></div>
      <div class="ab-k"><small>광고비 합계</small><b>${won(sp)}원</b><i>하루 평균 ${won(win.length ? sp / win.length : 0)}원</i></div>
      <div class="ab-k"><small>광고 상품 실결제</small><b>${won(adPaid)}원</b><i>광고한 날 그 상품 결제금액</i></div>
      <div class="ab-k"><small>스토어 전체 결제 ÷ 광고비</small><b class="${roasCls(mer)}">${pct(mer)}</b><i>자연 주문 포함 참고치</i></div>
      <div class="ab-k"><small>켜진 캠페인 하루 예산 합계</small><b class="${onBudget > cfg.daily_budget ? "ab-bad" : ""}">${won(onBudget)}원</b><i>한도 ${won(cfg.daily_budget)}원${y ? ` · ${H(y.d)} 광고비 ${won(y.ad_spend)}원` : ""}</i></div>
    </div>`;
  }

  const STATUS = { proposed: "승인 대기", approved: "승인됨 · 비서 확인 대기", applied: "반영 완료", rejected: "보류·거절" };
  function actList() {
    if (!acts.length) return `<div class="ab-empty">아직 조정안이 없어요. 비서가 첫 근무(평일 9:30)에 올립니다.</div>`;
    return acts.map(x => `<div class="ab-act"><h4>${H(x.title)}<span class="ab-st ${H(x.status)}">${STATUS[x.status] || H(x.status)}</span></h4>
      ${x.reason ? `<p>${H(x.reason)}</p>` : ""}
      <div class="f"><span class="m">${when(x.created_at)} 제안${x.applied_at ? " · " + when(x.applied_at) + " 반영" : ""}</span>
      ${x.status === "proposed" ? `<button class="btn ab-approve" data-a="approved" data-id="${x.id}" title="비서가 다음 순찰 때 Claude 대화로 한 번 확인받고 반영해요">승인</button><button class="btn w" data-a="applied" data-id="${x.id}" title="판매자센터에서 직접 바꿨을 때">직접 반영함</button><button class="btn w" data-a="rejected" data-id="${x.id}">보류</button>` : ""}
      ${x.status === "approved" ? `<button class="btn w" data-a="proposed" data-id="${x.id}">승인 취소</button>` : ""}
      <button class="btn w" data-ask="${x.id}" title="이 조정안에 대해 비서에게 질문·피드백">💬 물어보기</button>
      ${x.status === "rejected" ? `<button class="btn w" data-a="proposed" data-id="${x.id}">다시 검토</button>` : ""}</div></div>`).join("")
      + `<div class="ab-empty" style="padding:14px">'승인'을 누르면 비서가 다음 순찰(매시 30분) 때 승인된 건을 모아 Claude 대화로 한 번 확인을 요청해요. 거기서 "응"이라고 답하시면 한꺼번에 반영합니다. 광고비·고객 화면이 바뀌는 일이라 대화 확인 없이는 바꾸지 않아요.</div>`;
  }

  function prodTable() {
    if (!prod.length) return `<div class="ab-empty">최근 ${cfg.window_days}일 광고 데이터가 없어요.</div>`;
    return `<table class="ab-t"><thead><tr><th>상품</th><th>캠페인</th><th class="n">광고일</th><th class="n">광고비</th><th class="n">클릭</th><th class="n">실결제</th><th class="n">실주문 ROAS</th><th class="n">에이블리 ROAS</th><th>판정</th></tr></thead><tbody>
      ${prod.map(r => { const [k, l] = verdict(r); const ar = r.spend > 0 ? r.ad_conv_rev / r.spend * 100 : null;
        return `<tr><td title="${H(r.goods_name)}">${H(short(r.goods_name))}<br><small style="color:var(--mut)">${H(r.goods_no)}</small></td><td>${H(r.campaigns)}</td><td class="n">${won(r.ad_days)}</td><td class="n">${won(r.spend)}</td><td class="n">${won(r.clicks)}</td><td class="n">${won(r.paid_amount)}</td><td class="n ${roasCls(r.real_roas)}"><b>${pct(r.real_roas)}</b></td><td class="n">${pct(ar)}</td><td><span class="ab-v ${k}">${l}</span></td></tr>`; }).join("")}
    </tbody></table>`;
  }

  function dayTable() {
    if (!days.length) return `<div class="ab-empty">데이터가 없어요.</div>`;
    return `<table class="ab-t"><thead><tr><th>날짜</th><th class="n">광고비</th><th class="n">한도 대비</th><th class="n">광고 상품 실결제</th><th class="n">실주문 ROAS</th><th class="n">스토어 전체 결제</th></tr></thead><tbody>
      ${days.map(x => { const r = x.ad_spend > 0 ? x.ad_goods_paid / x.ad_spend * 100 : null;
        return `<tr><td>${H(x.d)}</td><td class="n">${won(x.ad_spend)}</td><td class="n ${x.ad_spend > cfg.daily_budget ? "ab-bad" : ""}">${pct(x.ad_spend / cfg.daily_budget * 100)}</td><td class="n">${won(x.ad_goods_paid)}</td><td class="n ${roasCls(r)}">${pct(r)}</td><td class="n">${won(x.store_paid)}</td></tr>`; }).join("")}
    </tbody></table>`;
  }

  const logList = () => logs.length ? logs.map(x => `<div class="ab-log"><small>${when(x.at)} · ${H({ morning: "출근 보고", hourly: "순찰", closing: "마감 보고", apply: "반영" }[x.run_type] || x.run_type)}</small><div>${H(x.summary)}</div></div>`).join("") : `<div class="ab-empty">업무일지가 비어 있어요.</div>`;

  function chat() {
    const opts = acts.filter(x => x.status !== "applied").map(x => `<option value="${x.id}" ${String(x.id) === String(askFor) ? "selected" : ""}>#${x.id} ${H(short(x.title))}</option>`).join("");
    return `<div class="ab-ask"><textarea id="ab-q" placeholder="비서에게 질문이나 피드백을 남겨 주세요. 예) 시뮬러 예산 줄인 뒤 효율 어때? / 상품명은 이모지를 빼고 써줘">${H(draft)}</textarea>
      <div class="f"><span class="m">비서가 다음 근무(평일 9:30~18:30 매시 30분) 때 읽고 답을 달아요. 여기 적은 내용만으로는 광고·상품을 바꾸지 않아요.</span>
      <select id="ab-qa"><option value="">관련 조정안 없음</option>${opts}</select><button class="btn" id="ab-send">보내기</button></div></div>`
      + (msgs.length ? msgs.map(x => `<div class="ab-msg"><small>${when(x.at)} · ${H((x.author || "").split("@")[0])}${x.action_id ? ` · 조정안 #${x.action_id}` : ""}</small><div class="q">${H(x.body)}</div>${x.answer ? `<div class="a"><small>🤖 비서 · ${when(x.answered_at)}</small><br>${H(x.answer)}</div>` : `<div class="w">답변 대기 중</div>`}</div>`).join("") : `<div class="ab-empty">아직 보낸 메시지가 없어요.</div>`);
  }
  let askFor = "", draft = "";

  const TABS = [["act", "조정안"], ["chat", "비서와 대화"], ["prod", "상품별 ROAS"], ["day", "일자별"], ["log", "업무일지"]];
  function draw() {
    const root = document.getElementById("ab-root"); if (!root) return;
    const last = logs[0];
    document.getElementById("ab-info").innerHTML = `<span>목표 실주문 ROAS ${pct(cfg.target_roas)} (결제금액 기준)</span><span>일예산 ${won(cfg.daily_budget)}원</span><span>최근 ${cfg.window_days}일 · 어제까지</span><span>비서 마지막 근무 ${last ? when(last.at) : "아직 없음"}</span>`;
    root.innerHTML = kpis() + `<div class="card p0"><div class="toolbar"><div class="ab-tabs">${TABS.map(([k, l]) => `<button data-tab="${k}" class="${tab === k ? "on" : ""}">${l}${k === "act" && pending ? ` <span class="ab-b">${pending}</span>` : ""}${k === "chat" && waiting() ? ` <span class="ab-b" style="background:#6366f1">${waiting()}</span>` : ""}</button>`).join("")}</div></div>
      <div class="wrap">${tab === "act" ? actList() : tab === "chat" ? chat() : tab === "prod" ? prodTable() : tab === "day" ? dayTable() : logList()}</div></div>`;
  }
  const waiting = () => msgs.filter(x => !x.answer).length;

  async function onClick(e) {
    const tb = e.target.closest("[data-tab]"); if (tb) { tab = tb.dataset.tab; return draw(); }
    const ak = e.target.closest("[data-ask]"); if (ak) { askFor = ak.dataset.ask; tab = "chat"; draw(); const q = document.getElementById("ab-q"); if (q) q.focus(); return; }
    if (e.target.closest("#ab-send")) {
      const q = document.getElementById("ab-q"), body = q.value.trim(), aid = document.getElementById("ab-qa").value;
      if (!body) return say("내용을 적어 주세요.", true);
      e.target.disabled = true;
      const { error } = await sb.from("ably_messages").insert({ body, action_id: aid ? Number(aid) : null });
      if (error) { e.target.disabled = false; draft = body; return say(error.message, true); }
      draft = ""; askFor = ""; say("비서에게 보냈어요. 다음 근무 때 답을 달아요."); await load(); return draw();
    }
    const b = e.target.closest("[data-a]"); if (!b) return;
    b.disabled = true;
    const st = b.dataset.a, patch = { status: st, decided_at: new Date().toISOString() };
    if (st === "applied") patch.applied_at = new Date().toISOString();
    const { error } = await sb.from("ably_actions").update(patch).eq("id", b.dataset.id);
    if (error) { b.disabled = false; return say(error.message, true); }
    await load(); draw();
  }

  function openSettings() {
    const m = document.createElement("div"); m.className = "ab-ov";
    m.innerHTML = `<div class="ab-box"><h3>에이블리 광고 비서 설정</h3>
      <label>하루 총 광고 예산 (원)<input type="number" id="ab-b" value="${cfg.daily_budget}"></label>
      <label>목표 실주문 ROAS (%)<input type="number" id="ab-r" value="${cfg.target_roas}"></label>
      <label>판단 기간 (일)<input type="number" id="ab-w" value="${cfg.window_days}" min="1" max="30"></label>
      <label>OFF 판단 최소 광고비 (원) — 이만큼 쓰기 전엔 '데이터 쌓는 중'<input type="number" id="ab-m" value="${cfg.min_spend_for_off}"></label>
      <div class="f"><button class="btn w" data-x>취소</button><button class="btn" data-s>저장</button></div></div>`;
    document.body.append(m);
    m.onclick = async e => {
      if (e.target === m || e.target.closest("[data-x]")) return m.remove();
      if (!e.target.closest("[data-s]")) return;
      const v = id => Number(m.querySelector(id).value);
      const patch = { daily_budget: v("#ab-b"), target_roas: v("#ab-r"), window_days: v("#ab-w"), min_spend_for_off: v("#ab-m"), updated_at: new Date().toISOString() };
      if (Object.values(patch).some(x => typeof x === "number" && !(x > 0))) return say("0보다 큰 숫자를 넣어 주세요.", true);
      const { error } = await sb.from("ably_settings").update(patch).eq("id", 1);
      if (error) return say(error.message, true);
      m.remove(); say("설정을 저장했어요. 비서도 다음 근무부터 이 기준으로 일해요."); await load(); draw();
    };
  }

  // ---------- 왼쪽 메뉴 · 라우팅 ----------
  const badge = () => pending ? `<span class="ab-b">${pending}</span>` : "";
  function paintBadge() { document.querySelectorAll("[data-ab-badge]").forEach(el => el.innerHTML = badge()); }
  const link = a => `<a class="rw ${a === ROUTE ? "on" : ""}" href="#/${ROUTE}" title="에이블리 광고 비서"><span class="ic">🤖</span><span class="lb">에이블리 광고 비서</span><span class="r" data-ab-badge>${badge()}</span></a>`;
  const baseTop = window.UtilTop;
  window.UtilTop = a => (baseTop ? baseTop(a) : "") + link(a);
  const base = window.QuoteView;
  window.QuoteView = shell => {
    if (!location.hash.startsWith("#/" + ROUTE)) return base(shell);
    shell(ROUTE, `<div class="ph"><div><h1>에이블리 광고 비서</h1><div class="sub" id="ab-info"><span>불러오는 중...</span></div></div>
      <div class="act"><button class="btn w" id="ab-re">↻ 새로고침</button><button class="btn w" id="ab-cfg">⚙ 설정</button></div></div><div id="ab-root"><div class="card mut">불러오는 중...</div></div>`);
    document.getElementById("ab-root").addEventListener("click", onClick);
    document.getElementById("ab-root").addEventListener("input", e => { if (e.target.id === "ab-q") draft = e.target.value; if (e.target.id === "ab-qa") askFor = e.target.value; });
    document.getElementById("ab-cfg").onclick = openSettings;
    document.getElementById("ab-re").onclick = () => load().then(draw).catch(e => say(e.message, true));
    load().then(draw).catch(e => { const r = document.getElementById("ab-root"); if (r) r.innerHTML = `<div class="ab-empty">불러오지 못했어요: ${H(e.message || e)}</div>`; });
  };
  // 메뉴 숫자(승인 대기 조정안) 10분마다 갱신
  const tick = async () => { try { const { count } = await sb.from("ably_actions").select("id", { count: "exact", head: true }).eq("status", "proposed"); pending = count || 0; paintBadge(); } catch (_) {} };
  setInterval(tick, 600e3); setTimeout(tick, 2000);
})();
