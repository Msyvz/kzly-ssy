// Haftalık paydaş durum raporu — SMTP üzerinden gönderir.
// Gönderici ayarları günlük özetle aynıdır (app_settings 'email' + vault 'smtp_password').
// Zamanlama ve alıcılar app_settings 'weekly_report' içindedir (uygulamada Haftalık Durum > Ayarlar).
// Her şirkete ayrı rapor (kendi logosu ve projeleri) + Denge Grubu özeti (dört şirketin genel durumu) gönderilir.
import { createClient } from 'npm:@supabase/supabase-js@2';
import nodemailer from 'npm:nodemailer@6.9.16';

const SB_URL = Deno.env.get('SUPABASE_URL')!;
const SRK = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const admin = createClient(SB_URL, SRK, { auth: { persistSession: false } });
// deno-lint-ignore no-explicit-any
let C: any = {};
// deno-lint-ignore no-explicit-any
let W: any = {};
// deno-lint-ignore no-explicit-any
let COS: any[] = [];
let GUSER = '', GPASS = '', APP_URL = '', FROM_NAME = '', SHOST = 'smtp.gmail.com', SPORT = 465;
async function loadCfg() {
  const { data } = await admin.rpc('email_config');
  C = data || {};
  const sm = C.smtp || {};
  GUSER = sm.user || Deno.env.get('GMAIL_USER') || '';
  GPASS = String(C.smtp_pass || Deno.env.get('GMAIL_APP_PASSWORD') || '').replace(/\s+/g, '');
  SHOST = sm.host || 'smtp.gmail.com';
  SPORT = Number(sm.port) || 465;
  APP_URL = String(C.app_url || Deno.env.get('APP_URL') || 'https://msyvz.github.io/kzly-ssy/').replace(/#.*$/, '');
  FROM_NAME = sm.from_name || Deno.env.get('MAIL_FROM_NAME') || 'Kızılay Lojistik SSY';
  const { data: w } = await admin.from('app_settings').select('value').eq('key', 'weekly_report').maybeSingle();
  W = { enabled: false, day: 5, hour: 16, companies: {}, group: { enabled: true }, ...(w?.value || {}) };
  const { data: cs } = await admin.from('companies').select('id,name,ref_prefix').eq('is_active', true).order('sort').order('created_at');
  COS = cs || [];
}
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-key',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } });
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const nl = (s: unknown) => esc(s).replace(/\n/g, '<br>');
const configured = () => !!(GUSER && GPASS);
const trNow = () => {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Istanbul', weekday: 'short', hour: '2-digit', hour12: false }).formatToParts(new Date());
  const wd = p.find((x) => x.type === 'weekday')!.value;
  return { dow: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(wd) + 1, hour: Number(p.find((x) => x.type === 'hour')!.value) % 24 };
};
const tl = (v: number) => (v >= 1e6 ? (v / 1e6).toLocaleString('tr-TR', { maximumFractionDigits: 1 }) + ' milyon ₺' : Math.round(v).toLocaleString('tr-TR') + ' ₺');
const fD = (d?: string | null) => (d ? d.slice(0, 10).split('-').reverse().join('.') : '—');

// deno-lint-ignore no-explicit-any
type P = any;
const SHORT: Record<string, string> = { SSY: 'Lojistik', ICE: 'İçecek', BAR: 'Barınma', KSU: 'Kaynak Suları' };
const coById = (id?: string | null) => COS.find((c: P) => c.id === id);
const coShort = (c: P) => (c ? SHORT[c.ref_prefix] || c.name : '');
const logoUrl = (c: P) => `${APP_URL}mail/logo-${String(c?.ref_prefix || 'SSY').toLowerCase()}.png`;
const scopeCfg = (cid: string | null) => (cid ? { enabled: true, ...((W.companies || {})[cid] || {}) } : { enabled: true, ...(W.group || {}) });
const RAG: Record<string, { c: string; bg: string; t: string }> = {
  kirmizi: { c: '#C8102E', bg: '#FDECEE', t: 'Kırmızı' },
  sari: { c: '#C98A00', bg: '#FFF6DD', t: 'Sarı' },
  yesil: { c: '#1E8E4E', bg: '#E7F6EE', t: 'Yeşil' },
};
const ragOf = (p: P) => (p.manual?.rag || p.auto_rag) as string;
const ST: Record<string, string> = { planlama: 'Planlamada', bekliyor: 'Beklemede', yapilacak: 'Yapılacak', devam: 'Devam ediyor', test: 'Test', tamamlandi: 'Tamamlandı', iptal: 'İptal' };

// eksik bilgi bölümü (ana sayfadaki "Eksik Bilgiler" kartıyla aynı kontroller)
function missingH(M: P) {
  const gs: P[] = (M || []).filter((g: P) => g.n > 0);
  const n = gs.reduce((a: number, g: P) => a + Number(g.n), 0);
  if (!n) return `<tr><td style="padding:10px 22px 6px;font:13px Arial,sans-serif;color:#1E8E4E"><b>Eksik bilgi yok.</b> Bitiş tarihi, proje ekibi, bütçe, masraf yeri ve sözleşme bilgileri tamam.</td></tr>`;
  const ex = (g: P, x: P) => (x.extra ? (g.k === 'cc' ? tl(Number(x.extra)) : esc(x.extra)) : '');
  const grp = (g: P) => `<tr><td style="padding:10px 12px;background:#FFF8E6;border-radius:8px;font:13px Arial,sans-serif;color:#1A1F2B">
      <b style="color:#9A6A00">${esc(g.t)}</b> <span style="background:#fff;color:#9A6A00;border-radius:10px;padding:1px 8px;font:700 11px Arial,sans-serif">${g.n}</span>
      ${(g.items || []).map((x: P) => `<div style="margin-top:4px;font-size:12px"><a href="${esc(APP_URL)}${esc(x.href || (x.no ? '#/kayit/' + x.no : '#/'))}" style="color:#C8102E;text-decoration:none;font-weight:700">${esc(x.code)}</a> ${esc(x.title)}${ex(g, x) ? ` <span style="color:#8A91A0">· ${ex(g, x)}</span>` : ''}</div>`).join('')}
      ${g.n > (g.items || []).length ? `<div style="margin-top:4px;font-size:12px;color:#8A91A0">ve ${g.n - (g.items || []).length} kayıt daha</div>` : ''}
    </td></tr><tr><td style="height:6px"></td></tr>`;
  return `<tr><td style="padding:12px 22px 4px">
    <div style="font:700 14px Arial,sans-serif;color:#0B084B;margin-bottom:4px">Eksik Bilgiler <span style="font-weight:400;color:#8A91A0;font-size:12px">· toplam ${n}</span></div>
    <div style="font:12px Arial,sans-serif;color:#5B6472;margin-bottom:8px">Raporun doğru hesaplanması için tamamlanması gereken bilgiler. Tümü uygulamada Ana Sayfa → Eksik Bilgiler kartında.</div>
    <table width="100%" cellpadding="0" cellspacing="0">${gs.map(grp).join('')}</table></td></tr>`;
}
function render(R: P, name?: string | null, co?: P) {
  const ps: P[] = R.projects || [];
  const cnt = { kirmizi: 0, sari: 0, yesil: 0 } as Record<string, number>;
  ps.forEach((p) => { if (p.status !== 'tamamlandi') cnt[ragOf(p)]++; });
  const done = ps.filter((p) => p.status === 'tamamlandi').length;
  const pill = (k: string, n: number) => `<td style="padding:10px;background:${RAG[k].bg};border-radius:8px;text-align:center;font:12px Arial,sans-serif;color:${RAG[k].c}"><div style="font:700 22px Arial,sans-serif">${n}</div>${RAG[k].t}</td><td style="width:8px"></td>`;
  const order = { kirmizi: 0, sari: 1, yesil: 2 } as Record<string, number>;
  const sorted = [...ps].sort((a, b) => (a.status === 'tamamlandi' ? 1 : 0) - (b.status === 'tamamlandi' ? 1 : 0) || order[ragOf(a)] - order[ragOf(b)] || String(a.code).localeCompare(String(b.code)));
  const sec = (t: string, v: string) => (v ? `<div style="margin-top:6px"><b style="color:#0B084B">${t}:</b> ${v}</div>` : '');
  const cards = sorted.map((p) => {
    const k = ragOf(p), m = p.manual || {}, n = p.n || {};
    const prog = m.progress ?? p.progress;
    const doneTxt = m.done_text ? nl(m.done_text) : (p.closed_week || []).map(esc).join(' · ');
    const nextTxt = m.next_text ? nl(m.next_text) : (p.upcoming || []).map((u: P) => `${esc(u.t)} (${fD(u.d)})`).join(' · ') || esc(p.next_action || '');
    const issues = m.issues_text ? nl(m.issues_text) : (p.reasons || []).map(esc).join(' · ');
    const trend = p.prev_rag && p.prev_rag !== k ? ` <span style="color:#8A91A0;font-weight:400">(geçen hafta ${RAG[p.prev_rag].t.toLowerCase()})</span>` : '';
    return `<tr><td style="padding:12px 14px;border-left:4px solid ${RAG[k].c};background:#F7F8FA;font:13px Arial,sans-serif;color:#1A1F2B">
      <table width="100%" cellpadding="0" cellspacing="0"><tr>
        <td style="font:700 14px Arial,sans-serif"><a href="${esc(APP_URL)}#/kayit/${esc(p.no)}" style="color:#0B084B;text-decoration:none">${esc(p.code)} · ${esc(p.title)}</a></td>
        <td align="right" style="white-space:nowrap"><span style="background:${RAG[k].bg};color:${RAG[k].c};padding:3px 9px;border-radius:10px;font:700 11px Arial,sans-serif">${p.status === 'tamamlandi' ? 'TAMAMLANDI' : RAG[k].t.toUpperCase()}</span>${trend}</td></tr></table>
      <div style="color:#5B6472;font-size:12px;margin-top:3px">${esc(p.owner || '—')} · ${esc(ST[p.status] || p.status)} · ${p.status === 'planlama' && p.est_start ? '~' + fD(p.est_start) : fD(p.start)} → ${p.due ? fD(p.due) : p.est_due ? '~' + fD(p.est_due) + ' (tahmini)' : '—'}${prog != null ? ` · İlerleme <b>%${prog}</b>` : ''}</div>
      ${prog != null ? `<div style="background:#E3E6EC;height:6px;border-radius:3px;margin-top:6px"><div style="background:${RAG[k].c};width:${Math.max(2, Math.min(100, prog))}%;height:6px;border-radius:3px"></div></div>` : ''}
      ${(() => { const b = Number(p.budget) || 0, r = Number(p.cost?.real) || 0, pl = Number(p.cost?.plan) || 0; if (!b && !r && !pl) return ''; const pc = b ? Math.round((r / b) * 100) : null; return `<div style="color:#5B6472;font-size:12px;margin-top:6px">Harcanan <b style="color:#1A1F2B">${tl(r)}</b>${b ? ` / Bütçe <b style="color:#1A1F2B">${tl(b)}</b> <b style="color:${pc! > 100 ? '#C8102E' : pc! >= 80 ? '#C98A00' : '#1E8E4E'}">(%${pc})</b>` : ' · bütçe girilmedi'}${pl ? ` · planlanan ${tl(pl)}` : ''}</div>`; })()}
      ${m.summary ? `<div style="margin-top:8px">${nl(m.summary)}</div>` : ''}
      ${sec('Bu hafta', doneTxt)}${sec('Önümüzdeki hafta', nextTxt)}${sec('Sorun / risk', issues)}
      <div style="color:#8A91A0;font-size:11px;margin-top:6px">Açık aksiyon ${n.acts_open || 0} · geciken ${n.acts_late || 0} · bu hafta kapanan ${n.acts_closed_week || 0} · açık risk ${n.risks_open || 0}${m.rag ? '' : ' · durum otomatik hesaplandı'}</div>
    </td></tr><tr><td style="height:8px"></td></tr>`;
  }).join('');
  return `<!doctype html><html><body style="margin:0;background:#EEF0F4;padding:20px 10px">
  <table width="100%" cellpadding="0" cellspacing="0" style="max-width:680px;margin:0 auto;background:#fff;border-radius:10px;overflow:hidden">
    <tr><td style="background:#fff;border-bottom:3px solid #E01A22;padding:14px 22px"><table width="100%" cellpadding="0" cellspacing="0"><tr>
      <td><img src="${esc(logoUrl(co))}" alt="${esc(co?.name || 'Türk Kızılay')}" height="34" style="height:34px;display:block;border:0"></td>
      <td align="right" style="font:700 14px Arial,sans-serif;color:#0B084B">Haftalık Proje Durum Raporu<div style="font:12px Arial,sans-serif;color:#8A91A0;margin-top:2px">${esc(co?.name || '')}</div></td></tr></table></td></tr>
    <tr><td style="padding:18px 22px 4px;font:12px Arial,sans-serif;color:#8A91A0">${fD(R.week_start)} – ${fD(R.week_end)} haftası</td></tr>
    <tr><td style="padding:6px 22px 4px">
      ${name ? `<p style="font:14px Arial,sans-serif;color:#1A1F2B;margin:0 0 10px">Merhaba ${esc(String(name).split(' ')[0])},</p>` : ''}
      <p style="font:14px Arial,sans-serif;color:#5B6472;margin:0 0 12px">Devam eden <b>${ps.length - done}</b> projenin bu haftaki durumu aşağıdadır${done ? `; <b>${done}</b> proje bu hafta tamamlandı` : ''}.</p>
      <table cellpadding="0" cellspacing="0" width="100%"><tr>${pill('kirmizi', cnt.kirmizi)}${pill('sari', cnt.sari)}${pill('yesil', cnt.yesil)}</tr></table>
    </td></tr>
    <tr><td style="padding:14px 22px 6px"><table width="100%" cellpadding="0" cellspacing="0">${cards || '<tr><td style="font:13px Arial,sans-serif;color:#5B6472">Bu hafta raporlanacak proje yok.</td></tr>'}</table></td></tr>
    ${missingH(R.missing)}
    <tr><td style="padding:6px 22px 20px"><a href="${esc(APP_URL)}#/haftalik" style="background:#E01A22;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;font:700 13px Arial,sans-serif;display:inline-block">Raporu Uygulamada Aç</a></td></tr>
    <tr><td style="padding:14px 22px;background:#F7F8FA;font:11px Arial,sans-serif;color:#8A91A0">Kırmızı: blokaj, bitiş tarihi geçmesi, bütçe aşımı, kritik risk veya 3+ geciken aksiyon. Sarı: bitişe az kalması, geciken aksiyon, yüksek risk, bütçenin %80'inin kullanılması, dış taraf beklemesi. Proje sorumlusu durumu elle de belirleyebilir.</td></tr>
  </table></body></html>`;
}
const text = (R: P) => (R.projects || []).map((p: P) => `[${RAG[ragOf(p)].t}] ${p.code} ${p.title}${p.manual?.summary ? ' — ' + p.manual.summary : ''}`).join('\n')
  + ((R.missing || []).length ? '\n\nEksik Bilgiler:\n' + (R.missing || []).map((g: P) => `- ${g.t}: ${g.n}`).join('\n') : '');
const subject = (R: P, co?: P) => `${co ? coShort(co) : 'SSY'} haftalık proje durumu · ${fD(R.week_start)}–${fD(R.week_end)}`;

// deno-lint-ignore no-explicit-any
let tx: any = null, txKey = '';
const transport = () => { const k = [SHOST, SPORT, GUSER, GPASS].join('|'); if (!tx || k !== txKey) { txKey = k; tx = nodemailer.createTransport({ host: SHOST, port: SPORT, secure: SPORT === 465, auth: { user: GUSER, pass: GPASS } }); } return tx; };
async function log(user_id: string | null, kind: string, item_count: number, status: string, error?: string, company_id?: string | null) {
  await admin.from('email_log').insert({ user_id, kind, item_count, status, error: error ? error.slice(0, 500) : null, company_id: company_id || null });
}
async function report(week: string | null | undefined, cid: string) {
  const { data, error } = await admin.rpc('weekly_report', { p_week: week || null, p_company: cid });
  if (error) throw error;
  const { data: mi } = await admin.rpc('missing_info', { p_limit: 5, p_company: cid });
  return { ...(data as P), missing: mi || [] } as P;
}

// ---------------------------------------------------------------- Denge Grubu özeti (dört şirket)
const trToday = () => new Date(new Date().toLocaleString('en-US', { timeZone: 'Europe/Istanbul' }));
const KIND3 = (k?: string) => (k === 'donanim' ? 'D' : k === 'lisans' ? 'L' : 'G');
const COST_GRP = (c: string) => (['donanim', 'cihaz', 'kira'].includes(c) ? 'D' : ['lisans', 'bakim'].includes(c) ? 'L' : ['gelistirme', 'danismanlik'].includes(c) ? 'G' : 'O');
const OPEN = (w: P) => !['tamamlandi', 'iptal'].includes(w.status);
const LV = (s: number) => (s >= 15 ? ['Kritik', '#C8102E', '#FDECEE'] : s >= 10 ? ['Yüksek', '#D9640F', '#FFF1E6'] : s >= 5 ? ['Orta', '#C98A00', '#FFF6DD'] : ['Düşük', '#1E8E4E', '#E7F6EE']);
async function groupReport(week?: string | null) {
  const t = trToday(), q = Math.floor(t.getMonth() / 3), y = t.getFullYear();
  const ps = `${y}-${String(q * 3 + 1).padStart(2, '0')}-01`, pe = q === 3 ? `${y + 1}-01-01` : `${y}-${String(q * 3 + 4).padStart(2, '0')}-01`;
  const label = `${y} · ${q + 1}. çeyrek (${['Oca–Mar', 'Nis–Haz', 'Tem–Eyl', 'Eki–Ara'][q]})`;
  const all = async (q: P) => { const { data, error } = await q; if (error) throw error; return data || []; };
  const [wi, crs, rk, cost, itf, prof, wr] = await Promise.all([
    all(admin.from('work_items').select('id,item_no,ref_code,title,company_id,parent_id,item_type,status,due_date').eq('is_deleted', false).eq('is_draft', false)),
    all(admin.from('change_requests').select('work_item_id,request_kind')),
    all(admin.from('risks').select('id,ref_code,work_item_id,title,description,score,owner_id,mitigation,status,review_date,company_id').eq('is_draft', false).in('status', ['acik', 'izleniyor'])),
    all(admin.from('cost_report').select('company_id,category,allocated_try').eq('is_draft', false).eq('phase', 'gerceklesen').gte('cost_date', ps).lt('cost_date', pe)),
    all(admin.from('itf_periods').select('company_id,invoice_total').gte('period', ps).lt('period', pe)),
    all(admin.from('profiles').select('id,full_name,email')),
    admin.rpc('weekly_report', { p_week: week || null, p_company: null }).then((r: P) => { if (r.error) throw r.error; return r.data; }),
  ]);
  const byId: Record<string, P> = Object.fromEntries(wi.map((w: P) => [w.id, w])), kind: Record<string, string> = Object.fromEntries(crs.map((c: P) => [c.work_item_id, c.request_kind]));
  const pn: Record<string, string> = Object.fromEntries(prof.map((p: P) => [p.id, p.full_name || p.email]));
  const root = (w: P) => { let x = w, n = 0; while (x?.parent_id && byId[x.parent_id] && n++ < 20) x = byId[x.parent_id]; return x; };
  const risks = rk.map((r: P) => { const w = r.work_item_id && byId[r.work_item_id], top = w && root(w); return { ...r, w, top: top && ['proje', 'cr'].includes(top.item_type) ? top : null }; })
    .filter((r: P) => !r.top || OPEN(r.top)).sort((a: P, b: P) => b.score - a.score);
  const projs = (wr?.projects || []) as P[];
  const M = (cid: string | null) => {
    const f = (a: P[]) => (cid ? a.filter((x) => x.company_id === cid) : a);
    const w = f(wi), pr = w.filter((x: P) => x.item_type === 'proje' && !x.parent_id), tq = w.filter((x: P) => x.item_type === 'cr');
    const kc = (L: P[]) => { const o: Record<string, number> = { D: 0, L: 0, G: 0 }; L.forEach((x) => o[KIND3(kind[x.id])]++); return o; };
    const cg: Record<string, number> = { D: 0, L: 0, G: 0, O: 0 }; f(cost).forEach((x: P) => (cg[COST_GRP(x.category)] += Number(x.allocated_try || 0)));
    const rl = f(risks).filter((x: P) => x.top), ids = new Set(rl.map((x: P) => x.top.id));
    const rag: Record<string, number> = { kirmizi: 0, sari: 0, yesil: 0 }; f(projs).filter((p: P) => p.status !== 'tamamlandi').forEach((p: P) => rag[ragOf(p)]++);
    return {
      pOpen: pr.filter(OPEN).length, pClosed: pr.filter((x: P) => !OPEN(x)).length,
      tOpen: kc(tq.filter(OPEN)), tClosed: kc(tq.filter((x: P) => !OPEN(x))), tOpenN: tq.filter(OPEN).length, tClosedN: tq.filter((x: P) => !OPEN(x)).length,
      it: f(itf).reduce((s: number, x: P) => s + Number(x.invoice_total || 0), 0), cost: cg, costT: cg.D + cg.L + cg.G + cg.O,
      riskyP: [...ids].filter((id) => byId[id as string].item_type === 'proje').length, riskyT: [...ids].filter((id) => byId[id as string].item_type === 'cr').length,
      rOpen: f(risks).length, rCrit: f(risks).filter((x: P) => x.score >= 15).length, rag,
    };
  };
  const att = projs.filter((p: P) => p.status !== 'tamamlandi' && ragOf(p) !== 'yesil').sort((a: P, b: P) => (ragOf(a) === 'kirmizi' ? 0 : 1) - (ragOf(b) === 'kirmizi' ? 0 : 1));
  return { week_start: wr?.week_start, week_end: wr?.week_end, label, T: M(null), per: COS.map((c: P) => ({ c, m: M(c.id) })), risks, att, pn };
}
const tlk = (v: number) => (v ? (v >= 1e6 ? (v / 1e6).toLocaleString('tr-TR', { maximumFractionDigits: 1 }) + ' mn ₺' : v >= 1e4 ? Math.round(v / 1e3).toLocaleString('tr-TR') + ' bin ₺' : Math.round(v).toLocaleString('tr-TR') + ' ₺') : '—');
function renderGroup(G: P, name?: string | null) {
  const T = G.T, F = 'font:12px Arial,sans-serif;color:#1A1F2B';
  const th = (t: string, al = 'right') => `<th style="padding:6px 6px;background:#0B084B;color:#fff;font:700 11px Arial,sans-serif;text-align:${al}">${t}</th>`;
  const td = (v: unknown, o: { b?: boolean; al?: string; red?: boolean; bg?: string } = {}) => `<td style="padding:6px 6px;border-bottom:1px solid #E3E6EC;${F};text-align:${o.al || 'right'};${o.b ? 'font-weight:700;' : ''}${o.red ? 'color:#C8102E;font-weight:700;' : ''}${o.bg ? 'background:' + o.bg + ';' : ''}">${v}</td>`;
  const kdl = (o: P, n: number) => `${n}<div style="font-size:10px;color:#8A91A0">D ${o.D} · L ${o.L} · G ${o.G}</div>`;
  const kpi = (v: string, l: string, sub: string, red = false) => `<td style="padding:10px;background:#F3F4F7;border-radius:8px;vertical-align:top;width:25%"><div style="font:700 20px Arial,sans-serif;color:${red ? '#C8102E' : '#0B084B'}">${v}</div><div style="font:700 11px Arial,sans-serif;color:#1A1F2B;margin-top:2px">${l}</div><div style="font:11px Arial,sans-serif;color:#5B6472;margin-top:2px">${sub}</div></td><td style="width:6px"></td>`;
  const sec = (t: string, sub = '') => `<tr><td style="padding:18px 22px 6px;font:700 14px Arial,sans-serif;color:#0B084B">${t}${sub ? ` <span style="font-weight:400;color:#8A91A0;font-size:12px">· ${sub}</span>` : ''}</td></tr>`;
  const row = (l: string, m: P, tot = false) => `<tr>${td(l, { al: 'left', b: tot, bg: tot ? '#F3F4F7' : '' })}${td(`${m.pOpen} / ${m.pClosed}`, { b: tot, bg: tot ? '#F3F4F7' : '' })}${td(kdl(m.tOpen, m.tOpenN), { b: tot, bg: tot ? '#F3F4F7' : '' })}${td(kdl(m.tClosed, m.tClosedN), { b: tot, bg: tot ? '#F3F4F7' : '' })}${td(`${m.riskyP} / ${m.riskyT}`, { red: m.riskyP + m.riskyT > 0, bg: tot ? '#F3F4F7' : '' })}${td(`<span style="color:#C8102E">${m.rag.kirmizi}</span> · <span style="color:#C98A00">${m.rag.sari}</span> · <span style="color:#1E8E4E">${m.rag.yesil}</span>`, { bg: tot ? '#F3F4F7' : '' })}</tr>`;
  const ptab = `<table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse"><tr>${th('Şirket', 'left')}${th('Proje açık / kapalı')}${th('Açık talep')}${th('Kapalı talep')}${th('Riskli proje / talep')}${th('Kırmızı · sarı · yeşil')}</tr>
    ${G.per.map((x: P) => row(esc(coShort(x.c)), x.m)).join('')}${row('Grup toplamı', T, true)}</table>
    <div style="font:11px Arial,sans-serif;color:#8A91A0;margin-top:4px">D: donanım · L: lisans · G: geliştirme talepleri</div>`;
  const crow = (l: string, m: P, tot = false) => { const bg = tot ? '#F3F4F7' : ''; return `<tr>${td(l, { al: 'left', b: tot, bg })}${td(tlk(m.it), { bg })}${td(tlk(m.cost.D), { bg })}${td(tlk(m.cost.L), { bg })}${td(tlk(m.cost.G), { bg })}${td(tlk(m.costT + m.it), { b: true, bg })}</tr>`; };
  const ctab = `<table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse"><tr>${th('Şirket', 'left')}${th('IT faturası')}${th('Donanım')}${th('Lisans')}${th('Geliştirme')}${th('Toplam')}</tr>
    ${G.per.map((x: P) => crow(esc(coShort(x.c)), x.m)).join('')}${crow('Grup toplamı', T, true)}</table>`;
  const rs = G.risks.slice(0, 12);
  const rlist = rs.length ? rs.map((r: P) => { const w = r.top || r.w, [lv, c, bg] = LV(r.score); return `<tr><td style="padding:10px 12px;border-left:4px solid ${c};background:#F7F8FA;font:13px Arial,sans-serif;color:#1A1F2B">
      <table width="100%" cellpadding="0" cellspacing="0"><tr><td style="font:700 13px Arial,sans-serif"><span style="background:#EEF0F4;color:#5B6472;border-radius:4px;padding:1px 6px;font:700 10px Arial,sans-serif">${esc(coShort(coById(r.company_id)))}</span> ${esc(r.ref_code || '')} · ${esc(r.title)}</td>
      <td align="right" style="white-space:nowrap"><span style="background:${bg};color:${c};padding:3px 9px;border-radius:10px;font:700 11px Arial,sans-serif">${r.score} · ${lv}</span></td></tr></table>
      ${w ? `<div style="font-size:12px;color:#5B6472;margin-top:3px"><a href="${esc(APP_URL)}#/kayit/${esc(w.item_no)}" style="color:#C8102E;text-decoration:none;font-weight:700">${esc(w.ref_code)}</a> ${esc(w.title)}</div>` : ''}
      ${r.description ? `<div style="font-size:12px;margin-top:5px">${nl(r.description)}</div>` : ''}
      <div style="font-size:12px;margin-top:5px"><b style="color:#0B084B">Önlem:</b> ${r.mitigation ? nl(r.mitigation) : '<span style="color:#C8102E">girilmedi</span>'}</div>
      <div style="font-size:11px;color:#8A91A0;margin-top:5px">Sorumlu: ${esc(r.owner_id ? G.pn[r.owner_id] || '—' : 'atanmadı')} · Gözden geçirme ${fD(r.review_date)}</div></td></tr><tr><td style="height:6px"></td></tr>`; }).join('')
    : `<tr><td style="${F};color:#1E8E4E"><b>Açık riski olan proje ya da talep yok.</b></td></tr>`;
  const attl = G.att.length ? G.att.slice(0, 10).map((p: P) => `<tr><td style="padding:7px 0;border-bottom:1px solid #E3E6EC;${F}"><span style="color:${RAG[ragOf(p)].c};font-size:14px">●</span> <span style="background:#EEF0F4;color:#5B6472;border-radius:4px;padding:1px 6px;font:700 10px Arial,sans-serif">${esc(coShort(coById(p.company_id)))}</span> <a href="${esc(APP_URL)}#/kayit/${esc(p.no)}" style="color:#0B084B;text-decoration:none;font-weight:700">${esc(p.code)}</a> ${esc(p.title)}<div style="font-size:11px;color:#8A91A0;margin-left:16px">${esc((p.reasons || []).slice(0, 2).join(' · '))}</div></td></tr>`).join('')
    : `<tr><td style="${F};color:#1E8E4E"><b>Kırmızı ya da sarı durumda proje yok.</b></td></tr>`;
  const logos = COS.map((c: P) => `<td align="center" style="padding:0 6px"><img src="${esc(logoUrl(c))}" alt="${esc(c.name)}" height="22" style="height:22px;border:0"></td>`).join('');
  return `<!doctype html><html><body style="margin:0;background:#EEF0F4;padding:20px 10px">
  <table width="100%" cellpadding="0" cellspacing="0" style="max-width:700px;margin:0 auto;background:#fff;border-radius:10px;overflow:hidden">
    <tr><td style="background:#0B084B;border-bottom:3px solid #E01A22;padding:16px 22px;font:700 16px Arial,sans-serif;color:#fff">Denge Grubu · <span style="font-weight:400">Haftalık Grup Özeti</span></td></tr>
    <tr><td style="padding:12px 16px;background:#fff;border-bottom:1px solid #E3E6EC"><table cellpadding="0" cellspacing="0" align="center"><tr>${logos}</tr></table></td></tr>
    <tr><td style="padding:16px 22px 4px;font:12px Arial,sans-serif;color:#8A91A0">${fD(G.week_start)} – ${fD(G.week_end)} haftası · maliyetler ${esc(G.label)}</td></tr>
    <tr><td style="padding:6px 22px 4px">
      ${name ? `<p style="font:14px Arial,sans-serif;color:#1A1F2B;margin:0 0 10px">Merhaba ${esc(String(name).split(' ')[0])},</p>` : ''}
      <p style="font:14px Arial,sans-serif;color:#5B6472;margin:0 0 12px">Dört şirketin projeleri, talepleri, maliyetleri ve riskli kayıtları aşağıda özetlenmiştir.</p>
      <table cellpadding="0" cellspacing="0" width="100%"><tr>${kpi(`${T.pOpen} / ${T.pClosed}`, 'Açık / kapalı proje', `${T.rag.kirmizi} kırmızı · ${T.rag.sari} sarı · ${T.rag.yesil} yeşil`)}${kpi(`${T.tOpenN} / ${T.tClosedN}`, 'Açık / kapalı talep', `Açık: ${T.tOpen.D} donanım · ${T.tOpen.L} lisans · ${T.tOpen.G} geliştirme`)}${kpi(`${T.riskyP} / ${T.riskyT}`, 'Riskli proje / talep', `${T.rOpen} açık risk · ${T.rCrit} kritik`, T.riskyP + T.riskyT > 0)}${kpi(tlk(T.costT + T.it), 'Dönem IT faturası + maliyet', esc(G.label))}</tr></table>
    </td></tr>
    ${sec('Proje ve Talep Durumu', 'bugünkü durum')}<tr><td style="padding:0 22px">${ptab}</td></tr>
    ${sec('Dönem Maliyetleri', esc(G.label))}<tr><td style="padding:0 22px">${ctab}<div style="font:11px Arial,sans-serif;color:#8A91A0;margin-top:4px">Gerçekleşen maliyetler. Toplam = IT faturası + donanım + lisans + geliştirme.</div></td></tr>
    ${sec('Riskli Projeler ve Talepler', `${G.risks.length} açık risk${G.risks.length > rs.length ? `, en yüksek ${rs.length} tanesi` : ''}`)}<tr><td style="padding:0 22px"><table width="100%" cellpadding="0" cellspacing="0">${rlist}</table></td></tr>
    ${sec('Dikkat Gerektiren Projeler', `${G.att.length} proje`)}<tr><td style="padding:0 22px"><table width="100%" cellpadding="0" cellspacing="0">${attl}</table></td></tr>
    <tr><td style="padding:18px 22px 20px"><a href="${esc(APP_URL)}#/grup" style="background:#E01A22;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;font:700 13px Arial,sans-serif;display:inline-block">Denge Grubu Panelini Aç</a></td></tr>
    <tr><td style="padding:14px 22px;background:#F7F8FA;font:11px Arial,sans-serif;color:#8A91A0">Riskli kayıt: açık (Açık / İzleniyor) riski olan proje ya da talep; alt kayıttaki risk ana kayda sayılır. Proje renkleri Haftalık Durum değerlendirmesinden gelir. Şirketlerin ayrıntılı haftalık raporları ayrıca gönderilir.</td></tr>
  </table></body></html>`;
}
const groupText = (G: P) => [`Denge Grubu haftalık özeti (${fD(G.week_start)}–${fD(G.week_end)})`, ...G.per.map((x: P) => `${coShort(x.c)}: proje ${x.m.pOpen} açık / ${x.m.pClosed} kapalı, talep ${x.m.tOpenN} açık / ${x.m.tClosedN} kapalı, riskli ${x.m.riskyP + x.m.riskyT}, dönem maliyet ${tlk(x.m.costT + x.m.it)}`),
  '', 'Riskler:', ...G.risks.slice(0, 12).map((r: P) => `- [${r.score}] ${coShort(coById(r.company_id))} ${r.ref_code} ${r.title}`)].join('\n');
const groupSubject = (G: P) => `Denge Grubu haftalık özeti · ${fD(G.week_start)}–${fD(G.week_end)}`;

// ---------------------------------------------------------------- gönderim
// kapsam: şirket id'si ya da 'grup'
type Built = { subject: string; html: (n?: string | null) => string; text: string; n: number; empty: boolean };
async function build(scope: string, week?: string | null): Promise<Built> {
  if (scope === 'grup') { const G = await groupReport(week); return { subject: groupSubject(G), html: (n) => renderGroup(G, n), text: groupText(G), n: G.risks.length, empty: false }; }
  const co = coById(scope); if (!co) throw new Error('Şirket bulunamadı.');
  const R = await report(week, scope);
  return { subject: subject(R, co), html: (n) => render(R, n, co), text: text(R), n: (R.projects || []).length, empty: !(R.projects || []).length };
}
const kindOf = (scope: string) => (scope === 'grup' ? 'grup' : 'haftalik');
const cidOf = (scope: string) => (scope === 'grup' ? null : scope);
async function sendScope(scope: string, week?: string | null) {
  const B = await build(scope, week);
  if (B.empty) return { scope, skipped: 'proje yok', sent: 0 };
  const { data: rc, error } = await admin.rpc('weekly_recipients', { p_company: cidOf(scope) });
  if (error) throw error;
  let sent = 0, failed = 0;
  for (const r of rc || []) {
    try { await transport().sendMail({ from: `"${FROM_NAME}" <${GUSER}>`, to: r.email, subject: B.subject, html: B.html(r.full_name), text: B.text }); await log(r.user_id, kindOf(scope), B.n, 'ok', undefined, cidOf(scope)); sent++; }
    catch (e) { failed++; await log(r.user_id, kindOf(scope), B.n, 'hata', `${r.email}: ${String((e as Error)?.message || e)}`, cidOf(scope)); }
  }
  return { scope, sent, failed, recipients: (rc || []).length };
}
const scopesOn = () => [...COS.filter((c: P) => scopeCfg(c.id).enabled !== false).map((c: P) => c.id as string), ...(scopeCfg(null).enabled !== false ? ['grup'] : [])];
async function sentThisWeek(scope: string, ws: string) {
  let q = admin.from('email_log').select('id', { count: 'exact', head: true }).eq('kind', kindOf(scope)).eq('status', 'ok').gte('sent_on', ws);
  q = scope === 'grup' ? q : q.eq('company_id', scope);
  const { count } = await q;
  return (count || 0) > 0;
}
const sum = (rs: P[]) => ({ configured: true, sent: rs.reduce((a, r) => a + (r.sent || 0), 0), failed: rs.reduce((a, r) => a + (r.failed || 0), 0), results: rs });
const validScope = (s: unknown) => s === 'grup' || COS.some((c: P) => c.id === s);

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const body = await req.json().catch(() => ({}));
    await loadCfg();
    // 1) zamanlayıcı (saatte bir çalışır; ayarlanan gün/saatte, her rapor haftada bir kez gider)
    const ck = req.headers.get('x-cron-key');
    if (ck) {
      const { data: ok } = await admin.rpc('digest_key_ok', { k: ck });
      if (!ok) return json({ error: 'yetkisiz' }, 401);
      if (body?.mode === 'test_user' && body?.user) {
        if (!configured()) return json({ error: 'E-posta gönderici ayarlı değil.' }, 400);
        const { data: tu } = await admin.auth.admin.getUserById(String(body.user));
        const { data: tp } = await admin.from('profiles').select('id,full_name,is_active,company_id').eq('id', String(body.user)).single();
        if (!tu?.user?.email || !tp?.is_active) return json({ error: 'kullanıcı bulunamadı' }, 404);
        const scope = validScope(body?.scope) ? body.scope : (tp.company_id || COS[0]?.id);
        const B = await build(scope, body?.week);
        try { await transport().sendMail({ from: `"${FROM_NAME}" <${GUSER}>`, to: tu.user.email, subject: '[Test] ' + B.subject, html: B.html(tp.full_name), text: B.text }); await log(tp.id, kindOf(scope) + '_test', B.n, 'ok', undefined, cidOf(scope)); }
        catch (e) { const m = String((e as Error)?.message || e); await log(tp.id, kindOf(scope) + '_test', 0, 'hata', m, cidOf(scope)); return json({ error: m }, 502); }
        return json({ ok: true });
      }
      if (!W.enabled) return json({ skipped: 'kapalı' });
      if (!configured()) return json({ configured: false });
      const t = trNow();
      if (t.dow !== Number(W.day) || t.hour < Number(W.hour)) return json({ skipped: 'zamanı değil', now: t });
      const { data: wr } = await admin.rpc('weekly_report', { p_week: null, p_company: null });
      const ws = (wr as P)?.week_start;
      const out = [];
      for (const s of scopesOn()) { if (await sentThisWeek(s, ws)) { out.push({ scope: s, skipped: 'bu hafta gönderildi' }); continue; } out.push(await sendScope(s)); }
      return json(sum(out));
    }
    // 2) uygulamadan giriş yapmış kullanıcı
    const tok = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    const { data: u } = await admin.auth.getUser(tok);
    if (!u?.user) return json({ error: 'Giriş yapmanız gerekiyor.' }, 401);
    const { data: me } = await admin.from('profiles').select('id,full_name,role,is_active,company_id,expires_at').eq('id', u.user.id).single();
    if (!me?.is_active) return json({ error: 'Hesabınız aktif değil.' }, 403);
    const isMgr = ['admin', 'manager', 'ssgy'].includes(me.role);
    const mode = body?.mode || 'preview';
    // kapsam: şirket kullanıcısı yalnızca kendi şirketini görür
    let scope = validScope(body?.scope) ? String(body.scope) : (me.company_id || COS[0]?.id);
    if (!isMgr) scope = me.company_id || '';
    if (mode === 'preview') {
      if (!validScope(scope)) return json({ error: 'Rapor bulunamadı.' }, 404);
      const B = await build(scope, body?.week);
      return json({ html: B.html(me.full_name), subject: B.subject });
    }
    if (!isMgr) return json({ error: 'Bu işlemi yalnızca yönetici yapabilir.' }, 403);
    if (mode === 'status') {
      const scopes = [];
      for (const s of [...COS.map((c: P) => c.id as string), 'grup']) {
        const { data: rc } = await admin.rpc('weekly_recipients', { p_company: cidOf(s) });
        scopes.push({ scope: s, name: s === 'grup' ? 'Denge Grubu özeti' : coById(s)?.name, enabled: scopeCfg(cidOf(s)).enabled !== false, cfg: scopeCfg(cidOf(s)), recipients: (rc || []).map((r: P) => r.full_name || r.email) });
      }
      const { data: lg } = await admin.from('email_log').select('sent_at,status,error,kind,company_id').in('kind', ['haftalik', 'grup']).order('sent_at', { ascending: false }).limit(20);
      return json({ configured: configured(), settings: { enabled: !!W.enabled, day: W.day, hour: W.hour }, scopes, log: lg || [], recipients: scopes.find((x) => x.scope === scope)?.recipients || [] });
    }
    if (mode === 'test') {
      if (!configured()) return json({ error: 'E-posta gönderici henüz ayarlanmadı.' }, 400);
      const B = await build(scope, body?.week);
      const to = u.user.email!;
      try { await transport().sendMail({ from: `"${FROM_NAME}" <${GUSER}>`, to, subject: '[Test] ' + B.subject, html: B.html(me.full_name), text: B.text }); await log(me.id, kindOf(scope) + '_test', B.n, 'ok', undefined, cidOf(scope)); }
      catch (e) { const m = String((e as Error)?.message || e); await log(me.id, kindOf(scope) + '_test', 0, 'hata', m, cidOf(scope)); return json({ error: 'Gönderilemedi: ' + m }, 502); }
      return json({ ok: true, to });
    }
    if (mode === 'send') {
      if (!configured()) return json({ error: 'E-posta gönderici henüz ayarlanmadı.' }, 400);
      const { count } = await admin.from('email_log').select('id', { count: 'exact', head: true }).in('kind', ['haftalik', 'grup']).eq('sent_on', new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' }));
      if ((count || 0) >= 80) return json({ error: 'Bugün için gönderim sınırına ulaşıldı.' }, 429);
      const list = body?.scope === 'all' ? scopesOn() : [scope];
      const out = [];
      for (const s of list) out.push(await sendScope(s, body?.week));
      return json(sum(out));
    }
    return json({ error: 'bilinmeyen işlem' }, 400);
  } catch (e) {
    return json({ error: String((e as Error)?.message || e) }, 500);
  }
});
