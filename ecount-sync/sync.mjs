// =====================================================================
// 이카운트 판매현황(품목별) → Supabase ecount_sales
//  GitHub Actions 가 하루 2번(한국시간 11:00 · 16:00) 실행  (.github/workflows/ecount-sync.yml)
//  1) 이카운트 로그인 (헤드리스 크롬)
//  2) 재고I > 출력물 > 영업관리현황 > 판매현황, 구분=품목별 과 같은 조회를 기간별로 호출
//  3) 조회 기간의 판매 내역을 새로 넣고, 같은 기간의 이전 데이터는 삭제
// 필요한 Secrets: ECOUNT_COM_CODE, ECOUNT_ID, ECOUNT_PW, SUPABASE_SERVICE_ROLE_KEY
// 로그에는 건수만 남깁니다 (판매 내용·계정 정보는 출력하지 않음)
// =====================================================================
import { chromium } from "playwright";

const SUPABASE_URL = "https://lvquzchqohyaplqrnepc.supabase.co";
const env = k => (process.env[k] ?? "").trim();   // 붙여넣을 때 섞인 앞뒤 공백·줄바꿈 제거
const COM = env("ECOUNT_COM_CODE"), UID = env("ECOUNT_ID"), PW = env("ECOUNT_PW"), KEY = env("SUPABASE_SERVICE_ROLE_KEY").replace(/^["']|["']$/g, "");
const MIN_DAYS = 90;          // 최소 수집 기간 (설정의 판매 기준 기간이 더 길면 그만큼)
const CHUNK_DAYS = 31;        // 한 번에 조회할 기간 (조회 한도 5,000줄 대비)

// 판매현황 '품목별' 조회 요청 (이카운트 화면이 보내는 것과 같은 형식)
const TEMPLATE = `["__$KeyPack",{"00":"menu_type","01":"bizz_sid","02":"limit","03":"flow_conditions","04":"conditions","05":"type","06":"value","07":"aggregate_key","08":"key","09":"comparison_period","0A":"condition_01","0B":"prop_id","0C":"refer_type","0D":"data_type","0E":"prop_name","0F":"label","0G":"sort_type","0H":"show_subtotal","0I":"confirm_types","0J":"codes","0K":"from","0L":"to","0M":"sorts","0N":"priority","0O":"groups","0P":"additional","0Q":"form_type","0R":"item_separate_tf","0S":"current_template","0T":"current_template_name","0U":"current_template_title","0V":"template_sub_type","0W":"template_group_sid","0X":"screen_type","0Y":"template_set_sid","0Z":"menu_sid","0a":"referer_data","0b":"site","0c":"zone","0d":"tenant_sid","0e":"user_sid","0f":"bizz_id","0g":"action_mode","0h":"slip_data","0i":"data_sid","0j":"record_sid"},{"00":"status","01":"B_000000E040205","02":5000,"03":[],"04":[{"05":"equal","06":{"07":{"05":"fixed","08":"TG_E040205_0004"},"09":"0","0A":{"0B":"inv_m$summary_prod","0C":"summary_prod","0D":"$$code","0E":"품목코드별","0F":"품목별","0G":"A","0H":false}},"0B":"inv_s$aggregate"},{"05":"equal","06":{"0I":["Y"],"0J":[]},"0B":"inv_s$progress_status_sid"},{"05":"range","06":{"0K":"@FROM@","0L":"@TO@"},"0B":"inv_s$data_dt"}],"0M":[{"0B":"inv_s$data_dt_no","05":"A","0N":1}],"0O":[{"0B":"inv_m$summary_prod"}],"0P":{"0Q":"SO030","0R":false},"0S":"SO030_000000001","0T":"판매현황","0U":"판매현황-@FROM_T@ ~@TO_T@ ","0V":"fixed","0W":"TG_E040205_0004","0X":"print","0Y":"SO030_000000001","0Z":"M_000000N000238","0a":{"0b":"E","0c":"@ZONE@","0d":"@COM@","0e":"@UID@","0f":"sales","01":"B_000000E040205","0Z":"M_000000E040207","00":"set","0g":"GET","0h":{"0g":"GET","0i":"","0j":""}}}]`;

const ymd = d => d.toISOString().slice(0, 10).replace(/-/g, "");
const kstToday = () => new Date(Date.now() + 9 * 3600e3);
const num = v => Number(String(v ?? "").replace(/[^0-9.\-]/g, "")) || 0;
const iso = s => `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;

async function sb(path, init = {}) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: KEY, ...(KEY.startsWith("eyJ") ? { Authorization: `Bearer ${KEY}` } : {}), "Content-Type": "application/json", Prefer: "return=minimal", ...(init.headers ?? {}) },   // 새 형식 키(sb_secret_…)는 apikey 만
  });
  if (!r.ok) throw new Error(`Supabase ${init.method ?? "GET"} ${path.split("?")[0]} → ${r.status} ${(await r.text()).slice(0, 200)}`);
  return r.status === 204 || r.headers.get("content-length") === "0" ? null : r.json().catch(() => null);
}
const state = (ok, rows, message) => sb("ecount_sync_state?id=eq.1", {
  method: "PATCH", body: JSON.stringify({ last_run_at: new Date().toISOString(), ok, rows, message }),
});

async function login(page) {
  page.on("dialog", d => d.accept().catch(() => {}));      // '다른 곳에서 로그인 중' 같은 확인창은 확인
  await page.goto("https://login.ecount.com/", { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForSelector("#com_code", { timeout: 30000 });
  await page.fill("#com_code", COM);
  await page.fill("#id", UID);
  await page.fill("#passwd", PW);
  await page.click("#save");
  try {
    await page.waitForURL(/ec_req_sid=/, { timeout: 60000 });
  } catch {
    // 로그인 후 화면에 확인 버튼이 뜨는 경우 한 번 눌러보고 다시 기다림
    const btn = page.locator("button:visible", { hasText: /^(확인|로그인|계속)$/ }).first();
    if (await btn.count()) { await btn.click().catch(() => {}); await page.waitForURL(/ec_req_sid=/, { timeout: 30000 }).catch(() => {}); }
  }
  if (!/ec_req_sid=/.test(page.url())) {
    const msg = (await page.locator("body").innerText().catch(() => "")).replace(/\s+/g, " ");
    const i = msg.search(/추가 보안|인증|비밀번호가|아이디가|잠금|차단|IP/);
    const hint = i >= 0 ? msg.slice(Math.max(0, i - 20), i + 260) : msg.slice(-260);   // 화면에 뜬 안내 문구 (계정 정보는 포함되지 않음)
    throw new Error(`이카운트 로그인 실패 (${new URL(page.url()).host}) ${hint}`);
  }
}

async function main() {
  if (!COM || !UID || !PW || !KEY) throw new Error("GitHub Secrets 에 ECOUNT_COM_CODE / ECOUNT_ID / ECOUNT_PW / SUPABASE_SERVICE_ROLE_KEY 가 필요해요");
  const cfg = (await sb("order_check_settings?id=eq.1&select=lookback_days"))?.[0];
  const days = Math.max(MIN_DAYS, Number(cfg?.lookback_days) || 0) + 1;
  const to = kstToday(), from = new Date(to.getTime() - (days - 1) * 864e5);

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ locale: "ko-KR", timezoneId: "Asia/Seoul", viewport: { width: 1400, height: 900 } });
  const page = await ctx.newPage();
  let ver = null;
  page.on("request", r => { const v = r.headers()["x-eccsver"]; if (v) ver = v; });
  try {
    await login(page);
    for (let i = 0; i < 60 && !ver; i++) await page.waitForTimeout(500);   // 화면이 첫 요청을 보낼 때까지
    if (!ver) throw new Error("이카운트 화면 버전 정보를 받지 못함 (로그인 후 화면 로딩 실패)");
    const zone = (page.url().match(/https:\/\/login([a-z0-9]+)\.ecount\.com/i)?.[1] ?? "").toUpperCase();

    const rows = [];
    for (let s = new Date(from); s <= to; s = new Date(s.getTime() + CHUNK_DAYS * 864e5)) {
      const e = new Date(Math.min(to.getTime(), s.getTime() + (CHUNK_DAYS - 1) * 864e5));
      const f = ymd(s), t = ymd(e);
      const body = TEMPLATE.replace("@FROM@", f).replace("@TO@", t)
        .replace("@FROM_T@", `${f.slice(0, 4)}/${f.slice(4, 6)}/${f.slice(6)}`).replace("@TO_T@", `${t.slice(0, 4)}/${t.slice(4, 6)}/${t.slice(6)}`)
        .replace("@ZONE@", zone).replace("@COM@", COM).replace("@UID@", UID);
      const res = await page.evaluate(async ({ body, ver }) => {
        const sid = new URLSearchParams(location.search).get("ec_req_sid");
        const r = await fetch(`/ec56/api/inventory/action/SelectInventorySearchStatusAction::sales:status?ec_req_sid=${sid}&xce=none`, {
          method: "POST", headers: { "X-ECCSVER": ver, Accept: "application/keypack, */*", "Content-Type": "application/json" },
          body: new TextEncoder().encode(body),
        });
        return { status: r.status, text: await r.text() };
      }, { body, ver });
      const txt = res.text.trim().startsWith("{") ? res.text : Buffer.from(res.text, "base64").toString("utf8");
      const j = JSON.parse(txt);
      if (res.status !== 200 || j.Status !== 200) throw new Error(`판매현황 조회 실패 ${f}~${t}: ${j?.Data?.message ?? res.status}`);
      const data = j.Data?.data ?? [];
      if (data.length < (j.Data?.total_count ?? 0)) throw new Error(`판매현황 일부만 받음 ${f}~${t} (${data.length}/${j.Data.total_count})`);
      for (const d of data) {
        if (!d["inv_m$prod_cd"] || !d["inv_m$data_dt"]) continue;
        rows.push({
          sale_date: iso(d["inv_m$data_dt"]), slip_no: String(d["inv_m$data_no"] ?? ""),
          item_code: d["inv_m$prod_cd"], item_name: d["inv_m$prod_nm"] ?? "", qty: num(d["inv_m$qty"]),
          cust_name: d["inv_s$cust_nm"] ?? "", cust_code: d["inv_s$cust_cd"] ?? "", wh_code: d["inv_s$wh_cd"] ?? "",
        });
      }
      console.log(`조회 ${f}~${t}: ${data.length}줄`);
    }
    if (!rows.length) throw new Error("판매 내역이 0줄 — 기존 데이터를 지키기 위해 저장하지 않음");

    // 새 데이터를 먼저 넣고, 같은 기간의 이전 데이터를 지움 (중간에 실패해도 비지 않게)
    const runAt = new Date().toISOString();
    for (let i = 0; i < rows.length; i += 500)
      await sb("ecount_sales", { method: "POST", body: JSON.stringify(rows.slice(i, i + 500).map(r => ({ ...r, collected_at: runAt }))) });
    await sb(`ecount_sales?sale_date=gte.${iso(ymd(from))}&sale_date=lte.${iso(ymd(to))}&collected_at=lt.${encodeURIComponent(runAt)}`, { method: "DELETE" });
    const msg = `${iso(ymd(from))} ~ ${iso(ymd(to))} 판매 ${rows.length}줄`;
    await state(true, rows.length, msg);
    console.log("완료:", msg);
  } finally {
    await browser.close();
  }
}

main().catch(async e => {
  console.error("실패:", e.message);
  await state(false, null, String(e.message).slice(0, 600)).catch(() => {});
  process.exit(1);
});
