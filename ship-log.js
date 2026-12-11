// =====================================================================
// 정아람 · 오배송 내역 / 배송사고 내역  (세이고 3PL 전달용 월별 기록 + 명세서 PDF)
//  - 화면 주소: #/util/ship-mis (오배송) · #/util/ship-acc (배송사고)
//  - 저장: lookup 표 ns "ship/mis" · "ship/acc",  k = "YYYY-MM-DD_<id>",  v = [ { id,d,inv,who,c,fee,a,img[] } ]
//  - 캡처 이미지는 줄여서(최대 1400px JPEG) 기록 안에 함께 저장 → 별도 저장소 설정 필요 없음
//  - 명세서: 월 1일~말일 기간으로 만들어 미리보기 → "PDF로 저장"(브라우저 인쇄)
// index.html 의 pa-reader.js 아래에 <script src="ship-log.js"></script>
// =====================================================================
(() => {
  "use strict";
  const NF = new Intl.NumberFormat("ko-KR"), pad = n => String(n).padStart(2, "0");
  const H = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const won = n => NF.format(n) + "원";
  const FEE = [["회수 및 재발송", "c1"], ["회수", "c2"], ["재발송", "c3"]];
  const CFG = {
    mis: { ns: "ship/mis", route: "util/ship-mis", label: "오배송 내역", doc: "오배송 내역 명세서",
      sub: "세이고(3PL)가 물품을 잘못 보내거나 누락해 발생한 회수·재발송 건을 월별로 기록하고, 세이고에 전달할 명세서(PDF)를 만들어요.",
      ph: "예) 색상 다른 상품이 발송되어 회수 후 올바른 상품으로 재발송" },
    acc: { ns: "ship/acc", route: "util/ship-acc", label: "배송사고 내역", doc: "배송사고 내역 명세서",
      sub: "택배 분실 등 배송사고 건을 월별로 기록하고, 세이고에 전달할 명세서(PDF)를 만들어요.",
      ph: "예) 배송완료 처리됐으나 고객 미수령, 택배사 분실 확정" } };
  const GUIDE = ["로젠택배 배송 사고 보상 기준", "고객 실제 결제 금액에서 부가세를 제외한 금액", "고객이 사용한 적립금은 보상에 포함되나 쿠폰 할인액은 적용되지 않음"];
  const MAX_IMG = 6;

  // ---------- 왼쪽 메뉴 (정아람 묶음에 링크 추가: pa-reader.js 의 PaNav 가 읽음) ----------
  window.PaNavLinks = (window.PaNavLinks || []).concat([
    { id: CFG.mis.route, label: CFG.mis.label }, { id: CFG.acc.route, label: CFG.acc.label }]);

  // ---------- 스타일 ----------
  const css = document.createElement("style");
  css.textContent = `
.sl-bar{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:14px}
.sl-mnav{display:inline-flex;align-items:center;gap:4px;background:var(--card);border:1px solid var(--line);border-radius:10px;padding:3px}
.sl-mnav b{min-width:112px;text-align:center;font-size:15px}.sl-mnav button{border:0;background:none;width:30px;height:30px;min-height:0;padding:0;border-radius:8px;cursor:pointer;font-size:14px;color:var(--tx2);box-shadow:none}.sl-mnav button:hover{background:var(--pri2)}
.sl-rg{font-size:12.5px;color:var(--mut)}.sl-sp{flex:1}
.sl-tiles{display:grid;gap:12px;margin-bottom:14px}.sl-tiles.t3{grid-template-columns:repeat(3,minmax(0,1fr))}.sl-tiles.t4{grid-template-columns:repeat(4,minmax(0,1fr))}.sl-tiles.t2{grid-template-columns:repeat(2,minmax(0,1fr))}
@media(max-width:760px){.sl-tiles.t4,.sl-tiles.t3,.sl-tiles.t2{grid-template-columns:minmax(0,1fr)}}
.sl-tile{background:var(--card);border:1px solid var(--line);border-radius:var(--r);padding:12px 16px;box-shadow:var(--sh)}.sl-tile .l{font-size:12.5px;color:var(--mut)}.sl-tile .v{font-size:23px;font-weight:700;font-variant-numeric:tabular-nums}.sl-tile .s{font-size:12px;color:var(--mut);min-height:18px}
.sl-guide{background:#fffaf1;border:1px solid #f5d9a8;border-radius:var(--r);padding:14px 18px;margin-bottom:14px;color:#5b4a2a}.sl-guide h4{margin:0 0 6px;font-size:14px;color:#9a5b06}.sl-guide ul{margin:0;padding-left:18px;font-size:13.5px}.sl-guide li{margin:2px 0}
@media(prefers-color-scheme:dark){.sl-guide{background:#2a2113;border-color:#5a431a;color:#e6d3a8}.sl-guide h4{color:#f0b95a}}
.sl-tb{width:100%;border-collapse:collapse}.sl-tb th{height:36px;font-size:12px;color:var(--mut);font-weight:600;text-align:left;padding:0 10px;border-bottom:1px solid var(--line);white-space:nowrap;position:static;border-top:0}
.sl-tb td{padding:10px;border-bottom:1px solid var(--line2);vertical-align:middle;font-size:13.5px;height:auto;white-space:normal;max-width:none}.sl-tb td.n,.sl-tb th.n{text-align:right;font-variant-numeric:tabular-nums}
.sl-tb tr:hover td{background:var(--pri2)}
.sl-tag{font-size:11.5px;font-weight:650;padding:2px 9px;border-radius:999px;display:inline-block;white-space:nowrap}.sl-tag.c1{background:#efe8ff;color:#6d3fd1}.sl-tag.c2{background:#fff1dd;color:#c2610c}.sl-tag.c3{background:#e6f0ff;color:#2563eb}
.sl-th{display:flex;gap:4px}.sl-th img{width:34px;height:34px;object-fit:cover;border-radius:6px;border:1px solid var(--line);cursor:zoom-in}
.sl-ico{border:0;background:none;color:var(--mut);cursor:pointer;font-size:14px;padding:4px 6px;min-height:0;height:auto;border-radius:6px;box-shadow:none}.sl-ico:hover{background:var(--pri2);color:var(--pri)}
.sl-empty{text-align:center;color:var(--mut);padding:36px 0}.sl-hint{font-size:12.5px;color:var(--mut)}
.sl-ov{position:fixed;inset:0;background:rgba(15,18,40,.45);display:none;align-items:center;justify-content:center;z-index:70;padding:16px}.sl-ov.on{display:flex}
.sl-modal{background:var(--card);color:var(--tx);border-radius:16px;width:600px;max-width:100%;max-height:92vh;overflow:auto;padding:20px 22px}.sl-modal h3{margin:0 0 14px;font-size:17px}
.sl-fg{display:grid;grid-template-columns:1fr 1fr 1fr;gap:12px}.sl-fg .full{grid-column:1/-1}.sl-fg .two{grid-column:span 2}@media(max-width:620px){.sl-fg{grid-template-columns:1fr}.sl-fg .two{grid-column:auto}}
.sl-fee{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-top:6px}.sl-fee button{border:1.5px solid var(--line);background:var(--card);border-radius:12px;padding:11px 6px;font-size:14px;font-weight:650;cursor:pointer;color:var(--tx2);height:auto;box-shadow:none}.sl-fee button:hover{border-color:#c7d2fe}.sl-fee button.on{border-color:var(--pri);background:var(--pri2);color:var(--pri)}
.sl-paste{border:2px dashed #c7d2fe;border-radius:12px;background:var(--pri2);padding:12px;text-align:center;color:var(--mut);font-size:13px;margin-top:5px;outline:none;font-weight:400}.sl-paste:focus,.sl-paste.hot{border-color:var(--pri);color:var(--pri)}
.sl-pi{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}.sl-pi div{position:relative}.sl-pi img{width:84px;height:84px;object-fit:cover;border-radius:10px;border:1px solid var(--line)}
.sl-pi button{position:absolute;top:-6px;right:-6px;width:22px;height:22px;min-height:0;border-radius:50%;border:0;background:#111827;color:#fff;cursor:pointer;font-size:12px;padding:0}
.sl-qk{display:flex;align-items:center;gap:8px;background:var(--pri2);border-radius:10px;padding:9px 12px}.sl-qk input{width:auto;min-height:0;margin:0;display:inline-block}.sl-qk label{margin:0;display:inline;color:var(--tx);font-weight:650;font-size:13.5px;cursor:pointer}.sl-qk span{font-size:12.5px;color:var(--mut)}
.sl-quick{background:#fff0d9;color:#b45309}.sl-qa{display:block;font-size:12px;color:var(--mut);margin-top:3px}
.sl-mb{display:flex;gap:8px;justify-content:flex-end;margin-top:18px}
.sl-lb{position:fixed;inset:0;background:rgba(0,0,0,.78);display:none;align-items:center;justify-content:center;z-index:90;cursor:zoom-out}.sl-lb.on{display:flex}.sl-lb img{max-width:92vw;max-height:90vh;border-radius:8px}
.sl-pv{align-items:flex-start;overflow:auto;background:rgba(15,18,40,.7)}.sl-pw{margin:0 auto}
.sl-pb{display:flex;gap:10px;align-items:center;background:var(--card);color:var(--tx);border-radius:12px;padding:10px 14px;margin:0 auto 12px;width:794px;max-width:100%;flex-wrap:wrap}.sl-pb label{display:inline-flex;gap:6px;align-items:center;font-size:13px;font-weight:500;color:var(--tx)}.sl-pb label input{margin:0;min-height:0}
.sl-paper{background:#fff;width:794px;max-width:100%;min-height:600px;padding:46px 52px;color:#111;box-shadow:0 8px 30px rgba(0,0,0,.3);font-size:12.5px;line-height:1.6}
.sl-paper h2{margin:0;font-size:25px;text-align:center;letter-spacing:.08em;padding-bottom:12px;border-bottom:3px double #111;color:#111}
.sl-paper .meta{display:grid;grid-template-columns:90px 1fr 90px 1fr;border:1px solid #333;margin:18px 0 14px;font-size:12.5px}.sl-paper .meta div{padding:7px 10px;border-bottom:1px solid #ccc}.sl-paper .meta .k{background:#f1f2f5;font-weight:700}.sl-paper .meta .per{grid-column:2/-1;font-weight:700;font-size:14px}
.sl-paper .sum{display:flex;border:1px solid #333;margin-bottom:16px}.sl-paper .sum div{flex:1;text-align:center;padding:9px 6px;border-right:1px solid #ccc}.sl-paper .sum div:last-child{border:0}.sl-paper .sum b{display:block;font-size:19px}.sl-paper .sum span{font-size:11.5px;color:#555}
.sl-paper table{width:100%;border-collapse:collapse;border:1px solid #333}.sl-paper th{background:#f1f2f5;color:#111;border:1px solid #999;font-size:12px;height:30px;text-align:center;padding:0 6px;position:static}.sl-paper td{border:1px solid #bbb;padding:6px 8px;font-size:12px;height:auto;white-space:normal;max-width:none;color:#111;background:none!important}.sl-paper td.c{text-align:center}.sl-paper td.n{text-align:right}
.sl-paper .ref{margin-top:16px;border:1px solid #bbb;background:#fafafa;padding:10px 14px;font-size:12px}.sl-paper .ref b{display:block;margin-bottom:3px}.sl-paper .ft{margin-top:22px;text-align:center;color:#555;font-size:11.5px}
.sl-paper .imgs{page-break-before:always;margin-top:26px}.sl-paper .imgs h4{margin:0 0 10px;font-size:14px}.sl-paper .im{display:inline-block;width:48%;margin:0 1% 14px 0;vertical-align:top;font-size:11.5px}.sl-paper .im img{width:100%;max-height:230px;object-fit:contain;border:1px solid #ccc}
@media print{body:has(#sl-pvov.on){background:#fff!important}body:has(#sl-pvov.on)>*:not(#sl-pvov){display:none!important}body:has(#sl-pvov.on) #sl-pvov{position:static!important;display:block!important;background:none;padding:0;overflow:visible}body:has(#sl-pvov.on) .sl-pb{display:none!important}body:has(#sl-pvov.on) .sl-paper{box-shadow:none;width:auto;padding:0;min-height:0}}`;
  document.head.append(css);

  // ---------- 상태 ----------
  const S = { kind: "mis", ym: "", rows: [], edit: null, tmp: [], fee: null, quick: false, loading: false };
  const todayYm = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
  const lastDay = ym => { const [y, m] = ym.split("-").map(Number); return new Date(y, m, 0).getDate(); };
  const period = ym => ({ a: `${ym}-01`, b: `${ym}-${pad(lastDay(ym))}` });
  const fmtD = s => s.replace(/-/g, ".");
  const nextYm = (ym, d) => { let [y, m] = ym.split("-").map(Number); m += d; if (m < 1) { m = 12; y--; } if (m > 12) { m = 1; y++; } return `${y}-${pad(m)}`; };
  const cfg = () => CFG[S.kind];
  const say = (m, bad) => { try { toast(m, bad); setTimeout(() => toast(""), 2200); } catch (e) {} };
  const okImg = s => typeof s === "string" && /^data:image\/(jpeg|png|webp|gif);base64,/.test(s);
  const uid = () => Math.random().toString(36).slice(2, 8);

  // ---------- 불러오기 / 저장 ----------
  async function load() {
    S.loading = true; draw();
    try {
      const a = period(S.ym).a, b = nextYm(S.ym, 1) + "-01";
      const { data, error } = await sb.from("lookup").select("k,v").eq("ns", cfg().ns).gte("k", a).lt("k", b).order("k", { ascending: true });
      if (error) throw error;
      S.rows = (data || []).map(r => ({ _k: r.k, ...(r.v && r.v[0] || {}) })).filter(r => r.d);
    } catch (e) { S.rows = []; const h = document.getElementById("sl-body"); if (h) h.innerHTML = `<div class="card err">불러오지 못했어요: ${H(e.message || e)}</div>`; S.loading = false; return; }
    S.loading = false; draw();
  }
  async function save(rec, oldKey) {
    const k = `${rec.d}_${rec.id}`;
    const { error } = await sb.from("lookup").upsert({ ns: cfg().ns, k, v: [rec] });
    if (error) throw error;
    if (oldKey && oldKey !== k) { const r = await sb.from("lookup").delete().eq("ns", cfg().ns).eq("k", oldKey); if (r.error) throw r.error; }
  }
  async function remove(k) { const { error } = await sb.from("lookup").delete().eq("ns", cfg().ns).eq("k", k); if (error) throw error; }

  // ---------- 집계 ----------
  const rows = () => S.rows.slice().sort((x, y) => x.d.localeCompare(y.d) || String(x._k).localeCompare(String(y._k)));
  const count = l => ({ n: l.length, rec: l.filter(x => x.fee === "회수" || x.fee === "회수 및 재발송").length, re: l.filter(x => x.fee === "재발송" || x.fee === "회수 및 재발송").length,
    amt: l.reduce((t, x) => t + (+x.a || 0), 0), amtN: l.filter(x => +x.a).length,
    qn: l.filter(x => x.quick).length, qa: l.reduce((t, x) => t + (x.quick ? (+x.qa || 0) : 0), 0) });

  // ---------- 화면 ----------
  function draw() {
    const root = document.getElementById("sl-body"); if (!root) return;
    const C = cfg(), pr = period(S.ym), l = rows(), c = count(l), mis = S.kind === "mis";
    const tiles = mis
      ? `<div class="sl-tiles t4"><div class="sl-tile"><div class="l">오배송 건수</div><div class="v">${c.n}건</div><div class="s">이번 달 기록된 전체 건</div></div><div class="sl-tile"><div class="l">회수</div><div class="v">${c.rec}건</div><div class="s">&nbsp;</div></div><div class="sl-tile"><div class="l">재발송</div><div class="v">${c.re}건</div><div class="s">&nbsp;</div></div><div class="sl-tile"><div class="l">퀵비 합계</div><div class="v">${c.qn ? won(c.qa) : "–"}</div><div class="s">${c.qn ? `퀵 ${c.qn}건` : "퀵 발송 건이 없어요"}</div></div></div>`
      : `<div class="sl-tiles t2"><div class="sl-tile"><div class="l">배송사고 건수</div><div class="v">${c.n}건</div><div class="s">이번 달 기록된 전체 건</div></div><div class="sl-tile"><div class="l">결제 금액 합계</div><div class="v">${c.amtN ? won(c.amt) : "–"}</div><div class="s">${c.amtN ? c.amtN + "건 금액 입력됨" : "금액을 입력한 건이 없어요"}</div></div></div>`;
    const head = mis ? "<th>택배비 / 퀵비</th>" : `<th class="n">결제 금액</th>`;
    const body = S.loading ? `<tr><td colspan="7" class="sl-empty">불러오는 중…</td></tr>` : l.length ? l.map(x => `<tr>
      <td>${H(x.d.slice(5).replace("-", "/"))}</td><td>${x.quick ? `<span class="sl-tag sl-quick">퀵</span> <span class="sl-hint">송장번호 없음</span>` : H(x.inv)}</td><td>${H(x.who)}</td><td style="max-width:340px;white-space:pre-wrap">${H(x.c)}</td>
      ${mis ? `<td><span class="sl-tag ${(FEE.find(f => f[0] === x.fee) || [0, ""])[1]}">${H(x.fee || "")}</span>${x.quick ? `<span class="sl-qa">퀵비 ${+x.qa ? won(+x.qa) : "-"}</span>` : ""}</td>` : `<td class="n">${+x.a ? won(+x.a) : `<span class="sl-hint">–</span>`}</td>`}
      <td><div class="sl-th">${(x.img || []).filter(okImg).map((s, i) => `<img src="${s}" data-lb="${H(x._k)}:${i}" alt="캡처">`).join("") || `<span class="sl-hint">–</span>`}</div></td>
      <td style="white-space:nowrap"><button class="sl-ico" data-ed="${H(x._k)}" title="수정">✎</button><button class="sl-ico" data-del="${H(x._k)}" title="삭제">🗑</button></td></tr>`).join("")
      : `<tr><td colspan="7" class="sl-empty">이 달에는 기록된 내역이 없어요. 오른쪽 위 ‘내역 추가’로 시작하세요.</td></tr>`;
    root.innerHTML = `${mis ? "" : `<div class="sl-guide"><h4>ℹ️ ${H(GUIDE[0])}</h4><ul><li>${H(GUIDE[1])}</li><li>${H(GUIDE[2])}</li></ul></div>`}
      <div class="sl-bar"><div class="sl-mnav"><button data-act="prev" title="이전 달">◀</button><b>${S.ym.replace("-", "년 ")}월</b><button data-act="next" title="다음 달">▶</button></div><span class="sl-rg">${fmtD(pr.a)} ~ ${fmtD(pr.b)}</span>
        <span class="sl-sp"></span><button class="btn ghost" data-act="pdf" ${l.length ? "" : "disabled"}>📄 명세서 PDF</button><button class="btn" data-act="add">＋ 내역 추가</button></div>
      ${tiles}<div class="card" style="padding:6px 8px 10px"><div style="overflow-x:auto"><table class="sl-tb"><thead><tr><th>날짜</th><th>송장번호</th><th>수령자</th><th>내용</th>${head}<th>캡처</th><th></th></tr></thead><tbody>${body}</tbody></table></div></div>
      <div class="sl-hint">${mis ? "💡 금액은 입력하지 않아요. 건별 비용은 세이고에서 계산하므로, 월별 건수와 세부내역을 명세서 PDF로 전달하면 돼요. ‘회수 및 재발송’은 회수·재발송 집계에 각각 1건씩 들어가요." : "💡 월별 건수와 세부내역을 명세서 PDF로 세이고에 전달해요. 금액은 선택 입력이에요."}</div>`;
  }

  // ---------- 입력 창 ----------
  const overlay = () => {
    let o = document.getElementById("sl-ov");
    if (!o) {
      o = document.createElement("div"); o.id = "sl-ov"; o.className = "sl-ov";
      o.innerHTML = `<div class="sl-modal"><h3 id="sl-mh"></h3><div class="sl-fg" id="sl-fg"></div>
        <label style="margin-top:12px">📎 캡처 이미지 <span style="font-weight:400">(선택 · 아래 칸을 누른 뒤 <b>Ctrl+V</b>)</span><div class="sl-paste" id="sl-pz" tabindex="0"><b>여기를 클릭하고 Ctrl+V</b> · 이미지 파일을 끌어다 놓아도 돼요</div></label>
        <div class="sl-pi" id="sl-pi"></div><div class="sl-mb"><button class="btn ghost" data-act="cancel">취소</button><button class="btn" data-act="save" id="sl-sv">저장</button></div></div>`;
      document.body.append(o);
      const pz = o.querySelector("#sl-pz");
      pz.ondragover = e => { e.preventDefault(); pz.classList.add("hot"); }; pz.ondragleave = () => pz.classList.remove("hot");
      pz.ondrop = e => { e.preventDefault(); pz.classList.remove("hot"); [...e.dataTransfer.files].forEach(addFile); };
      o.addEventListener("click", clickHandler); o.addEventListener("input", inputHandler); o.addEventListener("change", changeHandler);
    }
    return o;
  };
  function openForm(k) {
    const x = k ? S.rows.find(r => r._k === k) : null, C = cfg(), mis = S.kind === "mis";
    S.edit = x || null; S.tmp = x ? (x.img || []).filter(okImg) : []; S.fee = x ? x.fee : null; S.quick = !!(x && x.quick);
    const o = overlay(), td = new Date(), def = S.ym === todayYm() ? `${td.getFullYear()}-${pad(td.getMonth() + 1)}-${pad(td.getDate())}` : `${S.ym}-01`;
    o.querySelector("#sl-mh").textContent = (x ? "내역 수정 · " : "내역 추가 · ") + C.label;
    o.querySelector("#sl-fg").innerHTML = `<label>날짜<input type="date" id="sl-d" value="${H(x ? x.d : def)}"></label>
      <label>송장번호<input id="sl-i" placeholder="예) 6012-1234-5678" value="${H(x ? x.inv : "")}"></label>
      <label>수령자<input id="sl-w" placeholder="예) 김OO" value="${H(x ? x.who : "")}"></label>
      ${mis ? `<div class="full sl-qk"><input type="checkbox" id="sl-q" ${S.quick ? "checked" : ""}><label for="sl-q">퀵으로 발송</label><span>송장번호 없이 퀵비를 입력해요</span></div>` : ""}
      <label class="full">내용<textarea id="sl-c" rows="2" placeholder="${H(C.ph)}">${H(x ? x.c : "")}</textarea></label>
      ${mis ? `<div class="full"><label style="margin:0"><span id="sl-feel"></span></label><div class="sl-fee">${FEE.map(f => `<button type="button" data-fee="${f[0]}" class="${S.fee === f[0] ? "on" : ""}">${f[0]}</button>`).join("")}</div></div>
        <label class="two" id="sl-qaw">퀵비 (원)<input id="sl-qa" inputmode="numeric" placeholder="예) 12,000" value="${x && x.quick && +x.qa ? NF.format(+x.qa) : ""}"></label>`
        : `<label class="two">결제 금액 (원, 선택)<input id="sl-a" inputmode="numeric" placeholder="비워 두면 건수만 집계" value="${x && +x.a ? NF.format(+x.a) : ""}"></label>`}`;
    pimgs(); syncQuick(); o.classList.add("on"); setTimeout(() => o.querySelector(S.quick ? "#sl-w" : "#sl-i").focus(), 50);
  }
  // 퀵 체크: 송장번호 입력 끄기 + 택배비 → 퀵비(금액 입력) 로 전환
  const syncQuick = () => {
    if (S.kind !== "mis") return;
    const i = document.getElementById("sl-i"), f = document.getElementById("sl-feel"), w = document.getElementById("sl-qaw"); if (!i || !f || !w) return;
    i.disabled = S.quick; if (S.quick) { i.value = ""; i.placeholder = "퀵은 송장번호가 없어요"; } else i.placeholder = "예) 6012-1234-5678";
    f.innerHTML = S.quick ? "퀵비 구분 <span style=\"font-weight:400\">(아래에 퀵비 금액을 입력해요)</span>" : "택배비 <span style=\"font-weight:400\">(금액은 입력하지 않아요)</span>";
    w.style.display = S.quick ? "" : "none";
  };
  const closeForm = () => { const o = document.getElementById("sl-ov"); if (o) o.classList.remove("on"); };
  const pimgs = () => { const el = document.getElementById("sl-pi"); if (el) el.innerHTML = S.tmp.map((s, i) => `<div><img src="${s}" data-lb2="${i}" alt="첨부"><button type="button" data-rm="${i}" title="빼기">✕</button></div>`).join(""); };

  // 이미지를 줄여서(긴 변 1400px, JPEG) 저장 크기를 작게
  const shrink = file => new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onerror = () => rej(new Error("이미지를 읽지 못했어요"));
    fr.onload = () => { const im = new Image(); im.onerror = () => rej(new Error("이미지 형식을 읽지 못했어요")); im.onload = () => {
      const k = Math.min(1, 1400 / Math.max(im.width, im.height)), cv = document.createElement("canvas"); cv.width = Math.round(im.width * k); cv.height = Math.round(im.height * k);
      const g = cv.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, cv.width, cv.height); g.drawImage(im, 0, 0, cv.width, cv.height); res(cv.toDataURL("image/jpeg", .78)); };
      im.src = fr.result; };
    fr.readAsDataURL(file);
  });
  async function addFile(f) {
    if (!f || !/^image\//.test(f.type)) return;
    if (S.tmp.length >= MAX_IMG) return say(`이미지는 최대 ${MAX_IMG}장까지 붙일 수 있어요`, true);
    try { S.tmp.push(await shrink(f)); pimgs(); say("이미지가 첨부됐어요"); } catch (e) { say(e.message, true); }
  }
  document.addEventListener("paste", e => {
    const o = document.getElementById("sl-ov"); if (!o || !o.classList.contains("on")) return;
    const it = [...(e.clipboardData && e.clipboardData.items || [])].filter(i => i.type.startsWith("image/")); if (!it.length) return;
    e.preventDefault(); it.forEach(i => addFile(i.getAsFile()));
  });

  async function submit() {
    const mis = S.kind === "mis", g = id => document.getElementById(id);
    const rec = { id: S.edit ? S.edit.id : uid(), d: g("sl-d").value, inv: g("sl-i").value.trim(), who: g("sl-w").value.trim(), c: g("sl-c").value.trim(), img: S.tmp };
    if (mis) { rec.fee = S.fee; rec.quick = S.quick; if (S.quick) { rec.inv = ""; rec.qa = +(g("sl-qa").value.replace(/[^\d]/g, "") || 0); } } else rec.a = +(g("sl-a").value.replace(/[^\d]/g, "") || 0);
    if (mis && S.quick) { if (!rec.d || !rec.who || !rec.fee || !rec.qa) return say("날짜·수령자·퀵비 구분·퀵비 금액을 입력해 주세요", true); }
    else if (!rec.d || !rec.inv || !rec.who || (mis && !rec.fee)) return say(mis ? "날짜·송장번호·수령자·택배비를 입력해 주세요" : "날짜·송장번호·수령자를 입력해 주세요", true);
    const b = g("sl-sv"); b.disabled = true; b.textContent = "저장 중…";
    try { await save(rec, S.edit && S.edit._k); S.ym = rec.d.slice(0, 7); closeForm(); say("저장했어요"); await load(); }
    catch (e) { say("저장하지 못했어요: " + (e.message || e), true); }
    finally { b.disabled = false; b.textContent = "저장"; }
  }
  const changeHandler = e => { if (e.target.id === "sl-q") { S.quick = e.target.checked; syncQuick(); } };
  const inputHandler = e => { if (e.target.id === "sl-a" || e.target.id === "sl-qa") { const n = e.target.value.replace(/[^\d]/g, ""); e.target.value = n ? NF.format(+n) : ""; } };

  // ---------- 명세서 ----------
  function paper() {
    const C = cfg(), pr = period(S.ym), l = rows(), c = count(l), now = new Date(), mis = S.kind === "mis";
    const td = `${now.getFullYear()}.${pad(now.getMonth() + 1)}.${pad(now.getDate())}`, withImg = document.getElementById("sl-wimg").checked;
    const sum = mis ? `<div><b>${c.n}건</b><span>오배송 전체</span></div><div><b>${c.rec}건</b><span>회수</span></div><div><b>${c.re}건</b><span>재발송</span></div>${c.qn ? `<div><b>${won(c.qa)}</b><span>퀵비 합계 (퀵 ${c.qn}건)</span></div>` : ""}`
      : `<div><b>${c.n}건</b><span>배송사고 전체</span></div>${c.amtN ? `<div><b>${won(c.amt)}</b><span>결제 금액 합계</span></div>` : ""}`;
    const th = `<th style="width:42px">No</th><th style="width:78px">일자</th><th style="width:118px">송장번호</th><th style="width:70px">수령자</th><th>내용</th><th style="width:100px">${mis ? (c.qn ? "택배비 / 퀵비" : "택배비") : "결제 금액"}</th>`;
    const body = l.map((x, i) => `<tr><td class="c">${i + 1}</td><td class="c">${H(x.d.slice(5).replace("-", "."))}</td><td class="c">${x.quick ? "퀵 (송장 없음)" : H(x.inv)}</td><td class="c">${H(x.who)}</td><td style="white-space:pre-wrap">${H(x.c)}</td>${mis ? `<td class="c">${H(x.fee || "")}${x.quick ? `<br>퀵비 ${+x.qa ? won(+x.qa) : "-"}` : ""}</td>` : `<td class="n">${+x.a ? won(+x.a) : "-"}</td>`}</tr>`).join("");
    const imgs = withImg && l.some(x => (x.img || []).some(okImg)) ? `<div class="imgs"><h4>첨부 캡처 이미지</h4>${l.map((x, i) => (x.img || []).filter(okImg).map(s => `<div class="im"><div>No.${i + 1} · ${H(x.who)} · ${H(x.inv)}</div><img src="${s}" alt=""></div>`).join("")).join("")}</div>` : "";
    document.getElementById("sl-paper").innerHTML = `<h2>${H(C.doc)}</h2>
      <div class="meta"><div class="k">수 신</div><div>세이고 귀중</div><div class="k">작성일</div><div>${td}</div><div class="k">대상 기간</div><div class="per">${fmtD(pr.a)} ~ ${fmtD(pr.b)} (${S.ym.replace("-", "년 ")}월 1일 ~ ${lastDay(S.ym)}일)</div></div>
      <div class="sum">${sum}</div><table><thead><tr>${th}</tr></thead><tbody>${body}</tbody></table>
      ${mis ? `<div class="ref"><b>※ 집계 기준</b>‘회수 및 재발송’ 건은 회수 건수와 재발송 건수에 각각 1건씩 포함됩니다. 건별 택배비는 세이고에서 산정해 주시기 바랍니다.${c.qn ? " 퀵 발송 건은 퀵비를 별도로 기재하였습니다." : ""}</div>` : `<div class="ref"><b>${H(GUIDE[0])}</b>· ${H(GUIDE[1])}<br>· ${H(GUIDE[2])}</div>`}
      <div class="ft">위와 같이 ${S.ym.replace("-", "년 ")}월 ${H(C.label)} 내역을 전달합니다.</div>${imgs}`;
    document.getElementById("sl-pvt").textContent = `${C.doc} · ${S.ym.replace("-", "년 ")}월`;
  }
  function openPaper() {
    let o = document.getElementById("sl-pvov");
    if (!o) {
      o = document.createElement("div"); o.id = "sl-pvov"; o.className = "sl-ov sl-pv";
      o.innerHTML = `<div class="sl-pw"><div class="sl-pb"><b id="sl-pvt"></b><span class="sl-sp"></span><label><input type="checkbox" id="sl-wimg"> 캡처 이미지 첨부 페이지 포함</label><button class="btn ghost" data-act="pvx">닫기</button><button class="btn" data-act="print">📥 PDF로 저장</button></div><div class="sl-paper" id="sl-paper"></div></div>`;
      document.body.append(o); o.addEventListener("click", clickHandler); o.querySelector("#sl-wimg").onchange = paper;
    }
    paper(); o.classList.add("on");
  }

  // ---------- 클릭 ----------
  function clickHandler(e) {
    const t = e.target, g = a => t.closest("[" + a + "]");
    if (g("data-fee")) { S.fee = g("data-fee").dataset.fee; document.querySelectorAll("#sl-ov [data-fee]").forEach(b => b.classList.toggle("on", b.dataset.fee === S.fee)); return; }
    if (g("data-rm")) { S.tmp.splice(+g("data-rm").dataset.rm, 1); pimgs(); return; }
    if (g("data-lb2")) return lb(S.tmp[+g("data-lb2").dataset.lb2]);
    if (g("data-lb")) { const [k, i] = g("data-lb").dataset.lb.split(":"), r = S.rows.find(x => x._k === k); return r && lb((r.img || []).filter(okImg)[+i]); }
    if (g("data-ed")) return openForm(g("data-ed").dataset.ed);
    if (g("data-del")) {
      const k = g("data-del").dataset.del, r = S.rows.find(x => x._k === k); if (!r) return;
      if (confirm(`이 내역을 삭제할까요?\n\n${r.d} · ${r.inv} · ${r.who}`)) remove(k).then(() => { say("삭제했어요"); load(); }, err => say("삭제하지 못했어요: " + err.message, true));
      return;
    }
    const a = g("data-act"); if (!a) { if (t.id === "sl-ov") closeForm(); if (t.id === "sl-pvov") t.classList.remove("on"); return; }
    switch (a.dataset.act) {
      case "prev": S.ym = nextYm(S.ym, -1); load(); break;
      case "next": S.ym = nextYm(S.ym, 1); load(); break;
      case "add": openForm(); break;
      case "cancel": closeForm(); break;
      case "save": submit(); break;
      case "pdf": openPaper(); break;
      case "pvx": document.getElementById("sl-pvov").classList.remove("on"); break;
      case "print": { const t0 = document.title, pg = document.createElement("style"); pg.textContent = "@page{size:A4;margin:12mm}"; document.head.append(pg); document.title = `${cfg().doc}_${S.ym}`; window.print(); document.title = t0; pg.remove(); break; }
    }
  }
  function lb(s) {
    if (!okImg(s)) return;
    let o = document.getElementById("sl-lb");
    if (!o) { o = document.createElement("div"); o.id = "sl-lb"; o.className = "sl-lb"; o.innerHTML = "<img alt=''>"; o.onclick = () => o.classList.remove("on"); document.body.append(o); }
    o.querySelector("img").src = s; o.classList.add("on");
  }

  // ---------- 라우팅 ----------
  const base = window.QuoteView;
  const kindOf = () => location.hash.startsWith("#/util/ship-mis") ? "mis" : location.hash.startsWith("#/util/ship-acc") ? "acc" : null;
  window.QuoteView = shell => {
    const k = kindOf(); if (!k) return base(shell);
    if (S.kind !== k || !S.ym) { S.kind = k; S.ym = todayYm(); }
    const C = CFG[k]; S.kind = k;
    shell(C.route, `<div class="ph"><div><h1>${H(C.label)}</h1><div class="sub"><span>${H(C.sub)}</span></div></div></div><div id="sl-body"></div>`);
    document.getElementById("sl-body").addEventListener("click", clickHandler);
    load();
  };
})();
