// Hafif .xlsx okuyucu (zip + XML). Dış kütüphane gerektirmez.
// readXlsx(ArrayBuffer) → [{ name, rows: [[hücre, ...], ...] }]

async function inflate(data) {
  const ds = new DecompressionStream('deflate-raw');
  const s = new Blob([data]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(s).arrayBuffer());
}

async function unzip(buf) {
  const u8 = new Uint8Array(buf), dv = new DataView(buf);
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 66000); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('Dosya .xlsx biçiminde değil (eski .xls ise Excel’de “.xlsx” olarak kaydedip tekrar yükleyin).');
  const n = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const files = {};
  const td = new TextDecoder();
  for (let k = 0; k < n; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
    const fnl = dv.getUint16(p + 28, true), exl = dv.getUint16(p + 30, true), cml = dv.getUint16(p + 32, true);
    const off = dv.getUint32(p + 42, true);
    const name = td.decode(u8.subarray(p + 46, p + 46 + fnl));
    const lfn = dv.getUint16(off + 26, true), lex = dv.getUint16(off + 28, true);
    const start = off + 30 + lfn + lex;
    files[name] = { method, data: u8.subarray(start, start + csize) };
    p += 46 + fnl + exl + cml;
  }
  return {
    has: (f) => !!files[f],
    async text(f) {
      const e = files[f]; if (!e) return null;
      const raw = e.method === 0 ? e.data : e.method === 8 ? await inflate(e.data) : null;
      if (!raw) throw new Error('Desteklenmeyen sıkıştırma.');
      return td.decode(raw);
    },
  };
}

const xml = (s) => new DOMParser().parseFromString(s, 'application/xml');
const kids = (el, tag) => Array.from(el.getElementsByTagName(tag));
const colIx = (ref) => { let n = 0; for (const ch of ref.replace(/\d+/g, '')) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; };

export async function readXlsx(buf) {
  const z = await unzip(buf);
  const wb = xml(await z.text('xl/workbook.xml'));
  const rels = xml((await z.text('xl/_rels/workbook.xml.rels')) || '<r/>');
  const relMap = {};
  kids(rels, 'Relationship').forEach((r) => (relMap[r.getAttribute('Id')] = r.getAttribute('Target')));
  const ssT = await z.text('xl/sharedStrings.xml');
  const ss = ssT ? kids(xml(ssT), 'si').map((si) => kids(si, 't').map((t) => t.textContent).join('')) : [];
  const out = [];
  for (const sh of kids(wb, 'sheet')) {
    const rid = sh.getAttribute('r:id') || sh.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
    let tgt = relMap[rid] || ''; tgt = tgt.replace(/^\/?xl\//, '').replace(/^\//, '');
    const path = 'xl/' + tgt;
    if (!z.has(path)) continue;
    const doc = xml(await z.text(path));
    const rows = [];
    for (const r of kids(doc, 'row')) {
      const ri = (+r.getAttribute('r') || rows.length + 1) - 1;
      const row = [];
      let ci = 0;
      for (const c of kids(r, 'c')) {
        const ref = c.getAttribute('r'); if (ref) ci = colIx(ref);
        const t = c.getAttribute('t'), v = c.getElementsByTagName('v')[0]?.textContent;
        let val = null;
        if (t === 's') val = v != null ? ss[+v] ?? '' : null;
        else if (t === 'inlineStr') val = kids(c, 't').map((x) => x.textContent).join('');
        else if (t === 'str' || t === 'e') val = v ?? null;
        else if (t === 'b') val = v === '1';
        else if (v != null && v !== '') val = Number(v);
        row[ci++] = val;
      }
      rows[ri] = row;
    }
    for (let i = 0; i < rows.length; i++) if (!rows[i]) rows[i] = [];
    out.push({ name: sh.getAttribute('name'), rows });
  }
  return out;
}

// Excel seri tarihini Date'e çevirir
export const xlDate = (v) => {
  if (v == null || v === '') return null;
  if (typeof v === 'number') { const d = new Date(Math.round((v - 25569) * 864e5)); return isNaN(d) ? null : d; }
  const m = String(v).trim().match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})/);
  if (m) return new Date(+m[3], +m[2] - 1, +m[1]);
  const d = new Date(v); return isNaN(d) ? null : d;
};
