// Kzly_SSY - "kisi-ekle": yalnızca aktif yöneticiler yeni kişi (kullanıcı) tanımlayabilir.
// Tipler: admin (Yönetici), ssgy (SSGY Ekibi), sirket (Şirket Kullanıcısı, şirket zorunlu), kisi (girişsiz).
// Kişi e-postası onaylı ve aktif olarak açılır; geçici şifre yöneticiye bir kez gösterilir.
// Kimlik doğrulaması fonksiyonun içinde yapılır (auth.getUser + yönetici kontrolü).
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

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

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Yalnızca POST' }, 405);
  try {
    const url = Deno.env.get('SUPABASE_URL')!;
    const anon = Deno.env.get('SUPABASE_ANON_KEY')!;
    const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

    // 1) çağıran kim? aktif yönetici mi?
    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    if (!token) return json({ error: 'Oturum bulunamadı, yeniden giriş yapın.' }, 401);
    const caller = createClient(url, anon, { auth: { persistSession: false } });
    const { data: { user } } = await caller.auth.getUser(token);
    if (!user) return json({ error: 'Oturum bulunamadı, yeniden giriş yapın.' }, 401);
    const admin = createClient(url, service, { auth: { persistSession: false } });
    const { data: me } = await admin.from('profiles').select('role,is_active').eq('id', user.id).single();
    if (!me || me.role !== 'admin' || !me.is_active) return json({ error: 'Bu işlem için yönetici yetkisi gerekir.' }, 403);

    // 2) girdiyi doğrula
    const body = await req.json().catch(() => ({}));
    const full_name = String(body.full_name ?? '').trim();
    let email = String(body.email ?? '').trim().toLowerCase();
    const phone = String(body.phone ?? '').trim() || null;
    // rol gönderilmezse (eski ekran) önceki davranış: ekip üyesi
    const role = ['admin', 'ssgy', 'sirket', 'kisi'].includes(body.role) ? body.role : 'member';
    const company_id = role === 'sirket' ? String(body.company_id ?? '') : null;
    // kullanım bitiş tarihi: boş = süresiz
    const expires_at = body.expires_at ? String(body.expires_at) : null;
    if (expires_at && (!/^\d{4}-\d{2}-\d{2}$/.test(expires_at) || expires_at < new Date().toISOString().slice(0, 10)))
      return json({ error: 'Kullanım bitiş tarihi bugünden önce olamaz.' }, 400);
    if (full_name.length < 3) return json({ error: 'Ad soyad girin.' }, 400);
    if (role === 'sirket') {
      const { data: co } = await admin.from('companies').select('id').eq('id', company_id).maybeSingle();
      if (!co) return json({ error: 'Şirket kullanıcısı için geçerli bir şirket seçin.' }, 400);
    }
    // girişsiz kişi: e-posta isteğe bağlı; yoksa sisteme özel, ulaşılamaz bir adres verilir
    if (role === 'kisi' && !email) email = `kisi-${crypto.randomUUID().slice(0, 8)}@kisi.invalid`;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: 'Geçerli bir e-posta girin.' }, 400);
    if (phone && !/^[0-9+()\s-]{7,20}$/.test(phone)) return json({ error: 'Telefon numarası geçersiz.' }, 400);

    // 3) kullanıcıyı oluştur (profil, kurulumdaki kural ile otomatik açılır)
    const password = tempPassword();
    const { data, error } = await admin.auth.admin.createUser({
      email, password, email_confirm: true, user_metadata: { full_name },
    });
    if (error) {
      const dup = /already|registered|exists/i.test(error.message);
      return json({ error: dup ? 'Bu e-posta ile kayıtlı bir kişi zaten var.' : error.message }, 400);
    }
    // 4) profili tamamla ve aktif et
    const { error: e2 } = await admin.from('profiles')
      .update({ full_name, phone, is_active: true, role, company_id, expires_at, email_digest: role !== 'kisi' }).eq('id', data.user.id);
    if (e2) return json({ error: 'Kişi açıldı ama profil güncellenemedi: ' + e2.message, id: data.user.id, password }, 500);

    // kişi giriş yapamaz: şifre gösterilmez (veritabanı kuralı hesabı girişe kapatır)
    return json(role === 'kisi' ? { id: data.user.id, email, role } : { id: data.user.id, email, password, role });
  } catch (e) {
    return json({ error: String((e as Error)?.message ?? e) }, 500);
  }
});
