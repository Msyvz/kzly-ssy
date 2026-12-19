// Haftalık / elle veri yedeği.
// public şemasındaki tüm tabloları JSON olarak toplar, gzip'ler, "yedekler" (özel) deposuna koyar,
// eski yedekleri ayara göre siler ve istenirse yöneticilere e-posta eki olarak gönderir.
// Tetikleme: pg_cron (x-cron-key) ya da uygulamadan yönetici ({ mode: 'run' }).
import { createClient } from 'npm:@supabase/supabase-js@2';
import postgres from 'npm:postgres@3.4.4';
import nodemailer from 'npm:nodemailer@6.9.16';

const SB_URL = Deno.env.get('SUPABASE_URL')!;
const SRK = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const admin = createClient(SB_URL, SRK, { auth: { persistSession: false } });
const BUCKET = 'yedekler';
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-key',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } });
const nowTR = () => new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Istanbul' }).replace(' ', 'T');
const fmtMB = (n: number) => (n / 1048576).toLocaleString('tr-TR', { maximumFractionDigits: 2 }) + ' MB';

async function gzip(s: string) {
  const cs = new Blob([s]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(cs).arrayBuffer());
}

async function dump() {
  const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 1 });
  try {
    const tabs = await sql`select tablename from pg_tables where schemaname = 'public' order by 1`;
    const data: Record<string, unknown[]> = {}, counts: Record<string, number> = {};
    let rows = 0;
    for (const { tablename } of tabs) {
      const [r] = await sql.unsafe(`select coalesce(json_agg(t), '[]'::json) as j from public."${String(tablename).replace(/"/g, '""')}" t`);
      const arr = (r?.j || []) as unknown[];
      data[tablename] = arr; counts[tablename] = arr.length; rows += arr.length;
    }
    // doküman dosyalarının listesi (dosyaların kendisi depoda kalır)
    const files = await sql`select bucket_id, name, (metadata->>'size')::bigint as size, created_at from storage.objects where bucket_id <> ${BUCKET} order by bucket_id, name`;
    const migr = await sql`select version, name from supabase_migrations.schema_migrations order by version`;
    return { data, counts, rows, files, migr };
  } finally { await sql.end(); }
}

async function mailCfg() {
  const { data: C } = await admin.rpc('email_config');
  const sm = C?.smtp || {};
  const user = sm.user || Deno.env.get('GMAIL_USER') || '';
  const pass = String(C?.smtp_pass || Deno.env.get('GMAIL_APP_PASSWORD') || '').replace(/\s+/g, '');
  return { user, pass, host: sm.host || 'smtp.gmail.com', port: Number(sm.port) || 465, from: sm.from_name || Deno.env.get('MAIL_FROM_NAME') || 'Kızılay Lojistik SSY' };
}

async function run(kind: 'otomatik' | 'elle', by: string | null) {
  const { data: set } = await admin.rpc('backup_settings');
  const keep = Number(set?.keep) || 12, wantMail = set?.mail !== false;
  const stamp = nowTR().slice(0, 16).replace(/[:T]/g, '-');
  const path = `${stamp.slice(0, 4)}/ssy-yedek-${stamp}.json.gz`;
  try {
    const d = await dump();
    const doc = { meta: { app: 'Kzly_SSY', created_at: new Date().toISOString(), created_tr: nowTR(), kind, tables: d.counts, rows: d.rows, migrations: d.migr, note: 'Kullanıcı şifreleri ve gizli anahtarlar yedekte yer almaz.' }, files: d.files, data: d.data };
    const gz = await gzip(JSON.stringify(doc));
    const up = await admin.storage.from(BUCKET).upload(path, gz, { contentType: 'application/gzip', upsert: true });
    if (up.error) throw up.error;
    // saklama: en yeni "keep" yedek kalır
    const all: { name: string }[] = [];
    const { data: years } = await admin.storage.from(BUCKET).list('', { limit: 100 });
    for (const y of years || []) { const { data: fs } = await admin.storage.from(BUCKET).list(y.name, { limit: 1000 }); (fs || []).forEach((f) => all.push({ name: `${y.name}/${f.name}` })); }
    const old = all.map((f) => f.name).filter((n) => n.endsWith('.json.gz')).sort().reverse().slice(keep);
    if (old.length) await admin.storage.from(BUCKET).remove(old);
    // e-posta
    let mailed = false, mailErr = '';
    if (wantMail) {
      const m = await mailCfg();
      const { data: adm } = await admin.from('profiles').select('email').eq('role', 'admin').eq('is_active', true);
      const to = (adm || []).map((x) => x.email).filter(Boolean);
      if (m.user && m.pass && to.length) {
        try {
          const tx = nodemailer.createTransport({ host: m.host, port: m.port, secure: m.port === 465, auth: { user: m.user, pass: m.pass } });
          const small = gz.length < 15 * 1048576;
          await tx.sendMail({
            from: `"${m.from}" <${m.user}>`, to: to.join(','),
            subject: `SSY veri yedeği · ${nowTR().slice(0, 10)} (${kind})`,
            text: `Kzly_SSY veri yedeği alındı.\n\nTablo sayısı: ${Object.keys(d.counts).length}\nKayıt sayısı: ${d.rows}\nBoyut: ${fmtMB(gz.length)}\n\n${small ? 'Yedek dosyası ektedir. Güvenli bir yerde saklayın; kişisel veriler içerir.' : 'Dosya e-posta için büyük; uygulamada Bildirimler > Veri Yedekleri bölümünden indirebilirsiniz.'}\nKullanıcı şifreleri ve gizli anahtarlar yedekte yer almaz.`,
            attachments: small ? [{ filename: path.split('/').pop(), content: gz, contentType: 'application/gzip' }] : [],
          });
          mailed = true;
        } catch (e) { mailErr = String((e as Error)?.message || e); }
      }
    }
    await admin.from('backup_log').insert({ kind, status: 'ok', path, size_bytes: gz.length, row_count: d.rows, tables: d.counts, mailed, error: mailErr ? 'E-posta gönderilemedi: ' + mailErr.slice(0, 300) : null, created_by: by });
    return { ok: true, path, size: gz.length, rows: d.rows, tables: Object.keys(d.counts).length, mailed, mailErr: mailErr || undefined, removed: old.length };
  } catch (e) {
    const m = String((e as Error)?.message || e);
    await admin.from('backup_log').insert({ kind, status: 'hata', path, error: m.slice(0, 500), created_by: by });
    return { ok: false, error: m };
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const ck = req.headers.get('x-cron-key');
    if (ck) {
      const { data: ok } = await admin.rpc('digest_key_ok', { k: ck });
      if (!ok) return json({ error: 'yetkisiz' }, 401);
      return json(await run('otomatik', null));
    }
    const tok = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    const { data: u } = await admin.auth.getUser(tok);
    if (!u?.user) return json({ error: 'Giriş yapmanız gerekiyor.' }, 401);
    const { data: me } = await admin.from('profiles').select('id,role,is_active').eq('id', u.user.id).single();
    if (!me?.is_active || me.role !== 'admin') return json({ error: 'Bu işlemi yalnızca yönetici yapabilir.' }, 403);
    const { count } = await admin.from('backup_log').select('id', { count: 'exact', head: true }).eq('kind', 'elle').gte('created_at', new Date(Date.now() - 864e5).toISOString());
    if ((count || 0) >= 10) return json({ error: 'Son 24 saatte en fazla 10 elle yedek alınabilir.' }, 429);
    const r = await run('elle', me.id);
    return json(r, r.ok ? 200 : 500);
  } catch (e) {
    return json({ error: String((e as Error)?.message || e) }, 500);
  }
});
