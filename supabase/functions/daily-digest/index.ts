// Günlük e-posta özeti — SMTP üzerinden gönderir.
// Ayarlar uygulamadaki "E-posta Ayarları"ndan gelir (alıcılar, saat, SMTP sunucusu/port/kullanıcı, şifre vault'ta).
// Uygulamada boş bırakılanlar için Supabase > Edge Functions > Secrets yedek olarak okunur:
//   GMAIL_USER, GMAIL_APP_PASSWORD, APP_URL, MAIL_FROM_NAME
import { createClient } from 'npm:@supabase/supabase-js@2';
import nodemailer from 'npm:nodemailer@6.9.16';

const SB_URL = Deno.env.get('SUPABASE_URL')!;
const SRK = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const admin = createClient(SB_URL, SRK, { auth: { persistSession: false } });
// ayarlar uygulamadan (app_settings + vault) gelir; boş olanlar için Supabase secrets yedek olarak kullanılır
// deno-lint-ignore no-explicit-any
let C: any = {};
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
}
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-key',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } });
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const configured = () => !!(GUSER && GPASS);
const todayTR = () => new Date().toLocaleDateString('tr-TR', { timeZone: 'Europe/Istanbul', day: '2-digit', month: 'long', year: 'numeric', weekday: 'long' });
const todayISO = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' });

type Row = { t: string; s?: string; link?: string; late?: boolean };
type Digest = { count: number; sections: { k: string; title: string; rows: Row[] }[] };

function render(name: string, d: Digest) {
  const first = (name || '').split(' ')[0];
  const secs = d.sections.map((s) => `
    <tr><td style="padding:18px 0 6px;font:700 14px Arial,sans-serif;color:#0B084B">${esc(s.title)} <span style="color:#8A91A0;font-weight:400">(${s.rows.length})</span></td></tr>
    ${s.rows.map((r) => `<tr><td style="padding:8px 12px;border-left:3px solid ${r.late ? '#E01A22' : '#E8A317'};background:#F7F8FA;font:13px Arial,sans-serif">
      <a href="${esc(APP_URL + (r.link || ''))}" style="color:#1A1F2B;text-decoration:none;font-weight:700">${esc(r.t)}</a>
      ${r.s ? `<div style="color:${r.late ? '#B8141B' : '#5B6472'};margin-top:2px;font-size:12px">${esc(r.s)}</div>` : ''}</td></tr><tr><td style="height:6px"></td></tr>`).join('')}`).join('');
  const body = d.count
    ? `<p style="font:14px Arial,sans-serif;color:#1A1F2B;margin:0 0 4px">Merhaba ${esc(first)},</p><p style="font:14px Arial,sans-serif;color:#5B6472;margin:0">Bugün ilgilenmeniz gereken <b>${d.count}</b> konu var.</p><table width="100%" cellpadding="0" cellspacing="0">${secs}</table>`
    : `<p style="font:14px Arial,sans-serif;color:#1A1F2B">Merhaba ${esc(first)},</p><p style="font:14px Arial,sans-serif;color:#5B6472">Bugün için geciken ya da yaklaşan bir işiniz yok. 🎉</p>`;
  return `<!doctype html><html><body style="margin:0;background:#EEF0F4;padding:20px 10px">
  <table width="100%" cellpadding="0" cellspacing="0" style="max-width:620px;margin:0 auto;background:#fff;border-radius:10px;overflow:hidden">
    <tr><td style="background:#0B084B;border-bottom:3px solid #E01A22;padding:16px 22px;font:700 16px Arial,sans-serif;color:#fff">Türk Kızılay Lojistik · <span style="font-weight:400">Sistem ve Süreç Geliştirme Yönetimi</span></td></tr>
    <tr><td style="padding:18px 22px 4px;font:12px Arial,sans-serif;color:#8A91A0">Günlük özet · ${esc(todayTR())}</td></tr>
    <tr><td style="padding:6px 22px 20px">${body}
      <p style="margin:22px 0 0"><a href="${esc(APP_URL)}" style="background:#E01A22;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;font:700 13px Arial,sans-serif;display:inline-block">Uygulamayı Aç</a></p></td></tr>
    <tr><td style="padding:14px 22px;background:#F7F8FA;font:11px Arial,sans-serif;color:#8A91A0">Bu e-posta otomatik gönderilmiştir. Almak istemiyorsanız uygulamada sağ üstteki adınıza tıklayıp “E-posta özeti”ni kapatabilirsiniz.</td></tr>
  </table></body></html>`;
}
const text = (d: Digest) => d.sections.map((s) => `${s.title}\n` + s.rows.map((r) => `- ${r.t}${r.s ? ' (' + r.s + ')' : ''}`).join('\n')).join('\n\n') || 'Bugün için geciken ya da yaklaşan bir işiniz yok.';

// deno-lint-ignore no-explicit-any
let tx: any = null, txKey = '';
const transport = () => { const k = [SHOST, SPORT, GUSER, GPASS].join('|'); if (!tx || k !== txKey) { txKey = k; tx = nodemailer.createTransport({ host: SHOST, port: SPORT, secure: SPORT === 465, auth: { user: GUSER, pass: GPASS } }); } return tx; };
async function send(to: string, name: string, d: Digest, subjectPrefix = '') {
  const subject = `${subjectPrefix}${d.count ? `SSY günlük özet: ${d.count} konu sizi bekliyor` : 'SSY günlük özet: bekleyen işiniz yok'}`;
  await transport().sendMail({ from: `"${FROM_NAME}" <${GUSER}>`, to, subject, html: render(name, d), text: text(d) });
}
async function log(user_id: string | null, kind: string, item_count: number, status: string, error?: string) {
  await admin.from('email_log').insert({ user_id, kind, item_count, status, error: error ? error.slice(0, 500) : null });
}

async function runAll() {
  if (!configured()) return { configured: false, sent: 0 };
  if (C.mode === 'kapali') return { configured: true, off: true, sent: 0 };
  const { data, error } = await admin.rpc('digest_recipients');
  if (error) throw error;
  const { data: done } = await admin.from('email_log').select('user_id').eq('kind', 'ozet').eq('status', 'ok').eq('sent_on', todayISO());
  const skip = new Set((done || []).map((x) => x.user_id));
  let sent = 0, empty = 0, failed = 0;
  for (const r of data || []) {
    const d = r.digest as Digest;
    if (!d?.count) { empty++; continue; }
    if (skip.has(r.user_id)) continue;
    try { await send(r.email, r.full_name, d); await log(r.user_id, 'ozet', d.count, 'ok'); sent++; }
    catch (e) { failed++; await log(r.user_id, 'ozet', d.count, 'hata', String((e as Error)?.message || e)); }
  }
  return { configured: true, sent, empty, failed };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const body = await req.json().catch(() => ({}));
    await loadCfg();
    // 1) zamanlayıcı
    const ck = req.headers.get('x-cron-key');
    if (ck) {
      const { data: ok } = await admin.rpc('digest_key_ok', { k: ck });
      if (!ok) return json({ error: 'yetkisiz' }, 401);
      return json(await runAll());
    }
    // 2) uygulamadan giriş yapmış kullanıcı
    const tok = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    const { data: u } = await admin.auth.getUser(tok);
    if (!u?.user) return json({ error: 'Giriş yapmanız gerekiyor.' }, 401);
    const { data: me } = await admin.from('profiles').select('id,full_name,role,is_active').eq('id', u.user.id).single();
    if (!me?.is_active) return json({ error: 'Hesabınız aktif değil.' }, 403);
    const isAdmin = me.role === 'admin';
    const mode = body?.mode || 'status';
    if (mode === 'status') {
      const out: Record<string, unknown> = { configured: configured(), time: C.time || '07:30', days: C.days || 'hafta_ici', mode: C.mode || 'herkes', mine: C.mode === 'herkes' || !C.mode || (C.mode === 'secili' && (C.recipients || []).includes(me.id)) };
      if (isAdmin) { const { data } = await admin.from('email_log').select('sent_at,kind,status,item_count,error,user_id').order('sent_at', { ascending: false }).limit(15); out.log = data || []; out.sender = GUSER || null; out.host = SHOST; out.port = SPORT; out.pass_db = !!C.smtp_pass; out.pass_env = !!Deno.env.get('GMAIL_APP_PASSWORD'); }
      return json(out);
    }
    if (mode === 'test') {
      if (!configured()) return json({ configured: false, error: 'E-posta gönderici henüz ayarlanmadı (Gmail bilgileri girilmemiş).' }, 400);
      const { count } = await admin.from('email_log').select('id', { count: 'exact', head: true }).eq('user_id', me.id).eq('kind', 'test').eq('sent_on', todayISO());
      if ((count || 0) >= 5) return json({ error: 'Bugün için test e-postası sınırına ulaştınız (5).' }, 429);
      const { data: d, error } = await admin.rpc('digest_for', { p_user: me.id });
      if (error) throw error;
      const to = u.user.email!;
      try { await send(to, me.full_name, d as Digest, '[Test] '); await log(me.id, 'test', (d as Digest).count, 'ok'); }
      catch (e) { const m = String((e as Error)?.message || e); await log(me.id, 'test', 0, 'hata', m); return json({ error: 'Gönderilemedi: ' + m }, 502); }
      return json({ ok: true, to });
    }
    if (mode === 'run') {
      if (!isAdmin) return json({ error: 'Bu işlemi yalnızca yönetici yapabilir.' }, 403);
      return json(await runAll());
    }
    return json({ error: 'bilinmeyen işlem' }, 400);
  } catch (e) {
    return json({ error: String((e as Error)?.message || e) }, 500);
  }
});
