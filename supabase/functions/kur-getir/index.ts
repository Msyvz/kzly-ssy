// Kzly_SSY - "kur-getir": istenen tarihin TCMB döviz satış kurunu (USD/EUR/GBP) döndürür.
// O gün bülten yoksa (hafta sonu/tatil) geriye doğru en yakın bülteni kullanır. Kurlar fx_rates tablosunda saklanır.
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const CUR = ['USD', 'EUR', 'GBP'];
const pad = (n: number) => String(n).padStart(2, '0');
const iso = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

function parse(xml: string) {
  const out: Record<string, { buy: number | null; sell: number }> = {};
  for (const c of CUR) {
    const m = xml.match(new RegExp(`<Currency[^>]*CurrencyCode="${c}"[^>]*>([\\s\\S]*?)</Currency>`));
    if (!m) continue;
    const g = (t: string) => { const x = m[1].match(new RegExp(`<${t}>([^<]*)</${t}>`)); return x && x[1].trim() ? Number(x[1]) : null; };
    const unit = g('Unit') || 1, sell = g('ForexSelling'), buy = g('ForexBuying');
    if (sell) out[c] = { buy: buy ? buy / unit : null, sell: sell / unit };
  }
  return out;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Yalnızca POST' }, 405);
  try {
    const url = Deno.env.get('SUPABASE_URL')!;
    const anon = Deno.env.get('SUPABASE_ANON_KEY')!;
    const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    if (!token) return json({ error: 'Oturum bulunamadı, yeniden giriş yapın.' }, 401);
    const caller = createClient(url, anon, { auth: { persistSession: false } });
    const { data: { user } } = await caller.auth.getUser(token);
    if (!user) return json({ error: 'Oturum bulunamadı, yeniden giriş yapın.' }, 401);
    const admin = createClient(url, service, { auth: { persistSession: false } });
    const { data: me } = await admin.from('profiles').select('is_active').eq('id', user.id).single();
    if (!me?.is_active) return json({ error: 'Hesabınız aktif değil.' }, 403);

    const body = await req.json().catch(() => ({}));
    const want = /^\d{4}-\d{2}-\d{2}$/.test(String(body.date ?? '')) ? String(body.date) : iso(new Date());
    const start = new Date(want + 'T00:00:00Z');
    if (isNaN(start.getTime())) return json({ error: 'Tarih geçersiz.' }, 400);
    const today = new Date(); const lim = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
    if (start > lim) start.setTime(lim.getTime());

    for (let i = 0; i < 12; i++) {
      const d = new Date(start.getTime() - i * 86400000);
      const day = iso(d);
      const { data: have } = await admin.from('fx_rates').select('currency,forex_buying,forex_selling').eq('rate_date', day);
      if (have && have.length) {
        const rates: Record<string, number> = {};
        for (const r of have) rates[r.currency] = Number(r.forex_selling);
        return json({ requested: want, rate_date: day, rates, source: 'TCMB' });
      }
      const dow = d.getUTCDay();
      if (dow === 0 || dow === 6) continue;
      const isToday = day === iso(lim);
      const path = isToday ? 'today.xml'
        : `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}/${pad(d.getUTCDate())}${pad(d.getUTCMonth() + 1)}${d.getUTCFullYear()}.xml`;
      const r = await fetch(`https://www.tcmb.gov.tr/kurlar/${path}`);
      if (!r.ok) continue;
      const xml = await r.text();
      const tm = xml.match(/Tarih="(\d{2})\.(\d{2})\.(\d{4})"/);
      const bdate = tm ? `${tm[3]}-${tm[2]}-${tm[1]}` : day;
      if (isToday && bdate !== day) continue; // bugünün bülteni henüz yayımlanmadı
      const p = parse(xml);
      if (!Object.keys(p).length) continue;
      await admin.from('fx_rates').upsert(Object.entries(p).map(([c, v]) =>
        ({ rate_date: bdate, currency: c, forex_buying: v.buy, forex_selling: v.sell, source: 'TCMB', fetched_at: new Date().toISOString() })));
      const rates: Record<string, number> = {};
      for (const [c, v] of Object.entries(p)) rates[c] = v.sell;
      return json({ requested: want, rate_date: bdate, rates, source: 'TCMB' });
    }
    return json({ error: 'TCMB kuru bulunamadı; kuru elle girebilirsiniz.' }, 404);
  } catch (e) {
    return json({ error: 'Kur alınamadı; kuru elle girebilirsiniz.', detail: String(e) }, 500);
  }
});
