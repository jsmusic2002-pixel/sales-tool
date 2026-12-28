// 프로그램(플러그인): 쿠팡 로켓배송(쉽먼트) → 이카운트 매출 업로드 양식 (기존 엑셀 '자동치환 → 웹자료올리기' 시트와 동일 규칙)
//  일자 = 제품 출고일(변환 화면에서 선택) · 수량 = 쉽먼트 파일의 납품수량 · 품목코드 = 상품바코드 · 단가 = [DB] 바코드 매입가
//  공급가액 = ROUND(수량×단가 ÷ 1.1) · 부가세 = 수량×단가 − 공급가액
(() => {
  const s = v => (v == null ? "" : String(v).trim());
  const num = v => { const t = s(v).replace(/[,원\s]/g, ""); return t === "" ? NaN : Number(t); };
  const nrm = v => s(v).replace(/\s+/g, "");
  const SR = x => { const a = Math.abs(x); return (x < 0 ? -1 : 1) * Math.floor(a + 0.5 + 1e-9); };   // 엑셀 ROUND (0.5는 올림)
  const H = ["일자","순번","거래처코드","거래처명","담당자","출하창고","거래유형","통화","환율","미수금","품목코드","품목명","수량","단가","외화금액","공급가액","부가세","적요","생산전표생성"];
  const DEFAULTS = [["거래처코드", "00198"], ["담당자", "00001"], ["출하창고", "00260"]];   // [설정] 화면에서 바꿀 수 있는 기본값

  // 쿠팡 발주서(상품목록 시트: 상품바코드 · 매입가) 또는 기존 변환양식의 DB 시트(바코드 · 매입가) → [{k:바코드, v:[매입가, 상품명]}]
  //  같은 바코드가 여러 줄이면 위에 있는 줄(발주서는 최신 발주가 위)을 쓰고, 가격이 서로 다르면 경고로 알려줌
  const parsePrices = aoa => {
    const h = aoa.slice(0, 15).findIndex(r => r && r.some(c => ["상품바코드", "바코드"].includes(nrm(c))) && r.some(c => nrm(c) === "매입가"));
    if (h < 0) throw new Error("'상품바코드(또는 바코드)' · '매입가' 머리글을 찾을 수 없습니다. 쿠팡 발주서(PO_FOR_CONFIRM…) 또는 기존 변환양식의 DB 시트가 맞는지 확인하세요.");
    const hd = aoa[h].map(nrm), ib = hd.findIndex(x => x === "상품바코드" || x === "바코드"), ip = hd.indexOf("매입가"), inm = hd.indexOf("상품이름");
    const out = new Map(), warn = []; let skip = 0;
    for (const r of aoa.slice(h + 1)) {
      const k = s(r[ib]); if (!k) continue;
      const p = num(r[ip]); if (!(p > 0)) { skip++; continue; }
      const old = out.get(k);
      if (old) { if (+old.v[0] !== Math.round(p) && warn.length < 6) warn.push(`같은 바코드 ${k}의 매입가가 줄마다 달라요 (${old.v[0]}원 / ${Math.round(p)}원) → 위쪽 줄의 ${old.v[0]}원을 사용합니다.`); continue; }
      out.set(k, { k, v: [String(Math.round(p)), inm >= 0 ? s(r[inm]) : ""] });
    }
    const arr = [...out.values()]; arr.warn = warn.concat(skip ? [`매입가가 비어 있거나 숫자가 아니어서 건너뛴 줄 ${skip}건`] : []); return arr;
  };

  PLUGINS.push({
    id: "coupang-rocket-ecount",
    name: "쿠팡 (로켓배송) → 이카운트 매출",
    input: "쿠팡 쉽먼트 업로드 파일 (ShipmentsUpload…xlsx)",
    outputName: d => `${d}_쿠팡로켓배송_이카운트.xlsx`,
    dateLabel: "제품 출고일",
    dateHint: "이 날짜가 이카운트 일자와 파일명에 들어가요 (파일 이름에 ○○발송이 있으면 자동으로 채워요)",
    dateFromFile: /(\d{8})\s*발송/,
    errorLinks: [{ label: "매입가 등록", ns: "prices" }],
    errorKey: e => e.split(" · ")[0],     // 오류 문구 '바코드 · 상품명' 에서 바코드만 등록 화면으로 전달
    dashSource: { label: "로켓배송", shop: "쿠팡 로켓배송", fromOut: true, daily: false, feeIn: ["쿠팡 로켓배송"], nameOf: (code, maps) => (maps.prices[code] || [])[1] },   // 공통 > 매출 대시보드 집계: 이카운트 결과 행(부가세 포함 금액)을 그대로 사용 (날짜 = 제품 출고일, 매입가 = 공급가라 수수료 없음)
    runLabel: "쉽먼트 파일 업로드",
    dbLabel: "DB관리 · 매입가",
    tables: [
      { ns: "prices", title: "[DB]바코드 매입가", fields: [{ l: "상품바코드" }, { l: "매입가(부가세 포함)", number: true }, { l: "상품명" }],
        note: "쿠팡 쉽먼트의 상품바코드 → 매입가. 매입가가 바뀌면 쿠팡 발주서(PO_FOR_CONFIRM…xlsx)를 올려 한 번에 업데이트하세요.",
        import: { label: "쿠팡 발주서(상품목록 시트의 F열 상품바코드 · Q열 매입가) — 처음 한 번은 기존 변환양식 엑셀(DB 시트)도 가능", sheet: ["상품목록", "DB"], merge: true, parse: parsePrices } },
      { ns: "settings", title: "[설정]기본값", fields: [{ l: "항목" }, { l: "값" }], seed: DEFAULTS,
        note: "이카운트 양식에 고정으로 들어가는 값입니다. 항목 이름은 그대로 두고 값만 수정하세요." },
    ],
    run({ rows, maps, date }) {
      const cols = rows.length ? Object.keys(rows[0]) : [];
      const f = n => cols.find(c => nrm(c).startsWith(nrm(n)));
      const c = { po: f("발주번호"), ctr: f("물류센터"), bc: f("상품바코드"), nm: f("상품이름"), qty: f("납품수량"), inv: f("송장번호") };
      if (!c.bc || !c.qty) throw new Error("쿠팡 쉽먼트 업로드 파일 형식이 아닙니다. ('상품바코드' · '납품수량' 열이 있는 상품목록 시트가 필요합니다)");
      const set = Object.fromEntries(DEFAULTS.map(([k, d]) => [k, s((maps.settings[k] || [])[0]) || d]));
      const errors = new Set(), notes = [], out = []; let sum = 0, vat = 0, qsum = 0, zero = 0, blank = 0;
      rows.forEach(r => {
        const bc = s(r[c.bc]), q = num(r[c.qty]);
        if (!bc && !Number.isFinite(q)) return;                             // 빈 줄
        if (!bc) { blank++; return; }
        if (!(q > 0)) { zero++; return; }                                   // 납품수량이 비었거나 0 → 제외
        const m = maps.prices[bc], price = m ? num(m[0]) : NaN;
        if (!Number.isFinite(price)) { errors.add(`${bc} · ${s(r[c.nm])}`); return; }
        const amt = q * price, P = SR(amt / 1.1);
        const row = new Array(19).fill(null);
        row[0] = date; row[2] = set.거래처코드; row[4] = set.담당자; row[5] = set.출하창고;
        row[10] = bc; row[12] = q; row[13] = price; row[15] = P; row[16] = amt - P;
        out.push(row); sum += amt; vat += amt - P; qsum += q;
      });
      if (blank) notes.push(`상품바코드가 비어 있는 행 ${blank}건은 제외했습니다.`);
      if (zero) notes.push(`납품수량이 비었거나 0이라 제외한 행 ${zero}건입니다. (쉽먼트 파일의 납품수량을 입력했는지 확인하세요)`);
      if (!out.length && !errors.size) notes.push("변환할 행이 없습니다.");
      const info = [`쉽먼트 ${out.length}행 · 총 수량 ${qsum.toLocaleString()}개 · 공급가액 ${(sum - vat).toLocaleString()}원 · 부가세 ${vat.toLocaleString()}원 · 합계 ${sum.toLocaleString()}원`];
      return { headers: H, out, errors: [...errors], notes, warns: [], info };
    },
  });
})();
