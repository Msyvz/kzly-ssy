// Kzly_SSY - "sifre": şifre sıfırlama.
//  mode 'forgot'      : giriş ekranındaki "Şifremi unuttum". Kayıtlı ve aktif bir hesap varsa, kurumun
//                       e-posta göndericisiyle (SMTP) tek kullanımlık sıfırlama bağlantısı gönderir.
//                       Hesabın var olup olmadığı yanıttan anlaşılmaz; kişi başına saatte en fazla 3 gönderim.
//  mode 'admin_reset' : yönetici (admin) bir kişiye yeni geçici şifre verir; kişi ilk girişte şifresini değiştirmek zorundadır.
import { createClient } from 'npm:@supabase/supabase-js@2';
import nodemailer from 'npm:nodemailer@6.9.16';

const SB_URL = Deno.env.get('SUPABASE_URL')!;
const SRK = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const admin = createClient(SB_URL, SRK, { auth: { persistSession: false } });
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } });
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

function tempPassword(len = 14) {
  // Supabase şifre kuralı: küçük, büyük harf, rakam ve sembol zorunlu
  const sets = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnpqrstuvwxyz', '23456789', '!#%*+-=?@'];
  const all = sets.join('');
  const pick = (s: string) => { const b = new Uint32Array(1); crypto.getRandomValues(b); return s[b[0] % s.length]; };
  const out = sets.map(pick);
  while (out.length < len) out.push(pick(all));
  for (let i = out.length - 1; i > 0; i--) { const b = new Uint32Array(1); crypto.getRandomValues(b); const j = b[0] % (i + 1); [out[i], out[j]] = [out[j], out[i]]; }
  return out.join('');
}

async function mailer() {
  const { data } = await admin.rpc('email_config');
  const C = data || {}, sm = C.smtp || {};
  const user = sm.user || Deno.env.get('GMAIL_USER') || '';
  const pass = String(C.smtp_pass || Deno.env.get('GMAIL_APP_PASSWORD') || '').replace(/\s+/g, '');
  const port = Number(sm.port) || 465;
  return {
    ok: !!(user && pass), user, from: sm.from_name || Deno.env.get('MAIL_FROM_NAME') || 'Kızılay Lojistik SSY',
    app: String(C.app_url || Deno.env.get('APP_URL') || 'https://msyvz.github.io/kzly-ssy/').replace(/[#?].*$/, ''),
    tx: nodemailer.createTransport({ host: sm.host || 'smtp.gmail.com', port, secure: port === 465, auth: { user, pass } }),
  };
}

const resetMail = (name: string, link: string) => `<!doctype html><html><body style="margin:0;background:#EEF0F4;padding:20px 10px">
<table width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#fff;border-radius:10px;overflow:hidden">
<tr><td style="background:#0B084B;border-bottom:3px solid #E01A22;padding:16px 22px;font:700 16px Arial,sans-serif;color:#fff">Türk Kızılay Lojistik · <span style="font-weight:400">Sistem ve Süreç Geliştirme Yönetimi</span></td></tr>
<tr><td style="padding:22px;font:14px Arial,sans-serif;color:#1A1F2B;line-height:1.55">
<p style="margin:0 0 12px">Merhaba ${esc(name.split(' ')[0] || '')},</p>
<p style="margin:0 0 16px">Hesabınız için şifre sıfırlama isteği aldık. Yeni şifrenizi belirlemek için aşağıdaki düğmeye tıklayın. Bağlantı <b>1 saat</b> geçerlidir ve yalnızca bir kez kullanılabilir.</p>
<p style="margin:0 0 18px"><a href="${esc(link)}" style="background:#E01A22;color:#fff;text-decoration:none;padding:11px 20px;border-radius:8px;font:700 14px Arial,sans-serif;display:inline-block">Yeni Şifre Belirle</a></p>
<p style="margin:0;color:#5B6472;font-size:12.5px">Bu isteği siz yapmadıysanız e-postayı dikkate almayın; şifreniz değişmez.</p>
</td></tr></table></body></html>`;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Yalnızca POST' }, 405);
  try {
    const body = await req.json().catch(() => ({}));
    const mode = String(body?.mode || '');

    if (mode === 'forgot') {
      const email = String(body?.email ?? '').trim().toLowerCase();
      const done = json({ ok: true }); // hesabın varlığı yanıttan anlaşılmasın
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) return done;
      const { data: p } = await admin.from('profiles').select('id,full_name,is_active').eq('email', email).maybeSingle();
      if (!p?.is_active) return done;
      const { count } = await admin.from('email_log').select('id', { count: 'exact', head: true })
        .eq('user_id', p.id).eq('kind', 'sifre').gte('sent_at', new Date(Date.now() - 3600e3).toISOString());
      if ((count || 0) >= 3) return done;
      const m = await mailer();
      if (!m.ok) { await admin.from('email_log').insert({ user_id: p.id, kind: 'sifre', status: 'hata', error: 'gönderici ayarlı değil' }); return done; }
      const { data: gl, error: ge } = await admin.auth.admin.generateLink({ type: 'recovery', email });
      if (ge || !gl?.properties?.hashed_token) { await admin.from('email_log').insert({ user_id: p.id, kind: 'sifre', status: 'hata', error: String(ge?.message || 'bağlantı üretilemedi').slice(0, 300) }); return done; }
      const link = `${m.app}?rc=${encodeURIComponent(gl.properties.hashed_token)}`;
      try {
        await m.tx.sendMail({ from: `"${m.from}" <${m.user}>`, to: email, subject: 'SSY şifre sıfırlama', html: resetMail(p.full_name || '', link),
          text: `Yeni şifrenizi belirlemek için bağlantı (1 saat geçerli): ${link}\nBu isteği siz yapmadıysanız dikkate almayın.` });
        await admin.from('email_log').insert({ user_id: p.id, kind: 'sifre', status: 'ok' });
      } catch (e) {
        await admin.from('email_log').insert({ user_id: p.id, kind: 'sifre', status: 'hata', error: String((e as Error)?.message || e).slice(0, 300) });
      }
      return done;
    }

    if (mode === 'admin_reset') {
      const tok = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
      const { data: u } = await admin.auth.getUser(tok);
      if (!u?.user) return json({ error: 'Oturum bulunamadı, yeniden giriş yapın.' }, 401);
      const { data: me } = await admin.from('profiles').select('role,is_active').eq('id', u.user.id).single();
      if (!me?.is_active || me.role !== 'admin') return json({ error: 'Şifre sıfırlamak için yönetici yetkisi gerekir.' }, 403);
      const uid = String(body?.user || '');
      if (!/^[0-9a-f-]{36}$/i.test(uid)) return json({ error: 'Kişi seçilmedi.' }, 400);
      if (uid === u.user.id) return json({ error: 'Kendi şifrenizi profil menüsündeki “Şifremi Değiştir” ile değiştirin.' }, 400);
      const { data: tp } = await admin.from('profiles').select('id,email').eq('id', uid).maybeSingle();
      if (!tp) return json({ error: 'Kişi bulunamadı.' }, 404);
      const password = tempPassword();
      const { error } = await admin.auth.admin.updateUserById(uid, { password });
      if (error) return json({ error: error.message }, 400);
      await admin.from('profiles').update({ must_change_pw: true }).eq('id', uid);
      return json({ email: tp.email, password });
    }

    return json({ error: 'bilinmeyen işlem' }, 400);
  } catch (e) {
    return json({ error: String((e as Error)?.message || e) }, 500);
  }
});
