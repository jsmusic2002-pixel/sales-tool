/* 실시간 동기화(발주 체크 전용): 다른 사람이 변경하면 화면을 자동 갱신(작업 중이면 배너 안내) */
(function () {
  const TABLES = ["order_check_excludes","order_check_holds","order_check_ordered","order_check_settings"];   // 발주 체크만 실시간
  let ch = null, timer = null, lastAct = 0, firstEv = 0;
  ["click","keydown","change","paste","drop"].forEach(e => document.addEventListener(e, () => { lastAct = Date.now(); }, true));

  function busy() {
    const a = document.activeElement;
    if (a && (/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) || a.isContentEditable)) return true;
    if (document.querySelector(".oc-ov")) return true;
    return /^#\/[^/]+\/run/.test(location.hash) || /^#\/util\/(pa|rgin|quote)/.test(location.hash);
  }
  function banner(show) {
    let b = document.getElementById("rt-banner");
    if (!show) { if (b) b.remove(); return; }
    if (b) return;
    b = document.createElement("div");
    b.id = "rt-banner";
    b.style.cssText = "position:fixed;left:50%;bottom:22px;transform:translateX(-50%);z-index:9999;background:#1f2937;color:#fff;padding:10px 14px;border-radius:12px;box-shadow:0 6px 24px rgba(0,0,0,.25);font-size:13px;display:flex;gap:12px;align-items:center";
    b.innerHTML = '<span>다른 사람이 변경했어요</span><button style="background:#3b82f6;color:#fff;border:0;border-radius:8px;padding:5px 10px;cursor:pointer">새로고침</button><button style="background:none;color:#9ca3af;border:0;cursor:pointer" aria-label="닫기">✕</button>';
    const [, go, x] = b.children;
    go.onclick = () => { banner(false); refresh(); };
    x.onclick = () => banner(false);
    document.body.appendChild(b);
  }
  function refresh() {
    const sc = [window.scrollY, ...[...document.querySelectorAll("main, .main, .content")].map(e => e.scrollTop)];
    try { if (typeof loadStatus === "function") loadStatus(true); } catch (e) {}
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    setTimeout(() => {
      window.scrollTo(0, sc[0]);
      [...document.querySelectorAll("main, .main, .content")].forEach((e, i) => { e.scrollTop = sc[i + 1] || 0; });
    }, 350);
  }
  function onEvent() {
    if (!firstEv) firstEv = Date.now();
    clearTimeout(timer);
    timer = setTimeout(() => {
      const mine = firstEv - lastAct < 2500 && firstEv - lastAct >= 0;
      firstEv = 0;
      if (mine) return;
      if (!/^#\/util\/order/.test(location.hash)) { try { if (typeof loadStatus === "function") loadStatus(true); } catch (e) {} return; }   // 다른 화면은 사이드바 배지만 갱신
      if (busy()) banner(true); else refresh();
    }, 1200);
  }
  function start() {
    if (ch || typeof sb === "undefined" || !sb.channel) return;
    ch = sb.channel("hub-rt");
    TABLES.forEach(t => ch.on("postgres_changes", { event: "*", schema: "public", table: t }, onEvent));
    ch.subscribe();
  }
  function stop() { if (ch) { sb.removeChannel(ch); ch = null; } }
  window.addEventListener("hashchange", () => banner(false));
  document.addEventListener("DOMContentLoaded", () => {
    sb.auth.getSession().then(({ data }) => { if (data && data.session) start(); });
    sb.auth.onAuthStateChange((ev, s) => { if (s) start(); else stop(); });
  });
  if (document.readyState !== "loading") { sb.auth.getSession().then(({ data }) => { if (data && data.session) start(); }); sb.auth.onAuthStateChange((ev, s) => { if (s) start(); else stop(); }); }
})();
