// Haftalık paydaş durum raporu — SMTP üzerinden gönderir.
// Gönderici ayarları günlük özetle aynıdır (app_settings 'email' + vault 'smtp_password').
// Zamanlama ve alıcılar app_settings 'weekly_report' içindedir (uygulamada Haftalık Durum > Ayarlar).
import { createClient } from 'npm:@supabase/supabase-js@2';
import nodemailer from 'npm:nodemailer@6.9.16';

const SB_URL = Deno.env.get('SUPABASE_URL')!;
const SRK = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const admin = createClient(SB_URL, SRK, { auth: { persistSession: false } });
// deno-lint-ignore no-explicit-any
let C: any = {};
// deno-lint-ignore no-explicit-any
let W: any = {};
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
  W = { enabled: false, day: 5, hour: 16, recipients: [], extra_emails: [], ...(w?.value || {}) };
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
const RAG: Record<string, { c: string; bg: string; t: string }> = {
  kirmizi: { c: '#C8102E', bg: '#FDECEE', t: 'Kırmızı' },
  sari: { c: '#C98A00', bg: '#FFF6DD', t: 'Sarı' },
  yesil: { c: '#1E8E4E', bg: '#E7F6EE', t: 'Yeşil' },
};
const ragOf = (p: P) => (p.manual?.rag || p.auto_rag) as string;
const ST: Record<string, string> = { bekliyor: 'Beklemede', yapilacak: 'Yapılacak', devam: 'Devam ediyor', test: 'Test', tamamlandi: 'Tamamlandı', iptal: 'İptal' };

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
function render(R: P, name?: string | null) {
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
      <div style="color:#5B6472;font-size:12px;margin-top:3px">${esc(p.owner || '—')} · ${esc(ST[p.status] || p.status)} · ${fD(p.start)} → ${fD(p.due)}${prog != null ? ` · İlerleme <b>%${prog}</b>` : ''}</div>
      ${prog != null ? `<div style="background:#E3E6EC;height:6px;border-radius:3px;margin-top:6px"><div style="background:${RAG[k].c};width:${Math.max(2, Math.min(100, prog))}%;height:6px;border-radius:3px"></div></div>` : ''}
      ${(() => { const b = Number(p.budget) || 0, r = Number(p.cost?.real) || 0, pl = Number(p.cost?.plan) || 0; if (!b && !r && !pl) return ''; const pc = b ? Math.round((r / b) * 100) : null; return `<div style="color:#5B6472;font-size:12px;margin-top:6px">Harcanan <b style="color:#1A1F2B">${tl(r)}</b>${b ? ` / Bütçe <b style="color:#1A1F2B">${tl(b)}</b> <b style="color:${pc! > 100 ? '#C8102E' : pc! >= 80 ? '#C98A00' : '#1E8E4E'}">(%${pc})</b>` : ' · bütçe girilmedi'}${pl ? ` · planlanan ${tl(pl)}` : ''}</div>`; })()}
      ${m.summary ? `<div style="margin-top:8px">${nl(m.summary)}</div>` : ''}
      ${sec('Bu hafta', doneTxt)}${sec('Önümüzdeki hafta', nextTxt)}${sec('Sorun / risk', issues)}
      <div style="color:#8A91A0;font-size:11px;margin-top:6px">Açık aksiyon ${n.acts_open || 0} · geciken ${n.acts_late || 0} · bu hafta kapanan ${n.acts_closed_week || 0} · açık risk ${n.risks_open || 0}${m.rag ? '' : ' · durum otomatik hesaplandı'}</div>
    </td></tr><tr><td style="height:8px"></td></tr>`;
  }).join('');
  return `<!doctype html><html><body style="margin:0;background:#EEF0F4;padding:20px 10px">
  <table width="100%" cellpadding="0" cellspacing="0" style="max-width:680px;margin:0 auto;background:#fff;border-radius:10px;overflow:hidden">
    <tr><td style="background:#0B084B;border-bottom:3px solid #E01A22;padding:16px 22px;font:700 16px Arial,sans-serif;color:#fff">Türk Kızılay Lojistik · <span style="font-weight:400">Haftalık Proje Durum Raporu</span></td></tr>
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
const subject = (R: P) => `SSY haftalık proje durumu · ${fD(R.week_start)}–${fD(R.week_end)}`;

// deno-lint-ignore no-explicit-any
let tx: any = null, txKey = '';
const transport = () => { const k = [SHOST, SPORT, GUSER, GPASS].join('|'); if (!tx || k !== txKey) { txKey = k; tx = nodemailer.createTransport({ host: SHOST, port: SPORT, secure: SPORT === 465, auth: { user: GUSER, pass: GPASS } }); } return tx; };
async function log(user_id: string | null, kind: string, item_count: number, status: string, error?: string) {
  await admin.from('email_log').insert({ user_id, kind, item_count, status, error: error ? error.slice(0, 500) : null });
}
async function report(week?: string | null) {
  const { data, error } = await admin.rpc('weekly_report', { p_week: week || null });
  if (error) throw error;
  const { data: mi } = await admin.rpc('missing_info', { p_limit: 5 });
  return { ...(data as P), missing: mi || [] } as P;
}
async function sendAll(R: P) {
  if (!configured()) return { configured: false, sent: 0 };
  const { data: rc, error } = await admin.rpc('weekly_recipients');
  if (error) throw error;
  let sent = 0, failed = 0;
  const n = (R.projects || []).length;
  for (const r of rc || []) {
    try {
      await transport().sendMail({ from: `"${FROM_NAME}" <${GUSER}>`, to: r.email, subject: subject(R), html: render(R, r.full_name), text: text(R) });
      await log(r.user_id, 'haftalik', n, 'ok'); sent++;
    } catch (e) { failed++; await log(r.user_id, 'haftalik', n, 'hata', `${r.email}: ${String((e as Error)?.message || e)}`); }
  }
  return { configured: true, sent, failed, recipients: (rc || []).length };
}
async function sentThisWeek(ws: string) {
  const { count } = await admin.from('email_log').select('id', { count: 'exact', head: true }).eq('kind', 'haftalik').eq('status', 'ok').gte('sent_on', ws);
  return (count || 0) > 0;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const body = await req.json().catch(() => ({}));
    await loadCfg();
    // 1) zamanlayıcı (saatte bir çalışır; ayarlanan gün/saatte, haftada bir kez gönderir)
    const ck = req.headers.get('x-cron-key');
    if (ck) {
      const { data: ok } = await admin.rpc('digest_key_ok', { k: ck });
      if (!ok) return json({ error: 'yetkisiz' }, 401);
      // yönetim tarafından tek bir kullanıcıya test gönderimi (adres sunucuda profilden okunur)
      if (body?.mode === 'test_user' && body?.user) {
        if (!configured()) return json({ error: 'E-posta gönderici ayarlı değil.' }, 400);
        const { data: tu } = await admin.auth.admin.getUserById(String(body.user));
        const { data: tp } = await admin.from('profiles').select('id,full_name,is_active').eq('id', String(body.user)).single();
        if (!tu?.user?.email || !tp?.is_active) return json({ error: 'kullanıcı bulunamadı' }, 404);
        const R = await report(body?.week);
        try { await transport().sendMail({ from: `"${FROM_NAME}" <${GUSER}>`, to: tu.user.email, subject: '[Test] ' + subject(R), html: render(R, tp.full_name), text: text(R) }); await log(tp.id, 'haftalik_test', (R.projects || []).length, 'ok'); }
        catch (e) { const m = String((e as Error)?.message || e); await log(tp.id, 'haftalik_test', 0, 'hata', m); return json({ error: m }, 502); }
        return json({ ok: true });
      }
      if (!W.enabled) return json({ skipped: 'kapalı' });
      const t = trNow();
      if (t.dow !== Number(W.day) || t.hour < Number(W.hour)) return json({ skipped: 'zamanı değil', now: t });
      const R = await report(null);
      if (await sentThisWeek(R.week_start)) return json({ skipped: 'bu hafta gönderildi' });
      return json(await sendAll(R));
    }
    // 2) uygulamadan giriş yapmış kullanıcı
    const tok = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    const { data: u } = await admin.auth.getUser(tok);
    if (!u?.user) return json({ error: 'Giriş yapmanız gerekiyor.' }, 401);
    const { data: me } = await admin.from('profiles').select('id,full_name,role,is_active').eq('id', u.user.id).single();
    if (!me?.is_active) return json({ error: 'Hesabınız aktif değil.' }, 403);
    const isMgr = me.role === 'admin' || me.role === 'manager';
    const mode = body?.mode || 'preview';
    if (mode === 'preview') {
      const R = await report(body?.week);
      return json({ html: render(R, me.full_name), subject: subject(R) });
    }
    if (!isMgr) return json({ error: 'Bu işlemi yalnızca yönetici yapabilir.' }, 403);
    if (mode === 'status') {
      const { data: rc } = await admin.rpc('weekly_recipients');
      const { data: lg } = await admin.from('email_log').select('sent_at,status,error').eq('kind', 'haftalik').order('sent_at', { ascending: false }).limit(10);
      return json({ configured: configured(), settings: W, recipients: (rc || []).map((r: P) => r.full_name || r.email), log: lg || [] });
    }
    if (mode === 'test') {
      if (!configured()) return json({ error: 'E-posta gönderici henüz ayarlanmadı.' }, 400);
      const R = await report(body?.week);
      const to = u.user.email!;
      try { await transport().sendMail({ from: `"${FROM_NAME}" <${GUSER}>`, to, subject: '[Test] ' + subject(R), html: render(R, me.full_name), text: text(R) }); await log(me.id, 'haftalik_test', (R.projects || []).length, 'ok'); }
      catch (e) { const m = String((e as Error)?.message || e); await log(me.id, 'haftalik_test', 0, 'hata', m); return json({ error: 'Gönderilemedi: ' + m }, 502); }
      return json({ ok: true, to });
    }
    if (mode === 'send') {
      const { count } = await admin.from('email_log').select('id', { count: 'exact', head: true }).eq('kind', 'haftalik').eq('sent_on', new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' }));
      if ((count || 0) >= 60) return json({ error: 'Bugün için gönderim sınırına ulaşıldı.' }, 429);
      return json(await sendAll(await report(body?.week)));
    }
    return json({ error: 'bilinmeyen işlem' }, 400);
  } catch (e) {
    return json({ error: String((e as Error)?.message || e) }, 500);
  }
});
