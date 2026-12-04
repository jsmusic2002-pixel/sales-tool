// =====================================================================
// 비밀번호가 걸린 엑셀(.xlsx) 풀기 — 브라우저 안에서만 처리 (서버 전송 없음)
//  - ECMA-376 Agile 암호화 (요즘 엑셀·대부분의 쇼핑몰 다운로드 파일, AES-256 / SHA-512)
//  - ECMA-376 Standard 암호화 (예전 엑셀 2007, LibreOffice 저장 파일, AES-128 / SHA-1)
//  - 비밀번호는 저장하지 않음 (호출할 때만 사용)
// 사용: if (OfficeCrypto.isEncrypted(buf)) buf = await OfficeCrypto.decrypt(buf, "비밀번호");
// 필요: XLSX(SheetJS) 의 XLSX.CFB, 브라우저 WebCrypto
// =====================================================================
(() => {
  const cat = (...a) => { const o = new Uint8Array(a.reduce((t, x) => t + x.length, 0)); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };
  const le32 = i => new Uint8Array([i & 255, (i >>> 8) & 255, (i >>> 16) & 255, (i >>> 24) & 255]);
  const u16 = s => { const b = new Uint8Array(s.length * 2); for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); b[2 * i] = c & 255; b[2 * i + 1] = c >> 8; } return b; };
  const b64 = s => Uint8Array.from(atob(String(s || "").trim()), c => c.charCodeAt(0));
  const fit = (b, n, pad) => { if (b.length >= n) return b.slice(0, n); const o = new Uint8Array(n).fill(pad); o.set(b); return o; };
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  const u64 = (b, o) => { const d = new DataView(b.buffer, b.byteOffset + o, 8); return d.getUint32(0, true) + d.getUint32(4, true) * 2 ** 32; };
  const HASH = { SHA1: "SHA-1", "SHA-1": "SHA-1", SHA256: "SHA-256", "SHA-256": "SHA-256", SHA384: "SHA-384", "SHA-384": "SHA-384", SHA512: "SHA-512", "SHA-512": "SHA-512" };
  const H = async (alg, data) => new Uint8Array(await crypto.subtle.digest(alg, data));
  const bytes = x => x instanceof Uint8Array ? x : x instanceof ArrayBuffer ? new Uint8Array(x) : Uint8Array.from(x || []);

  class PasswordError extends Error { constructor() { super("비밀번호가 맞지 않아요."); this.code = "WRONG_PASSWORD"; } }

  // AES-CBC 복호화 (패딩 없음). WebCrypto 는 PKCS7 패딩을 요구하므로,
  // 마지막 블록 뒤에 '복호화하면 16바이트 0x10 이 되는' 블록을 붙여서 정상 패딩처럼 만든 뒤 제거한다.
  const aesKey = raw => crypto.subtle.importKey("raw", raw, "AES-CBC", false, ["encrypt", "decrypt"]);
  async function cbc(key, iv, data) {
    if (!data.length) return new Uint8Array(0);
    if (data.length % 16) data = data.slice(0, data.length - (data.length % 16));
    const k = key instanceof CryptoKey ? key : await aesKey(key);
    const tail = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-CBC", iv: data.slice(-16) }, k, new Uint8Array(16).fill(16))).slice(0, 16);
    return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-CBC", iv }, k, cat(data, tail)));
  }
  // AES-ECB 복호화 = IV 0 으로 CBC 복호화 후, 각 블록에 섞인 앞 블록(암호문)을 다시 XOR 로 걷어냄
  async function ecb(key, data) {
    if (data.length % 16) data = data.slice(0, data.length - (data.length % 16));
    const p = await cbc(key, new Uint8Array(16), data);
    for (let i = 16; i < p.length; i++) p[i] ^= data[i - 16];
    return p;
  }

  // ---------- Agile (version 4.4) ----------
  async function agile(info, pkg, pw) {
    const doc = new DOMParser().parseFromString(new TextDecoder().decode(info.slice(8)).replace(/\0+$/, ""), "application/xml");
    const kd = doc.getElementsByTagNameNS("*", "keyData")[0], ek = doc.getElementsByTagNameNS("*", "encryptedKey")[0];
    if (!kd || !ek) throw new Error("암호화 정보를 읽지 못했어요 (지원하지 않는 형식).");
    const A = (el, n) => el.getAttribute(n);
    const alg = HASH[String(A(ek, "hashAlgorithm")).toUpperCase()], kalg = HASH[String(A(kd, "hashAlgorithm")).toUpperCase()];
    if (!alg || !kalg || A(ek, "cipherAlgorithm") !== "AES" || A(kd, "cipherAlgorithm") !== "AES") throw new Error("지원하지 않는 암호화 방식이에요.");
    const keyLen = +A(ek, "keyBits") / 8, salt = b64(A(ek, "saltValue")), spin = +A(ek, "spinCount"), hashSize = +A(ek, "hashSize");
    let h = await H(alg, cat(salt, u16(pw)));
    for (let i = 0; i < spin; i++) h = await H(alg, cat(le32(i), h));
    const derive = async blk => fit(await H(alg, cat(h, new Uint8Array(blk))), keyLen, 0x36);
    const iv = fit(salt, +A(ek, "blockSize"), 0x36);
    // 비밀번호 확인
    const vIn = await cbc(await derive([0xfe, 0xa7, 0xd2, 0x76, 0x3b, 0x4b, 0x9e, 0x79]), iv, b64(A(ek, "encryptedVerifierHashInput")));
    const vHash = await cbc(await derive([0xd7, 0xaa, 0x0f, 0x6d, 0x30, 0x61, 0x34, 0x4e]), iv, b64(A(ek, "encryptedVerifierHashValue")));
    const calc = await H(alg, vIn.slice(0, +A(ek, "saltSize") || 16));
    if (!same(calc.slice(0, hashSize), vHash.slice(0, hashSize))) throw new PasswordError();
    // 실제 문서 키
    const secret = (await cbc(await derive([0x14, 0x6e, 0x0b, 0xe7, 0xab, 0xac, 0xd0, 0xd6]), iv, b64(A(ek, "encryptedKeyValue")))).slice(0, +A(kd, "keyBits") / 8);
    const key = await aesKey(secret), kSalt = b64(A(kd, "saltValue")), bs = +A(kd, "blockSize");
    const size = u64(pkg, 0), data = pkg.slice(8), parts = [];
    for (let i = 0, off = 0; off < data.length; i++, off += 4096) {
      const segIv = fit(await H(kalg, cat(kSalt, le32(i))), bs, 0x36);
      parts.push(await cbc(key, segIv, data.slice(off, off + 4096)));
    }
    return cat(...parts).slice(0, size);
  }

  // ---------- Standard (version 3.2 / 4.2, AES) ----------
  async function standard(info, pkg, pw) {
    const dv = new DataView(info.buffer, info.byteOffset, info.byteLength);
    const hdrSize = dv.getUint32(8, true), hdr = 12;
    const algId = dv.getUint32(hdr + 8, true), keyBits = dv.getUint32(hdr + 16, true) || 128;
    if (![0x660E, 0x660F, 0x6610].includes(algId)) throw new Error("지원하지 않는 암호화 방식이에요 (RC4 등 예전 방식).");
    const v = hdr + hdrSize, saltSize = dv.getUint32(v, true);
    const salt = info.slice(v + 4, v + 4 + saltSize), encV = info.slice(v + 4 + saltSize, v + 20 + saltSize);
    const encVH = info.slice(v + 24 + saltSize, v + 24 + saltSize + 32);
    let h = await H("SHA-1", cat(salt, u16(pw)));
    for (let i = 0; i < 50000; i++) h = await H("SHA-1", cat(le32(i), h));
    const hf = await H("SHA-1", cat(h, le32(0)));
    const x = async c => { const b = new Uint8Array(64).fill(c); for (let i = 0; i < hf.length; i++) b[i] ^= hf[i]; return H("SHA-1", b); };
    const key = cat(await x(0x36), await x(0x5c)).slice(0, keyBits / 8);
    const verifier = await ecb(key, encV), vh = await ecb(key, encVH);
    if (!same((await H("SHA-1", verifier)).slice(0, 20), vh.slice(0, 20))) throw new PasswordError();
    return (await ecb(key, pkg.slice(8))).slice(0, u64(pkg, 0));
  }

  const streams = buf => {
    const u8 = bytes(buf);
    if (!(u8[0] === 0xD0 && u8[1] === 0xCF && u8[2] === 0x11 && u8[3] === 0xE0)) return null;   // 일반 xlsx(zip) 은 여기서 끝
    let cfb; try { cfb = XLSX.CFB.read(u8, { type: "array" }); } catch (e) { return null; }
    const info = XLSX.CFB.find(cfb, "EncryptionInfo"), pkg = XLSX.CFB.find(cfb, "EncryptedPackage");
    return info && pkg ? { info: bytes(info.content), pkg: bytes(pkg.content) } : null;
  };

  window.OfficeCrypto = {
    PasswordError,
    // 비밀번호가 걸린 xlsx 인지 (암호 안 걸린 .xls 도 같은 컨테이너지만 여기서는 false)
    isEncrypted: buf => !!streams(buf),
    // 복호화된 일반 xlsx(zip) ArrayBuffer 를 돌려줌
    async decrypt(buf, password) {
      const s = streams(buf);
      if (!s) return buf;
      if (!crypto?.subtle) throw new Error("이 브라우저에서는 비밀번호 파일을 열 수 없어요 (https 주소에서 열어 주세요).");
      const ver = new DataView(s.info.buffer, s.info.byteOffset, 4), major = ver.getUint16(0, true), minor = ver.getUint16(2, true);
      const out = major === 4 && minor === 4 ? await agile(s.info, s.pkg, String(password ?? ""))
        : (major === 3 || major === 4) && minor === 2 ? await standard(s.info, s.pkg, String(password ?? ""))
        : (() => { throw new Error(`지원하지 않는 암호화 버전이에요 (${major}.${minor}).`); })();
      if (!(out[0] === 0x50 && out[1] === 0x4B)) throw new PasswordError();   // zip(PK) 이 아니면 잘못 풀린 것
      return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength);
    },
  };
})();
