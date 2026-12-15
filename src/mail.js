// E-posta dosyalarından (Outlook .msg ve .eml) konu, gönderen, alıcı, tarih ve metni okur.
// Harici kütüphane kullanmaz; yalnızca tarayıcıda çalışır.

const dec = (enc, bytes) => { try { return new TextDecoder(enc).decode(bytes); } catch { return new TextDecoder('windows-1254').decode(bytes); } };
const CP = { 1254: 'windows-1254', 1252: 'windows-1252', 1250: 'windows-1250', 1251: 'windows-1251', 1253: 'windows-1253', 65001: 'utf-8', 28599: 'iso-8859-9', 28591: 'iso-8859-1', 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5', 20127: 'us-ascii' };
const clean = (s) => (s || '').replace(/\u0000+$/g, '').trim();

export function htmlToText(h) {
  const d = new DOMParser().parseFromString(String(h || '').replace(/<(br|\/p|\/div|\/tr|\/li|\/h\d)[^>]*>/gi, '$&\n'), 'text/html');
  d.querySelectorAll('style,script,head,title').forEach((x) => x.remove());
  return (d.body?.textContent || '').replace(/ /g, ' ').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

// ---- Outlook .msg (Compound File Binary) ----
export function parseMsg(buf) {
  const u8 = new Uint8Array(buf), dv = new DataView(buf);
  if (u8.length < 512 || dv.getUint32(0, true) !== 0xe011cfd0 || dv.getUint32(4, true) !== 0xe11ab1a1) throw new Error('Geçerli bir Outlook (.msg) dosyası değil.');
  const ss = 1 << dv.getUint16(0x1e, true), mss = 1 << dv.getUint16(0x20, true);
  const nFat = dv.getUint32(0x2c, true), dir0 = dv.getUint32(0x30, true), cutoff = dv.getUint32(0x38, true) || 4096;
  const mf0 = dv.getUint32(0x3c, true), difat0 = dv.getUint32(0x44, true);
  const END = 0xfffffffe, FREE = 0xffffffff, MAXS = Math.ceil(u8.length / ss) + 4;
  const off = (n) => (n + 1) * ss;
  const u32 = (o) => (o + 4 <= u8.length ? dv.getUint32(o, true) : END);
  // FAT sektör listesi (DIFAT)
  const fatSecs = [];
  for (let i = 0; i < 109 && fatSecs.length < nFat; i++) fatSecs.push(u32(0x4c + i * 4));
  for (let d = difat0, g = 0; d < END && fatSecs.length < nFat && g < MAXS; g++) {
    const per = ss / 4 - 1;
    for (let i = 0; i < per && fatSecs.length < nFat; i++) fatSecs.push(u32(off(d) + i * 4));
    d = u32(off(d) + per * 4);
  }
  const fat = [];
  fatSecs.forEach((s) => { for (let i = 0; i < ss / 4; i++) fat.push(u32(off(s) + i * 4)); });
  const chain = (start, tbl) => { const out = [], seen = new Set(); for (let s = start; s < END && s !== FREE && !seen.has(s) && out.length < MAXS * 8; s = tbl[s] ?? END) { seen.add(s); out.push(s); } return out; };
  const readChain = (start, size) => {
    const secs = chain(start, fat), out = new Uint8Array(Math.min(size ?? secs.length * ss, secs.length * ss));
    let p = 0; for (const s of secs) { if (p >= out.length) break; const o = off(s); const n = Math.min(ss, out.length - p); out.set(u8.subarray(o, o + n), p); p += n; }
    return out;
  };
  // dizin
  const dirBytes = readChain(dir0);
  const ents = [];
  for (let o = 0; o + 128 <= dirBytes.length; o += 128) {
    const dd = new DataView(dirBytes.buffer, dirBytes.byteOffset + o, 128);
    const nl = Math.min(dd.getUint16(0x40, true), 64);
    ents.push({ name: nl > 2 ? dec('utf-16le', dirBytes.subarray(o, o + nl - 2)) : '', type: dd.getUint8(0x42), l: dd.getUint32(0x44, true), r: dd.getUint32(0x48, true), c: dd.getUint32(0x4c, true), start: dd.getUint32(0x74, true), size: dd.getUint32(0x78, true) });
  }
  const root = ents[0];
  if (!root || root.type !== 5) throw new Error('Outlook dosyası okunamadı.');
  const mini = readChain(root.start, root.size);
  const minifat = []; const mfb = readChain(mf0);
  for (let i = 0; i + 4 <= mfb.length; i += 4) minifat.push(new DataView(mfb.buffer, mfb.byteOffset + i, 4).getUint32(0, true));
  const readStream = (e) => {
    if (e.size >= cutoff) return readChain(e.start, e.size);
    const secs = chain(e.start, minifat), out = new Uint8Array(Math.min(e.size, secs.length * mss)); let p = 0;
    for (const s of secs) { if (p >= out.length) break; const n = Math.min(mss, out.length - p); out.set(mini.subarray(s * mss, s * mss + n), p); p += n; }
    return out;
  };
  const kids = (idx) => { const out = [], st = [idx], seen = new Set(); while (st.length) { const i = st.pop(); if (i >= ents.length || seen.has(i) || seen.size > 4096) continue; seen.add(i); const e = ents[i]; out.push(e); st.push(e.l, e.r); } return out; };
  const top = kids(root.c);
  const byName = Object.fromEntries(top.map((e) => [e.name.toUpperCase(), e]));
  // özellikler (sayı ve tarih)
  const props = {};
  const pe = byName['__PROPERTIES_VERSION1.0'];
  if (pe) { const pb = readStream(pe), pd = new DataView(pb.buffer, pb.byteOffset, pb.byteLength); for (let o = 32; o + 16 <= pb.length; o += 16) { const tag = pd.getUint32(o, true), t = tag & 0xffff, id = tag >>> 16; if (t === 0x40) props[id] = pd.getUint32(o + 8, true) + pd.getUint32(o + 12, true) * 4294967296; else if (t === 0x3) props[id] = pd.getUint32(o + 8, true); } }
  const cp = CP[props[0x3ffd]] || CP[props[0x3fde]] || 'windows-1254';
  const str = (id) => {
    const h = id.toString(16).toUpperCase().padStart(4, '0');
    const w = byName[`__SUBSTG1.0_${h}001F`]; if (w) return clean(dec('utf-16le', readStream(w)));
    const a = byName[`__SUBSTG1.0_${h}001E`]; if (a) return clean(dec(cp, readStream(a)));
    return '';
  };
  const bin = (id) => { const e = byName[`__SUBSTG1.0_${id.toString(16).toUpperCase().padStart(4, '0')}0102`]; return e ? readStream(e) : null; };
  const ft = props[0x0039] || props[0x0e06] || props[0x3007];
  const date = ft ? new Date(ft / 10000 - 11644473600000) : null;
  const smtp = (v) => (v && /@/.test(v) && !/^\/o=/i.test(v) ? v : '');
  const fromName = str(0x0c1a) || str(0x0042), fromMail = smtp(str(0x5d01)) || smtp(str(0x0c1f)) || smtp(str(0x0065)) || smtp(str(0x5d02));
  let body = str(0x1000);
  if (!body) { const hb = bin(0x1013); const hs = hb ? dec(cp, hb) : str(0x1013); if (hs) body = htmlToText(hs); }
  const atts = top.filter((e) => /^__ATTACH_VERSION1\.0_/i.test(e.name)).length;
  return { subject: str(0x0037), from: fromName && fromMail && fromName !== fromMail ? `${fromName} <${fromMail}>` : fromName || fromMail, to: str(0x0e04), cc: str(0x0e03), date: date && !isNaN(date) && date.getFullYear() > 1990 ? date.toISOString() : null, body: (body || '').replace(/\r\n/g, '\n').trim(), attachments: atts };
}

// ---- .eml (MIME) ----
const raw8 = (s) => { if (!/[\x80-\xff]/.test(s)) return s; const b = Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff); try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return dec('windows-1254', b); } };
const rfc2047 = (s) => raw8(String(s || '')).replace(/\?=\s+=\?/g, '?==?').replace(/=\?([^?]+)\?([bBqQ])\?([^?]*)\?=/g, (_, cs, enc, txt) => {
  try {
    const bytes = /b/i.test(enc) ? Uint8Array.from(atob(txt), (c) => c.charCodeAt(0)) : qpBytes(txt.replace(/_/g, ' '));
    return dec(cs.toLowerCase(), bytes);
  } catch { return txt; }
});
function qpBytes(s) { const out = []; s = s.replace(/=\r?\n/g, ''); for (let i = 0; i < s.length; i++) { if (s[i] === '=' && /^[0-9A-F]{2}$/i.test(s.substr(i + 1, 2))) { out.push(parseInt(s.substr(i + 1, 2), 16)); i += 2; } else out.push(s.charCodeAt(i) & 0xff); } return new Uint8Array(out); }
function splitPart(raw) {
  const m = raw.match(/\r?\n\r?\n/); const hr = m ? raw.slice(0, m.index) : raw, body = m ? raw.slice(m.index + m[0].length) : '';
  const h = {}; hr.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/).forEach((l) => { const i = l.indexOf(':'); if (i > 0) { const k = l.slice(0, i).trim().toLowerCase(); if (!(k in h)) h[k] = l.slice(i + 1).trim(); } });
  return { h, body };
}
const param = (v, k) => { const m = String(v || '').match(new RegExp(`${k}\\s*=\\s*("([^"]*)"|[^;\\s]+)`, 'i')); return m ? (m[2] ?? m[1]) : ''; };
function partText(p) {
  const ct = (p.h['content-type'] || 'text/plain').toLowerCase(), cte = (p.h['content-transfer-encoding'] || '').toLowerCase(), cs = param(p.h['content-type'], 'charset') || 'utf-8';
  let bytes;
  if (cte === 'base64') { try { bytes = Uint8Array.from(atob(p.body.replace(/[^A-Za-z0-9+/=]/g, '')), (c) => c.charCodeAt(0)); } catch { bytes = new Uint8Array(); } }
  else if (cte === 'quoted-printable') bytes = qpBytes(p.body);
  else bytes = Uint8Array.from(p.body, (c) => c.charCodeAt(0) & 0xff);
  const t = dec(cs.toLowerCase(), bytes);
  return ct.startsWith('text/html') ? htmlToText(t) : t;
}
function findBody(p, depth = 0) {
  const ct = (p.h['content-type'] || 'text/plain').toLowerCase();
  if (ct.startsWith('multipart/') && depth < 8) {
    const b = param(p.h['content-type'], 'boundary'); if (!b) return { text: '', html: '', att: 0 };
    const parts = p.body.split('--' + b).slice(1).filter((x) => !x.startsWith('--')).map((x) => splitPart(x.replace(/^\r?\n/, '')));
    const r = { text: '', html: '', att: 0 };
    parts.forEach((x) => { const s = findBody(x, depth + 1); r.text ||= s.text; r.html ||= s.html; r.att += s.att; });
    return r;
  }
  const disp = (p.h['content-disposition'] || '').toLowerCase();
  if (disp.startsWith('attachment')) return { text: '', html: '', att: 1 };
  if (ct.startsWith('text/plain')) return { text: partText(p), html: '', att: 0 };
  if (ct.startsWith('text/html')) return { text: '', html: partText(p), att: 0 };
  return { text: '', html: '', att: ct.startsWith('message/') || ct.startsWith('application/') || ct.startsWith('image/') ? 1 : 0 };
}
export function parseEml(buf) {
  const u = new Uint8Array(buf); let raw = ''; for (let i = 0; i < u.length; i += 8192) raw += String.fromCharCode.apply(null, u.subarray(i, i + 8192));
  const p = splitPart(raw);
  if (!p.h.from && !p.h.subject) throw new Error('Geçerli bir e-posta (.eml) dosyası değil.');
  const b = findBody(p), d = p.h.date ? new Date(p.h.date) : null;
  return { subject: rfc2047(p.h.subject), from: rfc2047(p.h.from), to: rfc2047(p.h.to), cc: rfc2047(p.h.cc), date: d && !isNaN(d) ? d.toISOString() : null, body: (b.text || b.html || '').replace(/\r\n/g, '\n').trim(), attachments: b.att };
}

export async function parseMail(file) {
  const buf = await file.arrayBuffer(), n = file.name.toLowerCase();
  if (n.endsWith('.msg')) return parseMsg(buf);
  if (n.endsWith('.eml')) return parseEml(buf);
  return null;
}
