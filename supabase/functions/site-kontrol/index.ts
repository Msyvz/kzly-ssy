// Site erişim kontrolü — zamanlayıcı saatte bir çağırır.
// Uygulama adresi (GitHub Pages) açılmıyorsa aktif yöneticilere e-posta atar;
// aynı kesinti için 12 saatte bir hatırlatır, site geri gelince "tekrar açık" bildirir.
// Kayıtlar email_log tablosunda kind = 'site' ile tutulur.
import { createClient } from 'npm:@supabase/supabase-js@2';
import nodemailer from 'npm:nodemailer@6.9.16';

const SB_URL = Deno.env.get('SUPABASE_URL')!;
const SRK = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const admin = createClient(SB_URL, SRK, { auth: { persistSession: false } });
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { 'Content-Type': 'application/json' } });
const MARK = 'Kzly_SSY';
const REMIND_H = 12;

async function probe(url: string) {
  try {
    const r = await fetch(url + (url.includes('?') ? '&' : '?') + 'kontrol=' + Date.now(), { redirect: 'follow', signal: AbortSignal.timeout(20000), headers: { 'Cache-Control': 'no-cache' } });
    const t = await r.text();
    if (r.status !== 200) return { ok: false, why: `HTTP ${r.status}` };
    if (!t.includes(MARK)) return { ok: false, why: 'Sayfa açıldı ama uygulama içeriği yok' };
    return { ok: true, why: 'HTTP 200' };
  } catch (e) {
    return { ok: false, why: 'Bağlantı hatası: ' + String((e as Error)?.message || e).slice(0, 120) };
  }
}

Deno.serve(async (req) => {
  const ck = req.headers.get('x-cron-key');
  if (!ck) return json({ error: 'yetkisiz' }, 401);
  const { data: kok } = await admin.rpc('digest_key_ok', { k: ck });
  if (!kok) return json({ error: 'yetkisiz' }, 401);
  const body = await req.json().catch(() => ({}));

  const { data: C } = await admin.rpc('email_config');
  const sm = C?.smtp || {};
  const GUSER = sm.user || Deno.env.get('GMAIL_USER') || '';
  const GPASS = String(C?.smtp_pass || Deno.env.get('GMAIL_APP_PASSWORD') || '').replace(/\s+/g, '');
  const SHOST = sm.host || 'smtp.gmail.com', SPORT = Number(sm.port) || 465;
  const FROM = sm.from_name || 'Kızılay Lojistik SSY';
  const APP = String(C?.app_url || 'https://msyvz.github.io/kzly-ssy/').replace(/#.*$/, '');

  // test modu: gerçek kontrolü atlayıp "kapalı" senaryosunu dener (yalnız zamanlayıcı anahtarıyla)
  let res = body?.simulate === 'down' ? { ok: false, why: 'TEST — gerçek bir kesinti değil' } : await probe(APP);
  if (!res.ok && body?.simulate !== 'down') { await new Promise((r) => setTimeout(r, 15000)); res = await probe(APP); }

  const { data: last } = await admin.from('email_log').select('status,sent_at').eq('kind', 'site').order('sent_at', { ascending: false }).limit(1).maybeSingle();
  const wasDown = last?.status === 'hata';
  let mail: 'down' | 'up' | null = null;
  if (!res.ok && (!wasDown || Date.now() - new Date(last!.sent_at).getTime() > REMIND_H * 3600e3)) mail = 'down';
  if (res.ok && wasDown) mail = 'up';
  if (!mail) return json({ ok: res.ok, why: res.why, mail: false });

  const { data: ad } = await admin.from('profiles').select('id,full_name,email').eq('role', 'admin').eq('is_active', true);
  const tx = GUSER && GPASS ? nodemailer.createTransport({ host: SHOST, port: SPORT, secure: SPORT === 465, auth: { user: GUSER, pass: GPASS } }) : null;
  const now = new Date().toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul' });
  const down = mail === 'down';
  const subject = (body?.simulate === 'down' ? '[Test] ' : '') + (down ? '⚠️ SSY uygulaması açılmıyor' : '✅ SSY uygulaması tekrar açık');
  const html = `<div style="font:14px Arial,sans-serif;color:#222;max-width:560px">
    <div style="background:${down ? '#C8102E' : '#1E8E4E'};color:#fff;padding:14px 20px;font-weight:bold;font-size:16px">${subject}</div>
    <div style="padding:16px 20px;border:1px solid #eee;border-top:0">
      <p>Adres: <a href="${APP}">${APP}</a><br>Kontrol zamanı: ${now}<br>Sonuç: ${res.why}</p>
      ${down ? `<p><b>Ne yapmalı?</b> GitHub'da <i>Msyvz/kzly-ssy</i> deposunda Settings → Pages bölümünü açın. Kaynak "main" dalı ve "/docs" klasörü olmalı. Kapalıysa yeniden açın; birkaç dakika içinde site geri gelir.</p>
      <p style="color:#666">Kesinti sürerse ${REMIND_H} saatte bir hatırlatılır. Site açılınca ayrıca haber verilir.</p>` : '<p>Kesinti sona erdi, kullanıcılar uygulamaya erişebiliyor.</p>'}
    </div></div>`;
  let sent = 0;
  for (const a of ad || []) {
    let st = 'ok', err: string | null = null;
    try {
      if (!tx) throw new Error('E-posta ayarı yok');
      await tx.sendMail({ from: `"${FROM}" <${GUSER}>`, to: a.email, subject, html, text: `${subject}\n${APP}\n${now}\n${res.why}` });
      sent++;
    } catch (e) { st = 'gonderilemedi'; err = String((e as Error)?.message || e).slice(0, 300); }
    // durum kaydı: 'hata' = site kapalı uyarısı gitti, 'ok' = site açık bildirimi gitti
    await admin.from('email_log').insert({ user_id: a.id, kind: 'site', item_count: 0, status: down ? 'hata' : 'ok', error: err ? `${st}: ${err}` : res.why });
  }
  return json({ ok: res.ok, why: res.why, mail, sent });
});
