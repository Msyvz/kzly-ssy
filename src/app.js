import { createClient } from '@supabase/supabase-js';
import { parseMail } from './mail.js';
import { readXlsx, xlDate } from './xlsx.js';
import { logo, coLogo, CO_LOGOS, IMG } from './brand.js';

// ---------------------------------------------------------------- ayarlar
const SUPABASE_URL = 'https://wjuzgxgezhzplmzbywtm.supabase.co';
const SUPABASE_KEY = 'sb_publishable_LOoFrsDGGb_3663a4wnE0Q_qqcQKYLu'; // herkese açık anahtar; güvenlik RLS kurallarıyla sağlanır
// ---------------------------------------------------------------- önbellek
// Okunan listeler kısa süre bellekte tutulur. Veri değiştiren her istek (kayıt, silme, rpc) önbelleği geçersiz kılar,
// böylece kaydettikten sonra her zaman güncel veri gelir; yalnızca sayfa geçişlerinde aynı veri tekrar çekilmez.
const READ_RPC = new Set(['missing_info', 'weekly_report', 'deleted_items', 'my_digest', 'cc_headcount', 'backup_settings', 'leave_items']);
let MUT = 0;
const CACHE = new Map();
const cacheClear = () => CACHE.clear();
const cached = (key, ttl, fn) => {
  const c = CACHE.get(key);
  if (c && c.at > MUT && Date.now() - c.at < ttl) return c.p;
  const e = { at: Date.now(), p: null };
  e.p = Promise.resolve().then(fn);
  e.p.catch(() => { if (CACHE.get(key) === e) CACHE.delete(key); });
  CACHE.set(key, e);
  return e.p;
};
const isMut = (url, m) => {
  if (!m || m === 'GET' || m === 'HEAD') return false;
  const u = String(url);
  if (!/\/(rest|functions|storage)\/v1\//.test(u)) return false;
  if (/\/functions\/v1\/weekly-report/.test(u)) return false; // rapor durumu / önizleme / gönderim: listelenen veriyi değiştirmez
  const r = u.match(/\/rpc\/([a-z_]+)/);
  return !(r && READ_RPC.has(r[1]));
};
const sbFetch = async (url, o = {}) => {
  const mut = isMut(url instanceof Request ? url.url : url, (o.method || (url instanceof Request ? url.method : 'GET')).toUpperCase());
  if (mut) { MUT = Date.now(); cacheClear(); }
  try { return await fetch(url, o); } finally { if (mut) { MUT = Date.now(); cacheClear(); } }
};
const sb = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true }, global: { fetch: sbFetch } });
sb.auth.onAuthStateChange((ev) => { if (ev === 'SIGNED_OUT' || ev === 'SIGNED_IN' || ev === 'USER_UPDATED') { MUT = Date.now(); cacheClear(); } });
window.__sb = sb;

// ---------------------------------------------------------------- sözlükler
const TYPES = { proje: 'Proje', gorev: 'Görev', cr: 'Talep / İstek', talep: 'Satın Alma', surec: 'Süreç' };
const STATUS = { planlama: 'Planlamada', yapilacak: 'Yapılacak', devam: 'Devam Ediyor', test: 'Testte', bekliyor: 'Bekliyor', tamamlandi: 'Tamamlandı', iptal: 'İptal' };
const STATUS_COLOR = { planlama: '#7C6FD0', devam: '#E01A22', test: '#1F3A68', bekliyor: '#E8A317', tamamlandi: '#2E9E5B', yapilacak: '#C9CED6', iptal: '#8A91A0' };
const PRIO = { kritik: 'Kritik', yuksek: 'Yüksek', orta: 'Orta', dusuk: 'Düşük' };
const WAIT = { yok: 'Kimse', biz: 'Biz (ekip)', tedarikci: 'Tedarikçi', musteri: 'Müşteri / Birim', onay: 'Onay' };
const NOTE_T = { guncelleme: 'Güncelleme', tikanma: 'Tıkanma', cozum: 'Çözüm' };
const CR_STAGES = { yeni: 'Yeni', analiz: 'Analiz', tahmin: 'Tahmin', onaylandi: 'Onaylandı', reddedildi: 'Reddedildi', gelistirme: 'Geliştirme', uat: 'UAT', canli: 'Canlı', kapandi: 'Kapandı' };
const CR_CAT = { hata: 'Hata', iyilestirme: 'İyileştirme', yeni: 'Yeni özellik', yasal: 'Yasal' };
const REQ_T = { donanim: 'Donanım', lisans: 'Lisans' };
const APPROVAL = { onaylandi: 'Onaylandı', reddedildi: 'Reddedildi' };
const ACT_T = { aksiyon: 'Aksiyon', gorev: 'Görev', onay: 'Onay', takip: 'Takip' };
const ACT_ICON = { aksiyon: 'check', gorev: 'task', onay: 'shield', takip: 'eye' };
const ROLES = { admin: 'Yönetici', ssgy: 'SSGY Ekibi', sirket: 'Şirket Kullanıcısı', kisi: 'Kişi (girişsiz)', manager: 'SSGY Ekibi (eski: Birim Müdürü)', member: 'Ekip Üyesi (eski)' };
const USE_TERMS = { '': 'Süresiz', m1: '1 ay', m3: '3 ay', m6: '6 ay', m12: '1 yıl', tarih: 'Tarih seçeceğim' };
const termEnd = (m) => { const d = new Date(); d.setMonth(d.getMonth() + Number(String(m).replace('m', ''))); return isoD(d); };
const expInfo = (p) => { if (!p.expires_at) return '<small class="muted">Süresiz</small>'; const n = Math.round((dt(p.expires_at) - today()) / 864e5); return n < 0 ? '<small class="late">Süresi doldu</small>' : `<small class="${n <= 7 ? 'late' : 'muted'}">${n === 0 ? 'Bugün son gün' : n + ' gün kaldı'}</small>`; };
const ROLE_NEW = { admin: 'Yönetici', ssgy: 'SSGY Ekibi', sirket: 'Şirket Kullanıcısı', kisi: 'Kişi (girişsiz)' };
const PLAN_TYPES = ['proje', 'gorev', 'surec'];
const CUR = { TRY: 'TL (₺)', USD: 'USD ($)', EUR: 'EUR (€)', GBP: 'GBP (£)' };
const EFF_U = { gun: 'Adam/Gün', saat: 'Adam/Saat' };
const EFF_S = { gun: 'gün', saat: 'saat' };
const REQ_KIND = { donanim: 'Donanım', gelistirme: 'Geliştirme', lisans: 'Lisans' };
const CAT_KIND = { donanim: 'Donanım', lisans: 'Lisans' };
const MPER = { aylik: 'Aylık', '3aylik': '3 Aylık', '6aylik': '6 Aylık', yillik: 'Yıllık' };
const MPER_M = { aylik: 1, '3aylik': 3, '6aylik': 6, yillik: 12 };
const ASSET_T = { kamera: 'Kamera', nvr: 'Kayıt Cihazı (NVR/DVR)', sunucu: 'Sunucu', ag_cihazi: 'Ağ Cihazı (switch/modem)', ups: 'UPS', yazici: 'Yazıcı', el_terminali: 'El Terminali', barkod_okuyucu: 'Barkod Okuyucu', masaustu: 'Masaüstü PC', dizustu: 'Dizüstü PC', mobil: 'Mobil Cihaz', lisansli_cihaz: 'Lisanslı Cihaz', diger: 'Diğer' };
const ASSET_ST = { stokta: 'Stokta', zimmetli: 'Kullanımda / Zimmetli', arizada: 'Arızada', serviste: 'Serviste', hurda: 'Hurda', kayip: 'Kayıp' };
const num = (v) => (v == null || v === '' ? null : Number(v));
const toTry = (amt, cur, rate) => (amt == null ? null : cur === 'TRY' || !cur ? Number(amt) : Number(amt) * Number(rate || 0));
const addMonths = (iso, m) => { if (!iso) return null; const d = dt(iso); const day = d.getDate(); d.setDate(1); d.setMonth(d.getMonth() + m); d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate())); return isoD(d); };
const isoD = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const isoToday = () => isoD(today());
// bakım: garanti bitince başlar; bir sonraki fatura tarihi
function nextBill(p) {
  if (!p.maintenance_start || !p.maintenance_cost) return null;
  const m = MPER_M[p.maintenance_period] || 12; let d = p.maintenance_start, t = isoToday(), i = 0;
  while (d < t && i++ < 600) d = addMonths(d, m);
  if (p.maintenance_end && d > p.maintenance_end) return null;
  return d;
}
const yearlyMaint = (p) => (p.maintenance_cost ? Number(p.maintenance_cost) * (12 / (MPER_M[p.maintenance_period] || 12)) : 0);
const warrantyLeft = (end) => { if (!end) return null; return Math.ceil((dt(end) - today()) / 864e5); };
const warH = (end) => { const d = warrantyLeft(end); if (d == null) return '<span class="muted">Garanti yok</span>'; return d < 0 ? `<span class="tag t-yapilacak">Garanti bitti · ${fD(end)}</span>` : d <= 60 ? `<span class="tag t-bekliyor">${d} gün kaldı · ${fD(end)}</span>` : `<span class="tag t-tamamlandi">Garantili · ${fD(end)}</span>`; };

// TCMB döviz kuru (sunucu fonksiyonu üzerinden; aynı gün için önbellek)
const FX = {};
async function getRate(cur, date) {
  if (!cur || cur === 'TRY') return { rate: 1 };
  const d = date || isoToday();
  if (!FX[d]) {
    FX[d] = (async () => {
      const { data, error } = await sb.functions.invoke('kur-getir', { body: { date: d } });
      let msg = data?.error;
      if (error) { try { msg = (await error.context.json()).error; } catch { msg = 'Kur servisine ulaşılamadı; kuru elle girebilirsiniz.'; } }
      if (msg) throw new Error(msg);
      return data;
    })();
    FX[d].catch(() => delete FX[d]);
  }
  const r = await FX[d];
  if (!r.rates?.[cur]) throw new Error(cur + ' kuru bulunamadı; elle girin.');
  return { rate: r.rates[cur], rate_date: r.rate_date };
}
// para birimi + kur alanı (form içinde). pre: alan ön eki (ör. "cr."), dateName: kurun alınacağı tarih alanı
function fxFields(pre, cur, rate, o = {}) {
  return `<div class="fld"><label>Para Birimi</label><select name="${pre}currency" ${o.dis ? 'disabled' : ''}>${opts(CUR, cur || 'TRY')}</select></div>
  <div class="fld full fxf" ${!cur || cur === 'TRY' ? 'style="display:none"' : ''}><label>Döviz Kuru (1 birim = ₺) <span class="fxinfo muted" style="font-weight:500"></span></label><div class="lnk"><input name="${pre}fx_rate" type="number" step="0.0001" min="0" value="${esc(rate ?? '')}" ${o.dis ? 'disabled' : ''}>${o.dis ? '' : `<button type="button" class="btn sm o fxbtn" title="TCMB döviz satış kurunu getir">TCMB</button>`}</div></div>`;
}
function bindFx(form, pre, dateName, onChange) {
  const cs = form.querySelector(`[name="${pre}currency"]`), rt = form.querySelector(`[name="${pre}fx_rate"]`);
  if (!cs || !rt) return;
  const box = rt.closest('.fxf'), info = box.querySelector('.fxinfo'), btn = box.querySelector('.fxbtn');
  const fetchRate = async (force) => {
    const cur = cs.value; if (cur === 'TRY') return;
    if (rt.value && !force) return;
    const dEl = dateName && form.querySelector(`[name="${dateName}"]`);
    info.textContent = '· TCMB kuru alınıyor…';
    try { const r = await getRate(cur, dEl?.value || null); rt.value = Number(r.rate).toFixed(4); info.textContent = `· TCMB ${fD(r.rate_date)} satış kuru (değiştirebilirsiniz)`; onChange && onChange(); }
    catch (e) { info.textContent = '· ' + e.message; }
  };
  cs.addEventListener('change', () => { box.style.display = cs.value === 'TRY' ? 'none' : ''; rt.value = ''; fetchRate(true); onChange && onChange(); });
  rt.addEventListener('input', () => { info.textContent = '· elle girildi'; onChange && onChange(); });
  btn && (btn.onclick = () => fetchRate(true));
  if (dateName) form.querySelector(`[name="${dateName}"]`)?.addEventListener('change', () => cs.value !== 'TRY' && fetchRate(true));
  if (cs.value !== 'TRY' && !rt.value) fetchRate(true);
}
const listOf = (t) => (t === 'cr' ? ['#/kayitlar?tur=cr', 'Talep ve İstekler'] : t === 'talep' ? ['#/kayitlar?tur=talep', 'Satın Alma Talepleri'] : ['#/kayitlar', 'Projeler ve Planlar']);
const OPEN = (w) => !['tamamlandi', 'iptal'].includes(w.status);

// ---------------------------------------------------------------- yardımcılar
const ROOT = () => document.getElementById('root');
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ico = (n) => `<svg class="i"><use href="#${n}"/></svg>`;
const rc = (w) => (w?.ref_code || 'SSY-' + String(w?.item_no ?? '').padStart(4, '0'));
const code = (n) => { const w = (S.items || []).find((x) => x.item_no === n); return w ? rc(w) : '#' + n; };
const today = () => new Date(new Date().toDateString());
const dt = (v) => (v ? new Date(v.length === 10 ? v + 'T00:00:00' : v) : null);
const fD = (v) => (v ? dt(v).toLocaleDateString('tr-TR') : '—');
// bitiş: kesin tarih yoksa planlama aşamasındaki tahmini bitiş (~)
const startH = (w) => (w.status === 'planlama' && w.est_start_date ? `<span class="est" title="Planlamada · tahmini başlangıç">~${fD(w.est_start_date)}</span>` : fD(w.start_date));
// planlamada iki tahmini tarih zorunlu
const planErr = (v) => (v.status !== 'planlama' ? '' : !v.est_start_date || !v.est_due_date ? 'Planlamada durumunda tahmini başlangıç ve tahmini bitiş tarihleri zorunludur.' : v.est_due_date < v.est_start_date ? 'Tahmini bitiş, tahmini başlangıçtan önce olamaz.' : '');
const dueH = (w) => (w.due_date ? fD(w.due_date) : w.est_due_date ? `<span class="est" title="Planlamada · tahmini bitiş">~${fD(w.est_due_date)}</span>` : '—');
const dueT = (w) => (w.due_date ? fD(w.due_date) : w.est_due_date ? `~${fD(w.est_due_date)} (tahmini)` : '—');
const fDT = (v) => (v ? dt(v).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
const daysSince = (v) => (v ? Math.max(0, Math.floor((today() - dt(new Date(v).toDateString())) / 864e5)) : 0);
const money = (v, c = 'TRY') => (v == null || v === '' ? '—' : Number(v).toLocaleString('tr-TR', { minimumFractionDigits: 0, maximumFractionDigits: 2 }) + (c === 'TRY' ? ' ₺' : ' ' + c));
const initials = (s) => (String(s || '').replace(/\[[^\]]*\]/g, ' ').split(/[^\p{L}\p{N}]+/u).filter(Boolean).slice(0, 2).map((x) => x[0].toLocaleUpperCase('tr-TR')).join('') || '?');
const isLate = (w) => OPEN(w) && w.due_date && dt(w.due_date) < today();
// süre hesapları: başlangıç tarihi (boşsa açılış tarihi) → bitiş tarihi (boşsa tamamlanma tarihi)
const wStart = (w) => w.start_date || isoD(new Date(w.created_at));
const wEnd = (w) => (w.status === 'tamamlandi' ? w.due_date || (w.completed_at ? isoD(new Date(w.completed_at)) : null) : null);
const opts = (map, sel, empty) => (empty != null ? `<option value="">${esc(empty)}</option>` : '') + Object.entries(map).map(([k, v]) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${esc(v)}</option>`).join('');

function toast(msg, bad) {
  const t = document.createElement('div');
  t.className = 'toast' + (bad ? ' bad' : '');
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), bad ? 5000 : 2500);
}
const DOC_ERR = { documents_title_chk: 'Başlık 1–300 karakter olmalı.', documents_link_chk: 'Bağlantı http:// veya https:// ile başlamalı.', documents_body_chk: 'Metin çok uzun (en çok 200.000 karakter).', documents_size_chk: 'Dosya 25 MB sınırını aşıyor.', documents_content_chk: 'Dosya, metin ya da bağlantıdan en az biri olmalı.', documents_path_chk: 'Dosya yolu geçersiz.' };
function trErr(e) {
  const m = e?.message || String(e);
  { const k = Object.keys(DOC_ERR).find((x) => m.includes(x)); if (k) return DOC_ERR[k]; }
  if (/row-level security/.test(m) && /documents|objects/.test(m)) return 'Bu kayda doküman ekleme yetkiniz yok (kaydın sorumlusu, atananı ya da yönetici olmalısınız).';
  if (/blocked_needs_reason/.test(m)) return 'Tıkalı işaretlenen kayıtta tıkanma nedeni ve "kimi bekliyoruz" alanı dolu olmalı.';
  if (/Bağlı aksiyon aynı kayda|yalnızca/.test(m)) return m;
  if (/assets_serial_no_key/.test(m)) return 'Bu seri numarası zaten kayıtlı.';
  if (/assets_company_id_asset_tag_key/.test(m)) return 'Bu demirbaş numarası zaten kayıtlı.';
  if (/vendors_tax_no_uq/.test(m)) return 'Bu VKN ile kayıtlı bir tedarikçi zaten var.';
  if (/violates foreign key.*vendor/i.test(m)) return 'Bu tedarikçiye bağlı kayıtlar var.';
  if (/cost_centers_code_uq/.test(m)) return 'Bu kodla kayıtlı bir masraf yeri zaten var.';
  if (/cost_projects_code_uq/.test(m)) return 'Bu numarayla kayıtlı bir PYI proje zaten var.';
  if (/cost_center_dist_receiver_id_fkey/.test(m)) return 'Bu masraf yeri bir sanal merkezin dağıtım anahtarında alıcı. Silmek yerine pasif yapın ya da önce anahtardan çıkarın.';
  if (/itf_route_to_cc_id_fkey/.test(m)) return 'Bu masraf yeri bir IT faturası yönlendirme kuralında hedef. Önce kuralı silin.';
  if (/cost_allocations_cost_center_id_fkey/.test(m)) return 'Bu masraf yeri dağılımlarda kullanılıyor; silmek yerine pasif yapın.';
  if (/cost_allocations_cost_project_id_fkey/.test(m)) return 'Bu PYI proje dağılımlarda kullanılıyor; silmek yerine pasif yapın.';
  if (/cost_center_projects_pkey/.test(m)) return 'Bu PYI zaten bu masraf yerine bağlı.';
  if (/cost_alloc_uq/.test(m)) return 'Aynı masraf yeri ve PYI iki kez seçilmiş.';
  if (/Masraf merkezi dağılımının|danışmanlık birim fiyatı|Seçilen PYI/.test(m)) return m.replace('Masraf merkezi dağılımının', 'Masraf yeri dağılımının');
  if (/contracts_title_chk/.test(m)) return 'Sözleşme adı boş olamaz.';
  if (/contracts_dates_chk/.test(m)) return 'Bitiş tarihi başlangıçtan önce olamaz.';
  if (/contracts_notice_chk/.test(m)) return 'Bildirim süresi 0–730 gün arasında olmalı.';
  if (/contracts_renew_chk/.test(m)) return 'Yenileme süresi 1–120 ay arasında olmalı.';
  if (/contracts_amount_chk/.test(m)) return 'Bedel negatif olamaz.';
  if (/row-level security|permission denied/i.test(m)) return 'Bu işlem için yetkiniz yok.';
  if (/Invalid login/i.test(m)) return 'E-posta veya şifre hatalı.';
  if (/banned/i.test(m)) return 'Bu hesap sisteme girişe kapalıdır. Yöneticinize başvurun.';
  if (/should be different/i.test(m)) return 'Yeni şifre eskisinden farklı olmalı.';
  if (/Password should be at least|weak password/i.test(m)) return 'Şifre çok zayıf: en az 10 karakter; büyük harf, küçük harf, rakam ve sembol (ör. ! ? * -) içermeli.';
  if (/reauthentication|session.*missing|Auth session missing/i.test(m)) return 'Oturum süresi doldu. Çıkış yapıp yeniden girin.';
  if (/Email not confirmed/i.test(m)) return 'E-posta adresi henüz onaylanmamış. Yöneticinize başvurun.';
  if (/Failed to fetch|NetworkError/i.test(m)) return 'Sunucuya ulaşılamadı. İnternet bağlantınızı kontrol edin.';
  return m;
}

// ---------------------------------------------------------------- mobil kart tablolar
// .mc tablolarında her hücreye sütun başlığını etiket olarak yazar; telefonda (CSS) satırlar karta dönüşür.
const mcLabel = (tb) => {
  const hs = [...tb.querySelectorAll(':scope > thead > tr:last-child > th')].map((h) => (h.childNodes[0]?.textContent || h.textContent).trim());
  tb.querySelectorAll(':scope > tbody > tr').forEach((tr) => {
    let i = 0;
    for (const td of tr.children) { const span = td.colSpan || 1; if (span > 1) td.classList.add('mc-wide'); else if (!td.hasAttribute('data-l')) td.setAttribute('data-l', hs[i] || ''); i += span; }
  });
};
let mcRaf = 0;
new MutationObserver(() => { if (mcRaf) return; mcRaf = requestAnimationFrame(() => { mcRaf = 0; document.querySelectorAll('table.mc').forEach((tb) => { const n = tb.rows.length; if (tb._mcN !== n || tb.querySelector(':scope > tbody > tr > td:not([data-l]):not(.mc-wide)')) { tb._mcN = n; mcLabel(tb); } }); }); })
  .observe(document.documentElement, { childList: true, subtree: true });

// ---------------------------------------------------------------- durum
const S = { catalog: [], session: null, me: null, profiles: [], companies: [], vendors: [], pmap: {}, items: null, actions: [], actionsReady: true, co: null };

// ---------------------------------------------------------------- şirket bağlamı (Denge Grubu)
// S.co: seçili şirket (null = tüm şirketler). Şirkete bağlı tablolarda okuma seçili şirkete süzülür,
// yeni kayıtlara şirket otomatik yazılır. Tedarikçi ve katalog grup genelidir, süzülmez.
const CO_TABLES = new Set(['work_items', 'actions', 'risks', 'contracts', 'cost_centers', 'cost_projects', 'itf_periods', 'itf_services', 'vendor_products', 'assets', 'licenses', 'locations', 'financial_records', 'cost_report', 'cost_report_dist', 'itf_alloc', 'itf_alloc_dist', 'itf_alloc_routed']);
const CO_INHERIT = { work_items: 'parent_id', actions: 'work_item_id', risks: 'work_item_id' }; // üst kayıttan şirket alır
const CO_KEY = 'ssy_co';
const rawFrom = sb.from.bind(sb);
// hata dönen, zincirlenebilir sahte sorgu (ör. .insert().select().single())
const failQ = (message) => { const r = { data: null, error: { message } }; const p = new Proxy(function () {}, { get: (_, k) => (k === 'then' ? (a, b) => Promise.resolve(r).then(a, b) : () => p), apply: () => p }); return p; };
// Taslak kayıtlar (ve aksiyon, risk, doküman, WBS'leri) yalnızca kayıt/tarihçe/taslaklar sayfalarında okunur; raporlara, panoya, listelere düşmez
const DRAFT_TABLES = new Set(['work_items', 'actions', 'risks', 'documents', 'wbs_items', 'cost_report']);
const noDraft = (q) => (S.incDraft ? q : q.eq('is_draft', false));
sb.from = (t) => {
  const b = rawFrom(t);
  const co = CO_TABLES.has(t), dr = DRAFT_TABLES.has(t);
  if (!co && !dr) return b;
  const sel = b.select.bind(b), ins = b.insert.bind(b), ups = b.upsert.bind(b);
  b.select = (...a) => { let r = sel(...a); if (co && S.co) r = r.eq('company_id', S.co); return dr ? noDraft(r) : r; };
  if (!co) return b;
  const fill = (rows) => {
    const arr = Array.isArray(rows) ? rows : [rows];
    for (const r of arr) {
      if (!r || r.id || r.company_id) continue;
      if (CO_INHERIT[t] && r[CO_INHERIT[t]]) continue;
      if (!S.co) return null;
      r.company_id = S.co;
    }
    return rows;
  };
  const NOCO = 'Tüm şirketler görünümünde yeni kayıt eklenemez. Üst bardaki şirket seçiminden bir şirket seçip tekrar deneyin.';
  b.insert = (rows, o) => (fill(rows) ? ins(rows, o) : failQ(NOCO));
  b.upsert = (rows, o) => (fill(rows) ? ups(rows, o) : failQ(NOCO));
  return b;
};
const coById = (id) => (S.companies || []).find((c) => c.id === id);
const coCur = () => coById(S.co);
const coShort = (c) => (c ? c.short_name || c.name.replace(/^(Türk )?Kızılay /i, '') : 'Tüm şirketler');
const canPickCo = () => !isSirket();
// seçili şirketi değiştir: verileri yeniden yükle, iskeleti ve sayfayı yeniden çiz
async function setCo(id, o = {}) {
  S.co = id || null; cacheClear();
  try { localStorage.setItem(CO_KEY, id || 'all'); } catch (e) {}
  for (const k of Object.keys(S)) if (!['session', 'me', 'profiles', 'pmap', 'companies', 'vendors', 'co', 'recovery', 'curHash', 'prevHash', 'openTree', 'ticketReady'].includes(k)) delete S[k];
  Object.assign(S, { catalog: [], items: null, actions: [], actionsReady: true });
  if (o.boot) return;
  ROOT().innerHTML = `<div class="boot">${S.co ? coLogo(coCur()?.ref_prefix, 'lg-c') : logo('lg-c')}<i class="spin"></i></div>`;
  await loadRefs();
  shell();
  await route();
  if (o.msg) toast(o.msg);
}
const pname = (id) => { const p = S.pmap[id]; return p ? p.full_name || p.email : '—'; };
const itemRoot = (id) => { let w = id && itemById(id), n = 0; while (w && w.parent_id && itemById(w.parent_id) && n++ < 20) w = itemById(w.parent_id); return w ? w.id : null; };
// "Önce bitmesi gereken aksiyon" seçenekleri: bu kayıt → aynı proje → diğer açık aksiyonlar (döngü oluşturanlar hariç)
const depOptions = (wid, selfId, cur) => {
  const byId = Object.fromEntries(S.actions.map((x) => [x.id, x]));
  const waitsOnSelf = (x) => { let c = x, n = 0; while (c && c.depends_on && n++ < 200) { if (c.depends_on === selfId) return true; c = byId[c.depends_on]; } return false; };
  const ok = S.actions.filter((x) => x.id !== selfId && (x.status === 'acik' || x.id === cur) && !(selfId && waitsOnSelf(x)));
  const root = itemRoot(wid);
  const lbl = (x) => { const w = x.work_item_id && itemById(x.work_item_id); return `${x.ref_code || 'AKS'} · ${esc(x.title)} (${esc(pname(x.assignee_id))})${w ? ' — ' + esc(rc(w)) : ''}`; };
  const o = (x) => `<option value="${x.id}" ${x.id === cur ? 'selected' : ''}>${lbl(x)}</option>`;
  const g1 = ok.filter((x) => wid && x.work_item_id === wid);
  const g2 = ok.filter((x) => !g1.includes(x) && root && x.work_item_id && itemRoot(x.work_item_id) === root);
  const g3 = ok.filter((x) => !g1.includes(x) && !g2.includes(x));
  const grp = (t, a) => a.length ? `<optgroup label="${t}">${a.map(o).join('')}</optgroup>` : '';
  return `<option value="">— Yok</option>${grp('Bu kayıt', g1)}${grp('Aynı proje (üst / alt kayıtlar)', g2)}${grp('Diğer açık aksiyonlar', g3)}`;
};
const isAdmin = () => S.me?.role === 'admin' && S.me?.is_active;
const isManager = () => ['admin', 'manager', 'ssgy'].includes(S.me?.role) && S.me?.is_active;
const isSirket = () => S.me?.role === 'sirket' && S.me?.is_active;
const SIRKET_PATHS = ['/', '', '/gorevlerim', '/aksiyonlar', '/zaman-plani', '/bildirimler'];
const compName = (id) => (S.companies || []).find((c) => c.id === id)?.name || '';
const TEAM_EDIT = ['sahip', 'yonetici', 'teknik', 'uye'];
const onTeam = (w, uid = S.me?.id) => (w.project_team || []).some((t) => t.user_id === uid);
const canEdit = (w) => isManager() || (S.me?.is_active && !isSirket() && (w.owner_id === S.me.id || (w.work_assignees || []).some((a) => a.user_id === S.me.id) || (w.project_team || []).some((t) => t.user_id === S.me.id && TEAM_EDIT.includes(t.role))));

function loadRefs(force) {
  if (force) MUT = Date.now();
  return cached('refs', 60000, loadRefs0);
}
async function loadRefs0() {
  const [p, c, v] = await Promise.all([
    sb.from('profiles').select('*').order('full_name'),
    sb.from('companies').select('id,code,name,short_name,ref_prefix,sort,is_active').order('sort'),
    sb.from('vendors').select('*').order('name'),
  ]);
  S.profiles = p.data || []; S.companies = c.data || []; S.vendors = v.data || [];
  S.pmap = Object.fromEntries(S.profiles.map((x) => [x.id, x]));
  const [, , , , tk] = await Promise.all([loadActions().catch(() => {}), loadContracts().catch(() => {}), loadCatalog().catch(() => {}), loadCC().catch(() => {}), sb.from('change_requests').select('ticket_no').limit(1), loadRisks().catch(() => {})]);
  S.ticketReady = !tk.error;
}
function loadActions() { return cached('actions', 30000, loadActions0); }
async function loadActions0() {
  const { data, error } = await sb.from('actions').select('*').order('due_date', { ascending: true, nullsFirst: false });
  if (error) { S.actions = []; S.actionsReady = !/actions|42P01|PGRST20/.test(error.message + error.code) ; if (S.actionsReady) throw error; return []; }
  S.actionsReady = true; S.actions = data; return data;
}
const myOpenActions = () => S.actions.filter((a) => a.assignee_id === S.me.id && a.status === 'acik');
const actLate = (a) => a.status === 'acik' && a.due_date && dt(a.due_date) < today();
function loadItems() { return cached('items', 30000, loadItems0); }
async function loadItems0() {
  const { data, error } = await sb.from('work_items').select('*, work_assignees(user_id), project_team(user_id,role)').eq('is_deleted', false).order('item_no', { ascending: false });
  if (error) throw error;
  S.items = data;
  return data;
}

// ---------------------------------------------------------------- iskelet
const MENU = [
  ['grp', 'Genel'],
  ['home', 'Ana Sayfa', '#/'],
  ['chart', 'Yönetim Paneli', '#/panel'],
  ['bldg', 'Denge Grubu Paneli', '#/grup'],
  ['task', 'Görevlerim', '#/gorevlerim', 'mine'],
  ['check', 'Aksiyonlar', '#/aksiyonlar'],
  ['clock', 'Zaman Planı', '#/zaman-plani'],
  ['shield', 'Risk Kaydı', '#/riskler'],
  ['star', 'Haftalık Durum', '#/haftalik'],
  ['users', 'İzin ve İş Devri', '#/izinler'],
  ['chart', 'Ekip Gecikme Takibi', '#/ekip', 'mgr'],
  ['list', 'Projeler ve Planlar', '#/kayitlar', 'blocked'],
  ['task', 'WBS Planları', '#/wbs', '', 'sub'],
  ['cr', 'Talep ve İstekler', '#/kayitlar?tur=cr'],
  ['cart', 'Satın Alma Talepleri', '#/kayitlar?tur=talep'],
  ['edit', 'Taslaklar', '#/taslaklar', 'draft'],
  ['clip', 'Doküman Arşivi', '#/arsiv'],
  ['chat', 'Bekleyen Öneriler', '#/oneriler', 'sug'],
  ['grp', 'Varlık ve Maliyet'],
  ['truck', 'Tedarikçiler', '#/tedarikciler'],
  ['key', 'Sistemler ve Lisanslar', '#/sistemler'],
  ['device', 'Cihazlar', '#/cihazlar'],
  ['folder', 'Ürün Kataloğu', '#/katalog'],
  ['doc', 'Sözleşmeler', '#/sozlesmeler', 'ctr'],
  ['money', 'Masraf Merkezleri', '#/masraf-merkezleri'],
  ['chart', 'Maliyetler', '#/maliyetler'],
  ['money', 'Bütçe Takibi', '#/butce'],
  ['device', 'IT Fatura Kontrolü', '#/it-fatura', 'mgr'],
  ['grp', 'Diğer'],
  ['chart', 'Raporlar', '#/raporlar'],
  ['clock', 'Tatil Takvimi', '#/tatiller'],
  ['bldg', 'Şirket Kurulumu', '#/kurulum', 'mgr'],
  ['gear', 'Süreç KPI', '#/raporlar?r=kpi'],
  ['users', 'Kullanıcılar', '#/kullanicilar', 'admin'],
  ['folder', 'Silinen Kayıtlar', '#/silinenler', 'admin'],
];

const isDark = () => document.documentElement.dataset.theme === 'dark';
function setTheme(t) { if (t === 'dark') document.documentElement.dataset.theme = 'dark'; else delete document.documentElement.dataset.theme; try { localStorage.setItem('ssy_theme', t); } catch (e) {} }
function shell() {
  const me = S.me;
  ROOT().innerHTML = `
  <div class="app">
    <header class="topbar">
      <button class="hamb" id="hamb" aria-label="Menüyü aç / kapat" title="Menüyü aç / kapat">${ico('menu')}</button>
      <a class="brand" href="#/" title="Ana Sayfa">${S.co ? coLogo(coCur()?.ref_prefix, 'lg-w') : `<span class="dgw"><b>Denge Grubu</b><small>Tüm şirketler</small></span>`}</a>
      ${canPickCo() ? `<div class="cosw"><button type="button" class="cobtn" id="cobtn" title="Şirket değiştir" aria-haspopup="true">${ico('bldg')}<span>${esc(coShort(coCur()))}</span>${ico('down')}</button>
        <div class="comenu" id="comenu"><div class="cm-h">Şirket seçin</div>${S.companies.map((c) => `<a data-co="${c.id}" class="${c.id === S.co ? 'on' : ''}"><span class="cm-l">${coLogo(c.ref_prefix, 'lg-c')}</span><span>${esc(c.name)}</span>${c.id === S.co ? ico('check') : ''}</a>`).join('')}
        <a data-co="all" class="${S.co ? '' : 'on'}"><span class="cm-l cm-i">${ico('bldg')}</span><span>Denge Grubu · Tüm şirketler</span>${S.co ? '' : ico('check')}</a></div></div>` : ''}
      <div class="tb-title">Sistem ve Süreç Geliştirme Yönetimi</div>
      <span class="sp"></span>
      <button class="nbtn srch" id="srch" aria-label="Hızlı arama" title="Hızlı arama (Ctrl+K)">${ico('search')}<span class="sl">Ara…</span><kbd>Ctrl K</kbd></button>
      <div class="nbell"><button class="nbtn" id="nbtn" aria-label="Bildirimler" title="Bildirimler">${ico('bell')}<span class="nb" id="nbn" style="display:none"></span></button><div class="npanel" id="npanel"></div></div>
      <div class="user" id="user"><span class="av">${esc(initials(me.full_name || me.email))}</span>
        <div><b>${esc(me.full_name || me.email)}</b><small>${ROLES[me.role] || 'Ekip Üyesi'}</small></div>
        <span class="chev">${ico('down')}</span>
        <div class="umenu" id="umenu"><div style="padding:8px 10px;font-size:12px" class="muted">${esc(me.email)}</div><a id="mailt">${ico('mail')}<span id="mailL">${mailLbl()}</span></a><a id="theme">${ico('moon')}<span id="themeL">${isDark() ? 'Açık Tema' : 'Karanlık Tema'}</span></a><a id="pwch">${ico('lock')}Şifremi Değiştir</a><a id="logout">${ico('out')}Çıkış Yap</a></div>
      </div>
    </header>
    <nav class="side" id="side"></nav>
    <div class="drawer-bg" id="dbg"></div>
    <main class="main" id="main"></main>
    <nav class="tabbar">
      <a href="#/" data-t="home">${ico('home')}Ana Sayfa</a>
      <a href="#/kayitlar" data-t="list">${ico('list')}Projeler</a>
      <a href="#/yeni" class="fab" aria-label="Yeni kayıt">${ico('plus')}</a>
      <a href="#/kayitlar?tur=cr" data-t="cr">${ico('cr')}Talepler</a>
      <a href="#/gorevlerim" data-t="mine">${ico('task')}Görevlerim</a>
    </nav>
  </div>`;
  const side = $('#side'), dbg = $('#dbg');
  const close = () => { side.classList.remove('open'); dbg.classList.remove('open'); };
  const app = $('.app'); app.classList.toggle('mini', lsJ('ssy_side_mini', false));
  $('#hamb').onclick = () => {
    if (window.matchMedia('(max-width:820px)').matches) { side.classList.add('open'); dbg.classList.add('open'); return; }
    const m = !app.classList.contains('mini'); app.classList.toggle('mini', m); lsS('ssy_side_mini', m); const mm = $('#main'); if (mm) setTimeout(() => renderCharts(mm), 220);
  };
  dbg.onclick = close;
  side.onclick = (e) => {
    const fv = e.target.closest('[data-fav]');
    if (fv) { e.preventDefault(); e.stopPropagation(); const f = lsJ('ssy_favs', []), k = fv.dataset.fav; lsS('ssy_favs', f.includes(k) ? f.filter((x) => x !== k) : [...f, k]); renderSide(); return; }
    const gb = e.target.closest('[data-grp]');
    if (gb) { const c = lsJ('ssy_side_closed', []), k = gb.dataset.grp; lsS('ssy_side_closed', c.includes(k) ? c.filter((x) => x !== k) : [...c, k]); renderSide(); return; }
    if (e.target.closest('a')) close();
  };
  $('#user').onclick = (e) => { e.stopPropagation(); $('#comenu')?.classList.remove('open'); $('#umenu').classList.toggle('open'); };
  if ($('#cobtn')) {
    $('#cobtn').onclick = (e) => { e.stopPropagation(); $('#umenu').classList.remove('open'); $('#comenu').classList.toggle('open'); };
    $('#comenu').onclick = (e) => {
      const a = e.target.closest('[data-co]'); if (!a) return;
      e.stopPropagation(); $('#comenu').classList.remove('open');
      const id = a.dataset.co === 'all' ? null : a.dataset.co;
      if (id === S.co) return;
      if (S.dirty && !confirm(DIRTY_MSG)) return;
      S.dirty = false;
      // kayıt detayındaysanız (başka şirketin kaydı olabilir) ana sayfaya dön
      if (/^#\/(kayit\/|yeni)/.test(location.hash)) { S.skipHash = true; location.hash = '#/'; }
      setCo(id, { msg: id ? coById(id).name + ' seçildi' : 'Tüm şirketler görünümü' });
    };
  }
  initNotifs();
  $('#srch').onclick = (e) => { e.stopPropagation(); openCmdK(); };
  document.addEventListener('click', () => { $('#umenu')?.classList.remove('open'); $('#comenu')?.classList.remove('open'); });
  $('#mailt').onclick = (e) => { e.stopPropagation(); toggleDigest(); };
  $('#theme').onclick = (e) => { e.stopPropagation(); setTheme(isDark() ? 'light' : 'dark'); $('#themeL').textContent = isDark() ? 'Açık Tema' : 'Karanlık Tema'; const m = $('#main'); if (m) renderCharts(m); };
  $('#logout').onclick = async () => { try { localStorage.removeItem(CO_KEY); } catch (e) {} await sb.auth.signOut(); location.hash = '#/'; boot(); };
  $('#pwch').onclick = (e) => { e.stopPropagation(); $('#umenu').classList.remove('open'); pwChangeForm(); };
}

const lsJ = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) || d; } catch (e) { return d; } };
const lsS = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
function renderSide() {
  if (!$('#side')) return; // oturum kapandıysa (ör. zaman aşımı) menü yok
  const h = location.hash || '#/';
  const blocked = (S.items || []).filter((w) => OPEN(w) && w.is_blocked && PLAN_TYPES.includes(w.item_type)).length;
  const ctrN = (S.contracts || []).filter(ctrNeed).length;
  const mineN = myOpenActions().filter((a) => a.action_type === 'onay' || actLate(a) || (a.due_date && dt(a.due_date) <= today())).length + (S.actions || []).filter((a) => kcCanDecide(a)).length;
  const vis = isSirket() ? [['grp', 'Şirket Projeleri'], ['home', 'Projelerim', '#/'], ['task', 'Görevlerim', '#/gorevlerim', 'mine'], ['check', 'Aksiyonlar', '#/aksiyonlar'], ['clock', 'Zaman Planı', '#/zaman-plani']]
    : MENU.filter((m) => (m[3] !== 'admin' || isAdmin()) && (m[3] !== 'mgr' || isManager()) && (m[2] !== '#/grup' || !S.co));
  const isOn = (m) => m[2] === '#/' ? h === '#/' || h === '' || h.startsWith('#/?') : m[2] === '#/tedarikciler' ? h.startsWith('#/tedarikci') : h === m[2] || (m[2] === '#/kayitlar' && h.startsWith('#/kayitlar') && !/tur=(cr|talep|hepsi)/.test(h)) || (h.startsWith(m[2]) && m[2] !== '#/kayitlar' && !(m[2] === '#/raporlar' && h.startsWith('#/raporlar?r=kpi')));
  if (S.sugN === undefined && S.me && !S.sugLoad && !isSirket()) { S.sugLoad = true; sugCount().then((n) => { S.sugN = n; S.sugLoad = false; renderSide(); }, () => { S.sugN = 0; S.sugLoad = false; }); }
  if (S.draftN === undefined && S.me && !S.draftLoad && !isSirket()) { S.draftLoad = true; rawFrom('work_items').select('id', { count: 'exact', head: true }).eq('is_draft', true).eq('is_deleted', false).then((r) => { S.draftN = r.count || 0; S.draftLoad = false; renderSide(); }, () => { S.draftN = 0; S.draftLoad = false; }); }
  const badge = (m) => m[3] === 'draft' && S.draftN ? `<span class="n" title="Taslak kayıt">${S.draftN}</span>` : m[3] === 'sug' && S.sugN ? `<span class="n" title="Onay bekleyen öneri">${S.sugN}</span>` : m[3] === 'mine' && mineN ? `<span class="n" title="Bugün / gecikmiş aksiyon ve bekleyen onay">${mineN}</span>` : m[3] === 'blocked' && blocked ? `<span class="n" title="Tıkalı kayıt">${blocked}</span>` : m[3] === 'ctr' && ctrN ? `<span class="n" title="30 gün içinde fesih / yenileme kararı gereken sözleşme">${ctrN}</span>` : '';
  const favs = lsJ('ssy_favs', []), closed = lsJ('ssy_side_closed', []);
  const link = (m) => { const f = favs.includes(m[2]); return `<a href="${m[2]}" class="${isOn(m) ? 'on' : ''}${m[4] === 'sub' ? ' sdsub' : ''}" title="${m[1]}">${ico(m[0])}<span class="sl">${m[1]}</span>${badge(m)}<span class="fav ${f ? 'is' : ''}" data-fav="${m[2]}" role="button" title="${f ? 'Favorilerden çıkar' : 'Favorilere ekle'}">${ico('star')}</span></a>`; };
  const groups = []; let g = null;
  vis.forEach((m) => { if (m[0] === 'grp') { g = { name: m[1], items: [] }; groups.push(g); } else g.items.push(m); });
  const favItems = favs.map((f) => vis.find((m) => m[2] === f)).filter(Boolean);
  let html = favItems.length ? `<div class="grp fixed">${ico('star')}Favoriler</div><div class="gi">${favItems.map(link).join('')}</div>` : '';
  groups.forEach((gr) => {
    const hasOn = gr.items.some(isOn), shut = closed.includes(gr.name) && !hasOn;
    html += `<button type="button" class="grp tg ${shut ? 'shut' : ''}" data-grp="${esc(gr.name)}" aria-expanded="${!shut}">${gr.name}${ico('down')}</button><div class="gi ${shut ? 'off' : ''}">${gr.items.map(link).join('')}</div>`;
  });
  $('#side').innerHTML = html;
  $$('.tabbar a[data-t]').forEach((a) => a.classList.toggle('on', a.getAttribute('href') === h || (a.dataset.t === 'home' && (h === '#/' || h === ''))));
}

// ---------------------------------------------------------------- yönlendirme
async function route() {
  if (!S.me) return;
  const h = location.hash || '#/';
  if (S.curHash !== h) { S.prevHash = S.curHash; S.curHash = h; }
  S.dirty = false;
  const [path, qs] = h.slice(1).split('?');
  const q = new URLSearchParams(qs || '');
  const inc = /^\/(kayit|tarihce)\//.test(path) || path === '/taslaklar' || path === '/yeni';
  if (inc !== !!S.incDraft) { S.incDraft = inc; CACHE.clear(); S.allItems = null; }
  const main = $('#main');
  if (!main) return; // uygulama iskeleti henüz çizilmedi (giriş sürüyor); iskelet çizilince route yeniden çağrılır
  $('#side')?.classList.remove('open'); $('#dbg')?.classList.remove('open');
  main.innerHTML = skel();
  window.scrollTo(0, 0);
  try {
    if (isSirket() && !SIRKET_PATHS.includes(path) && !path.startsWith('/kayit/')) { main.innerHTML = `<div class="card empty">Bu sayfa şirket kullanıcılarına kapalıdır. <a href="#/">Projelerime dön</a></div>`; renderSide(); return; }
    if (isSirket() && (path === '/' || path === '')) await viewSirketHome(main);
    else if (path === '/' || path === '') await viewHome(main, q);
    else if (path === '/tedarikciler') await viewVendors(main);
    else if (path.startsWith('/tedarikci/')) await viewVendor(main, path.split('/')[2]);
    else if (path === '/sistemler') await viewProducts(main);
    else if (path === '/cihazlar') await viewAssets(main, q);
    else if (path === '/katalog') await viewCatalog(main);
    else if (path === '/zaman-plani') await viewPlan(main, q);
    else if (path === '/wbs') await viewWbsAll(main, q);
    else if (path === '/tatiller') await viewHolidays(main, q);
    else if (path === '/izinler') await viewLeaves(main, q);
    else if (path === '/ekip') await viewTeamDelay(main, q);
    else if (path === '/masraf-merkezleri') await viewCC(main);
    else if (path === '/maliyetler') await viewCosts(main, q);
    else if (path === '/butce') await viewBudget(main);
    else if (path === '/riskler') await viewRisks(main, q);
    else if (path === '/haftalik') await viewWeekly(main, q);
    else if (path === '/kayitlar') await viewList(main, q);
    else if (path === '/gorevlerim') await viewMine(main);
    else if (path === '/aksiyonlar') await viewActions(main, q);
    else if (path.startsWith('/kayit/')) await viewDetail(main, Number(path.split('/')[2]));
    else if (path === '/yeni') await viewNew(main, q);
    else if (path === '/kullanicilar' && isAdmin()) await viewUsers(main);
    else if (path === '/silinenler' && isAdmin()) await viewDeleted(main);
    else if (path === '/kurulum' && isManager()) await viewSetup(main);
    else if (path === '/sozlesmeler') await viewContracts(main);
    else if (path === '/arsiv') await viewDocs(main);
    else if (path === '/oneriler') await viewSuggestions(main, q);
    else if (path === '/taslaklar') await viewDrafts(main);
    else if (path.startsWith('/tarihce/')) await viewHistReport(main, Number(path.split('/')[2]));
    else if (path === '/raporlar') await viewReports(main, q);
    else if (path === '/it-fatura') await viewITF(main, q);
    else if (path === '/bildirimler') await viewNotifs(main, q);
    else if (path === '/panel') await viewDash(main);
    else if (path === '/grup') await viewGroup(main);
    else if (path.startsWith('/yakinda/')) viewSoon(main, decodeURIComponent(path.split('/')[2]));
    else main.innerHTML = '<div class="empty">Sayfa bulunamadı.</div>';
  } catch (e) {
    console.error(e);
    main.innerHTML = `<div class="card empty">Bir hata oluştu: ${esc(trErr(e))}</div>`;
  }
  renderSide();
}
// kaydedilmemiş değişiklik uyarısı
const DIRTY_MSG = 'Kaydedilmemiş değişiklikler var. Sayfadan çıkılsın mı?';
function trackDirty(form) { if (!form) return; const on = (e) => { if (e.target.closest('[data-nodirty]')) return; S.dirty = true; }; form.addEventListener('input', on); form.addEventListener('change', on); }
window.addEventListener('beforeunload', (e) => { if (S.dirty) { e.preventDefault(); e.returnValue = DIRTY_MSG; return DIRTY_MSG; } });
window.addEventListener('hashchange', (e) => {
  if (S.skipHash) { S.skipHash = false; return; }
  if (S.dirty && !confirm(DIRTY_MSG)) { S.skipHash = true; location.replace(e.oldURL); return; }
  S.dirty = false;
  document.querySelectorAll('.modal-bg,.qspop').forEach((m) => m.remove()); closeCmdK(); route();
});

// ---------------------------------------------------------------- ortak parçalar
// boş ekran: görsel + açıklama + yönlendirme
const emptyH = (msg, o = {}) => `<div class="empty big">${o.img === false ? '' : `<img class="eimg dimg" src="${IMG[o.img || 'docs']}" alt="" loading="lazy">`}<b>${msg}</b>${o.sub ? `<p>${o.sub}</p>` : ''}${o.cta ? `<div class="ecta">${o.cta}</div>` : ''}</div>`;
// yükleme iskeleti: içerik gelene kadar sayfanın şeklini gösterir
const skel = (k = 4, noHead) => `<div class="skel" aria-busy="true" aria-label="Yükleniyor">${noHead ? '' : '<div class="sk sk-h"></div><div class="sk sk-p"></div>'}<div class="sk-k">${'<div class="sk sk-c"></div>'.repeat(k)}</div><div class="sk-r"><div class="sk sk-b"></div><div class="sk sk-b"></div></div></div>`;
const tagS = (s) => `<span class="tag t-${s}">${STATUS[s] || s}</span>`;
// listede durum etiketine tıklayıp hızlıca değiştir (düzenleme yetkisi olanlar)
const tagQ = (w) => (canEdit(w) ? `<button type="button" class="qs" data-qs="${w.id}" title="Durumu değiştir">${tagS(w.status)}${ico('down')}</button>` : tagS(w.status));
const tagP = (p) => `<span class="pr p-${p}">${PRIO[p] || p}</span>`;
const whoH = (id, short) => { const n = pname(id); return `<div class="who"><span class="av s">${esc(initials(n))}</span>${esc(short ? n.split(' ')[0] + (n.split(' ')[1] ? ' ' + n.split(' ')[1][0] + '.' : '') : n)}</div>`; };
const lockH = (w) => (w.is_blocked && OPEN(w) ? `<span class="lock">${ico('lock')}${esc(WAIT[w.waiting_on] || '')} · ${daysSince(w.blocked_since)} gün</span>` : '');

function heroArt() {
  return `<div class="art" aria-hidden="true"><img class="h-photo" src="${IMG.heroPhoto}" alt=""></div>`;
}

// ---------------------------------------------------------------- ANA SAYFA (3 ayrı pano)
const PANO = { proje: ['Projeler ve Planlar', 'list'], talep: ['Talep ve İstekler', 'cr'], aksiyon: ['Aksiyon ve Görevler', 'task'] };
function donutH(parts, emptyHtml) {
  const total = parts.reduce((a, p) => a + p[1], 0);
  if (!total) return emptyHtml || '<div class="empty">Henüz kayıt yok.</div>';
  let off = 25, arcs = '';
  parts.forEach(([, n, c]) => { if (!n) return; const pct = (n / total) * 100; arcs += `<circle cx="21" cy="21" r="15.9" fill="none" stroke="${c}" stroke-width="6" stroke-dasharray="${pct} ${100 - pct}" stroke-dashoffset="${off}"/>`; off -= pct; });
  return `<div class="donut"><svg width="150" height="150" viewBox="0 0 42 42"><circle cx="21" cy="21" r="15.9" fill="none" style="stroke:var(--soft2)" stroke-width="6"/>${arcs}<text x="21" y="19.5" text-anchor="middle" font-size="3.2" style="fill:var(--mute)">Toplam</text><text x="21" y="25" text-anchor="middle" font-size="6" font-weight="700" style="fill:var(--ink)">${total}</text></svg>
    <div class="legend">${parts.map(([l, n, c, href]) => `<div>${href ? `<a href="${href}">` : ''}<span class="sq" style="background:${c}"></span>${esc(l)} (${n})${href ? '</a>' : ''}</div>`).join('')}</div></div>`;
}
const barsH = (list, fmt = (n) => n, color) => { const mx = Math.max(1, ...list.map((x) => x[1])); return list.length ? list.map(([l, n, href]) => { const r = n / mx; return `<div class="bar ${fmt !== barsH.id ? 'wide' : ''}">${href ? `<a href="${href}" title="${esc(l)}">${esc(l)}</a>` : `<span title="${esc(l)}">${esc(l)}</span>`}<i><u style="width:${r * 100}%;background:${color || (r > 0.8 ? 'var(--red)' : r > 0.5 ? 'var(--amber)' : 'var(--green)')}"></u></i><b>${fmt(n)}</b></div>`; }).join('') : '<div class="empty">Kayıt yok</div>'; };
barsH.id = (n) => n;
const kpiH = (href, ic, icon, lbl, val, sub) => `<${href ? `a href="${href}"` : 'div'} class="card kpi"><div class="ic ${ic}">${ico(icon)}</div><div><div class="lbl">${lbl}</div><div class="val">${val}</div>${sub}</div></${href ? 'a' : 'div'}>`;
const moneyK = (v) => (v >= 1e6 ? (v / 1e6).toLocaleString('tr-TR', { maximumFractionDigits: 1 }) + ' milyon ₺' : v >= 1e4 ? Math.round(v / 1e3).toLocaleString('tr-TR') + ' bin ₺' : money(v));

// Şirket kullanıcısı ana sayfası: yalnız kendi şirketinde, kendisinin yer aldığı projeler (salt okunur)
async function viewSirketHome(main) {
  const items = await loadItems();
  await Promise.all([loadActions().catch(() => {}), loadRisks().catch(() => {})]);
  const { data: ws } = await sb.from('weekly_status').select('work_item_id,week_start,rag,summary,issues_text').order('week_start', { ascending: false });
  const lastWs = {}; (ws || []).forEach((x) => { if (!lastWs[x.work_item_id]) lastWs[x.work_item_id] = x; });
  const ids = new Set(items.map((w) => w.id));
  const roots = items.filter((w) => !w.parent_id || !ids.has(w.parent_id)).sort((a, b) => (OPEN(b) - OPEN(a)) || ((a.due_date || '9') < (b.due_date || '9') ? -1 : 1));
  const tree = (w) => { const out = [w]; items.filter((c) => c.parent_id === w.id).forEach((c) => out.push(...tree(c))); return out; };
  const mine = myOpenActions();
  const firstName = (S.me.full_name || S.me.email).split(/[ @]/)[0];
  const card = (w) => {
    const all = tree(w), kids = all.slice(1), done = kids.filter((c) => c.status === 'tamamlandi').length;
    const pc = w.status === 'tamamlandi' ? 100 : kids.length ? Math.round((done / kids.length) * 100) : null;
    const tid = new Set(all.map((x) => x.id));
    const rk = (S.risks || []).filter((r) => tid.has(r.work_item_id) && riskOpen(r));
    const acts = (S.actions || []).filter((a) => tid.has(a.work_item_id) && a.status === 'acik');
    const lateActs = acts.filter(actLate), blocked = all.filter((x) => OPEN(x) && x.is_blocked), lateKids = all.filter(isLate);
    const st = lastWs[w.id], rag = st?.rag && RAGS[st.rag];
    const warn = [
      ...blocked.map((x) => `${ico('lock')}<b>Tıkalı:</b> ${esc(rc(x))} ${esc(x.title)}${x.blocker_note ? ' — ' + esc(x.blocker_note) : ''}`),
      ...lateKids.map((x) => `${ico('clock')}<b>Gecikme:</b> ${esc(rc(x))} ${esc(x.title)} · bitiş ${fD(x.due_date)}`),
      lateActs.length ? `${ico('task')}<b>${lateActs.length} geciken aksiyon</b>` : '',
      ...rk.filter((r) => r.score >= 10).map((r) => `${ico('shield')}<b>${r.score >= 15 ? 'Kritik' : 'Yüksek'} risk:</b> ${esc(r.title)}`),
    ].filter(Boolean);
    return `<a class="card sp-card" href="#/kayit/${w.item_no}">
      <div class="sp-h"><span class="code">${rc(w)}</span><b>${esc(w.title)}</b><span class="sp"></span>${rag ? `<span class="kst ${rag[1]}" title="${esc(rag[2])}">${rag[0]}</span>` : ''}${tagS(w.status)}</div>
      <div class="sp-m"><span>Sorumlu: <b>${esc(pname(w.owner_id))}</b></span><span>Başlangıç: <b>${fD(w.start_date)}</b></span><span class="${isLate(w) ? 'late' : ''}">Bitiş: <b>${fD(w.due_date)}</b></span><span>${kids.length} alt iş · ${acts.length} açık aksiyon · ${rk.length} açık risk</span></div>
      ${pc != null ? `<div class="pbar"><div class="prog"><u style="width:${Math.max(1, pc)}%"></u></div><span class="muted">%${pc}</span></div>` : ''}
      ${st?.summary ? `<p class="sp-s"><b>Son haftalık durum (${fD(st.week_start)}):</b> ${esc(st.summary)}</p>` : ''}
      ${warn.length ? `<div class="sp-w">${warn.slice(0, 6).map((x) => `<div>${x}</div>`).join('')}</div>` : ''}
    </a>`;
  };
  main.innerHTML = `
  <div class="hero"><h1>Hoş Geldiniz, <span>${esc(S.me.full_name || firstName)}</span></h1>
    <p>${esc(compName(S.me.company_id))} · Yer aldığınız projelerin durumu, zaman planı, riskleri ve size atanan aksiyonlar.</p>${heroArt()}</div>
  ${mine.length ? `<div class="card" id="sact" style="margin-bottom:14px"><div class="ch">${ico('task')}Size Atanan Açık Aksiyonlar <span class="muted" style="font-weight:500;font-size:12px">${mine.length}</span></div>${mine.map((a) => actRow(a, { showAssignee: false })).join('')}</div>` : ''}
  <div class="ch" style="margin:4px 2px 10px">${ico('folder')}Projelerim <span class="muted" style="font-weight:500;font-size:12px;margin-left:6px">${roots.length}</span></div>
  ${roots.length ? `<div class="sp-list">${roots.map(card).join('')}</div>` : `<div class="card">${emptyH('Henüz bir projede yer almıyorsunuz', { sub: 'SSGY ekibi sizi bir projenin proje kartına eklediğinde burada görünür.' })}</div>`}`;
  if ($('#sact')) bindActs($('#sact'), () => viewSirketHome(main));
}
async function viewHome(main, q) {
  let pano = q?.get('pano');
  if (!PANO[pano]) pano = localStorage.getItem('ssy_pano') || 'proje';
  if (!PANO[pano]) pano = 'proje';
  localStorage.setItem('ssy_pano', pano);
  const items = await loadItems();
  await loadActions().catch(() => {});
  const firstName = (S.me.full_name || S.me.email).split(/[ @]/)[0];
  main.innerHTML = `
  <div class="hero"><h1>Hoş Geldiniz, <span>${esc(S.me.full_name || firstName)}</span></h1>
    <p>${S.co ? `<b>${esc(coCur()?.name || '')}</b> · ` : '<b>Denge Grubu · tüm şirketler</b> · '}Projelerinizi, talep ve isteklerinizi, aksiyonlarınızı tek platformdan takip edin.</p>${heroArt()}</div>
  <div id="hleave"></div>
  <div id="hcost"></div>
  <div class="ptabs">${Object.entries(PANO).map(([k, [l, i]]) => `<a href="#/?pano=${k}" class="${k === pano ? 'on' : ''}">${ico(i)}${l}</a>`).join('')}</div>
  <div id="pano"></div>`;
  const box = $('#pano');
  if (!box) return;
  homeCost($('#hcost')).catch(() => {});
  homeLeave($('#hleave')).catch(() => {});
  if (pano === 'proje') return homePlans(box, items.filter((w) => PLAN_TYPES.includes(w.item_type)));
  if (pano === 'talep') return homeCR(box, items.filter((w) => w.item_type === 'cr'));
  return homeActions(box);
}

// Ana sayfa: maliyet özeti (Maliyetler sayfasına süzgeçle gider)
async function homeCost(el) {
  const [rows, pers] = await Promise.all([loadCost(), isManager() ? sb.from('itf_periods').select('id,period,invoice_total').order('period', { ascending: false }).then((r) => r.data || []) : []]);
  if (!el.isConnected || (!rows.length && !pers.length)) return;
  const y = String(new Date().getFullYear());
  const yP = pers.filter((p) => p.period.startsWith(y)), itY = yP.reduce((a, p) => a + Number(p.invoice_total || 0), 0);
  const all = sumPh(rows), yr = sumPh(rows.filter((r) => (r.cost_date || '').startsWith(y)));
  const un = sumPh(rows.filter((r) => !r.cost_center_id)), unT = un.planlanan + un.gerceklesen + un.yillik;
  const nRec = (f) => new Set(rows.filter(f).map((r) => r.kind + (r.item_id || r.label))).size;
  const box = (ph, ic, icon, lbl, val, sub) => `<a class="hc" data-ph="${ph}"><div class="ic ${ic}">${ico(icon)}</div><div><div class="lbl">${lbl}</div><div class="val">${moneyK(val)}</div><small>${sub}</small></div></a>`;
  el.innerHTML = `<div class="card hcost"><div class="ch">${ico('money')}Maliyet Özeti <span class="muted" style="font-weight:500;font-size:12px">· tüm dönemler, TL karşılığı</span><span class="sp"></span><a class="more" href="#/maliyetler">Maliyet Raporu</a></div>
    <div class="hcg">
      ${box('planlanan', 'b', 'cr', 'Planlanan (talepler)', all.planlanan, `${nRec((r) => r.phase === 'planlanan')} kayıt · ${y}: ${moneyK(yr.planlanan)}`)}
      ${box('gerceklesen', 'g', 'cart', 'Gerçekleşen (satın alınan)', all.gerceklesen, `${nRec((r) => r.phase === 'gerceklesen')} kayıt · ${y}: ${moneyK(yr.gerceklesen)}`)}
      ${box('yillik', 'y', 'clock', 'Yıllık Bakım', all.yillik, 'her yıl tekrar eder')}
      ${box('und', 'r', 'warn', 'Masraf Merkezi Tanımsız', unT, unT ? 'dağılım bekleyen tutar' : 'tüm bedeller dağıtılmış')}
      ${pers.length ? `<a class="hc" href="#/it-fatura?t=aylik"><div class="ic b">${ico('device')}</div><div><div class="lbl">IT Faturası (${y})</div><div class="val">${moneyK(itY)}</div><small>${yP.length} ay · son: ${perL(pers[0].period)} ${moneyK(Number(pers[0].invoice_total || 0))}</small></div></a>
      <a class="hc" href="#/it-fatura?t=butce"><div class="ic y">${ico('chart')}</div><div><div class="lbl">Tahmini Yıllık IT Faturası</div><div class="val">${yP.length ? moneyK((itY / yP.length) * 12) : '—'}</div><small>aylık ortalama × 12 · bütçe tahmini →</small></div></a>` : ''}
    </div></div>`;
  $$('.hc[data-ph]', el).forEach((a) => (a.onclick = () => {
    const st = JSON.parse(sessionStorage.getItem('ssy_cost') || '{}');
    sessionStorage.setItem('ssy_cost', JSON.stringify({ ...st, ph: a.dataset.ph, yil: '', cat: '' }));
    location.hash = '#/maliyetler';
  }));
}

function statusDonut(items, base) {
  return donutH(Object.keys(STATUS).filter((s) => s !== 'iptal').map((s) => [STATUS[s], items.filter((w) => w.status === s).length, STATUS_COLOR[s], `${base}${base.includes('?') ? '&' : '?'}durum=${s}`]));
}
// Eksik bilgi listesi: veri kalitesi kontrolleri (yönetici tümünü, diğerleri düzenleyebildiği kayıtları görür)
function missingChecks(costRows) {
  const mine = (w) => isManager() || canEdit(w) || w.owner_id === S.me.id;
  const all = (S.items || []).filter((w) => !w.is_deleted);
  const open = all.filter((w) => OPEN(w) && mine(w));
  const roots = open.filter((w) => w.item_type === 'proje' && !w.parent_id);
  const kids = (w) => all.filter((c) => c.parent_id === w.id);
  const role = (w, r) => (w.project_team || []).some((t) => t.role === r);
  const lnk = (w, extra) => ({ w, extra });
  const G = [];
  G.push({ k: 'due', ico: 'clock', t: 'Bitiş tarihi girilmemiş', d: 'Gecikme, haftalık rapor ve iş yükü hesapları bitiş tarihine dayanır.',
    rows: open.filter((w) => !w.due_date && w.status !== 'planlama').map((w) => lnk(w, TYPES[w.item_type])) });
  G.push({ k: 'plan', ico: 'clock', t: 'Planlamada: tahmini tarih eksik / geçmiş', d: 'Planlama aşamasındaki kayıtlar için tahmini başlangıç ve bitiş girin; bitiş geçtiyse planı netleştirip kesin tarihleri belirleyin.',
    rows: open.filter((w) => w.status === 'planlama' && !w.due_date && (!w.est_start_date || !w.est_due_date || dt(w.est_due_date) < today())).map((w) => lnk(w, !w.est_start_date && !w.est_due_date ? 'Tahmini başlangıç ve bitiş girilmemiş' : !w.est_start_date ? 'Tahmini başlangıç girilmemiş' : !w.est_due_date ? 'Tahmini bitiş girilmemiş' : `Tahmini bitiş ${fD(w.est_due_date)} geçti`)) });
  G.push({ k: 'pm', ico: 'users', t: 'Proje ekibi eksik', d: 'Proje Kartı’nda sponsor, proje sahibi ya da proje yöneticisi atanmamış.',
    rows: roots.map((w) => [w, [['sponsor', 'Sponsor'], ['sahip', 'Proje Sahibi'], ['yonetici', 'Proje Yöneticisi']].filter(([r]) => !role(w, r)).map((x) => x[1])]).filter(([, m]) => m.length).map(([w, m]) => lnk(w, 'Eksik: ' + m.join(', '))) });
  G.push({ k: 'bud', ico: 'money', t: 'Proje bütçesi girilmemiş', d: 'Bütçe girilmeden harcama takibi ve aşım uyarısı yapılamaz.',
    rows: roots.filter((w) => !(Number(w.budget_try) > 0)).map((w) => { const c = S.costMap?.[w.id] || (costRows ? costByItem(costRows)[w.id] : null); return lnk(w, c?.gerceklesen ? 'Harcanan ' + moneyK(c.gerceklesen) : ''); }) });
  G.push({ k: 'kid', ico: 'warn', t: 'Tamamlandı ama alt kaydı açık', d: 'Üst kayıt kapatılmış, bağlı alt kayıtlar hâlâ açık görünüyor. Alt kayıtları kapatın ya da üst kaydı yeniden açın.',
    rows: all.filter((w) => w.status === 'tamamlandi' && mine(w)).map((w) => [w, kids(w).filter(OPEN)]).filter(([, k]) => k.length).map(([w, k]) => lnk(w, k.length + ' açık alt kayıt: ' + k.slice(0, 3).map(rc).join(', '))) });
  G.push({ k: 'empty', ico: 'folder', t: 'İçi boş proje', d: 'Alt kaydı da aksiyonu da yok; ilerleme ölçülemez.',
    rows: roots.filter((w) => !kids(w).length && !(S.actions || []).some((a) => a.work_item_id === w.id && a.status !== 'iptal')).map((w) => lnk(w, 'Açılış ' + fD(w.created_at))) });
  G.push({ k: 'act', ico: 'check', t: 'Son tarihi olmayan aksiyon', d: 'Son tarihsiz aksiyonlar gecikme takibine girmez.',
    rows: (S.actions || []).filter((a) => a.status === 'acik' && !a.due_date && (isManager() || a.assignee_id === S.me.id || a.created_by === S.me.id)).map((a) => { const w = itemById(a.work_item_id); return { w, a, extra: pname(a.assignee_id) }; }).filter((x) => x.w) });
  if (costRows) {
    const ids = {}; costRows.filter((r) => !r.cost_center_id && Number(r.allocated_try) > 0 && r.item_id).forEach((r) => (ids[r.item_id] = (ids[r.item_id] || 0) + Number(r.allocated_try)));
    G.push({ k: 'cc', ico: 'money', t: 'Masraf yeri tanımsız maliyet', d: 'Bu kayıtların bedelleri hiçbir masraf yerine dağıtılmamış; raporlarda “Tanımsız” görünür.',
      rows: Object.entries(ids).map(([id, v]) => ({ w: itemById(id), extra: moneyK(v) })).filter((x) => x.w && mine(x.w)) });
  }
  return G.filter((g) => g.rows.length);
}
async function missingCard(el, costRows) {
  if (!el || !el.isConnected) return;
  const G = missingChecks(costRows);
  // sözleşme ve ürün kontrolleri sunucudan (yönetim)
  if (isManager()) {
    const { data } = await sb.rpc('missing_info', { p_limit: 50, p_company: S.co }).then((r) => r, () => ({ data: null }));
    const IC = { norisk: 'shield', ctr: 'doc', prod: 'key' }, D = { norisk: 'Haftalık durumu kırmızı ya da sarı olan projede açık risk kaydı yok. Sorunun nedenini Risk Kaydı’na girin (olasılık, etki, önlem, sorumlu); böylece risk raporu ve Kurul sunumu gerçeği gösterir.', ctr: 'Bitiş tarihi ya da ihbar süresi girilmeyen sözleşmeler için yenileme / fesih uyarısı üretilemez.', prod: 'Ürün veya lisans bir sözleşmeye bağlı değil; yenileme ve bakım takibi sözleşmeden yapılır.' };
    (data || []).filter((g) => IC[g.k]).sort((a, b) => (b.k === 'norisk') - (a.k === 'norisk')).forEach((g) => G.push({ k: g.k, ico: IC[g.k], t: g.t, d: D[g.k], rows: (g.items || []).map((x) => ({ href: x.href || (x.no ? `#/kayit/${x.no}` : '#/sozlesmeler'), code: x.code, title: x.title, extra: x.extra })) }));
    if (!el.isConnected) return;
  }
  const n = G.reduce((a, g) => a + g.rows.length, 0);
  const row = (x) => `<a class="mii" href="${x.href || `#/kayit/${x.w.item_no}`}"><span class="code">${esc(x.code || rc(x.w))}</span><span class="mit">${x.a ? `<b>${esc(x.a.title)}</b><small>${esc(x.w.title)}</small>` : esc(x.title || x.w.title)}</span>${x.extra ? `<small class="muted">${esc(x.extra)}</small>` : ''}</a>`;
  el.innerHTML = `<div class="ch">${ico('warn')}Eksik Bilgiler ${n ? `<span class="tag t-bekliyor" style="margin-left:6px">${n}</span>` : ''}<span class="muted" style="font-weight:500;font-size:12px;margin-left:6px">· ${isManager() ? 'tüm kayıtlar' : 'sorumlu olduğunuz kayıtlar'}</span></div>
    ${n ? `<div class="mig">${G.map((g) => `<details class="mig1"><summary><span class="ic">${ico(g.ico)}</span><span class="mgt"><b>${g.t}</b><small>${g.d}</small></span><span class="mgn">${g.rows.length}</span></summary><div class="mil">${g.rows.map(row).join('')}</div></details>`).join('')}</div>`
      : `<div class="alert ok">${ico('check')}<div><b>Eksik bilgi yok</b><small>Bitiş tarihi, proje ekibi, bütçe, masraf yeri ve sözleşme bilgileri tamam.</small></div></div>`}`;
  el.style.display = '';
}
function homePlans(box, items) {
  const open = items.filter(OPEN);
  const blocked = open.filter((w) => w.is_blocked).sort((a, b) => new Date(a.blocked_since) - new Date(b.blocked_since));
  const late = open.filter(isLate);
  const m0 = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  const doneM = items.filter((w) => w.status === 'tamamlandi' && wEnd(w) && dt(wEnd(w)) >= m0);
  const onTime = doneM.filter((w) => !w.due_date || new Date(new Date(w.completed_at).toDateString()) <= dt(w.due_date)).length;
  const newWeek = items.filter((w) => new Date(w.created_at) >= new Date(Date.now() - 7 * 864e5)).length;
  const loadBy = (arr) => { const m = {}; arr.forEach((w) => (m[w.owner_id] = (m[w.owner_id] || 0) + 1)); return Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([id, n]) => [pname(id), n]); };
  const attention = blocked.length ? blocked : late;
  const recent = [...items].sort((a, b) => new Date(b.last_update_at) - new Date(a.last_update_at)).slice(0, 6);
  box.innerHTML = `
  <div class="kpis">
    ${kpiH('#/kayitlar', 'r', 'folder', 'Açık Projeler ve Planlar', open.length, `<span class="up">${newWeek ? '↑ ' + newWeek + ' bu hafta yeni' : 'Bu hafta yeni kayıt yok'}</span>`)}
    ${kpiH('#/kayitlar?hizli=tikali', 'y', 'lock', 'Tıkanan', blocked.length, blocked.length ? `<span class="dn">En eski ${daysSince(blocked[0].blocked_since)} gündür bekliyor</span>` : '<span class="up">Tıkalı kayıt yok</span>')}
    ${kpiH('#/kayitlar?hizli=geciken', 'b', 'clock', 'Geciken', late.length, late.length ? '<span class="dn">Bitiş tarihi geçmiş</span>' : '<span class="up">Geciken yok</span>')}
    ${kpiH('#/kayitlar?durum=tamamlandi', 'g', 'check', 'Bu Ay Tamamlanan', doneM.length, doneM.length ? `<span class="tag t-tamamlandi">%${Math.round((onTime / doneM.length) * 100)} zamanında</span>` : '<span class="muted" style="font-size:11.5px">Henüz yok</span>')}
  </div>
  <div class="row3">
    <div class="card"><div class="ch">Kayıtların Durumu</div>${statusDonut(items, '#/kayitlar')}</div>
    <div class="card"><div class="ch">${ico('warn')}Dikkat Gerektirenler</div>
      ${blocked.length ? `<div class="alert">${ico('warn')}<div><b>${blocked.length} kayıt tıkalı${(() => { const t = blocked.filter((w) => w.waiting_on === 'tedarikci').length; return t ? `, ${t} tanesi tedarikçiyi bekliyor` : ''; })()}</b><small>En uzun bekleyen: ${esc(blocked[0].title)} – ${daysSince(blocked[0].blocked_since)} gün</small></div></div>`
        : late.length ? `<div class="alert">${ico('clock')}<div><b>Tıkalı kayıt yok, ${late.length} kayıt gecikmiş</b><small>Bitiş tarihi geçmiş kayıtlar aşağıda</small></div></div>`
        : `<div class="alert ok">${ico('check')}<div><b>Her şey yolunda</b><small>Tıkalı veya geciken kayıt yok.</small></div></div>`}
      <div class="blk">${attention.slice(0, 4).map((w) => `<a class="bi" href="#/kayit/${w.item_no}"><div><b>${rc(w)} · ${esc(w.title)}</b><br><small>${w.is_blocked ? esc(WAIT[w.waiting_on]) + ' bekleniyor' + (w.waiting_party ? ' · ' + esc(w.waiting_party) : '') : 'Bitiş: ' + fD(w.due_date) + ' · ' + esc(pname(w.owner_id))}</small></div><div class="d">${w.is_blocked ? daysSince(w.blocked_since) : daysSince(w.due_date)}<small>gün</small></div></a>`).join('')}</div>
    </div>
    <div class="card"><div class="ch">Ekip İş Yükü</div>
      <div class="tabs" id="ltabs"><a class="on" data-k="open">Açık</a><a data-k="late">Geciken</a></div>
      <div id="lbars">${barsH(loadBy(open))}</div>
    </div>
  </div>
  <div class="card" style="margin-top:14px;display:none" id="hmi"></div>
  <div class="card" style="margin-top:14px;display:none" id="hpc"></div>
  <div class="card" style="margin-top:14px">
    <div class="ch">${ico('list')}Son Güncellenen Projeler ve Planlar <a class="more" href="#/kayitlar">Tümünü Gör</a></div>
    ${recent.length ? tableH(recent, 'recent') : emptyH('Henüz kayıt yok', { sub: 'İlk projenizi ya da planınızı oluşturarak başlayın.', cta: `<a class="btn" href="#/yeni">${ico('plus')}İlk projeyi oluştur</a>` })}
  </div>`;
  $$('#ltabs a').forEach((a) => (a.onclick = () => { $$('#ltabs a').forEach((x) => x.classList.toggle('on', x === a)); $('#lbars').innerHTML = barsH(loadBy(a.dataset.k === 'open' ? open : late)); }));
  const costP = loadCost(null, 'raw');
  costP.catch(() => null).then((rows) => missingCard($('#hmi'), rows));
  costP.then((rows) => {
    const el = $('#hpc'); if (!el) return;
    const h = projCostTable(costByItem(rows), { limit: 6, empty: '' }); if (!h) return;
    el.innerHTML = `<div class="ch">${ico('money')}Projelere Göre Maliyet <span class="muted" style="font-weight:500;font-size:12px">· tüm dönemler, TL</span><span class="sp"></span><a class="more" href="#/maliyetler?t=pr">Maliyet Raporu</a></div>${h}`; el.style.display = '';
  }).catch(() => {});
  bindRows(box);
}

async function homeCR(box, items) {
  const { data } = await sb.from('change_requests').select('*');
  if (!box.isConnected) return;
  const crs = Object.fromEntries((data || []).map((c) => [c.work_item_id, c]));
  S.crByItem = crs;
  const open = items.filter(OPEN);
  const waitDecision = open.filter((w) => ['yeni', 'analiz', 'tahmin'].includes(crs[w.id]?.stage));
  const inDev = open.filter((w) => ['onaylandi', 'gelistirme', 'uat'].includes(crs[w.id]?.stage));
  const m0 = isoD(new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const liveM = items.filter((w) => crs[w.id]?.live_date && crs[w.id].live_date >= m0);
  const costTry = (c) => toTry(c?.actual_cost ?? c?.estimated_cost, c?.currency, c?.fx_rate) || 0;
  const openCost = open.reduce((a, w) => a + costTry(crs[w.id]), 0);
  const byStage = Object.entries(CR_STAGES).map(([k, l]) => [l, open.filter((w) => crs[w.id]?.stage === k).length]).filter((x) => x[1]);
  const vm = {}; items.forEach((w) => { const c = crs[w.id]; if (!c?.vendor_id) return; vm[c.vendor_id] = (vm[c.vendor_id] || 0) + costTry(c); });
  const byVendor = Object.entries(vm).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([id, n]) => [S.vendors.find((v) => v.id === id)?.name || '—', Math.round(n), '#/tedarikci/' + id]);
  const recent = [...items].sort((a, b) => new Date(b.last_update_at) - new Date(a.last_update_at)).slice(0, 6);
  box.innerHTML = `
  <div class="kpis">
    ${kpiH('#/kayitlar?tur=cr', 'r', 'cr', 'Açık Talep ve İstekler', open.length, `<span class="muted" style="font-size:11.5px">Toplam ${items.length} kayıt</span>`)}
    ${kpiH('#/kayitlar?tur=cr', 'y', 'shield', 'Analiz / Karar Bekleyen', waitDecision.length, waitDecision.length ? '<span class="dn">Yeni, analiz veya tahmin aşamasında</span>' : '<span class="up">Bekleyen yok</span>')}
    ${kpiH('#/kayitlar?tur=cr', 'b', 'gear', 'Geliştirme ve Testte', inDev.length, `<span class="muted" style="font-size:11.5px">Bu ay canlıya alınan: ${liveM.length}</span>`)}
    ${kpiH('#/tedarikciler', 'g', 'money', 'Açık Taleplerin Maliyeti', moneyK(openCost), '<span class="muted" style="font-size:11.5px">Efor × birim fiyat, TL karşılığı</span>')}
  </div>
  <div class="row3">
    <div class="card"><div class="ch">Kayıtların Durumu</div>${statusDonut(items, '#/kayitlar?tur=cr')}</div>
    <div class="card"><div class="ch">${ico('right')}Aşamalara Göre (açık)</div>${barsH(byStage, barsH.id, 'var(--navy)')}</div>
    <div class="card"><div class="ch">${ico('truck')}Tedarikçilere Göre Maliyet</div>${barsH(byVendor, (n) => moneyK(n), 'var(--red)')}</div>
  </div>
  <div class="card" style="margin-top:14px">
    <div class="ch">${ico('cr')}Son Güncellenen Talep ve İstekler <a class="more" href="#/kayitlar?tur=cr">Tümünü Gör</a></div>
    ${recent.length ? tableH(recent, 'recent') : emptyH('Henüz talep yok', { img: 'search', sub: 'Birimlerden gelen talep ve istekleri buradan takip edebilirsiniz.', cta: `<a class="btn" href="#/yeni?tur=cr">${ico('plus')}Yeni Talep / İstek</a>` })}
  </div>`;
  bindRows(box);
}

function homeActions(box) {
  if (!S.actionsReady) { box.innerHTML = '<div class="card empty">Aksiyon özelliği henüz kurulmadı.</div>'; return; }
  const A = S.actions, t0 = today(), in7 = new Date(+t0 + 7 * 864e5);
  const open = A.filter((a) => a.status === 'acik');
  const late = open.filter(actLate);
  const week = open.filter((a) => !actLate(a) && a.due_date && dt(a.due_date) <= in7);
  const rest = open.filter((a) => !late.includes(a) && !week.includes(a));
  const appr = open.filter((a) => a.action_type === 'onay');
  const m0 = new Date(t0.getFullYear(), t0.getMonth(), 1);
  const doneM = A.filter((a) => a.status === 'tamamlandi' && a.completed_at && new Date(a.completed_at) >= m0);
  const onTime = doneM.filter((a) => !a.due_date || new Date(new Date(a.completed_at).toDateString()) <= dt(a.due_date)).length;
  const loadBy = (arr) => { const m = {}; arr.forEach((a) => (m[a.assignee_id] = (m[a.assignee_id] || 0) + 1)); return Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([id, n]) => [pname(id), n, '#/aksiyonlar?kisi=' + id]); };
  const byType = Object.entries(ACT_T).map(([k, l]) => [l, open.filter((a) => a.action_type === k).length]).filter((x) => x[1]);
  box.innerHTML = `
  <div class="kpis">
    ${kpiH('#/aksiyonlar', 'r', 'task', 'Açık Aksiyon ve Görevler', open.length, `<span class="muted" style="font-size:11.5px">${isManager() ? 'Tüm ekip' : 'Görebildikleriniz'}</span>`)}
    ${kpiH('#/aksiyonlar', 'y', 'clock', 'Geciken', late.length, late.length ? '<span class="dn">Son tarihi geçmiş</span>' : '<span class="up">Geciken yok</span>')}
    ${kpiH('#/aksiyonlar', 'b', 'shield', 'Onay Bekleyen', appr.length, appr.length ? '<span class="dn">Karar bekleniyor</span>' : '<span class="up">Bekleyen onay yok</span>')}
    ${kpiH('#/aksiyonlar', 'g', 'check', 'Bu Ay Tamamlanan', doneM.length, doneM.length ? `<span class="tag t-tamamlandi">%${Math.round((onTime / doneM.length) * 100)} zamanında</span>` : '<span class="muted" style="font-size:11.5px">Henüz yok</span>')}
  </div>
  <div class="row3">
    <div class="card"><div class="ch">Aksiyonların Durumu</div>${donutH([['Gecikmiş', late.length, '#E01A22'], ['Bu hafta bitecek', week.length, '#E8A317'], ['Açık (zamanı var)', rest.length, '#1F3A68'], ['Tamamlandı', A.filter((a) => a.status === 'tamamlandi').length, '#2E9E5B'], ['İptal', A.filter((a) => a.status === 'iptal').length, '#8A91A0']], '<div class="empty">Henüz aksiyon yok.</div>')}</div>
    <div class="card"><div class="ch">${ico('right')}Türlere Göre (açık)</div>${barsH(byType, barsH.id, 'var(--navy)')}</div>
    <div class="card"><div class="ch">Kişilere Göre Yük</div>
      <div class="tabs" id="atabs"><a class="on" data-k="open">Açık</a><a data-k="late">Geciken</a></div>
      <div id="abars">${barsH(loadBy(open))}</div></div>
  </div>
  <div class="card" style="margin-top:14px" id="hlate">
    <div class="ch">${ico('warn')}${late.length ? 'Geciken Aksiyonlar' : 'Yaklaşan Aksiyonlar'} <a class="more" href="#/aksiyonlar">Tümünü Gör</a></div>
    ${(late.length ? late : week).slice(0, 8).map((a) => actRow(a, { showAssignee: true })).join('') || '<div class="empty">Geciken veya bu hafta bitecek aksiyon yok.</div>'}
  </div>`;
  $$('#atabs a').forEach((a) => (a.onclick = () => { $$('#atabs a').forEach((x) => x.classList.toggle('on', x === a)); $('#abars').innerHTML = barsH(loadBy(a.dataset.k === 'open' ? open : late)); }));
  bindActs($('#hlate'), () => route());
}

function tableH(rows, mode) {
  const desk = mode === 'recent'
    ? `<div class="tw desk-only"><table><thead><tr><th>No</th><th>Başlık</th><th>Tür</th><th>Durum</th><th>Öncelik</th><th>Sorumlu</th><th>Bitiş</th><th>Son Güncelleme</th></tr></thead><tbody>${rows.map((w) => `<tr data-no="${w.item_no}"><td class="code">${rc(w)}</td><td>${esc(w.title)} ${lockH(w)}</td><td><span class="typ">${typL(w)}</span></td><td>${tagQ(w)}</td><td>${tagP(w.priority)}</td><td>${whoH(w.owner_id)}</td><td class="${isLate(w) ? 'late' : ''}">${dueH(w)}</td><td>${fDT(w.last_update_at)}</td></tr>`).join('')}</tbody></table></div>`
    : (() => { const t = treeOrder(rows); return `<div class="tw desk-only"><table><thead><tr><th>No</th><th>Başlık</th><th>Tür</th><th>Durum</th><th>Öncelik</th>${mode === 'cr' ? '<th>Ticket</th><th>Aşama</th>' : ''}<th>Kimi Bekliyoruz</th><th>Sorumlu</th><th>Bitiş</th>${S.costMap ? '<th class="r">Maliyet</th>' : ''}${S.actionsReady ? '<th>Aksiyonlar</th>' : ''}</tr></thead><tbody>${t.map(([w, dep, anc, nk]) => `<tr data-no="${w.item_no}" data-wid="${w.id}" ${dep ? `data-anc="${anc.join(' ')}" class="tsub ${treeVis(anc) ? '' : 'thid'}"` : ''}><td class="code" style="${dep ? `padding-left:${12 + dep * 20}px` : ''}">${rc(w)}</td><td><div class="ttl" style="padding-left:${dep * 26}px">${dep ? '<span class="sub-ar">↳</span>' : ''}<span>${esc(w.title)} ${kidBtn(w, nk)}${dep ? '' : parentH(w)}${w.next_action ? `<br><small class="muted">Sıradaki: ${esc(w.next_action)}${w.next_action_date ? ' · ' + fD(w.next_action_date) : ''}</small>` : ''}</span></div></td><td><span class="typ">${typL(w)}</span></td><td>${tagQ(w)}</td><td>${tagP(w.priority)}</td>${mode === 'cr' ? `<td>${ticketH(S.crByItem?.[w.id])}</td><td>${S.crByItem?.[w.id] ? esc(CR_STAGES[S.crByItem[w.id].stage]) : '—'}</td>` : ''}<td>${w.is_blocked && OPEN(w) ? lockH(w) : w.waiting_on !== 'yok' && OPEN(w) ? esc(WAIT[w.waiting_on]) : '—'}</td><td>${whoH(w.owner_id, true)}</td><td class="${isLate(w) ? 'late' : ''}">${dueH(w)}</td>${S.costMap ? `<td class="r nw lcost">${costCell(w, S.costMap[w.id])}</td>` : ''}${S.actionsReady ? `<td>${actBtn(w)}</td>` : ''}</tr>`).join('')}</tbody></table></div>`; })();
  const mob = `<div class="mlist">${(mode === 'recent' ? rows.map((w) => [w, 0]) : treeOrder(rows)).map(([w, dep, anc = [], nk = 0]) => `<div class="mi ${dep ? 'tsub' : ''} ${treeVis(anc) ? '' : 'thid'}" data-no="${w.item_no}" data-wid="${w.id}" ${dep ? `data-anc="${anc.join(' ')}"` : ''} style="--dep:${dep}"><div class="top"><span class="code">${dep ? '↳ ' : ''}${rc(w)}</span>${tagQ(w)}</div><b>${esc(w.title)}</b>${dep ? '' : parentH(w)}${mode !== 'recent' && nk ? `<div>${kidBtn(w, nk)}</div>` : ''}<small>${w.is_blocked && OPEN(w) ? lockH(w) + ' · ' : ''}<span class="${isLate(w) ? 'late' : ''}">Bitiş ${dueH(w)}</span> · ${esc(pname(w.owner_id))}</small>${mode === 'cr' && S.crByItem?.[w.id]?.ticket_no ? `<small>Ticket: ${ticketH(S.crByItem[w.id])}</small>` : ''}${mode !== 'recent' && S.actionsReady ? `<div>${actBtn(w)}</div>` : ''}</div>`).join('')}</div>`;
  return desk + mob;
}
// bağlı olduğu üst kayıt (proje) — listede kendi satırı yoksa başlığın altında gösterilir
const parentH = (w) => { const p = w.parent_id && itemById(w.parent_id); return p ? `<small class="parl" title="Bağlı olduğu kayıt">${ico('folder')}<a class="code" href="#/kayit/${p.item_no}">${rc(p)}</a> ${esc(p.title)}</small>` : ''; };
const safeUrl = (u) => (u && /^https?:\/\//i.test(u) ? u : null);
const ticketH = (c) => (!c?.ticket_no ? '—' : safeUrl(c.ticket_url) ? `<a class="tlink" href="${esc(c.ticket_url)}" target="_blank" rel="noopener noreferrer" title="Ticket'ı yeni sekmede aç">${esc(c.ticket_no)} ${ico('ext')}</a>` : esc(c.ticket_no));
function bindRows(root) {
  bindTree(root);
  $$('[data-no]', root).forEach((r) => (r.onclick = (e) => { if (e.target.closest('.abtn,.kbtn,.exp,.qs,a,button,input')) return; location.hash = '#/kayit/' + r.dataset.no; }));
  $$('[data-qs]', root).forEach((b) => (b.onclick = (e) => { e.stopPropagation(); quickStatus(b); }));
  $$('.abtn', root).forEach((b) => bindActBtn(b));
}
// bekleyen aksiyon yoksa panel açılmaz; doğrudan yeni aksiyon formu
function bindActBtn(b) {
  b.onclick = (e) => {
    e.stopPropagation();
    if (!b.classList.contains('none')) return toggleActs(b);
    const wid = b.dataset.for;
    actionForm({ work_item_id: wid }, async () => {
      await loadActions();
      const tmp = document.createElement('div'); tmp.innerHTML = actBtn(itemById(wid)); const n = tmp.firstElementChild;
      b.replaceWith(n); bindActBtn(n); renderSide();
    });
  };
}
// açılan üst proje ve alt projelerini tek çerçevede göster
function frameTree(root) {
  [...$$('table tbody', root), ...$$('.mlist', root)].forEach((body) => {
    const rows = [...body.children];
    rows.forEach((r) => r.classList.remove('fg', 'fg-top', 'fg-bot'));
    let gid = null, last = null;
    const close = () => { if (last) last.classList.add('fg-bot'); gid = null; last = null; };
    rows.forEach((r) => {
      if (r.classList.contains('thid')) return;
      const anc = r.dataset.anc ? r.dataset.anc.split(' ') : [];
      if (gid && (anc.includes(gid) || r.classList.contains('exp'))) { r.classList.add('fg'); last = r; return; }
      close();
      const tog = !anc.length && r.querySelector(`[data-tog="${r.dataset.wid}"]`);
      if (tog && S.openTree.has(r.dataset.wid)) { gid = r.dataset.wid; r.classList.add('fg', 'fg-top'); last = r; }
    });
    close();
  });
}
const typL = (w) => (w.item_type === 'cr' && S.crByItem?.[w.id]?.request_kind ? 'Talep · ' + REQ_KIND[S.crByItem[w.id].request_kind] : TYPES[w.item_type]);
const childCount = (w) => (S.items || []).filter((c) => c.parent_id === w.id).length;
function treeOrder(rows) {
  const ids = new Set(rows.map((r) => r.id)), kids = {};
  rows.forEach((r) => { if (r.parent_id && ids.has(r.parent_id)) (kids[r.parent_id] ||= []).push(r); });
  Object.values(kids).forEach((k) => k.sort((x, y) => (x.ref_seq || x.item_no) - (y.ref_seq || y.item_no)));
  const out = [], walk = (r, d, anc) => { out.push([r, d, anc, (kids[r.id] || []).length]); (kids[r.id] || []).forEach((k) => walk(k, d + 1, [...anc, r.id])); };
  rows.filter((r) => !r.parent_id || !ids.has(r.parent_id)).forEach((r) => walk(r, 0, []));
  return out;
}
// listede alt kayıtları aç/kapa (açık olanlar oturum boyunca hatırlanır)
S.openTree = new Set(JSON.parse(sessionStorage.getItem('ssy_tree') || '[]'));
const treeVis = (anc) => !anc.length || anc.every((id) => S.openTree.has(id));
const kidBtn = (w, n) => (n ? `<button type="button" class="kbtn ${S.openTree.has(w.id) ? 'open' : ''}" data-tog="${w.id}" title="Alt projeleri göster / gizle">${ico('right')}${n} alt proje</button>` : '');
function bindTree(root) {
  frameTree(root);
  $$('[data-tog]', root).forEach((b) => (b.onclick = (e) => {
    e.stopPropagation();
    const id = b.dataset.tog;
    S.openTree.has(id) ? S.openTree.delete(id) : S.openTree.add(id);
    sessionStorage.setItem('ssy_tree', JSON.stringify([...S.openTree]));
    $$(`[data-tog="${id}"]`, root).forEach((x) => x.classList.toggle('open', S.openTree.has(id)));
    $$('[data-anc]', root).forEach((r) => {
      const show = treeVis(r.dataset.anc.split(' '));
      r.classList.toggle('thid', !show);
      if (!show && r.nextElementSibling?.classList.contains('exp')) { r.nextElementSibling.remove(); $('.abtn', r)?.classList.remove('open'); }
    });
    frameTree(root);
  }));
}
function actBtn(w) {
  const a = S.actions.filter((x) => x.work_item_id === w.id && x.status === 'acik');
  const late = a.filter(actLate).length;
  if (!a.length) return `<button class="abtn none" data-for="${w.id}" title="Bekleyen aksiyon yok · yeni aksiyon ekle">${ico('plus')}Aksiyon Ekle</button>`;
  return `<button class="abtn ${late ? 'late' : 'has'}" data-for="${w.id}" title="Bekleyen aksiyonları göster">${ico('task')}${a.length} bekleyen${late ? ` · ${late} gecikmiş` : ''} ${ico('down')}</button>`;
}
function toggleActs(btn) {
  const wid = btn.dataset.for;
  const host = btn.closest('tr') || btn.closest('.mi');
  const nxt = host.nextElementSibling;
  const frame = () => { const t = host.closest('.tw, .mlist')?.parentElement; t && frameTree(t); };
  if (nxt && nxt.classList.contains('exp')) { nxt.remove(); btn.classList.remove('open'); frame(); return; }
  btn.classList.add('open');
  const box = document.createElement(host.tagName === 'TR' ? 'tr' : 'div');
  box.className = 'exp';
  host.after(box); frame();
  const draw = async () => {
    await loadActions();
    const w = itemById(wid);
    const acts = S.actions.filter((a) => a.work_item_id === wid).sort((a, b) => (a.status === 'acik') === (b.status === 'acik') ? ((a.due_date || '9') < (b.due_date || '9') ? -1 : 1) : a.status === 'acik' ? -1 : 1);
    const openA = acts.filter((a) => a.status === 'acik'), doneA = acts.filter((a) => a.status !== 'acik');
    const inner = `<div class="expbox"><div class="ch" style="margin-bottom:4px">${ico('task')}${rc(w)} · Bekleyen Aksiyonlar<span class="sp"></span><button class="btn sm" data-add>${ico('plus')}Aksiyon Ekle</button></div>
      ${openA.length ? openA.map((a) => actRow(a, { showAssignee: true, noLink: true })).join('') : '<div class="muted" style="padding:8px 2px">Bekleyen aksiyon yok.</div>'}
      ${doneA.length ? `<details class="donebox"><summary>Kapananlar (${doneA.length})</summary>${doneA.map((a) => actRow(a, { showAssignee: true, noLink: true })).join('')}</details>` : ''}</div>`;
    box.innerHTML = box.tagName === 'TR' ? `<td colspan="20">${inner}</td>` : inner;
    const after = async () => { await draw(); const nb = actBtn(w); const tmp = document.createElement('div'); tmp.innerHTML = nb; const n = tmp.firstElementChild; if (!n.classList.contains('none')) n.classList.add('open'); btn.replaceWith(n); btn = n; n.onclick = (e) => { e.stopPropagation(); toggleActs(n); }; renderSide(); };
    bindActs(box, after);
    $('[data-add]', box).onclick = (e) => { e.stopPropagation(); actionForm({ work_item_id: wid }, after); };
    box.onclick = (e) => e.stopPropagation();
  };
  draw();
}

// ---------------------------------------------------------------- LİSTE
async function viewList(main, q) {
  const items = await loadItems();
  const tur = q.get('tur') || '';
  const all = tur === 'hepsi', fixed = tur === 'cr' || tur === 'talep';
  const scope = fixed ? [tur] : all ? Object.keys(TYPES) : PLAN_TYPES;
  const f = { q: '', tur: '', durum: q.get('durum') || 'acik', sorumlu: '', sirket: '', proje: q.get('proje') || '', hizli: q.get('hizli') || '' };
  const title = all ? 'Tüm Kayıtlar' : fixed ? listOf(tur)[1] : 'Projeler ve Planlar';
  const scoped = items.filter((w) => scope.includes(w.item_type));
  const owners = [...new Set(scoped.map((w) => w.owner_id))];
  S.costMap = costByItem(await loadCost(null, 'raw').catch(() => []));
  if (tur === 'cr' && S.ticketReady) { const { data } = await sb.from('change_requests').select('work_item_id,ticket_no,ticket_url,stage,request_kind'); S.crByItem = Object.fromEntries((data || []).map((c) => [c.work_item_id, c])); }

  main.innerHTML = `
  <div class="ph"><div><h1>${title}</h1><p id="cnt"></p></div><span class="sp"></span>
    <button class="btn o" id="bulk" title="Seçilen kayıtlara tek seferde masraf yeri ata">${ico('money')}Toplu Masraf Yeri</button>
    <button class="btn o" id="csv">${ico('doc')}Excel'e Aktar</button>
    <a class="btn" href="#/yeni${fixed ? '?tur=' + tur : ''}">${ico('plus')}${tur === 'cr' ? 'Yeni Talep / İstek' : tur === 'talep' ? 'Yeni Satın Alma Talebi' : 'Yeni Kayıt'}</a></div>
  <div class="filters">
    <input id="fq" placeholder="${tur === 'cr' ? 'Başlık, numara (ör. T-001) veya ticket no ara…' : 'Başlık veya numara ara (ör. P-0001)…'}">
    ${fixed ? '' : `<select id="ftur"><option value="">Tür: Tümü</option>${opts(Object.fromEntries(scope.map((k) => [k, TYPES[k]])), f.tur)}</select>`}
    <select id="fdurum"><option value="">Durum: Tümü</option><option value="acik" ${f.durum === 'acik' ? 'selected' : ''}>Açık olanlar</option>${opts(STATUS, f.durum)}</select>
    ${fixed ? (() => { const ps = [...new Set(scoped.map((w) => w.parent_id).filter(Boolean))].map(itemById).filter(Boolean).sort((a, b) => rc(a).localeCompare(rc(b), 'tr', { numeric: true })); return ps.length ? `<select id="fprj"><option value="">Proje: Tümü</option><option value="-" ${f.proje === '-' ? 'selected' : ''}>Projeye bağlı olmayanlar</option>${ps.map((p) => `<option value="${p.id}" ${f.proje === p.id ? 'selected' : ''}>${esc(rc(p))} · ${esc(p.title)}</option>`).join('')}</select>` : ''; })() : ''}
    <select id="fsor"><option value="">Sorumlu: Tümü</option>${owners.map((id) => `<option value="${id}">${esc(pname(id))}</option>`).join('')}</select>
    ${S.companies.length > 1 ? `<select id="fsir"><option value="">Şirket: Tümü</option>${S.companies.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select>` : ''}
    <span class="sp"></span>
    <div class="chips" id="chips"></div>
  </div>
  <div class="card" style="padding:6px 10px" id="lst"></div>`;

  const base = () => scoped.filter((w) =>
    (!f.tur || w.item_type === f.tur) &&
    (!f.durum || (f.durum === 'acik' ? OPEN(w) : w.status === f.durum)) &&
    (!f.sorumlu || w.owner_id === f.sorumlu) &&
    (!f.sirket || w.company_id === f.sirket) &&
    (!f.proje || (f.proje === '-' ? !w.parent_id : w.parent_id === f.proje)) &&
    (!f.q || w.title.toLocaleLowerCase('tr-TR').includes(f.q.toLocaleLowerCase('tr-TR')) || rc(w).toLowerCase().includes(f.q.toLowerCase()) || (S.crByItem?.[w.id]?.ticket_no || '').toLocaleLowerCase('tr-TR').includes(f.q.toLocaleLowerCase('tr-TR'))));
  const quick = { '': () => true, benim: (w) => w.owner_id === S.me.id || (w.work_assignees || []).some((a) => a.user_id === S.me.id) || onTeam(w), tikali: (w) => w.is_blocked && OPEN(w), geciken: isLate };
  let shown = [];
  const draw = () => {
    const b = base();
    $('#chips').innerHTML = [['', 'Tümü'], ['benim', 'Bana Ait'], ['tikali', 'Tıkalı'], ['geciken', 'Geciken']].map(([k, l]) => `<span class="chip ${k === 'tikali' || k === 'geciken' ? 'warn' : ''} ${f.hizli === k ? 'on' : ''}" data-k="${k}">${l} ${b.filter(quick[k]).length}</span>`).join('');
    $$('#chips .chip').forEach((c) => (c.onclick = () => { f.hizli = c.dataset.k; draw(); }));
    shown = b.filter(quick[f.hizli]);
    $('#cnt').textContent = `${shown.length} kayıt`;
    $('#lst').innerHTML = shown.length ? tableH(shown, tur === 'cr' ? 'cr' : 'list') : emptyH('Bu filtrelere uyan kayıt yok', { img: 'search', sub: 'Arama metnini veya seçili filtreleri değiştirmeyi deneyin.' });
    bindRows($('#lst'));
  };
  $('#fq').oninput = (e) => { f.q = e.target.value.trim(); draw(); };
  $('#ftur') && ($('#ftur').onchange = (e) => { f.tur = e.target.value; draw(); });
  $('#fdurum').onchange = (e) => { f.durum = e.target.value; draw(); };
  $('#fsor').onchange = (e) => { f.sorumlu = e.target.value; draw(); };
  $('#fsir') && ($('#fsir').onchange = (e) => { f.sirket = e.target.value; draw(); });
  $('#fprj') && ($('#fprj').onchange = (e) => { f.proje = e.target.value; draw(); });
  $('#csv').onclick = () => exportCsv(shown, title);
  $('#bulk').onclick = () => bulkAlloc();
  draw();
}

function exportCsv(rows, title) {
  const cols = [['No', (w) => rc(w)], ['Başlık', (w) => w.title], ['Tür', (w) => TYPES[w.item_type]], ['Bağlı Proje', (w) => { const p = w.parent_id && itemById(w.parent_id); return p ? `${rc(p)} · ${p.title}` : ''; }], ['Durum', (w) => STATUS[w.status]], ['Öncelik', (w) => PRIO[w.priority]], ['Sorumlu', (w) => pname(w.owner_id)], ['Tıkalı', (w) => (w.is_blocked ? 'Evet' : 'Hayır')], ['Bütçe (TL)', (w) => (Number(w.budget_try) > 0 ? Number(w.budget_try) : '')], ['Harcanan (TL)', (w) => Math.round(S.costMap?.[w.id]?.gerceklesen || 0) || ''], ['Planlanan (TL)', (w) => Math.round(S.costMap?.[w.id]?.planlanan || 0) || ''], ['Kimi Bekliyoruz', (w) => WAIT[w.waiting_on]], ['Tıkanma Nedeni', (w) => w.blocker_note], ['Sıradaki Adım', (w) => w.next_action], ['Sıradaki Adım Tarihi', (w) => fD(w.next_action_date)], ['Başlangıç', (w) => fD(w.start_date)], ['Bitiş', (w) => fD(w.due_date)], ['Tahmini Başlangıç', (w) => fD(w.est_start_date)], ['Tahmini Bitiş', (w) => fD(w.est_due_date)], ['Gecikti', (w) => (isLate(w) ? 'Evet' : 'Hayır')], ['Oluşturulma', (w) => fDT(w.created_at)], ['Son Güncelleme', (w) => fDT(w.last_update_at)]];
  const q = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  const csv = '﻿' + [cols.map((c) => q(c[0])).join(';'), ...rows.map((w) => cols.map((c) => q(c[1](w))).join(';'))].join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `${title} ${new Date().toLocaleDateString('tr-TR')}.csv`;
  a.click();
}

// ---------------------------------------------------------------- FORM ALANLARI
const fIn = (name, label, val, o = {}) => `<div class="fld ${o.full ? 'full' : ''}"><label>${label}${o.req ? ' *' : ''}</label><input name="${name}" type="${o.type || 'text'}" value="${esc(val ?? '')}" ${o.req ? 'required' : ''} ${o.dis ? 'disabled' : ''} ${o.step ? `step="${o.step}"` : ''} ${o.ph ? `placeholder="${esc(o.ph)}"` : ''}></div>`;
const fSel = (name, label, map, val, o = {}) => `<div class="fld ${o.full ? 'full' : ''}"><label>${label}${o.req ? ' *' : ''}</label><select name="${name}" ${o.dis ? 'disabled' : ''}>${opts(map, val ?? '', o.empty)}</select></div>`;
// Planlamada durumu: tahmini bitiş alanını göster; planlamadan çıkarken tahmini tarihi bitişe öner
function bindPlanning(form) {
  const st = form?.querySelector('select[name=status]'), est = form?.querySelector('input[name=est_due_date]'), due = form?.querySelector('input[name=due_date]');
  const ests = form?.querySelector('input[name=est_start_date]'), sta = form?.querySelector('input[name=start_date]');
  if (!st || !est) return;
  const fld = est.closest('.fld'), dfl = due?.closest('.fld'), sfl = ests?.closest('.fld');
  let prev = st.value;
  const tog = () => { const pl = st.value === 'planlama'; fld.style.display = pl || est.value ? '' : 'none'; if (sfl) sfl.style.display = pl || ests.value ? '' : 'none';
    [est, ests].forEach((x) => { if (!x) return; x.required = pl; const lb = x.closest('.fld').querySelector('label'); lb.innerHTML = lb.innerHTML.replace(/ \*$/, '') + (pl ? ' *' : ''); }); dfl && dfl.querySelector('label') && (dfl.querySelector('label').innerHTML = pl ? 'Bitiş Tarihi <small class="muted">(kesinleşince)</small>' : 'Bitiş Tarihi'); };
  st.addEventListener('change', () => {
    if (prev === 'planlama' && st.value !== 'planlama' && st.value !== 'iptal' && ests?.value && sta && !sta.value && !sta.disabled) { sta.value = ests.value; toast('Tahmini başlangıç, başlangıç tarihine aktarıldı.'); }
    if (prev === 'planlama' && st.value !== 'planlama' && st.value !== 'iptal' && due && !due.value && !due.disabled) {
      if (est.value) { due.value = est.value; toast('Tahmini bitiş, bitiş tarihine aktarıldı. Kesin tarihi kontrol edin.'); }
      else toast('Planlamadan çıkıyor: lütfen kesin bitiş tarihini girin.', true);
      due.focus();
    }
    prev = st.value; tog();
  });
  tog();
}
const fTa = (name, label, val, o = {}) => `<div class="fld full"><label>${label}</label><textarea name="${name}" ${o.dis ? 'disabled' : ''} ${o.ph ? `placeholder="${esc(o.ph)}"` : ''}>${esc(val ?? '')}</textarea></div>`;
// üst kayıt seçilince masraf yerinin projeden otomatik alınacağını göster
function bindParentInfo(form, self) {
  const sel = form && $('select[name=parent_id]', form), box = form && $('[data-pinfo]', form);
  if (!sel || !box) return;
  const draw = async () => {
    const par = itemById(sel.value);
    if (!par) { box.innerHTML = ''; return; }
    box.innerHTML = '<small class="muted">Masraf yeri kontrol ediliyor…</small>';
    if (!S.ccReady) await loadCC().catch(() => {});
    const al = await itemAlloc(par).catch(() => ({ rows: [] }));
    if (itemById(sel.value) !== par) return;
    const own = self && (await sb.from('cost_allocations').select('id').eq('target', 'kayit').eq('target_id', self.id).limit(1)).data?.length;
    box.innerHTML = al.rows.length
      ? `<div class="pi ok">${ico('check')}<span>Masraf yeri ${al.from.id === par.id ? 'projeden' : 'üst kayıttan'} otomatik alınır: <b>${al.rows.map((r) => `${allocTxt(r, true)} %${Number(r.percent).toLocaleString('tr-TR')}`).join(', ')}</b>${own && self.parent_id === par.id ? '<br><small>Bu kaydın kendine özel dağılımı var; projeninkine dönmek için Maliyet kartında “Projeden al”a basın.</small>' : own ? '<br><small>Kaydettiğinizde bu kaydın özel dağılımı kaldırılır ve projeninki kullanılır.</small>' : ''}</span></div>`
      : `<div class="pi warn">${ico('warn')}<span>Seçilen ${rc(par)} kaydında masraf yeri tanımlı değil. <a href="#/kayit/${par.item_no}">Projeye tanımlayın</a>; bu kayıt otomatik onu kullanır.</span></div>`;
  };
  sel.addEventListener('change', draw); draw();
}
function parentSel(val, self) {
  const bad = new Set(); if (self) { const add = (id) => { bad.add(id); (S.items || []).filter((c) => c.parent_id === id).forEach((c) => add(c.id)); }; add(self.id); }
  const cand = (S.items || []).filter((w) => !bad.has(w.id) && (OPEN(w) || w.id === val));
  return `<div class="fld full"><label>Üst Kayıt (Ana Proje)</label><select name="parent_id" ${self && !canEdit(self) ? 'disabled' : ''}><option value="">— Yok (bağımsız kayıt)</option>${treeOrder(cand).map(([w, d]) => `<option value="${w.id}" ${w.id === val ? 'selected' : ''}>${'\u00a0\u00a0'.repeat(d * 2)}${d ? '↳ ' : ''}${rc(w)} · ${esc(w.title)}</option>`).join('')}</select><div class="pinfo" data-pinfo></div></div>`;
}
const activeProfiles = () => Object.fromEntries(S.profiles.filter((p) => p.is_active).map((p) => [p.id, p.full_name || p.email]));
const compMap = () => Object.fromEntries(S.companies.map((c) => [c.id, c.name]));
const vendMap = () => Object.fromEntries(S.vendors.map((v) => [v.id, v.name]));

function crFields(c = {}, dis) {
  return `<div class="sub full">Talep / İstek Bilgileri</div>
  <div class="fld full"><label>Talep Türü *</label><div class="kind kreq">${Object.entries(REQ_KIND).map(([k, l]) => `<label><input type="radio" name="cr.request_kind" value="${k}" ${(c.request_kind || 'gelistirme') === k ? 'checked' : ''} ${dis ? 'disabled' : ''}>${ico(k === 'donanim' ? 'device' : k === 'lisans' ? 'key' : 'gear')}${l}</label>`).join('')}</div></div>
  ${S.ticketReady ? `${fIn('cr.ticket_no', 'Ticket No', c.ticket_no, { dis, ph: 'Ör. INC-20451' })}<div class="fld"><label>Ticket Linki</label><div class="lnk"><input name="cr.ticket_url" type="text" inputmode="url" value="${esc(c.ticket_url ?? '')}" ${dis ? 'disabled' : ''} placeholder="https://…">${safeUrl(c.ticket_url) ? `<a class="btn sm o" href="${esc(c.ticket_url)}" target="_blank" rel="noopener noreferrer">${ico('ext')}Aç</a>` : ''}</div></div>` : ''}
  ${fIn('cr.requester_name', 'Talep Eden', c.requester_name, { dis })}${fIn('cr.department', 'Departman', c.department, { dis })}
  ${fIn('cr.erp_module', 'ERP Modülü', c.erp_module, { dis })}${fSel('cr.category', 'Kategori', CR_CAT, c.category, { empty: 'Seçiniz', dis })}
  ${fTa('cr.business_need', 'İş İhtiyacı / Gerekçe', c.business_need, { dis })}
  ${c.id ? fSel('cr.stage', 'Aşama', CR_STAGES, c.stage, { dis }) : ''}
  <div class="full klines"><div class="sub">Ürünler ve Fiyatlar</div><div id="crlines"></div></div>
  <div class="full kgel"><div class="grid2">
  <div class="sub full">Efor ve Maliyet</div>
  <div class="fld"><label>Tedarikçi</label><select name="cr.vendor_id" ${dis ? 'disabled' : ''}><option value="">— Seçiniz</option>${S.vendors.filter((v) => v.is_active !== false || v.id === c.vendor_id).map((v) => `<option value="${v.id}" ${v.id === c.vendor_id ? 'selected' : ''}>${esc(v.name)}${v.effort_unit_price != null ? ` · ${money(v.effort_unit_price, v.effort_currency)}/${EFF_S[v.effort_unit] || 'gün'}` : ''}</option>`).join('')}</select></div>
  ${fSel('cr.effort_unit', 'Efor Birimi', EFF_U, c.effort_unit || 'gun', { dis })}
  ${fIn('cr.effort_unit_price', 'Efor Birim Fiyatı', c.effort_unit_price, { type: 'number', step: '0.01', dis, ph: 'Tedarikçi seçince otomatik gelir' })}
  ${fxFields('cr.', c.currency || 'TRY', c.fx_rate && c.currency !== 'TRY' ? c.fx_rate : '', { dis })}
  ${fIn('cr.estimated_effort_days', `Tahmini Efor (<span class="eu">${EFF_S[c.effort_unit] || 'gün'}</span>)`, c.estimated_effort_days, { type: 'number', step: '0.01', dis })}${fIn('cr.actual_effort_days', `Gerçekleşen Efor (<span class="eu">${EFF_S[c.effort_unit] || 'gün'}</span>)`, c.actual_effort_days, { type: 'number', step: '0.01', dis })}
  ${fIn('cr.estimated_cost', 'Tahmini Maliyet', c.estimated_cost, { type: 'number', step: '0.01', dis })}${fIn('cr.actual_cost', 'Gerçekleşen Maliyet', c.actual_cost, { type: 'number', step: '0.01', dis })}
  <div class="full costbox" id="costbox"></div>
  </div></div>
  ${c.id ? `${fIn('cr.approved_by_name', 'Onaylayan', c.approved_by_name, { dis })}${fSel('cr.approval_result', 'Onay Sonucu', APPROVAL, c.approval_result, { empty: '—', dis })}
  ${fIn('cr.approval_date', 'Onay Tarihi', c.approval_date, { type: 'date', dis })}${fIn('cr.live_date', 'Canlıya Alınma Tarihi', c.live_date, { type: 'date', dis })}` : ''}`;
}
// talep formu: tedarikçi seçilince birim fiyat gelir, efor × fiyat = maliyet
function bindCrCost(form) {
  const g = (n) => form.querySelector(`[name="cr.${n}"]`);
  if (!g('vendor_id') || g('vendor_id').disabled) return;
  const calc = () => {
    const price = num(g('effort_unit_price').value), cur = g('currency').value, rate = num(g('fx_rate')?.value);
    const unit = EFF_S[g('effort_unit').value];
    $$('.eu', form).forEach((e) => (e.textContent = unit));
    const lock = price != null;
    for (const k of ['estimated', 'actual']) {
      const e = num(g(k + '_effort_days').value), out = g(k + '_cost');
      out.readOnly = lock; out.title = lock ? 'Efor × birim fiyat ile otomatik hesaplanır' : '';
      if (lock) out.value = e == null ? '' : (Math.round(e * price * 100) / 100).toFixed(2);
    }
    const line = (k, l) => { const v = num(g(k + '_cost').value), e = num(g(k + '_effort_days').value); if (v == null) return ''; return `<div><label>${l}</label><b>${money(v, cur)}</b>${lock && e != null ? `<small>${e.toLocaleString('tr-TR')} ${unit} × ${money(price, cur)}</small>` : ''}${cur !== 'TRY' && rate ? `<small>≈ ${money(toTry(v, cur, rate))} (kur ${rate.toLocaleString('tr-TR', { maximumFractionDigits: 4 })})</small>` : ''}</div>`; };
    const h = line('estimated', 'Tahmini Toplam Maliyet') + line('actual', 'Gerçekleşen Toplam Maliyet');
    $('#costbox', form).innerHTML = h ? `<div class="costs">${h}</div>` : `<span class="muted" style="font-size:12px">Tedarikçi ve efor girildiğinde toplam maliyet burada hesaplanır.</span>`;
  };
  g('vendor_id').addEventListener('change', () => {
    const v = S.vendors.find((x) => x.id === g('vendor_id').value);
    if (v && v.effort_unit_price != null) {
      g('effort_unit_price').value = v.effort_unit_price; g('effort_unit').value = v.effort_unit || 'gun';
      if (g('currency').value !== (v.effort_currency || 'TRY')) { g('currency').value = v.effort_currency || 'TRY'; g('currency').dispatchEvent(new Event('change')); }
      toast(`${v.name} efor birim fiyatı getirildi: ${money(v.effort_unit_price, v.effort_currency)} / ${EFF_S[v.effort_unit]}`);
    }
    calc();
  });
  ['effort_unit_price', 'estimated_effort_days', 'actual_effort_days', 'estimated_cost', 'actual_cost'].forEach((n) => g(n).addEventListener('input', calc));
  g('effort_unit').addEventListener('change', calc);
  bindFx(form, 'cr.', null, calc);
  calc();
}
function prFields(p = {}, dis) {
  return `<div class="sub full">Satın Alma Bilgileri</div>
  ${fIn('pr.requester_name', 'Talep Eden', p.requester_name, { dis })}${fSel('pr.request_type', 'Talep Türü', REQ_T, p.request_type, { empty: 'Seçiniz', dis })}
  ${fIn('pr.quantity', 'Adet', p.quantity, { type: 'number', step: '1', dis })}${fIn('pr.estimated_amount', 'Tahmini Tutar (₺)', p.estimated_amount, { type: 'number', step: '0.01', dis })}
  ${fTa('pr.justification', 'Gerekçe', p.justification, { dis })}
  ${p.id ? `${fIn('pr.order_no', 'Sipariş No', p.order_no, { dis })}${fIn('pr.approved_by_name', 'Onaylayan', p.approved_by_name, { dis })}
  ${fSel('pr.approval_result', 'Onay Sonucu', APPROVAL, p.approval_result, { empty: '—', dis })}${fIn('pr.approval_date', 'Onay Tarihi', p.approval_date, { type: 'date', dis })}` : ''}`;
}
function fixUrls(out) {
  for (const g of ['cr', 'pr']) { const u = out[g]?.ticket_url; if (u) { const v = /^https?:\/\//i.test(u) ? u : 'https://' + u.replace(/^\/+/, ''); try { new URL(v); out[g].ticket_url = v; } catch { throw new Error('Ticket linki geçerli bir adres değil.'); } } }
  return out;
}
function readForm(form) {
  const out = { w: {}, cr: {}, pr: {} };
  $$('input[name],select[name],textarea[name]', form).forEach((el) => {
    if (el.disabled || (el.type === 'radio' && !el.checked)) return;
    const [grp, key] = el.name.includes('.') ? el.name.split('.') : ['w', el.name];
    let v = el.type === 'checkbox' ? el.checked : el.value.trim();
    if (v === '' ) v = null;
    else if (el.type === 'number') v = Number(v);
    out[grp][key] = v;
  });
  for (const g of Object.values(out)) if ('fx_rate' in g && g.fx_rate == null) delete g.fx_rate;
  return out;
}

// ---------------------------------------------------------------- YENİ KAYIT
async function viewNew(main, q) {
  await loadItems();
  let tur = q.get('tur') || 'proje';
  const ust = q.get('ust') || '';
  const parent = ust ? itemById(ust) : null;
  const me = S.me;
  const draw = () => {
    main.innerHTML = `
    <div class="ph"><div><p class="crumb">${listOf(tur)[1]} › Yeni Kayıt</p><h1>${parent ? `Alt Kayıt · <span class="code">${rc(parent)}</span> ${esc(parent.title)}` : 'Yeni Kayıt'}</h1><p>Kaydedince türüne göre otomatik numara verilir (SSY-P-…, SSY-T-…, SSY-S-…).</p></div></div>
    <form class="card" id="nf" style="max-width:880px">
      <div class="grid2">
        ${fSel('item_type', 'Tür', TYPES, tur, { req: true })}
        ${fSel('company_id', 'Şirket', compMap(), parent?.company_id || S.co || S.companies[0]?.id, { req: true })}
        ${parentSel(ust, null)}
        ${fIn('title', 'Başlık', '', { req: true, full: true, ph: 'Kısa ve anlaşılır bir başlık' })}
        ${fTa('description', 'Açıklama', '')}
        ${fSel('priority', 'Öncelik', PRIO, 'orta')}
        ${fSel('status', 'Durum', STATUS, 'yapilacak')}
        ${isAdmin() ? fSel('owner_id', 'Sorumlu', activeProfiles(), me.id, { req: true }) : `<div class="fld"><label>Sorumlu</label><div class="ro">${esc(me.full_name || me.email)}</div></div>`}
        ${fIn('start_date', 'Başlangıç Tarihi', '', { type: 'date' })}
        ${fIn('due_date', 'Bitiş Tarihi', '', { type: 'date' })}
        ${fIn('est_start_date', 'Tahmini Başlangıç (planlama)', '', { type: 'date' })}
        ${fIn('est_due_date', 'Tahmini Bitiş (planlama)', '', { type: 'date' })}
        ${fIn('estimated_hours', 'Tahmini Süre (saat)', '', { type: 'number', step: '0.01' })}
        ${fIn('next_action', 'Sıradaki Adım', '', { ph: 'Ör. Tedarikçiden teklif alınacak' })}
        ${fIn('next_action_date', 'Sıradaki Adım Tarihi', '', { type: 'date' })}
        ${tur === 'surec' ? fIn('process_name', 'Süreç Adı', '') + fIn('current_step', 'Mevcut Adım', '') : ''}
        ${tur === 'cr' ? crFields() : ''}
        ${tur === 'talep' ? prFields() : ''}
        ${parent?.is_draft ? `<div class="fld full"><div class="drnote">${ico('edit')}Üst kayıt taslak olduğu için bu kayıt da <b>taslak</b> olarak açılır; üst kayıt yayına alınınca birlikte yayına alınır.</div></div>`
          : ['proje', 'cr'].includes(tur) ? `<div class="fld full"><label class="chk drchk"><input type="checkbox" name="is_draft"> <span><b>Taslak olarak kaydet</b><small>Raporlarda, panoda, listelerde ve maillerde görünmez; yalnızca siz, sorumlu ve yöneticiler görür. Hazır olunca “Yayına al” ile yayınlanır.</small></span></label></div>` : ''}
      </div>
      <div class="form-actions"><a class="btn o" href="javascript:history.back()">Vazgeç</a><button class="btn" type="submit">${ico('check')}Kaydet</button></div>
    </form>`;
    $('select[name=item_type]').onchange = (e) => { tur = e.target.value; draw(); };
    const lines = bindCr($('#nf'), [], false);
    bindParentInfo($('#nf'));
    bindPlanning($('#nf'));
    trackDirty($('#nf'));
    $('#nf').onsubmit = async (e) => {
      e.preventDefault();
      await loadHol();
      if (!(await holCheck([[e.target.querySelector('[name=due_date]'), 'Bitiş tarihi'], [e.target.querySelector('[name=est_due_date]'), 'Tahmini bitiş']], S.co))) return;
      const btn = $('button[type=submit]', e.target); btn.disabled = true;
      let w, cr, pr; try { ({ w, cr, pr } = fixUrls(readForm(e.target))); } catch (err) { toast(err.message, true); btn.disabled = false; return; }
      if (!w.title) { toast('Başlık zorunlu.', true); btn.disabled = false; return; }
      if (planErr(w)) { toast(planErr(w), true); btn.disabled = false; return; }
      if (w.item_type === 'cr' && lines && cr.request_kind !== 'gelistirme') { const m = lines.check(); if (m) { toast(m, true); btn.disabled = false; return; } }
      w.owner_id = isAdmin() ? w.owner_id || me.id : me.id;
      w.created_by = me.id;
      const { data, error } = await sb.from('work_items').insert(w).select('id,item_no,ref_code').single();
      if (error) { toast(trErr(error), true); btn.disabled = false; return; }
      let e2 = null;
      if (w.item_type === 'cr') { e2 = (await sb.from('change_requests').insert({ ...cr, work_item_id: data.id })).error; if (!e2) await saveLines(data.id, cr.request_kind, lines).catch((x) => (e2 = x)); }
      if (w.item_type === 'talep') e2 = (await sb.from('procurement_requests').insert({ ...pr, work_item_id: data.id })).error;
      if (w.is_draft || parent?.is_draft) S.draftN = undefined;
      if (e2) toast('Kayıt açıldı ama ek bilgiler kaydedilemedi: ' + trErr(e2), true); else toast(`${rc(data)} ${w.is_draft || parent?.is_draft ? 'taslak olarak ' : ''}oluşturuldu.`);
      S.dirty = false;
      location.hash = '#/kayit/' + data.item_no;
    };
  };
  draw();
}

// ---------------------------------------------------------------- DETAY
// Kayıt detayı bölümleri: kayıt her açıldığında kapalı gelir; kullanıcının açtığı bölüm aynı kayıtta (yenilemelerde) açık kalır
const SEC = { id: null, open: new Set() };
const secC = (k) => `sec${SEC.open.has(k) ? '' : ' cl'}" data-sec="${k}`;
document.addEventListener('click', (e) => {
  const h = e.target.closest('.card.sec > .ch:first-child'); if (!h || e.target.closest('button,input,select,textarea,label,a:not(.wb-tg)')) return;
  const c = h.parentElement, k = c.dataset.sec; c.classList.toggle('cl');
  if (c.classList.contains('cl')) SEC.open.delete(k); else SEC.open.add(k);
});
async function viewDetail(main, no) {
  const pre = Promise.all([loadItems(), loadAllItems(), loadActions().catch(() => {})]); // kayıtla aynı anda yüklensin
  pre.catch(() => {});
  const { data: w, error } = await rawFrom('work_items').select('*, work_assignees(id,user_id), project_team(user_id,role)').eq('item_no', no).maybeSingle();
  if (error) throw error;
  // başka şirketin kaydı açıldıysa (bildirim, bağlantı) o şirkete geç
  if (w && S.co && w.company_id !== S.co && canPickCo() && coById(w.company_id)) return setCo(w.company_id, { msg: coById(w.company_id).name + ' kaydı açıldı; şirket seçimi ' + coShort(coById(w.company_id)) + ' olarak değiştirildi.' });
  if (!w) { await pre; main.innerHTML = `<div class="card empty">${code(no)} bulunamadı veya görme yetkiniz yok.</div>`; return; }
  if (SEC.id !== w.id) { SEC.id = w.id; SEC.open.clear(); }
  const [crR, prR, notesR, auditR, wProds, wAssets, wDocs, nWbs, crLinesR] = await Promise.all([
    w.item_type === 'cr' ? sb.from('change_requests').select('*').eq('work_item_id', w.id).maybeSingle() : { data: null },
    w.item_type === 'talep' ? sb.from('procurement_requests').select('*').eq('work_item_id', w.id).maybeSingle() : { data: null },
    sb.from('work_notes').select('*').eq('work_item_id', w.id).order('created_at', { ascending: false }),
    sb.from('audit_logs').select('*').or(`and(table_name.eq.work_items,record_id.eq.${w.id}),new_data->>work_item_id.eq.${w.id},old_data->>work_item_id.eq.${w.id}`).order('changed_at', { ascending: false }).limit(300),
    loadProducts((q) => q.eq('work_item_id', w.id)).catch(() => []),
    rawFrom('assets').select('*').or(`work_item_id.eq.${w.id},cost_work_item_id.eq.${w.id}`).order('created_at', { ascending: false }).then((r) => r.data || [], () => []),
    loadDocs((q) => q.eq('work_item_id', w.id)).catch(() => null),
    w.item_type === 'proje' ? rawFrom('wbs_items').select('id', { count: 'exact', head: true }).eq('work_item_id', w.id).then((r) => r.count || 0, () => 0) : 0,
    w.item_type === 'cr' ? sb.from('request_lines').select('*').eq('work_item_id', w.id).order('sort_order') : { data: [] },
    pre,
  ]);
  const cr = crR.data, pr = prR.data;
  const crLines = cr ? crLinesR.data || [] : [];
  if ((location.hash || '').split('?')[0] !== '#/kayit/' + no) return; // bu arada başka sayfaya geçildi
  const acts = S.actions.filter((a) => a.work_item_id === w.id).sort((a, b) => (a.status === 'acik') === (b.status === 'acik') ? (a.due_date || '9') < (b.due_date || '9') ? -1 : 1 : a.status === 'acik' ? -1 : 1);
  const edit = canEdit(w), adm = isAdmin(), mgr = isManager(), sir = isSirket(), noteOk = edit || sir, dis = !edit;
  const late = isLate(w);

  let stepper = '';
  if (cr) {
    const flow = ['yeni', 'analiz', 'tahmin', 'onaylandi', 'gelistirme', 'uat', 'canli', 'kapandi'];
    const rej = cr.stage === 'reddedildi';
    const idx = rej ? flow.indexOf('onaylandi') : flow.indexOf(cr.stage);
    stepper = `<div class="card" style="margin-bottom:14px"><div class="ch">Talep Aşaması${rej ? ' <span class="tag t-iptal">Reddedildi</span>' : ''}</div><div class="steps">${flow.map((s, i) => `<div class="st ${i < idx ? 'done' : i === idx ? (rej ? 'rej' : 'cur') : ''}"><i>${i < idx ? '✓' : rej && i === idx ? '✕' : i + 1}</i>${rej && i === idx ? 'Reddedildi' : CR_STAGES[s]}</div>`).join('')}</div></div>`;
  }

  const asg = (w.work_assignees || []);
  const drParD = w.is_draft && !!itemAny(w.parent_id)?.is_draft;
  const drPub = w.is_draft && !drParD && edit && (adm || w.created_by === S.me.id || w.owner_id === S.me.id);
  main.innerHTML = `
  ${w.is_draft ? `<div class="drbar">${ico('edit')}<div><b>Taslak</b> – Bu kayıt raporlarda, panoda, listelerde ve maillerde görünmez; yalnızca açan kişi, sorumlu ve yöneticiler görür.${drParD ? ' Üst kayıt yayına alınınca bu kayıt da yayına alınır.' : ''}</div>${drPub ? `<button class="btn" id="pubB" type="button">${ico('check')}Yayına al</button>` : ''}</div>` : ''}
  <div class="ph"><div><p class="crumb"><a href="${listOf(w.item_type)[0]}">${listOf(w.item_type)[1]}</a> › ${(() => { const ch = []; let p = itemById(w.parent_id); while (p && ch.length < 6) { ch.unshift(p); p = itemById(p.parent_id); } return ch.map((p) => `<a href="#/kayit/${p.item_no}">${rc(p)} ${esc(p.title)}</a> › `).join(''); })()}${rc(w)}</p>
    <h1><span class="code">${rc(w)}</span> ${esc(w.title)} ${w.is_draft ? '<span class="tag t-draft">Taslak</span> ' : ''}${tagS(w.status)} ${tagP(w.priority)} ${late ? '<span class="tag t-devam">Gecikti</span>' : ''}</h1>
    ${(() => { const pp = itemById(w.parent_id); return pp ? `<a class="dpar" href="#/kayit/${pp.item_no}" title="Bağlı olduğu kaydı aç">${ico('folder')}<span>Bağlı ${pp.item_type === 'proje' ? 'proje' : 'kayıt'}:</span><b class="code">${rc(pp)}</b><span class="dpt">${esc(pp.title)}</span>${tagS(pp.status)}</a>` : ['cr', 'talep'].includes(w.item_type) ? '<span class="dpar none">' + ico('folder') + 'Bir projeye bağlı değil</span>' : ''; })()}
    <div class="meta"><span>Açılış: <b>${fDT(w.created_at)}</b></span><span>Açan: <b>${esc(pname(w.created_by))}</b></span><span>Son güncelleme: <b>${fDT(w.last_update_at)}</b></span>${w.completed_at ? `<span>Tamamlanma: <b>${fDT(w.completed_at)}</b></span>` : ''}</div></div>
    <span class="sp"></span>
    ${edit ? '' : '<span class="tag t-yapilacak" title="Yalnızca sorumlu, atananlar ve yönetici düzenleyebilir">Yalnızca görüntüleme</span>'}
  </div>
  ${w.item_type === 'proje' && nWbs ? `<div class="card wbc" style="margin-${nWbs ? 'bottom' : 'top'}:14px" id="wbsc"><div class="ch">${ico('list')}WBS · İş Kırılım Yapısı</div><div class="muted">Yükleniyor…</div></div>` : ''}
  <div class="det">
    <div>
      ${stepper}
      ${w.item_type === 'proje' ? '<div class="card" style="margin-bottom:14px" id="teamc"></div>' : ''}
      ${(() => { const kids = (S.items || []).filter((c) => c.parent_id === w.id); const done = kids.filter((c) => c.status === 'tamamlandi').length;
        return kids.length || edit ? `<div class="card" style="margin-bottom:14px"><div class="ch">${ico('folder')}Alt Kayıtlar ${kids.length ? `<span class="muted" style="font-weight:500;font-size:12px">${done}/${kids.length} tamamlandı</span>` : ''}<span class="sp"></span>${edit ? `<a class="btn sm" href="#/yeni?ust=${w.id}&tur=proje">${ico('plus')}Alt Proje Ekle</a>` : ''}</div>
        ${kids.length ? `<div class="prog"><u style="width:${(done / kids.length) * 100}%"></u></div><div class="blk">${kids.map((c) => `<a class="bi" href="#/kayit/${c.item_no}"><div><b>${rc(c)} · ${esc(c.title)}</b><br><small>${TYPES[c.item_type]} · ${esc(pname(c.owner_id))} · <span class="${isLate(c) ? 'late' : ''}">Bitiş ${fD(c.due_date)}</span>${childCount(c) ? ' · ' + childCount(c) + ' alt kayıt' : ''}</small></div>${tagS(c.status)}</a>`).join('')}</div>` : '<div class="muted">Bu kayda bağlı alt proje veya görev yok.</div>'}</div>` : ''; })()}
      <form class="card" id="df">
        <div class="ch">Genel Bilgiler</div>
        <div class="grid2">
          ${parentSel(w.parent_id, w)}
          ${fIn('title', 'Başlık', w.title, { req: true, full: true, dis })}
          ${fTa('description', 'Açıklama', w.description, { dis })}
          ${fSel('item_type', 'Tür', TYPES, w.item_type, { dis: true })}
          ${fSel('company_id', 'Şirket', compMap(), w.company_id, { dis: !mgr || !!w.parent_id })}
          ${fSel('status', 'Durum', STATUS, w.status, { dis })}
          ${fSel('priority', 'Öncelik', PRIO, w.priority, { dis })}
          ${fSel('owner_id', 'Sorumlu', mgr ? activeProfiles() : { [w.owner_id]: pname(w.owner_id) }, w.owner_id, { dis: !mgr })}
          <div class="fld"><label>Atananlar</label><div class="asg" id="asg">${asg.map((a) => `<span class="p"><span class="av s">${esc(initials(pname(a.user_id)))}</span>${esc(pname(a.user_id))}${mgr ? `<button type="button" data-del="${a.id}" title="Çıkar">×</button>` : ''}</span>`).join('') || '<span class="muted">—</span>'}
            ${mgr ? `<select id="addasg" style="width:auto;padding:4px 8px"><option value="">+ Kişi ekle</option>${S.profiles.filter((p) => p.is_active && !asg.some((a) => a.user_id === p.id)).map((p) => `<option value="${p.id}">${esc(p.full_name || p.email)}</option>`).join('')}<option value="__new">＋ Yeni kişi tanımla…</option></select>` : ''}</div></div>
          ${fIn('start_date', 'Başlangıç Tarihi', w.start_date, { type: 'date', dis: dis || !!nWbs })}
          ${fIn('due_date', 'Bitiş Tarihi', w.due_date, { type: 'date', dis: dis || !!nWbs })}
          ${fIn('est_start_date', 'Tahmini Başlangıç (planlama)', w.est_start_date, { type: 'date', dis: dis || !!nWbs })}
          ${fIn('est_due_date', 'Tahmini Bitiş (planlama)', w.est_due_date, { type: 'date', dis: dis || !!nWbs })}
          ${nWbs ? `<div class="full muted" style="font-size:12px;margin-top:-4px">${ico('list')} Tarihler WBS'ten hesaplanıyor (${nWbs} satır) · değiştirmek için yukarıdaki WBS kartını kullanın${w.progress_pct != null ? ` · tamamlanma <b>%${Math.round(w.progress_pct)}</b>` : ''}</div>` : ''}
          ${fIn('estimated_hours', 'Tahmini Süre (saat)', w.estimated_hours, { type: 'number', step: '0.01', dis })}
          ${fIn('actual_hours', 'Gerçekleşen Süre (saat)', w.actual_hours, { type: 'number', step: '0.01', dis })}
          ${fIn('next_action', 'Sıradaki Adım (kısa not)', w.next_action, { dis })}
          ${fIn('next_action_date', 'Sıradaki Adım Tarihi', w.next_action_date, { type: 'date', dis })}
          ${w.item_type === 'surec' || w.process_name ? fIn('process_name', 'Süreç Adı', w.process_name, { dis }) + fIn('current_step', 'Mevcut Adım', w.current_step, { dis }) : ''}
          <div class="sub full">Bekleme ve Tıkanma</div>
          ${fSel('waiting_on', 'Kimi Bekliyoruz?', WAIT, w.waiting_on, { dis })}
          ${fIn('waiting_party', 'Beklenen Kişi / Firma', w.waiting_party, { dis, ph: 'Ör. Logo Yazılım, Genel Müdür' })}
          <div class="fld full"><label class="chk"><input type="checkbox" name="is_blocked" ${w.is_blocked ? 'checked' : ''} ${dis ? 'disabled' : ''}> Bu kayıt tıkalı (ilerleyemiyor)</label></div>
          <div class="full blockbox" id="bbox" style="${w.is_blocked ? '' : 'display:none'}">
            ${w.is_blocked ? `<b class="lock" style="font-size:13px">${ico('lock')}${daysSince(w.blocked_since)} gündür tıkalı · ${fDT(w.blocked_since)} tarihinden beri</b>` : ''}
            <div class="fld" style="margin-top:8px"><label>Tıkanma Nedeni *</label><textarea name="blocker_note" ${dis ? 'disabled' : ''}>${esc(w.blocker_note ?? '')}</textarea></div>
          </div>
          ${cr ? crFields(cr, dis) : ''}
          ${pr ? prFields(pr, dis) : ''}
        </div>
        ${edit ? `<div class="form-actions">${adm ? `<button type="button" class="btn ghost" id="del">${ico('x')}Kaydı Sil</button><span class="sp"></span>` : ''}<button type="button" class="btn o" id="dclose">Kapat</button><button class="btn" type="submit">${ico('check')}Kaydet ve Kapat</button></div>` : ''}
      </form>
    </div>
    <div>
    ${S.actionsReady ? `<div class="card" id="actc" style="margin-bottom:14px"><div class="ch">${ico('task')}Aksiyonlar <span class="muted" style="font-weight:500;font-size:12px">${acts.filter((a) => a.status === 'acik').length} açık</span><span class="sp"></span>${S.me.is_active && !sir ? `<button class="btn sm" id="addAct">${ico('plus')}Aksiyon Ekle</button>` : ''}</div>
      ${acts.length ? acts.map((a) => actRow(a, { showAssignee: true, noLink: true })).join('') : '<div class="empty" style="padding:14px">Bu kayda bağlı aksiyon yok.</div>'}</div>` : ''}
    <div class="card ${secC('hist')}">
      <div class="ch">${ico('clock')}Tarihçe ve Notlar<span class="sp"></span>${docCanAdd(w) && !sir ? `<button type="button" class="btn o sm" id="mlAdd">${ico('mail')}Yazışma Ekle</button>` : ''}<a class="btn o sm" href="#/tarihce/${w.item_no}">${ico('chart')}Tarihçe Raporu</a></div>
      <div id="sugbn"></div>
      ${noteOk || (S.actionsReady && S.me.is_active) ? `<form class="addnote" id="nf">
        <div class="kind">${noteOk ? `<label><input type="radio" name="kind" value="not" checked>Not</label>` : ''}${S.actionsReady && !sir ? `<label><input type="radio" name="kind" value="aksiyon" ${noteOk ? '' : 'checked'}>Aksiyon</label><label><input type="radio" name="kind" value="gorev">Görev</label>` : ''}</div>
        <textarea name="body" placeholder="${noteOk ? 'Not yaz… (ör. Tedarikçiyle görüşüldü, yarın dönüş yapacak)' : 'Ne yapılacak?'}"></textarea>
        <div class="row" id="nrow-not" ${noteOk ? '' : 'style="display:none"'}><select name="note_type">${opts(NOTE_T, 'guncelleme')}</select><span class="sp"></span><button class="btn sm" type="submit">${ico('plus')}Not Ekle</button></div>
        <div id="nrow-act" ${noteOk ? 'style="display:none"' : ''}>${sir ? '' : `
          <div class="grid2" style="margin-top:8px">
            <div class="fld"><label>Kime atanacak?</label><select name="assignee_id">${opts(assignableFor(w), S.me.id)}${isAdmin() ? '<option value="__new">＋ Yeni kişi tanımla…</option>' : ''}</select></div>
            <div class="fld"><label>Son tarih (deadline)</label><input type="date" name="due_date"></div>
            <div class="fld full"><label>Önce bitmesi gereken aksiyon (isteğe bağlı)</label><select name="depends_on">${depOptions(w.id, null, null)}</select></div>
          </div>
          <div class="row"><span class="sp"></span><button class="btn sm" type="submit">${ico('plus')}<span id="nbtn">Aksiyon Ekle</span></button></div>`}
        </div>
      </form>` : ''}
      <div class="tabs" id="htabs"><a class="on" data-k="all">Tümü</a><a data-k="note">Notlar</a>${wDocs?.some((d) => d.category === 'eposta') ? `<a data-k="mail">Yazışmalar <span class="cnt">${wDocs.filter((d) => d.category === 'eposta').length}</span></a>` : ''}<a data-k="chg">Değişiklikler</a>${wDocs?.some((d) => d.category !== 'eposta') ? '<a data-k="doc">Dokümanlar</a>' : ''}</div>
      <div class="tl" id="tl"></div>
    </div>
    </div>
  </div>
      ${w.item_type === 'proje' && !nWbs && !isSirket() ? `<div class="card wbc" style="margin-${nWbs ? 'bottom' : 'top'}:14px" id="wbsc"><div class="ch">${ico('list')}WBS · İş Kırılım Yapısı</div><div class="muted">Yükleniyor…</div></div>` : ''}
      ${wDocs ? `<div class="card ${secC('doc')}" style="margin-top:14px" id="docc"></div>` : ''}
      ${!sir && (PLAN_TYPES.includes(w.item_type) || wProds.length || wAssets.length) ? `<div class="card ${secC('buy')}" style="margin-top:14px" id="buys"><div class="ch">${ico('cart')}Satın Alınan Sistem / Ürünler<span class="sp"></span>${edit || isManager() ? `<button class="btn sm" id="wpn">${ico('plus')}Sistem / Ürün Ekle</button>` : ''}</div>
        ${productTable(wProds, { item: false, empty: 'Bu projeye bağlı sistem / ürün yok. Ör. “XX tedarikçisinden YY sistemi”: lisans, bakım ve danışmanlık bedelleriyle ekleyin.' })}
        <div class="ch" style="margin-top:16px">${ico('device')}Cihazlar (kalem kalem)<span class="sp"></span>${edit || isManager() ? `<button class="btn sm" id="wan">${ico('plus')}Cihaz Ekle</button>` : ''}</div>
        ${assetTable(wAssets, { item: false, here: w.id, empty: 'Bu projeye bağlı cihaz yok. Ör. CCTV projesinde kameraları marka, model, seri no ile tek tek ekleyin.' })}
      </div>` : ''}
      <div class="card ${secC('risk')}" style="margin-top:14px" id="riskc"></div>
      ${sir ? '' : `<div class="card ${secC('ctr')}" style="margin-top:14px" id="ctrc"></div>
      <div class="card ${secC('cost')}" style="margin-top:14px" id="costc"><div class="ch">${ico('money')}Maliyet ve Masraf Merkezi</div><div class="muted">Yükleniyor…</div></div>`}`;
  (async () => {
    await Promise.all([loadContracts(), loadCtrProds()]);
    const box = $('#ctrc'); if (!box) return;
    const prodIds = new Set((S.ctrProds || []).filter((x) => x.work_item_id === w.id).map((x) => x.contract_id).filter(Boolean));
    const list = S.contracts.filter((c) => c.work_item_id === w.id || prodIds.has(c.id)).sort(ctrSort);
    const can = isManager() || edit;
    if (!list.length && !can) { box.remove(); return; }
    box.innerHTML = `<div class="ch">${ico('doc')}Sözleşmeler<span class="sp"></span>${can ? `<button class="btn sm" id="wcn">${ico('plus')}Sözleşme Ekle</button>` : ''}</div>${contractTable(list, { item: false, empty: 'Bu kayda bağlı sözleşme yok.' })}`;
    const rl = () => viewDetail(main, no);
    bindContracts(box, rl);
    $('#wcn', box) && ($('#wcn', box).onclick = () => contractForm({ work_item_id: w.id }, rl));
  })();
  (async () => {
    await loadRisks().catch(() => {});
    const box = $('#riskc'); if (!box) return;
    const list = (S.risks || []).filter((r) => r.work_item_id === w.id).sort((a, b) => riskOpen(b) - riskOpen(a) || b.score - a.score);
    const op = list.filter(riskOpen), cr = op.filter((r) => r.score >= 15).length;
    box.innerHTML = `<div class="ch">${ico('shield')}Riskler ${list.length ? `<span class="muted" style="font-weight:500;font-size:12px">${op.length} açık${cr ? ` · <span class="late">${cr} kritik</span>` : ''}</span>` : ''}<span class="sp"></span>${list.length ? `<a class="btn sm o" href="#/riskler?kayit=${w.id}">Isı haritası</a>` : ''}${S.me.is_active && !sir ? `<button class="btn sm" id="wrn">${ico('plus')}Risk Ekle</button>` : ''}</div>${riskTable(list, { item: false, empty: 'Bu kayıt için tanımlı risk yok. Projeyi geciktirebilecek, bütçe aşımına yol açabilecek ya da kaliteyi düşürebilecek durumları risk olarak ekleyin.' })}`;
    const rl = () => viewDetail(main, no);
    bindRisks(box, rl);
    $('#wrn', box) && ($('#wrn', box).onclick = () => riskForm({ work_item_id: w.id }, rl));
  })();
  if (w.item_type === 'proje') teamCard($('#teamc'), w, edit).catch((e) => console.error(e));
  if ($('#wbsc')) { const box = $('#wbsc'); const soft = async () => { const y = window.scrollY; const w2 = await wbsFresh(w); box.style.minHeight = box.offsetHeight + 'px'; await wbsCard(box, w2, edit, soft); box.style.minHeight = ''; window.scrollTo(0, y); }; wbsCard(box, w, edit, soft).catch((e) => console.error(e)); }
  if ($('#costc')) costCard($('#costc'), w, edit).catch((e) => { console.error(e); if ($('#costc')) $('#costc').innerHTML = '<div class="muted">Maliyet bilgisi yüklenemedi.</div>'; });

  // aksiyonlar
  const reload = () => { viewDetail(main, no); renderSide(); };
  if ($('#actc')) { bindActs($('#actc'), reload); $('#addAct') && ($('#addAct').onclick = () => actionForm({ work_item_id: w.id }, reload)); }
  // tarihçe
  const events = buildHistory(w, notesR.data || [], auditR.data || [], wDocs || []);
  if ($('#docc')) docCard($('#docc'), w, wDocs, () => viewDetail(main, no));
  // Tarihçe uzun olabilir: önce 15 kayıt, "Daha fazla göster" ile 20'şer açılır
  let tlN = 15;
  const drawTl = (k) => {
    const ev = events.filter((e) => k === 'all' || e.kind === k), sh = ev.slice(0, tlN), more = ev.length - sh.length;
    $('#tl').innerHTML = ev.length ? sh.map((e) => `<div class="tli"><span class="dot ${e.cls}">${ico(e.icon)}</span><div class="c"><b>${esc(e.who)}</b><small>${fDT(e.at)} · ${esc(e.label)}</small>${e.html}</div></div>`).join('')
      + (more > 0 ? `<div class="tl-more"><button type="button" class="btn o sm" id="tlMore">${ico('down')}Daha fazla göster (${more} kayıt daha)</button>${more > 20 ? `<button type="button" class="btn sm ghost" id="tlAll">Tümünü göster</button>` : ''}</div>`
        : ev.length > 15 ? `<div class="tl-more"><button type="button" class="btn sm ghost" id="tlLess">Daha az göster</button></div>` : '') : '<div class="empty">Kayıt yok.</div>';
    bindDocRows($('#tl'), wDocs || [], () => viewDetail(main, no));
    $('#tlMore') && ($('#tlMore').onclick = () => { tlN += 20; drawTl(k); });
    $('#tlAll') && ($('#tlAll').onclick = () => { tlN = ev.length; drawTl(k); });
    $('#tlLess') && ($('#tlLess').onclick = () => { tlN = 15; drawTl(k); $('#tl').closest('.card')?.scrollIntoView({ block: 'start' }); });
  };
  drawTl('all');
  $$('#htabs a').forEach((a) => (a.onclick = () => { $$('#htabs a').forEach((x) => x.classList.toggle('on', x === a)); tlN = 15; drawTl(a.dataset.k); }));
  $('#mlAdd') && ($('#mlAdd').onclick = () => mailAdd(w, () => { SEC.open.add('hist'); viewDetail(main, no); }));
  sugBanner($('#sugbn'), w).catch(() => {});

  const lines = cr ? bindCr($('#df'), crLines, dis) : null;
  bindParentInfo($('#df'), w);
  if (edit) trackDirty($('#df'));
  if ($('#buys')) {
    const rl = () => viewDetail(main, no);
    $('#wpn') && ($('#wpn').onclick = () => productForm({ work_item_id: w.id }, rl));
    $('#wan') && ($('#wan').onclick = () => assetForm({ work_item_id: w.id, asset_type: /cctv|kamera/i.test(w.title) ? 'kamera' : undefined }, rl));
    if (edit || isManager()) { bindProducts($('#buys'), wProds, rl); bindAssets($('#buys'), wAssets, rl); }
  }
  if (edit) bindPlanning($('#df'));
  // tıkalı kutusu aç/kapa
  const cb = $('input[name=is_blocked]');
  if (cb) cb.onchange = () => { $('#bbox').style.display = cb.checked ? '' : 'none'; if (cb.checked && $('select[name=waiting_on]').value === 'yok') $('select[name=waiting_on]').focus(); };

  // kaydet
  // kaydettikten / kapattıktan sonra geldiği sayfaya (yoksa listeye) dön
  function closeDetail() {
    const pv = S.prevHash || '';
    location.hash = pv && !pv.startsWith('#/kayit/' + no) && !pv.startsWith('#/yeni') ? pv : listOf(w.item_type)[0];
  }
  if (edit) $('#df').onsubmit = async (e) => {
    e.preventDefault();
    await loadHol();
    const chg = (k) => { const el = e.target.querySelector(`[name=${k}]`); return el && !el.disabled && el.value && el.value !== (w[k] || '') ? el : null; };
    if (!(await holCheck([[chg('due_date'), 'Bitiş tarihi'], [chg('est_due_date'), 'Tahmini bitiş']], w.company_id))) return;
    const btn = $('button[type=submit]', e.target), btnH = btn.innerHTML; btn.disabled = true; btn.innerHTML = 'Kaydediliyor…';
    const fail = (m) => { toast(m, true); btn.disabled = false; btn.innerHTML = btnH; };
    let f; try { f = fixUrls(readForm(e.target)); } catch (err) { fail(err.message); return; }
    const diff = (orig, upd) => Object.fromEntries(Object.entries(upd).filter(([k, v]) => (orig?.[k] ?? null) !== v && !(typeof v === 'number' && Number(orig?.[k]) === v)));
    if (planErr({ ...w, ...f.w })) { fail(planErr({ ...w, ...f.w })); return; }
    const dw = diff(w, f.w);
    const isBl = 'is_blocked' in f.w ? f.w.is_blocked : w.is_blocked;
    if (isBl) {
      const note = 'blocker_note' in f.w ? f.w.blocker_note : w.blocker_note;
      const won = 'waiting_on' in f.w ? f.w.waiting_on : w.waiting_on;
      if (!note || won === 'yok') { fail('Tıkalı kayıtta "Tıkanma Nedeni" ve "Kimi Bekliyoruz" alanları dolu olmalı.'); return; }
    }
    try {
      if (Object.keys(dw).length) { const { error } = await sb.from('work_items').update(dw).eq('id', w.id); if (error) throw error; }
      // talep/satın alma bir projeye bağlandıysa masraf yerini projeden alsın (kendi özel dağılımı kaldırılır)
      if (dw.parent_id && ['cr', 'talep'].includes(w.item_type)) {
        const par = itemById(dw.parent_id), pal = par ? await itemAlloc(par) : { rows: [] };
        if (pal.rows.length) { const { error } = await sb.rpc('set_cost_allocation', { p_target: 'kayit', p_target_id: w.id, p_rows: [] }); if (error) throw error; }
      }
      if (cr && lines && (f.cr.request_kind || cr.request_kind) !== 'gelistirme') { const m = lines.check(); if (m) throw new Error(m); }
      if (cr) { const d = diff(cr, f.cr); if (Object.keys(d).length) { const { error } = await sb.from('change_requests').update(d).eq('id', cr.id); if (error) throw error; } }
      if (cr) await saveLines(w.id, f.cr.request_kind || cr.request_kind, lines, crLines);
      if (pr) { const d = diff(pr, f.pr); if (Object.keys(d).length) { const { error } = await sb.from('procurement_requests').update(d).eq('id', pr.id); if (error) throw error; } }
      toast(`${rc(w)} kaydedildi.`);
      S.dirty = false;
      closeDetail();
    } catch (err) { fail(trErr(err)); }
  };
  $('#dclose') && ($('#dclose').onclick = closeDetail);
  // not ekle
  if ($('#nf')) {
    const nf = $('#nf');
    const kind = () => (nf.querySelector('input[name=kind]:checked') || {}).value || 'not';
    $$('input[name=kind]', nf).forEach((r) => (r.onchange = () => { const k = kind(); $('#nrow-not').style.display = k === 'not' ? '' : 'none'; $('#nrow-act').style.display = k === 'not' ? 'none' : ''; $('#nbtn').textContent = k === 'gorev' ? 'Görev Ekle' : 'Aksiyon Ekle'; nf.body.placeholder = k === 'not' ? 'Not yaz…' : 'Ne yapılacak?'; }));
    const asel = nf.assignee_id;
    if (asel) asel.onchange = () => { if (asel.value !== '__new') return; asel.value = S.me.id; personForm((id) => { asel.insertAdjacentHTML('afterbegin', `<option value="${id}">${esc(pname(id))}</option>`); asel.value = id; }); };
    nf.onsubmit = async (e) => {
      e.preventDefault();
      const body = nf.body.value.trim();
      if (body && kind() !== 'not') { await loadHol(); if (!(await holCheck([[nf.querySelector('[name=due_date]'), 'Son tarih']], w.company_id))) return; }
      if (!body) return toast(kind() === 'not' ? 'Not boş olamaz.' : 'Ne yapılacağını yazın.', true);
      const btn = $$('button[type=submit]', nf).find((b) => b.offsetParent); if (btn) btn.disabled = true;
      let error;
      if (kind() === 'not') ({ error } = await sb.from('work_notes').insert({ work_item_id: w.id, body, note_type: nf.note_type.value }));
      else {
        const lines = body.split('\n'); const title = lines[0].slice(0, 200); const desc = (lines.slice(1).join('\n').trim() || (lines[0].length > 200 ? body : '')) || null;
        ({ error } = await sb.from('actions').insert({ work_item_id: w.id, action_type: kind(), title, description: desc, assignee_id: nf.assignee_id.value, due_date: nf.due_date.value || null, depends_on: nf.depends_on.value || null, created_by: S.me.id }));
      }
      if (error) { if (btn) btn.disabled = false; return toast(trErr(error), true); }
      toast(kind() === 'not' ? 'Not eklendi.' : `${kind() === 'gorev' ? 'Görev' : 'Aksiyon'} eklendi${nf.assignee_id.value !== S.me.id ? ', ' + pname(nf.assignee_id.value) + ' kişisine atandı' : ''}.`);
      viewDetail(main, no); renderSide();
    };
  }
  // atananlar
  if (mgr) {
    const addAsg = async (uid) => { const { error } = await sb.from('work_assignees').insert({ work_item_id: w.id, user_id: uid }); if (error) return toast(trErr(error), true); toast(pname(uid) + ' kayda atandı.'); viewDetail(main, no); };
    $('#addasg').onchange = (e) => { const v = e.target.value; e.target.value = ''; if (!v) return; if (v === '__new') return personForm(addAsg); addAsg(v); };
    $$('#asg [data-del]').forEach((b) => (b.onclick = async () => { const { error } = await sb.from('work_assignees').delete().eq('id', b.dataset.del); if (error) return toast(trErr(error), true); viewDetail(main, no); }));
    if ($('#pubB')) $('#pubB').onclick = async () => {
      if (!confirm(`${rc(w)} yayına alınsın mı?\n\nKayıt; raporlarda, panoda, listelerde ve maillerde görünmeye başlar. Aksiyon, risk, WBS ve dokümanları da birlikte yayına alınır. Kayıt tekrar taslağa çevrilemez.`)) return;
      $('#pubB').disabled = true;
      const { error } = await sb.rpc('publish_item', { p_id: w.id });
      if (error) { $('#pubB').disabled = false; return toast(trErr(error), true); }
      S.draftN = undefined; CACHE.clear(); S.allItems = null; toast(`${rc(w)} yayına alındı.`); route();
    };
    if ($('#del')) $('#del').onclick = async () => { if (!confirm(`${rc(w)} silinsin mi? (Kayıt arşive alınır, tarihçesi korunur. Gerekirse yönetici “Silinen Kayıtlar” ekranından geri alabilir.)`)) return; S.dirty = false; const { error } = await sb.from('work_items').update({ is_deleted: true }).eq('id', w.id); if (error) return toast(trErr(error), true); toast('Kayıt silindi.'); location.hash = '#/kayitlar'; };
  }
}

// alan adları -> okunur etiket ve değer biçimi
const FIELD = {
  title: ['Başlık'], description: ['Açıklama'], status: ['Durum', STATUS], priority: ['Öncelik', PRIO], owner_id: ['Sorumlu', 'person'], company_id: ['Şirket', 'company'],
  item_type: ['Tür', TYPES], start_date: ['Başlangıç', 'date'], due_date: ['Bitiş tarihi', 'date'], est_due_date: ['Tahmini bitiş', 'date'], est_start_date: ['Tahmini başlangıç', 'date'], next_action: ['Sıradaki adım'], next_action_date: ['Sıradaki adım tarihi', 'date'],
  waiting_on: ['Kimi bekliyoruz', WAIT], waiting_party: ['Beklenen kişi/firma'], is_blocked: ['Tıkalı', 'bool'], blocker_note: ['Tıkanma nedeni'], estimated_hours: ['Tahmini süre (saat)'], actual_hours: ['Gerçekleşen süre (saat)'],
  parent_id: ['Üst kayıt', 'item'], process_name: ['Süreç adı'], current_step: ['Mevcut adım'], is_deleted: ['Silindi', 'bool'],
  stage: ['Aşama', CR_STAGES], request_kind: ['Talep türü', REQ_KIND], ref_code: ['Kayıt no'], ticket_no: ['Ticket no'], ticket_url: ['Ticket linki'], category: ['Kategori', CR_CAT], requester_name: ['Talep eden'], department: ['Departman'], erp_module: ['ERP modülü'], business_need: ['İş ihtiyacı'], vendor_id: ['Tedarikçi', 'vendor'],
  estimated_effort_days: ['Tahmini efor'], actual_effort_days: ['Gerçekleşen efor'], effort_unit: ['Efor birimi', EFF_U], effort_unit_price: ['Efor birim fiyatı', 'money'], currency: ['Para birimi', CUR], fx_rate: ['Döviz kuru'], estimated_cost: ['Tahmini maliyet', 'money'], actual_cost: ['Gerçekleşen maliyet', 'money'], license_cost: ['Lisans maliyeti', 'money'],
  approved_by_name: ['Onaylayan'], approval_result: ['Onay sonucu', APPROVAL], approval_date: ['Onay tarihi', 'date'], live_date: ['Canlı tarihi', 'date'],
  request_type: ['Talep türü', REQ_T], quantity: ['Adet'], justification: ['Gerekçe'], estimated_amount: ['Tahmini tutar', 'money'], order_no: ['Sipariş no'],
};
function fmtVal(k, v) {
  if (v == null || v === '') return '—';
  const t = FIELD[k]?.[1];
  if (t && typeof t === 'object') return t[v] || v;
  if (t === 'person') return pname(v);
  if (t === 'item') { const w = itemById(v); return w ? rc(w) + ' ' + w.title : '—'; }
  if (t === 'company') return S.companies.find((c) => c.id === v)?.name || '—';
  if (t === 'vendor') return S.vendors.find((c) => c.id === v)?.name || '—';
  if (t === 'date') return fD(v);
  if (t === 'bool') return v ? 'Evet' : 'Hayır';
  if (t === 'money') return money(v);
  const s = String(v); return s.length > 120 ? s.slice(0, 120) + '…' : s;
}
function buildHistory(w, notes, audit, docs = []) {
  const ev = [];
  docs.forEach((d) => {
    if (d.category === 'eposta') { ev.push({ at: d.doc_date, who: 'Yazışma', kind: 'mail', label: d.source === 'asistan' ? 'SSGY Asistan ekledi' : 'ekleyen ' + pname(d.created_by), icon: 'mail', cls: 'd-mail', html: mailBox(d) }); return; }
    const mail = d.category === 'eposta';
    const to = mail && d.mail_to ? d.mail_to.split(/[;,]/).filter((x) => x.trim()) : [];
    ev.push({ at: d.doc_date, who: mail && d.mail_from ? mailName(d.mail_from) : pname(d.created_by), kind: 'doc', label: (DCAT[d.category] || 'Doküman') + (mail && to.length ? ' → ' + mailName(to[0]) + (to.length > 1 ? ' +' + (to.length - 1) : '') : '') + (mail ? ' · ekleyen ' + pname(d.created_by) : ''),
      icon: DICO[d.category] || 'doc', cls: d.category === 'onay' ? (d.approval_status === 'reddedildi' ? 'd-block' : 'd-solve') : 'd-doc',
      html: `<div class="tdoc" data-doc="${d.id}"><b>${esc(d.title)}</b>${d.approval_status ? ` <span class="tag ${DAPPR_T[d.approval_status]}">${DAPPR[d.approval_status]}</span>` : ''}${d.body ? `<p>${esc(d.body.length > 280 ? d.body.slice(0, 280) + '…' : d.body)}</p>` : ''}${d.file_path ? `<small>${ico('clip')}${esc(d.file_name || '')} · ${fSize(d.file_size)}</small>` : ''}${safeUrl(d.link_url) ? `<small>${ico('ext')}bağlantı</small>` : ''}</div>` });
  });
  notes.forEach((n) => ev.push({ at: n.created_at, who: pname(n.author_id), kind: 'note', label: 'Not · ' + NOTE_T[n.note_type], icon: n.note_type === 'tikanma' ? 'lock' : n.note_type === 'cozum' ? 'check' : 'chat', cls: n.note_type === 'tikanma' ? 'd-block' : n.note_type === 'cozum' ? 'd-solve' : 'd-note', html: `<p>${esc(n.body)}</p>` }));
  let hasCreate = false;
  audit.forEach((a) => {
    const who = a.changed_by ? pname(a.changed_by) : 'Sistem';
    if (a.table_name === 'work_notes') return; // notlar ayrıca gösteriliyor
    if (a.table_name === 'documents') { // dokümanlar kendi tarihleriyle gösteriliyor; yalnızca silinenler
      if (a.action === 'DELETE') { const o = a.old_data || {}; ev.push({ at: a.changed_at, who, kind: 'doc', label: 'Doküman silindi', icon: 'x', cls: 'd-block', html: `<p>${esc(DCAT[o.category] || 'Doküman')}: ${esc(o.title || '')}${o.file_name ? ` <small class="muted">(${esc(o.file_name)})</small>` : ''}</p>` }); }
      return;
    }
    if (a.table_name === 'consultancy_logs') {
      const n = a.new_data || a.old_data || {};
      if (a.action === 'UPDATE') return;
      ev.push({ at: a.changed_at, who, kind: 'chg', label: a.action === 'DELETE' ? 'Danışmanlık kaydı silindi' : 'Danışmanlık girildi', icon: 'clock', cls: a.action === 'DELETE' ? 'd-block' : 'd-chg', html: `<p>${fD(n.work_date)} · ${Number(n.quantity).toLocaleString('tr-TR')} ${EFF_S[n.unit] || ''} × ${money(n.unit_price, n.currency)} = ${money(n.amount, n.currency)}${n.description ? ' · ' + esc(n.description) : ''}</p>` });
      return;
    }
    if (a.table_name === 'cost_allocations') {
      const n = a.new_data || a.old_data || {}; const tg = { kayit: 'kayıt', kalem: 'talep kalemi', urun: 'sistem / ürün', cihaz: 'cihaz' }[n.target] || '';
      if (a.action === 'UPDATE') return;
      ev.push({ at: a.changed_at, who, kind: 'chg', label: 'Masraf merkezi dağılımı', icon: 'money', cls: a.action === 'DELETE' ? 'd-block' : 'd-chg', html: `<p>${a.action === 'DELETE' ? 'Kaldırıldı' : 'Eklendi'}: ${esc(ccL(n.cost_center_id))} %${Number(n.percent).toLocaleString('tr-TR')} <small class="muted">(${tg})</small></p>` });
      return;
    }
    if (a.table_name === 'work_assignees') {
      const uid = (a.new_data || a.old_data)?.user_id;
      ev.push({ at: a.changed_at, who, kind: 'chg', label: 'Atama', icon: 'users', cls: 'd-chg', html: `<p>${esc(pname(uid))} ${a.action === 'DELETE' ? 'atamadan çıkarıldı' : 'kayda atandı'}</p>` });
      return;
    }
    if (a.table_name === 'request_lines') {
      const n = a.new_data || a.old_data || {}, o = a.old_data || {};
      const t = lineDesc(n);
      if (a.action === 'UPDATE' && ['quantity', 'unit_price', 'description', 'currency', 'fx_rate', 'acquisition', 'rent_period', 'rent_term'].every((k) => String(o[k] ?? '') === String(n[k] ?? ''))) return;
      ev.push({ at: a.changed_at, who, kind: 'chg', label: a.action === 'INSERT' ? 'Kalem eklendi' : a.action === 'DELETE' ? 'Kalem silindi' : 'Kalem güncellendi', icon: 'cart', cls: a.action === 'DELETE' ? 'd-block' : a.action === 'INSERT' ? 'd-new' : 'd-chg', html: `<p>${esc(t)}${a.action === 'UPDATE' ? `<br><small class="muted">önce: ${esc(lineDesc(o))}${o.fx_rate != n.fx_rate && n.currency !== 'TRY' ? ` · kur ${Number(o.fx_rate).toLocaleString('tr-TR')} → ${Number(n.fx_rate).toLocaleString('tr-TR')}` : ''}</small>` : ''}</p>` });
      return;
    }
    if (a.table_name === 'vendor_products' || a.table_name === 'assets') {
      const n = a.new_data || a.old_data || {};
      const t = a.table_name === 'assets' ? `${ASSET_T[n.asset_type] || 'Cihaz'} ${n.brand || ''} ${n.model || ''} (SN ${n.serial_no})` : `${n.name} · ${vendName(n.vendor_id)}`;
      const lbl = (a.table_name === 'assets' ? 'Cihaz ' : 'Sistem/ürün ') + (a.action === 'INSERT' ? 'eklendi' : a.action === 'DELETE' ? 'silindi' : 'güncellendi');
      if (a.action === 'UPDATE' && n.work_item_id !== w.id) ev.push({ at: a.changed_at, who, kind: 'chg', label: lbl, icon: 'edit', cls: 'd-chg', html: `<p>${esc(t)} projeden ayrıldı</p>` });
      else ev.push({ at: a.changed_at, who, kind: 'chg', label: lbl, icon: a.table_name === 'assets' ? 'device' : 'cart', cls: a.action === 'DELETE' ? 'd-block' : a.action === 'INSERT' ? 'd-new' : 'd-chg', html: `<p>${esc(t)}</p>` });
      return;
    }
    if (a.table_name === 'risks') {
      const n = a.new_data || a.old_data || {}, o = a.old_data || {}, t = `${n.ref_code || 'Risk'} “${n.title}”`;
      if (a.action === 'INSERT') ev.push({ at: a.changed_at, who, kind: 'chg', label: 'Risk eklendi', icon: 'shield', cls: 'd-new', html: `<p>${esc(t)} · skor ${n.score} (${rLvl(n.score)[0]}) · sorumlu ${esc(pname(n.owner_id))}</p>` });
      else if (a.action === 'DELETE') ev.push({ at: a.changed_at, who, kind: 'chg', label: 'Risk silindi', icon: 'x', cls: 'd-block', html: `<p>${esc(t)}</p>` });
      else if (n.work_item_id !== w.id) ev.push({ at: a.changed_at, who, kind: 'chg', label: 'Risk kayıttan ayrıldı', icon: 'shield', cls: 'd-chg', html: `<p>${esc(t)}</p>` });
      else if (n.status !== o.status) ev.push({ at: a.changed_at, who, kind: 'chg', label: `Risk ${RST[n.status]?.[0].toLocaleLowerCase('tr')}`, icon: 'shield', cls: n.status === 'gerceklesti' ? 'd-block' : n.status === 'kapandi' ? 'd-solve' : 'd-chg', html: `<p>${esc(t)}</p>` });
      else if (n.score !== o.score) ev.push({ at: a.changed_at, who, kind: 'chg', label: 'Risk skoru değişti', icon: 'shield', cls: 'd-chg', html: `<p>${esc(t)}: ${o.score} → ${n.score} (${rLvl(n.score)[0]})</p>` });
      return;
    }
    if (a.table_name === 'actions') {
      const n = a.new_data || a.old_data || {}, o = a.old_data || {};
      const t = `${(n.ref_code || 'AKS')} “${n.title}”`;
      if (a.action === 'DELETE') ev.push({ at: a.changed_at, who, kind: 'chg', label: 'Aksiyon silindi', icon: 'x', cls: 'd-block', html: `<p>${ACT_T[n.action_type] || 'Aksiyon'}: ${esc(t)} (${esc(pname(n.assignee_id))})</p>` });
      else if (a.action === 'INSERT') ev.push({ at: a.changed_at, who, kind: 'chg', label: 'Aksiyon eklendi', icon: 'task', cls: 'd-new', html: `<p>${ACT_T[n.action_type]}: ${esc(t)} → ${esc(pname(n.assignee_id))}${n.due_date ? ' · son tarih ' + fD(n.due_date) : ''}</p>` });
      else if (n.approval_result && n.approval_result !== o.approval_result) ev.push({ at: a.changed_at, who, kind: 'chg', label: n.approval_result === 'onaylandi' ? 'Onaylandı' : 'Reddedildi', icon: n.approval_result === 'onaylandi' ? 'check' : 'x', cls: n.approval_result === 'onaylandi' ? 'd-solve' : 'd-block', html: `<p>${esc(t)}${n.result_note ? '<br>Not: ' + esc(n.result_note) : ''}</p>` });
      else if (n.status !== o.status) ev.push({ at: a.changed_at, who, kind: 'chg', label: n.status === 'tamamlandi' ? 'Aksiyon tamamlandı' : n.status === 'iptal' ? 'Aksiyon iptal' : 'Aksiyon yeniden açıldı', icon: n.status === 'tamamlandi' ? 'check' : 'task', cls: n.status === 'tamamlandi' ? 'd-solve' : 'd-chg', html: `<p>${esc(t)}</p>` });
      else if (n.assignee_id !== o.assignee_id) ev.push({ at: a.changed_at, who, kind: 'chg', label: 'Aksiyon devredildi', icon: 'users', cls: 'd-chg', html: `<p>${esc(t)}: ${esc(pname(o.assignee_id))} → ${esc(pname(n.assignee_id))}</p>` });
      else if (n.due_date !== o.due_date) ev.push({ at: a.changed_at, who, kind: 'chg', label: 'Aksiyon tarihi değişti', icon: 'clock', cls: 'd-chg', html: `<p>${esc(t)}: ${fD(o.due_date)} → ${fD(n.due_date)}</p>` });
      return;
    }
    if (a.action === 'INSERT') {
      if (a.table_name === 'work_items') { hasCreate = true; ev.push({ at: a.changed_at, who, kind: 'chg', label: 'Oluşturuldu', icon: 'plus', cls: 'd-new', html: `<p>Kayıt açıldı: ${TYPES[a.new_data.item_type]} · ${STATUS[a.new_data.status]} · Sorumlu ${esc(pname(a.new_data.owner_id))}</p>` }); }
      return;
    }
    if (a.action === 'UPDATE') {
      const ch = Object.keys(FIELD).filter((k) => k in (a.new_data || {}) && JSON.stringify(a.old_data?.[k] ?? null) !== JSON.stringify(a.new_data?.[k] ?? null));
      if (!ch.length) return;
      const st = ch.includes('status') || ch.includes('stage');
      ev.push({ at: a.changed_at, who, kind: 'chg', label: ch.includes('is_blocked') ? (a.new_data.is_blocked ? 'Tıkandı' : 'Tıkanma çözüldü') : st ? 'Durum değişti' : 'Güncellendi', icon: ch.includes('is_blocked') ? (a.new_data.is_blocked ? 'lock' : 'check') : 'edit', cls: ch.includes('is_blocked') ? (a.new_data.is_blocked ? 'd-block' : 'd-solve') : 'd-chg',
        html: `<ul>${ch.map((k) => `<li><b>${FIELD[k][0]}:</b> ${esc(fmtVal(k, a.old_data[k]))} → ${esc(fmtVal(k, a.new_data[k]))}</li>`).join('')}</ul>` });
    }
  });
  if (!hasCreate) ev.push({ at: w.created_at, who: pname(w.created_by), kind: 'chg', label: 'Oluşturuldu', icon: 'plus', cls: 'd-new', html: `<p>Kayıt açıldı.</p>` });
  return ev.sort((a, b) => new Date(b.at) - new Date(a.at));
}

// ---------------------------------------------------------------- AKSİYONLAR (ortak)
const itemById = (id) => (S.items || []).find((w) => w.id === id);
const canManageAct = (a) => isManager() || a.assignee_id === S.me.id || a.created_by === S.me.id || (a.work_item_id && itemById(a.work_item_id) && canEdit(itemById(a.work_item_id))) || (a.risk_id && (S.risks || []).some((r) => r.id === a.risk_id && canEditRisk(r)));

// ---- aksiyon kapatma: kapanış notu zorunlu, kısmi kapanış onaya gider
const kcPending = (a) => a.close_status === 'onay_bekliyor';
const kcCanDecide = (a) => kcPending(a) && (a.close_approver_id === S.me.id || isManager()) && (a.close_requested_by !== S.me.id || (isAdmin() && (!a.close_approver_id || a.close_approver_id === S.me.id)));
const kcApprover = (a) => { const me = S.me.id; if (a.created_by && a.created_by !== me) return a.created_by; const w = a.work_item_id && itemById(a.work_item_id); if (w && w.owner_id && w.owner_id !== me) return w.owner_id; const r = a.risk_id && (S.risks || []).find((x) => x.id === a.risk_id); if (r && r.owner_id && r.owner_id !== me) return r.owner_id; return null; };
const kcCtl = (a, done) => (kcPending(a) ? `<span class="cbx-wait" title="Kısmi kapanış onay bekliyor">${ico('clock')}</span>` : `<input type="checkbox" class="cbx" data-done="${a.id}" ${done ? 'checked' : ''} title="${done ? 'Yeniden aç' : 'Kapat (kapanış notu istenir)'}">`);
function kcInfo(a) {
  if (a.action_type === 'onay') return '';
  if (kcPending(a)) return `<small class="kc wait">${ico('clock')}<span><b>Kısmi kapanış onay bekliyor</b> · %${a.completion_pct} tamamlandı · Onaylayacak: ${esc(a.close_approver_id ? pname(a.close_approver_id) : 'Yöneticiler')}<br>Not: ${esc(a.close_note || '')}<br>Kalan iş: ${esc(a.remaining_note || '')}</span></small>`;
  if (a.status === 'acik' && a.close_status === 'reddedildi') return `<small class="kc rej">${ico('x')}<span><b>Kısmi kapanış reddedildi</b> (${esc(pname(a.close_decided_by))}): ${esc(a.close_decision_note || '')}</span></small>`;
  if (a.status === 'tamamlandi' && a.close_note) return `<small class="kc ok">${ico('check')}<span><b>${a.close_type === 'kismi' ? `Kısmen kapandı (%${a.completion_pct})` : 'Kapanış notu'}:</b> ${esc(a.close_note)}${a.close_type === 'kismi' ? `<br>Kalan iş: ${esc(a.remaining_note || '')} · Onaylayan: ${esc(pname(a.close_decided_by))}${a.followup_id ? ' · kalan iş için yeni aksiyon açıldı' : ''}` : ''}</span></small>`;
  return '';
}
const kcBtns = (a) => (kcCanDecide(a) ? `<span class="acts2"><button class="btn sm" data-kok="${a.id}">${ico('check')}Kapanışı Onayla</button><button class="btn sm o" data-krej="${a.id}">Reddet</button></span>` : '');
function closeForm(a, after) {
  const apr = kcApprover(a);
  const { f, close } = modal(`${mHead('check', `${esc(a.ref_code || 'AKS')} · Aksiyonu Kapat`)}
    <p style="margin:-4px 0 12px"><b>${esc(a.title)}</b><br><small class="muted">Atanan: ${esc(pname(a.assignee_id))}${a.due_date ? ' · Son tarih ' + fD(a.due_date) : ''}</small></p>
    <div class="kcopt"><label><input type="radio" name="ct" value="tam" checked><span><b>Tamamen tamamlandı</b><small>Aksiyon kapanır.</small></span></label>
      <label><input type="radio" name="ct" value="kismi"><span><b>Kısmen tamamlandı</b><small>Onaya gider: ${esc(apr ? pname(apr) : 'yöneticiler')}. Onaylanana kadar aksiyon açık kalır.</small></span></label></div>
    <div class="fld full" style="margin-top:12px"><label>Kapanış notu *</label><textarea name="note" placeholder="Ne yapıldı, sonuç ne oldu? Ör. Tedarikçiyle test planı netleşti, 15 Ocak'ta UAT başlıyor."></textarea></div>
    <div id="kcp" class="grid2" style="display:none;margin-top:10px">
      <div class="fld"><label>Tamamlanma oranı (%) *</label><input name="pct" type="number" min="1" max="99" step="1" value="50"></div><div class="fld"></div>
      <div class="fld full"><label>Kalan iş *</label><textarea name="rem" placeholder="Tamamlanmayan kısım ne? Ör. 2 lokasyonda kurulum kaldı."></textarea></div>
    </div>
    <div class="form-actions"><span class="sp"></span><button type="button" class="btn o" data-close>Vazgeç</button><button class="btn" type="submit">${ico('check')}<span id="kcb">Kapat</span></button></div>`, 560);
  const sync = () => { const k = f.ct.value === 'kismi'; $('#kcp', f).style.display = k ? '' : 'none'; $('#kcb', f).textContent = k ? 'Onaya Gönder' : 'Kapat'; };
  $$('input[name=ct]', f).forEach((r) => (r.onchange = sync));
  f.onsubmit = async (e) => {
    e.preventDefault();
    const k = f.ct.value, note = f.note.value.trim();
    if (note.length < 3) return toast('Kapanış notu zorunlu: ne yapıldığını ve sonucu yazın.', true);
    const pct = Number(f.pct.value), rem = f.rem.value.trim();
    if (k === 'kismi' && !(pct >= 1 && pct <= 99)) return toast('Tamamlanma oranı 1–99 arasında olmalı.', true);
    if (k === 'kismi' && rem.length < 3) return toast('Kalan işi yazın.', true);
    const btn = $('button[type=submit]', f); btn.disabled = true;
    const { error } = await sb.rpc('close_action', { p_id: a.id, p_type: k, p_note: note, p_pct: k === 'kismi' ? pct : null, p_remaining: k === 'kismi' ? rem : null });
    btn.disabled = false;
    if (error) return toast(trErr(error), true);
    toast(k === 'kismi' ? `Kısmi kapanış ${apr ? pname(apr) : 'yöneticilerin'} onayına gönderildi.` : `${a.ref_code || 'Aksiyon'} kapatıldı.`);
    close(); after && after();
  };
  f.note.focus();
}
function decideForm(a, after) {
  const n7 = new Date(); n7.setDate(n7.getDate() + 7);
  const { f, close } = modal(`${mHead('shield', `${esc(a.ref_code || 'AKS')} · Kısmi Kapanış Onayı`)}
    <p style="margin:-4px 0 10px"><b>${esc(a.title)}</b><br><small class="muted">${esc(pname(a.close_requested_by))} · ${fDT(a.close_requested_at)} · <b>%${a.completion_pct}</b> tamamlandı</small></p>
    <div class="rscore"><b>Kapanış notu:</b> ${esc(a.close_note || '')}<br><b>Kalan iş:</b> ${esc(a.remaining_note || '')}</div>
    <div class="fld full" style="margin-top:12px"><label>Karar notu <small class="muted">(reddederken zorunlu)</small></label><textarea name="note"></textarea></div>
    <label class="chk" style="margin-top:8px"><input type="checkbox" name="fu" checked> Kalan iş için ${esc(pname(a.assignee_id))} kişisine yeni aksiyon aç</label>
    <div class="fld" id="fud" style="margin-top:8px;max-width:240px"><label>Yeni aksiyonun son tarihi</label><input type="date" name="due" value="${isoD(n7)}"></div>
    <div class="form-actions"><button type="button" class="btn ghost" id="krj">${ico('x')}Reddet</button><span class="sp"></span><button type="button" class="btn o" data-close>Vazgeç</button><button class="btn" type="submit">${ico('check')}Onayla ve Kapat</button></div>`, 560);
  f.fu.onchange = () => ($('#fud', f).style.display = f.fu.checked ? '' : 'none');
  const go = async (ok) => {
    const note = f.note.value.trim();
    if (!ok && note.length < 3) return toast('Reddederken gerekçe yazın.', true);
    const { data, error } = await sb.rpc('decide_action_close', { p_id: a.id, p_ok: ok, p_note: note || null, p_followup: ok && f.fu.checked, p_followup_due: ok && f.fu.checked ? f.due.value || null : null });
    if (error) return toast(trErr(error), true);
    toast(ok ? `Kısmi kapanış onaylandı${data?.followup ? ', kalan iş için yeni aksiyon açıldı' : ''}.` : 'Kısmi kapanış reddedildi; aksiyon açık kaldı.');
    close(); after && after();
  };
  $('#krj', f).onclick = () => go(false);
  f.onsubmit = (e) => { e.preventDefault(); go(true); };
}
function actRow(a, o = {}) {
  const w = a.work_item_id ? itemById(a.work_item_id) : null;
  const done = a.status !== 'acik';
  const late = actLate(a);
  const isToday = a.status === 'acik' && a.due_date && dt(a.due_date).getTime() === today().getTime();
  const mineA = a.assignee_id === S.me.id;
  const ctl = a.action_type === 'onay'
    ? (done ? `<span class="tag ${a.approval_result === 'onaylandi' ? 't-tamamlandi' : a.approval_result === 'reddedildi' ? 't-devam' : 't-iptal'}">${a.approval_result === 'onaylandi' ? 'Onaylandı' : a.approval_result === 'reddedildi' ? 'Reddedildi' : 'İptal'}</span>`
      : mineA || isManager() ? `<span class="acts2"><button class="btn sm" data-apr="onaylandi" data-id="${a.id}">${ico('check')}Onayla</button><button class="btn sm o" data-apr="reddedildi" data-id="${a.id}">Reddet</button></span>` : '<span class="tag t-bekliyor">Onay bekliyor</span>')
    : canManageAct(a) ? kcCtl(a, done) : kcPending(a) ? kcCtl(a, done) : '';
  return `<div class="act ${done ? 'done' : ''}">
    ${a.action_type === 'onay' ? '' : ctl}
    <div class="ab">
      <div class="at"><span class="atype a-${a.action_type}">${ico(ACT_ICON[a.action_type])}${ACT_T[a.action_type]}</span><b>${esc(a.title)}</b></div>
      <small><span class="muted">${(a.ref_code || 'AKS')}</span> · ${a.risk_id && !o.noRisk ? (() => { const r = (S.risks || []).find((x) => x.id === a.risk_id); return r ? `<a class="rlink" href="#/riskler?r=${esc(r.ref_code)}" title="${esc(r.title)}">${ico('shield')}${esc(r.ref_code)}</a> · ` : 'Önlem aksiyonu · '; })() : ''}${o.noLink ? '' : w ? `<a class="code" href="#/kayit/${w.item_no}">${rc(w)}</a> ${esc(w.title)} · ` : a.work_item_id ? 'Bağlı kayıt · ' : 'Kişisel · '}
      ${o.showAssignee || !mineA ? `Atanan: <b>${esc(pname(a.assignee_id))}</b> · ` : ''}${a.created_by !== a.assignee_id ? `Atayan: ${esc(pname(a.created_by))} · ` : ''}
      ${done ? `Kapandı ${fD(a.completed_at)}` : a.due_date ? `<span class="${late ? 'late' : isToday ? 'today' : ''}">Son tarih ${fD(a.due_date)}${late ? ` (${daysSince(a.due_date)} gün gecikti)` : isToday ? ' (bugün)' : ''}</span>` : 'Son tarih yok'}</small>
      ${a.depends_on ? (() => { const d = S.actions.find((x) => x.id === a.depends_on); return d ? `<small class="dep ${d.status === 'acik' ? 'wait' : ''}">${ico('right')}${d.status === 'acik' ? 'Önce bitmesi bekleniyor' : 'Bağlı olduğu aksiyon bitti'}: ${(d.ref_code || 'AKS')} ${esc(d.title)} · ${esc(pname(d.assignee_id))}</small>` : ''; })() : ''}
      ${(() => { const nx = S.actions.filter((x) => x.depends_on === a.id && x.status === 'acik'); return nx.length && a.status === 'acik' ? `<small class="dep">${ico('users')}Bunu bekleyen: ${nx.map((x) => `${(x.ref_code || 'AKS')} (${esc(pname(x.assignee_id))})`).join(', ')}</small>` : ''; })()}
      ${a.description ? `<p>${esc(a.description)}</p>` : ''}${a.result_note ? `<p><b>Karar notu:</b> ${esc(a.result_note)}</p>` : ''}${kcInfo(a)}${kcBtns(a)}
    </div>
    ${a.action_type === 'onay' ? ctl : ''}
    ${canManageAct(a) && !isSirket() ? `<button class="iconbtn" data-edit="${a.id}" title="Düzenle (kişi, son tarih, durum)">${ico('edit')}</button>` : ''}
  </div>`;
}
function bindActs(root, after) {
  $$('[data-edit]', root).forEach((b) => (b.onclick = (e) => { e.stopPropagation(); const a = S.actions.find((x) => x.id === b.dataset.edit); if (a) actionForm(a, after); }));
  $$('[data-done]', root).forEach((c) => (c.onchange = async () => {
    const a = S.actions.find((x) => x.id === c.dataset.done);
    if (c.checked) { c.checked = false; if (a) closeForm(a, after); return; }
    if (!confirm(`${a?.ref_code || 'Aksiyon'} yeniden açılsın mı?${a?.close_note ? '\n\nKapanış notu temizlenir (geçmişte iz kalır).' : ''}`)) { c.checked = true; return; }
    const { error } = await sb.from('actions').update({ status: 'acik' }).eq('id', c.dataset.done);
    if (error) { c.checked = true; return toast(trErr(error), true); }
    toast('Aksiyon yeniden açıldı.'); after();
  }));
  $$('[data-kok]', root).forEach((b) => (b.onclick = (e) => { e.stopPropagation(); const a = S.actions.find((x) => x.id === b.dataset.kok); if (a) decideForm(a, after); }));
  $$('[data-krej]', root).forEach((b) => (b.onclick = async (e) => {
    e.stopPropagation();
    const note = prompt('Kısmi kapanışı reddetme gerekçesi:');
    if (note === null) return;
    if (note.trim().length < 3) return toast('Reddederken gerekçe yazın.', true);
    const { error } = await sb.rpc('decide_action_close', { p_id: b.dataset.krej, p_ok: false, p_note: note.trim() });
    if (error) return toast(trErr(error), true);
    toast('Kısmi kapanış reddedildi; aksiyon açık kaldı.'); after();
  }));
  $$('[data-apr]', root).forEach((b) => (b.onclick = async () => {
    const ok = b.dataset.apr === 'onaylandi';
    const note = prompt(ok ? 'Onay notu (isteğe bağlı):' : 'Ret gerekçesi:');
    if (note === null) return;
    if (!ok && !note.trim()) return toast('Reddederken gerekçe yazmalısınız.', true);
    const { error } = await sb.from('actions').update({ approval_result: b.dataset.apr, result_note: note.trim() || null }).eq('id', b.dataset.id);
    if (error) return toast(trErr(error), true);
    toast(ok ? 'Onaylandı.' : 'Reddedildi.'); after();
  }));
}
function actTable(list, f) {
  const th = (k, l) => `<th data-s="${k}" class="srt ${f.sort === k ? 'on' : ''}">${l}${f.sort === k ? (f.dir > 0 ? ' ▲' : ' ▼') : ''}</th>`;
  const DUR = { acik: ['Açık', 't-test'], tamamlandi: ['Tamamlandı', 't-tamamlandi'], iptal: ['İptal', 't-iptal'] };
  return `<table class="atab"><thead><tr><th style="width:34px"></th>${th('no', 'No')}${th('tur', 'Tür')}${th('ad', 'Aksiyon')}${th('kayit', 'Bağlı Kayıt')}${th('kisi', 'Atanan')}${th('atayan', 'Atayan')}${th('tarih', 'Son Tarih')}${th('durum', 'Durum')}<th></th></tr></thead><tbody>${list.map((a) => {
    const w = a.work_item_id ? itemById(a.work_item_id) : null, done = a.status !== 'acik', late = actLate(a);
    const isToday = !done && a.due_date && dt(a.due_date).getTime() === today().getTime();
    const mineA = a.assignee_id === S.me.id;
    const d = a.depends_on && S.actions.find((x) => x.id === a.depends_on);
    const ctl = a.action_type === 'onay' ? '' : canManageAct(a) || kcPending(a) ? kcCtl(a, done) : '';
    const stt = a.action_type === 'onay'
      ? (a.approval_result ? `<span class="tag ${a.approval_result === 'onaylandi' ? 't-tamamlandi' : 't-devam'}">${a.approval_result === 'onaylandi' ? 'Onaylandı' : 'Reddedildi'}</span>`
        : a.status === 'iptal' ? '<span class="tag t-iptal">İptal</span>'
        : mineA || isManager() ? `<span class="acts2"><button class="btn sm" data-apr="onaylandi" data-id="${a.id}">${ico('check')}Onayla</button><button class="btn sm o" data-apr="reddedildi" data-id="${a.id}">Reddet</button></span>` : '<span class="tag t-bekliyor">Onay bekliyor</span>')
      : kcPending(a) ? `<span class="tag t-bekliyor" title="Kısmi kapanış onay bekliyor">Kısmi · onayda</span>${kcBtns(a)}` : `<span class="tag ${DUR[a.status][1]}">${DUR[a.status][0]}${a.status === 'tamamlandi' && a.close_type === 'kismi' ? ` (%${a.completion_pct})` : ''}</span>`;
    return `<tr class="${done ? 'adone' : ''}">
      <td>${ctl}</td>
      <td class="mono">${esc(a.ref_code || 'AKS')}</td>
      <td><span class="atype a-${a.action_type}">${ico(ACT_ICON[a.action_type])}${ACT_T[a.action_type]}</span></td>
      <td class="aname"><b>${esc(a.title)}</b>${a.description ? `<small>${esc(a.description)}</small>` : ''}${d ? `<small class="dep ${d.status === 'acik' ? 'wait' : ''}">${ico('right')}${d.status === 'acik' ? 'Önce bitmesi bekleniyor' : 'Bağlı olduğu aksiyon bitti'}: ${esc(d.ref_code || 'AKS')}</small>` : ''}${a.result_note ? `<small><b>Karar notu:</b> ${esc(a.result_note)}</small>` : ''}${kcInfo(a)}</td>
      <td>${w ? `<a class="code" href="#/kayit/${w.item_no}">${rc(w)}</a><small class="rsub" title="${esc(w.title)}">${esc(w.title)}</small>` : a.risk_id ? '' : '<span class="muted">Kişisel</span>'}${a.risk_id ? (() => { const r = (S.risks || []).find((x) => x.id === a.risk_id); return r ? `<small class="rsub"><a class="rlink" href="#/riskler?r=${esc(r.ref_code)}" title="${esc(r.title)}">${ico('shield')}${esc(r.ref_code)}</a> önlem aksiyonu</small>` : ''; })() : ''}</td>
      <td class="nw">${esc(pname(a.assignee_id))}</td>
      <td class="nw muted">${a.created_by !== a.assignee_id ? esc(pname(a.created_by)) : '—'}</td>
      <td class="nw">${done ? `<span class="muted">Kapandı ${fD(a.completed_at)}</span>` : a.due_date ? `<span class="${late ? 'late' : isToday ? 'today' : ''}">${fD(a.due_date)}${late ? `<small>${daysSince(a.due_date)} gün gecikti</small>` : isToday ? '<small>bugün</small>' : ''}</span>` : '<span class="muted">—</span>'}</td>
      <td>${stt}</td>
      <td>${canManageAct(a) ? `<button class="iconbtn" data-edit="${a.id}" title="Düzenle / Sil">${ico('edit')}</button>` : ''}</td>
    </tr>`; }).join('')}</tbody></table>`;
}
const assignableFor = (w) => (isManager() || (w && canEdit(w)) ? activeProfiles() : { [S.me.id]: S.me.full_name || S.me.email });
function actionForm(defaults = {}, after) {
  defaults = { ...defaults };
  if (!S.actionsReady) return toast('Aksiyon özelliği henüz veritabanında kurulmadı.', true);
  const ed = !!defaults.id;
  const openItems = (S.items || []).filter((w) => OPEN(w) || w.id === defaults.work_item_id);
  const rk = defaults.risk_id ? (S.risks || []).find((x) => x.id === defaults.risk_id) : null;
  const assignable = (wid) => { const w = wid ? itemById(wid) : null; return isManager() || (w && canEdit(w)) || (rk && canEditRisk(rk)) ? activeProfiles() : { [S.me.id]: S.me.full_name || S.me.email }; };
  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  bg.innerHTML = `<form class="modal card" id="af">
    <div class="ch">${ico(ed ? 'edit' : 'plus')}${ed ? (defaults.ref_code || 'AKS') + ' · Aksiyonu Düzenle' : rk ? 'Yeni Önlem Aksiyonu' : 'Yeni Aksiyon'}<span class="sp"></span><a id="afx">${ico('x')}</a></div>
    ${rk ? `<p class="muted" style="font-size:12.5px;margin:-4px 0 10px">${ico('shield')} Risk: <b>${esc(rk.ref_code)}</b> · ${esc(rk.title)}</p>${ed ? '' : `<input type="hidden" name="risk_id" value="${rk.id}">`}` : ''}
    <div class="grid2">
      ${fIn('title', 'Ne yapılacak?', defaults.title || '', { req: true, full: true, ph: 'Ör. Tedarikçiden revize teklif iste' })}
      ${fSel('action_type', 'Tür', ACT_T, defaults.action_type || 'aksiyon', { dis: ed && !!defaults.approval_result })}
      ${fIn('due_date', 'Son Tarih', defaults.due_date || '', { type: 'date' })}
      <div class="fld full"><label>Bağlı Kayıt</label><select name="work_item_id" ${ed && !isAdmin() ? 'disabled' : ''}><option value="">— Kişisel aksiyon (kayda bağlı değil)</option>${openItems.map((w) => `<option value="${w.id}" ${w.id === defaults.work_item_id ? 'selected' : ''}>${rc(w)} · ${esc(w.title)}</option>`).join('')}</select></div>
      <div class="fld full" id="asgf"></div>
      <div class="fld full" id="depf"></div>
      ${fTa('description', 'Açıklama', defaults.description || '', { ph: 'İsteğe bağlı' })}
      ${ed && defaults.action_type !== 'onay' ? fSel('status', 'Durum', defaults.status === 'tamamlandi' ? { tamamlandi: 'Tamamlandı', acik: 'Açık (yeniden aç)', iptal: 'İptal' } : { acik: kcPending(defaults) ? 'Açık (kısmi kapanış onayda)' : 'Açık', iptal: 'İptal' }, defaults.status) + (defaults.status === 'acik' ? '<div class="fld"><label>&nbsp;</label><small class="muted" style="padding-top:8px">Kapatmak için listedeki kutucuğu kullanın; kapanış notu istenir.</small></div>' : '') : ''}
      ${ed && defaults.action_type === 'onay' && !defaults.approval_result ? fSel('status', 'Durum', { acik: 'Açık (onay bekliyor)', iptal: 'İptal' }, defaults.status) : ''}
    </div>
    <p class="muted" id="ahint" style="font-size:12px;margin-top:8px"></p>
    <div class="form-actions">${ed && (isManager() || defaults.created_by === S.me.id || (defaults.work_item_id && itemById(defaults.work_item_id) && canEdit(itemById(defaults.work_item_id)))) ? `<button type="button" class="btn ghost" id="adl">${ico('x')}Aksiyonu Sil</button><span class="sp"></span>` : ''}<button type="button" class="btn o" id="afc">Vazgeç</button><button class="btn" type="submit">${ico('check')}Kaydet</button></div>
  </form>`;
  document.body.appendChild(bg);
  const f = $('#af', bg);
  const drawAsg = () => {
    const wid = f.work_item_id.value; const m = assignable(wid);
    $('#asgf', bg).innerHTML = `<label>Kime atanacak?</label><select name="assignee_id">${opts(m, defaults.assignee_id && m[defaults.assignee_id] ? defaults.assignee_id : S.me.id)}${isAdmin() ? '<option value="__new">＋ Yeni kişi tanımla…</option>' : ''}</select>`;
    const sel = $('select[name=assignee_id]', bg); let prev = sel.value;
    sel.onchange = () => { if (sel.value !== '__new') { prev = sel.value; return; } sel.value = prev; personForm((id) => { defaults = { ...defaults, assignee_id: id }; drawAsg(); }); };
    $('#ahint', bg).textContent = Object.keys(m).length > 1 ? '' : 'Başkasına aksiyon atamak için, sorumlusu ya da atananı olduğunuz bir kayda bağlayın.';
  };
  const drawDep = () => {
    const wid = f.work_item_id.value;
    $('#depf', bg).innerHTML = `<label>Önce bitmesi gereken aksiyon (isteğe bağlı)</label><select name="depends_on">${depOptions(wid || null, defaults.id || null, defaults.depends_on || null)}</select>`;
  };
  drawAsg(); drawDep();
  f.work_item_id.onchange = () => { drawAsg(); drawDep(); };
  const close = () => bg.remove();
  $('#afx', bg).onclick = close; $('#afc', bg).onclick = close;
  const dl = $('#adl', bg);
  if (dl) dl.onclick = async () => {
    const deps = S.actions.filter((x) => x.depends_on === defaults.id).length;
    if (!confirm(`${defaults.ref_code || 'AKS'} · "${defaults.title}" aksiyonu silinsin mi?${deps ? `\n\nBu aksiyona bağlı ${deps} aksiyonun bağımlılığı kaldırılacak.` : ''}\n\nBu işlem geri alınamaz (geçmişte iz kalır).`)) return;
    dl.disabled = true;
    const { data, error } = await sb.from('actions').delete().eq('id', defaults.id).select('id');
    if (error || !data || !data.length) { dl.disabled = false; return toast(error ? trErr(error) : 'Bu aksiyonu silme yetkiniz yok.', true); }
    toast(`${defaults.ref_code || 'AKS'} silindi.`); close(); after && after();
  };
  bg.onclick = (e) => { if (e.target === bg) close(); };
  f.onsubmit = async (e) => {
    e.preventDefault();
    if (!readForm(f).w.title) return toast('Başlık zorunlu.', true);
    await loadHol();
    const dEl = f.querySelector('[name=due_date]'), aCo = (itemById(f.querySelector('[name=work_item_id]')?.value || defaults.work_item_id) || {}).company_id || S.co;
    if (dEl && dEl.value !== (defaults.due_date || '') && !(await holCheck([[dEl, 'Son tarih']], aCo))) return;
    const v = readForm(f).w;
    if (!v.title) return toast('Başlık zorunlu.', true);
    const btn = $('button[type=submit]', f); btn.disabled = true;
    if (ed) {
      const d = Object.fromEntries(Object.entries(v).filter(([k, x]) => (defaults[k] ?? null) !== x));
      if (Object.keys(d).length) { const { error } = await sb.from('actions').update(d).eq('id', defaults.id); if (error) { btn.disabled = false; return toast(trErr(error), true); } }
      toast(`${(defaults.ref_code || 'AKS')} güncellendi.`);
      close(); after && after(); return;
    }
    v.created_by = S.me.id;
    const { data, error } = await sb.from('actions').insert(v).select('action_no,ref_code').single();
    if (error) { btn.disabled = false; return toast(trErr(error), true); }
    toast(`${(data.ref_code || 'AKS')} eklendi${v.assignee_id !== S.me.id ? ', ' + pname(v.assignee_id) + ' kişisine atandı' : ''}.`);
    close(); after && after();
  };
  f.title.focus();
}

// ---------------------------------------------------------------- AKSİYONLAR SAYFASI
async function viewActions(main, q) {
  await Promise.all([loadItems(), loadActions()]);
  if (!S.actionsReady) { main.innerHTML = `<div class="ph"><h1>Aksiyonlar</h1></div><div class="card empty">Aksiyon özelliği için veritabanı tablosu henüz kurulmadı.</div>`; return; }
  const f = { q: '', tur: '', durum: 'acik', kisi: q.get('kisi') || '', kayit: q.get('kayit') || '', hizli: '', sort: 'tarih', dir: 1 };
  const people = [...new Set(S.actions.map((a) => a.assignee_id))];
  const recs = [...new Set(S.actions.map((a) => a.work_item_id).filter(Boolean))].map(itemById).filter(Boolean);
  main.innerHTML = `
  <div class="ph"><div><h1>Aksiyonlar</h1><p><span id="acnt"></span>${isManager() ? '' : ' · Size atanan, sizin açtığınız, sorumlusu olduğunuz kayıtlardaki ve sizinkine bağlı aksiyonlar görünür.'}</p></div><span class="sp"></span><button class="btn o" id="acsv">${ico('doc')}Excel'e Aktar</button><button class="btn" id="anew">${ico('plus')}Yeni Aksiyon</button></div>
  <div class="filters">
    <input id="aq" placeholder="Aksiyon ara…">
    <select id="atur"><option value="">Tür: Tümü</option>${opts(ACT_T, '')}</select>
    <select id="adur"><option value="acik" selected>Açık olanlar</option><option value="tamamlandi">Tamamlananlar</option><option value="iptal">İptal edilenler</option><option value="">Tümü</option></select>
    <select id="akisi"><option value="">Atanan: Herkes</option>${people.map((id) => `<option value="${id}" ${id === f.kisi ? 'selected' : ''}>${esc(pname(id))}</option>`).join('')}</select>
    <select id="akay"><option value="">Bağlı kayıt: Tümü</option><option value="-">Kişisel (kayda bağlı değil)</option>${recs.map((w) => `<option value="${w.id}" ${w.id === f.kayit ? 'selected' : ''}>${rc(w)} · ${esc(w.title)}</option>`).join('')}</select>
    <span class="sp"></span><div class="chips" id="achips"></div>
  </div>
  <div class="card tw" id="alst"></div>`;
  let shown = [];
  const quick = { '': () => true, benim: (a) => a.assignee_id === S.me.id, geciken: actLate, onay: (a) => a.action_type === 'onay' && a.status === 'acik' };
  const draw = () => {
    const base = S.actions.filter((a) => (!f.tur || a.action_type === f.tur) && (!f.durum || a.status === f.durum) && (!f.kisi || a.assignee_id === f.kisi) && (!f.kayit || (f.kayit === '-' ? !a.work_item_id : a.work_item_id === f.kayit)) && (!f.q || (a.title + ' ' + (a.description || '') + ' ' + (a.ref_code || 'AKS')).toLocaleLowerCase('tr-TR').includes(f.q.toLocaleLowerCase('tr-TR'))));
    $('#achips').innerHTML = [['', 'Tümü'], ['benim', 'Bana Atanan'], ['geciken', 'Geciken'], ['onay', 'Onay Bekleyen']].map(([k, l]) => `<span class="chip ${k === 'geciken' || k === 'onay' ? 'warn' : ''} ${f.hizli === k ? 'on' : ''}" data-k="${k}">${l} ${base.filter(quick[k]).length}</span>`).join('');
    $$('#achips .chip').forEach((c) => (c.onclick = () => { f.hizli = c.dataset.k; draw(); }));
    shown = base.filter(quick[f.hizli]);
    $('#acnt').textContent = `${shown.length} aksiyon`;
    const sk = { no: (a) => a.ref_code || '', tur: (a) => ACT_T[a.action_type], ad: (a) => a.title, kayit: (a) => { const w = itemById(a.work_item_id); return w ? rc(w) : '~'; }, kisi: (a) => pname(a.assignee_id), atayan: (a) => pname(a.created_by), tarih: (a) => a.due_date || '9999', durum: (a) => a.status };
    shown.sort((x, y) => { const c = String(sk[f.sort](x)).localeCompare(String(sk[f.sort](y)), 'tr', { numeric: true }); return f.dir * c || String(x.due_date || '9999').localeCompare(String(y.due_date || '9999')); });
    $('#alst').innerHTML = shown.length ? actTable(shown, f) : emptyH('Bu filtrelere uyan aksiyon yok', { img: 'tasks', sub: 'Durum veya kişi filtresini değiştirmeyi deneyin.' });
    $$('#alst th[data-s]').forEach((th) => (th.onclick = () => { f.dir = f.sort === th.dataset.s ? -f.dir : 1; f.sort = th.dataset.s; draw(); }));
    bindActs($('#alst'), async () => { await loadActions(); draw(); renderSide(); });
  };
  $('#aq').oninput = (e) => { f.q = e.target.value.trim(); draw(); };
  $('#atur').onchange = (e) => { f.tur = e.target.value; draw(); };
  $('#adur').onchange = (e) => { f.durum = e.target.value; draw(); };
  $('#akisi').onchange = (e) => { f.kisi = e.target.value; draw(); };
  $('#akay').onchange = (e) => { f.kayit = e.target.value; draw(); };
  $('#anew').onclick = () => actionForm({}, async () => { await loadActions(); draw(); renderSide(); });
  $('#acsv').onclick = () => {
    const cols = [['No', (a) => (a.ref_code || 'AKS')], ['Tür', (a) => ACT_T[a.action_type]], ['Aksiyon', (a) => a.title], ['Bağlı Kayıt', (a) => { const w = itemById(a.work_item_id); return w ? rc(w) + ' ' + w.title : 'Kişisel'; }], ['Atanan', (a) => pname(a.assignee_id)], ['Atayan', (a) => pname(a.created_by)], ['Son Tarih', (a) => fD(a.due_date)], ['Durum', (a) => ({ acik: 'Açık', tamamlandi: 'Tamamlandı', iptal: 'İptal' })[a.status]], ['Onay Sonucu', (a) => APPROVAL[a.approval_result] || ''], ['Gecikti', (a) => (actLate(a) ? 'Evet' : 'Hayır')], ['Açıklama', (a) => a.description]];
    const qq = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
    const csv = '\ufeff' + [cols.map((c) => qq(c[0])).join(';'), ...shown.map((a) => cols.map((c) => qq(c[1](a))).join(';'))].join('\r\n');
    const el = document.createElement('a'); el.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })); el.download = `Aksiyonlar ${new Date().toLocaleDateString('tr-TR')}.csv`; el.click();
  };
  draw();
}

// ---------------------------------------------------------------- GÖREVLERİM
async function viewMine(main) {
  await Promise.all([loadItems(), loadActions()]);
  if (!S.actionsReady) {
    main.innerHTML = `<div class="ph"><h1>Görevlerim</h1></div><div class="card empty">Aksiyon özelliği için veritabanı tablosu henüz kurulmadı.</div>`;
    return;
  }
  const me = S.me.id, t0 = today(), in7 = new Date(+t0 + 7 * 864e5);
  const mine = myOpenActions();
  const approvals = mine.filter((a) => a.action_type === 'onay').concat(S.actions.filter((a) => kcCanDecide(a)));
  const todo = mine.filter((a) => a.action_type !== 'onay');
  const myItems = S.items.filter((w) => OPEN(w) && (w.owner_id === me || (w.work_assignees || []).some((x) => x.user_id === me)));
  const dueSoon = myItems.filter((w) => w.due_date && dt(w.due_date) <= in7).sort((a, b) => dt(a.due_date) - dt(b.due_date));
  const nextSteps = myItems.filter((w) => w.next_action && !dueSoon.includes(w)).sort((a, b) => (a.next_action_date || '9') < (b.next_action_date || '9') ? -1 : 1);
  const follow = S.actions.filter((a) => a.created_by === me && a.assignee_id !== me && a.status === 'acik');
  const waiting = myItems.filter((w) => w.is_blocked || w.waiting_on !== 'yok');
  const doneRecent = S.actions.filter((a) => a.assignee_id === me && a.status !== 'acik' && a.completed_at && new Date(a.completed_at) > new Date(Date.now() - 14 * 864e5)).sort((a, b) => new Date(b.completed_at) - new Date(a.completed_at));
  const lateN = mine.filter(actLate).length;

  const groups = [
    ['Gecikmiş', todo.filter(actLate)],
    ['Bugün', todo.filter((a) => a.due_date && dt(a.due_date).getTime() === t0.getTime())],
    ['Bu Hafta', todo.filter((a) => a.due_date && dt(a.due_date) > t0 && dt(a.due_date) <= in7)],
    ['Daha Sonra', todo.filter((a) => a.due_date && dt(a.due_date) > in7)],
    ['Tarihsiz', todo.filter((a) => !a.due_date)],
  ].filter((g) => g[1].length);

  const itemLine = (w, extra) => `<a class="bi" href="#/kayit/${w.item_no}"><div><b>${rc(w)} · ${esc(w.title)}</b><br><small>${extra}</small></div>${tagS(w.status)}</a>`;

  main.innerHTML = `
  <div class="ph"><div><h1>Görevlerim</h1><p>Size atanan aksiyonlar, onayınızı bekleyenler, bitişi yaklaşan kayıtlarınız ve takip ettikleriniz.</p></div><span class="sp"></span>
    <button class="btn" id="newAct">${ico('plus')}Yeni Aksiyon</button></div>
  <div class="kpis">
    <div class="card kpi"><div class="ic r">${ico('clock')}</div><div><div class="lbl">Açık Aksiyonlarım</div><div class="val">${todo.length}</div>${lateN ? `<span class="dn">${lateN} tanesi gecikmiş</span>` : '<span class="up">Geciken yok</span>'}</div></div>
    <div class="card kpi"><div class="ic y">${ico('shield')}</div><div><div class="lbl">Onayımı Bekleyen</div><div class="val">${approvals.length}</div>${approvals.length ? '<span class="dn">Karar vermeniz gerekiyor</span>' : '<span class="up">Bekleyen onay yok</span>'}</div></div>
    <div class="card kpi"><div class="ic b">${ico('folder')}</div><div><div class="lbl">Bitişi 7 Gün İçinde</div><div class="val">${dueSoon.length}</div><span class="muted" style="font-size:11.5px">Sorumlu/atandığım kayıtlar</span></div></div>
    <div class="card kpi"><div class="ic g">${ico('eye')}</div><div><div class="lbl">Takip Ettiklerim</div><div class="val">${follow.length + waiting.length}</div><span class="muted" style="font-size:11.5px">Başkasından beklenenler</span></div></div>
  </div>
  <div class="mine">
    <div>
      ${approvals.length ? `<div class="card" style="margin-bottom:14px;border-color:#F3D48A"><div class="ch">${ico('shield')}Onayımı Bekleyenler</div><div id="aprs">${approvals.map((a) => actRow(a)).join('')}</div></div>` : ''}
      <div class="card"><div class="ch">${ico('task')}Aksiyonlarım</div>
        ${groups.length ? groups.map(([g, arr]) => `<div class="grp-h ${g === 'Gecikmiş' ? 'late' : ''}">${g} <span>${arr.length}</span></div>${arr.map((a) => actRow(a)).join('')}`).join('') : emptyH('Açık aksiyonunuz yok', { img: 'tasks', sub: 'Size atanmış bekleyen bir iş bulunmuyor.' })}
        ${doneRecent.length ? `<details class="donebox"><summary>Son 14 günde tamamlananlar (${doneRecent.length})</summary>${doneRecent.map((a) => actRow(a)).join('')}</details>` : ''}
      </div>
    </div>
    <div>
      <div class="card"><div class="ch">${ico('clock')}Bitişi Yaklaşan Kayıtlarım</div>
        <div class="blk">${dueSoon.length ? dueSoon.map((w) => itemLine(w, `<span class="${isLate(w) ? 'late' : ''}">Bitiş ${fD(w.due_date)}${isLate(w) ? ` · ${daysSince(w.due_date)} gün gecikti` : ''}</span>${w.next_action ? ' · Sıradaki: ' + esc(w.next_action) : ''}`)).join('') : '<div class="empty">7 gün içinde bitişi olan kaydınız yok.</div>'}</div>
      </div>
      ${nextSteps.length ? `<div class="card" style="margin-top:14px"><div class="ch">${ico('right')}Kayıtlarımdaki Sıradaki Adımlar</div><div class="blk">${nextSteps.slice(0, 8).map((w) => itemLine(w, `${esc(w.next_action)}${w.next_action_date ? ' · ' + fD(w.next_action_date) : ''}`)).join('')}</div></div>` : ''}
      <div class="card" style="margin-top:14px"><div class="ch">${ico('eye')}Takip Ettiklerim</div>
        ${follow.length ? `<div class="grp-h">Başkalarına atadığım aksiyonlar <span>${follow.length}</span></div><div id="fol">${follow.map((a) => actRow(a, { showAssignee: true })).join('')}</div>` : ''}
        ${waiting.length ? `<div class="grp-h">Beklemedeki kayıtlarım <span>${waiting.length}</span></div><div class="blk">${waiting.map((w) => itemLine(w, `${w.is_blocked ? `<span class="late">Tıkalı ${daysSince(w.blocked_since)} gün</span> · ` : ''}${esc(WAIT[w.waiting_on])} bekleniyor${w.waiting_party ? ' · ' + esc(w.waiting_party) : ''}`)).join('')}</div>` : ''}
        ${!follow.length && !waiting.length ? '<div class="empty">Takip edilecek bir şey yok.</div>' : ''}
      </div>
    </div>
  </div>`;
  const refresh = () => { viewMine(main); renderSide(); };
  bindActs(main, refresh);
  $('#newAct').onclick = () => actionForm({}, refresh);
}

// ---------------------------------------------------------------- TEDARİKÇİ / SİSTEM / CİHAZ
const vendName = (id) => S.vendors.find((v) => v.id === id)?.name || '—';
const maintEq = (p) => { const y = yearlyMaint(p); if (!y) return ''; const m = y / 12, cur = p.currency, r = p.fx_rate; const t = (x) => money(Math.round(cur && cur !== 'TRY' ? toTry(x, cur, r) : x)); return `<small class="meq">Aylık ≈ ${t(m)}<br>Yıllık ≈ ${t(y)}</small>`; };
const amtH = (v, cur, rate) => (v == null ? '—' : `${money(v, cur)}${cur && cur !== 'TRY' ? `<br><small class="muted">≈ ${money(Math.round(toTry(v, cur, rate)))}</small>` : ''}`);
const loadProducts = async (filter) => { let q = sb.from('vendor_products').select('*, consultancy_logs(quantity,amount,currency,fx_rate)').order('purchase_date', { ascending: false, nullsFirst: false }); if (filter) q = filter(q); const { data, error } = await q; if (error) throw error; return data || []; };
async function loadAllItems(force) {
  if (S.allItems && !force) return S.allItems;
  const { data } = await noDraft(rawFrom('work_items').select('id,item_no,ref_code,title,status,item_type,parent_id,company_id,is_draft').eq('is_deleted', false));
  return (S.allItems = data || []);
}
const itemAny = (id) => itemById(id) || (S.allItems || []).find((w) => w.id === id);
const loadAssets = async (filter) => { let q = sb.from('assets').select('*').order('created_at', { ascending: false }); if (filter) q = filter(q); const { data, error } = await q; if (error) throw error; return data || []; };
function modal(html, width) {
  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  bg.innerHTML = `<form class="modal card" ${width ? `style="width:min(${width}px,100%)"` : ''}>${html}</form>`;
  document.body.appendChild(bg);
  const f = $('form', bg), close = () => bg.remove();
  $$('[data-close]', bg).forEach((b) => (b.onclick = close));
  bg.onclick = (e) => { if (e.target === bg) close(); };
  return { bg, f, close };
}
const mHead = (icon, title) => `<div class="ch">${ico(icon)}${title}<span class="sp"></span><a data-close>${ico('x')}</a></div>`;

// ---- tedarikçi formu
function vendorForm(v = {}, after) {
  if (!isManager()) return toast('Tedarikçi kartını yönetici veya birim müdürü düzenleyebilir.', true);
  const ed = !!v.id;
  const { f, close } = modal(`${mHead(ed ? 'edit' : 'plus', ed ? 'Tedarikçiyi Düzenle' : 'Yeni Tedarikçi')}
    <div class="grid2">
      ${fIn('name', 'Ünvan', v.name, { req: true, full: true, ph: 'Ör. ABC Bilişim Teknolojileri A.Ş.' })}
      ${fIn('tax_no', 'VKN / TCKN', v.tax_no, { ph: '10 haneli vergi no' })}${fIn('tax_office', 'Vergi Dairesi', v.tax_office)}
      ${fIn('phone', 'Telefon', v.phone, { type: 'tel', ph: '0212 xxx xx xx' })}${fIn('email', 'E-posta', v.email, { type: 'email' })}
      ${fIn('contact', 'Yetkili Kişi', v.contact, { full: true })}
      ${fTa('address', 'Adres', v.address)}
      <div class="sub full">Efor (Danışmanlık) Birim Fiyatı</div>
      ${fSel('effort_unit', 'Birim', EFF_U, v.effort_unit || 'gun')}
      ${fIn('effort_unit_price', 'Birim Fiyat', v.effort_unit_price, { type: 'number', step: '0.01', ph: 'Ör. 12500' })}
      ${fSel('effort_currency', 'Para Birimi', CUR, v.effort_currency || 'TRY')}
      ${ed ? `<div class="fld"><label>Durum</label><label class="chk" style="margin-top:8px"><input type="checkbox" name="is_active" ${v.is_active !== false ? 'checked' : ''}> Aktif (seçim listelerinde görünsün)</label></div>` : ''}
      ${fTa('notes', 'Notlar', v.notes)}
    </div>
    ${ed && v.effort_unit_price != null ? '<p class="muted" style="font-size:12px;margin-top:8px">Fiyatı değiştirmek yalnızca bundan sonra seçilen taleplere yansır; mevcut talepler kendi kaydedildiği fiyatı korur.</p>' : ''}
    <div class="form-actions"><button type="button" class="btn o" data-close>Vazgeç</button><button class="btn" type="submit">${ico('check')}Kaydet</button></div>`);
  f.name.focus();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const d = readForm(f).w;
    if (!d.name) return toast('Ünvan zorunlu.', true);
    if (d.tax_no && !/^\d{10,11}$/.test(d.tax_no)) return toast('VKN 10, TCKN 11 haneli rakam olmalı.', true);
    if (d.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email)) return toast('E-posta geçersiz.', true);
    const btn = $('button[type=submit]', f); btn.disabled = true;
    const r = ed ? await sb.from('vendors').update(d).eq('id', v.id).select().single() : await sb.from('vendors').insert(d).select().single();
    if (r.error) { btn.disabled = false; return toast(trErr(r.error), true); }
    toast(ed ? 'Tedarikçi güncellendi.' : `${d.name} eklendi.`);
    await loadRefs(); close(); after && after(r.data);
  };
}

// ---- sistem / ürün formu (lisans, bakım, danışmanlık, garanti)
function productForm(d = {}, after) {
  const w = d.work_item_id ? itemById(d.work_item_id) : null;
  if (!(isManager() || (w && canEdit(w)))) return toast('Sistem/ürün eklemek için yönetici, birim müdürü ya da ilgili projenin sorumlusu olmalısınız.', true);
  const ed = !!d.id;
  const vends = S.vendors.filter((v) => v.is_active !== false || v.id === d.vendor_id);
  if (!vends.length) { toast('Önce bir tedarikçi tanımlayın.', true); if (isManager()) vendorForm({}, () => productForm(d, after)); return; }
  const items = (S.items || []).filter((x) => PLAN_TYPES.includes(x.item_type) || x.id === d.work_item_id);
  const { f, close } = modal(`${mHead(ed ? 'edit' : 'plus', ed ? 'Sistem / Ürünü Düzenle' : 'Yeni Sistem / Ürün')}
    <div class="grid2">
      <div class="fld"><label>Tedarikçi *</label><select name="vendor_id" required><option value="">— Seçiniz</option>${vends.map((v) => `<option value="${v.id}" ${v.id === d.vendor_id ? 'selected' : ''}>${esc(v.name)}</option>`).join('')}${isManager() ? '<option value="__new">＋ Yeni tedarikçi…</option>' : ''}</select></div>
      <div class="fld"><label>Bağlı Proje (isteğe bağlı)</label><select name="work_item_id" ${!isManager() && w ? 'disabled' : ''}><option value="">— Yok</option>${items.map((x) => `<option value="${x.id}" ${x.id === d.work_item_id ? 'selected' : ''}>${rc(x)} · ${esc(x.title)}</option>`).join('')}</select></div>
      ${fIn('name', 'Sistem / Ürün Adı', d.name, { req: true, full: true, ph: 'Ör. WMS Depo Yönetim Sistemi' })}
      ${fTa('description', 'Açıklama', d.description)}
      ${fIn('purchase_date', 'Alım Tarihi', d.purchase_date || isoToday(), { type: 'date' })}
      ${fxFields('', d.currency || 'TRY', d.currency && d.currency !== 'TRY' ? d.fx_rate : '')}
      <div class="sub full">Bedeller</div>
      ${fIn('license_cost', 'Lisans Bedeli', d.license_cost, { type: 'number', step: '0.01' })}
      <div class="fld"></div>
      ${fIn('maintenance_cost', 'Bakım Bedeli (her fatura dönemi için)', d.maintenance_cost, { type: 'number', step: '0.01' })}
      ${fSel('maintenance_period', 'Bakım Fatura Dönemi', MPER, d.maintenance_period || 'yillik')}
      ${fIn('consultancy_unit_price', 'Danışmanlık (Efor) Birim Fiyatı', d.consultancy_unit_price, { type: 'number', step: '0.01' })}
      ${fSel('consultancy_unit', 'Efor Birimi', EFF_U, d.consultancy_unit || 'gun')}
      ${fSel('consultancy_currency', 'Danışmanlık Para Birimi', CUR, d.consultancy_currency || d.currency || 'TRY')}
      <div class="sub full">Garanti ve Bakım Anlaşması</div>
      ${fIn('warranty_months', 'Garanti Süresi (ay)', d.warranty_months ?? 0, { type: 'number', step: '1', ph: '0 = garanti yok' })}
      ${fIn('maintenance_end', 'Bakım Anlaşması Bitişi (varsa)', d.maintenance_end, { type: 'date' })}
      <div class="full costbox" id="pinfo"></div>
    </div>
    <div class="form-actions">${ed && isManager() ? `<button type="button" class="btn ghost" id="pdel">${ico('x')}Sil</button>` : ''}${ed ? `<button type="button" class="btn o sm" id="pcc">${ico('money')}Masraf Merkezi</button>` : ''}${ed && d.consultancy_unit_price != null ? `<button type="button" class="btn o sm" id="pcons">${ico('clock')}Danışmanlık Gün/Saat</button>` : ''}${ed ? '<span class="sp"></span>' : ''}<button type="button" class="btn o" data-close>Vazgeç</button><button class="btn" type="submit">${ico('check')}Kaydet</button></div>`, 720);
  const info = () => {
    const v = readForm(f).w; const cur = f.currency.value, rate = num(f.fx_rate.value);
    const wm = Number(v.warranty_months || 0), pd = v.purchase_date;
    const wEnd = pd && wm > 0 ? addMonths(pd, wm) : null, mStart = pd ? wEnd || pd : null;
    const nb = nextBill({ maintenance_start: mStart, maintenance_cost: v.maintenance_cost, maintenance_period: v.maintenance_period, maintenance_end: v.maintenance_end });
    const ym = yearlyMaint(v);
    const ln = (l, x) => (x == null || x === '' ? '' : `<div><label>${l}</label><b>${x}</b></div>`);
    $('#pinfo', f).innerHTML = `<div class="costs">
      ${ln('Garanti Bitişi', wEnd ? fD(wEnd) : 'Garanti yok')}
      ${ln('Bakım Başlangıcı (otomatik)', mStart ? fD(mStart) + (wEnd ? '<small>garanti bitince başlar</small>' : '<small>alım tarihinden itibaren</small>') : '—')}
      ${v.maintenance_cost ? ln('Sonraki Bakım Faturası', nb ? fD(nb) : '—') : ''}
      ${v.maintenance_cost ? ln('Aylık Bakım Karşılığı', money(Math.round(ym / 12 * 100) / 100, cur) + (cur !== 'TRY' && rate ? `<small>≈ ${money(Math.round(toTry(ym / 12, cur, rate)))}</small>` : '')) : ''}
      ${v.maintenance_cost ? ln('Yıllık Bakım Karşılığı', money(ym, cur) + (cur !== 'TRY' && rate ? `<small>≈ ${money(Math.round(toTry(ym, cur, rate)))}</small>` : '')) : ''}
      ${v.license_cost && cur !== 'TRY' && rate ? ln('Lisans TL Karşılığı', money(Math.round(toTry(v.license_cost, cur, rate)))) : ''}
    </div>`;
  };
  f.vendor_id.onchange = () => {
    if (f.vendor_id.value === '__new') { f.vendor_id.value = d.vendor_id || ''; return vendorForm({}, (nv) => { close(); productForm({ ...d, ...readForm(f).w, vendor_id: nv.id }, after); }); }
    const v = S.vendors.find((x) => x.id === f.vendor_id.value);
    if (v && v.effort_unit_price != null && !f.consultancy_unit_price.value) { f.consultancy_unit_price.value = v.effort_unit_price; f.consultancy_unit.value = v.effort_unit || 'gun'; f.consultancy_currency.value = v.effort_currency || 'TRY'; }
  };
  $$('input,select', f).forEach((el) => el.addEventListener('input', info));
  $$('select', f).forEach((el) => el.addEventListener('change', info));
  bindFx(f, '', 'purchase_date', info);
  info();
  f.name.focus();
  $('#pcons', f) && ($('#pcons', f).onclick = () => { close(); consultForm(d, after); });
  $('#pcc', f) && ($('#pcc', f).onclick = async () => { const r = await loadCost((q) => q.eq('kind', 'urun').eq('source_id', d.id), 'raw').catch(() => []); const amt = r.filter((x) => x.phase !== 'yillik').reduce((a, x) => a + Number(x.allocated_try || 0), 0); overrideAlloc('urun', d.id, d.name + ' (lisans, bakım ve bağlı cihazlar)', amt || null, r.length && r[0].allocation_source !== 'ozel' ? r.filter((x) => x.phase === r[0].phase) : [], after); });
  $('#pdel', f) && ($('#pdel', f).onclick = async () => {
    if (!confirm(`"${d.name}" silinsin mi? Bağlı cihazların ürün bağlantısı kaldırılır.`)) return;
    const { error } = await sb.from('vendor_products').delete().eq('id', d.id);
    if (error) return toast(trErr(error), true);
    toast('Silindi.'); close(); after && after();
  });
  f.onsubmit = async (e) => {
    e.preventDefault();
    const v = readForm(f).w;
    if (f.work_item_id.disabled) v.work_item_id = d.work_item_id;
    if (!v.vendor_id || v.vendor_id === '__new') return toast('Tedarikçi seçin.', true);
    if (!v.name) return toast('Sistem / ürün adı zorunlu.', true);
    if (v.currency !== 'TRY' && !v.fx_rate) return toast('Döviz kuru girin (TCMB düğmesiyle getirebilirsiniz).', true);
    v.warranty_months = v.warranty_months || 0;
    if (!ed) v.created_by = S.me.id;
    const btn = $('button[type=submit]', f); btn.disabled = true;
    const { error } = ed ? await sb.from('vendor_products').update(v).eq('id', d.id) : await sb.from('vendor_products').insert(v);
    if (error) { btn.disabled = false; return toast(trErr(error), true); }
    toast(ed ? 'Güncellendi.' : `${v.name} eklendi.`); close(); after && after();
  };
}

// ---- danışmanlık kullanımı (gün / saat)
const consSum = (p) => (p.consultancy_logs || []).reduce((a, l) => { a.q += Number(l.quantity || 0); a.amt += Number(l.amount || 0); a.tr += toTry(l.amount, l.currency, l.fx_rate) || 0; return a; }, { q: 0, amt: 0, tr: 0 });
async function consultForm(p, after) {
  const unit = EFF_S[p.consultancy_unit || 'gun'], cur = p.consultancy_currency || p.currency || 'TRY';
  const items = (S.items || []).filter((x) => OPEN(x) || x.id === p.work_item_id);
  const { f, close } = modal(`${mHead('clock', 'Danışmanlık Kullanımı')}
    <p class="almeta"><b>${esc(p.name)}</b> · ${esc(vendName(p.vendor_id))}${p.consultancy_unit_price != null ? ` · Birim fiyat <b>${money(p.consultancy_unit_price, cur)} / ${unit}</b>` : ''}</p>
    ${p.consultancy_unit_price == null ? `<div class="ccwarn">${ico('warn')}<span>Bu ürün için danışmanlık birim fiyatı girilmemiş. Önce ürün kartındaki “Danışmanlık (Efor) Birim Fiyatı” alanını doldurun.</span></div>` : `
    <div class="cfadd">
      <div class="fld"><label>Tarih</label><input type="date" name="work_date" value="${isoToday()}"></div>
      <div class="fld"><label>Miktar (${unit})</label><input type="number" name="quantity" step="0.25" min="0" placeholder="Ör. 2"></div>
      <div class="fld cfwide"><label>Ne yapıldı?</label><input name="description" placeholder="Ör. Depo kurulum desteği, eğitim"></div>
      <div class="fld cfwide"><label>Proje</label><select name="work_item_id"><option value="">— Ürünün projesi${p.work_item_id && itemById(p.work_item_id) ? ` (${rc(itemById(p.work_item_id))})` : ''}</option>${items.map((x) => `<option value="${x.id}">${rc(x)} · ${esc(x.title)}</option>`).join('')}</select></div>
      ${cur !== 'TRY' ? `<div class="fld"><label>Kur (${cur})</label><input type="number" name="fx_rate" step="0.0001" placeholder="TCMB"></div>` : ''}
      <div class="fld cfbtn"><label id="cfprev">&nbsp;</label><button type="button" class="btn" id="cfadd">${ico('plus')}Ekle</button></div>
    </div>`}
    <div class="tw" id="cflist" style="margin-top:12px"><div class="muted">Yükleniyor…</div></div>
    <div class="form-actions"><span class="sp"></span><button type="button" class="btn o" data-close>Kapat</button></div>`, 820);
  let changed = false;
  const fin = close; const closeAll = () => { fin(); if (changed && after) after(); };
  $$('[data-close]', f.parentNode).forEach((b) => (b.onclick = closeAll));
  f.parentNode.onclick = (e) => { if (e.target === f.parentNode) closeAll(); };
  const list = async () => {
    const { data, error } = await sb.from('consultancy_logs').select('*').eq('product_id', p.id).order('work_date', { ascending: false });
    if (error) { $('#cflist', f).innerHTML = `<div class="muted">${esc(trErr(error))}</div>`; return; }
    const t = data.reduce((a, l) => { a.q += Number(l.quantity); a.amt += Number(l.amount || 0); a.tr += toTry(l.amount, l.currency, l.fx_rate) || 0; return a; }, { q: 0, amt: 0, tr: 0 });
    $('#cflist', f).innerHTML = data.length ? `<table class="ctab"><thead><tr><th>Tarih</th><th class="r">Miktar</th><th>Açıklama</th><th>Proje</th><th class="r">Tutar</th>${cur !== 'TRY' ? '<th class="r">TL</th>' : ''}<th></th></tr></thead><tbody>${data.map((l) => { const w = itemById(l.work_item_id); return `<tr><td class="nw">${fD(l.work_date)}</td><td class="r nw">${Number(l.quantity).toLocaleString('tr-TR')} ${EFF_S[l.unit] || unit}</td><td>${esc(l.description || '—')}<br><small class="muted">${esc(pname(l.created_by))}</small></td><td>${w ? `<a class="code" href="#/kayit/${w.item_no}">${rc(w)}</a>` : '—'}</td><td class="r nw">${money(l.amount, l.currency)}<br><small class="muted">${money(l.unit_price, l.currency)} / ${EFF_S[l.unit] || unit}</small></td>${cur !== 'TRY' ? `<td class="r nw">${money(Math.round(toTry(l.amount, l.currency, l.fx_rate)))}<br><small class="muted">kur ${Number(l.fx_rate).toLocaleString('tr-TR')}</small></td>` : ''}<td><a class="alx" data-cdel="${l.id}" title="Sil">${ico('x')}</a></td></tr>`; }).join('')}</tbody>
      <tfoot><tr><td><b>Toplam</b></td><td class="r nw"><b>${t.q.toLocaleString('tr-TR')} ${unit}</b></td><td colspan="2"></td><td class="r nw"><b>${money(Math.round(t.amt * 100) / 100, cur)}</b></td>${cur !== 'TRY' ? `<td class="r nw"><b>${money(Math.round(t.tr))}</b></td>` : ''}<td></td></tr></tfoot></table>`
      : '<div class="empty" style="padding:14px">Henüz danışmanlık kullanımı girilmemiş.</div>';
    $$('[data-cdel]', f).forEach((a) => (a.onclick = async () => {
      if (!confirm('Bu danışmanlık kaydı silinsin mi?')) return;
      const { error: e2 } = await sb.from('consultancy_logs').delete().eq('id', a.dataset.cdel);
      if (e2) return toast(trErr(e2), true);
      changed = true; toast('Silindi.'); list();
    }));
  };
  if (p.consultancy_unit_price != null) {
    const prev = () => { const q = num(f.quantity.value); const r = cur === 'TRY' ? 1 : num(f.fx_rate?.value); $('#cfprev', f).innerHTML = q > 0 ? `= ${money(Math.round(q * p.consultancy_unit_price * 100) / 100, cur)}${cur !== 'TRY' && r > 1 ? ` ≈ ${money(Math.round(q * p.consultancy_unit_price * r))}` : ''}` : '&nbsp;'; };
    const fx = async () => { if (cur === 'TRY') return; try { const r = await getRate(cur, f.work_date.value); f.fx_rate.value = r.rate; prev(); } catch (e) { toast(e.message, true); } };
    f.quantity.oninput = prev; f.fx_rate && (f.fx_rate.oninput = prev);
    let fxT; f.work_date.oninput = f.work_date.onchange = () => { clearTimeout(fxT); fxT = setTimeout(fx, 250); }; fx();
    $('#cfadd', f).onclick = async () => {
      const q = num(f.quantity.value);
      if (!(q > 0)) return toast(`Kaç ${unit} olduğunu girin.`, true);
      if (!f.work_date.value) return toast('Tarih girin.', true);
      const v = { product_id: p.id, work_date: f.work_date.value, quantity: q, description: f.description.value.trim() || null, work_item_id: f.work_item_id.value || null };
      if (cur !== 'TRY') { const r = num(f.fx_rate.value); if (!(r > 1)) return toast('Döviz kurunu girin.', true); v.fx_rate = r; }
      const b = $('#cfadd', f); b.disabled = true;
      const { error } = await sb.from('consultancy_logs').insert(v);
      b.disabled = false;
      if (error) return toast(trErr(error), true);
      changed = true; toast(`${q.toLocaleString('tr-TR')} ${unit} danışmanlık eklendi.`);
      f.quantity.value = ''; f.description.value = ''; prev(); list(); f.quantity.focus();
    };
    f.onsubmit = (e) => { e.preventDefault(); $('#cfadd', f).click(); };
  }
  list();
}

function productTable(rows, o = {}) {
  if (!rows.length) return `<div class="empty" style="padding:14px">${o.empty || 'Kayıtlı sistem / ürün yok.'}</div>`;
  const t = rows.reduce((a, p) => { a.lic += toTry(p.license_cost, p.currency, p.fx_rate) || 0; a.ym += toTry(yearlyMaint(p), p.currency, p.fx_rate) || 0; return a; }, { lic: 0, ym: 0 });
  return `<div class="tw"><table class="mtable mc"><thead><tr><th>Sistem / Ürün</th>${o.vendor !== false ? '<th>Tedarikçi</th>' : ''}<th>Alım</th><th>Lisans Bedeli</th><th>Bakım Bedeli</th><th>Danışmanlık</th><th>Garanti</th><th>Bakım Başlangıcı</th><th>Sonraki Bakım Faturası</th></tr></thead><tbody>
  ${rows.map((p) => { const w = p.work_item_id && itemById(p.work_item_id); const nb = nextBill(p); const soon = nb && (dt(nb) - today()) / 864e5 <= 30; return `<tr data-prod="${p.id}"><td><b>${esc(p.name)}</b>${w && o.item !== false ? `<br><a class="code" href="#/kayit/${w.item_no}">${rc(w)}</a> <small class="muted">${esc(w.title)}</small>` : ''}</td>${o.vendor !== false ? `<td><a href="#/tedarikci/${p.vendor_id}">${esc(vendName(p.vendor_id))}</a></td>` : ''}<td>${fD(p.purchase_date)}</td><td>${amtH(p.license_cost, p.currency, p.fx_rate)}</td><td>${p.maintenance_cost != null ? `${amtH(p.maintenance_cost, p.currency, p.fx_rate)}<br><small class="muted">${MPER[p.maintenance_period]} fatura</small>${maintEq(p)}` : '—'}</td><td>${p.consultancy_unit_price != null ? `${money(p.consultancy_unit_price, p.consultancy_currency || p.currency)}<small class="muted"> / ${EFF_S[p.consultancy_unit]}</small>${(() => { const c = consSum(p); return c.q ? `<small class="meq">Kullanılan: ${c.q.toLocaleString('tr-TR')} ${EFF_S[p.consultancy_unit]}<br>${money(Math.round(c.tr))}</small>` : ''; })()}<button type="button" class="btn sm o cbtn" data-cons="${p.id}">${ico('clock')}Gün/Saat Gir</button>` : '—'}</td><td>${warH(p.warranty_end)}</td><td>${fD(p.maintenance_start)}</td><td class="${soon ? 'late' : ''}">${nb ? fD(nb) : '—'}</td></tr>`; }).join('')}
  </tbody><tfoot><tr><td colspan="${o.vendor !== false ? 3 : 2}"><b>Toplam (TL karşılığı)</b></td><td><b>${money(Math.round(t.lic))}</b></td><td colspan="5"><b>${money(Math.round(t.ym))}</b> <span class="muted">/ yıl bakım</span></td></tr></tfoot></table></div>`;
}
function bindProducts(root, rows, after) {
  $$('[data-prod]', root).forEach((tr) => (tr.onclick = (e) => { if (e.target.closest('a,button')) return; productForm(rows.find((p) => p.id === tr.dataset.prod), after); }));
  $$('[data-cons]', root).forEach((b) => (b.onclick = (e) => { e.stopPropagation(); consultForm(rows.find((p) => p.id === b.dataset.cons), after); }));
}

// ---- cihaz formu (kalem kalem: marka, model, seri no, garanti, fiyat)
function assetForm(d = {}, after) {
  if (!S.me.is_active) return;
  const ed = !!d.id, copy = !!d._copy;
  const items = (S.items || []).filter((x) => OPEN(x) || x.id === d.work_item_id);
  // başka şirkete transfer edilmiş cihazın projesi listede yoksa ekle (kaydedince bağlantı kopmasın)
  if (d.work_item_id && !items.some((x) => x.id === d.work_item_id) && itemAny(d.work_item_id)) items.unshift(itemAny(d.work_item_id));
  let added = 0;
  const { f, close } = modal(`${mHead(ed ? 'edit' : 'device', ed ? 'Cihazı Düzenle' : 'Yeni Cihaz')}
    <div class="grid2">
      ${fSel('asset_type', 'Cihaz Türü', ASSET_T, d.asset_type || 'kamera', { req: true })}
      ${fSel('status', 'Durum', ASSET_ST, d.status || 'stokta')}
      ${fIn('brand', 'Marka', d.brand, { ph: 'Ör. Hikvision' })}${fIn('model', 'Model', d.model, { ph: 'Ör. DS-2CD2143G2' })}
      ${fIn('serial_no', 'Seri No', d.serial_no, { req: !ed ? false : true, ph: ed ? '' : 'Tek cihaz için' })}${fIn('asset_tag', 'Demirbaş No (varsa)', d.asset_tag)}
      ${ed ? '' : `<div class="fld full"><label>Birden çok cihaz: seri numaraları <small class="muted">(her satıra bir tane · Excel'den sütunu kopyalayıp yapıştırabilirsiniz)</small></label><textarea name="serials" rows="3" placeholder="25020B736F&#10;25020B7370&#10;25020B7371"></textarea><small class="muted" id="scnt"></small></div>`}
      <div class="fld"><label>Bağlı Proje</label><select name="work_item_id"><option value="">— Yok</option>${items.map((x) => `<option value="${x.id}" ${x.id === d.work_item_id ? 'selected' : ''}>${rc(x)} · ${esc(x.title)}</option>`).join('')}</select></div>
      <div class="fld"><label>Tedarikçi</label><select name="vendor_id"><option value="">— Yok</option>${S.vendors.filter((v) => v.is_active !== false || v.id === d.vendor_id).map((v) => `<option value="${v.id}" ${v.id === d.vendor_id ? 'selected' : ''}>${esc(v.name)}</option>`).join('')}</select></div>
      <div class="sub full">Alım, Fiyat ve Garanti</div>
      ${fIn('purchase_date', 'Alım Tarihi', d.purchase_date || isoToday(), { type: 'date' })}
      ${fIn('invoice_no', 'Fatura No', d.invoice_no)}
      ${fIn('purchase_cost', 'Birim Fiyat', d.purchase_cost, { type: 'number', step: '0.01' })}
      ${fxFields('', d.currency || 'TRY', d.currency && d.currency !== 'TRY' ? d.fx_rate : '')}
      ${fIn('warranty_months', 'Garanti Süresi (ay)', d.warranty_months ?? '', { type: 'number', step: '1', ph: 'Ör. 24' })}
      <div class="fld"><label>Garanti Bitişi</label><div class="ro" id="wend">—</div></div>
      ${fTa('notes', 'Not / Konum', d.notes, { ph: 'Ör. Depo A giriş kapısı' })}
    </div>
    ${ed ? `<div id="amv" class="amv"></div>` : ''}
    <p class="muted" id="acnt" style="font-size:12px;margin-top:8px">${ed ? '' : copy ? '<b>Kopya:</b> marka, model, fiyat, tedarikçi ve garanti bilgileri kopyalandı. Yeni seri numarasını (ya da birden çok seri numarasını) girin. ' : '“Kaydet ve Yenisini Ekle” ile aynı marka/model/fiyat bilgileri korunur; sadece seri numarasını değiştirip hızlıca çok sayıda cihaz girebilirsiniz.'}</p>
    <div class="form-actions">${ed ? `<button type="button" class="btn ghost" id="adel">${ico('x')}Sil</button><button type="button" class="btn o sm" id="acc">${ico('money')}Masraf Merkezi</button><button type="button" class="btn o sm" id="acopy">${ico('plus')}Kopyala</button><button type="button" class="btn o sm" id="atr">${ico('truck')}Transfer Et</button><span class="sp"></span>` : ''}<button type="button" class="btn o" data-close>${ed ? 'Vazgeç' : 'Kapat'}</button>${ed ? '' : `<button type="button" class="btn o" id="again">${ico('plus')}Kaydet ve Yenisini Ekle</button>`}<button class="btn" type="submit">${ico('check')}Kaydet</button></div>`, 720);
  const wend = () => { const pd = f.purchase_date.value, m = num(f.warranty_months.value); $('#wend', f).textContent = pd && m != null ? fD(addMonths(d.warranty_start || pd, m)) : '—'; };
  f.purchase_date.addEventListener('input', wend); f.warranty_months.addEventListener('input', wend); wend();
  bindFx(f, '', 'purchase_date');
  const serialsOf = () => [...new Set((f.serials?.value || '').split(/[\r\n\t;,]+/).map((x) => x.trim()).filter(Boolean))];
  f.serials && (f.serials.oninput = () => { const n = serialsOf().length; $('#scnt', f).textContent = n ? `${n} seri no · kaydedince ${n} ayrı cihaz oluşur` : ''; });
  const save = async (again) => {
    const v = readForm(f).w;
    delete v.serials;
    const many = ed ? [] : serialsOf();
    if (v.serial_no && !many.includes(v.serial_no)) many.unshift(v.serial_no);
    if (!ed && !many.length) { f.serial_no.focus(); return toast('Seri no girin (birden çok cihaz için alttaki kutuya her satıra bir tane).', true); }
    if (ed && !v.serial_no) { f.serial_no.focus(); return toast('Seri no zorunlu.', true); }
    if (v.currency !== 'TRY' && !v.fx_rate) return toast('Döviz kuru girin (TCMB düğmesiyle getirebilirsiniz).', true);
    if (v.warranty_months != null && ed && v.purchase_date !== d.purchase_date) v.warranty_start = v.purchase_date;
    $$('.form-actions button', f).forEach((b) => (b.disabled = true));
    const rowsIns = many.length > 1 ? many.map((sn) => ({ ...v, serial_no: sn, asset_tag: null })) : null;
    const { error } = ed ? await sb.from('assets').update(v).eq('id', d.id) : await sb.from('assets').insert(rowsIns || { ...v, serial_no: many[0] });
    $$('.form-actions button', f).forEach((b) => (b.disabled = false));
    if (error) return toast(/duplicate|unique/i.test(error.message || '') ? 'Bu seri numaralarından biri zaten kayıtlı. Listeyi kontrol edin.' : trErr(error), true);
    added += rowsIns ? rowsIns.length : 1;
    toast(rowsIns ? `${rowsIns.length} cihaz kaydedildi.` : `${ASSET_T[v.asset_type]} ${v.serial_no || many[0]} kaydedildi.`);
    if (again) { f.serial_no.value = ''; f.asset_tag.value = ''; f.serials && (f.serials.value = '', $('#scnt', f).textContent = ''); $('#acnt', f).innerHTML = `<b>${added} cihaz eklendi.</b> Sıradaki cihazın seri numarasını girin.`; f.serial_no.focus(); return; }
    close(); after && after();
  };
  f.onsubmit = (e) => { e.preventDefault(); save(false); };
  $('#again', f) && ($('#again', f).onclick = () => save(true));
  $$('[data-close]', f.parentElement).forEach((b) => b.addEventListener('click', () => added && after && after()));
  $('#acc', f) && ($('#acc', f).onclick = async () => { const r = await loadCost((q) => q.eq('kind', 'cihaz').eq('source_id', d.id), 'raw').catch(() => []); overrideAlloc('cihaz', d.id, [d.brand, d.model, d.serial_no].filter(Boolean).join(' '), r.length ? Number(r[0].amount_try) : null, r.length && r[0].allocation_source !== 'ozel' ? r : [], after); });
  $('#acopy', f) && ($('#acopy', f).onclick = () => {
    const c = { ...d, _copy: true }; ['id', 'serial_no', 'asset_tag', 'created_at', 'updated_at', 'cost_work_item_id', 'warranty_start', 'warranty_end'].forEach((k) => delete c[k]);
    close(); assetForm(c, after);
  });
  $('#atr', f) && ($('#atr', f).onclick = () => { close(); transferForm(d, after); });
  if (ed) (async () => {
    await loadAllItems();
    const { data } = await rawFrom('asset_transfers').select('*').eq('asset_id', d.id).order('transfer_date', { ascending: false }).order('created_at', { ascending: false });
    const box = $('#amv', f); if (!box) return;
    const cw = d.cost_work_item_id && itemAny(d.cost_work_item_id);
    const L = (id) => { const w = itemAny(id); return w ? `<b>${rc(w)}</b> ${esc(w.title)}` : '—'; };
    box.innerHTML = (data || []).length || cw ? `<div class="sub">Hareket Geçmişi</div>${cw ? `<p class="amv-c">${ico('money')}Maliyet <b>${rc(cw)}</b> projesinde kalıyor (transfer sırasında garanti bitmişti).</p>` : ''}
      <ol class="amv-l">${(data || []).map((t) => `<li><span class="amv-d">${fD(t.transfer_date)}</span><div>${L(t.from_work_item_id)} ${ico('right')} ${L(t.to_work_item_id)}${t.from_company_id !== t.to_company_id && coById(t.to_company_id) ? ` <span class="cotag">${esc(coShort(coById(t.to_company_id)))}</span>` : ''}<small>${t.cost_moved ? 'Garanti sürüyordu · maliyet de taşındı' : 'Garanti bitmişti · maliyet eski projede kaldı'}${t.note ? ` · ${esc(t.note)}` : ''} · ${esc(pname(t.created_by))}</small></div></li>`).join('')}</ol>` : '';
  })();
  $('#adel', f) && ($('#adel', f).onclick = async () => {
    if (!confirm(`${d.brand || ''} ${d.model || ''} (${d.serial_no}) silinsin mi?`)) return;
    const { error } = await sb.from('assets').delete().eq('id', d.id);
    if (error) return toast(trErr(error), true);
    toast('Cihaz silindi.'); close(); after && after();
  });
  (ed ? f.brand : f.serial_no).focus();
}
// ---- cihaz transferi: başka projeye (grup içinde başka şirkete de) taşı
async function transferForm(d, after) {
  const all = await loadAllItems(true);
  const cur = itemAny(d.work_item_id);
  // ana projeler ve altındaki alt projeler (ağaç sırasıyla, alt projeler girintili)
  const ok = (x) => x.item_type === 'proje' && OPEN(x);
  const kids = (id) => all.filter((x) => x.parent_id === id && ok(x)).sort((a, b) => rc(a).localeCompare(rc(b), 'tr', { numeric: true }));
  const tree = (x, lv, out) => { out.push({ x, lv }); kids(x.id).forEach((k) => tree(k, lv + 1, out)); return out; };
  const roots = all.filter((x) => ok(x) && (!x.parent_id || !all.some((y) => y.id === x.parent_id && ok(y)))).sort((a, b) => rc(a).localeCompare(rc(b), 'tr', { numeric: true }));
  const byCo = S.companies.map((c) => [c, roots.filter((x) => x.company_id === c.id).flatMap((x) => tree(x, 0, []))]).filter(([, L]) => L.length);
  const { f, close } = modal(`${mHead('truck', 'Cihaz Transferi')}
    <p class="muted" style="margin:0 0 12px;font-size:13px"><b>${esc([d.brand, d.model].filter(Boolean).join(' '))}</b> · SN <span class="code">${esc(d.serial_no)}</span><br>Şu an: ${cur ? `<b>${rc(cur)}</b> ${esc(cur.title)}` : 'projeye bağlı değil'}</p>
    <div class="grid2">
      <div class="fld full"><label>Yeni Proje *</label><select name="to" required><option value="">— Seçin</option>${byCo.map(([c, L]) => `<optgroup label="${esc(c.name)}">${L.map(({ x, lv }) => `<option value="${x.id}" ${x.id === d.work_item_id ? 'disabled' : ''}>${'\u00A0\u00A0\u00A0\u00A0'.repeat(lv)}${lv ? '└ ' : ''}${rc(x)} · ${esc(x.title)}${x.id === d.work_item_id ? ' (şu an burada)' : ''}</option>`).join('')}</optgroup>`).join('')}</select></div>
      ${fIn('tdate', 'Transfer Tarihi', isoToday(), { type: 'date' })}
      ${fSel('tstatus', 'Yeni Durum', { '': '— Değişmesin', ...ASSET_ST }, '')}
      ${fTa('tnote', 'Not / Yeni Konum', '', { ph: 'Ör. Gebze deposuna gönderildi, zimmet: …' })}
    </div>
    <div class="wkauto" id="tcost" style="margin-top:10px"></div>
    <div class="form-actions"><button type="button" class="btn o" data-close>Vazgeç</button><button class="btn">${ico('truck')}Transfer Et</button></div>`, 620);
  const info = () => {
    const td = f.tdate.value || isoToday(), on = d.warranty_end && d.warranty_end >= td;
    const keep = d.cost_work_item_id || d.work_item_id, kw = itemAny(keep);
    $('#tcost', f).innerHTML = on ? `${ico('check')} <b>Garanti ${fD(d.warranty_end)} tarihine kadar sürüyor:</b> cihazın maliyeti de yeni projeye geçer.`
      : `${ico('money')} <b>${d.warranty_end ? `Garanti ${fD(d.warranty_end)} tarihinde bitmiş` : 'Garanti bilgisi yok'}:</b> maliyet ${kw ? `<b>${rc(kw)}</b> projesinde` : 'alındığı projede'} kalır, cihaz yeni projede kullanılır.`;
  };
  f.tdate.oninput = info; info();
  f.onsubmit = async (e) => {
    e.preventDefault();
    if (!f.to.value) return toast('Yeni projeyi seçin.', true);
    const b = $('button.btn:not(.o)', f); b.disabled = true;
    const { data, error } = await sb.rpc('transfer_asset', { p_asset: d.id, p_to: f.to.value, p_date: f.tdate.value || isoToday(), p_note: f.tnote.value.trim() || null, p_status: f.tstatus.value || null });
    b.disabled = false;
    if (error) return toast(trErr(error), true);
    const t = itemAny(f.to.value);
    toast(`Cihaz ${t ? rc(t) : 'yeni projeye'} transfer edildi${data?.cost_moved ? ' · maliyet de taşındı' : ' · maliyet eski projede kaldı'}.`);
    close(); after && after();
  };
}
function assetTable(rows, o = {}) {
  if (!rows.length) return `<div class="empty" style="padding:14px">${o.empty || 'Kayıtlı cihaz yok.'}</div>`;
  const tot = rows.reduce((a, x) => a + (toTry(x.purchase_cost, x.currency, x.fx_rate) || 0), 0);
  const soon = rows.filter((x) => { const l = warrantyLeft(x.warranty_end); return l != null && l >= 0 && l <= 60; }).length;
  return `<div class="tw"><table class="mtable mc"><thead><tr><th>Tür</th><th>Marka / Model</th><th>Seri No</th>${o.item !== false ? '<th>Proje</th>' : ''}${o.vendor !== false ? '<th>Tedarikçi</th>' : ''}<th>Alım</th><th>Fiyat</th><th>Garanti</th><th>Durum</th></tr></thead><tbody>
  ${rows.map((x) => { const w = x.work_item_id && itemAny(x.work_item_id), cw = x.cost_work_item_id && itemAny(x.cost_work_item_id), away = o.here && x.work_item_id !== o.here;
    const mv = away ? `<br><span class="dvx out">${ico('right')}Transfer edildi: ${w ? rc(w) : 'başka proje'} · maliyet bu projede</span>` : cw ? `<br><span class="dvx">${ico('money')}Maliyet ${rc(cw)} projesinde</span>` : '';
    return `<tr data-asset="${x.id}" class="${away ? 'dim' : ''}"><td>${esc(ASSET_T[x.asset_type] || x.asset_type)}</td><td><b>${esc(x.brand || '—')}</b> ${esc(x.model || '')}${x.notes ? `<br><small class="muted">${esc(x.notes)}</small>` : ''}</td><td class="code">${esc(x.serial_no)}${x.asset_tag ? `<br><small class="muted">Demirbaş: ${esc(x.asset_tag)}</small>` : ''}${mv}</td>${o.item !== false ? `<td>${w ? `<a class="code" href="#/kayit/${w.item_no}">${rc(w)}</a>${w.company_id !== S.co && S.co !== 'all' && coById(w.company_id) ? ` <span class="cotag">${esc(coShort(coById(w.company_id)))}</span>` : ''}` : '—'}</td>` : ''}${o.vendor !== false ? `<td>${x.vendor_id ? `<a href="#/tedarikci/${x.vendor_id}">${esc(vendName(x.vendor_id))}</a>` : '—'}</td>` : ''}<td>${fD(x.purchase_date)}</td><td>${amtH(x.purchase_cost, x.currency, x.fx_rate)}</td><td>${warH(x.warranty_end)}</td><td>${esc(ASSET_ST[x.status] || x.status)}</td></tr>`; }).join('')}
  </tbody></table></div><p class="muted" style="font-size:12px;margin:8px 2px 0">${rows.length} cihaz · Toplam ${money(Math.round(tot))} (TL karşılığı)${soon ? ` · <span class="late">${soon} cihazın garantisi 60 gün içinde bitiyor</span>` : ''}</p>`;
}
function bindAssets(root, rows, after) {
  $$('[data-asset]', root).forEach((tr) => (tr.onclick = (e) => { if (e.target.closest('a')) return; assetForm(rows.find((x) => x.id === tr.dataset.asset), after); }));
}

// ---- TEDARİKÇİLER
async function viewVendors(main) {
  await Promise.all([loadRefs(), loadItems()]);
  const prods = await loadProducts();
  const f = { q: '', pasif: false };
  main.innerHTML = `
  <div class="ph"><div><h1>Tedarikçiler</h1><p>Ünvan, VKN, iletişim bilgileri ve efor birim fiyatları. Talep ve isteklerde tedarikçi seçildiğinde bu fiyat otomatik gelir.</p></div><span class="sp"></span>
    ${isManager() ? `<button class="btn" id="vnew">${ico('plus')}Yeni Tedarikçi</button>` : ''}</div>
  <div class="filters"><input id="vq" placeholder="Ünvan, VKN veya telefon ara…"><label class="chk"><input type="checkbox" id="vp"> Pasifleri de göster</label></div>
  <div class="card" style="padding:6px 10px" id="vl"></div>`;
  const draw = () => {
    const ql = f.q.toLocaleLowerCase('tr-TR');
    const rows = S.vendors.filter((v) => (f.pasif || v.is_active !== false) && (!ql || [v.name, v.tax_no, v.phone].some((x) => (x || '').toLocaleLowerCase('tr-TR').includes(ql))));
    $('#vl').innerHTML = rows.length ? `<div class="tw"><table class="mtable mc"><thead><tr><th>Ünvan</th><th>VKN</th><th>Telefon</th><th>Efor Birim Fiyatı</th><th>Sistem / Ürün</th><th>Yıllık Bakım (TL)</th><th>Durum</th></tr></thead><tbody>
      ${rows.map((v) => { const ps = prods.filter((p) => p.vendor_id === v.id); const ym = ps.reduce((a, p) => a + (toTry(yearlyMaint(p), p.currency, p.fx_rate) || 0), 0); return `<tr data-v="${v.id}"><td><b>${esc(v.name)}</b>${v.contact ? `<br><small class="muted">${esc(v.contact)}</small>` : ''}</td><td class="code">${esc(v.tax_no || '—')}</td><td>${esc(v.phone || '—')}</td><td>${v.effort_unit_price != null ? `<b>${money(v.effort_unit_price, v.effort_currency)}</b> <small class="muted">/ ${EFF_S[v.effort_unit]}</small>` : '<span class="muted">Girilmemiş</span>'}</td><td>${ps.length}</td><td>${ym ? money(Math.round(ym)) : '—'}</td><td>${v.is_active === false ? '<span class="tag t-iptal">Pasif</span>' : '<span class="tag t-tamamlandi">Aktif</span>'}</td></tr>`; }).join('')}
      </tbody></table></div>` : `<div class="empty">${S.vendors.length ? 'Aramaya uyan tedarikçi yok.' : 'Henüz tedarikçi yok.'}${isManager() && !S.vendors.length ? `<br><br><button class="btn" id="vnew2">${ico('plus')}İlk tedarikçiyi ekle</button>` : ''}</div>`;
    $$('[data-v]', $('#vl')).forEach((tr) => (tr.onclick = () => (location.hash = '#/tedarikci/' + tr.dataset.v)));
    $('#vnew2') && ($('#vnew2').onclick = () => vendorForm({}, (v) => (location.hash = '#/tedarikci/' + v.id)));
  };
  $('#vq').oninput = (e) => { f.q = e.target.value.trim(); draw(); };
  $('#vp').onchange = (e) => { f.pasif = e.target.checked; draw(); };
  $('#vnew') && ($('#vnew').onclick = () => vendorForm({}, (v) => (location.hash = '#/tedarikci/' + v.id)));
  draw();
}

async function viewVendor(main, id) {
  await Promise.all([loadRefs(), loadItems()]);
  const v = S.vendors.find((x) => x.id === id);
  if (!v) { main.innerHTML = '<div class="card empty">Tedarikçi bulunamadı.</div>'; return; }
  const [prods, , , assets, crs] = await Promise.all([
    loadProducts((q) => q.eq('vendor_id', id)), loadContracts(), loadCtrProds(),
    loadAssets((q) => q.eq('vendor_id', id)),
    sb.from('change_requests').select('*').eq('vendor_id', id).then((r) => r.data || []),
  ]);
  const reload = () => viewVendor(main, id);
  const crRows = crs.map((c) => [c, itemById(c.work_item_id)]).filter((x) => x[1]);
  const ln = (l, x) => `<div><label>${l}</label><b>${x || '—'}</b></div>`;
  main.innerHTML = `
  <div class="ph"><div><p class="crumb"><a href="#/tedarikciler">Tedarikçiler</a> › ${esc(v.name)}</p><h1>${esc(v.name)} ${v.is_active === false ? '<span class="tag t-iptal">Pasif</span>' : ''}</h1></div><span class="sp"></span>
    ${isManager() ? `<button class="btn o" id="ved">${ico('edit')}Düzenle / Fiyat Güncelle</button>` : ''}</div>
  <div class="card"><div class="vcard">
    ${ln('VKN / TCKN', esc(v.tax_no))}${ln('Vergi Dairesi', esc(v.tax_office))}${ln('Telefon', esc(v.phone))}${ln('E-posta', v.email ? `<a href="mailto:${esc(v.email)}">${esc(v.email)}</a>` : '')}${ln('Yetkili', esc(v.contact))}
    <div class="hl"><label>Efor Birim Fiyatı</label><b>${v.effort_unit_price != null ? `${money(v.effort_unit_price, v.effort_currency)} <small>/ ${EFF_U[v.effort_unit]}</small>` : '—'}</b></div>
    <div class="wide"><label>Adres</label><b>${esc(v.address || '—')}</b></div>
    ${v.notes ? `<div class="wide"><label>Notlar</label><b>${esc(v.notes)}</b></div>` : ''}
  </div></div>
  <div class="card" style="margin-top:14px" id="vprod"><div class="ch">${ico('key')}Bu Tedarikçiden Alınan Sistem / Ürünler <span class="sp"></span>${isManager() ? `<button class="btn sm" id="pnew">${ico('plus')}Sistem / Ürün Ekle</button>` : ''}</div>${productTable(prods, { vendor: false })}</div>
  <div class="card" style="margin-top:14px" id="vctr"><div class="ch">${ico('doc')}Sözleşmeler <span class="sp"></span>${isManager() ? `<button class="btn sm" id="cnew2">${ico('plus')}Sözleşme Ekle</button>` : ''}</div>${contractTable((S.contracts || []).filter((c) => c.vendor_id === id).sort(ctrSort), { vendor: false, empty: 'Bu tedarikçiyle kayıtlı sözleşme yok.' })}</div>
  <div class="card" style="margin-top:14px" id="vast"><div class="ch">${ico('device')}Bu Tedarikçiden Alınan Cihazlar <span class="sp"></span><button class="btn sm" id="anew2">${ico('plus')}Cihaz Ekle</button></div>${assetTable(assets, { vendor: false })}</div>
  <div class="card" style="margin-top:14px"><div class="ch">${ico('cr')}Bu Tedarikçiye Bağlı Talep ve İstekler</div>
    ${crRows.length ? `<div class="tw"><table class="mtable mc"><thead><tr><th>No</th><th>Başlık</th><th>Durum</th><th>Efor</th><th>Birim Fiyat</th><th>Tahmini Maliyet</th><th>Gerçekleşen</th></tr></thead><tbody>${crRows.map(([c, w]) => `<tr data-no="${w.item_no}"><td class="code">${rc(w)}</td><td>${esc(w.title)}</td><td>${tagS(w.status)}</td><td>${c.estimated_effort_days != null ? c.estimated_effort_days.toLocaleString('tr-TR') + ' ' + EFF_S[c.effort_unit] : '—'}</td><td>${c.effort_unit_price != null ? money(c.effort_unit_price, c.currency) : '—'}</td><td>${amtH(c.estimated_cost, c.currency, c.fx_rate)}</td><td>${amtH(c.actual_cost, c.currency, c.fx_rate)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty" style="padding:14px">Bu tedarikçi seçilmiş talep yok.</div>'}</div>`;
  $('#ved') && ($('#ved').onclick = () => vendorForm(v, reload));
  $('#pnew') && ($('#pnew').onclick = () => productForm({ vendor_id: id }, reload));
  $('#anew2').onclick = () => assetForm({ vendor_id: id }, reload);
  bindProducts($('#vprod'), prods, reload);
  bindContracts($('#vctr'), reload);
  $('#cnew2') && ($('#cnew2').onclick = () => contractForm({ vendor_id: id }, reload));
  bindAssets($('#vast'), assets, reload);
  bindRows(main);
}

// ---- SİSTEMLER VE LİSANSLAR
async function viewProducts(main) {
  await Promise.all([loadRefs(), loadItems()]);
  const prods = await loadProducts();
  const f = { q: '', v: '' };
  const lic = prods.reduce((a, p) => a + (toTry(p.license_cost, p.currency, p.fx_rate) || 0), 0);
  const ym = prods.reduce((a, p) => a + (toTry(yearlyMaint(p), p.currency, p.fx_rate) || 0), 0);
  const in30 = prods.filter((p) => { const nb = nextBill(p); return nb && (dt(nb) - today()) / 864e5 <= 30; });
  const wSoon = prods.filter((p) => { const l = warrantyLeft(p.warranty_end); return l != null && l >= 0 && l <= 60; });
  main.innerHTML = `
  <div class="ph"><div><h1>Sistemler ve Lisanslar</h1><p>Tedarikçilerden alınan sistem ve ürünler: lisans, bakım ve danışmanlık bedelleri. Garanti bitince bakım anlaşması otomatik başlar.</p></div><span class="sp"></span>
    ${isManager() ? `<button class="btn" id="pnew">${ico('plus')}Yeni Sistem / Ürün</button>` : ''}</div>
  <div class="kpis">
    ${kpiH('', 'r', 'key', 'Kayıtlı Sistem / Ürün', prods.length, `<span class="muted" style="font-size:11.5px">${new Set(prods.map((p) => p.vendor_id)).size} tedarikçi</span>`)}
    ${kpiH('', 'b', 'money', 'Toplam Lisans Bedeli', moneyK(lic), '<span class="muted" style="font-size:11.5px">TL karşılığı</span>')}
    ${kpiH('', 'g', 'gear', 'Yıllık Bakım Yükü', moneyK(ym), '<span class="muted" style="font-size:11.5px">Tüm dönemler yıllığa çevrildi</span>')}
    ${kpiH('', 'y', 'clock', '30 Gün İçinde Bakım Faturası', in30.length, wSoon.length ? `<span class="dn">${wSoon.length} garanti 60 gün içinde bitiyor</span>` : '<span class="up">Yakın garanti bitişi yok</span>')}
  </div>
  <div class="filters" style="margin-top:14px"><input id="pq" placeholder="Sistem / ürün ara…"><select id="pv"><option value="">Tedarikçi: Tümü</option>${opts(vendMap(), '')}</select></div>
  <div class="card" id="pl"></div>`;
  const draw = () => {
    const ql = f.q.toLocaleLowerCase('tr-TR');
    const rows = prods.filter((p) => (!f.v || p.vendor_id === f.v) && (!ql || (p.name + ' ' + (p.description || '')).toLocaleLowerCase('tr-TR').includes(ql)));
    $('#pl').innerHTML = productTable(rows, { empty: prods.length ? 'Aramaya uyan kayıt yok.' : 'Henüz sistem / ürün girilmedi.' });
    bindProducts($('#pl'), rows, () => viewProducts(main));
  };
  $('#pq').oninput = (e) => { f.q = e.target.value.trim(); draw(); };
  $('#pv').onchange = (e) => { f.v = e.target.value; draw(); };
  $('#pnew') && ($('#pnew').onclick = () => productForm({}, () => viewProducts(main)));
  draw();
}

// ---- CİHAZLAR
async function viewAssets(main, q) {
  await Promise.all([loadRefs(), loadItems(), loadAllItems()]);
  const u0 = q?.get('urun') || '';
  // katalogdan gelince grup genelindeki tüm cihazlar (katalog sayısıyla aynı)
  const all = u0 ? await rawFrom('assets').select('*').eq('catalog_item_id', u0).order('created_at', { ascending: false }).then((r) => r.data || []) : await loadAssets();
  const f = { q: '', t: '', w: '', g: '', u: u0 };
  const projs = [...new Set(all.map((x) => x.work_item_id).filter(Boolean))].map(itemAny).filter(Boolean);
  main.innerHTML = `
  <div class="ph"><div><h1>Cihazlar</h1><p>Projelerde alınan cihazlar kalem kalem: marka, model, seri no, fiyat ve garanti.</p></div><span class="sp"></span>
    <button class="btn o" id="xcsv">${ico('doc')}Excel'e Aktar</button><button class="btn" id="anew">${ico('plus')}Yeni Cihaz</button></div>
  <div class="filters"><input id="xq" placeholder="Marka, model veya seri no ara…">
    <select id="xt"><option value="">Tür: Tümü</option>${opts(ASSET_T, '')}</select>
    <select id="xw"><option value="">Proje: Tümü</option>${projs.map((w) => `<option value="${w.id}">${rc(w)} · ${esc(w.title)}</option>`).join('')}</select>
    <select id="xg"><option value="">Garanti: Tümü</option><option value="var">Garantisi devam eden</option><option value="yakin">60 gün içinde bitecek</option><option value="bitti">Garantisi bitmiş</option></select></div>
  <div class="card" id="xl"></div>`;
  let shown = [];
  const draw = () => {
    const ql = f.q.toLocaleLowerCase('tr-TR');
    shown = all.filter((x) => (!f.u || x.catalog_item_id === f.u) && (!f.t || x.asset_type === f.t) && (!f.w || x.work_item_id === f.w) && (!ql || [x.brand, x.model, x.serial_no, x.asset_tag, x.notes].some((y) => (y || '').toLocaleLowerCase('tr-TR').includes(ql))) && (() => { const l = warrantyLeft(x.warranty_end); return !f.g || (f.g === 'var' ? l != null && l >= 0 : f.g === 'yakin' ? l != null && l >= 0 && l <= 60 : l != null && l < 0); })());
    const cu = f.u && (all.find((x) => x.catalog_item_id === f.u) || {});
    $('#xl').innerHTML = (f.u ? `<div class="chipf">${ico('folder')}Katalog ürünü: <b>${esc([cu.brand, cu.model].filter(Boolean).join(' ') || '—')}</b><a href="#/cihazlar" title="Süzgeci kaldır">${ico('x')}</a></div>` : '') + assetTable(shown, { empty: all.length ? 'Filtrelere uyan cihaz yok.' : 'Henüz cihaz girilmedi.' });
    bindAssets($('#xl'), shown, () => viewAssets(main));
  };
  $('#xq').oninput = (e) => { f.q = e.target.value.trim(); draw(); };
  $('#xt').onchange = (e) => { f.t = e.target.value; draw(); };
  $('#xw').onchange = (e) => { f.w = e.target.value; draw(); };
  $('#xg').onchange = (e) => { f.g = e.target.value; draw(); };
  $('#anew').onclick = () => assetForm({}, () => viewAssets(main));
  $('#xcsv').onclick = () => {
    const cols = [['Tür', (x) => ASSET_T[x.asset_type]], ['Marka', (x) => x.brand], ['Model', (x) => x.model], ['Seri No', (x) => x.serial_no], ['Demirbaş No', (x) => x.asset_tag], ['Proje', (x) => { const w = itemById(x.work_item_id); return w ? rc(w) + ' ' + w.title : ''; }], ['Tedarikçi', (x) => (x.vendor_id ? vendName(x.vendor_id) : '')], ['Alım Tarihi', (x) => fD(x.purchase_date)], ['Fatura No', (x) => x.invoice_no], ['Fiyat', (x) => x.purchase_cost], ['Para Birimi', (x) => x.currency], ['Kur', (x) => x.fx_rate], ['TL Karşılığı', (x) => toTry(x.purchase_cost, x.currency, x.fx_rate)], ['Garanti (ay)', (x) => x.warranty_months], ['Garanti Bitişi', (x) => fD(x.warranty_end)], ['Durum', (x) => ASSET_ST[x.status]], ['Not', (x) => x.notes]];
    const qq = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
    const csv = '﻿' + [cols.map((c) => qq(c[0])).join(';'), ...shown.map((x) => cols.map((c) => qq(c[1](x))).join(';'))].join('\r\n');
    const el = document.createElement('a'); el.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })); el.download = `Cihazlar ${new Date().toLocaleDateString('tr-TR')}.csv`; el.click();
  };
  draw();
}

// ---------------------------------------------------------------- TALEP KALEMLERİ ve ÜRÜN KATALOĞU
const catLabel = (c) => [c.name, [c.brand, c.model].filter(Boolean).join(' ')].filter(Boolean).join(' · ');
const catById = (id) => S.catalog.find((c) => c.id === id);
function loadCatalog() { return cached('loadCatalog', 120000, loadCatalog0); }
async function loadCatalog0() {
  const [r, fx] = await Promise.all([
    sb.from('catalog_items').select('*, catalog_prices(*)').order('name'),
    sb.from('fx_rates').select('currency,forex_selling,rate_date').order('rate_date', { ascending: false }).limit(60),
  ]);
  if (!r.error) S.catalog = (r.data || []).map((c) => ({ ...c, catalog_prices: (c.catalog_prices || []).sort((a, b) => String(b.price_date).localeCompare(String(a.price_date)) || String(b.updated_at).localeCompare(String(a.updated_at))) }));
  S.lastFx = {}; (fx.data || []).forEach((x) => { if (!S.lastFx[x.currency]) S.lastFx[x.currency] = Number(x.forex_selling); });
  return S.catalog;
}
// fiyat yardımcıları
const ACQ = { satin: 'Satın alma', kira_aylik: 'Kiralık – aylık', kira_yillik: 'Kiralık – yıllık' };
const acqKey = (x) => (x.acquisition === 'kira' ? (x.rent_period === 'yillik' ? 'kira_yillik' : 'kira_aylik') : 'satin');
const setAcq = (x, k) => { if (k === 'satin') { x.acquisition = 'satin'; x.rent_period = null; x.rent_term = null; } else { x.acquisition = 'kira'; x.rent_period = k === 'kira_yillik' ? 'yillik' : 'aylik'; x.rent_term = x.rent_term || (x.rent_period === 'yillik' ? 1 : 12); } };
const perS = (x) => (x.acquisition === 'kira' ? (x.rent_period === 'yillik' ? '/ yıl' : '/ ay') : '');
const lineMult = (x) => (x.acquisition === 'kira' ? Number(x.rent_term) || 0 : 1);
const pTry = (p) => (p.currency === 'TRY' ? Number(p.unit_price) : S.lastFx?.[p.currency] ? Number(p.unit_price) * S.lastFx[p.currency] : null);
const priceFor = (c, vendorId, key) => (c?.catalog_prices || []).find((p) => (p.vendor_id || null) === (vendorId || null) && (!key || acqKey(p) === key));
const vnOr = (id) => (id ? vendName(id) : 'Tedarikçi belirtilmemiş');
const lineDesc = (n) => `${Number(n.quantity).toLocaleString('tr-TR')} × ${n.description} @ ${money(n.unit_price, n.currency)}${n.acquisition === 'kira' ? ` ${n.rent_period === 'yillik' ? '/ yıl' : '/ ay'} · ${n.rent_term} ${n.rent_period === 'yillik' ? 'yıl' : 'ay'} kiralık` : ''}${n.vendor_id ? ' · ' + vendName(n.vendor_id) : ''}`;

function catalogForm(d = {}, after) {
  const ed = !!d.id;
  const P = (d.catalog_prices || []).map((p) => ({ ...p, key: acqKey(p), unit_price: Number(p.unit_price) }));
  if (!ed && !P.length) P.push({ vendor_id: d.vendor_id || '', key: 'satin', unit_price: null, currency: 'TRY' });
  const vends = S.vendors.filter((v) => v.is_active !== false || P.some((p) => p.vendor_id === v.id));
  const { f, close } = modal(`${mHead(ed ? 'edit' : 'plus', ed ? 'Ürünü Düzenle' : 'Yeni Ürün (Katalog)')}
    <div class="grid2">
      ${fSel('kind', 'Ürün Türü', CAT_KIND, d.kind || 'donanim', { req: true })}
      ${fIn('unit', 'Birim', d.unit || 'adet', { ph: 'adet, kullanıcı, yıl…' })}
      ${fIn('name', 'Ürün Adı', d.name, { req: true, full: true, ph: 'Ör. IP Kamera / Office 365 E3 Lisansı' })}
      ${fIn('brand', 'Marka', d.brand)}${fIn('model', 'Model / Sürüm', d.model)}
      ${ed ? `<div class="fld full"><label class="chk"><input type="checkbox" name="is_active" ${d.is_active !== false ? 'checked' : ''}> Aktif (taleplerde seçilebilsin)</label></div>` : ''}
    </div>
    <div class="csub" style="margin-top:14px">Tedarikçi Fiyatları <small class="muted" style="font-weight:500">aynı ürün farklı tedarikçilerden farklı para birimiyle alınabilir</small></div>
    <div class="tw"><table class="altab cptab"><thead><tr><th>Tedarikçi</th><th style="width:150px">Edinim Şekli</th><th style="width:120px">Birim Fiyat</th><th style="width:96px">Para Birimi</th><th style="width:110px" class="r">≈ TL</th><th style="width:30px"></th></tr></thead><tbody id="cpr"></tbody></table></div>
    <div class="row" style="margin-top:6px"><button type="button" class="btn sm o" id="cpadd">${ico('plus')}Tedarikçi Fiyatı Ekle</button></div>
    <div class="form-actions">${ed && isManager() ? `<button type="button" class="btn ghost" id="cdel">${ico('x')}Sil</button><span class="sp"></span>` : ''}<button type="button" class="btn o" data-close>Vazgeç</button><button class="btn" type="submit">${ico('check')}Kaydet</button></div>`, 760);
  const del = [];
  const draw = () => {
    $('#cpr', f).innerHTML = P.length ? P.map((p, i) => `<tr data-i="${i}">
      <td><select class="cpv"><option value="">— Belirtilmemiş</option>${vends.map((v) => `<option value="${v.id}" ${v.id === p.vendor_id ? 'selected' : ''}>${esc(v.name)}</option>`).join('')}</select>${p.price_date ? `<small class="muted">${fD(p.price_date)}</small>` : ''}</td>
      <td><select class="cpa">${opts(ACQ, p.key)}</select></td>
      <td><input class="cpp" type="number" min="0" step="0.01" value="${p.unit_price ?? ''}"></td>
      <td><select class="cpc">${opts(CUR, p.currency || 'TRY')}</select></td>
      <td class="r cpt">${p.unit_price != null && pTry(p) != null ? money(Math.round(pTry(p))) : '—'}</td>
      <td><a class="alx" title="Kaldır">${ico('x')}</a></td></tr>`).join('') : '<tr><td colspan="6" class="muted" style="padding:8px">Henüz fiyat yok.</td></tr>';
    $$('#cpr tr[data-i]', f).forEach((tr) => {
      const p = P[+tr.dataset.i];
      $('.cpv', tr).onchange = (e) => { p.vendor_id = e.target.value; const v = S.vendors.find((x) => x.id === p.vendor_id); if (v && p.unit_price == null && v.effort_currency) { p.currency = v.effort_currency; draw(); } };
      $('.cpa', tr).onchange = (e) => (p.key = e.target.value);
      $('.cpp', tr).oninput = (e) => { p.unit_price = num(e.target.value); $('.cpt', tr).textContent = p.unit_price != null && pTry(p) != null ? money(Math.round(pTry(p))) : '—'; };
      $('.cpc', tr).onchange = (e) => { p.currency = e.target.value; draw(); };
      $('.alx', tr).onclick = () => { if (p.id) del.push(p.id); P.splice(+tr.dataset.i, 1); draw(); };
    });
  };
  $('#cpadd', f).onclick = () => { P.push({ vendor_id: '', key: P[0]?.key || 'satin', unit_price: null, currency: 'TRY' }); draw(); $$('.cpv', f).pop()?.focus(); };
  draw();
  f.name.focus();
  $('#cdel', f) && ($('#cdel', f).onclick = async () => {
    if (!confirm(`"${d.name}" katalogdan silinsin mi? (Eski taleplerdeki kalemler korunur.)`)) return;
    const { error } = await sb.from('catalog_items').delete().eq('id', d.id); if (error) return toast(trErr(error), true);
    await loadCatalog(); toast('Silindi.'); close(); after && after();
  });
  f.onsubmit = async (e) => {
    e.preventDefault();
    const v = readForm(f).w;
    if (!v.name) return toast('Ürün adı zorunlu.', true);
    const rows = P.filter((p) => p.unit_price != null);
    if (P.some((p) => p.unit_price == null && p.vendor_id)) return toast('Tedarikçi seçilen satırlarda birim fiyat girin (ya da satırı kaldırın).', true);
    const seen = new Set();
    for (const p of rows) { const k = (p.vendor_id || '-') + p.key; if (seen.has(k)) return toast(`${vnOr(p.vendor_id)} için aynı edinim şekliyle iki fiyat girilmiş.`, true); seen.add(k); }
    const btn = $('button[type=submit]', f); btn.disabled = true;
    const r = ed ? await sb.from('catalog_items').update(v).eq('id', d.id).select().single() : await sb.from('catalog_items').insert(v).select().single();
    if (r.error) { btn.disabled = false; return toast(/catalog_items_uq/.test(r.error.message) ? 'Bu ürün katalogda zaten var; listeden seçin.' : trErr(r.error), true); }
    const cid = r.data.id;
    try {
      if (del.length) { const { error } = await sb.from('catalog_prices').delete().in('id', del); if (error) throw error; }
      for (const p of rows) {
        const x = { acquisition: 'satin', rent_period: null }; setAcq(x, p.key);
        const row = { catalog_item_id: cid, vendor_id: p.vendor_id || null, acquisition: x.acquisition, rent_period: x.rent_period, unit_price: p.unit_price, currency: p.currency || 'TRY' };
        if (p.id) {
          const o = (d.catalog_prices || []).find((y) => y.id === p.id);
          if (o && Number(o.unit_price) === p.unit_price && o.currency === row.currency && (o.vendor_id || null) === row.vendor_id && acqKey(o) === p.key) continue;
          if (!o || Number(o.unit_price) !== p.unit_price || o.currency !== row.currency) row.price_date = isoToday();
          const { error } = await sb.from('catalog_prices').update(row).eq('id', p.id); if (error) throw error;
        } else { const { error } = await sb.from('catalog_prices').insert(row); if (error) throw error; }
      }
    } catch (err) { btn.disabled = false; await loadCatalog(); return toast(/catalog_prices_uq/.test(err.message) ? 'Aynı tedarikçi ve edinim şekli için iki fiyat girilmiş.' : trErr(err), true); }
    await loadCatalog(); toast(ed ? 'Ürün güncellendi.' : `${v.name} kataloğa eklendi.`); close(); after && after(catById(cid));
  };
}

// donanım / lisans talebinde kalem kalem ürün girişi (tedarikçi, satın alma veya kiralama)
function linesEditor(host, kind, init, dis) {
  const L = init.map((x) => ({ ...x, vendor_id: x.vendor_id || null, quantity: Number(x.quantity), unit_price: Number(x.unit_price), fx_rate: x.fx_rate == null ? null : Number(x.fx_rate), rent_term: x.rent_term == null ? null : Number(x.rent_term) }));
  const rateOf = (x) => (x.currency === 'TRY' ? 1 : Number(x.fx_rate) > 1 ? Number(x.fx_rate) : null);
  const lineTry = (x) => { const r = rateOf(x); return r == null ? null : (Number(x.quantity) || 0) * (Number(x.unit_price) || 0) * lineMult(x) * r; };
  const fmtTry = (v) => (v == null ? '<span class="late">kur girin</span>' : money(Math.round(v * 100) / 100));
  const hint = (x) => {
    const c = catById(x.catalog_item_id); if (!c) return '';
    const p = priceFor(c, x.vendor_id, acqKey(x));
    let h = '';
    if (!p) h = x.unit_price != null ? `<span class="lnew">${esc(vnOr(x.vendor_id))} için ilk fiyat · kaydedince kataloğa eklenir</span>` : '';
    else if (Number(p.unit_price) === Number(x.unit_price) && p.currency === x.currency) h = `Kayıtlı fiyat · ${fD(p.price_date)}`;
    else h = `<span class="late">Kayıtlı: ${money(p.unit_price, p.currency)} ${perS(p)} → kaydedince güncellenir</span>`;
    // daha uygun tedarikçi var mı?
    const mine = x.unit_price != null && rateOf(x) ? Number(x.unit_price) * rateOf(x) : null;
    const alt = (c.catalog_prices || []).filter((q) => acqKey(q) === acqKey(x) && (q.vendor_id || null) !== (x.vendor_id || null) && pTry(q) != null).sort((a, b) => pTry(a) - pTry(b))[0];
    if (alt && mine != null && pTry(alt) < mine - 0.5) h += `<br><span class="lalt">Daha uygun: ${esc(vnOr(alt.vendor_id))} ${money(alt.unit_price, alt.currency)}${alt.currency !== 'TRY' ? ` ≈ ${money(Math.round(pTry(alt)))}` : ''}</span>`;
    return h;
  };
  const foot = () => {
    const t = L.reduce((a, x) => a + (lineTry(x) || 0), 0), miss = L.some((x) => lineTry(x) == null);
    const rent = L.filter((x) => x.acquisition === 'kira' && rateOf(x));
    const monthly = rent.reduce((a, x) => a + x.quantity * x.unit_price * rateOf(x) / (x.rent_period === 'yillik' ? 12 : 1), 0);
    $('.ltot', host).innerHTML = `Toplam: <b>${money(Math.round(t * 100) / 100)}</b>${miss ? ' <span class="late">(eksik kur var)</span>' : ''} <span class="muted">(TL karşılığı · talebin tahmini maliyeti)</span>${rent.length ? `<br><small class="muted">Kiralık kalemler: aylık ≈ ${money(Math.round(monthly))} · yıllık ≈ ${money(Math.round(monthly * 12))}</small>` : ''}`;
  };
  const fetchRate = async (i) => { const x = L[i]; if (!x || x.currency === 'TRY') return; x.rate_note = 'TCMB kuru alınıyor…'; draw(); try { const r = await getRate(x.currency, null); x.fx_rate = Number(Number(r.rate).toFixed(4)); x.rate_note = `TCMB ${fD(r.rate_date)}`; } catch (e) { x.rate_note = e.message; } draw(); };
  const applyPrice = (i, p) => { const x = L[i]; const cur0 = x.currency; Object.assign(x, { unit_price: Number(p.unit_price), currency: p.currency }); setAcq(x, acqKey(p)); if (x.currency === 'TRY') { x.fx_rate = 1; x.rate_note = ''; } else if (cur0 !== x.currency || !(Number(x.fx_rate) > 1)) { x.fx_rate = null; x.rate_note = ''; } draw(); if (x.currency !== 'TRY' && !(Number(x.fx_rate) > 1)) fetchRate(i); };
  const vendOpts = (x) => {
    const c = catById(x.catalog_item_id), withP = c ? [...new Set((c.catalog_prices || []).map((p) => p.vendor_id || ''))] : [];
    const pl = (vid) => { const p = priceFor(c, vid || null, acqKey(x)) || priceFor(c, vid || null); return p ? ` · ${money(p.unit_price, p.currency)}${p.acquisition === 'kira' ? (p.rent_period === 'yillik' ? '/yıl' : '/ay') : ''}` : ''; };
    const others = S.vendors.filter((v) => (v.is_active !== false || v.id === x.vendor_id) && !withP.includes(v.id));
    return `<option value="">— Belirtilmemiş${c && withP.includes('') ? pl('') : ''}</option>`
      + (withP.filter(Boolean).length ? `<optgroup label="Fiyatı kayıtlı">${withP.filter(Boolean).map((vid) => `<option value="${vid}" ${vid === x.vendor_id ? 'selected' : ''}>${esc(vendName(vid))}${pl(vid)}</option>`).join('')}</optgroup>` : '')
      + (others.length ? `<optgroup label="${c ? 'Diğer tedarikçiler' : 'Tedarikçiler'}">${others.map((v) => `<option value="${v.id}" ${v.id === x.vendor_id ? 'selected' : ''}>${esc(v.name)}</option>`).join('')}</optgroup>` : '');
  };
  const draw = () => {
    const cats = S.catalog.filter((c) => c.kind === kind && (c.is_active !== false || L.some((x) => x.catalog_item_id === c.id)));
    if (dis) {
      host.innerHTML = L.length ? `<div class="tw"><table class="ltab"><thead><tr><th>Ürün</th><th>Tedarikçi</th><th>Şekil</th><th>Adet</th><th>Birim Fiyat</th><th>Kur</th><th>TL Karşılığı</th></tr></thead><tbody>${L.map((x) => `<tr><td>${esc(x.description)}</td><td>${x.vendor_id ? esc(vendName(x.vendor_id)) : '<span class="muted">—</span>'}</td><td>${ACQ[acqKey(x)]}${x.acquisition === 'kira' ? ` · ${x.rent_term} ${x.rent_period === 'yillik' ? 'yıl' : 'ay'}` : ''}</td><td>${x.quantity.toLocaleString('tr-TR')}</td><td>${money(x.unit_price, x.currency)} ${perS(x)}</td><td>${x.currency === 'TRY' ? '—' : Number(x.fx_rate).toLocaleString('tr-TR', { maximumFractionDigits: 4 })}</td><td>${fmtTry(lineTry(x))}</td></tr>`).join('')}</tbody></table></div><div class="ltot"></div>` : '<div class="muted">Kalem yok.</div>';
      if (L.length) foot();
      return;
    }
    host.innerHTML = `<div class="tw"><table class="ltab"><thead><tr><th>${CAT_KIND[kind]} Ürünü</th><th>Tedarikçi</th><th>Şekil</th><th>Adet</th><th>Birim Fiyat</th><th>Para Birimi</th><th>Kur (1 birim = ₺)</th><th>TL Karşılığı</th><th style="width:34px"></th></tr></thead><tbody>
      ${L.map((x, i) => `<tr data-i="${i}">
        <td><select class="lc"><option value="">— Ürün seçin</option>${cats.map((c) => `<option value="${c.id}" ${c.id === x.catalog_item_id ? 'selected' : ''}>${esc(catLabel(c))}${(c.catalog_prices || []).length > 1 ? ` · ${new Set(c.catalog_prices.map((p) => p.vendor_id || '')).size} tedarikçi` : ''}</option>`).join('')}<option value="__new">＋ Listede yok, yeni ürün ekle…</option></select>${!x.catalog_item_id && x.description ? `<small class="muted">${esc(x.description)}</small>` : ''}</td>
        <td><select class="lv">${vendOpts(x)}</select></td>
        <td><select class="la">${opts(ACQ, acqKey(x))}</select>${x.acquisition === 'kira' ? `<div class="lterm"><input class="ln" type="number" min="1" step="1" value="${x.rent_term ?? ''}"><span>${x.rent_period === 'yillik' ? 'yıl' : 'ay'}</span></div>` : ''}</td>
        <td><input class="lq" type="number" min="0" step="1" value="${x.quantity}"></td>
        <td><input class="lp" type="number" min="0" step="0.01" value="${x.unit_price ?? ''}">${x.acquisition === 'kira' ? `<small>${x.rent_period === 'yillik' ? 'yıllık' : 'aylık'} kira bedeli</small>` : ''}</td>
        <td><select class="lcur">${opts(CUR, x.currency || 'TRY')}</select></td>
        <td>${x.currency === 'TRY' ? '<span class="muted">—</span>' : `<div class="lterm"><input class="lr" type="number" step="0.0001" min="0" value="${x.fx_rate || ''}" placeholder="kur"><button type="button" class="btn sm o lrb" title="TCMB kurunu getir">TCMB</button></div><small class="${Number(x.fx_rate) > 1 ? 'muted' : 'late'}">${esc(x.rate_note || (Number(x.fx_rate) > 1 ? '' : 'kur girilmeli'))}</small>`}</td>
        <td class="lt">${fmtTry(lineTry(x))}</td>
        <td><button type="button" class="iconbtn lx" title="Kalemi sil">${ico('x')}</button></td></tr>
        <tr class="lhr${hint(x) ? '' : ' hide'}" data-h="${i}"><td></td><td colspan="7"><small class="lh">${hint(x)}</small></td><td></td></tr>`).join('') || `<tr><td colspan="9" class="muted" style="padding:12px">Henüz kalem yok. “Kalem Ekle” ile ${CAT_KIND[kind].toLocaleLowerCase('tr-TR')} ürünlerini ekleyin.</td></tr>`}
      </tbody></table></div>
      <div class="lbar"><button type="button" class="btn sm o ladd">${ico('plus')}Kalem Ekle</button><span class="sp"></span><div class="ltot"></div></div>`;
    foot();
    $('.ladd', host).onclick = () => { L.push({ catalog_item_id: null, vendor_id: null, description: '', quantity: 1, unit_price: null, currency: 'TRY', fx_rate: 1, acquisition: 'satin', rent_period: null, rent_term: null }); draw(); $$('.lc', host).pop()?.focus(); };
    $$('tr[data-i]', host).forEach((tr) => {
      const i = Number(tr.dataset.i), x = L[i];
      const upd = () => { tr.querySelector('.lt').innerHTML = fmtTry(lineTry(x)); const hr = $(`tr[data-h="${i}"]`, host), h = hint(x); hr.querySelector('.lh').innerHTML = h; hr.classList.toggle('hide', !h); foot(); };
      const fromCat = (c) => {
        Object.assign(x, { catalog_item_id: c.id, description: catLabel(c), rate_note: '' });
        // seçili tedarikçinin fiyatı, yoksa en son girilen fiyat
        const p = (x.vendor_id && (priceFor(c, x.vendor_id, acqKey(x)) || priceFor(c, x.vendor_id))) || (c.catalog_prices || [])[0];
        if (p) { x.vendor_id = p.vendor_id || null; applyPrice(i, p); } else { x.unit_price = null; draw(); }
      };
      $('.lc', tr).onchange = (e) => {
        const v = e.target.value;
        if (v === '__new') { e.target.value = x.catalog_item_id || ''; return catalogForm({ kind, vendor_id: x.vendor_id || '' }, fromCat); }
        const c = catById(v);
        if (!c) { x.catalog_item_id = null; return draw(); }
        fromCat(c);
      };
      $('.lv', tr).onchange = (e) => {
        x.vendor_id = e.target.value || null;
        const c = catById(x.catalog_item_id), p = c && (priceFor(c, x.vendor_id, acqKey(x)) || priceFor(c, x.vendor_id));
        if (p) applyPrice(i, p); else { const v = S.vendors.find((y) => y.id === x.vendor_id); if (v && x.unit_price == null && v.effort_currency && v.effort_currency !== x.currency) { x.currency = v.effort_currency; x.fx_rate = x.currency === 'TRY' ? 1 : null; draw(); if (x.currency !== 'TRY') fetchRate(i); } else draw(); }
      };
      $('.la', tr).onchange = (e) => { setAcq(x, e.target.value); const c = catById(x.catalog_item_id), p = c && priceFor(c, x.vendor_id, e.target.value); if (p) applyPrice(i, p); else draw(); };
      $('.ln', tr) && ($('.ln', tr).oninput = (e) => { x.rent_term = num(e.target.value); upd(); });
      $('.lq', tr).oninput = (e) => { x.quantity = num(e.target.value); upd(); };
      $('.lp', tr).oninput = (e) => { x.unit_price = num(e.target.value); upd(); };
      $('.lcur', tr).onchange = (e) => { x.currency = e.target.value; x.rate_note = ''; if (x.currency === 'TRY') { x.fx_rate = 1; draw(); } else { x.fx_rate = null; fetchRate(i); } };
      $('.lr', tr) && ($('.lr', tr).oninput = (e) => { x.fx_rate = num(e.target.value); x.rate_note = 'elle girildi'; upd(); });
      $('.lrb', tr) && ($('.lrb', tr).onclick = () => fetchRate(i));
      $('.lx', tr).onclick = () => { L.splice(i, 1); draw(); };
    });
  };
  draw();
  if (!dis) L.forEach((x, i) => { if (x.currency !== 'TRY' && !(Number(x.fx_rate) > 1)) fetchRate(i); });
  return {
    get: () => L,
    setKind(k) { if (k !== kind && k !== 'gelistirme') { kind = k; if (L.some((x) => x.catalog_item_id && catById(x.catalog_item_id)?.kind !== k)) toast('Not: mevcut kalemler önceki türün ürünleri; gerekirse değiştirin.'); draw(); } },
    check() {
      for (const [n, x] of L.entries()) {
        if (!x.catalog_item_id && !x.description) return `${n + 1}. kalemde ürün seçin.`;
        if (!(x.quantity > 0)) return `${n + 1}. kalemde adet girin.`;
        if (x.unit_price == null || x.unit_price < 0) return `${n + 1}. kalemde birim fiyat girin.`;
        if (x.acquisition === 'kira' && !(x.rent_term >= 1)) return `${n + 1}. kalemde kira süresini girin.`;
        if (x.currency !== 'TRY' && !(Number(x.fx_rate) > 1)) return `${n + 1}. kalem ${x.currency} cinsinden: döviz kurunu girin (TCMB düğmesiyle getirebilirsiniz).`;
      }
      return null;
    },
  };
}
async function saveLines(wid, kind, ed, orig = []) {
  if (!ed) return;
  const L = kind === 'gelistirme' ? [] : ed.get();
  const keep = new Set(L.filter((x) => x.id).map((x) => x.id));
  const del = orig.filter((o) => !keep.has(o.id)).map((o) => o.id);
  if (del.length) { const { error } = await sb.from('request_lines').delete().in('id', del); if (error) throw error; }
  const keys = ['catalog_item_id', 'vendor_id', 'description', 'quantity', 'unit_price', 'currency', 'fx_rate', 'sort_order', 'acquisition', 'rent_period', 'rent_term'];
  for (const [i, x] of L.entries()) {
    const row = { work_item_id: wid, catalog_item_id: x.catalog_item_id || null, vendor_id: x.vendor_id || null, description: x.description || catLabel(catById(x.catalog_item_id) || {}), quantity: x.quantity, unit_price: x.unit_price, currency: x.currency || 'TRY', fx_rate: x.currency === 'TRY' ? 1 : x.fx_rate, sort_order: i, acquisition: x.acquisition || 'satin', rent_period: x.acquisition === 'kira' ? x.rent_period : null, rent_term: x.acquisition === 'kira' ? x.rent_term : null };
    if (x.id) {
      const o = orig.find((y) => y.id === x.id);
      if (o && keys.every((k) => String(o[k] ?? '') === String(row[k] ?? '') || (o[k] != null && row[k] != null && Number(o[k]) === Number(row[k])))) continue;
      const { error } = await sb.from('request_lines').update(row).eq('id', x.id); if (error) throw error;
    } else { const { error } = await sb.from('request_lines').insert(row); if (error) throw error; }
  }
  await loadCatalog();
}
// talep formu: tür seçimine göre efor bölümü ya da ürün kalemleri
function bindCr(form, lines, dis) {
  const kEls = $$('input[name="cr.request_kind"]', form);
  if (!kEls.length) return null;
  const cur = () => (kEls.find((r) => r.checked) || {}).value || 'gelistirme';
  const ed = linesEditor($('#crlines', form), cur() === 'gelistirme' ? 'donanim' : cur(), lines || [], dis);
  const apply = () => { const k = cur(); $('.kgel', form).style.display = k === 'gelistirme' ? '' : 'none'; $('.klines', form).style.display = k === 'gelistirme' ? 'none' : ''; ed.setKind(k); };
  kEls.forEach((r) => (r.onchange = apply));
  apply();
  if (!dis) bindCrCost(form);
  return ed;
}

// ---- ÜRÜN KATALOĞU
async function viewCatalog(main) {
  const [, , inv] = await Promise.all([loadRefs(), loadCatalog(), rawFrom('assets').select('catalog_item_id,work_item_id,company_id,status').not('catalog_item_id', 'is', null).then((r) => r.data || [], () => [])]);
  const invOf = (id) => inv.filter((a) => a.catalog_item_id === id);
  const f = { q: '', k: '', v: '' };
  main.innerHTML = `
  <div class="ph"><div><h1>Ürün Kataloğu</h1><p>Donanım ve lisans ürünleri ile tedarikçi bazında fiyatları. Talepte bir tedarikçinin fiyatı değiştirilirse yalnızca o tedarikçinin fiyatı güncellenir.</p></div><span class="sp"></span><button class="btn" id="cnew">${ico('plus')}Yeni Ürün</button></div>
  <div class="filters"><input id="cq" placeholder="Ürün, marka veya model ara…"><select id="ck"><option value="">Tür: Tümü</option>${opts(CAT_KIND, '')}</select><select id="cv"><option value="">Tedarikçi: Tümü</option>${S.vendors.map((v) => `<option value="${v.id}">${esc(v.name)}</option>`).join('')}</select></div>
  <div class="card" style="padding:6px 10px" id="cl"></div>
  <p class="muted" style="font-size:12px;margin-top:8px">≈ TL değerleri karşılaştırma içindir; en son kaydedilen TCMB kuruyla hesaplanır.</p>`;
  const draw = () => {
    if (!$('#cl')) return;
    const ql = f.q.toLocaleLowerCase('tr-TR');
    const rows = S.catalog.filter((c) => (!f.k || c.kind === f.k) && (!f.v || (c.catalog_prices || []).some((p) => p.vendor_id === f.v)) && (!ql || catLabel(c).toLocaleLowerCase('tr-TR').includes(ql)));
    $('#cl').innerHTML = rows.length ? `<div class="tw"><table class="mtable mc"><thead><tr><th>Ürün</th><th>Tür</th><th>Tedarikçi Fiyatları</th><th>Envanter</th><th>Durum</th></tr></thead><tbody>${rows.map((c) => {
      const ps = c.catalog_prices || [];
      const best = {}; ps.forEach((p) => { const k = acqKey(p), t = pTry(p); if (t != null && (best[k] == null || t < best[k])) best[k] = t; });
      const multi = (k) => ps.filter((p) => acqKey(p) === k).length > 1;
      return `<tr data-c="${c.id}"><td><b>${esc(c.name)}</b>${c.brand || c.model ? `<br><small class="muted">${esc([c.brand, c.model].filter(Boolean).join(' '))}</small>` : ''}</td><td>${CAT_KIND[c.kind]}</td>
        <td>${ps.length ? `<table class="cpl">${ps.map((p) => { const t = pTry(p), k = acqKey(p); return `<tr class="${f.v && p.vendor_id !== f.v ? 'dim' : ''}"><td>${esc(vnOr(p.vendor_id))}</td><td class="r nw"><b>${money(p.unit_price, p.currency)}</b> <small class="muted">/ ${esc(c.unit)}${p.acquisition === 'kira' ? (p.rent_period === 'yillik' ? ' / yıl' : ' / ay') : ''}</small></td><td class="r nw muted">${p.currency !== 'TRY' && t != null ? '≈ ' + money(Math.round(t)) : ''}</td><td class="nw">${multi(k) && t != null && t === best[k] ? '<span class="tag t-tamamlandi">en uygun</span>' : ''}${p.acquisition === 'kira' ? '<span class="tag t-yapilacak">kiralık</span>' : ''}</td><td class="nw muted"><small>${fD(p.price_date)}</small></td></tr>`; }).join('')}</table>` : '<span class="muted">Fiyat yok</span>'}</td>
        <td>${(() => { const L = invOf(c.id); if (!L.length) return '<span class="muted">—</span>'; const pr = new Set(L.map((a) => a.work_item_id).filter(Boolean)).size, co = new Set(L.map((a) => a.company_id)).size; return `<a class="invl" href="#/cihazlar?urun=${c.id}"><b>${L.length}</b> cihaz</a><br><small class="muted">${pr} proje${co > 1 ? ` · ${co} şirket` : ''}</small>`; })()}</td>
        <td>${c.is_active === false ? '<span class="tag t-iptal">Pasif</span>' : '<span class="tag t-tamamlandi">Aktif</span>'}</td></tr>`;
    }).join('')}</tbody></table></div>` : `<div class="empty">${S.catalog.length ? 'Aramaya uyan ürün yok.' : 'Katalog boş. Ürünleri buradan ya da talep açarken “yeni ürün ekle” ile ekleyebilirsiniz.'}</div>`;
    $$('#cl tr[data-c]').forEach((tr) => (tr.onclick = (e) => { if (e.target.closest('a')) return; catalogForm(catById(tr.dataset.c), draw); }));
  };
  $('#cq').oninput = (e) => { f.q = e.target.value.trim(); draw(); };
  $('#ck').onchange = (e) => { f.k = e.target.value; draw(); };
  $('#cv').onchange = (e) => { f.v = e.target.value; draw(); };
  $('#cnew').onclick = () => catalogForm({}, draw);
  draw();
}

// ---------------------------------------------------------------- ZAMAN PLANI (proje ve aksiyonların zaman çizelgesi)
async function viewPlan(main, q) {
  await Promise.all([loadItems(), loadActions().catch(() => {})]);
  const st = JSON.parse(sessionStorage.getItem('ssy_plan') || '{}');
  const P = { months: st.months || 6, off: st.off ?? -1, tur: st.tur || 'plan', kisi: st.kisi || '', acts: st.acts ?? true, done: st.done ?? false };
  const save = () => sessionStorage.setItem('ssy_plan', JSON.stringify(P));
  main.innerHTML = `
  <div class="ph"><div><h1>Zaman Planı</h1><p>Projelerin başlangıç–bitiş çubukları ve aksiyonların son tarihleri. Bitiş tarihi girilmemiş kayıtlar soluklaşan çubukla gösterilir. Kırmızı çizgi bugünü gösterir.</p></div></div>
  <div class="filters">
    <div class="seg" id="gm">${[[3, '3 Ay'], [6, '6 Ay'], [12, '12 Ay']].map(([m, l]) => `<a data-m="${m}">${l}</a>`).join('')}</div>
    <div class="seg"><a id="gp" title="Geri">‹</a><a id="gt">Bugün</a><a id="gn" title="İleri">›</a></div>
    <select id="gtur"><option value="plan">Projeler ve Planlar</option><option value="cr">Talep ve İstekler</option><option value="hepsi">Tüm kayıtlar</option></select>
    <select id="gk"><option value="">Sorumlu: Herkes</option>${opts(activeProfiles(), P.kisi)}</select>
    <label class="chk"><input type="checkbox" id="ga" ${P.acts ? 'checked' : ''}> Aksiyonlar</label>
    <label class="chk"><input type="checkbox" id="gd" ${P.done ? 'checked' : ''}> Tamamlananlar</label>
    <span class="sp"></span>
    <div class="glegend"><span><i class="gb g-on"></i>Devam</span><span><i class="gb g-late"></i>Gecikmiş</span><span><i class="gb g-blk"></i>Tıkalı</span><span><i class="gb g-done"></i>Tamamlandı</span><span><i class="gb g-plan"></i>Planlamada</span><span><i class="gb g-on g-open"></i>Bitişi belirsiz</span><span><i class="gd-ic"></i>Aksiyon</span></div>
  </div>
  <div class="card gantt-card"><div class="gantt" id="gantt"></div></div>`;
  $('#gtur').value = P.tur;
  const draw = () => {
    save();
    $$('#gm a').forEach((a) => a.classList.toggle('on', Number(a.dataset.m) === P.months));
    const t0 = today();
    const s = new Date(t0.getFullYear(), t0.getMonth() + P.off, 1), e = new Date(s.getFullYear(), s.getMonth() + P.months, 1);
    const span = e - s, pos = (d) => ((d - s) / span) * 100, clamp = (v) => Math.max(0, Math.min(100, v));
    const types = P.tur === 'plan' ? PLAN_TYPES : P.tur === 'cr' ? ['cr'] : Object.keys(TYPES);
    const items = S.items.filter((w) => types.includes(w.item_type) && (P.done || w.status !== 'tamamlandi') && w.status !== 'iptal' && (!P.kisi || w.owner_id === P.kisi || (w.work_assignees || []).some((a) => a.user_id === P.kisi) || S.actions.some((a) => a.work_item_id === w.id && a.assignee_id === P.kisi && a.status === 'acik')));
    const startOf = (w) => (w.status === 'planlama' && w.est_start_date ? dt(w.est_start_date) : dt(w.start_date)) || dt(new Date(w.created_at).toDateString());
    const endOf = (w) => dt(w.due_date || w.est_due_date);
    const shown = items.filter((w) => (endOf(w) ? startOf(w) < e && endOf(w) >= s || (OPEN(w) && endOf(w) < s) : true));
    // ay ve hafta başlıkları
    const months = []; for (let d = new Date(s); d < e; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) months.push(new Date(d));
    const mEnd = (m) => new Date(m.getFullYear(), m.getMonth() + 1, 1);
    const sh = (v) => { const x = fD(v); return x && x.length === 10 ? x.slice(0, 6) + x.slice(8) : x; };
    const tIn = t0 >= s && t0 < e;
    const yrs = months.filter((m, i) => i === 0 || m.getMonth() === 0).map((m) => `<b class="gyr" style="left:${pos(m)}%">${m.getFullYear()}</b>`).join('');
    const head = yrs + months.map((m) => { const l = pos(m), r = pos(mEnd(m)); const cur = m.getMonth() === t0.getMonth() && m.getFullYear() === t0.getFullYear(); return `<div class="gmo${cur ? ' cur' : ''}" style="left:${l}%;width:${r - l}%">${m.toLocaleDateString('tr-TR', { month: P.months > 6 ? 'short' : 'long' })}</div>`; }).join('') + (tIn ? `<b class="gtd" style="left:${pos(t0)}%">Bugün</b>` : '');
    const grid = months.map((m, i) => `<i class="gl${i % 2 ? ' alt' : ''}" style="left:${pos(m)}%;width:${pos(mEnd(m)) - pos(m)}%"></i>`).join('') + (tIn ? `<i class="gtoday" style="left:${pos(t0)}%" title="Bugün ${fD(isoToday())}"></i>` : '');
    const kind = (w) => (w.status === 'tamamlandi' ? 'done' : w.is_blocked ? 'blk' : isLate(w) ? 'late' : w.status === 'planlama' ? 'plan' : 'on');
    const trackW = Math.max(300, ($('#gantt').clientWidth || 1200) - 640);
    const rows = treeOrder(shown).map(([w, dep]) => {
      const k = kind(w), open = !endOf(w), a = startOf(w), b = open ? e : new Date(+endOf(w) + 864e5);
      const l = clamp(pos(a)), r = clamp(pos(b)), off = b <= s ? 'left' : a >= e ? 'right' : '';
      const sLbl = fD(w.start_date || w.created_at) + (w.start_date ? '' : ' (kayıt tarihi)');
      const all = S.actions.filter((x) => x.work_item_id === w.id), pct = w.progress_pct != null && k !== 'done' ? Math.round(Number(w.progress_pct)) : !open && k !== 'done' && k !== 'plan' && all.length ? Math.round((all.filter((x) => x.status !== 'acik').length / all.length) * 100) : null;
      const tip = `${rc(w)} · ${w.title}\n${open ? `Başlangıç ${sLbl} · bitiş tarihi girilmemiş` : `${w.status === 'planlama' && w.est_start_date ? '~' + fD(w.est_start_date) : fD(w.start_date || w.created_at)} → ${dueT(w)}`}\nSorumlu: ${pname(w.owner_id)} · ${STATUS[w.status]}${w.is_blocked ? ' · Tıkalı' : ''}${pct != null ? `\nAksiyonların %${pct}'i kapandı (${all.filter((x) => x.status !== 'acik').length}/${all.length})` : ''}`;
      const acts = P.acts ? all.filter((x) => (P.done || x.status === 'acik') && x.due_date && (!P.kisi || x.assignee_id === P.kisi || w.owner_id === P.kisi)) : [];
      const dia = acts.map((x) => { const d = dt(x.due_date); if (d < s || d >= e) return ''; return `<i class="gdia ${x.status !== 'acik' ? 'done' : actLate(x) ? 'late' : ''}" style="left:${pos(d) + 50 / ((e - s) / 864e5)}%" title="${esc(`${x.ref_code || 'AKS'} · ${x.title}\nSon tarih: ${fD(x.due_date)} · ${pname(x.assignee_id)}`)}"></i>`; }).join('');
      const narrow = !open && ((r - l) / 100) * trackW < Math.min(w.title.length, 30) * 6.5 + 24;
      const lbl = open ? `${a < s ? '◂ ' : ''}${esc(w.title)} <em>· bitiş tarihi yok</em>` : `${k === 'done' ? '✓ ' : a < s && !narrow ? '◂ ' : ''}${esc(w.title)}${k === 'plan' ? ' <em>· planlamada</em>' : ''}${pct ? ` <em>· %${pct}</em>` : ''}`;
      const over = k === 'late' && !open && b < t0 && b > s ? `<i class="gover" style="left:${r}%;width:${clamp(pos(t0)) - r}%"></i>` : '';
      const nOpen = acts.filter((x) => x.status === 'acik').length;
      const sD = w.status === 'planlama' && w.est_start_date ? `<i class="gest">~${sh(w.est_start_date)}</i>` : sh(w.start_date || w.created_at);
      const eD = w.due_date ? sh(w.due_date) : w.est_due_date ? `<i class="gest">~${sh(w.est_due_date)}</i>` : '—';
      return `<div class="grow ${dep ? 'gsub' : ''}" data-no="${w.item_no}"><div class="gname" title="${esc(tip)}"><span class="gc code" style="padding-left:${14 + dep * 16}px"><i class="gdot g-${k}"></i>${rc(w)}</span><span class="gt">${esc(w.title)}${nOpen ? `<em class="gac" title="Açık aksiyon">${nOpen}</em>` : ''}</span><span class="gp"><i class="gav">${esc(initials(pname(w.owner_id)))}</i>${esc(pname(w.owner_id))}</span><span class="gdt ${w.start_date ? '' : 'muted'}">${sD}</span><span class="gdt ${!w.due_date && !w.est_due_date ? 'muted' : isLate(w) ? 'late' : ''}">${eD}</span></div>
        <div class="gtrack">${grid}${over}${off ? `<span class="goff ${off}">${off === 'left' ? '◂ ' + dueT(w) + (isLate(w) ? ' · gecikmiş' : '') : fD(w.start_date || w.created_at) + ' ▸'}</span>` : `<div class="gbar g-${k}${open ? ' g-open' : ''}${narrow ? ' g-out' : ''}" style="left:${l}%;width:${Math.max(r - l, 0.6)}%" title="${esc(tip)}"><i class="gfill">${pct != null ? `<i class="gpr" style="width:${pct}%"></i>` : ''}</i><span>${lbl}</span></div>`}${dia}</div></div>`;
    }).join('');
    const pacts = P.acts ? S.actions.filter((x) => !x.work_item_id && x.due_date && (P.done || x.status === 'acik') && (!P.kisi || x.assignee_id === P.kisi)) : [];
    const prow = pacts.length ? `<div class="grow"><div class="gname"><span class="gc muted">—</span><span class="gt">Kişisel aksiyonlar<em class="gac">${pacts.length}</em></span><span class="gp"></span><span class="gdt"></span><span class="gdt"></span></div><div class="gtrack">${grid}${pacts.map((x) => { const d = dt(x.due_date); return d < s || d >= e ? '' : `<i class="gdia ${x.status !== 'acik' ? 'done' : actLate(x) ? 'late' : ''}" style="left:${pos(d)}%" title="${esc(`${x.ref_code} · ${x.title}\nSon tarih: ${fD(x.due_date)} · ${pname(x.assignee_id)}`)}"></i>`; }).join('')}</div></div>` : '';
    $('#gantt').innerHTML = `<div class="ghead"><div class="gname gh"><span class="gc">No</span><span>Kayıt</span><span class="gp">Sorumlu</span><span class="gdt">Başlangıç</span><span class="gdt">Bitiş</span></div><div class="gtrack gh">${head}</div></div>${rows || prow ? rows + prow : `<div class="empty">Bu aralıkta gösterilecek kayıt yok.</div>`}`;
    $$('#gantt .grow[data-no]').forEach((r) => (r.onclick = () => (location.hash = '#/kayit/' + r.dataset.no)));
    // dar ekranda çizelge bugünün biraz öncesinden başlasın
    const gc = $('.gantt-card'), td = $('#gantt .gtoday');
    if (gc && gc.scrollWidth > gc.clientWidth + 4) gc.scrollLeft = td ? Math.max(0, td.getBoundingClientRect().left - gc.getBoundingClientRect().left + gc.scrollLeft - 150 - 60) : 0;
  };
  $$('#gm a').forEach((a) => (a.onclick = () => { P.months = Number(a.dataset.m); draw(); }));
  $('#gp').onclick = () => { P.off -= 1; draw(); };
  $('#gn').onclick = () => { P.off += 1; draw(); };
  $('#gt').onclick = () => { P.off = -1; draw(); };
  $('#gtur').onchange = (e) => { P.tur = e.target.value; draw(); };
  $('#gk').onchange = (e) => { P.kisi = e.target.value; draw(); };
  $('#ga').onchange = (e) => { P.acts = e.target.checked; draw(); };
  $('#gd').onchange = (e) => { P.done = e.target.checked; draw(); };
  draw();
}

// ---------------------------------------------------------------- MASRAF MERKEZLERİ ve MALİYET RAPORLARI
const CCAT = { donanim: 'Donanım', kira: 'Donanım kiralama', lisans: 'Lisans', gelistirme: 'Geliştirme', danismanlik: 'Danışmanlık', cihaz: 'Cihaz', bakim: 'Bakım' };
const CPH = { planlanan: 'Planlanan', gerceklesen: 'Gerçekleşen', yillik: 'Yıllık bakım' };
const ASRC = { ozel: 'Özel dağılım', urun: 'Ürünün dağılımı', kayit: 'Kayıt dağılımı' };
function loadCC() { return cached('loadCC', 120000, loadCC0); }
async function loadCC0() {
  const [a, b, m, d, dg] = await Promise.all([sb.from('cost_centers').select('*').order('code'), sb.from('cost_projects').select('*').order('code'), sb.from('cost_center_projects').select('cost_center_id,project_id'), sb.from('cost_center_dist').select('sender_id,receiver_id,weight,src'), sb.from('cost_center_dist_group').select('sender_id,grp_type,grp_code')]);
  S.ccDist = d && !d.error ? d.data || [] : [];
  S.ccDistGrp = dg && !dg.error ? dg.data || [] : [];
  S.ccs = a.error ? [] : a.data || []; S.ccReady = !a.error;
  S.cps = b.error ? [] : b.data || [];
  S.ccMap = {}; S.cpMap = {}; (m.data || []).forEach((x) => { (S.ccMap[x.cost_center_id] ||= []).push(x.project_id); (S.cpMap[x.project_id] ||= []).push(x.cost_center_id); });
  return S.ccs;
}
const ccById = (id) => (S.ccs || []).find((c) => c.id === id);
const cpById = (id) => (S.cps || []).find((c) => c.id === id);
// aynı adı taşıyan masraf yerlerini üst birimle ayırt et
const ccDup = (c) => (S.ccs || []).some((x) => x.id !== c.id && x.name === c.name);
const ccName = (c) => `${c.code} · ${c.name}${ccDup(c) && (c.umbrella_name || c.profit_center_name) ? ` (${c.umbrella_name || c.profit_center_name})` : ''}`;
const ccL = (id) => { const c = ccById(id); return c ? ccName(c) : 'Tanımsız'; };
const cpL = (id) => { const p = cpById(id); return p ? `${p.code} · ${p.name}` : ''; };
const ccProjects = (ccId) => (S.ccMap?.[ccId] || []).map(cpById).filter(Boolean).sort((a, b) => a.code.localeCompare(b.code));
// rapor kırılımları
const DIMS = {
  my: ['Masraf Yeri', (r) => r.cost_center_id ? ['my' + r.cost_center_id, ccL(r.cost_center_id)] : null],
  mm: ['Mali Merkez', (r) => { const c = ccById(r.cost_center_id); return c && c.fin_center_code ? ['mm' + c.fin_center_code, `${c.fin_center_code} · ${c.fin_center_name || ''}`] : c ? ['mm-', 'Mali merkez girilmemiş'] : null; }],
  km: ['Kâr Merkezi', (r) => { const c = ccById(r.cost_center_id); return c && c.profit_center_code ? ['km' + c.profit_center_code, `${c.profit_center_code} · ${c.profit_center_name || ''}`] : c ? ['km-', 'Kâr merkezi girilmemiş'] : null; }],
  ac: ['Ana Çatı', (r) => { const pj = cpById(r.cost_project_id), c = ccById(r.cost_center_id), code = pj?.umbrella_code || c?.umbrella_code, nm = pj?.umbrella_code ? pj.umbrella_name : c?.umbrella_name; return code ? ['ac' + code, `${code} · ${nm || ''}`] : c ? ['ac-', 'Ana çatı yok'] : null; }],
  pyi: ['PYI Proje', (r) => r.cost_project_id ? ['py' + r.cost_project_id, cpL(r.cost_project_id)] : r.cost_center_id ? ['py-', 'PYI seçilmemiş'] : null],
  gl: ['Kebir Hesap', (r) => { const c = ccById(r.cost_center_id); return c && c.gl_account ? ['gl' + c.gl_account, `${c.gl_account}`] : c ? ['gl-', 'Kebir girilmemiş'] : null; }],
};
const ccOptions = (sel, keep) => {
  const g = {}; (S.ccs || []).filter((c) => c.is_active || c.id === keep).forEach((c) => (g[c.umbrella_name || c.fin_center_name || 'Diğer'] ||= []).push(c));
  return Object.keys(g).sort((a, b) => a.localeCompare(b, 'tr')).map((k) => `<optgroup label="${esc(k)}">${g[k].map((c) => `<option value="${c.id}" ${c.id === sel ? 'selected' : ''}>${esc(ccName(c))}${c.is_virtual ? ' (Sanal)' : ''}${c.is_active ? '' : ' (pasif)'}</option>`).join('')}</optgroup>`).join('');
};
const allocTxt = (r, short) => { const c = ccById(r.cost_center_id); const a = short ? esc(c?.code || '?') : esc(ccL(r.cost_center_id)); const pj = cpById(r.cost_project_id); return a + (pj ? ` / ${esc(short ? pj.code : cpL(pj.id))}` : ''); };
const subtreeIds = (id) => { const out = [id]; for (let i = 0; i < out.length; i++) (S.items || []).filter((x) => x.parent_id === out[i]).forEach((x) => out.push(x.id)); return out; };
const rootOf = (id) => { let w = itemById(id), n = 0; while (w && w.parent_id && itemById(w.parent_id) && n++ < 20) w = itemById(w.parent_id); return w; };
// Sanal masraf merkezleri: 'dist' = dağıtım sonrası (alıcılarda), 'raw' = dağıtım öncesi (sanal merkezde)
const distOn = () => localStorage.getItem('ssy_dist') !== '0';
const itfAllocT = () => (distOn() ? 'itf_alloc_dist' : 'itf_alloc_routed');
const DBASIS = { yuzde: 'Yüzde (%)', ciro: 'Ciro (TL)', kisi: 'Kişi sayısı' };
const DBASIS_S = { yuzde: '%', ciro: 'TL ciro', kisi: 'kişi' };
const ccDistOf = (id) => (S.ccDist || []).filter((d) => d.sender_id === id);
const loadCost = async (f, mode) => { let q = sb.from((mode || (distOn() ? 'dist' : 'raw')) === 'dist' ? 'cost_report_dist' : 'cost_report').select('*'); if (f) q = f(q); const { data, error } = await q; if (error) throw error; return data || []; };
const sumPh = (rows) => rows.reduce((a, r) => { a[r.phase] = (a[r.phase] || 0) + Number(r.allocated_try || 0); return a; }, { planlanan: 0, gerceklesen: 0, yillik: 0 });
const mny = (v) => (v ? money(Math.round(v)) : '<span class="muted">—</span>');
// kayıt maliyeti: her bedel kendi kaydına ve tüm üst kayıtlarına eklenir (proje = alt kayıtlar dahil)
const costByItem = (rows) => { const m = {}; rows.forEach((r) => { let w = r.item_id && itemById(r.item_id), n = 0; while (w && n++ < 20) { const x = (m[w.id] ||= { planlanan: 0, gerceklesen: 0, yillik: 0 }); x[r.phase] = (x[r.phase] || 0) + Number(r.allocated_try || 0); w = itemById(w.parent_id); } }); return m; };
const BUD_WARN = 80;
const budPct = (w, c) => (Number(w.budget_try) > 0 ? ((c?.gerceklesen || 0) / Number(w.budget_try)) * 100 : null);
const budCls = (p) => (p == null ? '' : p > 100 ? 'k3' : p >= BUD_WARN ? 'k2' : 'k1');
function projCostTable(map, o = {}) {
  const roots = (S.items || []).filter((w) => w.item_type === 'proje' && !w.parent_id && w.status !== 'iptal' && (map[w.id]?.gerceklesen || map[w.id]?.planlanan || map[w.id]?.yillik || Number(w.budget_try) > 0))
    .sort((a, b) => (map[b.id]?.gerceklesen || 0) - (map[a.id]?.gerceklesen || 0) || (Number(b.budget_try) || 0) - (Number(a.budget_try) || 0));
  if (!roots.length) return o.empty ?? '<div class="empty">Projelere bağlı maliyet ya da bütçe yok.</div>';
  const L = o.limit ? roots.slice(0, o.limit) : roots;
  const noB = roots.filter((w) => !(Number(w.budget_try) > 0) && map[w.id]?.gerceklesen).length;
  return `<div class="tw"><table class="ctab pct"><thead><tr><th>Proje <small class="muted">(alt kayıtlar dahil)</small></th><th class="r">Bütçe</th><th class="r">Harcanan</th><th class="r">Planlanan</th><th style="min-width:130px">Bütçe Kullanımı</th></tr></thead><tbody>${L.map((w) => { const c = map[w.id] || {}, pc = budPct(w, c);
    return `<tr><td><a class="code" href="#/kayit/${w.item_no}">${rc(w)}</a> ${esc(w.title)}${w.status === 'tamamlandi' ? ' <span class="tag t-tamamlandi">Tamamlandı</span>' : ''}</td><td class="r nw">${Number(w.budget_try) > 0 ? mny(Number(w.budget_try)) : '<span class="muted">girilmedi</span>'}</td><td class="r nw"><b>${mny(c.gerceklesen)}</b></td><td class="r nw">${mny(c.planlanan)}</td><td>${pc != null ? `<div class="pbar"><div class="prog"><u style="width:${Math.max(1, Math.min(100, pc))}%;background:var(--${pc > 100 ? 'red' : pc >= BUD_WARN ? 'amber' : 'green'})"></u></div><span class="kst ${budCls(pc)}">%${Math.round(pc)}</span></div>` : '<span class="muted">—</span>'}</td></tr>`; }).join('')}</tbody></table></div>
    ${roots.length > L.length ? `<p class="muted" style="font-size:12px;margin:8px 0 0">İlk ${L.length} proje gösteriliyor (${roots.length} proje). <a href="#/maliyetler?t=pr">Tümü</a></p>` : ''}${noB && o.hint !== false ? `<p class="muted" style="font-size:12px;margin:6px 0 0">${noB} projede harcama var ama bütçe girilmemiş; bütçeyi proje detayındaki maliyet kartından (<b>Bütçe Gir</b>) girebilirsiniz.</p>` : ''}`;
}
function budBar(w, c, o = {}) {
  const b = Number(w.budget_try) || 0, real = c?.gerceklesen || 0, plan = c?.planlanan || 0;
  if (!b) return o.empty ?? '';
  const p = (real / b) * 100, col = p > 100 ? 'red' : p >= BUD_WARN ? 'amber' : 'green', left = b - real;
  return `<div class="bud"><div class="budt"><span>Harcanan <b>${moneyK(real)}</b> / Bütçe <b>${moneyK(b)}</b></span><span class="kst ${budCls(p)}">%${Math.round(p).toLocaleString('tr-TR')}</span></div>
    <div class="prog"><u style="width:${Math.max(1, Math.min(100, p))}%;background:var(--${col})"></u></div>
    <small class="muted">${left >= 0 ? `Kalan ${moneyK(left)}` : `<span class="late">Bütçe ${moneyK(-left)} aşıldı</span>`}${plan ? ` · Planlanan (henüz harcanmamış) ${moneyK(plan)}${real + plan > b ? ' <span class="late">— planlananla bütçe aşılıyor</span>' : ''}` : ''}${c?.yillik ? ` · Yıllık bakım ${moneyK(c.yillik)}` : ''}</small></div>`;
}
const costCell = (w, c) => { if (!c || !(c.gerceklesen || c.planlanan)) return Number(w.budget_try) > 0 ? `<small class="muted">Bütçe ${moneyK(Number(w.budget_try))}</small>` : '—'; const p = budPct(w, c); return `<b>${moneyK(c.gerceklesen)}</b>${c.planlanan ? `<br><small class="muted">+${moneyK(c.planlanan)} planlanan</small>` : ''}${p != null ? `<br><span class="kst ${budCls(p)}" title="Bütçe ${money(Number(w.budget_try))}">%${Math.round(p)} bütçe</span>` : ''}`; };
const phCells = (s) => `<td class="r">${mny(s.planlanan)}</td><td class="r">${mny(s.gerceklesen)}</td><td class="r">${mny(s.yillik)}</td>`;
const phHead = '<th class="r">Planlanan<br><small>talepler</small></th><th class="r">Gerçekleşen<br><small>satın alınan</small></th><th class="r">Yıllık Bakım<br><small>her yıl</small></th>';
const csvDl = (name, cols, rows) => {
  const qq = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  const csv = '﻿' + [cols.map((c) => qq(c[0])).join(';'), ...rows.map((r) => cols.map((c) => qq(c[1](r))).join(';'))].join('\r\n');
  const el = document.createElement('a'); el.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })); el.download = `${name} ${new Date().toLocaleDateString('tr-TR')}.csv`; el.click();
};
const numTR = (v) => (v == null ? '' : String(Math.round(Number(v) * 100) / 100).replace('.', ','));

// bir kaydın geçerli dağılımı: kendisi ya da en yakın üst kaydı
async function itemAlloc(w) {
  const chain = []; let p = w; while (p && chain.length < 20) { chain.push(p); p = itemById(p.parent_id); }
  const { data } = await sb.from('cost_allocations').select('*').eq('target', 'kayit').in('target_id', chain.map((x) => x.id));
  for (const x of chain) { const rows = (data || []).filter((a) => a.target_id === x.id); if (rows.length) return { from: x, rows }; }
  return { from: null, rows: [] };
}

// dağılım penceresi
function allocForm(o) {
  if (!(S.ccs || []).length) return toast(isManager() ? 'Önce “Masraf Merkezleri” sayfasından masraf yerlerini tanımlayın.' : 'Henüz masraf yeri tanımlanmamış. Yöneticinize başvurun.', true);
  let rows = (o.rows && o.rows.length ? o.rows : o.inherited || []).map((r) => ({ cc: r.cost_center_id, pj: r.cost_project_id || '', p: Number(r.percent) }));
  if (!rows.length) rows = [{ cc: '', pj: '', p: 100 }];
  const { f, close } = modal(`${mHead('money', 'Masraf Merkezi Dağılımı')}
    <p class="almeta">${esc(o.title)}${o.amount ? ` · <b>${money(Math.round(o.amount))}</b>` : ''}</p>
    ${o.note ? `<p class="alnote">${o.note}</p>` : ''}
    <div class="tw"><table class="altab"><thead><tr><th>Masraf Yeri</th><th>PYI Proje <small class="muted">(isteğe bağlı)</small></th><th style="width:86px">Oran (%)</th>${o.amount ? '<th class="r" style="width:120px">Tutar</th>' : ''}<th style="width:30px"></th></tr></thead><tbody id="alr"></tbody></table></div>
    <div class="row" style="margin-top:8px;gap:6px"><button type="button" class="btn sm o" id="aladd">${ico('plus')}Satır Ekle</button><button type="button" class="btn sm o" id="aleq">Eşit Dağıt</button><span class="sp"></span><b id="altot" class="altot"></b></div>
    <div class="form-actions">${o.clearLabel ? `<button type="button" class="btn ghost" id="alclr">${o.clearLabel}</button><span class="sp"></span>` : ''}<button type="button" class="btn o" data-close>Vazgeç</button><button class="btn" type="submit">${ico('check')}Kaydet</button></div>`, 860);
  const tot = () => { const t = Math.round(rows.reduce((a, r) => a + r.p, 0) * 100) / 100; const el = $('#altot', f); el.textContent = `Toplam: %${t.toLocaleString('tr-TR')}`; el.classList.toggle('bad', Math.abs(t - 100) > 0.01); };
  const draw = () => {
    $('#alr', f).innerHTML = rows.map((r, i) => { const pjs = r.cc ? ccProjects(r.cc) : []; return `<tr data-i="${i}"><td><select class="alc"><option value="">— Masraf yeri seçin</option>${ccOptions(r.cc, r.cc)}</select></td><td><select class="alpj" ${r.cc && pjs.length ? '' : 'disabled'}><option value="">${!r.cc ? '— Önce masraf yeri' : pjs.length ? '— PYI seçilmedi' : 'Bu masraf yerine bağlı PYI yok'}</option>${pjs.map((pj) => `<option value="${pj.id}" ${pj.id === r.pj ? 'selected' : ''}>${esc(pj.code)} · ${esc(pj.name)}</option>`).join('')}</select></td><td><input class="alp" type="number" step="0.01" min="0" max="100" value="${r.p}"></td>${o.amount ? `<td class="alm r">${money(Math.round(o.amount * r.p / 100))}</td>` : ''}<td>${rows.length > 1 ? `<a class="alx" title="Kaldır">${ico('x')}</a>` : ''}</td></tr>`; }).join('');
    tot();
    $$('#alr tr', f).forEach((tr) => {
      const i = +tr.dataset.i;
      $('.alc', tr).onchange = (e) => { rows[i].cc = e.target.value; const pjs = rows[i].cc ? ccProjects(rows[i].cc) : []; rows[i].pj = pjs.length === 1 ? pjs[0].id : ''; draw(); };
      $('.alpj', tr).onchange = (e) => { rows[i].pj = e.target.value; };
      $('.alp', tr).oninput = (e) => { rows[i].p = Number(e.target.value) || 0; if (o.amount) $('.alm', tr).textContent = money(Math.round(o.amount * rows[i].p / 100)); tot(); };
      $('.alx', tr) && ($('.alx', tr).onclick = () => { rows.splice(i, 1); draw(); });
    });
  };
  $('#aladd', f).onclick = () => { const left = Math.max(0, Math.round((100 - rows.reduce((a, r) => a + r.p, 0)) * 100) / 100); rows.push({ cc: '', pj: '', p: left }); draw(); };
  $('#aleq', f).onclick = () => { const n = rows.length, b = Math.floor(10000 / n) / 100; rows.forEach((r, i) => (r.p = i === n - 1 ? Math.round((100 - b * (n - 1)) * 100) / 100 : b)); draw(); };
  const save = async (list) => {
    const { error } = await sb.rpc('set_cost_allocation', { p_target: o.target, p_target_id: o.id, p_rows: list });
    if (error) return toast(trErr(error), true);
    toast(list.length ? 'Masraf merkezi dağılımı kaydedildi.' : 'Özel dağılım kaldırıldı.'); close(); o.after && o.after();
  };
  $('#alclr', f) && ($('#alclr', f).onclick = () => { if (confirm(o.clearConfirm || 'Dağılım kaldırılsın mı?')) save([]); });
  f.onsubmit = (e) => {
    e.preventDefault();
    if (rows.some((r) => !r.cc)) return toast('Her satırda masraf yeri seçin.', true);
    if (new Set(rows.map((r) => r.cc + '|' + r.pj)).size !== rows.length) return toast('Aynı masraf yeri ve PYI iki kez seçilmiş.', true);
    if (rows.some((r) => !(r.p > 0))) return toast('Oranlar 0’dan büyük olmalı.', true);
    const t = rows.reduce((a, r) => a + r.p, 0);
    if (Math.abs(t - 100) > 0.01) return toast(`Oranların toplamı %100 olmalı (şu an %${(Math.round(t * 100) / 100).toLocaleString('tr-TR')}).`, true);
    save(rows.map((r) => ({ cost_center_id: r.cc, cost_project_id: r.pj || null, percent: r.p })));
  };
  draw();
}
// kalem / ürün / cihaz için özel dağılım penceresi
async function overrideAlloc(kind, id, title, amount, inheritedParts, after) {
  const { data } = await sb.from('cost_allocations').select('*').eq('target', kind).eq('target_id', id);
  const own = data || [];
  allocForm({ target: kind, id, title, amount, rows: own, inherited: (inheritedParts || []).filter((r) => r.cost_center_id).map((r) => ({ cost_center_id: r.cost_center_id, cost_project_id: r.cost_project_id, percent: r.percent })),
    note: own.length ? 'Bu kaleme özel bir dağılım tanımlı.' : 'Şu an bağlı olduğu kaydın dağılımını kullanıyor. Burada değiştirirseniz yalnızca bu kalem için özel dağılım oluşur.',
    clearLabel: own.length ? 'Özel dağılımı kaldır' : '', clearConfirm: 'Özel dağılım kaldırılsın mı? Kalem, bağlı olduğu kaydın dağılımını kullanır.', after });
}

// kayıt detayındaki “Maliyet ve Masraf Merkezi” kartı
// sanal merkeze atanan bedelin raporlarda nereye dağıldığını göster
const virtHint = (id) => { const c = ccById(id); if (!c?.is_virtual) return ''; const k = ccDistOf(id), t = k.reduce((a, x) => a + Number(x.weight), 0);
  return `<br><small class="muted vhint"><span class="tag vtag">Sanal</span> ${k.length && t ? 'Raporlarda dağıtılır: ' + k.slice(0, 4).map((x) => `${esc(ccById(x.receiver_id)?.code || '?')} %${(Math.round((x.weight / t) * 1000) / 10).toLocaleString('tr-TR')}`).join(', ') + (k.length > 4 ? ` +${k.length - 4} merkez` : '') : 'Dağıtım anahtarı tanımlı değil'}</small>`; };
// ---------------------------------------------------------------- PROJE KARTI (ekip ve roller)
const TROLE = {
  sponsor: ['Sponsor', 'Projeyi destekleyen ve kaynağını onaylayan üst yönetici'],
  sahip: ['Proje Sahibi', 'İş tarafında projeden sorumlu, kabulü veren kişi'],
  yonetici: ['Proje Yöneticisi', 'Planlama, takip ve koordinasyon'],
  teknik: ['Teknik Lider', 'Teknik çözüm ve mimari'],
  is_birimi: ['İş Birimi Temsilcisi', 'Kullanıcı birimin temsilcisi, gereksinim ve test'],
  uye: ['Ekip Üyesi', 'Projede görev alan kişi'],
  tedarikci: ['Tedarikçi / Danışman', 'Dış firma çalışanı'],
  paydas: ['Bilgilendirilecek Paydaş', 'Gelişmelerden haberdar edilecek kişi'],
};
const TKEY = ['sponsor', 'sahip', 'yonetici'];
async function teamCard(box, w, edit) {
  if (!box) return;
  const { data, error } = await sb.from('project_team').select('*').eq('work_item_id', w.id).order('sort').order('created_at');
  if (!box.isConnected) return;
  if (error) { box.innerHTML = `<div class="ch">${ico('users')}Proje Kartı</div><div class="muted">${esc(trErr(error))}</div>`; return; }
  const T = data || [], can = edit || isManager();
  const reload = () => { teamCard(box, w, edit); loadItems().catch(() => {}); };
  const who = (t) => t.user_id ? `<span class="av s">${esc(initials(pname(t.user_id)))}</span><span><b>${esc(pname(t.user_id))}</b>${t.responsibility ? `<small>${esc(t.responsibility)}</small>` : ''}</span>`
    : `<span class="av s ext">${esc(initials(t.ext_name))}</span><span><b>${esc(t.ext_name)}</b>${t.ext_org ? ` <em>${esc(t.ext_org)}</em>` : ''}${t.responsibility || t.ext_contact ? `<small>${esc([t.responsibility, t.ext_contact].filter(Boolean).join(' · '))}</small>` : ''}</span>`;
  const roles = Object.keys(TROLE).filter((r) => TKEY.includes(r) || T.some((t) => t.role === r));
  const miss = TKEY.filter((r) => !T.some((t) => t.role === r));
  box.innerHTML = `<div class="ch">${ico('users')}Proje Kartı <span class="muted" style="font-weight:500;font-size:12px">${T.length ? T.length + ' kişi' : 'ekip tanımlanmadı'}</span><span class="sp"></span>${can ? `<button class="btn sm" id="tmadd">${ico('plus')}Kişi Ekle</button>` : ''}</div>
    <div class="pkf"><div><small>Kayıt Sorumlusu</small><b>${esc(pname(w.owner_id))}</b></div><div><small>Başlangıç → Bitiş</small><b>${startH(w)} → ${w.due_date ? fD(w.due_date) : w.est_due_date ? dueH(w) + ' <small class="muted">tahmini</small>' : '<span class="muted">belirlenmedi</span>'}</b></div>${isSirket() ? '' : `<div><small>Bütçe</small><b>${Number(w.budget_try) > 0 ? money(Number(w.budget_try)) : '<span class="muted">girilmedi</span>'}</b></div>`}<div><small>Öncelik / Durum</small><b>${esc(PRIO[w.priority] || '')} · ${esc(STATUS[w.status] || '')}</b></div></div>
    <div class="tmg">${roles.map((r) => { const L = T.filter((t) => t.role === r); return `<div class="tmr"><div class="tml">${TROLE[r][0]}</div><div class="tmp">${L.map((t) => `<${can ? `a data-tm="${t.id}" title="Düzenle"` : 'span'} class="tmc">${who(t)}</${can ? 'a' : 'span'}>`).join('') || `<span class="muted">Belirlenmedi${can ? ` · <a data-tmr="${r}">ekle</a>` : ''}</span>`}</div></div>`; }).join('')}</div>
    ${miss.length && can ? `<p class="muted" style="font-size:11.5px;margin:8px 0 0">${miss.map((r) => TROLE[r][0]).join(', ')} henüz belirlenmedi. Proje yöneticisi, sahibi, teknik lider ve ekip üyeleri bu kaydı düzenleyebilir; sponsor ve paydaşlar yalnız görür.</p>` : ''}`;
  if (!can) return;
  $('#tmadd', box).onclick = () => teamForm(w, {}, reload);
  $$('[data-tmr]', box).forEach((a) => (a.onclick = () => teamForm(w, { role: a.dataset.tmr }, reload)));
  $$('[data-tm]', box).forEach((a) => (a.onclick = () => teamForm(w, T.find((t) => t.id === a.dataset.tm), reload)));
}
function teamForm(w, t, after) {
  const ed = !!t.id, ext = ed ? !t.user_id : false;
  const people = S.profiles.filter((p) => p.is_active || p.id === t.user_id).sort((a, b) => (a.full_name || '').localeCompare(b.full_name || '', 'tr'));
  const { f, close } = modal(`${mHead('users', ed ? 'Ekip Üyesini Düzenle' : 'Proje Ekibine Kişi Ekle')}
    <p class="muted" style="margin:0 0 10px;font-size:12.5px"><span class="code">${esc(rc(w))}</span> · ${esc(w.title)}</p>
    <div class="grid2">
      <div class="fld full"><label>Rol *</label><select name="role">${Object.entries(TROLE).map(([k, v]) => `<option value="${k}" ${k === (t.role || 'uye') ? 'selected' : ''}>${v[0]} — ${v[1]}</option>`).join('')}</select></div>
      <div class="fld full"><div class="seg" id="tmk"><a data-k="0" class="${ext ? '' : 'on'}">Sistem kullanıcısı</a><a data-k="1" class="${ext ? 'on' : ''}">Sistemde olmayan kişi</a></div></div>
      <div class="fld full tmu" ${ext ? 'style="display:none"' : ''}><label>Kişi *</label><select name="user_id"><option value="">— Seçiniz</option>${people.map((p) => `<option value="${p.id}" ${p.id === t.user_id ? 'selected' : ''}>${esc(p.full_name || p.email)}</option>`).join('')}</select></div>
      <div class="fld tme" ${ext ? '' : 'style="display:none"'}><label>Ad Soyad *</label><input name="ext_name" value="${esc(t.ext_name || '')}" placeholder="Ör. Ahmet Yılmaz"></div>
      <div class="fld tme" ${ext ? '' : 'style="display:none"'}><label>Kurum / Birim</label><input name="ext_org" value="${esc(t.ext_org || '')}" placeholder="Ör. Genel Müdürlük, AXATA"></div>
      <div class="fld full tme" ${ext ? '' : 'style="display:none"'}><label>İletişim</label><input name="ext_contact" value="${esc(t.ext_contact || '')}" placeholder="E-posta veya telefon"></div>
      <div class="fld full"><label>Sorumluluğu</label><input name="responsibility" value="${esc(t.responsibility || '')}" placeholder="Ör. Depo süreçleri ve kullanıcı kabul testi"></div>
    </div>
    <div class="form-actions">${ed ? `<button type="button" class="btn ghost" id="tmdel">${ico('x')}Ekipten Çıkar</button>` : ''}<span class="sp"></span><button type="button" class="btn o" data-close>Vazgeç</button><button class="btn" type="submit">${ico('check')}Kaydet</button></div>`, 620);
  let isExt = ext;
  $$('#tmk a', f).forEach((a) => (a.onclick = () => { isExt = a.dataset.k === '1'; $$('#tmk a', f).forEach((x) => x.classList.toggle('on', x === a)); $$('.tmu', f).forEach((x) => (x.style.display = isExt ? 'none' : '')); $$('.tme', f).forEach((x) => (x.style.display = isExt ? '' : 'none')); }));
  f.onsubmit = async (e) => {
    e.preventDefault();
    const v = (n) => ($(`[name=${n}]`, f).value || '').trim() || null;
    const row = { role: v('role'), responsibility: v('responsibility'), user_id: isExt ? null : v('user_id'), ext_name: isExt ? v('ext_name') : null, ext_org: isExt ? v('ext_org') : null, ext_contact: isExt ? v('ext_contact') : null };
    if (!isExt && !row.user_id) return toast('Kişi seçin.', true);
    if (isExt && !row.ext_name) return toast('Ad soyad girin.', true);
    const q = ed ? sb.from('project_team').update(row).eq('id', t.id) : sb.from('project_team').insert({ ...row, work_item_id: w.id });
    const { error } = await q;
    if (error) return toast(/project_team_user_role/.test(error.message) ? 'Bu kişi bu rolle zaten ekipte.' : trErr(error), true);
    toast(ed ? 'Ekip bilgisi güncellendi.' : `${row.user_id ? pname(row.user_id) : row.ext_name} ekibe eklendi.`); close(); after && after();
  };
  $('#tmdel', f) && ($('#tmdel', f).onclick = async () => {
    if (!confirm('Bu kişi proje ekibinden çıkarılsın mı?')) return;
    const { error } = await sb.from('project_team').delete().eq('id', t.id);
    if (error) return toast(trErr(error), true);
    toast('Ekipten çıkarıldı.'); close(); after && after();
  });
}

function budgetForm(w, after) {
  const { f, close } = modal(`${mHead('money', 'Proje Bütçesi')}
    <p class="muted" style="margin:0 0 10px;font-size:12.5px"><span class="code">${esc(rc(w))}</span> · ${esc(w.title)}</p>
    <div class="fld"><label>Toplam bütçe (TL)</label><input name="amt" type="number" step="0.01" min="0" value="${Number(w.budget_try) > 0 ? Number(w.budget_try) : ''}" placeholder="Ör. 5000000"></div>
    <p class="muted" style="font-size:12px">Alt kayıtlar (talepler, satın almalar), bağlı ürün/lisanslar, cihazlar ve IT faturasından gelen gerçekleşen tutarlar bu bütçeyle karşılaştırılır. Boş bırakırsanız bütçe kaldırılır.</p>
    <div class="form-actions"><span class="sp"></span><button type="button" class="btn o" data-close>Vazgeç</button><button class="btn" type="submit">${ico('check')}Kaydet</button></div>`, 460);
  f.onsubmit = async (e) => {
    e.preventDefault();
    const v = $('[name=amt]', f).value.trim(), n = v === '' ? null : Number(v);
    if (n != null && !(n >= 0)) return toast('Geçerli bir tutar girin.', true);
    const { data, error } = await sb.rpc('set_project_budget', { p_id: w.id, p_amount: n });
    if (error) return toast(trErr(error), true);
    w.budget_try = data; const it = itemById(w.id); if (it) it.budget_try = data;
    toast(data ? `Bütçe ${money(Number(data))} olarak kaydedildi.` : 'Bütçe kaldırıldı.'); close(); after && after();
  };
}
async function costCard(box, w, edit) {
  if (!S.ccReady) await loadCC();
  const ids = subtreeIds(w.id);
  const [al, rows] = await Promise.all([itemAlloc(w), loadCost((q) => q.in('item_id', ids), 'raw').catch(() => null)]);
  if (!box.isConnected) return;
  if (rows === null) { box.innerHTML = '<div class="ch">' + ico('money') + 'Maliyet ve Masraf Merkezi</div><div class="muted">Maliyet bilgisi yüklenemedi.</div>'; return; }
  const can = edit || isManager();
  const own = al.from && al.from.id === w.id;
  const reload = () => costCard(box, w, edit);
  const par = itemById(w.parent_id);
  const pal = own && par ? await itemAlloc(par).catch(() => ({ rows: [] })) : { rows: [] };
  // kayıtta dağılım yoksa: kendisine ya da üst kayıtlarına bağlı ürün/lisansta tanımlı dağılım var mı?
  let sug = null;
  if (!al.rows.length) {
    const chain = []; let x = w; while (x && chain.length < 20) { chain.push(x); x = itemById(x.parent_id); }
    const { data: prods } = await sb.from('vendor_products').select('id,name,work_item_id').in('work_item_id', chain.map((c) => c.id));
    if ((prods || []).length) {
      const { data: pa } = await sb.from('cost_allocations').select('target_id,cost_center_id,cost_project_id,percent').eq('target', 'urun').in('target_id', prods.map((p) => p.id));
      for (const c of chain) { const pr = prods.find((p) => p.work_item_id === c.id && (pa || []).some((a) => a.target_id === p.id)); if (pr) { sug = { to: c, prod: pr, rows: pa.filter((a) => a.target_id === pr.id) }; break; } }
    }
  }
  if (!box.isConnected) return;
  const alH = al.rows.length
    ? `<table class="ctab"><tbody>${[...al.rows].sort((a, b) => b.percent - a.percent).map((r) => `<tr><td>${allocTxt(r)}${virtHint(r.cost_center_id)}</td><td class="r"><b>%${Number(r.percent).toLocaleString('tr-TR')}</b></td></tr>`).join('')}</tbody></table>
       <small class="muted">${own ? 'Bu kayda tanımlı.' : `Üst kayıttan devralındı: <a class="code" href="#/kayit/${al.from.item_no}">${rc(al.from)}</a> ${esc(al.from.title)}`}${ids.length > 1 ? ' Kendi dağılımı olmayan alt kayıtlar da bunu kullanır.' : ''}</small>`
    : sug ? `<div class="ccwarn sugw">${ico('warn')}<span>${sug.to.id === w.id ? 'Bu kayıtta' : `Bağlı olduğu <a class="code" href="#/kayit/${sug.to.item_no}">${rc(sug.to)}</a> kaydında`} masraf yeri tanımlı değil; ancak bağlı <b>${esc(sug.prod.name)}</b> ürününde/lisansında dağılım var: ${[...sug.rows].sort((a, b) => b.percent - a.percent).map((r) => `${allocTxt(r, true)} %${Number(r.percent).toLocaleString('tr-TR')}`).join(', ')}.
        ${isManager() || canEdit(sug.to) ? `<br><button type="button" class="btn sm" id="ccsug" style="margin-top:8px">${ico('check')}Bu dağılımı ${esc(rc(sug.to))} ${sug.to.id === w.id ? 'kaydına' : 'kaydına uygula (alt kayıtlar da kullanır)'}${sug.to.id === w.id ? ' uygula' : ''}</button>` : ''}</span></div>`
    : par ? `<div class="ccwarn">${ico('warn')}<span>Bağlı olduğu <a class="code" href="#/kayit/${par.item_no}">${rc(par)}</a> kaydında masraf yeri tanımlı değil. Projeye tanımladığınızda bu kayıt otomatik onu kullanır.</span></div>`
    : `<div class="ccwarn">${ico('warn')}<span>Masraf yeri tanımlanmamış. Bu kayda bağlı bedeller raporlarda “Tanımsız” görünür.</span></div>`;
  const cats = Object.keys(CCAT).map((k) => [k, sumPh(rows.filter((r) => r.category === k))]).filter(([, s]) => s.planlanan || s.gerceklesen || s.yillik);
  const tot = sumPh(rows);
  const byCC = {}; rows.forEach((r) => (byCC[r.cost_center_id || '-'] ||= []).push(r));
  const ccKeys = Object.keys(byCC).sort((a, b) => (a === '-') - (b === '-') || ccL(a).localeCompare(ccL(b), 'tr'));
  const srcs = {}; rows.forEach((r) => (srcs[r.kind + r.source_id + r.phase] ||= { ...r, parts: [] }).parts.push(r));
  const list = Object.values(srcs).sort((a, b) => (a.item_id === w.id ? 0 : 1) - (b.item_id === w.id ? 0 : 1) || String(a.cost_date || '').localeCompare(String(b.cost_date || '')));
  box.innerHTML = `<div class="ch">${ico('money')}Maliyet ve Masraf Merkezi${ids.length > 1 ? ' <span class="muted" style="font-weight:500;font-size:12px">· bu kayıt ve alt kayıtları</span>' : ''}<span class="sp"></span><a class="btn sm o" href="#/maliyetler">${ico('chart')}Maliyet Raporu</a></div>
    ${w.item_type === 'proje' ? `<div class="budw">${budBar(w, tot, { empty: `<div class="ccwarn" style="margin-bottom:12px">${ico('money')}<span>Proje bütçesi girilmemiş. Bütçe girildiğinde harcanan tutar (alt kayıtlar, ürünler, cihazlar ve IT faturası dahil) bütçeyle karşılaştırılır; %80'i geçince ve aşılınca uyarı verilir.</span></div>` })}${can ? `<button type="button" class="btn sm o budbtn" id="budEd">${ico('money')}${Number(w.budget_try) > 0 ? 'Bütçeyi Düzenle' : 'Bütçe Gir'}</button>` : ''}</div>` : ''}
    <div class="cgrid">
      <div><div class="csub">Masraf Yeri / PYI Dağılımı ${can && own && pal.rows.length ? `<button type="button" class="btn sm o" id="ccpar" title="Bu kaydın özel dağılımını kaldırır; ${rc(pal.from)} dağılımı kullanılır">${ico('folder')}Projeden al</button>` : ''}${can ? `<button type="button" class="btn sm o" id="cced">${ico('edit')}${own ? 'Düzenle' : par && al.rows.length ? 'Farklı dağılım tanımla' : 'Dağılım Tanımla'}</button>` : ''}</div>${alH}</div>
      <div><div class="csub">Maliyet Özeti</div>${rows.length ? `<table class="ctab"><thead><tr><th>Kategori</th>${phHead}</tr></thead><tbody>${cats.map(([k, s]) => `<tr><td>${CCAT[k]}</td>${phCells(s)}</tr>`).join('')}</tbody><tfoot><tr><td><b>Toplam</b></td><td class="r"><b>${mny(tot.planlanan)}</b></td><td class="r"><b>${mny(tot.gerceklesen)}</b></td><td class="r"><b>${mny(tot.yillik)}</b></td></tr></tfoot></table>` : '<div class="muted">Henüz bedel girilmemiş.</div>'}</div>
    </div>
    ${rows.length ? `<div class="csub" style="margin-top:16px">Masraf Yerine Göre</div>
    <div class="tw"><table class="ctab"><thead><tr><th>Masraf Yeri</th>${phHead}</tr></thead><tbody>${ccKeys.map((k) => `<tr class="${k === '-' ? 'ccund' : ''}"><td>${esc(ccL(k === '-' ? null : k))}</td>${phCells(sumPh(byCC[k]))}</tr>`).join('')}</tbody></table></div>
    <div class="csub" style="margin-top:16px">Bedel Kalemleri</div>
    <div class="tw"><table class="ctab"><thead><tr>${ids.length > 1 ? '<th>Kayıt</th>' : ''}<th>Kalem</th><th>Kategori</th><th>Aşama</th><th class="r">Tutar</th><th>Dağılım</th><th></th></tr></thead><tbody>${list.map((r) => {
      const it = itemById(r.item_id), ed = ['kalem', 'urun', 'cihaz'].includes(r.kind) && (isManager() || (it && canEdit(it)));
      const dist = r.parts.filter((p) => p.cost_center_id).map((p) => `${allocTxt(p, true)} %${Number(p.percent).toLocaleString('tr-TR')}`).join(', ');
      return `<tr>${ids.length > 1 ? `<td>${it ? `<a class="code" href="#/kayit/${it.item_no}">${rc(it)}</a>` : '—'}</td>` : ''}<td>${esc(r.label)}</td><td>${CCAT[r.category]}</td><td>${CPH[r.phase]}</td><td class="r nw">${mny(Number(r.amount_try))}</td><td>${dist ? `${dist}<br><small class="muted">${ASRC[r.allocation_source] || ''}</small>` : '<span class="ccund-t">Tanımsız</span>'}</td><td>${ed ? `<button type="button" class="iconbtn" data-ov="${r.kind}|${r.source_id}" title="Bu kalem için farklı dağılım">${ico('money')}</button>` : ''}</td></tr>`;
    }).join('')}</tbody></table></div>` : ''}`;
  $('#budEd', box) && ($('#budEd', box).onclick = () => budgetForm(w, () => { reload(); const tc = $('#teamc'); if (tc) teamCard(tc, w, edit); }));
  $('#cced', box) && ($('#cced', box).onclick = () => allocForm({ target: 'kayit', id: w.id, title: `${rc(w)} · ${w.title}`, amount: null, rows: own ? al.rows : [], inherited: own ? [] : al.rows,
    note: own ? '' : al.from ? `Şu an üst kayıttan (${rc(al.from)}) devralınıyor. Kaydederseniz bu kayda özel dağılım oluşur.` : 'Bu kayıt ve kendi dağılımı olmayan alt kayıtları bu dağılımı kullanır.',
    clearLabel: own ? (w.parent_id ? 'Kaldır (üst kayıttan devral)' : 'Dağılımı kaldır') : '', clearConfirm: 'Bu kaydın masraf merkezi dağılımı kaldırılsın mı?', after: reload }));
  $('#ccsug', box) && ($('#ccsug', box).onclick = async (e) => {
    e.currentTarget.disabled = true;
    const { error } = await sb.rpc('set_cost_allocation', { p_target: 'kayit', p_target_id: sug.to.id, p_rows: sug.rows.map((r) => ({ cost_center_id: r.cost_center_id, cost_project_id: r.cost_project_id, percent: Number(r.percent) })) });
    if (error) { e.currentTarget.disabled = false; return toast(trErr(error), true); }
    toast(`${rc(sug.to)} kaydına ${sug.prod.name} dağılımı uygulandı.`); reload();
  });
  $('#ccpar', box) && ($('#ccpar', box).onclick = async () => {
    const { error } = await sb.rpc('set_cost_allocation', { p_target: 'kayit', p_target_id: w.id, p_rows: [] });
    if (error) return toast(trErr(error), true);
    toast(`Masraf yeri artık ${rc(pal.from)} kaydından alınıyor.`); reload();
  });
  $$('[data-ov]', box).forEach((b) => (b.onclick = () => { const [k, id] = b.dataset.ov.split('|'); const r = list.find((x) => x.kind === k && x.source_id === id); overrideAlloc(k, id, r.label, Number(r.amount_try), r.allocation_source === 'ozel' ? [] : r.parts, reload); }));
}

// ---- MASRAF MERKEZLERİ SAYFASI (masraf yeri + PYI proje yapısı)
function ccForm(c = {}, after) {
  if (!isManager()) return toast('Masraf yerlerini yönetici veya birim müdürü düzenleyebilir.', true);
  const ed = !!c.id;
  let links = ed ? [...(S.ccMap?.[c.id] || [])] : [];
  const { f, close } = modal(`${mHead(ed ? 'edit' : 'plus', ed ? 'Masraf Yerini Düzenle' : 'Yeni Masraf Yeri')}
    <div class="grid2">
      ${fIn('code', 'Masraf Yeri Kodu', c.code, { req: true, ph: 'Ör. 5090010001' })}
      ${fIn('name', 'Masraf Yeri Tanımı', c.name, { req: true, ph: 'Ör. GENEL MÜDÜRLÜK' })}
      ${fIn('fin_center_code', 'Mali Merkez', c.fin_center_code, { ph: 'Kod' })}
      ${fIn('fin_center_name', 'Mali Merkez Tanımı', c.fin_center_name)}
      ${fIn('profit_center_code', 'Kâr Merkezi', c.profit_center_code, { ph: 'Kod' })}
      ${fIn('profit_center_name', 'Kâr Merkezi Tanımı', c.profit_center_name)}
      ${fIn('umbrella_code', 'Ana Çatı', c.umbrella_code, { ph: 'Ör. KZY.24.011' })}
      ${fIn('umbrella_name', 'Ana Çatı Tanımı', c.umbrella_name)}
      ${fIn('gl_account', 'Kebir Hesap', c.gl_account, { ph: 'Ör. 740' })}
      ${ed ? fSel('is_active', 'Durum', { true: 'Aktif', false: 'Pasif (yeni dağılımlarda seçilemez)' }, String(c.is_active !== false)) : '<div></div>'}
      <div class="fld full"><label>Bağlı PYI Projeleri</label><div id="cclk" class="cclk"></div>
        <select id="ccadd" style="margin-top:6px"><option value="">＋ PYI proje bağla…</option></select></div>
      ${fTa('notes', 'Not', c.notes)}
      <div class="fld full vcc"><label class="chk"><input type="checkbox" id="ccv" ${c.is_virtual ? 'checked' : ''}>Sanal masraf merkezi (ortak kullanım)</label>
        <p class="muted vccd">Bu merkeze bağlanan talep, lisans ve cihaz bedelleri raporlarda aşağıdaki dağıtım anahtarına göre alıcı masraf merkezlerine dağıtılır.</p><div id="ccvb"></div></div>
    </div>
    <div class="form-actions">${ed ? `<button type="button" class="btn ghost" id="ccdel">${ico('x')}Sil</button><span class="sp"></span>` : ''}<button type="button" class="btn o" data-close>Vazgeç</button><button class="btn" type="submit">${ico('check')}Kaydet</button></div>`, 720);
  const drawLinks = () => {
    $('#cclk', f).innerHTML = links.length ? links.map((id) => `<span class="chip">${esc(cpL(id))}<a data-rm="${id}" title="Bağlantıyı kaldır">${ico('x')}</a></span>`).join('') : '<span class="muted" style="font-size:12.5px">Bağlı PYI yok. Dağıtımda bu masraf yeri PYI’sız seçilir.</span>';
    $('#ccadd', f).innerHTML = '<option value="">＋ PYI proje bağla…</option>' + (S.cps || []).filter((p) => !links.includes(p.id)).map((p) => `<option value="${p.id}">${esc(p.code)} · ${esc(p.name)}</option>`).join('');
    $$('[data-rm]', f).forEach((a) => (a.onclick = () => { links = links.filter((x) => x !== a.dataset.rm); drawLinks(); }));
  };
  $('#ccadd', f).onchange = (e) => { if (e.target.value) { links.push(e.target.value); drawLinks(); } };
  drawLinks();
  // ---- sanal merkez dağıtım anahtarı
  let dist = ed ? ccDistOf(c.id).map((d) => ({ receiver_id: d.receiver_id, weight: Number(d.weight), src: d.src || 'elle' })) : [];
  let groups = ed ? (S.ccDistGrp || []).filter((g) => g.sender_id === c.id).map((g) => ({ t: g.grp_type, c: g.grp_code })) : [];
  let basis = c.dist_basis || 'yuzde', vgt = 'fc';
  const VGRP = { fc: ['Mali Merkez', 'fin_center_code', 'fin_center_name'], pc: ['Kâr Merkezi', 'profit_center_code', 'profit_center_name'], uc: ['Ana Çatı', 'umbrella_code', 'umbrella_name'] };
  const vgOpts = () => { const [, k, n] = VGRP[vgt]; const g = {}; (S.ccs || []).filter((x) => x.id !== c.id && !x.is_virtual && x.is_active !== false && x[k]).forEach((x) => { (g[x[k]] ||= { n: x[n] || '', c: 0 }).c++; }); return Object.keys(g).sort((a, b) => a.localeCompare(b, 'tr', { numeric: true })).map((code) => `<option value="${esc(code)}">${esc(code)} · ${esc(g[code].n)} (${g[code].c} masraf yeri)</option>`).join(''); };
  const recvOk = (x) => x.id !== c.id && !x.is_virtual && x.is_active !== false;
  const pctCells = () => {
    const tot = dist.reduce((a, d) => a + (Number(d.weight) > 0 ? Number(d.weight) : 0), 0);
    $$('[data-pc]', f).forEach((td) => { const w = Number(dist[+td.dataset.pc]?.weight) || 0; td.textContent = tot ? '%' + (Math.round((w / tot) * 10000) / 100).toLocaleString('tr-TR') : '—'; });
    const ft = $('#vtot', f); if (!ft) return;
    ft.innerHTML = `Toplam: <b>${tot.toLocaleString('tr-TR')}</b> ${DBASIS_S[basis]}${basis === 'yuzde' && tot && Math.abs(tot - 100) > 0.001 ? ' <span class="late">· toplam 100 değil, oranlar toplama göre ölçeklenir</span>' : ''}`;
  };
  const drawV = () => {
    const on = $('#ccv', f).checked, box = $('#ccvb', f);
    if (!on) { box.innerHTML = ''; return; }
    const ccOpt = (sel) => (S.ccs || []).filter((x) => x.id === sel || (recvOk(x) && !dist.some((d) => d.receiver_id === x.id))).map((x) => `<option value="${x.id}" ${x.id === sel ? 'selected' : ''}>${esc(ccName(x))}${x.is_active === false ? ' (pasif)' : ''}</option>`).join('');
    box.innerHTML = `<div class="vrow"><label>Dağıtım esası</label><select id="vbas">${opts(DBASIS, basis)}</select>
        ${basis === 'kisi' ? `<button type="button" class="btn sm o" id="vhc">${ico('users')}IT kişi listesinden getir</button>` : ''}<button type="button" class="btn sm o" id="veq">Eşit dağıt</button></div>
      <div class="vrow vgrp"><label>Toplu ekle</label><select id="vgt">${Object.entries(VGRP).map(([k, v]) => `<option value="${k}" ${k === vgt ? 'selected' : ''}>${v[0]}</option>`).join('')}</select>
        <select id="vgv"><option value="">Seçin…</option>${vgOpts()}</select><button type="button" class="btn sm" id="vga">${ico('plus')}Bağlı masraf yerlerini ekle</button>
        <label class="chk vlive"><input type="checkbox" id="vglive" checked>Canlı bağlantı: bu gruba sonradan eklenen masraf yerleri de otomatik alıcı olsun</label></div>
      ${groups.length ? `<div class="vgl">${groups.map((g, i) => { const [l, k, n] = VGRP[g.t]; const nm = (S.ccs || []).find((x) => x[k] === g.c)?.[n] || ''; const cnt = (S.ccs || []).filter((x) => x[k] === g.c && x.id !== c.id && !x.is_virtual && x.is_active !== false).length; return `<span class="chip" title="Bu gruba eklenen/çıkarılan masraf yerleri alıcı listesine otomatik yansır">${ico('right')}${l}: <b>${esc(g.c)}</b> ${esc(nm)} · ${cnt} masraf yeri<a data-gdel="${i}" title="Canlı bağlantıyı kaldır (mevcut alıcılar listede kalır)">${ico('x')}</a></span>`; }).join('')}</div>` : ''}
      <table class="ctab vtab"><thead><tr><th>Alıcı masraf yeri</th><th class="r">${DBASIS[basis]}</th><th class="r">Pay</th><th></th></tr></thead><tbody>
      ${dist.map((d, i) => `<tr><td><select data-rv="${i}"><option value="">Seçin…</option>${ccOpt(d.receiver_id)}</select></td><td class="r"><input type="number" min="0" step="any" data-wt="${i}" value="${d.weight ?? ''}"></td><td class="r nw" data-pc="${i}"></td><td><a class="vrm" data-vrm="${i}" title="Kaldır">${ico('x')}</a></td></tr>`).join('') || '<tr><td colspan="4" class="muted">Henüz alıcı yok. Paylaşan masraf yerlerini ekleyin (ör. Ticari Operasyonlar, Afet ve İnsani Yardım).</td></tr>'}
      </tbody></table>
      <div class="vrow"><button type="button" class="btn sm o" id="vadd">${ico('plus')}Alıcı ekle</button><span class="sp"></span><small class="muted" id="vtot"></small></div>`;
    $('#vbas', f).onchange = (e) => { basis = e.target.value; drawV(); };
    $('#vadd', f).onclick = () => { dist.push({ receiver_id: '', weight: basis === 'yuzde' ? null : 1 }); drawV(); };
    $('#vgt', f).onchange = (e) => { vgt = e.target.value; drawV(); };
    $('#vga', f).onclick = () => {
      const val = $('#vgv', f).value; if (!val) return toast(`Bir ${VGRP[vgt][0].toLocaleLowerCase('tr-TR')} seçin.`, true);
      const live = $('#vglive', f).checked, linked = groups.some((g) => g.t === vgt && g.c === val);
      if (live && !linked) groups.push({ t: vgt, c: val });
      const mem = (S.ccs || []).filter((x) => recvOk(x) && (x[VGRP[vgt][1]] || '') === val);
      if (live) dist.forEach((d) => { if (mem.some((x) => x.id === d.receiver_id)) d.src = 'grup'; });
      const add = mem.filter((x) => !dist.some((d) => d.receiver_id === x.id));
      if (!add.length) { if (live && !linked) { toast('Canlı bağlantı kuruldu; gruptaki masraf yerleri zaten listedeydi.'); return drawV(); } return toast('Bu gruptaki masraf yerleri zaten listede (veya eklenebilecek aktif masraf yeri yok).', true); }
      dist = dist.filter((d) => d.receiver_id);
      add.forEach((x) => dist.push({ receiver_id: x.id, weight: null, src: live ? 'grup' : 'elle' }));
      if (basis === 'yuzde') { const n = dist.length, e = Math.floor(10000 / n) / 100; dist.forEach((d, i) => (d.weight = i === n - 1 ? Math.round((100 - e * (n - 1)) * 100) / 100 : e)); }
      else dist.forEach((d) => { if (d.weight == null) d.weight = 1; });
      toast(`${add.length} masraf yeri eklendi.${basis === 'yuzde' ? ' Oranlar eşit dağıtıldı; isterseniz değiştirin.' : basis === 'kisi' ? ' “IT kişi listesinden getir” ile kişi sayılarını doldurabilirsiniz.' : ' Her birinin ciro tutarını girin.'}`);
      drawV();
    };
    $('#veq', f).onclick = () => { if (!dist.length) return; const v = basis === 'yuzde' ? Math.round(10000 / dist.length) / 100 : 1; dist.forEach((d) => (d.weight = v)); drawV(); };
    $$('[data-rv]', f).forEach((el) => (el.onchange = () => { dist[+el.dataset.rv].receiver_id = el.value; drawV(); }));
    $$('[data-wt]', f).forEach((el) => (el.oninput = () => { dist[+el.dataset.wt].weight = el.value === '' ? null : Number(el.value); pctCells(); }));
    $$('[data-vrm]', f).forEach((el) => (el.onclick = () => {
      const d = dist[+el.dataset.vrm], x = d && ccById(d.receiver_id);
      if (x && groups.some((g) => x[VGRP[g.t][1]] === g.c) && !confirm('Bu masraf yeri canlı bağlı bir grubun üyesi; kaydettiğinizde otomatik olarak geri eklenir. Çıkarmak için önce grup bağlantısını kaldırın.\n\nYine de listeden kaldırılsın mı?')) return;
      dist.splice(+el.dataset.vrm, 1); drawV(); }));
    $$('[data-gdel]', f).forEach((el) => (el.onclick = () => { const g = groups[+el.dataset.gdel]; groups.splice(+el.dataset.gdel, 1); dist.forEach((d) => { const x = ccById(d.receiver_id); if (x && x[VGRP[g.t][1]] === g.c && !groups.some((h) => x[VGRP[h.t][1]] === h.c)) d.src = 'elle'; }); toast('Canlı bağlantı kaldırıldı; mevcut alıcılar listede kaldı.'); drawV(); }));
    $('#vhc', f) && ($('#vhc', f).onclick = async () => {
      const { data, error } = await sb.rpc('cc_headcount', { p_company: S.co }); if (error) return toast(trErr(error), true);
      if (!data || !data.length) return toast('IT faturası kişi listesinde masraf yeri bilgisi bulunamadı.', true);
      const m = Object.fromEntries(data.map((x) => [x.cost_center_id, x.people]));
      if (!dist.filter((d) => d.receiver_id).length) dist = data.filter((x) => recvOk(ccById(x.cost_center_id) || {})).map((x) => ({ receiver_id: x.cost_center_id, weight: x.people }));
      else dist.forEach((d) => { if (d.receiver_id) d.weight = m[d.receiver_id] || null; });
      const miss = dist.filter((d) => d.receiver_id && !d.weight).length;
      toast(`${fD(data[0].period)} dönemi kişi sayıları getirildi.${miss ? ` ${miss} alıcıda kişi bulunamadı, elle girin.` : ''}`, !!miss);
      drawV();
    });
    pctCells();
  };
  $('#ccv', f).onchange = drawV; drawV();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const t = (k) => f[k].value.trim() || null;
    const v = { code: f.code.value.trim(), name: f.name.value.trim(), fin_center_code: t('fin_center_code'), fin_center_name: t('fin_center_name'), profit_center_code: t('profit_center_code'), profit_center_name: t('profit_center_name'), umbrella_code: t('umbrella_code'), umbrella_name: t('umbrella_name'), gl_account: t('gl_account'), notes: t('notes') };
    if (ed) v.is_active = f.is_active.value === 'true';
    const vOn = $('#ccv', f).checked, vRows = dist.filter((d) => d.receiver_id && Number(d.weight) > 0);
    if (vOn && dist.some((d) => d.receiver_id && !(Number(d.weight) > 0))) return toast('Her alıcı için sıfırdan büyük bir değer girin.', true);
    if (vOn && new Set(vRows.map((d) => d.receiver_id)).size !== vRows.length) return toast('Aynı alıcı iki kez seçilmiş.', true);
    const r = ed ? await sb.from('cost_centers').update(v).eq('id', c.id).select('id').single() : await sb.from('cost_centers').insert(v).select('id').single();
    if (r.error) return toast(trErr(r.error), true);
    const id = r.data.id, old = S.ccMap?.[id] || [];
    const add = links.filter((x) => !old.includes(x)), rem = old.filter((x) => !links.includes(x));
    if (add.length) { const { error } = await sb.from('cost_center_projects').insert(add.map((pid) => ({ cost_center_id: id, project_id: pid }))); if (error) return toast(trErr(error), true); }
    if (rem.length) { const { error } = await sb.from('cost_center_projects').delete().eq('cost_center_id', id).in('project_id', rem); if (error) return toast(trErr(error), true); }
    if (vOn || c.is_virtual) { const { error } = await sb.rpc('set_cc_dist', { p_sender: id, p_virtual: vOn, p_basis: basis, p_rows: vRows.map((d) => ({ receiver_id: d.receiver_id, weight: Number(d.weight), src: d.src === 'grup' ? 'grup' : 'elle' })), p_groups: groups }); if (error) return toast(trErr(error), true); }
    if (vOn && !vRows.length) toast('Sanal merkez kaydedildi ama alıcı yok: bedeller bu merkezde kalır.', true);
    else toast(ed ? 'Güncellendi.' : 'Masraf yeri eklendi.'); await loadCC(); close(); after && after();
  };
  $('#ccdel', f) && ($('#ccdel', f).onclick = async () => {
    if (!confirm(`${c.code} · ${c.name} silinsin mi?`)) return;
    const { error } = await sb.from('cost_centers').delete().eq('id', c.id);
    if (error) return toast(trErr(error), true);
    toast('Silindi.'); await loadCC(); close(); after && after();
  });
  f.code.focus();
}
function cpForm(p = {}, after) {
  if (!isManager()) return toast('PYI projelerini yönetici veya birim müdürü düzenleyebilir.', true);
  const ed = !!p.id;
  const my = ed ? (S.cpMap?.[p.id] || []).map(ccById).filter(Boolean) : [];
  const { f, close } = modal(`${mHead(ed ? 'edit' : 'plus', ed ? 'PYI Projeyi Düzenle' : 'Yeni PYI Proje')}
    <div class="grid2">
      ${fIn('code', 'Proje Numarası', p.code, { req: true, ph: 'Ör. PYI.24.066' })}
      ${fIn('name', 'Proje Tanımı', p.name, { req: true })}
      ${fIn('umbrella_code', 'Ana Çatı', p.umbrella_code, { ph: 'Ör. KZY.24.011' })}
      ${fIn('umbrella_name', 'Ana Çatı Tanımı', p.umbrella_name)}
      ${ed ? fSel('is_active', 'Durum', { true: 'Aktif', false: 'Pasif' }, String(p.is_active !== false)) : ''}
      <div class="fld full"><label>Bağlı Masraf Yerleri</label><div class="cclk">${my.length ? my.map((c) => `<span class="chip">${esc(ccName(c))}</span>`).join('') : '<span class="muted" style="font-size:12.5px">Henüz bağlı masraf yeri yok. Bağlantıyı masraf yeri ekranından ekleyin.</span>'}</div></div>
    </div>
    <div class="form-actions">${ed ? `<button type="button" class="btn ghost" id="cpdel">${ico('x')}Sil</button><span class="sp"></span>` : ''}<button type="button" class="btn o" data-close>Vazgeç</button><button class="btn" type="submit">${ico('check')}Kaydet</button></div>`, 640);
  f.onsubmit = async (e) => {
    e.preventDefault();
    const v = { code: f.code.value.trim(), name: f.name.value.trim(), umbrella_code: f.umbrella_code.value.trim() || null, umbrella_name: f.umbrella_name.value.trim() || null };
    if (ed) v.is_active = f.is_active.value === 'true';
    const { error } = ed ? await sb.from('cost_projects').update(v).eq('id', p.id) : await sb.from('cost_projects').insert(v);
    if (error) return toast(trErr(error), true);
    toast(ed ? 'Güncellendi.' : 'PYI proje eklendi.'); await loadCC(); close(); after && after();
  };
  $('#cpdel', f) && ($('#cpdel', f).onclick = async () => {
    if (!confirm(`${p.code} · ${p.name} silinsin mi?`)) return;
    const { error } = await sb.from('cost_projects').delete().eq('id', p.id);
    if (error) return toast(trErr(error), true);
    toast('Silindi.'); await loadCC(); close(); after && after();
  });
  f.code.focus();
}
// Excel’den yapıştırma: başlık satırına göre sütunları tanır
const CC_HEAD = { MASRAFYERI: 'my', MASRAFYERITANIMI: 'my_name', MALIMERKEZ: 'fc', MALIMERKEZTANIMI: 'fc_name', KEBIRHESAP: 'gl', KEBIR: 'gl', KARMERKEZI: 'pc', KARMERKEZITANIMI: 'pc_name', ANACATI: 'uc', ANACATITANIMI: 'uc_name', PROJENUMARASI: 'pyi', PROJENO: 'pyi', PYI: 'pyi', PROJETANIMI: 'pyi_name', KOD: 'my', AD: 'my_name' };
const hNorm = (x) => x.toLocaleUpperCase('tr-TR').replace(/İ/g, 'I').replace(/Ç/g, 'C').replace(/Ş/g, 'S').replace(/Ğ/g, 'G').replace(/Ü/g, 'U').replace(/Ö/g, 'O').replace(/Â/g, 'A').replace(/[^A-Z0-9]/g, '');
function ccParse(txt) {
  const lines = txt.split(/\r?\n/).filter((l) => l.trim()).map((l) => l.split('\t').map((x) => x.trim()));
  if (!lines.length) return { rows: [], err: '' };
  const hi = lines.findIndex((l) => l.some((x) => CC_HEAD[hNorm(x)] === 'my'));
  let map;
  if (hi >= 0) { map = lines[hi].map((x) => CC_HEAD[hNorm(x)] || null); }
  else if (lines[0].length <= 3) { map = ['my', 'my_name']; }
  else return { rows: [], err: 'Başlık satırı bulunamadı. Excel’den başlık satırıyla birlikte kopyalayın (MASRAF YERİ, MASRAF YERİ TANIMI, MALİ MERKEZ, … , Proje Numarası, Proje Tanımı).' };
  const rows = lines.slice(hi + 1).map((l) => { const o = {}; map.forEach((k, i) => { if (k && l[i] && l[i] !== '(boş)') o[k] = l[i]; }); return o; }).filter((o) => o.my && /\d/.test(o.my));
  return { rows, err: rows.length ? '' : 'Okunabilir satır yok.' };
}
function ccBulk(after) {
  if (!isManager()) return;
  const { f, close } = modal(`${mHead('doc', 'Excel’den Yapıştır')}
    <p class="alnote">Excel’de tabloyu <b>başlık satırıyla birlikte</b> seçip kopyalayın ve aşağıya yapıştırın. Tanınan sütunlar: Masraf Yeri, Masraf Yeri Tanımı, Mali Merkez (+Tanımı), Kebir Hesap, Kâr Merkezi (+Tanımı), Ana Çatı (+Tanımı), Proje Numarası, Proje Tanımı. Var olan kodlar güncellenir, yeni olanlar eklenir; hiçbir kayıt silinmez.</p>
    <textarea id="ccb" style="width:100%;min-height:220px;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:12px" placeholder="MASRAF YERİ\tMASRAF YERİ TANIMI\tMALİ MERKEZ\t…\tProje Numarası\tProje Tanımı&#10;5090010001\tGENEL MÜDÜRLÜK\t5090010001\t…\tPYI.24.066\tGENEL MÜDÜRLÜK"></textarea>
    <p class="muted" id="ccbp" style="font-size:12.5px;margin-top:6px"></p>
    <div class="form-actions"><button type="button" class="btn o" data-close>Vazgeç</button><button class="btn" type="submit">${ico('check')}İçe Aktar</button></div>`, 760);
  const low = (x) => String(x).trim().toLowerCase();
  $('#ccb', f).oninput = () => {
    const { rows, err } = ccParse($('#ccb', f).value);
    if (err) return ($('#ccbp', f).innerHTML = `<span class="late">${esc(err)}</span>`);
    const my = [...new Set(rows.map((r) => low(r.my)))], py = [...new Set(rows.filter((r) => r.pyi).map((r) => low(r.pyi)))];
    const myN = my.filter((c) => !S.ccs.some((x) => low(x.code) === c)).length, pyN = py.filter((c) => !(S.cps || []).some((x) => low(x.code) === c)).length;
    $('#ccbp', f).innerHTML = `${rows.length} satır okundu · <b>${my.length}</b> masraf yeri (${myN} yeni) · <b>${py.length}</b> PYI proje (${pyN} yeni)`;
  };
  f.onsubmit = async (e) => {
    e.preventDefault();
    const { rows, err } = ccParse($('#ccb', f).value);
    if (err) return toast(err, true);
    const btn = $('button[type=submit]', f); btn.disabled = true; btn.textContent = 'Yükleniyor…';
    const { data, error } = await sb.rpc('import_cost_structure', { p: rows, p_company: S.co });
    btn.disabled = false; btn.innerHTML = `${ico('check')}İçe Aktar`;
    if (error) return toast(trErr(error), true);
    toast(`Masraf yeri: ${data.cc_new} yeni, ${data.cc_upd} güncellendi · PYI: ${data.pr_new} yeni, ${data.pr_upd} güncellendi · ${data.map_new} yeni bağlantı.`);
    await loadCC(); close(); after && after();
  };
  $('#ccb', f).focus();
}
async function viewCC(main) {
  await Promise.all([loadItems(), loadCC()]);
  const [rows, al] = await Promise.all([loadCost().catch(() => []), sb.from('cost_allocations').select('cost_center_id,cost_project_id,target,target_id')]);
  const used = {}, usedP = {}; (al.data || []).forEach((a) => { used[a.cost_center_id] = (used[a.cost_center_id] || 0) + 1; if (a.cost_project_id) usedP[a.cost_project_id] = (usedP[a.cost_project_id] || 0) + 1; });
  const amt = (f) => rows.filter(f).reduce((a, r) => a + Number(r.allocated_try || 0), 0);
  const st = JSON.parse(sessionStorage.getItem('ssy_cc') || '{}');
  const F = { tab: st.tab || 'my', q: '', ac: st.ac || '' };
  const save = () => sessionStorage.setItem('ssy_cc', JSON.stringify({ tab: F.tab, ac: F.ac }));
  const umbs = [...new Map([...S.ccs.map((c) => [c.umbrella_code, c.umbrella_name]), ...(S.cps || []).map((p) => [p.umbrella_code, p.umbrella_name])].filter(([k]) => k)).entries()].sort((a, b) => a[0].localeCompare(b[0]));
  const und = sumPh(rows.filter((r) => !r.cost_center_id));
  main.innerHTML = `<div class="ph"><div><h1>Masraf Merkezleri</h1><p>${S.ccs.length} masraf yeri · ${(S.cps || []).length} PYI proje · Bedeller masraf yeri ve PYI’ya yüzde olarak dağıtılır; mali merkez, kâr merkezi, ana çatı ve kebir otomatik gelir.</p></div><span class="sp"></span>${isManager() ? `<button class="btn o" id="ccbulk">${ico('doc')}Excel’den Yapıştır</button><button class="btn" id="ccnew">${ico('plus')}<span id="ccnewt">Yeni</span></button>` : ''}</div>
    ${und.planlanan || und.gerceklesen || und.yillik ? `<div class="ccwarn" style="margin-bottom:14px">${ico('warn')}<span>Masraf yeri atanmamış bedeller var: planlanan ${mny(und.planlanan)}, gerçekleşen ${mny(und.gerceklesen)}, yıllık bakım ${mny(und.yillik)}. Projenin ya da talebin detayındaki “Masraf Yeri / PYI Dağılımı” bölümünden veya toplu olarak atayabilirsiniz.</span><button type="button" class="btn sm" id="ccbal">${ico('money')}Toplu Ata</button></div>` : ''}
    <div class="filters"><div class="seg" id="cctab"><a data-t="my">Masraf Yerleri</a><a data-t="py">PYI Projeleri</a></div>
      <select id="ccac"><option value="">Ana Çatı: Tümü</option>${umbs.map(([k, n]) => `<option value="${esc(k)}">${esc(k)} · ${esc(n || '')}</option>`).join('')}<option value="-">Ana çatısı olmayanlar</option></select>
      <input id="ccq" placeholder="Kod veya ad ara…"></div>
    <div class="card tw" id="ccl"></div>`;
  $('#ccac').value = F.ac;
  $('#ccbal') && ($('#ccbal').onclick = () => bulkAlloc(() => route()));
  const has = (txt) => !F.q || txt.toLocaleLowerCase('tr-TR').includes(F.q.toLocaleLowerCase('tr-TR'));
  const acOk = (code) => !F.ac || (F.ac === '-' ? !code : code === F.ac);
  const draw = () => {
    if (!$('#ccl')) return;
    save();
    $$('#cctab a').forEach((a) => a.classList.toggle('on', a.dataset.t === F.tab));
    $('#ccnewt') && ($('#ccnewt').textContent = F.tab === 'my' ? 'Yeni Masraf Yeri' : 'Yeni PYI Proje');
    if (F.tab === 'my') {
      const list = S.ccs.filter((c) => acOk(c.umbrella_code) && has([c.code, c.name, c.fin_center_code, c.fin_center_name, c.profit_center_code, c.profit_center_name, c.umbrella_code, c.umbrella_name, ...ccProjects(c.id).map((p) => p.code + ' ' + p.name)].join(' ')));
      $('#ccl').innerHTML = S.ccs.length ? `<table class="ctab cclist mc"><thead><tr><th>Masraf Yeri</th><th>Mali Merkez</th><th>Kâr Merkezi</th><th>Ana Çatı</th><th>Kebir</th><th>PYI Projeler</th><th class="r">Dağıtılan</th><th>Durum</th></tr></thead><tbody>${list.map((c) => { const pj = ccProjects(c.id); return `<tr data-cc="${c.id}"><td><span class="code">${esc(c.code)}</span><br><b>${esc(c.name)}</b>${c.is_virtual ? ` <span class="tag vtag" title="Ortak kullanım: bedeller alıcı masraf yerlerine dağıtılır">Sanal · ${ccDistOf(c.id).length} alıcı${(S.ccDistGrp || []).some((g) => g.sender_id === c.id) ? ' · canlı grup' : ''}</span>` : ''}</td><td>${c.fin_center_code ? `<small class="muted">${esc(c.fin_center_code)}</small><br>${esc(c.fin_center_name || '')}` : '—'}</td><td>${c.profit_center_code ? `<small class="muted">${esc(c.profit_center_code)}</small><br>${esc(c.profit_center_name || '')}` : '—'}</td><td>${c.umbrella_code ? `<small class="muted">${esc(c.umbrella_code)}</small><br>${esc(c.umbrella_name || '')}` : '<span class="muted">—</span>'}</td><td>${esc(c.gl_account || '—')}</td><td>${pj.length ? `${pj.slice(0, 2).map((p) => `<span class="pyi" title="${esc(p.name)}">${esc(p.code)}</span>`).join(' ')}${pj.length > 2 ? ` <small class="muted">+${pj.length - 2}</small>` : ''}` : '<span class="muted">—</span>'}</td><td class="r nw">${c.is_virtual && distOn() ? `${mny(amt((r) => r.dist_from_cc_id === c.id))}<br><small class="muted">alıcılara dağıtıldı</small>` : mny(amt((r) => r.cost_center_id === c.id))}${used[c.id] ? `<br><small class="muted">${used[c.id]} dağılım</small>` : ''}</td><td>${c.is_active ? '<span class="tag t-tamamlandi">Aktif</span>' : '<span class="tag t-iptal">Pasif</span>'}</td></tr>`; }).join('') || '<tr><td colspan="8" class="muted" style="padding:14px">Aramaya uyan masraf yeri yok.</td></tr>'}</tbody></table>`
        : `<div class="empty">Henüz masraf yeri yok.${isManager() ? ' “Excel’den Yapıştır” ile listenizi yükleyebilirsiniz.' : ''}</div>`;
      $$('#ccl tr[data-cc]').forEach((tr) => (tr.onclick = () => ccForm(ccById(tr.dataset.cc), () => viewCC(main))));
    } else {
      const list = (S.cps || []).filter((p) => acOk(p.umbrella_code) && has([p.code, p.name, p.umbrella_code, p.umbrella_name, ...(S.cpMap?.[p.id] || []).map((id) => ccL(id))].join(' ')));
      $('#ccl').innerHTML = (S.cps || []).length ? `<table class="ctab cclist mc"><thead><tr><th>PYI Proje</th><th>Ana Çatı</th><th>Masraf Yerleri</th><th class="r">Dağıtılan</th><th>Durum</th></tr></thead><tbody>${list.map((p) => { const my = (S.cpMap?.[p.id] || []).map(ccById).filter(Boolean); return `<tr data-cp="${p.id}"><td><span class="code">${esc(p.code)}</span><br><b>${esc(p.name)}</b></td><td>${p.umbrella_code ? `<small class="muted">${esc(p.umbrella_code)}</small><br>${esc(p.umbrella_name || '')}` : '—'}</td><td>${my.length ? `${my.slice(0, 2).map((c) => esc(ccName(c))).join('<br>')}${my.length > 2 ? `<br><small class="muted">+${my.length - 2} masraf yeri</small>` : ''}` : '<span class="muted">—</span>'}</td><td class="r nw">${mny(amt((r) => r.cost_project_id === p.id))}${usedP[p.id] ? `<br><small class="muted">${usedP[p.id]} dağılım</small>` : ''}</td><td>${p.is_active ? '<span class="tag t-tamamlandi">Aktif</span>' : '<span class="tag t-iptal">Pasif</span>'}</td></tr>`; }).join('') || '<tr><td colspan="5" class="muted" style="padding:14px">Aramaya uyan PYI proje yok.</td></tr>'}</tbody></table>`
        : '<div class="empty">Henüz PYI proje yok.</div>';
      $$('#ccl tr[data-cp]').forEach((tr) => (tr.onclick = () => cpForm(cpById(tr.dataset.cp), () => viewCC(main))));
    }
  };
  $$('#cctab a').forEach((a) => (a.onclick = () => { F.tab = a.dataset.t; draw(); }));
  $('#ccac').onchange = (e) => { F.ac = e.target.value; draw(); };
  $('#ccq').oninput = (e) => { F.q = e.target.value.trim(); draw(); };
  $('#ccnew') && ($('#ccnew').onclick = () => (F.tab === 'my' ? ccForm({}, () => viewCC(main)) : cpForm({}, () => viewCC(main))));
  $('#ccbulk') && ($('#ccbulk').onclick = () => ccBulk(() => viewCC(main)));
  draw();
}

// ---- MALİYETLER (rapor)
async function viewCosts(main, q) {
  await Promise.all([loadItems(), loadCC()]);
  const [all, allD, itD] = await Promise.all([loadCost(), distOn() ? null : loadCost(null, 'dist').catch(() => []),
    isManager() ? itfAll('itf_alloc_dist', '*', (q) => q.not('dist_from_cc_id', 'is', null)).catch(() => []) : []]);
  const distRows = (allD || all).filter((r) => r.dist_from_cc_id);
  const st = JSON.parse(sessionStorage.getItem('ssy_cost') || '{}');
  const F = { tab: ['mm', 'pr', 'dt', 'dg'].includes(q?.get('t')) ? q.get('t') : st.tab || 'mm', dim: DIMS[st.dim] ? st.dim : 'my', yil: st.yil || '', cat: st.cat || '', ph: st.ph || '', shut: new Set(st.shut || []), open: new Set(st.open || []) };
  const save = () => sessionStorage.setItem('ssy_cost', JSON.stringify({ tab: F.tab, dim: F.dim, yil: F.yil, cat: F.cat, ph: F.ph, shut: [...F.shut], open: [...F.open] }));
  const years = [...new Set(all.map((r) => (r.cost_date || '').slice(0, 4)).filter(Boolean))].sort().reverse();
  main.innerHTML = `<div class="ph"><div><h1>Maliyetler</h1><p>Talep kalemleri, satın alınan sistemler, cihazlar ve bakım bedelleri; TL karşılığıyla; masraf yeri, mali merkez, kâr merkezi, ana çatı, PYI ve kebir kırılımlarında.</p></div><span class="sp"></span><button class="btn o" id="cexp">${ico('doc')}Excel’e Aktar</button></div>
    <div class="filters">
      <div class="seg" id="ctab"><a data-t="mm">Masraf Kırılımı</a><a data-t="pr">Projeye Göre</a><a data-t="dt">Tüm Kalemler</a><a data-t="dg">Dağıtım Raporu</a></div>
      <select id="cdv" title="Sanal (ortak kullanım) masraf merkezlerinin raporlanması"><option value="1">Sanal merkezler: dağıtım sonrası</option><option value="0">Sanal merkezler: dağıtım öncesi</option></select>
      <select id="cdim">${Object.entries(DIMS).map(([k, [l]]) => `<option value="${k}">Kırılım: ${l}</option>`).join('')}</select>
      <select id="cyil"><option value="">Dönem: Tümü</option>${years.map((y) => `<option value="${y}">${y}</option>`).join('')}</select>
      <select id="ccat"><option value="">Kategori: Tümü</option>${opts(CCAT, '')}</select>
    </div>
    <div class="kpis ckpis" id="ckpi"></div><div id="cphf"></div>
    <div class="card tw" id="cbody"></div>
    <p class="muted" style="font-size:12px;margin-top:10px"><b>Planlanan:</b> talep ve isteklerdeki ürün kalemleri ile geliştirme tahmini. <b>Gerçekleşen:</b> satın alınan sistemlerin lisansı, cihazlar, girilen danışmanlık gün/saatleri ve gerçekleşen geliştirme bedeli. <b>Yıllık bakım:</b> devam eden bakım anlaşmalarının yıllık karşılığı. Dövizli tutarlar kaydedildikleri kurla TL’ye çevrilir.</p>`;
  $('#cyil').value = F.yil; $('#ccat').value = F.cat; $('#cdim').value = F.dim; $('#cdv').value = distOn() ? '1' : '0';
  $('#cdv').onchange = (e) => { localStorage.setItem('ssy_dist', e.target.value); viewCosts(main); };
  const baseF = () => all.filter((r) => (!F.yil || (r.cost_date || '').startsWith(F.yil)) && (!F.cat || r.category === F.cat));
  const rowsF = () => baseF().filter((r) => !F.ph || (F.ph === 'und' ? !r.cost_center_id : r.phase === F.ph));
  const PHL = { planlanan: 'Planlanan (talepler)', gerceklesen: 'Gerçekleşen (satın alınan)', yillik: 'Yıllık bakım', und: 'Masraf yeri tanımsız' };
  const draw = () => {
    if (!$('#cbody')) return;
    save();
    $$('#ctab a').forEach((a) => a.classList.toggle('on', a.dataset.t === F.tab));
    $('#cdim').style.display = F.tab === 'mm' ? '' : 'none';
    $('#cdv').style.display = F.tab === 'dg' ? 'none' : '';
    const rows = rowsF(), b = baseF(), k = sumPh(b), u = sumPh(b.filter((r) => !r.cost_center_id)), t = sumPh(rows);
    const cnt = (f) => { const n = new Set(b.filter(f).map((r) => r.kind + (r.item_id || r.label))).size; return n ? ` · ${n} kayıt` : ''; };
    $('#ckpi').innerHTML = [['planlanan', kpiH('', 'b', 'cr', 'Planlanan', moneyK(k.planlanan), `<small>talepler${cnt((r) => r.phase === 'planlanan')}</small>`)], ['gerceklesen', kpiH('', 'g', 'cart', 'Gerçekleşen', moneyK(k.gerceklesen), `<small>satın alınan${cnt((r) => r.phase === 'gerceklesen')}</small>`)], ['yillik', kpiH('', 'y', 'clock', 'Yıllık Bakım', moneyK(k.yillik), '<small>her yıl tekrar eder</small>')], ['und', kpiH('', 'r', 'warn', 'Masraf Yeri Tanımsız', moneyK(u.planlanan + u.gerceklesen + u.yillik), '<small>dağılım bekleyen tutar</small>')]]
      .map(([key, h]) => h.replace('class="card kpi"', `class="card kpi${F.ph === key ? ' on' : ''}${F.ph && F.ph !== key ? ' dim' : ''}" data-ph="${key}" title="Tabloyu buna göre süz"`)).join('');
    $('#cphf').innerHTML = F.ph ? `<div class="cphf">Süzülüyor: <b>${PHL[F.ph]}</b> <a id="cphx">${ico('x')}Süzmeyi kaldır</a></div>` : '';
    $$('#ckpi [data-ph]').forEach((c) => (c.onclick = () => { F.ph = F.ph === c.dataset.ph ? '' : c.dataset.ph; draw(); }));
    $('#cphx') && ($('#cphx').onclick = () => { F.ph = ''; draw(); });
    const tfoot = `<tfoot><tr><td><b>Toplam</b></td><td class="r"><b>${mny(t.planlanan)}</b></td><td class="r"><b>${mny(t.gerceklesen)}</b></td><td class="r"><b>${mny(t.yillik)}</b></td></tr></tfoot>`;
    if (F.tab === 'mm') {
      const g = {}, lbl = { '-': 'Tanımsız (masraf yeri atanmamış)' }; rows.forEach((r) => { const d = DIMS[F.dim][1](r); const k = d ? d[0] : '-'; if (d) lbl[k] = d[1]; (g[k] ||= []).push(r); });
      const keys = Object.keys(g).sort((a, b) => (a === '-') - (b === '-') || a.endsWith('-') - b.endsWith('-') || lbl[a].localeCompare(lbl[b], 'tr', { numeric: true }));
      $('#cbody').innerHTML = keys.length ? `<table class="ctab crep"><thead><tr><th>${DIMS[F.dim][0]}</th>${phHead}</tr></thead><tbody>${keys.map((k) => {
        const op = !F.shut.has('mm' + F.dim + k);
        const byRoot = {}; g[k].forEach((r) => { const ro = r.item_id ? rootOf(r.item_id) : null; (byRoot[ro ? ro.id : '-'] ||= []).push(r); });
        return `<tr class="cgh ${k === '-' ? 'ccund' : ''}" data-o="mm${F.dim}${k}"><td><span class="tw-car">${op ? '▾' : '▸'}</span>${esc(lbl[k])}</td>${phCells(sumPh(g[k]))}</tr>` + (op ? Object.keys(byRoot).map((rid) => { const ro = itemById(rid); return `<tr class="csubr"><td>${ro ? `<a class="code" href="#/kayit/${ro.item_no}">${rc(ro)}</a> ${esc(ro.title)}` : '<span class="muted">Projeye bağlı olmayan</span>'}</td>${phCells(sumPh(byRoot[rid]))}</tr>`; }).join('') : '');
      }).join('')}</tbody>${tfoot}</table>` : '<div class="empty">Bu filtrelere uyan bedel yok.</div>';
    } else if (F.tab === 'pr') {
      const roots = [...new Set(rows.map((r) => (r.item_id ? rootOf(r.item_id)?.id : null) || '-'))];
      const node = (id, dep) => {
        const ids = new Set(subtreeIds(id)); const mine = rows.filter((r) => ids.has(r.item_id)); if (!mine.length) return '';
        const w = itemById(id), kids = (S.items || []).filter((x) => x.parent_id === id && rows.some((r) => subtreeIds(x.id).includes(r.item_id)));
        const op = F.open.has('pr' + id);
        const sm = sumPh(mine), pc = !dep ? budPct(w, sm) : null;
        return `<tr class="${dep ? 'csubr' : 'cgh'}" ${kids.length ? `data-o="pr${id}"` : ''}><td style="padding-left:${12 + dep * 18}px">${kids.length ? `<span class="tw-car">${op ? '▾' : '▸'}</span>` : '<span class="tw-car"></span>'}<a class="code" href="#/kayit/${w.item_no}">${rc(w)}</a> ${esc(w.title)}${kids.length ? ` <small class="muted">· ${kids.length} alt kayıt dahil</small>` : ''}</td>${phCells(sm)}<td class="r nw">${!dep && Number(w.budget_try) > 0 ? mny(Number(w.budget_try)) : ''}</td><td>${pc != null ? `<span class="kst ${budCls(pc)}">%${Math.round(pc)}</span>` : ''}</td></tr>` + (op ? kids.sort((a, b) => (a.ref_seq || 0) - (b.ref_seq || 0)).map((k) => node(k.id, dep + 1)).join('') : '');
      };
      $('#cbody').innerHTML = roots.length ? `<table class="ctab crep"><thead><tr><th>Proje / Kayıt <small class="muted">(alt kayıtlar dahil)</small></th>${phHead}<th class="r">Bütçe</th><th>Kullanım<br><small>harcanan / bütçe</small></th></tr></thead><tbody>${roots.filter((r) => r !== '-').sort((a, b) => rc(itemById(a)).localeCompare(rc(itemById(b)), 'tr', { numeric: true })).map((id) => node(id, 0)).join('')}${roots.includes('-') ? `<tr class="cgh"><td><span class="tw-car"></span><span class="muted">Projeye bağlı olmayan sistem / cihazlar</span></td>${phCells(sumPh(rows.filter((r) => !r.item_id)))}<td></td><td></td></tr>` : ''}</tbody>${tfoot.replace('</tr></tfoot>', '<td></td><td></td></tr></tfoot>')}</table>` : '<div class="empty">Bu filtrelere uyan bedel yok.</div>';
    } else if (F.tab === 'dg') {
      $('#cbody').innerHTML = distReport(F, $('#cbody'));
      $$('#cbody [data-o]').forEach((tr) => (tr.onclick = (e) => { if (e.target.closest('a')) return; const k = tr.dataset.o; F.open.has(k) ? F.open.delete(k) : F.open.add(k); draw(); }));
      return;
    } else {
      const list = [...rows].sort((a, b) => String(b.cost_date || '').localeCompare(String(a.cost_date || '')));
      $('#cbody').innerHTML = list.length ? `<table class="ctab crep"><thead><tr><th>Kayıt</th><th>Kalem</th><th>Kategori</th><th>Aşama</th><th>Tarih</th><th>Masraf Yeri / PYI</th><th class="r">Oran</th><th class="r">Tutar</th></tr></thead><tbody>${list.map((r) => { const it = itemById(r.item_id); return `<tr><td>${it ? `<a class="code" href="#/kayit/${it.item_no}">${rc(it)}</a>` : '—'}</td><td>${esc(r.label)}</td><td>${CCAT[r.category]}</td><td>${CPH[r.phase]}</td><td class="nw">${fD(r.cost_date)}</td><td class="${r.cost_center_id ? '' : 'ccund-t'}">${r.cost_center_id ? allocTxt(r) + (r.dist_from_cc_id ? ` <small class="muted">· ${esc(ccById(r.dist_from_cc_id)?.code || '')} dağıtımı</small>` : '') : 'Tanımsız'}</td><td class="r">%${Number(r.percent).toLocaleString('tr-TR')}</td><td class="r nw">${mny(Number(r.allocated_try))}</td></tr>`; }).join('')}</tbody></table>` : '<div class="empty">Bu filtrelere uyan bedel yok.</div>';
    }
    $$('#cbody tr[data-o]').forEach((tr) => (tr.onclick = (e) => { if (e.target.closest('a')) return; const k = tr.dataset.o; const S2 = k.startsWith('mm') ? F.shut : F.open; S2.has(k) ? S2.delete(k) : S2.add(k); draw(); }));
  };
  // ---- Dağıtım raporu: sanal merkezden hangi alıcıya ne kadar gitti
  const dgRows = () => [
    ...distRows.filter((r) => (!F.yil || (r.cost_date || '').startsWith(F.yil)) && (!F.cat || r.category === F.cat)).map((r) => ({ ...r, src: 'cost' })),
    ...(F.cat ? [] : itD).filter((r) => !F.yil || String(r.period || '').startsWith(F.yil)).map((r) => ({ src: 'it', phase: 'it', dist_from_cc_id: r.dist_from_cc_id, cost_center_id: r.cost_center_id, dist_ratio: r.dist_ratio, allocated_try: r.amount, cost_date: r.period, label: 'IT faturası ' + fD(r.period).slice(3), service_id: r.service_id })),
  ];
  const sum4 = (rs) => rs.reduce((a, r) => { a[r.phase] = (a[r.phase] || 0) + Number(r.allocated_try || 0); a.t += Number(r.allocated_try || 0); return a; }, { planlanan: 0, gerceklesen: 0, yillik: 0, it: 0, t: 0 });
  const c4 = (s) => `<td class="r">${mny(s.planlanan)}</td><td class="r">${mny(s.gerceklesen)}</td><td class="r">${mny(s.yillik)}</td><td class="r">${mny(s.it)}</td><td class="r"><b>${mny(s.t)}</b></td>`;
  const distReport = () => {
    const vs = (S.ccs || []).filter((c) => c.is_virtual);
    if (!vs.length) return `<div class="empty">Henüz sanal masraf merkezi yok.<br><small>Masraf Merkezleri ekranında bir masraf yerini açıp <b>“Sanal masraf merkezi”</b> kutusunu işaretleyin, alıcıları ve dağıtım esasını (yüzde, ciro, kişi sayısı) girin. O merkeze bağlanan bedeller burada “neyi nereye dağıttım” olarak listelenir.</small></div>`;
    const rs = dgRows(), noKey = vs.filter((c) => !ccDistOf(c.id).length);
    const g = {}; rs.forEach((r) => (g[r.dist_from_cc_id] ||= []).push(r));
    const head = `<tr><th>Sanal merkez → Alıcı</th><th class="r">Anahtar</th><th class="r">Pay</th><th class="r">Planlanan</th><th class="r">Gerçekleşen</th><th class="r">Yıllık Bakım</th><th class="r">IT Faturası</th><th class="r">Toplam</th></tr>`;
    const body = vs.sort((a, b) => a.code.localeCompare(b.code)).map((v) => {
      const mine = g[v.id] || [], keys = ccDistOf(v.id), tw = keys.reduce((a, k) => a + Number(k.weight), 0), op = !F.open.has('dg' + v.id), so = F.open.has('dgs' + v.id);
      const recv = [...new Set([...keys.map((k) => k.receiver_id), ...mine.map((r) => r.cost_center_id)])];
      const src = {}; mine.forEach((r) => { const k = r.src === 'it' ? 'it' + r.cost_date : r.kind + (r.source_id || '') + (r.item_id || '') + r.label; (src[k] ||= { r, a: 0 }).a += Number(r.allocated_try || 0); });
      const srcL = Object.values(src).sort((a, b) => b.a - a.a);
      return `<tr class="cgh" data-o="dg${v.id}"><td><span class="tw-car">${op ? '▾' : '▸'}</span>${esc(ccName(v))} <span class="tag vtag">${DBASIS[v.dist_basis] || ''}</span></td><td></td><td class="r">%100</td>${c4(sum4(mine))}</tr>`
        + (op ? recv.map((id) => { const k = keys.find((x) => x.receiver_id === id); return `<tr class="csubr"><td style="padding-left:34px">→ ${esc(ccL(id))}${ccById(id)?.is_active === false ? ' <span class="tag t-iptal" title="Pasif masraf yeri hâlâ alıcı; anahtarı güncelleyin">pasif</span>' : ''}</td><td class="r nw">${k ? Number(k.weight).toLocaleString('tr-TR') + ' ' + DBASIS_S[v.dist_basis] : '<small class="muted">anahtardan çıkarıldı</small>'}</td><td class="r nw">${k && tw ? '%' + (Math.round((k.weight / tw) * 10000) / 100).toLocaleString('tr-TR') : '—'}</td>${c4(sum4(mine.filter((r) => r.cost_center_id === id)))}</tr>`; }).join('')
          + (srcL.length ? `<tr class="csubr dgsrc" data-o="dgs${v.id}"><td colspan="8" style="padding-left:34px"><span class="tw-car">${so ? '▾' : '▸'}</span><b>Dağıtılan kaynak kalemler (${srcL.length})</b></td></tr>` + (so ? `<tr class="csubr"><td colspan="8" style="padding:4px 12px 10px 52px"><table class="ctab dgin"><thead><tr><th>Kayıt</th><th>Kalem</th><th>Aşama</th><th>Tarih</th><th class="r">Dağıtılan tutar</th></tr></thead><tbody>${srcL.map(({ r, a }) => { const it = itemById(r.item_id); return `<tr><td>${it ? `<a class="code" href="#/kayit/${it.item_no}">${rc(it)}</a> ${esc(it.title)}` : r.src === 'it' ? 'IT Faturası' : '—'}</td><td>${esc(r.label || '')}</td><td>${r.src === 'it' ? 'IT faturası' : CPH[r.phase] || ''}</td><td class="nw">${fD(r.cost_date)}</td><td class="r">${mny(a)}</td></tr>`; }).join('')}</tbody></table></td></tr>` : '') : `<tr class="csubr"><td colspan="8" style="padding-left:34px" class="muted">Bu filtrelerde bu merkeze bağlı bedel yok.</td></tr>`)
          : '');
    }).join('');
    const tot = sum4(rs);
    return `${noKey.length ? `<div class="ccwarn" style="margin:12px">${ico('warn')}<span>Dağıtım anahtarı tanımlanmamış sanal merkez: ${noKey.map((c) => esc(c.code + ' · ' + c.name)).join(', ')}. Bu merkezlere bağlı bedeller dağıtılmadan raporlanır.</span></div>` : ''}
      <table class="ctab crep dgrep"><thead>${head}</thead><tbody>${body}</tbody><tfoot><tr><td><b>Toplam dağıtılan</b></td><td></td><td></td>${c4(tot)}</tr></tfoot></table>
      <p class="muted" style="font-size:12px;margin:10px 12px">Kaynak: sanal merkeze bağlanan talep kalemleri, lisans/ürün, cihaz ve bakım bedelleri${isManager() ? ' ile IT faturası satırları' : ''}. Pay, alıcının anahtar değerinin toplama oranıdır.</p>`;
  };
  const dgCsv = () => csvDl('Dagitim_Raporu', [
    ['Sanal Masraf Yeri', (r) => ccById(r.dist_from_cc_id)?.code || ''], ['Sanal Masraf Yeri Tanımı', (r) => ccById(r.dist_from_cc_id)?.name || ''], ['Dağıtım Esası', (r) => DBASIS[ccById(r.dist_from_cc_id)?.dist_basis] || ''],
    ['Alıcı Masraf Yeri', (r) => ccById(r.cost_center_id)?.code || ''], ['Alıcı Tanımı', (r) => ccById(r.cost_center_id)?.name || ''], ['Pay (%)', (r) => numTR(Math.round(Number(r.dist_ratio || 0) * 10000) / 100)],
    ['Kaynak', (r) => (r.src === 'it' ? 'IT Faturası' : CCAT[r.category] || '')], ['Kayıt No', (r) => (itemById(r.item_id) ? rc(itemById(r.item_id)) : '')], ['Kayıt', (r) => itemById(r.item_id)?.title || ''],
    ['Kalem', (r) => r.label || ''], ['Aşama', (r) => (r.src === 'it' ? 'IT faturası' : CPH[r.phase] || '')], ['Tarih', (r) => fD(r.cost_date)], ['Dağıtılan Tutar (TL)', (r) => numTR(r.allocated_try)],
  ], dgRows());
  $$('#ctab a').forEach((a) => (a.onclick = () => { F.tab = a.dataset.t; draw(); }));
  $('#cyil').onchange = (e) => { F.yil = e.target.value; draw(); };
  $('#ccat').onchange = (e) => { F.cat = e.target.value; draw(); };
  $('#cdim').onchange = (e) => { F.dim = e.target.value; draw(); };
  $('#cexp').onclick = () => F.tab === 'dg' ? dgCsv() : csvDl('Maliyetler', [
    ['Kayıt No', (r) => (itemById(r.item_id) ? rc(itemById(r.item_id)) : '')], ['Kayıt', (r) => itemById(r.item_id)?.title || ''], ['Ana Proje', (r) => (r.item_id && rootOf(r.item_id) ? rc(rootOf(r.item_id)) + ' ' + rootOf(r.item_id).title : '')],
    ['Kalem', (r) => r.label], ['Kategori', (r) => CCAT[r.category]], ['Aşama', (r) => CPH[r.phase]], ['Tarih', (r) => fD(r.cost_date)],
    ['Masraf Yeri', (r) => ccById(r.cost_center_id)?.code || 'TANIMSIZ'], ['Masraf Yeri Tanımı', (r) => ccById(r.cost_center_id)?.name || ''],
    ['Mali Merkez', (r) => ccById(r.cost_center_id)?.fin_center_code || ''], ['Mali Merkez Tanımı', (r) => ccById(r.cost_center_id)?.fin_center_name || ''],
    ['Kebir Hesap', (r) => ccById(r.cost_center_id)?.gl_account || ''],
    ['Kâr Merkezi', (r) => ccById(r.cost_center_id)?.profit_center_code || ''], ['Kâr Merkezi Tanımı', (r) => ccById(r.cost_center_id)?.profit_center_name || ''],
    ['Ana Çatı', (r) => cpById(r.cost_project_id)?.umbrella_code || ccById(r.cost_center_id)?.umbrella_code || ''], ['Ana Çatı Tanımı', (r) => (cpById(r.cost_project_id)?.umbrella_code ? cpById(r.cost_project_id).umbrella_name : ccById(r.cost_center_id)?.umbrella_name) || ''],
    ['Proje Numarası (PYI)', (r) => cpById(r.cost_project_id)?.code || ''], ['Proje Tanımı', (r) => cpById(r.cost_project_id)?.name || ''],
    ['Oran (%)', (r) => numTR(r.percent)],
    ['Kalem Tutarı (TL)', (r) => numTR(r.amount_try)], ["Dağıtılan Tutar (TL)", (r) => numTR(r.allocated_try)], ['Dağılım Kaynağı', (r) => ASRC[r.allocation_source] || 'Tanımsız'], ['Sanal Merkezden Dağıtım', (r) => ccById(r.dist_from_cc_id)?.code || ''],
  ], rowsF());
  draw();
}

// ---------------------------------------------------------------- RİSK KAYDI
const RCAT = { teknik: 'Teknik / Sistem', takvim: 'Takvim', maliyet: 'Maliyet / Bütçe', tedarikci: 'Tedarikçi', kaynak: 'Kaynak / Personel', guvenlik: 'Bilgi Güvenliği', uyum: 'Mevzuat / Uyum', operasyonel: 'Operasyonel', diger: 'Diğer' };
const RRESP = { azalt: 'Azalt (önlem al)', kacin: 'Kaçın (planı değiştir)', aktar: 'Aktar (sigorta / tedarikçi)', kabul: 'Kabul et (izle)' };
const RRESP_S = { azalt: 'Azalt', kacin: 'Kaçın', aktar: 'Aktar', kabul: 'Kabul' };
const RST = { acik: ['Açık', 't-devam'], izleniyor: ['İzleniyor', 't-bekliyor'], gerceklesti: ['Gerçekleşti', 't-iptal'], kapandi: ['Kapandı', 't-tamamlandi'] };
const RPROB = { 1: '1 · Çok düşük (%10 altı)', 2: '2 · Düşük (%10–30)', 3: '3 · Orta (%30–50)', 4: '4 · Yüksek (%50–70)', 5: '5 · Çok yüksek (%70 üstü)' };
const RIMP = { 1: '1 · Çok düşük (fark edilmez)', 2: '2 · Düşük (küçük gecikme / ek maliyet)', 3: '3 · Orta (kilometre taşı veya bütçe etkilenir)', 4: '4 · Yüksek (proje hedefi tehlikede)', 5: '5 · Çok yüksek (iş durur / ciddi zarar)' };
const rLvl = (s) => (s >= 15 ? ['Kritik', 4] : s >= 10 ? ['Yüksek', 3] : s >= 5 ? ['Orta', 2] : ['Düşük', 1]);
const rBadge = (s, small) => { if (!s) return '<span class="muted">—</span>'; const [l, n] = rLvl(s); return `<span class="rsc rk${n}" title="Olasılık × Etki = ${s}">${s}${small ? '' : ' · ' + l}</span>`; };
const riskOpen = (r) => ['acik', 'izleniyor'].includes(r.status);
const riskRevLate = (r) => riskOpen(r) && r.review_date && dt(r.review_date) < today();
const riskTgt = (r) => (r.target_probability || r.target_impact ? (r.target_probability || r.probability) * (r.target_impact || r.impact) : null);
const riskActs = (r) => (S.actions || []).filter((a) => a.risk_id === r.id);
const canEditRisk = (r) => isManager() || (S.me?.is_active && (r.owner_id === S.me.id || r.created_by === S.me.id || (r.work_item_id && itemById(r.work_item_id) && canEdit(itemById(r.work_item_id)))));
const rIso = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
function loadRisks() { return cached('loadRisks', 30000, loadRisks0); }
async function loadRisks0() {
  const { data, error } = await sb.from('risks').select('*').order('score', { ascending: false }).order('ref_seq');
  if (error) { S.risks = []; throw error; }
  S.risks = data; return data;
}
// 5×5 ısı haritası: satırlar olasılık (5→1), sütunlar etki (1→5)
function heatMap(list, mode, sel) {
  const pv = (r) => (mode === 'tgt' ? r.target_probability || r.probability : r.probability), iv = (r) => (mode === 'tgt' ? r.target_impact || r.impact : r.impact);
  const cnt = {}; list.forEach((r) => { const k = pv(r) + '-' + iv(r); cnt[k] = (cnt[k] || 0) + 1; });
  let h = '<div class="hm"><div class="hm-y">Olasılık →</div><div class="hm-g">';
  for (let p = 5; p >= 1; p--) {
    h += `<div class="hm-l">${p}</div>`;
    for (let i = 1; i <= 5; i++) { const n = cnt[p + '-' + i] || 0, on = sel && sel.p === p && sel.i === i; h += `<button type="button" class="hm-c rk${rLvl(p * i)[1]} ${n ? 'has' : ''} ${on ? 'on' : ''}" data-hp="${p}" data-hi="${i}" title="Olasılık ${p} × Etki ${i} = ${p * i} · ${n} risk">${n || ''}</button>`; }
  }
  h += `<div></div>${[1, 2, 3, 4, 5].map((i) => `<div class="hm-l">${i}</div>`).join('')}</div><div class="hm-x">Etki →</div></div>`;
  return h + `<div class="hm-k">${[1, 2, 3, 4].map((n) => `<span><i class="rk${n}"></i>${['Düşük (1–4)', 'Orta (5–9)', 'Yüksek (10–14)', 'Kritik (15–25)'][n - 1]}</span>`).join('')}</div>`;
}
// risk tablosu (risk sayfası ve kayıt detayı)
function riskTable(list, o = {}) {
  if (!list.length) return `<div class="empty">${o.empty || 'Risk yok.'}</div>`;
  return `<div class="tw"><table class="rtab2"><thead><tr><th>Risk</th><th>Skor</th><th>Hedef</th><th>Yanıt</th><th>Sorumlu</th><th>Önlemler</th><th>Gözden Geçirme</th><th>Durum</th></tr></thead><tbody>${list.map((r) => {
    const w = r.work_item_id && itemById(r.work_item_id), ac = riskActs(r), dn = ac.filter((a) => a.status === 'tamamlandi').length, lateA = ac.filter(actLate).length, t = riskTgt(r);
    return `<tr data-risk="${r.id}" class="${riskOpen(r) && r.score >= 15 ? 'rk-row' : ''}"><td><span class="muted code">${esc(r.ref_code)}</span> <b>${esc(r.title)}</b><br><small class="muted">${RCAT[r.category] || ''}${w && o.item !== false ? ` · <a class="code" href="#/kayit/${w.item_no}">${rc(w)}</a> ${esc(w.title)}` : ''}</small></td>
      <td class="nw">${rBadge(r.score)}<br><small class="muted">O ${r.probability} × E ${r.impact}</small></td><td class="nw">${t ? rBadge(t, true) : '<span class="muted">—</span>'}</td><td>${RRESP_S[r.response] || ''}</td><td>${r.owner_id ? whoH(r.owner_id, true) : '<span class="late">Atanmadı</span>'}</td>
      <td class="nw">${ac.length ? `${dn}/${ac.length} bitti${lateA ? `<br><small class="late">${lateA} gecikmiş</small>` : ''}` : riskOpen(r) && r.response !== 'kabul' ? '<small class="late">Önlem aksiyonu yok</small>' : '<span class="muted">—</span>'}</td>
      <td class="nw ${riskRevLate(r) ? 'late' : ''}">${riskOpen(r) ? fD(r.review_date) + (riskRevLate(r) ? `<br><small>${daysSince(r.review_date)} gün gecikti</small>` : '') : '—'}</td><td><span class="tag ${RST[r.status][1]}">${RST[r.status][0]}</span></td></tr>`;
  }).join('')}</tbody></table></div>`;
}
function bindRisks(box, reload) { $$('tr[data-risk]', box).forEach((tr) => (tr.onclick = (e) => { if (e.target.closest('a')) return; const r = (S.risks || []).find((x) => x.id === tr.dataset.risk); if (r) riskForm(r, reload); })); }

function riskForm(r = {}, after) {
  const ed = !!r.id, can = !ed || canEditRisk(r), dis = !can;
  const items = (S.items || []).filter((x) => OPEN(x) || x.id === r.work_item_id);
  const people = S.profiles.filter((p) => p.is_active || p.id === r.owner_id);
  const n30 = new Date(); n30.setDate(n30.getDate() + 30);
  const { f, close } = modal(`${mHead(ed ? 'shield' : 'plus', ed ? `<span class="code">${esc(r.ref_code)}</span> · ${can ? 'Riski Düzenle' : 'Risk'}` : 'Yeni Risk')}
    <div class="grid2">
      ${fIn('title', 'Risk', r.title, { req: true, full: true, dis, ph: 'Ör. Tedarikçi entegrasyonu canlı tarihine yetişmeyebilir' })}
      <div class="fld"><label>Bağlı Proje / Talep</label><select name="work_item_id" ${dis ? 'disabled' : ''}><option value="">— Genel (kayda bağlı değil)</option>${items.map((x) => `<option value="${x.id}" ${x.id === r.work_item_id ? 'selected' : ''}>${esc(rc(x))} · ${esc(x.title)}</option>`).join('')}</select></div>
      ${fSel('category', 'Kategori', RCAT, r.category || 'operasyonel', { dis })}
      <div class="fld"><label>Sorumlu</label><select name="owner_id" ${dis ? 'disabled' : ''}><option value="">— Seçiniz</option>${people.map((p) => `<option value="${p.id}" ${p.id === (r.owner_id || (!ed ? S.me.id : '')) ? 'selected' : ''}>${esc(p.full_name || p.email)}</option>`).join('')}</select></div>
      ${ed ? fSel('status', 'Durum', Object.fromEntries(Object.entries(RST).map(([k, v]) => [k, v[0]])), r.status, { dis }) : '<div class="fld"></div>'}
      <div class="sub full">Değerlendirme (Olasılık × Etki)</div>
      ${fSel('probability', 'Olasılık', RPROB, String(r.probability || 3), { dis })}
      ${fSel('impact', 'Etki', RIMP, String(r.impact || 3), { dis })}
      <div class="full rscore" id="rsp"></div>
      ${fSel('target_probability', 'Önlem Sonrası Hedef Olasılık', RPROB, r.target_probability ? String(r.target_probability) : '', { dis, empty: '— Belirtilmedi' })}
      ${fSel('target_impact', 'Önlem Sonrası Hedef Etki', RIMP, r.target_impact ? String(r.target_impact) : '', { dis, empty: '— Belirtilmedi' })}
      <div class="sub full">Yanıt ve Takip</div>
      ${fSel('response', 'Yanıt Stratejisi', RRESP, r.response || 'azalt', { dis })}
      ${fIn('review_date', 'Sonraki Gözden Geçirme', r.review_date || (ed ? '' : rIso(n30)), { type: 'date', dis })}
      ${fTa('description', 'Risk Tanımı (neden → olay → sonuç)', r.description, { dis, ph: 'Ör. Tedarikçinin ekibi küçük olduğu için (neden) entegrasyon testleri gecikebilir (olay); bu durumda canlıya geçiş 1 ay kayar (sonuç).' })}
      ${fTa('trigger_note', 'Erken Uyarı İşareti', r.trigger_note, { dis, ph: 'Riskin gerçekleşmek üzere olduğunu gösteren işaret. Ör. Test ortamı teslimi 1 haftadan fazla gecikirse.' })}
      ${fTa('mitigation', 'Önlem Planı', r.mitigation, { dis, ph: 'Olasılığı ya da etkiyi düşürmek için ne yapılacak? Somut adımları aşağıdan “Önlem Aksiyonu” olarak atayın.' })}
      ${fTa('contingency', 'B Planı (gerçekleşirse ne yapılacak)', r.contingency, { dis })}
    </div>
    ${ed ? `<div class="sub" style="display:flex;align-items:center;gap:8px">${ico('task')}Önlem Aksiyonları<span class="sp" style="flex:1"></span>${can && S.actionsReady ? `<button type="button" class="btn sm" id="rac">${ico('plus')}Önlem Aksiyonu Ekle</button>` : ''}</div><div id="ral"></div>
      <div class="sub">${ico('clock')} Geçmiş</div><div id="rhis" class="rhis muted">Yükleniyor…</div>` : ''}
    <div class="form-actions">${ed && (isManager() || r.created_by === S.me.id) ? `<button type="button" class="btn ghost" id="rdel">${ico('x')}Sil</button><span class="sp"></span>` : ''}
      ${ed && can && riskOpen(r) ? `<button type="button" class="btn o" id="rrev" title="Bugün gözden geçirildi olarak işaretle, sonraki tarihi 30 gün sonraya al">${ico('check')}Gözden Geçirildi</button>` : ''}
      <button type="button" class="btn o" data-close>${can ? 'Vazgeç' : 'Kapat'}</button>${can ? `<button class="btn" type="submit">${ico('check')}Kaydet</button>` : ''}</div>`, 820);
  const sc = () => {
    const p = Number(f.probability.value), i = Number(f.impact.value), tp = Number(f.target_probability.value) || null, ti = Number(f.target_impact.value) || null;
    const t = tp || ti ? (tp || p) * (ti || i) : null;
    $('#rsp', f).innerHTML = `Mevcut skor: ${rBadge(p * i)}${t ? ` <span class="muted">→</span> Önlem sonrası hedef: ${rBadge(t)}` : ''}${p * i >= 15 ? '<br><small class="muted">Kritik riskte bağlı projenin sorumlusuna da bildirim gider.</small>' : ''}`;
  };
  ['probability', 'impact', 'target_probability', 'target_impact'].forEach((k) => f[k].addEventListener('change', sc)); sc();
  const drawActs = () => {
    const box = $('#ral', f); if (!box) return;
    const ac = riskActs(r);
    box.innerHTML = ac.length ? ac.map((a) => actRow(a, { showAssignee: true, noLink: true, noRisk: true })).join('') : `<div class="muted" style="font-size:12.5px;padding:4px 0 8px">Henüz önlem aksiyonu yok.${r.response !== 'kabul' ? ' Önlem planındaki adımları kişilere atayarak takip edin.' : ''}</div>`;
    bindActs(box, async () => { await loadActions(); drawActs(); after && after(true); });
  };
  drawActs();
  $('#rac', f) && ($('#rac', f).onclick = () => actionForm({ risk_id: r.id, work_item_id: r.work_item_id || null, action_type: 'gorev', assignee_id: r.owner_id }, async () => { await loadActions(); drawActs(); after && after(true); }));
  if (ed) (async () => {
    const { data } = await sb.from('audit_logs').select('action,old_data,new_data,changed_by,changed_at').eq('table_name', 'risks').eq('record_id', r.id).order('changed_at', { ascending: false }).limit(50);
    const box = $('#rhis', f); if (!box) return;
    const rows = (data || []).map((a) => {
      const n = a.new_data || {}, o = a.old_data || {}, ch = [];
      if (a.action === 'INSERT') ch.push(`Oluşturuldu · skor ${rBadge(n.score, true)}`);
      else {
        if (n.score !== o.score) ch.push(`Skor ${rBadge(o.score, true)} → ${rBadge(n.score, true)}`);
        if (n.status !== o.status) ch.push(`Durum: ${RST[o.status]?.[0]} → <b>${RST[n.status]?.[0]}</b>`);
        if (n.owner_id !== o.owner_id) ch.push(`Sorumlu: ${esc(pname(o.owner_id))} → ${esc(pname(n.owner_id))}`);
        if (n.last_review_at !== o.last_review_at) ch.push('Gözden geçirildi');
        else if (n.review_date !== o.review_date) ch.push(`Gözden geçirme tarihi: ${fD(n.review_date)}`);
        if (n.response !== o.response) ch.push(`Yanıt: ${RRESP_S[n.response]}`);
        if (!ch.length) ch.push('Bilgiler güncellendi');
      }
      return `<div class="rh"><small>${fDT(a.changed_at)} · ${esc(pname(a.changed_by))}</small><span>${ch.join(' · ')}</span></div>`;
    });
    box.innerHTML = rows.join('') || 'Kayıt yok.';
  })();
  $('#rrev', f) && ($('#rrev', f).onclick = async () => {
    const d = new Date(); d.setDate(d.getDate() + 30);
    const { error } = await sb.from('risks').update({ last_review_at: new Date().toISOString(), review_date: rIso(d) }).eq('id', r.id);
    if (error) return toast(trErr(error), true);
    toast(`${r.ref_code} gözden geçirildi. Sonraki tarih: ${fD(rIso(d))}`); close(); after && after();
  });
  $('#rdel', f) && ($('#rdel', f).onclick = async () => {
    const ac = riskActs(r).length;
    if (!confirm(`${r.ref_code} · “${r.title}” riski silinsin mi?${ac ? `\n\nBağlı ${ac} önlem aksiyonu silinmez, yalnızca riskle bağlantısı kalkar.` : ''}`)) return;
    const { data, error } = await sb.from('risks').delete().eq('id', r.id).select('id');
    if (error || !data?.length) return toast(error ? trErr(error) : 'Bu riski silme yetkiniz yok.', true);
    toast(`${r.ref_code} silindi.`); close(); after && after();
  });
  f.onsubmit = async (e) => {
    e.preventDefault();
    if (!can) return close();
    const t = (k) => f[k].value.trim() || null, nn = (k) => (f[k].value ? Number(f[k].value) : null);
    const v = { title: f.title.value.trim(), work_item_id: f.work_item_id.value || null, category: f.category.value, owner_id: f.owner_id.value || null, probability: nn('probability'), impact: nn('impact'),
      target_probability: nn('target_probability'), target_impact: nn('target_impact'), response: f.response.value, review_date: f.review_date.value || null,
      description: t('description'), trigger_note: t('trigger_note'), mitigation: t('mitigation'), contingency: t('contingency') };
    if (ed) v.status = f.status.value;
    if (!v.title) return toast('Risk başlığı zorunlu.', true);
    if (!v.owner_id) return toast('Riskin bir sorumlusu olmalı.', true);
    const btn = $('button[type=submit]', f); btn.disabled = true;
    const q = ed ? sb.from('risks').update(v).eq('id', r.id) : sb.from('risks').insert({ ...v, created_by: S.me.id });
    const { data, error } = await q.select('id,ref_code').single();
    btn.disabled = false;
    if (error) return toast(trErr(error), true);
    toast(ed ? `${data.ref_code} güncellendi.` : `${data.ref_code} eklendi${v.owner_id !== S.me.id ? ', ' + pname(v.owner_id) + ' kişisine bildirildi' : ''}.`);
    close(); after && after();
  };
  if (!dis) f.title.focus();
}

async function viewRisks(main, q) {
  await Promise.all([loadItems(), loadActions().catch(() => {}), loadRisks()]);
  const st = JSON.parse(sessionStorage.getItem('ssy_rsk') || '{}');
  const F = { d: st.d || 'acik', m: st.m || 'cur', kayit: q.get('kayit') || '', cat: '', kisi: '', lvl: '', q: '', cell: null };
  const draw = () => {
    sessionStorage.setItem('ssy_rsk', JSON.stringify({ d: F.d, m: F.m }));
    const all = S.risks, open = all.filter(riskOpen);
    const base = all.filter((r) => (F.d === 'acik' ? riskOpen(r) : F.d === 'hepsi' ? true : r.status === F.d) && (!F.kayit || r.work_item_id === F.kayit) && (!F.cat || r.category === F.cat) && (!F.kisi || r.owner_id === F.kisi) && (!F.lvl || rLvl(r.score)[1] === Number(F.lvl)));
    const pv = (r) => (F.m === 'tgt' ? r.target_probability || r.probability : r.probability), iv = (r) => (F.m === 'tgt' ? r.target_impact || r.impact : r.impact);
    const qq = F.q.toLocaleLowerCase('tr');
    const list = base.filter((r) => (!F.cell || (pv(r) === F.cell.p && iv(r) === F.cell.i)) && (!qq || `${r.ref_code} ${r.title} ${r.description || ''} ${r.mitigation || ''}`.toLocaleLowerCase('tr').includes(qq)));
    const crit = open.filter((r) => r.score >= 15).length, revL = open.filter(riskRevLate).length, noOwn = open.filter((r) => !r.owner_id).length;
    const actL = (S.actions || []).filter((a) => a.risk_id && actLate(a) && open.some((r) => r.id === a.risk_id)).length;
    const noAct = open.filter((r) => r.response !== 'kabul' && !riskActs(r).length).length;
    const itemsW = [...new Set(all.map((r) => r.work_item_id).filter(Boolean))].map(itemById).filter(Boolean);
    const owners = [...new Set(all.map((r) => r.owner_id).filter(Boolean))];
    const top = [...open].sort((a, b) => b.score - a.score || (a.review_date || '9').localeCompare(b.review_date || '9')).slice(0, 6);
    const avg = open.length ? open.reduce((s, r) => s + r.score, 0) / open.length : 0, avgT = open.length ? open.reduce((s, r) => s + (riskTgt(r) || r.score), 0) / open.length : 0;
    main.innerHTML = `<div class="ph"><div><h1>Risk Kaydı</h1><p>Proje ve taleplerin riskleri: olasılık × etki değerlendirmesi, sorumlu, önlem aksiyonları ve düzenli gözden geçirme. Sorumlulara bildirim ve günlük e-posta özetiyle hatırlatma gider.</p></div><span class="sp"></span>
      <button class="btn o" id="rexp">${ico('doc')}Excel'e Aktar</button><button class="btn" id="rnew">${ico('plus')}Yeni Risk</button></div>
      <div class="kpis">${kpiH('', 'b', 'shield', 'Açık Risk', open.length, `<small>${all.length - open.length} kapanmış / gerçekleşmiş</small>`)}${kpiH('', crit ? 'r' : 'g', 'warn', 'Kritik Risk', crit, `<small>skor 15 ve üstü · ort. skor ${avg.toLocaleString('tr-TR', { maximumFractionDigits: 1 })}${avgT && avgT < avg ? ` → hedef ${avgT.toLocaleString('tr-TR', { maximumFractionDigits: 1 })}` : ''}</small>`)}${kpiH('', revL ? 'y' : 'g', 'clock', 'Gözden Geçirmesi Geciken', revL, `<small>${noOwn ? noOwn + ' risk sorumlusuz · ' : ''}${noAct} riskte önlem aksiyonu yok</small>`)}${kpiH('', actL ? 'r' : 'g', 'task', 'Geciken Önlem Aksiyonu', actL, `<small>${(S.actions || []).filter((a) => a.risk_id && a.status === 'acik').length} açık önlem aksiyonu</small>`)}</div>
      <div class="rgrid">
        <div class="card"><div class="ch">${ico('chart')}Isı Haritası<span class="sp"></span><div class="seg" id="rhm"><a data-k="cur" class="${F.m === 'cur' ? 'on' : ''}">Mevcut</a><a data-k="tgt" class="${F.m === 'tgt' ? 'on' : ''}">Önlem sonrası</a></div></div>
          ${heatMap(base, F.m, F.cell)}<p class="muted" style="font-size:12px;margin:8px 0 0">${F.cell ? `Seçili hücre: Olasılık ${F.cell.p} × Etki ${F.cell.i}. <a id="rclr">Seçimi kaldır</a>` : 'Bir hücreye tıklayarak listeyi o risklere göre süzün. “Önlem sonrası” görünüm, hedef olasılık/etki girilmiş riskleri yeni yerinde gösterir.'}</p></div>
        <div class="card"><div class="ch">${ico('warn')}En Yüksek Açık Riskler</div>${top.length ? `<div class="blk">${top.map((r) => { const w = r.work_item_id && itemById(r.work_item_id); return `<a class="bi" data-top="${r.id}"><div><b>${esc(r.title)}</b><br><small>${esc(r.ref_code)}${w ? ' · ' + esc(rc(w)) : ''} · ${esc(pname(r.owner_id))}${riskRevLate(r) ? ' · <span class="late">gözden geçirme gecikti</span>' : ''}</small></div>${rBadge(r.score)}</a>`; }).join('')}</div>` : '<div class="empty">Açık risk yok.</div>'}</div>
      </div>
      <div class="filters" style="margin-top:14px"><div class="seg" id="rds">${[['acik', 'Açık'], ['gerceklesti', 'Gerçekleşen'], ['kapandi', 'Kapanan'], ['hepsi', 'Tümü']].map(([k, l]) => `<a data-k="${k}" class="${F.d === k ? 'on' : ''}">${l}</a>`).join('')}</div>
        <select id="rkayit"><option value="">Tüm proje / talepler</option>${itemsW.map((w) => `<option value="${w.id}" ${w.id === F.kayit ? 'selected' : ''}>${esc(rc(w))} · ${esc(w.title)}</option>`).join('')}</select>
        <select id="rcat">${opts(RCAT, F.cat, 'Tüm kategoriler')}</select>
        <select id="rkisi"><option value="">Tüm sorumlular</option>${owners.map((id) => `<option value="${id}" ${id === F.kisi ? 'selected' : ''}>${esc(pname(id))}</option>`).join('')}</select>
        <select id="rlvl"><option value="">Tüm seviyeler</option>${[4, 3, 2, 1].map((n) => `<option value="${n}" ${String(n) === F.lvl ? 'selected' : ''}>${['', 'Düşük', 'Orta', 'Yüksek', 'Kritik'][n]}</option>`).join('')}</select>
        <input id="rq" placeholder="Ara…" value="${esc(F.q)}"></div>
      <div class="card" style="margin-top:10px" id="rlist">${riskTable(list, { empty: all.length ? 'Bu filtreye uyan risk yok.' : 'Henüz risk kaydı yok. “Yeni Risk” ile ekleyin ya da proje detayından ekleyin.' })}</div>`;
    const re = async (keep) => { await Promise.all([loadRisks(), keep ? null : loadActions().catch(() => {})]); draw(); };
    bindRisks($('#rlist'), re);
    $$('[data-top]').forEach((a) => (a.onclick = () => { const r = S.risks.find((x) => x.id === a.dataset.top); r && riskForm(r, re); }));
    $('#rnew').onclick = () => riskForm(F.kayit ? { work_item_id: F.kayit } : {}, re);
    $$('#rhm a').forEach((a) => (a.onclick = () => { F.m = a.dataset.k; draw(); }));
    $$('#rds a').forEach((a) => (a.onclick = () => { F.d = a.dataset.k; draw(); }));
    $$('[data-hp]').forEach((b) => (b.onclick = () => { const c = { p: Number(b.dataset.hp), i: Number(b.dataset.hi) }; F.cell = F.cell && F.cell.p === c.p && F.cell.i === c.i ? null : c; draw(); }));
    $('#rclr') && ($('#rclr').onclick = () => { F.cell = null; draw(); });
    $('#rkayit').onchange = (e) => { F.kayit = e.target.value; draw(); };
    $('#rcat').onchange = (e) => { F.cat = e.target.value; draw(); };
    $('#rkisi').onchange = (e) => { F.kisi = e.target.value; draw(); };
    $('#rlvl').onchange = (e) => { F.lvl = e.target.value; draw(); };
    let tq; $('#rq').oninput = (e) => { clearTimeout(tq); tq = setTimeout(() => { F.q = e.target.value; draw(); const i = $('#rq'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 300); };
    $('#rexp').onclick = () => csvDl('Risk_Kaydi', [['No', (r) => r.ref_code], ['Risk', (r) => r.title], ['Bağlı Kayıt', (r) => { const w = r.work_item_id && itemById(r.work_item_id); return w ? `${rc(w)} ${w.title}` : ''; }], ['Kategori', (r) => RCAT[r.category]], ['Olasılık', (r) => r.probability], ['Etki', (r) => r.impact], ['Skor', (r) => r.score], ['Seviye', (r) => rLvl(r.score)[0]], ['Hedef Skor', (r) => riskTgt(r) ?? ''], ['Yanıt', (r) => RRESP_S[r.response]], ['Sorumlu', (r) => (r.owner_id ? pname(r.owner_id) : '')], ['Durum', (r) => RST[r.status][0]], ['Gözden Geçirme', (r) => (r.review_date ? fD(r.review_date) : '')], ['Önlem Aksiyonu (biten/toplam)', (r) => { const a = riskActs(r); return a.length ? `${a.filter((x) => x.status === 'tamamlandi').length}/${a.length}` : ''; }], ['Risk Tanımı', (r) => r.description || ''], ['Erken Uyarı', (r) => r.trigger_note || ''], ['Önlem Planı', (r) => r.mitigation || ''], ['B Planı', (r) => r.contingency || '']], list);
  };
  draw();
  const want = q.get('r') && S.risks.find((x) => x.ref_code === q.get('r'));
  if (want) riskForm(want, async () => { await Promise.all([loadRisks(), loadActions().catch(() => {})]); draw(); });
}

// ---------------------------------------------------------------- HAFTALIK PAYDAŞ DURUM RAPORU
// Üst düzey projeler için haftalık durum: otomatik RAG (yeşil/sarı/kırmızı) + sorumlunun elle girdiği özet.
const RAGS = { kirmizi: ['Kırmızı', 'k3', 'Sorunlu: müdahale gerekiyor'], sari: ['Sarı', 'k2', 'Dikkat: risk altında'], yesil: ['Yeşil', 'k1', 'Yolunda'] };
const RAG_ORD = { kirmizi: 0, sari: 1, yesil: 2 };
const wkMon = (d) => { const x = new Date(d); x.setHours(12, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return isoD(x); };
const wkAdd = (iso, n) => { const x = new Date(iso + 'T12:00:00'); x.setDate(x.getDate() + n); return isoD(x); };
const wkRag = (p) => p.manual?.rag || p.auto_rag;
const wkCan = (p) => isManager() || (S.me?.is_active && (p.owner_id === S.me.id || (itemById(p.id) && canEdit(itemById(p.id)))));
const wkFn = async (body) => {
  const { data, error } = await sb.functions.invoke('weekly-report', { body });
  if (error) { let m = error.message; try { const j = await error.context.json(); m = j.error || m; } catch (e) {} throw new Error(m); }
  return data;
};
const ragPill = (k, auto) => `<span class="kst ${RAGS[k][1]}" title="${esc(RAGS[k][2])}">${RAGS[k][0]}${auto ? ' · otomatik' : ''}</span>`;
// Haftalık rapora WBS özeti: bu hafta biten, önümüzdeki hafta başlayacak, geciken görevler ve sıradaki kilometre taşı
async function wkWbs(R) {
  const ps = R.projects || []; if (!ps.length) return;
  // alt projeler: ana proje kartının içinde, o hafta WBS hareketi varsa gösterilir
  const subs = (S.items || []).filter((w) => w.parent_id && PLAN_TYPES.includes(w.item_type) && w.status !== 'iptal' && ps.some((p) => p.id === w.parent_id));
  const ids = [...ps.map((p) => p.id), ...subs.map((w) => w.id)];
  const { data } = await rawFrom('wbs_items').select('id,work_item_id,parent_id,title,start_date,end_date,progress,is_milestone,actual_end').in('work_item_id', ids);
  if (!data?.length) return;
  const par = new Set(data.map((r) => r.parent_id).filter(Boolean)), t0 = isoToday();
  const ws = R.week_start, we = R.week_end, ns = addD(we, 1), ne = addD(we, 7), mse = addD(we, 14);
  const calc = (id) => {
    const L = data.filter((r) => r.work_item_id === id && !par.has(r.id)); if (!L.length) return null;
    const it = itemById(id), done = (r) => Number(r.progress) >= 100;
    const ms = L.filter((r) => r.is_milestone && !done(r)).sort((a, b) => (a.end_date < b.end_date ? -1 : 1))[0];
    return { n: L.length, pct: it?.progress_pct != null ? Math.round(Number(it.progress_pct)) : null,
      s: L.map((r) => r.start_date).sort()[0], e: L.map((r) => r.end_date).sort().pop(),
      doneW: L.filter((r) => done(r) && r.actual_end >= ws && r.actual_end <= we),
      nowW: L.filter((r) => !done(r) && r.start_date <= we && r.end_date >= ws && r.end_date >= t0),
      nextW: L.filter((r) => !done(r) && r.start_date >= ns && r.start_date <= ne),
      late: L.filter((r) => !done(r) && r.end_date < t0), ms };
  };
  ps.forEach((p) => {
    p.wbs = calc(p.id);
    if (p.wbs?.pct != null && !(p.manual || {}).progress) p.progress = p.wbs.pct;
    // alt proje WBS'i yalnızca "günü geldiğinde": bu hafta biten/süren/geciken iş, gelecek hafta başlayan iş ya da 2 hafta içinde kilometre taşı
    p.subWbs = subs.filter((w) => w.parent_id === p.id).map((w) => ({ w, x: calc(w.id) }))
      .filter(({ x }) => x && (x.doneW.length || x.nowW.length || x.late.length || x.nextW.length || (x.ms && x.ms.end_date <= mse)))
      .sort((a, b) => b.x.late.length - a.x.late.length || String(a.x.s).localeCompare(String(b.x.s)));
  });
}
const wkSubH = (p) => {
  const A = p.subWbs || []; if (!A.length) return '';
  const ls = (a) => a.slice(0, 2).map((r) => esc(r.title)).join(' · ') + (a.length > 2 ? ` <span class="muted">+${a.length - 2}</span>` : '');
  const one = ({ w, x }) => `<div class="wk-sub${x.late.length ? ' bad' : ''}"><a class="wk-subt" href="#/wbs?p=${w.item_no}"><span class="code">${esc(rc(w))}</span>${esc(w.title)}</a>
    <span class="wk-subp"><span class="wk-bar"><u style="width:${Math.max(2, Math.min(100, x.pct || 0))}%"></u></span><b>%${x.pct ?? 0}</b><span class="muted">${fD(x.s)} → ${fD(x.e)}</span></span>
    <div class="wk-subl">${x.doneW.length ? `<div><b>Bu hafta biten ${x.doneW.length}:</b> ${ls(x.doneW)}</div>` : ''}${x.nowW.length ? `<div><b>Bu hafta süren ${x.nowW.length}:</b> ${ls(x.nowW)}</div>` : ''}${x.nextW.length ? `<div><b>Önümüzdeki hafta ${x.nextW.length}:</b> ${ls(x.nextW)}</div>` : ''}${x.late.length ? `<div class="late"><b>Geciken ${x.late.length}:</b> ${ls(x.late)}</div>` : ''}${x.ms ? `<div>◆ ${esc(x.ms.title)} <span class="wk-d">${fD(x.ms.end_date)}</span></div>` : ''}</div></div>`;
  return `<div class="wk-subs"><span class="wk-lbl">Alt projeler · WBS<em>sistemden</em></span>${A.slice(0, 4).map(one).join('')}${A.length > 4 ? `<div class="muted" style="font-size:12px">+${A.length - 4} alt projede daha hareket var · <a href="#/wbs">WBS Planları</a></div>` : ''}</div>`;
};
const wkWbsH = (p) => {
  const x = p.wbs; if (!x) return wkSubH(p);
  const ls = (a) => a.slice(0, 3).map((r) => esc(r.title)).join(' · ') + (a.length > 3 ? ` <span class="muted">+${a.length - 3}</span>` : '');
  return `<div class="wk-wbs"><span class="wk-lbl">WBS${x.pct != null ? ` · %${x.pct}` : ''}<em>sistemden</em></span><div>
    ${x.doneW.length ? `<div><b>Bu hafta biten ${x.doneW.length}:</b> ${ls(x.doneW)}</div>` : ''}
    ${x.nextW.length ? `<div><b>Önümüzdeki hafta başlayacak ${x.nextW.length}:</b> ${ls(x.nextW)}</div>` : ''}
    ${x.late.length ? `<div class="late"><b>Geciken ${x.late.length} görev:</b> ${ls(x.late)}</div>` : ''}
    ${x.ms ? `<div>◆ <b>Sıradaki kilometre taşı:</b> ${esc(x.ms.title)} <span class="wk-d">${fD(x.ms.end_date)}</span></div>` : ''}
    ${!x.doneW.length && !x.nextW.length && !x.late.length && !x.ms ? '<div class="muted">Bu hafta WBS hareketi yok.</div>' : ''}</div></div>${wkSubH(p)}`;
};
function wkCard(p, ws) {
  const k = wkRag(p), m = p.manual || {}, n = p.n || {}, prog = m.progress ?? p.progress, done = p.status === 'tamamlandi';
  const worse = p.prev_rag && p.prev_rag !== k ? RAG_ORD[k] < RAG_ORD[p.prev_rag] : null;
  const tr = worse == null ? '' : `<span class="wk-tr ${worse ? 'dn' : 'up'}" title="Geçen hafta ${RAGS[p.prev_rag][0]}">${worse ? '▼ kötüleşti' : '▲ iyileşti'}</span>`;
  const doneT = m.done_text ? esc(m.done_text) : (p.closed_week || []).map(esc).join(' · ');
  const nextT = m.next_text ? esc(m.next_text) : (p.upcoming || []).map((u) => `${esc(u.t)} <span class="wk-d">${fD(u.d)}</span>`).join(' · ') || esc(p.next_action || '');
  const issT = m.issues_text ? esc(m.issues_text) : '';
  const sec = (t, v, auto, cls = '') => (v ? `<div class="wk-sec ${cls}"><span class="wk-lbl">${t}${auto ? '<em>sistemden</em>' : ''}</span><div>${v}</div></div>` : '');
  const due = p.due ? fD(p.due) : p.est_due ? `<span class="est">~${fD(p.est_due)}</span>` : '<span class="muted">bitiş yok</span>';
  const lbl = done ? 'Tamamlandı' : RAGS[k][0];
  const b = Number(p.budget) || 0, r = p.cost?.real || 0, bpc = b ? (r / b) * 100 : null;
  const money = b || r || p.cost?.plan ? `<div class="wk-mn">${ico('money')}<span>Harcanan <b>${moneyK(r)}</b>${b ? ` / ${moneyK(b)} <span class="kst ${budCls(bpc)}">%${Math.round(bpc)}</span>` : ' <span class="muted">· bütçe yok</span>'}${p.cost?.plan ? ` <span class="muted">· planlanan ${moneyK(p.cost.plan)}</span>` : ''}</span></div>` : '';
  const body = sec('Bu hafta', doneT, !m.done_text) + sec('Önümüzdeki hafta', nextT, !m.next_text) + sec('Sorun / destek', issT, false, 'iss');
  const stat = (v, l, bad) => `<span class="wk-st ${bad ? 'bad' : ''}"><b>${v}</b>${l}</span>`;
  return `<div class="card wk wk-${done ? 'done' : k}" data-wk="${p.id}">
    <div class="wk-top"><span class="wk-rag"><i></i>${lbl}${!done && !m.rag ? '<em>otomatik</em>' : ''}</span>${tr}<span class="sp"></span>
      ${m.rag ? `<small class="wk-upd ok" title="${fDT(m.updated_at)}">${ico('check')}${esc(p.manual_by || 'Güncellendi')}</small>` : !done ? `<small class="wk-upd">${ico('clock')}Güncellenmedi</small>` : ''}</div>
    <a class="wk-t" href="#/kayit/${p.no}"><span class="code">${esc(p.code)}</span>${esc(p.title)}</a>
    <div class="wk-meta"><span class="av s">${esc(initials(p.owner || '—'))}</span><span>${esc(p.owner || '—')}</span><span class="wk-dot">·</span><span>${p.status === 'planlama' && p.est_start ? `<span class="est">~${fD(p.est_start)}</span>` : fD(p.start)} → ${due}</span></div>
    ${prog != null ? `<div class="wk-pg"><div class="wk-bar"><u style="width:${Math.max(2, Math.min(100, prog))}%"></u></div><b>%${prog}</b></div>` : ''}
    ${!done && p.reasons?.length ? `<div class="wk-rs">${p.reasons.map((x) => `<span>${ico('warn')}${esc(x)}</span>`).join('')}</div>` : ''}
    ${m.summary ? `<p class="wk-sum">${esc(m.summary)}</p>` : ''}
    ${body ? `<div class="wk-body">${body}</div>` : `<div class="wk-empty">Bu hafta için not yok${wkCan(p) && !done ? ' · durumu güncelleyerek kısa bir özet ekleyin' : ''}.</div>`}
    ${wkWbsH(p)}
    ${money}
    <div class="wk-ft"><div class="wk-sts">${stat(n.acts_open || 0, 'açık aksiyon')}${stat(n.acts_late || 0, 'geciken', n.acts_late)}${stat(n.acts_closed_week || 0, 'kapanan')}${n.acts_wait ? stat(n.acts_wait, 'onayda') : ''}${stat(n.risks_open || 0, 'risk', n.risks_crit)}</div>
      ${wkCan(p) ? `<button class="btn sm ${m.rag ? 'o' : ''} noprint" data-wku="${p.id}">${ico('edit')}${m.rag ? 'Düzenle' : 'Güncelle'}</button>` : ''}</div>
  </div>`;
}
function wkForm(p, ws, after) {
  const m = p.manual || {}, a = p.auto_rag, cur = m.rag || a;
  const { f, close } = modal(`${mHead('edit', `<span class="code">${esc(p.code)}</span> · Haftalık Durum`)}
    <p class="muted" style="margin:0 0 10px;font-size:12.5px">${esc(p.title)} · ${fD(ws)} – ${fD(wkAdd(ws, 6))} haftası</p>
    <div class="wkauto"><b>Sistemin önerisi:</b> ${ragPill(a)}${p.reasons?.length ? `<ul>${p.reasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>` : '<span class="muted"> Gecikme, blokaj ya da yüksek risk yok.</span>'}</div>
    <div class="fld full"><label>Bu haftaki durum *</label><div class="wkrad">${Object.entries(RAGS).map(([k, v]) => `<label><input type="radio" name="rag" value="${k}" ${k === cur ? 'checked' : ''}><span class="kst ${v[1]}">${v[0]}</span><small>${v[2]}</small></label>`).join('')}</div></div>
    <div class="grid2">
      ${fIn('progress', 'İlerleme (%)', m.progress ?? p.progress ?? '', { type: 'number', ph: 'Ör. 60' })}<div class="fld"></div>
      ${fTa('summary', 'Kısa özet (yönetime tek cümle)', m.summary, { ph: 'Ör. Gölcük canlı geçişi planlandığı gibi ilerliyor, terminal teslimatı bekleniyor.' })}
      <div class="fld full"><label>Bu hafta yapılanlar <a class="wkfill" data-fill="done">Kapanan işlerden doldur</a></label><textarea name="done_text">${esc(m.done_text || '')}</textarea></div>
      <div class="fld full"><label>Önümüzdeki hafta <a class="wkfill" data-fill="next">Yaklaşan aksiyonlardan doldur</a></label><textarea name="next_text">${esc(m.next_text || '')}</textarea></div>
      <div class="fld full"><label>Sorun / destek ihtiyacı <a class="wkfill" data-fill="iss">Sistem gerekçelerinden doldur</a></label><textarea name="issues_text" placeholder="Yönetimden karar ya da destek beklenen konular">${esc(m.issues_text || '')}</textarea></div>
    </div>
    <p class="muted" style="font-size:11.5px">Boş bırakılan bölümler raporda sistemdeki verilerle (bu hafta kapanan aksiyonlar, yaklaşan aksiyonlar) otomatik doldurulur.</p>
    <div class="form-actions">${m.id && isManager() ? `<button type="button" class="btn ghost" id="wkdel">${ico('x')}Elle Girişi Kaldır</button>` : ''}<span class="sp"></span>
      <button type="button" class="btn o" data-close>Vazgeç</button><button class="btn" type="submit">${ico('check')}Kaydet</button></div>`, 720);
  const fill = { done: () => (p.closed_week || []).map((t) => '• ' + t).join('\n'), next: () => (p.upcoming || []).map((u) => `• ${u.t} (${fD(u.d)})`).join('\n') || (p.next_action ? '• ' + p.next_action : ''), iss: () => (p.reasons || []).map((t) => '• ' + t).join('\n') };
  const tgt = { done: 'done_text', next: 'next_text', iss: 'issues_text' };
  $$('[data-fill]', f).forEach((x) => (x.onclick = () => { const ta = $(`[name=${tgt[x.dataset.fill]}]`, f), v = fill[x.dataset.fill](); if (!v) return toast('Doldurulacak sistem verisi yok.'); ta.value = ta.value.trim() ? ta.value.trim() + '\n' + v : v; }));
  f.onsubmit = async (e) => {
    e.preventDefault();
    const v = readForm(f).w;
    if (v.progress != null && (v.progress < 0 || v.progress > 100)) return toast('İlerleme 0–100 arasında olmalı.', true);
    const row = { work_item_id: p.id, week_start: ws, rag: v.rag, auto_rag: a, progress: v.progress ?? null, summary: v.summary, done_text: v.done_text, next_text: v.next_text, issues_text: v.issues_text };
    const { error } = await sb.from('weekly_status').upsert(row, { onConflict: 'work_item_id,week_start' });
    if (error) return toast(trErr(error), true);
    toast('Haftalık durum kaydedildi.'); close(); after && after();
  };
  $('#wkdel', f) && ($('#wkdel', f).onclick = async () => {
    if (!confirm('Bu haftaki elle girilmiş durum silinsin mi? Rapor otomatik duruma döner.')) return;
    const { error } = await sb.from('weekly_status').delete().eq('id', m.id);
    if (error) return toast(trErr(error), true);
    toast('Elle giriş kaldırıldı.'); close(); after && after();
  });
}
async function wkSettings() {
  const { f, close } = modal(`${mHead('gear', 'Haftalık Rapor E-postaları')}<div id="wkst" class="muted">Yükleniyor…</div>`, 720);
  let st;
  try { st = await wkFn({ mode: 'status' }); } catch (e) { $('#wkst', f).innerHTML = esc(e.message); return; }
  const s = st.settings || {}, sc = st.scopes || [];
  const people = S.profiles.filter((p) => p.is_active && p.role !== 'kisi').sort((a, b) => (a.full_name || '').localeCompare(b.full_name || '', 'tr'));
  const DAYS = { 1: 'Pazartesi', 2: 'Salı', 3: 'Çarşamba', 4: 'Perşembe', 5: 'Cuma', 6: 'Cumartesi', 7: 'Pazar' };
  const ROLE_T = { admin: 'yönetici', manager: 'yönetici', ssgy: 'SSGY', sirket: 'şirket kullanıcısı' };
  const cur0 = S.co && sc.some((x) => x.scope === S.co) ? S.co : 'grup';
  const lastOf = (x) => (st.log || []).find((l) => l.status === 'ok' && (x.scope === 'grup' ? l.kind === 'grup' : l.company_id === x.scope));
  const pane = (x) => {
    const sel = new Set(x.cfg?.recipients || []), co = x.scope === 'grup' ? null : coById(x.scope);
    const list = co ? people.filter((p) => p.role !== 'sirket' || p.company_id === co.id) : people.filter((p) => p.role !== 'sirket');
    const last = lastOf(x);
    return `<div class="wkpane" data-pane="${x.scope}" ${x.scope === cur0 ? '' : 'hidden'}>
      <p class="muted" style="font-size:12.5px;margin:0 0 8px">${co ? `${esc(co.name)} projelerinin haftalık durum raporu (şirket logosuyla). Şirkette proje yoksa gönderilmez.` : 'Dört şirketin genel özeti: proje ve talep sayıları, dönem maliyetleri ve IT faturaları, riskli projeler ve talepler.'}</p>
      <label class="chk"><input type="checkbox" name="en" ${x.enabled ? 'checked' : ''}>Bu raporu gönder</label>
      <div class="fld full" style="margin-top:8px"><label>Alıcılar <small class="muted">(hiçbiri seçilmezse Yönetici ve SSGY ekibi)</small></label><div class="wkppl">${list.map((p) => `<label class="chk"><input type="checkbox" name="rcp" value="${p.id}" ${sel.has(p.id) ? 'checked' : ''}>${esc(p.full_name || p.email)} <small class="muted">${ROLE_T[p.role] || ''}</small></label>`).join('') || '<span class="muted">Kullanıcı yok.</span>'}</div></div>
      <div class="fld full"><label>Sistemde kullanıcısı olmayan paydaşlar <small class="muted">(her satıra bir e-posta)</small></label><textarea name="extra" placeholder="ornek@kizilay.org.tr">${esc((x.cfg?.extra_emails || []).join('\n'))}</textarea></div>
      <p class="muted" style="font-size:12px">Şu an gidecek: <b>${x.recipients.length}</b> kişi${x.recipients.length ? ` (${x.recipients.map(esc).join(', ')})` : ''}. ${last ? `Son gönderim: ${fDT(last.sent_at)}.` : 'Henüz gönderilmedi.'}</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="btn sm ghost" data-test="${x.scope}">${ico('mail')}Bana test gönder</button><button type="button" class="btn sm ghost" data-pv="${x.scope}">${ico('eye')}Önizle</button></div>
    </div>`;
  };
  $('#wkst', f).outerHTML = `<div>
    ${st.configured ? '' : '<div class="kc rej" style="margin-bottom:10px">E-posta gönderici henüz ayarlanmamış (Kullanıcılar › E-posta Ayarları). Rapor ekranda çalışır, ancak e-posta gönderilemez.</div>'}
    <label class="chk"><input type="checkbox" name="enabled" ${s.enabled ? 'checked' : ''}>Haftalık raporları otomatik gönder</label>
    <div class="grid2" style="margin-top:8px">${fSel('day', 'Gönderim günü', DAYS, String(s.day || 5))}${fSel('hour', 'Saat', Object.fromEntries(Array.from({ length: 15 }, (_, i) => [String(i + 7), String(i + 7).padStart(2, '0') + ':00'])), String(s.hour ?? 16))}</div>
    <p class="muted" style="font-size:12px;margin:2px 0 10px">Tüm raporlar aynı gün ve saatte, haftada bir kez gider.</p>
    <div class="seg wktabs">${sc.map((x) => `<a data-tab="${x.scope}" class="${x.scope === cur0 ? 'on' : ''}">${x.scope === 'grup' ? 'Denge Grubu özeti' : esc(coShort(coById(x.scope)))}${x.enabled ? '' : ' <small class="muted">(kapalı)</small>'}</a>`).join('')}</div>
    <div class="wkpanes">${sc.map(pane).join('')}</div>
    <div class="form-actions"><span class="sp"></span><button type="button" class="btn o" data-close>Vazgeç</button><button class="btn" type="submit">${ico('check')}Kaydet</button></div></div>`;
  $$('[data-close]', f).forEach((b) => (b.onclick = close));
  $$('[data-tab]', f).forEach((a) => (a.onclick = () => { $$('[data-tab]', f).forEach((x) => x.classList.toggle('on', x === a)); $$('[data-pane]', f).forEach((p) => (p.hidden = p.dataset.pane !== a.dataset.tab)); }));
  $$('[data-pv]', f).forEach((b) => (b.onclick = () => wkPreview(null, b.dataset.pv)));
  $$('[data-test]', f).forEach((b) => (b.onclick = async () => {
    b.disabled = true;
    try { const r = await wkFn({ mode: 'test', scope: b.dataset.test }); toast(`Test raporu ${r.to} adresine gönderildi.`); } catch (err) { toast(err.message, true); }
    b.disabled = false;
  }));
  f.onsubmit = async (e) => {
    e.preventDefault();
    const g = { enabled: $('[name=enabled]', f).checked, day: Number($('[name=day]', f).value), hour: Number($('[name=hour]', f).value) };
    for (const p of $$('[data-pane]', f)) {
      const { error } = await sb.rpc('set_weekly_settings', { p: { ...g, scope: p.dataset.pane, scope_enabled: $('[name=en]', p).checked, recipients: $$('[name=rcp]:checked', p).map((x) => x.value), extra_emails: $('[name=extra]', p).value.split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean) } });
      if (error) return toast(trErr(error), true);
    }
    toast(g.enabled ? `Kaydedildi. Raporlar her ${DAYS[g.day].toLocaleLowerCase('tr')} ${String(g.hour).padStart(2, '0')}:00'de gönderilecek.` : 'Kaydedildi. Otomatik gönderim kapalı.'); close();
  };
}
async function wkPreview(ws, scope) {
  scope = scope || S.co || 'grup';
  const { f } = modal(`${mHead('mail', 'E-posta Önizleme')}<div id="wkpv" class="muted">Hazırlanıyor…</div>`, 780);
  try {
    const r = await wkFn({ mode: 'preview', week: ws, scope });
    $('#wkpv', f).outerHTML = `<p class="muted" style="margin:0 0 8px;font-size:12.5px">Konu: <b>${esc(r.subject)}</b></p><iframe class="wkif" sandbox="allow-popups allow-popups-to-escape-sandbox" title="Önizleme"></iframe>`;
    $('.wkif', f).srcdoc = r.html;
  } catch (e) { $('#wkpv', f).textContent = e.message; }
}
async function viewWeekly(main, q) {
  await loadItems();
  const st = JSON.parse(sessionStorage.getItem('ssy_wk') || '{}');
  const F = { ws: wkMon(q.get('w') ? q.get('w') + 'T12:00:00' : new Date()), rag: '', mine: !!st.mine };
  const thisW = wkMon(new Date());
  let R;
  const load = async () => { const { data, error } = await sb.rpc('weekly_report', { p_week: F.ws, p_company: S.co }); if (error) throw error; R = data; await wkWbs(R).catch(() => {}); };
  const draw = () => {
    sessionStorage.setItem('ssy_wk', JSON.stringify({ mine: F.mine }));
    const ps = R.projects || [], open = ps.filter((p) => p.status !== 'tamamlandi');
    const c = { kirmizi: 0, sari: 0, yesil: 0 }; open.forEach((p) => c[wkRag(p)]++);
    const upd = open.filter((p) => p.manual?.rag).length, doneW = ps.length - open.length;
    const list = ps.filter((p) => (!F.rag || (p.status !== 'tamamlandi' && wkRag(p) === F.rag)) && (!F.mine || p.owner_id === S.me.id))
      .sort((a, b) => (a.status === 'tamamlandi') - (b.status === 'tamamlandi') || RAG_ORD[wkRag(a)] - RAG_ORD[wkRag(b)] || String(a.code).localeCompare(String(b.code)));
    const worse = open.filter((p) => p.prev_rag && RAG_ORD[wkRag(p)] < RAG_ORD[p.prev_rag]).length;
    main.innerHTML = `<div class="ph"><div><h1>Haftalık Durum Raporu</h1><p>Projelerin paydaşlara giden haftalık durumu. Sistem gecikme, blokaj, risk ve aksiyonlardan yeşil / sarı / kırmızı önerir; proje sorumlusu durumu onaylayıp kısa özet ekler.</p></div><span class="sp"></span>
      <button class="btn o noprint" id="wkpv">${ico('eye')}${S.co ? 'E-posta Önizleme' : 'Grup Özeti Önizleme'}</button><button class="btn o noprint" id="wkpr">${ico('doc')}Yazdır / PDF</button>
      ${isManager() ? `<button class="btn o noprint" id="wkset">${ico('gear')}Ayarlar</button><button class="btn noprint" id="wksend">${ico('mail')}Şimdi Gönder</button>` : ''}</div>
      <div class="filters noprint"><div class="seg"><a id="wkprev" title="Önceki hafta">‹</a><a class="on wkcur">${fD(R.week_start)} – ${fD(R.week_end)}</a><a id="wknext" title="Sonraki hafta" class="${F.ws >= thisW ? 'dis' : ''}">›</a></div>${F.ws !== thisW ? '<a class="btn sm o" id="wkthis">Bu hafta</a>' : '<small class="muted">Bu hafta</small>'}
        <span class="sp"></span><div class="seg" id="wkrag">${[['', 'Tümü'], ['kirmizi', 'Kırmızı'], ['sari', 'Sarı'], ['yesil', 'Yeşil']].map(([k, l]) => `<a data-k="${k}" class="${F.rag === k ? 'on' : ''}">${l}</a>`).join('')}</div>
        <label class="chk"><input type="checkbox" id="wkmine" ${F.mine ? 'checked' : ''}>Yalnız benim projelerim</label></div>
      <div class="kpis">${kpiH('', c.kirmizi ? 'r' : 'g', 'warn', 'Kırmızı', c.kirmizi, `<small>${worse ? `<span class="late">${worse} proje geçen haftaya göre kötüleşti</span>` : 'Müdahale gereken proje'}</small>`)}${kpiH('', c.sari ? 'y' : 'g', 'clock', 'Sarı', c.sari, '<small>Dikkat gereken proje</small>')}${kpiH('', 'g', 'check', 'Yeşil', c.yesil, `<small>${doneW ? doneW + ' proje bu hafta tamamlandı' : 'Yolunda giden proje'}</small>`)}${kpiH('', upd === open.length ? 'g' : 'b', 'edit', 'Güncellenen', `${upd}/${open.length}`, `<small>${upd < open.length ? `${open.length - upd} proje sorumlusu henüz durum girmedi` : 'Tüm projeler güncel'}</small>`)}</div>
      <div class="wkg">${list.map((p) => wkCard(p, F.ws)).join('') || `<div class="card empty">${ps.length ? 'Bu filtreye uyan proje yok.' : 'Bu hafta raporlanacak proje yok.'}</div>`}</div>
      <p class="muted" style="font-size:11.5px;margin-top:10px">Otomatik durum kuralı — <b>Kırmızı:</b> proje blokajda, bitiş tarihi geçmiş, bütçe aşılmış, kritik risk (skor ≥15) ya da 3+ geciken aksiyon. <b>Sarı:</b> bitişe 14 günden az kalıp ilerleme %80'in altında, 1–2 geciken aksiyon, bütçenin %80'i kullanılmış, yüksek risk, alt işte gecikme/blokaj ya da dış taraf bekleniyor. İlerleme: alt işlerin (yoksa aksiyonların) tamamlanma oranı.</p>`;
    const go = (w) => { location.hash = '#/haftalik' + (w === thisW ? '' : '?w=' + w); };
    $('#wkprev').onclick = () => go(wkAdd(F.ws, -7));
    $('#wknext').onclick = () => F.ws < thisW && go(wkAdd(F.ws, 7));
    $('#wkthis') && ($('#wkthis').onclick = () => go(thisW));
    $$('#wkrag a').forEach((a) => (a.onclick = () => { F.rag = a.dataset.k; draw(); }));
    $('#wkmine').onchange = (e) => { F.mine = e.target.checked; draw(); };
    $$('[data-wku]').forEach((b) => (b.onclick = () => wkForm(ps.find((p) => p.id === b.dataset.wku), F.ws, async () => { await load(); draw(); })));
    $('#wkpv').onclick = () => wkPreview(F.ws);
    $('#wkpr').onclick = () => window.print();
    $('#wkset') && ($('#wkset').onclick = wkSettings);
    $('#wksend') && ($('#wksend').onclick = async (e) => {
      let st; try { st = await wkFn({ mode: 'status' }); } catch (err) { return toast(err.message, true); }
      if (!st.configured) return toast('E-posta gönderici henüz ayarlanmadı.', true);
      // seçili şirkette yalnızca o şirketin raporu; "Tüm şirketler"de açık olan tüm raporlar (şirketler + Denge Grubu özeti)
      const scs = (st.scopes || []).filter((x) => (S.co ? x.scope === S.co : x.enabled));
      if (!scs.some((x) => x.recipients.length)) return toast('Alıcı yok. Ayarlar’dan alıcı seçin.', true);
      if (open.length && upd < open.length && !confirm(`${open.length - upd} proje bu hafta henüz güncellenmedi; bu projeler otomatik durumla gönderilecek. Devam edilsin mi?`)) return;
      const lines = scs.map((x) => `• ${x.scope === 'grup' ? 'Denge Grubu özeti' : x.name}: ${x.recipients.length} kişi (${x.recipients.join(', ')})`).join('\n');
      if (!confirm(`${fD(R.week_start)} – ${fD(R.week_end)} haftasının ${S.co ? 'raporu' : 'raporları'} gönderilsin mi?\n\n${lines}${S.co ? '' : '\n\nProjesi olmayan şirketlerin raporu gönderilmez.'}`)) return;
      const b = e.currentTarget; b.disabled = true;
      try { const r = await wkFn({ mode: 'send', week: F.ws, scope: S.co || 'all' }); toast(`${r.sent} e-posta gönderildi${r.failed ? `, ${r.failed} gönderilemedi` : ''}.`, !!r.failed); } catch (err) { toast(err.message, true); }
      b.disabled = false;
    });
  };
  try { await load(); } catch (e) { main.innerHTML = `<div class="card empty">${esc(trErr(e))}</div>`; return; }
  draw();
}

// ---------------------------------------------------------------- BÜTÇE TAKİBİ
// Harcanan: yıl içindeki gerçekleşen bedeller + IT faturası. Taahhüt: yıllık bakım (bu ve sonraki yıllar) + planlanan talepler.
const BST = { asti: ['Aştı', 't-iptal', 4], risk: ['Aşma riski', 't-devam', 3], uyari: ['Uyarı', 't-bekliyor', 2], normal: ['Normal', 't-tamamlandi', 1], yok: ['Bütçe yok', 't-yapilacak', 0] };
const budState = (b, spent, fc, warn) => (!b ? (spent || fc ? 'yok' : null) : spent >= b ? 'asti' : fc > b ? 'risk' : spent / b * 100 >= warn ? 'uyari' : 'normal');
async function budgetData(Y) {
  await loadCC();
  const thisY = new Date().getFullYear();
  const [bq, cost, pers, setQ] = await Promise.all([
    sb.from('cc_budgets').select('*').in('year', [Y, Y - 1]),
    loadCost().catch(() => []),
    isManager() ? itfPeriods().catch(() => []) : [],
    sb.from('app_settings').select('value').eq('key', 'budget').maybeSingle(),
  ]);
  if (bq.error) throw bq.error;
  const yp = (pers || []).filter((p) => String(p.period).startsWith(String(Y)));
  const it = yp.length ? await itfAll(itfAllocT(), '*', (q) => q.in('period_id', yp.map((p) => p.id))).catch(() => []) : [];
  const warn = Number(setQ.data?.value?.warn) || 80;
  const rows = [];
  cost.forEach((r) => {
    const y = Number((r.cost_date || '').slice(0, 4)) || thisY, a = Number(r.allocated_try || 0);
    if (r.phase === 'gerceklesen' && y === Y) rows.push({ cc: r.cost_center_id, pj: r.cost_project_id, k: 'har', a, r });
    else if (r.phase === 'planlanan' && y === Y) rows.push({ cc: r.cost_center_id, pj: r.cost_project_id, k: 'plan', a, r });
    else if (r.phase === 'yillik' && Y >= thisY) rows.push({ cc: r.cost_center_id, pj: r.cost_project_id, k: 'bakim', a, r });
  });
  it.forEach((r) => rows.push({ cc: r.cost_center_id, pj: r.cost_project_id, k: 'it', a: Number(r.amount || 0), r }));
  return { B: (bq.data || []).filter((x) => x.year === Y), Bprev: (bq.data || []).filter((x) => x.year === Y - 1), rows, warn, yp };
}
async function viewBudget(main) {
  const st = JSON.parse(sessionStorage.getItem('ssy_bud') || '{}');
  const F = { y: Number(st.y) || new Date().getFullYear(), dim: ['my', 'mm', 'km', 'ac'].includes(st.dim) ? st.dim : 'my', all: false, q: '', sf: '' };
  main.innerHTML = `<div class="ph"><div><h1>Bütçe Takibi</h1><p>Masraf yeri bazında yıllık bütçe, harcanan ve yıl sonu tahmini. Harcanan: satın alınan sistem/cihaz/danışmanlık bedelleri ve IT faturası. Taahhüt: yıllık bakım bedelleri ve henüz satın alınmamış (planlanan) talepler.</p></div></div><div class="skel" style="height:300px"></div>`;
  let D;
  const load = async () => { D = await budgetData(F.y); };
  await load();
  const mgr = isManager();
  const draw = () => {
    sessionStorage.setItem('ssy_bud', JSON.stringify({ y: F.y, dim: F.dim }));
    const dim = DIMS[F.dim];
    const keyOf = (cc, pj) => (cc ? dim[1]({ cost_center_id: cc, cost_project_id: F.dim === 'ac' ? pj : null }) : null) || ['_', 'Masraf yeri tanımsız'];
    const g = {};
    const get = (k, l) => (g[k] ||= { k, l, b: 0, har: 0, it: 0, bakim: 0, plan: 0, ccs: new Set(), hasB: false });
    D.B.forEach((x) => { const [k, l] = keyOf(x.cost_center_id); const o = get(k, l); o.b += Number(x.amount_try); o.hasB = true; o.ccs.add(x.cost_center_id); });
    D.rows.forEach((x) => { const [k, l] = keyOf(x.cc, x.pj); const o = get(k, l); o[x.k] += x.a; if (x.cc) o.ccs.add(x.cc); });
    if (F.all && F.dim === 'my') (S.ccs || []).filter((c) => c.is_active !== false && !c.is_virtual).forEach((c) => { const [k, l] = keyOf(c.id); get(k, l).ccs.add(c.id); });
    let list = Object.values(g).map((o) => { const spent = o.har + o.it, fc = spent + o.bakim + o.plan; return { ...o, spent, fc, st: budState(o.hasB ? o.b : 0, spent, fc, D.warn) }; });
    const T = list.reduce((a, o) => { a.b += o.b; a.spent += o.spent; a.fc += o.fc; a.bakim += o.bakim; a.plan += o.plan; a.har += o.har; a.it += o.it; return a; }, { b: 0, spent: 0, fc: 0, bakim: 0, plan: 0, har: 0, it: 0 });
    const cnt = (k) => list.filter((o) => o.st === k).length;
    if (F.q) list = list.filter((o) => o.l.toLocaleLowerCase('tr-TR').includes(F.q.toLocaleLowerCase('tr-TR')));
    if (F.sf) list = list.filter((o) => (F.sf === 'sorun' ? ['asti', 'risk', 'uyari', 'yok'].includes(o.st) : o.st === F.sf));
    list.sort((a, b) => (a.k === '_') - (b.k === '_') || (BST[b.st]?.[2] ?? -1) - (BST[a.st]?.[2] ?? -1) || b.fc - a.fc || a.l.localeCompare(b.l, 'tr', { numeric: true }));
    const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);
    const bar = (o) => { if (!o.hasB || !o.b) return '<span class="muted">—</span>'; const u = Math.min(100, (o.spent / o.b) * 100), f = Math.min(100, (o.fc / o.b) * 100), p = pct(o.spent, o.b);
      return `<div class="bbar" title="Harcanan %${p?.toLocaleString('tr-TR')} · Tahmin %${pct(o.fc, o.b)?.toLocaleString('tr-TR')}"><i class="f" style="width:${f}%"></i><i class="u ${o.st}" style="width:${u}%"></i><b style="left:${Math.min(100, D.warn)}%"></b></div><small>%${p.toLocaleString('tr-TR')}</small>`; };
    const years = [...new Set([new Date().getFullYear() - 1, new Date().getFullYear(), new Date().getFullYear() + 1, F.y])].sort();
    main.innerHTML = `<div class="ph"><div><h1>Bütçe Takibi</h1><p>Masraf yeri bazında yıllık bütçe, harcanan ve yıl sonu tahmini. <b>Harcanan</b>: satın alınan sistem/cihaz/danışmanlık bedelleri ve IT faturası. <b>Taahhüt</b>: yıllık bakım ve henüz satın alınmamış (planlanan) talepler. Sanal merkez bedelleri ${distOn() ? 'alıcı masraf yerlerinde' : 'sanal merkezde'} sayılır.</p></div><span class="sp"></span>
        ${mgr ? `<button class="btn o" id="bpaste">${ico('doc')}Excel’den Yapıştır</button><button class="btn o" id="bcopy">${ico('right')}${F.y - 1} Bütçesini Kopyala</button>` : ''}<button class="btn o" id="bexp">${ico('doc')}Excel’e Aktar</button></div>
      <div class="filters"><select id="by">${years.map((y) => `<option value="${y}" ${y === F.y ? 'selected' : ''}>${y}</option>`).join('')}</select>
        <div class="seg" id="bdim">${['my', 'mm', 'km', 'ac'].map((k) => `<a data-k="${k}" class="${k === F.dim ? 'on' : ''}">${DIMS[k][0]}</a>`).join('')}</div>
        <select id="bsf"><option value="">Durum: Tümü</option><option value="sorun">Dikkat gerektirenler</option>${Object.entries(BST).map(([k, v]) => `<option value="${k}">${v[0]}</option>`).join('')}</select>
        <input id="bq" placeholder="Ara…" value="${esc(F.q)}">
        ${mgr && F.dim === 'my' ? `<label class="chk" style="font-weight:500;font-size:12.5px"><input type="checkbox" id="ball" ${F.all ? 'checked' : ''}>Bütçe girmek için tüm masraf yerlerini göster</label>` : ''}
        ${mgr ? `<span class="sp"></span><label style="font-size:12.5px">Uyarı eşiği</label><select id="bwarn" style="width:auto">${[60, 70, 75, 80, 85, 90, 95].map((n) => `<option value="${n}" ${n === D.warn ? 'selected' : ''}>%${n}</option>`).join('')}</select>` : ''}</div>
      <div class="kpis">${kpiH('', 'b', 'money', `${F.y} Toplam Bütçe`, moneyK(T.b), `<small>${D.B.length} masraf yeri</small>`)}${kpiH('', 'g', 'cart', 'Harcanan', moneyK(T.spent), `<small>${T.b ? '%' + pct(T.spent, T.b).toLocaleString('tr-TR') + ' kullanıldı' : ''}${T.it ? ` · IT ${moneyK(T.it)}` : ''}</small>`)}${kpiH('', 'y', 'clock', 'Yıl Sonu Tahmini', moneyK(T.fc), `<small>taahhüt ${moneyK(T.bakim + T.plan)}</small>`)}${kpiH('', cnt('asti') + cnt('risk') ? 'r' : 'g', 'warn', 'Aşan / Risk', `${cnt('asti')} / ${cnt('risk')}`, `<small>${cnt('uyari')} uyarı · ${cnt('yok')} bütçesiz harcama</small>`)}</div>
      <div class="card tw" style="margin-top:14px"><table class="ctab btab mc"><thead><tr><th>${dim[0]}</th><th class="r">Bütçe</th><th class="r">Harcanan</th><th style="min-width:150px">Kullanım</th><th class="r">Taahhüt<br><small>bakım + planlanan</small></th><th class="r">Yıl Sonu Tahmini</th><th class="r">Kalan<br><small>bütçe − tahmin</small></th><th>Durum</th></tr></thead><tbody>
      ${list.map((o) => { const cc = F.dim === 'my' && o.k !== '_' ? [...o.ccs][0] : null, bud = cc ? D.B.find((x) => x.cost_center_id === cc) : null, c = cc && ccById(cc);
        return `<tr class="${o.k === '_' ? 'ccund' : ''}"><td>${esc(o.l)}${c?.is_virtual ? ' <span class="tag vtag">Sanal</span>' : ''}${F.dim !== 'my' && o.ccs.size ? `<br><small class="muted">${o.ccs.size} masraf yeri</small>` : ''}</td>
          <td class="r nw">${mgr && cc ? `<input class="binp" type="number" min="0" step="1000" data-bcc="${cc}" value="${bud ? Number(bud.amount_try) : ''}" placeholder="—">` : o.hasB ? money(Math.round(o.b)) : '<span class="muted">—</span>'}</td>
          <td class="r nw" title="Satın alma ${money(Math.round(o.har))} · IT faturası ${money(Math.round(o.it))}">${mny(o.spent)}${o.it ? `<br><small class="muted">IT ${moneyK(o.it)}</small>` : ''}</td>
          <td class="nw">${bar(o)}</td>
          <td class="r nw" title="Yıllık bakım ${money(Math.round(o.bakim))} · Planlanan ${money(Math.round(o.plan))}">${mny(o.bakim + o.plan)}</td>
          <td class="r nw"><b>${mny(o.fc)}</b></td>
          <td class="r nw ${o.hasB && o.b - o.fc < 0 ? 'late' : ''}">${o.hasB ? money(Math.round(o.b - o.fc)) : '<span class="muted">—</span>'}</td>
          <td>${o.st ? `<span class="tag ${BST[o.st][1]}">${BST[o.st][0]}</span>` : ''}</td></tr>`; }).join('') || `<tr><td colspan="8" class="muted" style="padding:16px">${D.B.length || D.rows.length ? 'Filtrelere uyan satır yok.' : `${F.y} için henüz bütçe ya da harcama yok.${mgr ? ' “Bütçe girmek için tüm masraf yerlerini göster” kutusunu işaretleyip tutarları girebilir veya Excel’den yapıştırabilirsiniz.' : ''}`}</td></tr>`}
      </tbody><tfoot><tr><td><b>Toplam</b></td><td class="r"><b>${money(Math.round(T.b))}</b></td><td class="r"><b>${money(Math.round(T.spent))}</b></td><td>${T.b ? `%${pct(T.spent, T.b).toLocaleString('tr-TR')}` : ''}</td><td class="r"><b>${money(Math.round(T.bakim + T.plan))}</b></td><td class="r"><b>${money(Math.round(T.fc))}</b></td><td class="r"><b>${T.b ? money(Math.round(T.b - T.fc)) : ''}</b></td><td></td></tr></tfoot></table></div>
      <p class="muted" style="font-size:12px;margin-top:10px"><b>Durum:</b> <b>Aştı</b> = harcanan bütçeyi geçti · <b>Aşma riski</b> = taahhütlerle birlikte yıl sonu tahmini bütçeyi geçiyor · <b>Uyarı</b> = harcanan bütçenin %${D.warn}’ine ulaştı · <b>Bütçe yok</b> = bütçe girilmemiş masraf yerinde harcama var. Çubukta koyu kısım harcananı, açık kısım yıl sonu tahminini, dikey çizgi uyarı eşiğini gösterir.${isManager() ? '' : ' IT faturası tutarları yalnız yöneticilere görünür.'}</p>`;
    const busy = () => { const c = $('.btab', main)?.closest('.card'); if (c) c.innerHTML = '<div class="skel" style="height:260px"></div>'; $$('#main .ph .btn').forEach((x) => (x.disabled = true)); };
    $('#by').onchange = async (e) => { F.y = Number(e.target.value); busy(); await load(); draw(); };
    $$('#bdim a').forEach((a) => (a.onclick = () => { F.dim = a.dataset.k; draw(); }));
    $('#bsf').value = F.sf; $('#bsf').onchange = (e) => { F.sf = e.target.value; draw(); };
    $('#bq').oninput = (e) => { F.q = e.target.value; clearTimeout(F.t); F.t = setTimeout(() => { draw(); const i = $('#bq'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 300); };
    $('#ball') && ($('#ball').onchange = (e) => { F.all = e.target.checked; draw(); });
    $('#bwarn') && ($('#bwarn').onchange = async (e) => { const { error } = await sb.rpc('set_budget_warn', { p: Number(e.target.value) }); if (error) return toast(trErr(error), true); D.warn = Number(e.target.value); toast('Uyarı eşiği kaydedildi.'); draw(); });
    $$('[data-bcc]').forEach((i) => (i.onchange = async () => {
      const v = i.value.trim(), cc = i.dataset.bcc;
      if (v !== '' && !(Number(v) >= 0)) return toast('Geçerli bir tutar girin.', true);
      i.disabled = true;
      const r = v === '' ? await sb.from('cc_budgets').delete().eq('year', F.y).eq('cost_center_id', cc) : await sb.from('cc_budgets').upsert({ year: F.y, cost_center_id: cc, amount_try: Number(v) }, { onConflict: 'year,cost_center_id' }).select('*').single();
      i.disabled = false;
      if (r.error) return toast(trErr(r.error), true);
      D.B = D.B.filter((x) => x.cost_center_id !== cc); if (v !== '') D.B.push(r.data);
      toast(v === '' ? 'Bütçe kaldırıldı.' : `${ccById(cc)?.code} ${F.y} bütçesi: ${money(Number(v))}`); draw();
    }));
    $('#bexp').onclick = () => csvDl(`Butce_${F.y}_${dim[0]}`, [[dim[0], (o) => o.l], ['Bütçe (TL)', (o) => (o.hasB ? numTR(o.b) : '')], ['Harcanan - Satın Alma (TL)', (o) => numTR(o.har)], ['Harcanan - IT Faturası (TL)', (o) => numTR(o.it)], ['Harcanan Toplam (TL)', (o) => numTR(o.spent)], ['Kullanım (%)', (o) => (o.hasB && o.b ? numTR(pct(o.spent, o.b)) : '')], ['Yıllık Bakım (TL)', (o) => numTR(o.bakim)], ['Planlanan Talepler (TL)', (o) => numTR(o.plan)], ['Yıl Sonu Tahmini (TL)', (o) => numTR(o.fc)], ['Kalan (TL)', (o) => (o.hasB ? numTR(o.b - o.fc) : '')], ['Durum', (o) => (o.st ? BST[o.st][0] : '')]], list);
    $('#bcopy') && ($('#bcopy').onclick = () => budgetCopy(F.y, D, async () => { busy(); await load(); draw(); }));
    $('#bpaste') && ($('#bpaste').onclick = () => budgetPaste(F.y, async () => { busy(); await load(); draw(); }));
  };
  draw();
}
function budgetCopy(Y, D, after) {
  if (!D.Bprev.length) return toast(`${Y - 1} yılı için girilmiş bütçe yok.`, true);
  const { f, close } = modal(`${mHead('right', `${Y - 1} Bütçesini ${Y} Yılına Kopyala`)}
    <p class="alnote">${D.Bprev.length} masraf yerinin ${Y - 1} bütçesi (${money(Math.round(D.Bprev.reduce((a, x) => a + Number(x.amount_try), 0)))}) ${Y} yılına aktarılır. İsterseniz artış oranı uygulayın.</p>
    <div class="grid2">${fIn('inc', 'Artış oranı (%)', '0', { type: 'number' })}<div class="fld"><label>Mevcut ${Y} bütçeleri</label><select name="mode"><option value="keep">Korunsun (yalnız eksikler eklensin)</option><option value="over">Üzerine yazılsın</option></select></div></div>
    <div class="form-actions"><button type="button" class="btn o" data-close>Vazgeç</button><button class="btn" type="submit">${ico('check')}Kopyala</button></div>`, 560);
  f.onsubmit = async (e) => {
    e.preventDefault();
    const inc = Number(String(f.inc.value).replace(',', '.')) || 0, over = f.mode.value === 'over';
    const have = new Set(D.B.map((x) => x.cost_center_id));
    const rows = D.Bprev.filter((x) => over || !have.has(x.cost_center_id)).map((x) => ({ year: Y, cost_center_id: x.cost_center_id, amount_try: Math.round(Number(x.amount_try) * (1 + inc / 100)), note: `${Y - 1}’den kopyalandı${inc ? ` (+%${inc})` : ''}` }));
    if (!rows.length) return toast('Eklenecek yeni bütçe yok; hepsi zaten girilmiş.', true);
    const { error } = await sb.from('cc_budgets').upsert(rows, { onConflict: 'year,cost_center_id' });
    if (error) return toast(trErr(error), true);
    toast(`${rows.length} masraf yerinin bütçesi ${Y} yılına aktarıldı.`); close(); after();
  };
}
function budgetPaste(Y, after) {
  const { f, close } = modal(`${mHead('doc', `${Y} Bütçesini Excel’den Yapıştır`)}
    <p class="alnote">Excel’de iki sütunu seçip kopyalayın: <b>Masraf Yeri Kodu</b> ve <b>Bütçe Tutarı (TL)</b>. Başlık satırı olabilir. Var olan bütçeler güncellenir.</p>
    <textarea id="bpt" style="width:100%;min-height:200px;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:12px" placeholder="5090010001&#9;1.250.000&#10;5090010002&#9;800000"></textarea>
    <p class="muted" id="bpp" style="font-size:12.5px;margin-top:6px"></p>
    <div class="form-actions"><button type="button" class="btn o" data-close>Vazgeç</button><button class="btn" type="submit">${ico('check')}Kaydet</button></div>`, 640);
  const num = (x) => { let t = String(x || '').replace(/[^\d.,-]/g, ''); if (/,\d{1,2}$/.test(t)) t = t.replace(/\./g, '').replace(',', '.'); else t = t.replace(/[.,](?=\d{3}(\D|$))/g, '').replace(',', '.'); return t === '' ? NaN : Number(t); };
  const parse = () => { const ok = [], bad = [];
    $('#bpt', f).value.split(/\r?\n/).map((l) => l.split('\t').map((x) => x.trim())).filter((l) => l[0]).forEach((l) => { const c = (S.ccs || []).find((x) => x.code.toLowerCase() === l[0].toLowerCase()); const v = num(l[l.length - 1]); if (c && v >= 0 && l.length > 1) ok.push({ year: Y, cost_center_id: c.id, amount_try: v }); else if (/\d/.test(l[0])) bad.push(l[0]); });
    return { ok, bad }; };
  $('#bpt', f).oninput = () => { const { ok, bad } = parse(); $('#bpp', f).innerHTML = `${ok.length} satır okundu · toplam ${money(Math.round(ok.reduce((a, x) => a + x.amount_try, 0)))}${bad.length ? ` · <span class="late">${bad.length} kod bulunamadı: ${esc(bad.slice(0, 5).join(', '))}${bad.length > 5 ? '…' : ''}</span>` : ''}`; };
  f.onsubmit = async (e) => {
    e.preventDefault(); const { ok } = parse();
    if (!ok.length) return toast('Okunabilir satır yok.', true);
    const { error } = await sb.from('cc_budgets').upsert(ok, { onConflict: 'year,cost_center_id' });
    if (error) return toast(trErr(error), true);
    toast(`${ok.length} masraf yerinin ${Y} bütçesi kaydedildi.`); close(); after();
  };
  $('#bpt', f).focus();
}

// ---------------------------------------------------------------- SÖZLEŞMELER
const CTYPE = { lisans: 'Lisans', bakim: 'Bakım / Destek', hizmet: 'Hizmet', danismanlik: 'Danışmanlık', kiralama: 'Kiralama', gelistirme: 'Yazılım Geliştirme', diger: 'Diğer' };
const CSTAT = { aktif: 'Aktif', taslak: 'Taslak / İmza aşamasında', feshedildi: 'Feshedildi' };
const CPAY = { aylik: 'Aylık', '3aylik': '3 Aylık', '6aylik': '6 Aylık', yillik: 'Yıllık', tek: 'Tek seferlik' };
function loadContracts() { return cached('loadContracts', 60000, loadContracts0); }
async function loadContracts0() {
  const { data, error } = await sb.from('contracts').select('*');
  S.contracts = error ? [] : data || []; S.contractsReady = !error;
  return S.contracts;
}
const ctrById = (id) => (S.contracts || []).find((c) => c.id === id);
const daysTo = (iso) => (iso ? Math.round((dt(iso) - today()) / 864e5) : null);
// otomatik yenilenen sözleşmede geçerli dönem sonu
function ctrEnd(c) {
  if (!c.end_date) return { end: null, n: 0 };
  let e = c.end_date, n = 0; const t = isoToday();
  if (c.auto_renew && c.status === 'aktif') while (e < t && n < 200) { e = addMonths(e, c.renewal_months || 12); n++; }
  return { end: e, n };
}
// sözleşmenin durumu ve sıradaki kritik tarih
function ctrState(c) {
  if (c.status === 'feshedildi') return { k: 'fes', lvl: 0, label: 'Feshedildi', sub: c.terminated_at ? fD(c.terminated_at) : '' };
  if (c.status === 'taslak') return { k: 'tas', lvl: 0, label: 'Taslak', sub: 'imza aşamasında' };
  const { end, n } = ctrEnd(c);
  if (!end) return { k: 'sur', lvl: 0, label: 'Süresiz', sub: 'bitiş tarihi yok' };
  const de = daysTo(end);
  if (de < 0) return { k: 'bit', lvl: 0, end, label: 'Süresi doldu', sub: fD(end) };
  const notice = c.notice_days != null ? addDays(end, -c.notice_days) : null, dn = daysTo(notice);
  const ren = c.auto_renew ? `${n ? `${n} kez yenilendi · ` : ''}her ${c.renewal_months || 12} ayda yenilenir` : 'yenilenmez';
  let dl, what;
  if (notice && dn >= 0) { dl = dn; what = c.auto_renew ? `Fesih bildirimi son gün ${fD(notice)}` : `Yenileme kararı son gün ${fD(notice)}`; }
  else { dl = de; what = c.auto_renew ? `Dönem sonu ${fD(end)} · bildirim süresi geçti, yenilenecek` : `Bitiş ${fD(end)}`; }
  const lvl = dl <= 7 ? 3 : dl <= 30 ? 2 : dl <= 60 ? 1 : 0;
  return { k: 'akt', lvl, dl, end, notice, label: lvl ? `${dl} gün` : 'Aktif', sub: `${what} · ${ren}` };
}
const addDays = (iso, d) => { const x = dt(iso); x.setDate(x.getDate() + d); return isoD(x); };
const ctrNeed = (c) => ctrState(c).lvl >= 2;
const ctrBadge = (s) => s.k === 'fes' ? '<span class="tag t-iptal">Feshedildi</span>' : s.k === 'tas' ? '<span class="tag t-yapilacak">Taslak</span>' : s.k === 'bit' ? '<span class="tag t-yapilacak">Süresi doldu</span>' : s.k === 'sur' ? '<span class="tag t-tamamlandi">Süresiz</span>'
  : s.lvl === 3 ? `<span class="tag t-devam">${s.dl} gün kaldı</span>` : s.lvl === 2 ? `<span class="tag t-bekliyor">${s.dl} gün kaldı</span>` : s.lvl === 1 ? `<span class="tag t-test">${s.dl} gün kaldı</span>` : '<span class="tag t-tamamlandi">Aktif</span>';
const ctrYearTry = (c) => { if (c.annual_amount == null) return 0; return toTry(Number(c.annual_amount), c.currency, c.fx_rate) || 0; };

function contractForm(c = {}, after) {
  const ed = !!c.id, w = c.work_item_id ? itemById(c.work_item_id) : null;
  const canW = isManager() || (w && canEdit(w)) || (ed && (c.owner_id === S.me.id || c.created_by === S.me.id));
  if (!canW && ed) return toast('Bu sözleşmeyi yönetici, birim müdürü, sorumlusu ya da bağlı projenin sorumlusu düzenleyebilir.', true);
  if (!canW) return toast('Sözleşme eklemek için yönetici veya birim müdürü olmalısınız (ya da bir projenin detayından ekleyin).', true);
  const vends = S.vendors.filter((v) => v.is_active !== false || v.id === c.vendor_id);
  const items = (S.items || []).filter((x) => PLAN_TYPES.includes(x.item_type) || x.item_type === 'cr' || x.id === c.work_item_id);
  const people = S.profiles.filter((p) => p.is_active || p.id === c.owner_id);
  let links = ed ? (S.ctrProds || []).filter((p) => p.contract_id === c.id).map((p) => p.id) : [];
  const { f, close } = modal(`${mHead(ed ? 'edit' : 'plus', ed ? 'Sözleşmeyi Düzenle' : 'Yeni Sözleşme')}
    <div class="grid2">
      ${fIn('title', 'Sözleşme Adı', c.title, { req: true, full: true, ph: 'Ör. Axata WMS Bakım ve Destek Sözleşmesi' })}
      ${fIn('contract_no', 'Sözleşme No', c.contract_no, { ph: 'İsteğe bağlı' })}
      ${fSel('contract_type', 'Sözleşme Türü', CTYPE, c.contract_type || 'bakim')}
      <div class="fld"><label>Tedarikçi</label><select name="vendor_id"><option value="">— Seçiniz</option>${vends.map((v) => `<option value="${v.id}" ${v.id === c.vendor_id ? 'selected' : ''}>${esc(v.name)}</option>`).join('')}</select></div>
      ${fSel('status', 'Durum', CSTAT, c.status || 'aktif')}
      <div class="sub full">Süre ve Yenileme</div>
      ${fIn('start_date', 'Başlangıç', c.start_date, { type: 'date' })}
      ${fIn('end_date', 'Bitiş (ilk dönem sonu)', c.end_date, { type: 'date' })}
      ${fSel('auto_renew', 'Otomatik Yenileme', { false: 'Hayır, süre sonunda biter', true: 'Evet, fesih edilmezse yenilenir' }, String(!!c.auto_renew))}
      <div class="fld" id="rmf"><label>Yenileme Süresi (ay)</label><input name="renewal_months" type="number" min="1" max="120" step="1" value="${esc(c.renewal_months ?? 12)}"></div>
      ${fIn('notice_days', 'Fesih / Bildirim Süresi (gün önce)', c.notice_days, { type: 'number', step: '1', ph: 'Ör. 90' })}
      ${ed && c.status === 'feshedildi' ? fIn('terminated_at', 'Fesih Tarihi', c.terminated_at, { type: 'date' }) : '<div class="fld"></div>'}
      <div class="full costbox" id="cinfo"></div>
      <div class="sub full">Bedel</div>
      ${fIn('annual_amount', 'Yıllık Bedel', c.annual_amount, { type: 'number', step: '0.01', ph: 'Tek seferlikse toplam bedel' })}
      ${fSel('payment_period', 'Ödeme / Fatura Dönemi', CPAY, c.payment_period || 'yillik')}
      ${fxFields('', c.currency || 'TRY', c.currency && c.currency !== 'TRY' ? c.fx_rate : '')}
      <div class="sub full">Sorumluluk ve Bağlantılar</div>
      <div class="fld"><label>Sorumlu</label><select name="owner_id"><option value="">— Seçiniz</option>${people.map((p) => `<option value="${p.id}" ${p.id === (c.owner_id || (!ed ? S.me.id : '')) ? 'selected' : ''}>${esc(p.full_name || p.email)}</option>`).join('')}</select></div>
      <div class="fld"><label>Bağlı Proje / Talep</label><select name="work_item_id" ${!isManager() && w && !ed ? 'disabled' : ''}><option value="">— Yok</option>${items.map((x) => `<option value="${x.id}" ${x.id === c.work_item_id ? 'selected' : ''}>${esc(rc(x))} · ${esc(x.title)}</option>`).join('')}</select></div>
      <div class="fld full"><label>Kapsadığı Sistem / Ürünler</label><div id="ctlk" class="cclk"></div><select id="ctadd" style="margin-top:6px"></select></div>
      ${fIn('document_url', 'Belge Linki (SharePoint, Drive vb.)', c.document_url, { full: true, ph: 'https://…' })}
      ${fTa('scope', 'Kapsam', c.scope, { ph: 'Sözleşmenin kapsadığı hizmetler, SLA, kullanıcı sayısı vb.' })}
      ${fTa('notes', 'Notlar', c.notes)}
    </div>
    <div class="form-actions">${ed && (isManager() || c.created_by === S.me.id) ? `<button type="button" class="btn ghost" id="ctdel">${ico('x')}Sil</button><span class="sp"></span>` : ''}<button type="button" class="btn o" data-close>Vazgeç</button><button class="btn" type="submit">${ico('check')}Kaydet</button></div>`, 760);
  if (!ed && w) f.work_item_id.value = w.id;
  bindFx(f, '', 'start_date');
  const prodsOf = () => (S.ctrProds || []).filter((p) => !f.vendor_id.value || p.vendor_id === f.vendor_id.value || links.includes(p.id));
  const drawLinks = () => {
    $('#ctlk', f).innerHTML = links.length ? links.map((id) => { const p = (S.ctrProds || []).find((x) => x.id === id); return `<span class="chip">${esc(p?.name || '?')}<a data-rm="${id}" title="Kaldır">${ico('x')}</a></span>`; }).join('') : '<span class="muted" style="font-size:12.5px">Bağlı sistem yok.</span>';
    const av = prodsOf().filter((p) => !links.includes(p.id));
    $('#ctadd', f).innerHTML = `<option value="">${av.length ? '＋ Sistem / ürün bağla…' : f.vendor_id.value ? 'Bu tedarikçinin bağlanabilecek sistemi yok' : 'Önce tedarikçi seçin'}</option>` + av.map((p) => `<option value="${p.id}">${esc(p.name)}${p.contract_id && p.contract_id !== c.id ? ' (başka sözleşmede)' : ''}</option>`).join('');
    $$('[data-rm]', f).forEach((a) => (a.onclick = () => { links = links.filter((x) => x !== a.dataset.rm); drawLinks(); }));
  };
  $('#ctadd', f).onchange = (e) => { if (e.target.value) { links.push(e.target.value); drawLinks(); } };
  f.vendor_id.onchange = drawLinks;
  const info = () => {
    $('#rmf', f).style.display = f.auto_renew.value === 'true' ? '' : 'none';
    const tmp = { status: f.status.value, end_date: f.end_date.value || null, auto_renew: f.auto_renew.value === 'true', renewal_months: Number(f.renewal_months.value) || 12, notice_days: f.notice_days.value === '' ? null : Number(f.notice_days.value), terminated_at: c.terminated_at };
    const s = ctrState(tmp);
    $('#cinfo', f).innerHTML = tmp.end_date ? `${ctrBadge(s)} <span>${esc(s.sub || '')}</span>` : '<span class="muted">Bitiş tarihi girilirse yenileme ve fesih bildirim tarihi otomatik hesaplanır.</span>';
  };
  ['status', 'end_date', 'auto_renew', 'renewal_months', 'notice_days'].forEach((n) => f[n].addEventListener('input', info));
  ['status', 'auto_renew'].forEach((n) => f[n].addEventListener('change', info));
  info(); drawLinks();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const n = (k) => (f[k].value === '' ? null : Number(f[k].value)), t = (k) => f[k].value.trim() || null;
    const v = { title: f.title.value.trim(), contract_no: t('contract_no'), contract_type: f.contract_type.value, vendor_id: f.vendor_id.value || null, status: f.status.value,
      start_date: f.start_date.value || null, end_date: f.end_date.value || null, auto_renew: f.auto_renew.value === 'true', renewal_months: n('renewal_months'), notice_days: n('notice_days'),
      annual_amount: n('annual_amount'), payment_period: f.payment_period.value, currency: f.currency.value, fx_rate: f.currency.value === 'TRY' ? 1 : n('fx_rate'),
      owner_id: f.owner_id.value || null, work_item_id: f.work_item_id.value || null, document_url: t('document_url'), scope: t('scope'), notes: t('notes') };
    if (f.terminated_at) v.terminated_at = f.terminated_at.value || null;
    if (v.start_date && v.end_date && v.end_date < v.start_date) return toast('Bitiş tarihi başlangıçtan önce olamaz.', true);
    if (v.document_url && !safeUrl(v.document_url)) return toast('Belge linki http:// veya https:// ile başlamalı.', true);
    if (v.currency !== 'TRY' && v.annual_amount != null && !(v.fx_rate > 0)) return toast('Dövizli bedel için kur girin (TCMB düğmesiyle alabilirsiniz).', true);
    const r = ed ? await sb.from('contracts').update(v).eq('id', c.id).select('id').single() : await sb.from('contracts').insert(v).select('id').single();
    if (r.error) return toast(trErr(r.error), true);
    const id = r.data.id, old = (S.ctrProds || []).filter((p) => p.contract_id === id).map((p) => p.id);
    const add = links.filter((x) => !old.includes(x)), rem = old.filter((x) => !links.includes(x));
    let warn = '';
    if (add.length) { const { error } = await sb.from('vendor_products').update({ contract_id: id }).in('id', add); if (error) warn = ' Sistem bağlantısı kaydedilemedi: ' + trErr(error); }
    if (rem.length) { const { error } = await sb.from('vendor_products').update({ contract_id: null }).in('id', rem); if (error) warn = ' Sistem bağlantısı kaldırılamadı: ' + trErr(error); }
    toast((ed ? 'Sözleşme güncellendi.' : 'Sözleşme eklendi.') + warn, !!warn);
    await loadContracts(); renderSide(); close(); after && after();
  };
  $('#ctdel', f) && ($('#ctdel', f).onclick = async () => {
    if (!confirm(`“${c.title}” sözleşmesi silinsin mi? Bağlı sistemlerin sözleşme bağlantısı kaldırılır.`)) return;
    const { error } = await sb.from('contracts').delete().eq('id', c.id);
    if (error) return toast(trErr(error), true);
    toast('Sözleşme silindi.'); await loadContracts(); renderSide(); close(); after && after();
  });
  f.title.focus();
}

// sözleşme tablosu (sözleşmeler sayfası, tedarikçi ve kayıt detayı)
function contractTable(list, o = {}) {
  if (!list.length) return `<div class="empty">${o.empty || 'Sözleşme yok.'}</div>`;
  return `<div class="tw"><table class="ctrtab"><thead><tr><th>Sözleşme</th>${o.vendor !== false ? '<th>Tedarikçi</th>' : ''}<th>Tür</th><th>Dönem</th><th>Yenileme / Fesih</th><th class="r">Yıllık Bedel</th><th>Sorumlu</th></tr></thead><tbody>${list.map((c) => {
    const s = ctrState(c), w = c.work_item_id && itemById(c.work_item_id), sys = (S.ctrProds || []).filter((p) => p.contract_id === c.id);
    return `<tr data-ctr="${c.id}" class="${s.lvl === 3 ? 'ctr-r' : s.lvl === 2 ? 'ctr-o' : ''}"><td><b>${esc(c.title)}</b>${c.contract_no ? ` <small class="muted">· ${esc(c.contract_no)}</small>` : ''}${safeUrl(c.document_url) ? ` <a class="tlink" href="${esc(c.document_url)}" target="_blank" rel="noopener noreferrer" title="Belgeyi aç">${ico('ext')}</a>` : ''}${sys.length ? `<br><small class="muted">${sys.map((p) => esc(p.name)).join(', ')}</small>` : ''}${w && o.item !== false ? `<br><a class="code" href="#/kayit/${w.item_no}">${rc(w)}</a> <small class="muted">${esc(w.title)}</small>` : ''}</td>${o.vendor !== false ? `<td>${c.vendor_id ? `<a href="#/tedarikci/${c.vendor_id}">${esc(vendName(c.vendor_id))}</a>` : '—'}</td>` : ''}<td>${CTYPE[c.contract_type] || '—'}</td><td class="nw">${fD(c.start_date)}<br><small class="muted">→ ${fD(s.end || c.end_date)}</small></td><td>${ctrBadge(s)}<br><small class="muted">${esc(s.sub || '')}</small></td><td class="r nw">${c.annual_amount != null ? `${money(c.annual_amount, c.currency)}${c.currency !== 'TRY' && c.fx_rate ? `<br><small class="muted">≈ ${money(Math.round(ctrYearTry(c)))}</small>` : ''}<br><small class="muted">${CPAY[c.payment_period]} ödeme</small>` : '—'}</td><td>${c.owner_id ? whoH(c.owner_id, true) : '—'}</td></tr>`;
  }).join('')}</tbody></table></div>`;
}
function bindContracts(box, reload) { $$('tr[data-ctr]', box).forEach((tr) => (tr.onclick = (e) => { if (e.target.closest('a')) return; contractForm(ctrById(tr.dataset.ctr), reload); })); }
const ctrSort = (a, b) => { const sa = ctrState(a), sb2 = ctrState(b); const rank = (s) => (s.k === 'akt' ? 0 : s.k === 'sur' ? 1 : s.k === 'tas' ? 2 : s.k === 'bit' ? 3 : 4); return rank(sa) - rank(sb2) || (sa.dl ?? 99999) - (sb2.dl ?? 99999) || String(a.title).localeCompare(String(b.title), 'tr'); };
function loadCtrProds() { return cached('ctrProds', 60000, loadCtrProds0); }
async function loadCtrProds0() { const { data } = await sb.from('vendor_products').select('id,name,vendor_id,contract_id,work_item_id').order('name'); S.ctrProds = data || []; }

async function viewContracts(main) {
  await Promise.all([loadRefs(), loadItems(), loadContracts(), loadCtrProds()]);
  if (!S.contractsReady) { main.innerHTML = '<div class="card empty">Sözleşmeler yüklenemedi.</div>'; return; }
  const st = JSON.parse(sessionStorage.getItem('ssy_ctr') || '{}');
  const F = { q: '', d: st.d || 'aktif', t: st.t || '', v: st.v || '' };
  const all = S.contracts;
  const act = all.filter((c) => ['akt', 'sur'].includes(ctrState(c).k));
  const need = all.filter(ctrNeed), soon = all.filter((c) => ctrState(c).lvl >= 1);
  const yearly = act.reduce((a, c) => a + ctrYearTry(c), 0);
  main.innerHTML = `<div class="ph"><div><h1>Sözleşmeler</h1><p>Tedarikçi sözleşmeleri; bitiş, otomatik yenileme ve fesih bildirim tarihleri. Kritik tarihe 60, 30 ve 7 gün kala işaretlenir.</p></div><span class="sp"></span><button class="btn o" id="ctexp">${ico('doc')}Excel’e Aktar</button>${isManager() ? `<button class="btn" id="ctnew">${ico('plus')}Yeni Sözleşme</button>` : ''}</div>
    <div class="kpis">
      ${kpiH('', 'b', 'doc', 'Aktif Sözleşme', act.length, `<small>${all.length} kayıtlı</small>`).replace('class="card kpi"', 'class="card kpi" data-d="aktif"')}
      ${kpiH('', 'r', 'warn', '30 Gün İçinde Karar', need.length, need.length ? '<span class="dn">fesih / yenileme tarihi yaklaşıyor</span>' : '<span class="up">Acil sözleşme yok</span>').replace('class="card kpi"', 'class="card kpi" data-d="acil"')}
      ${kpiH('', 'y', 'clock', '60 Gün İçinde', soon.length, '<small>kritik tarihi yaklaşanlar</small>').replace('class="card kpi"', 'class="card kpi" data-d="yakin"')}
      ${kpiH('', 'g', 'money', 'Yıllık Sözleşme Bedeli', moneyK(yearly), '<small>aktif sözleşmeler, TL karşılığı</small>')}
    </div>
    <div class="filters"><div class="seg" id="ctd"><a data-d="aktif">Aktif</a><a data-d="yakin">Yaklaşan</a><a data-d="bitmis">Biten / Feshedilen</a><a data-d="hepsi">Tümü</a></div>
      <select id="ctt"><option value="">Tür: Tümü</option>${opts(CTYPE, '')}</select>
      <select id="ctv"><option value="">Tedarikçi: Tümü</option>${[...new Set(all.map((c) => c.vendor_id).filter(Boolean))].map((id) => `<option value="${id}">${esc(vendName(id))}</option>`).join('')}</select>
      <input id="ctq" placeholder="Sözleşme adı, no veya sistem ara…"></div>
    <div class="card" id="ctl"></div>`;
  $('#ctt').value = F.t; $('#ctv').value = F.v;
  const rowsF = () => all.filter((c) => {
    const s = ctrState(c);
    if (F.d === 'aktif' && !['akt', 'sur', 'tas'].includes(s.k)) return false;
    if (F.d === 'yakin' && !(s.lvl >= 1)) return false;
    if (F.d === 'acil' && !(s.lvl >= 2)) return false;
    if (F.d === 'bitmis' && !['bit', 'fes'].includes(s.k)) return false;
    if (F.t && c.contract_type !== F.t) return false;
    if (F.v && c.vendor_id !== F.v) return false;
    const sys = (S.ctrProds || []).filter((p) => p.contract_id === c.id).map((p) => p.name).join(' ');
    return !F.q || [c.title, c.contract_no, c.scope, vendName(c.vendor_id), sys].join(' ').toLocaleLowerCase('tr-TR').includes(F.q.toLocaleLowerCase('tr-TR'));
  }).sort(ctrSort);
  const draw = () => {
    if (!$('#ctl')) return;
    sessionStorage.setItem('ssy_ctr', JSON.stringify({ d: F.d, t: F.t, v: F.v }));
    $$('#ctd a').forEach((a) => a.classList.toggle('on', a.dataset.d === F.d || (F.d === 'acil' && a.dataset.d === 'yakin')));
    $$('.kpis [data-d]').forEach((k) => k.classList.toggle('on', k.dataset.d === F.d));
    const list = rowsF();
    $('#ctl').innerHTML = contractTable(list, { empty: all.length ? 'Bu filtreye uyan sözleşme yok.' : `Henüz sözleşme yok.${isManager() ? ' “Yeni Sözleşme” ile ekleyin.' : ''}` });
    bindContracts($('#ctl'), () => viewContracts(main));
  };
  $$('#ctd a').forEach((a) => (a.onclick = () => { F.d = a.dataset.d; draw(); }));
  $$('.kpis [data-d]').forEach((k) => (k.onclick = () => { F.d = k.dataset.d; draw(); }));
  $('#ctt').onchange = (e) => { F.t = e.target.value; draw(); };
  $('#ctv').onchange = (e) => { F.v = e.target.value; draw(); };
  $('#ctq').oninput = (e) => { F.q = e.target.value.trim(); draw(); };
  $('#ctnew') && ($('#ctnew').onclick = () => contractForm({}, () => viewContracts(main)));
  $('#ctexp').onclick = () => csvDl('Sözleşmeler', [
    ['Sözleşme', (c) => c.title], ['Sözleşme No', (c) => c.contract_no || ''], ['Tür', (c) => CTYPE[c.contract_type]], ['Tedarikçi', (c) => (c.vendor_id ? vendName(c.vendor_id) : '')],
    ['Durum', (c) => ctrState(c).k === 'akt' ? 'Aktif' : ctrState(c).label], ['Başlangıç', (c) => fD(c.start_date)], ['İlk Bitiş', (c) => fD(c.end_date)], ['Geçerli Dönem Sonu', (c) => fD(ctrState(c).end)],
    ['Otomatik Yenileme', (c) => (c.auto_renew ? `Evet (${c.renewal_months || 12} ay)` : 'Hayır')], ['Bildirim Süresi (gün)', (c) => c.notice_days ?? ''], ['Fesih Bildirimi Son Gün', (c) => fD(ctrState(c).notice)],
    ['Kalan Gün', (c) => ctrState(c).dl ?? ''], ['Yıllık Bedel', (c) => numTR(c.annual_amount)], ['Para Birimi', (c) => c.currency], ['Kur', (c) => numTR(c.fx_rate)], ['Yıllık Bedel (TL)', (c) => numTR(ctrYearTry(c))], ['Ödeme', (c) => CPAY[c.payment_period]],
    ['Sorumlu', (c) => (c.owner_id ? pname(c.owner_id) : '')], ['Bağlı Kayıt', (c) => (c.work_item_id && itemById(c.work_item_id) ? rc(itemById(c.work_item_id)) : '')], ['Sistemler', (c) => (S.ctrProds || []).filter((p) => p.contract_id === c.id).map((p) => p.name).join(', ')], ['Belge', (c) => c.document_url || ''],
  ], rowsF());
  draw();
}

// ---- DOKÜMAN ARŞİVİ ----
const DCAT = { eposta: 'E-posta', teknik_sartname: 'Teknik Şartname', kapsam: 'Kapsam / İş Tanımı', onay: 'Onay', teklif: 'Teklif', liste: 'Liste / Tablo', sozlesme: 'Sözleşme / Protokol', toplanti: 'Toplantı Notu', rapor: 'Rapor', test: 'Test Kanıtı', fotograf: 'Fotoğraf', diger: 'Diğer' };
const DICO = { eposta: 'mail', teknik_sartname: 'doc', kapsam: 'list', onay: 'check', teklif: 'money', liste: 'list', sozlesme: 'doc', toplanti: 'chat', rapor: 'chart', fotograf: 'eye', test: 'check', diger: 'clip' };
const DAPPR = { bekliyor: 'Onay bekliyor', onaylandi: 'Onaylandı', reddedildi: 'Reddedildi' };
const DAPPR_T = { bekliyor: 't-bekliyor', onaylandi: 't-tamamlandi', reddedildi: 't-devam' };
const DOC_MAX = 25 * 1024 * 1024;
const DOC_BAD = /\.(exe|bat|cmd|com|scr|msi|ps1|vbs|vbe|js|jse|wsf|jar|html?|svg|hta|lnk|dll|sh)$/i;
const fSize = (n) => (n == null ? '' : n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(0) + ' KB' : (n / 1048576).toFixed(1).replace('.', ',') + ' MB');
const docCanAdd = (w) => !!w && (isManager() || canEdit(w) || isSirket());
const docCanEdit = (d) => isManager() || d.created_by === S.me.id;
const mailName = (s) => { const m = String(s || '').match(/^\s*"?([^"<]*?)"?\s*<[^>]+>/); return (m && m[1].trim()) || String(s || '').replace(/[<>]/g, '').trim(); };
const toLocalDT = (iso) => { const d = iso ? new Date(iso) : new Date(); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
const fromLocalDT = (v) => (v ? new Date(v).toISOString() : new Date().toISOString());
function guessCat(name, mail) {
  const n = String(name || '').toLocaleLowerCase('tr-TR');
  if (mail || /\.(msg|eml)$/.test(n)) return 'eposta';
  if (/şartname|sartname|spesifikasyon|specification|teknik/.test(n)) return 'teknik_sartname';
  if (/kapsam|scope|iş tanımı|is tanimi|sow\b/.test(n)) return 'kapsam';
  if (/onay|approv|olur\b/.test(n)) return 'onay';
  if (/teklif|quot|proposal|offer/.test(n)) return 'teklif';
  if (/sözleşme|sozlesme|protokol|contract|agreement/.test(n)) return 'sozlesme';
  if (/toplantı|toplanti|tutanak|meeting|mom\b/.test(n)) return 'toplanti';
  if (/rapor|report/.test(n)) return 'rapor';
  if (/\.(xlsx?|csv|ods)$/.test(n)) return 'liste';
  return 'diger';
}
const safeKey = (name) => { const tr = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', Ç: 'C', Ğ: 'G', İ: 'I', Ö: 'O', Ş: 'S', Ü: 'U' }; const s = String(name).replace(/[çğıöşüÇĞİÖŞÜ]/g, (c) => tr[c]).normalize('NFKD').replace(/[^\w.\-]+/g, '_').replace(/_+/g, '_').replace(/^[._]+/, ''); return (s || 'dosya').slice(-120); };

// ---------------------------------------------------------------- YAZIŞMALAR
// Yazışma = Doküman Arşivi'ndeki "eposta" kaydı. Yanıt zinciri (alıntılanmış eski mesajlar) ayrı yazışmalara bölünür,
// her biri kendi tarihiyle saklanır; aynı mesaj ikinci kez eklenmez (message_key).
const MKIND = { bilgi: 'Bilgi', talep: 'Talep', karar: 'Karar', onay: 'Onay', teslim: 'Teslim', gecikme: 'Gecikme', sorun: 'Sorun' };
const mkTags = (L) => (L || []).map((k) => `<span class="mk k-${k}">${MKIND[k] || k}</span>`).join('');
const MAIL_COL = (d) => { const k = d.mail_kinds || []; return k.includes('gecikme') || k.includes('sorun') ? 'r' : k.includes('karar') || k.includes('onay') ? 'g' : k.includes('teslim') ? 'n' : 'p'; };
const TR_MON = { oca: 0, ocak: 0, şub: 1, sub: 1, şubat: 1, subat: 1, mar: 2, mart: 2, nis: 3, nisan: 3, may: 4, mayıs: 4, mayis: 4, haz: 5, haziran: 5, tem: 6, temmuz: 6, ağu: 7, agu: 7, ağustos: 7, agustos: 7, eyl: 8, eylül: 8, eylul: 8, eki: 9, ekim: 9, kas: 10, kasım: 10, kasim: 10, ara: 11, aralık: 11, aralik: 11 };
function mailDate(s) {
  s = String(s || '').replace(/\s+/g, ' ').trim(); if (!s) return null;
  let m = s.toLocaleLowerCase('tr-TR').match(/(\d{1,2})\s+([a-zçğıöşü]+)\.?\s+(\d{4})(?:\s+[a-zçğıöşü]+)?,?\s+(\d{1,2})[:.](\d{2})/);
  if (m && TR_MON[m[2]] != null) return new Date(+m[3], TR_MON[m[2]], +m[1], +m[4], +m[5]);
  m = s.match(/(\d{1,2})[./](\d{1,2})[./](\d{4})\s+(\d{1,2})[:.](\d{2})/);
  if (m) return new Date(+m[3], +m[2] - 1, +m[1], +m[4], +m[5]);
  const t = Date.parse(s.replace(/^[A-Za-z]+,\s*/, '').replace(/ at /i, ' '));
  return isNaN(t) ? null : new Date(t);
}
// Outlook (TR/EN) ve Gmail biçimindeki alıntı başlıklarından zinciri böler; en üstteki mesaj e-postanın kendi başlıklarını alır
const HDR_K = { from: /^(from|kimden|gönderen|gonderen)$/i, date: /^(sent|date|gönderildi|gonderildi|tarih|gönderilme tarihi)$/i, to: /^(to|kime|alıcı|alici)$/i, cc: /^(cc|bilgi)$/i, subject: /^(subject|konu)$/i };
function mailSplit(mail) {
  const lines = String(mail.body || '').replace(/\r/g, '').split('\n').map((l) => l.replace(/^(\s*>)+\s?/, ''));
  const starts = [];
  for (let i = 0; i < lines.length; i++) {
    const L = lines[i].trim();
    if (/^-{2,}\s*(original message|özgün ileti|orijinal ileti|forwarded message|iletilen ileti)/i.test(L)) { starts.push({ i, skip: 1 }); continue; }
    const k = L.match(/^\*?([A-Za-zÇĞİÖŞÜçğıöşü ]{2,22})\*?\s*:\s*(.*)$/);
    if (k && HDR_K.from.test(k[1].trim()) && lines.slice(i + 1, i + 7).some((x) => { const y = x.trim().match(/^\*?([A-Za-zÇĞİÖŞÜçğıöşü ]{2,22})\*?\s*:/); return y && HDR_K.date.test(y[1].trim()); })) { if (!starts.length || starts[starts.length - 1].i < i - 1) starts.push({ i }); continue; }
    const g = L.match(/^(on .+ wrote|.+ tarihinde .+ (şunu yazdı|yazdı))\s*:?\s*$/i);
    if (g) starts.push({ i, gmail: L });
  }
  const top = { from: mail.from || '', to: mail.to || '', cc: mail.cc || '', subject: mail.subject || '', date: mail.date || null, body: lines.slice(0, starts.length ? starts[0].i : lines.length).join('\n').trim(), top: true };
  const out = [top];
  starts.forEach((st, n) => {
    const end = n + 1 < starts.length ? starts[n + 1].i : lines.length;
    let j = st.i + (st.skip || 0), h = { from: '', to: '', cc: '', subject: top.subject.replace(/^((re|fw|fwd|ynt|ilt|yanıt|ilet)\s*:\s*)+/i, ''), date: null };
    if (st.gmail) {
      const m = st.gmail.match(/^on (.+?),? (.+?) wrote/i) || st.gmail.match(/^(.+?) tarihinde (.+?) (şunu )?yazdı/i);
      if (m) { h.date = mailDate(m[1]); h.from = m[2].trim(); }
      j = st.i + 1;
    } else {
      for (let c = 0; j < end && c < 12; j++, c++) {
        const x = lines[j].trim(); if (!x) { if (h.from && c > 1) { j++; break; } continue; }
        const y = x.match(/^\*?([A-Za-zÇĞİÖŞÜçğıöşü ]{2,22})\*?\s*:\s*(.*)$/); if (!y) break;
        const key = Object.keys(HDR_K).find((kk) => HDR_K[kk].test(y[1].trim()));
        if (!key) break;
        h[key] = key === 'date' ? mailDate(y[2]) : y[2].trim();
      }
    }
    const body = lines.slice(j, end).join('\n').trim();
    if (body || h.from) out.push({ ...h, date: h.date ? h.date.toISOString() : null, body });
  });
  return out.filter((m) => m.body || m.top);
}
const mailAddr = (s) => (String(s || '').match(/[\w.+-]+@[\w-]+\.[\w.-]+/) || [String(s || '').trim()])[0].toLocaleLowerCase('tr-TR');
function mailKey(m) {
  const t = String(m.body || '').replace(/\s+/g, '').slice(0, 400), d = m.date ? new Date(m.date).toISOString().slice(0, 16) : '';
  let h = 2166136261; const s = d + '|' + mailAddr(m.from) + '|' + t;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return 'm' + (h >>> 0).toString(36) + s.length.toString(36);
}
const firstSentence = (b) => { const s = String(b || '').replace(/\s+/g, ' ').trim(); const m = s.match(/^(.{20,240}?[.!?])(\s|$)/); return (m ? m[1] : s.slice(0, 240)) || ''; };
// basit tür tahmini (yapay zekâ olmadan): kullanıcı pencerede değiştirebilir
function guessKinds(m) {
  const t = (m.subject + ' ' + m.body).toLocaleLowerCase('tr-TR'), k = [];
  if (/gecik|ertelen|kaydı|kayacak|yetişmeyecek|delay|postpone/.test(t)) k.push('gecikme');
  if (/onaylan|onay ver|uygundur|approved|olur verildi/.test(t)) k.push('onay');
  if (/karar|kararlaştır|mutabık|decided|agreed/.test(t)) k.push('karar');
  if (/tamamlandı|teslim edildi|kuruldu|bitti|completed|delivered|devreye alındı/.test(t)) k.push('teslim');
  if (/sorun|hata|arıza|problem|issue|çalışmıyor|şikayet/.test(t)) k.push('sorun');
  if (!k.length && /rica|talep|iletebilir|gönderebilir|request|could you|lütfen/.test(t)) k.push('talep');
  return k.length ? k.slice(0, 2) : ['bilgi'];
}

async function mailAdd(w, after) {
  const { f, close } = modal(`${mHead('mail', 'Yazışma Ekle')}
    <p class="muted" style="margin:-4px 0 12px">${rc(w)} · ${esc(w.title)}</p>
    <div class="mlsrc">
      <div class="dzone" id="mlDz">${ico('upload')} Outlook e-postalarını (.msg, .eml) buraya sürükleyin ya da <a id="mlPick">dosya seçin</a><small>Birden fazla e-posta seçebilirsiniz. Yanıt zincirleri ayrı yazışmalara bölünür, aynı mesaj iki kez eklenmez.</small></div>
      <details class="mlpaste"><summary>${ico('edit')} E-posta metnini yapıştır</summary>
        <textarea id="mlTxt" rows="6" placeholder="Outlook'ta e-postayı açın, Ctrl+A ve Ctrl+C ile kopyalayıp buraya yapıştırın (Kimden/Gönderildi/Kime/Konu satırlarıyla birlikte)."></textarea>
        <button type="button" class="btn o sm" id="mlParse">${ico('list')}Ayrıştır</button></details>
    </div>
    <div id="mlList"></div>
    <div class="form-actions"><span class="muted" style="font-size:12px" id="mlInfo"></span><span class="sp"></span><button type="button" class="btn ghost" data-close>Vazgeç</button><button class="btn" id="mlSave" disabled>${ico('plus')}Yazışmaları Ekle</button></div>`, 860);
  const existing = new Set(); let rows = [];
  const exP = sb.from('documents').select('message_key').eq('work_item_id', w.id).not('message_key', 'is', null).then(({ data }) => (data || []).forEach((x) => existing.add(x.message_key)));
  const draw = () => {
    rows.sort((a, b) => String(a.date || '9').localeCompare(String(b.date || '9')));
    const n = rows.filter((r) => r.on).length, dup = rows.filter((r) => r.dup).length;
    $('#mlInfo', f).textContent = rows.length ? `${rows.length} mesaj bulundu${dup ? ` · ${dup} tanesi zaten kayıtlı` : ''} · ${n} eklenecek` : '';
    $('#mlSave', f).disabled = !n; $('#mlSave', f).innerHTML = `${ico('plus')}${n ? n + ' Yazışmayı Ekle' : 'Yazışmaları Ekle'}`;
    $('#mlList', f).innerHTML = rows.length ? `<div class="mllist">${rows.map((r, i) => `<div class="mlr ${r.on ? '' : 'off'}" data-i="${i}">
      <label class="mlc"><input type="checkbox" data-k="on" ${r.on ? 'checked' : ''} ${r.dup ? 'disabled' : ''}></label>
      <div class="mlb"><div class="mlh"><input type="datetime-local" data-k="date" value="${r.date ? toLocalDT(r.date) : ''}" ${r.date ? '' : 'class="need"'}><b>${esc(mailName(r.from) || 'Gönderen bilinmiyor')}</b>${r.to ? `<small>→ ${esc(mailName(r.to.split(/[;,]/)[0]))}${r.to.split(/[;,]/).filter((x) => x.trim()).length > 1 ? ' +' + (r.to.split(/[;,]/).filter((x) => x.trim()).length - 1) : ''}</small>` : ''}
        ${r.dup ? '<span class="tag t-tamamlandi">Zaten kayıtlı</span>' : r.split ? '<span class="tag vtag">Zincirden ayrıldı</span>' : ''}${r.file ? `<small class="muted">${ico('clip')}${esc(r.file.name)}</small>` : ''}</div>
        <input class="mls" data-k="subject" value="${esc(r.subject)}" placeholder="Konu" maxlength="300">
        <div class="mlk">${Object.keys(MKIND).map((k) => `<a data-kk="${k}" class="mk k-${k} ${r.kinds.includes(k) ? 'on' : ''}">${MKIND[k]}</a>`).join('')}</div>
        <input class="mlsum" data-k="summary" value="${esc(r.summary)}" placeholder="Kısa özet (isteğe bağlı)" maxlength="600">
        <details><summary>E-posta metni (${r.body.length.toLocaleString('tr-TR')} karakter)</summary><pre>${esc(r.body.slice(0, 4000))}${r.body.length > 4000 ? '\n…' : ''}</pre></details></div></div>`).join('')}</div>` : '';
    $$('.mlr', f).forEach((el) => {
      const r = rows[+el.dataset.i];
      $$('[data-k]', el).forEach((inp) => (inp.oninput = inp.onchange = () => { const k = inp.dataset.k; if (k === 'on') { r.on = inp.checked; draw(); return; } r[k] = k === 'date' ? (inp.value ? fromLocalDT(inp.value) : null) : inp.value; if (k === 'date') inp.classList.toggle('need', !inp.value); }));
      $$('[data-kk]', el).forEach((a) => (a.onclick = () => { const k = a.dataset.kk; r.kinds = r.kinds.includes(k) ? r.kinds.filter((x) => x !== k) : [...r.kinds, k]; a.classList.toggle('on'); }));
    });
  };
  const addMail = (mail, file) => {
    mailSplit(mail).forEach((m, i) => {
      const key = mailKey(m);
      if (rows.some((r) => r.key === key)) return;
      rows.push({ ...m, key, file: i === 0 ? file : null, split: i > 0, dup: existing.has(key), on: !existing.has(key), kinds: guessKinds(m), summary: '', subject: (m.subject || '').slice(0, 300) });
    });
  };
  const take = async (files) => {
    await exP;
    for (const file of [...files]) {
      if (!/\.(msg|eml)$/i.test(file.name)) { toast(`${file.name}: yalnızca .msg ve .eml e-postaları eklenebilir.`, true); continue; }
      try { addMail(await parseMail(file), file.size <= DOC_MAX ? file : null); } catch (e) { toast(`${file.name}: okunamadı (${e.message})`, true); }
    }
    draw();
  };
  $('#mlPick', f).onclick = () => pickFiles(take);
  const dz = $('#mlDz', f);
  dz.ondragover = (e) => { e.preventDefault(); dz.classList.add('on'); }; dz.ondragleave = () => dz.classList.remove('on');
  dz.ondrop = (e) => { e.preventDefault(); dz.classList.remove('on'); take(e.dataTransfer.files); };
  $('#mlParse', f).onclick = async () => {
    const t = $('#mlTxt', f).value.trim(); if (!t) return;
    await exP;
    mailSplit({ body: t, subject: '' }).filter((m) => m.body).forEach((m) => { const key = mailKey(m); if (!rows.some((r) => r.key === key)) rows.push({ ...m, key, file: null, split: false, dup: existing.has(key), on: !existing.has(key), kinds: guessKinds(m), summary: '', subject: (m.subject || '').slice(0, 300) }); });
    $('#mlTxt', f).value = ''; draw();
  };
  f.onsubmit = async (e) => {
    e.preventDefault();
    const todo = rows.filter((r) => r.on && !r.dup);
    if (todo.some((r) => !r.date)) return toast('Tarihi okunamayan yazışmalar var: lütfen kırmızı çerçeveli tarihleri girin.', true);
    const b = $('#mlSave', f); b.disabled = true; let ok = 0; const fails = [];
    for (const r of todo) {
      b.textContent = `Ekleniyor… ${ok + 1}/${todo.length}`;
      let path = null;
      if (r.file) {
        path = `${w.id}/${crypto.randomUUID()}/${safeKey(r.file.name)}`;
        const up = await sb.storage.from('belgeler').upload(path, r.file, { contentType: r.file.type || (/\.msg$/i.test(r.file.name) ? 'application/vnd.ms-outlook' : 'message/rfc822'), upsert: false });
        if (up.error) path = null;
      }
      const ins = await sb.from('documents').insert({ work_item_id: w.id, created_by: S.me.id, category: 'eposta', source: 'kullanici', title: (r.subject || firstSentence(r.body) || '(konusuz e-posta)').slice(0, 300), doc_date: r.date,
        mail_from: r.from || null, mail_to: r.to || null, mail_cc: r.cc || null, body: r.body ? r.body.slice(0, 200000) : (r.subject || '—'), summary: r.summary.trim() || null, mail_kinds: r.kinds, message_key: r.key,
        file_path: path, file_name: path ? r.file.name.slice(0, 250) : null, file_size: path ? r.file.size : null, mime_type: path ? r.file.type || null : null });
      if (ins.error) { if (path) await sb.storage.from('belgeler').remove([path]); if (ins.error.code === '23505') { r.dup = true; continue; } fails.push(trErr(ins.error)); continue; }
      ok++;
    }
    if (fails.length) toast('Eklenemeyen yazışmalar: ' + fails.slice(0, 3).join(' · '), true);
    if (ok) { toast(ok === 1 ? 'Yazışma eklendi.' : `${ok} yazışma eklendi.`); close(); after && after(); } else { b.disabled = false; draw(); }
  };
}
// tarihçedeki yazışma kutusu
const mailBox = (d) => { const to = d.mail_to ? d.mail_to.split(/[;,]/).filter((x) => x.trim()) : [];
  return `<div class="ml tdoc" data-doc="${d.id}"><div class="hd"><b>${esc(mailName(d.mail_from) || 'Gönderen bilinmiyor')}</b>${to.length ? `<span>→ ${esc(mailName(to[0]))}${to.length > 1 ? ', +' + (to.length - 1) + ' kişi' : ''}</span>` : ''}${mkTags(d.mail_kinds)}</div>
  <p>${esc(d.summary || firstSentence(d.body) || d.title)}</p>
  <div class="ft"><span>Konu: ${esc(d.title)}</span><span class="sp"></span>${d.file_path ? `<span>${ico('clip')}Orijinal e-posta</span>` : '<span>Metni görüntüle</span>'}</div></div>`; };

// ---------------------------------------------------------------- BEKLEYEN ÖNERİLER (SSGY Asistan)
// Asistan yazışmalardan değişiklik önerir; kullanıcı onaylamadan hiçbir kayıt değişmez. Uygulama suggestion_apply ile kullanıcının kendi yetkisiyle yapılır.
const SUG_ICO = { wbs_ilerleme: ['list', 'd-solve'], aksiyon_kapat: ['check', 'd-solve'], aksiyon_yeni: ['task', 'd-note'], risk_yeni: ['warn', 'd-block'], bitis_tarihi: ['clock', 'd-new'], durum: ['dots', 'd-new'], eslestir: ['mail', 'd-mail'] };
async function sugCount() {
  if (isSirket()) return 0;
  const { count } = await sb.from('ai_suggestions').select('id', { count: 'exact', head: true }).eq('status', 'bekliyor');
  return count || 0;
}
function sugRefreshBadge() { S.sugN = undefined; renderSide(); }
function sugChg(s) {
  const p = s.payload || {};
  if (s.kind === 'wbs_ilerleme') return `<span class="chg">${p.old_progress != null ? `<s>%${Math.round(p.old_progress)}</s> → ` : ''}<em>%${Math.round(p.progress)}</em>${p.actual_end && p.progress >= 100 ? ` · bitiş ${fD(p.actual_end)}` : ''}</span>`;
  if (s.kind === 'bitis_tarihi') return `<span class="chg">${p.old_due ? `<s>${fD(p.old_due)}</s> → ` : ''}<input type="date" data-o="due_date" value="${esc(p.due_date || '')}"></span>`;
  if (s.kind === 'durum') return `<span class="chg">${p.old_status ? `<s>${esc(STATUS[p.old_status] || p.old_status)}</s> → ` : ''}<em>${esc(STATUS[p.status] || (p.is_blocked ? 'Tıkalı' : p.status || ''))}</em></span>`;
  if (s.kind === 'risk_yeni') return `<span class="chg">· Olasılık ${p.probability || 3} · Etki ${p.impact || 3}</span>`;
  if (s.kind === 'aksiyon_kapat') return p.assignee_id ? `<span class="chg">· ${esc(pname(p.assignee_id))}</span>` : '';
  return '';
}
function sugExtra(s) {
  const p = s.payload || {};
  if (s.kind === 'aksiyon_kapat') return `<div class="nt">Kapanış notu (zorunlu, düzenlenebilir)<input data-o="note" value="${esc(p.note || '')}" maxlength="500"></div>`;
  if (s.kind === 'aksiyon_yeni') return `<div class="nt sgf"><label>Sorumlu<select data-o="assignee_id">${opts(activeProfiles(), p.assignee_id || S.me.id)}</select></label><label>Son tarih<input type="date" data-o="due_date" value="${esc(p.due_date || '')}"></label></div>`;
  return '';
}
const sugEv = (s) => (s.evidence ? `<div class="ev">“${esc(s.evidence)}”${s.evidence_src ? `<small>${esc(s.evidence_src)}${s.document_id ? ` · <a data-sdoc="${s.document_id}">e-postayı aç</a>` : ''}</small>` : ''}</div>` : '');

// Taslaklar: yalnızca açan kişi, sorumlu ve yöneticilerin gördüğü, raporlara düşmeyen kayıtlar
async function viewDrafts(main) {
  await loadItems();
  const L = (S.items || []).filter((w) => w.is_draft);
  const top = L.filter((w) => !L.some((p) => p.id === w.parent_id));
  const kids = (w) => L.filter((c) => c.parent_id === w.id);
  const row = (w, d) => `<tr data-no="${w.item_no}" class="clk"><td style="padding-left:${10 + d * 18}px">${d ? '↳ ' : ''}<span class="code">${rc(w)}</span></td><td><b>${esc(w.title)}</b></td><td>${esc(TYPES[w.item_type] || w.item_type)}</td><td>${tagS(w.status)}</td><td>${esc(pname(w.owner_id))}</td><td>${esc(pname(w.created_by))}</td><td>${fD(w.created_at)}</td></tr>`;
  const tree = (w, d) => row(w, d) + kids(w).map((c) => tree(c, d + 1)).join('');
  main.innerHTML = `
  <div class="ph"><div><p class="crumb">Kayıtlar › Taslaklar</p><h1>Taslaklar</h1><p>Raporlarda, panoda, listelerde ve maillerde görünmeyen kayıtlar. Yalnızca açan kişi, sorumlu ve yöneticiler görür. Hazır olan taslağı açıp <b>Yayına al</b> ile yayınlayın.</p></div>
    <span class="sp"></span><a class="btn" href="#/yeni?tur=proje">${ico('plus')}Yeni Kayıt</a></div>
  ${L.length ? `<div class="card tw"><table class="t"><thead><tr><th>Kod</th><th>Başlık</th><th>Tür</th><th>Durum</th><th>Sorumlu</th><th>Açan</th><th>Açılış</th></tr></thead><tbody>${top.map((w) => tree(w, 0)).join('')}</tbody></table></div>`
    : `<div class="card empty">${ico('edit')}<p><b>Taslak kayıt yok.</b></p><p class="muted">Yeni Kayıt formunda proje veya talep açarken “Taslak olarak kaydet” kutusunu işaretleyin.</p></div>`}`;
  $$('tr[data-no]', main).forEach((r) => (r.onclick = () => { location.hash = '#/kayit/' + r.dataset.no; }));
  if (S.draftN !== L.length) { S.draftN = L.length; renderSide(); }
}
async function viewSuggestions(main, q) {
  const onlyW = q?.get('w') || '';
  const since = new Date(Date.now() - 86400000).toISOString(), mon = new Date(); mon.setDate(1); mon.setHours(0, 0, 0, 0);
  const [{ data: L, error }, { count: done }, { count: proc }] = await Promise.all([
    sb.from('ai_suggestions').select('*').eq('status', 'bekliyor').order('created_at'),
    sb.from('ai_suggestions').select('id', { count: 'exact', head: true }).eq('status', 'uygulandi').gte('decided_at', mon.toISOString()),
    sb.from('documents').select('id', { count: 'exact', head: true }).eq('source', 'asistan').gte('created_at', since),
    loadItems(), loadAllItems().catch(() => {}),
  ]);
  if (error) throw error;
  const all = (L || []).filter((s) => !onlyW || s.work_item_id === onlyW);
  const un = all.filter((s) => s.kind === 'eslestir' && !s.work_item_id), sug = all.filter((s) => !(s.kind === 'eslestir' && !s.work_item_id));
  const groups = [...new Set(sug.map((s) => s.work_item_id))].map((id) => ({ w: itemById(id) || (S.allItems || []).find((x) => x.id === id), list: sug.filter((s) => s.work_item_id === id) }));
  const ow = onlyW && (itemById(onlyW) || (S.allItems || []).find((x) => x.id === onlyW));
  main.innerHTML = `<div class="ph"><div><h1>Bekleyen Öneriler</h1><p class="sub">SSGY Asistan’ın yazışmalardan çıkardığı değişiklikler. Siz onaylamadan hiçbir kayıt değişmez.</p></div></div>
    ${ow ? `<div class="sugb">${ico('filter')}<span>Yalnızca <b>${esc(rc(ow))} ${esc(ow.title)}</b> kaydının önerileri gösteriliyor.</span><span class="sp"></span><a class="btn o sm" href="#/oneriler">Tümünü göster</a></div>` : ''}
    <div class="sumc"><div><b>${proc || 0}</b><span>yazışma işlendi (son 24 saat)</span></div><div><b>${sug.length}</b><span>öneri onay bekliyor</span></div><div><b>${un.length}</b><span>eşleştirilemeyen yazışma</span></div><div><b>${done || 0}</b><span>bu ay uygulanan öneri</span></div></div>
    ${!all.length ? `<div class="card empty">${ico('check')} Bekleyen öneri yok.<br><small class="muted">SSGY Asistan yazışmaları işledikçe öneriler burada görünür. Yazışmaları kayıtlara elle de ekleyebilirsiniz: kayıt detayı → Tarihçe ve Notlar → Yazışma Ekle.</small></div>` : ''}
    ${groups.map((g, gi) => `<div class="sg" data-g="${gi}">
      <div class="sg-h">${g.w ? `<a class="code" href="#/kayit/${g.w.item_no}">${esc(rc(g.w))}</a><b>${esc(g.w.title)}</b>` : '<b>Kayıt</b>'}<span class="muted" style="font-size:12px">· ${g.list.length} öneri</span><span class="sp"></span><label class="sga"><input type="checkbox" data-all> Tümünü seç</label></div>
      ${g.list.map((s) => `<div class="sr" data-s="${s.id}"><input type="checkbox" data-c ${s.confidence === 'kesin' ? 'checked' : ''}><span class="ic ${SUG_ICO[s.kind][1]}">${ico(SUG_ICO[s.kind][0])}</span><div class="m">
        <div class="t">${esc(s.title)} ${sugChg(s)}<span class="conf ${s.confidence === 'kesin' ? 'h' : 'm'}">${s.confidence === 'kesin' ? 'Kesin eşleşme' : 'Kontrol edin'}</span></div>
        ${sugEv(s)}${sugExtra(s)}</div></div>`).join('')}
      <div class="sg-f"><span class="muted sgn" style="font-size:12px"></span><span class="sp"></span><button type="button" class="btn o sm" data-rej>${ico('x')}Seçilenleri Reddet</button><button type="button" class="btn g sm" data-ok>${ico('check')}Seçilenleri Uygula</button></div>
    </div>`).join('')}
    ${un.length ? `<div class="sg"><div class="sg-h">${ico('mail')}<b>Eşleştirilemeyen yazışmalar</b><span class="muted" style="font-size:12px">· Asistan hangi kayda ait olduğundan emin olamadı</span></div>
      ${un.map((s) => { const p = s.payload || {}; const cand = p.candidate_id && (itemById(p.candidate_id) || (S.allItems || []).find((x) => x.id === p.candidate_id));
        return `<div class="um" data-s="${s.id}">${ico('mail')}<div style="flex:1;min-width:0"><b>${esc(p.subject || s.title)}</b><div class="muted" style="font-size:12px">${esc(mailName(p.from) || '')}${p.date ? ' · ' + fDT(p.date) : ''}</div>${p.summary ? `<div style="font-size:12.5px;margin-top:3px">${esc(p.summary)}</div>` : ''}</div>
        <select data-w><option value="">Kayıt seçin…</option>${(S.items || []).filter((w) => OPEN(w)).sort((a, b) => a.item_no - b.item_no).map((w) => `<option value="${w.id}" ${cand && cand.id === w.id ? 'selected' : ''}>${esc(rc(w))} ${esc(w.title.length > 50 ? w.title.slice(0, 50) + '…' : w.title)}</option>`).join('')}</select>
        <button type="button" class="btn o sm" data-bind>Bağla</button><button type="button" class="btn ghost sm" data-ign>Yok say</button></div>`; }).join('')}</div>` : ''}`;
  const reload = () => { sugRefreshBadge(); viewSuggestions(main, q); };
  $$('[data-sdoc]', main).forEach((a) => (a.onclick = async () => { const { data: d } = await sb.from('documents').select('*').eq('id', a.dataset.sdoc).maybeSingle(); d ? docView(d) : toast('E-posta bulunamadı.', true); }));
  const over = (el) => { const o = {}; $$('[data-o]', el).forEach((i) => { o[i.dataset.o] = i.value; }); return o; };
  $$('.sg[data-g]', main).forEach((box) => {
    const cnt = () => { const n = $$('[data-c]:checked', box).length; $('.sgn', box).textContent = n ? `${n} öneri seçili` : 'Öneri seçin'; $('[data-ok]', box).disabled = $('[data-rej]', box).disabled = !n; $('[data-all]', box).checked = n === $$('[data-c]', box).length; };
    $$('[data-c]', box).forEach((c) => (c.onchange = cnt)); cnt();
    $('[data-all]', box).onchange = (e) => { $$('[data-c]', box).forEach((c) => (c.checked = e.target.checked)); cnt(); };
    $('[data-ok]', box).onclick = async (e) => {
      const sel = $$('[data-c]:checked', box).map((c) => c.closest('.sr')); e.target.disabled = true; let ok = 0; const fails = [];
      for (const r of sel) { const { error } = await sb.rpc('suggestion_apply', { p_id: r.dataset.s, p_over: over(r) }); if (error) fails.push(trErr(error)); else ok++; }
      if (fails.length) toast(`${fails.length} öneri uygulanamadı: ${fails[0]}`, true);
      if (ok) toast(ok === 1 ? 'Öneri uygulandı.' : `${ok} öneri uygulandı.`);
      reload();
    };
    $('[data-rej]', box).onclick = async () => {
      const ids = $$('[data-c]:checked', box).map((c) => c.closest('.sr').dataset.s);
      if (!confirm(`${ids.length} öneri reddedilsin mi? Kayıtlarda değişiklik yapılmaz.`)) return;
      const { error } = await sb.from('ai_suggestions').update({ status: 'reddedildi', decided_by: S.me.id, decided_at: new Date().toISOString() }).in('id', ids);
      if (error) return toast(trErr(error), true);
      toast('Öneriler reddedildi.'); reload();
    };
  });
  $$('.um', main).forEach((el) => {
    $('[data-bind]', el).onclick = async () => {
      const wid = $('[data-w]', el).value; if (!wid) return toast('Önce yazışmanın ait olduğu kaydı seçin.', true);
      const { error } = await sb.rpc('suggestion_apply', { p_id: el.dataset.s, p_over: { work_item_id: wid } });
      if (error) return toast(trErr(error), true);
      toast('Yazışma kayda eklendi.'); reload();
    };
    $('[data-ign]', el).onclick = async () => {
      const { error } = await sb.from('ai_suggestions').update({ status: 'reddedildi', decided_by: S.me.id, decided_at: new Date().toISOString() }).eq('id', el.dataset.s);
      if (error) return toast(trErr(error), true); reload();
    };
  });
}
// kayıt detayındaki öneri şeridi
async function sugBanner(box, w) {
  if (!box || isSirket()) return;
  const { data } = await sb.from('ai_suggestions').select('kind').eq('status', 'bekliyor').eq('work_item_id', w.id);
  if (!data?.length || !box.isConnected) return;
  const K = { wbs_ilerleme: 'WBS ilerlemesi', aksiyon_kapat: 'aksiyon kapatma', aksiyon_yeni: 'yeni aksiyon', risk_yeni: 'yeni risk', bitis_tarihi: 'bitiş tarihi', durum: 'durum', eslestir: 'yazışma' };
  box.innerHTML = `<div class="sugb">${ico('chat')}<span>SSGY Asistan bu kayıt için <b>${data.length} öneri</b> hazırladı: ${[...new Set(data.map((s) => K[s.kind]))].join(', ')}.</span><span class="sp"></span><a class="btn sm sugbtn" href="#/oneriler?w=${w.id}">İncele</a></div>`;
}

// ---------------------------------------------------------------- TARİHÇE RAPORU
// Kaydın hayat hikâyesi: durum dönemleri, yazışmalar, aksiyonlar, WBS kilometre taşları tek zaman çizelgesinde + aylık liste
const HR_CAT = { mail: ['Yazışmalar', '#6D3FE0'], karar: ['Karar / Onay', 'var(--green)'], risk: ['Gecikme / Risk', 'var(--red)'], aksiyon: ['Aksiyonlar', 'var(--navy)'], wbs: ['WBS kilometre taşları', 'var(--amber)'], durum: ['Durum ve tarih değişiklikleri', 'var(--ink3)'], not: ['Notlar', 'var(--mute2)'] };
const ST_COL = { planlama: 'var(--mute2)', yapilacak: '#64748B', devam: 'var(--navy)', test: '#0F766E', bekliyor: 'var(--amber)', tamamlandi: 'var(--green)', iptal: 'var(--red)' };
// rapordaki kilometre taşları: WBS satırlarından önemli olanlar seçilir (plan ve uyarıları etkilemez)
function msPick(w, wbs, after) {
  const T = wbsTree(wbs), on = new Set(wbs.filter((r) => r.report_key).map((r) => r.id));
  const { f, close } = modal(`${mHead('list', 'Kilometre Taşlarını Seç')}
    <p class="muted" style="margin:-4px 0 10px;font-size:12.5px">Tarihçe raporunun zaman çizelgesinde ve listesinde yalnızca işaretlediğiniz WBS adımları görünür. Bu seçim planı ve uyarıları değiştirmez. ◆ işaretliler WBS’te kilometre taşı olarak tanımlı olanlardır.</p>
    <div class="mspk">${T.map((r) => `<label class="l${r.lvl}${r.kids ? ' mph' : ''}"><input type="checkbox" value="${r.id}" ${on.has(r.id) ? 'checked' : ''}><span class="no">${r.no}</span><span class="t">${r.is_milestone ? '◆ ' : ''}${esc(r.title)}</span><small>${fD(r.end_date)}${Number(r.progress) >= 100 ? ' · ✓' : ' · %' + Math.round(r.progress || 0)}</small></label>`).join('')}</div>
    <div class="form-actions"><span class="muted" style="font-size:12px" id="msN"></span><span class="sp"></span><button type="button" class="btn ghost" data-close>Vazgeç</button><button class="btn">${ico('check')}Kaydet</button></div>`, 680);
  const cnt = () => ($('#msN', f).textContent = `${$$('.mspk input:checked', f).length} adım seçili`);
  $$('.mspk input', f).forEach((i) => (i.onchange = cnt)); cnt();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const sel = new Set($$('.mspk input:checked', f).map((i) => i.value));
    const add = wbs.filter((r) => sel.has(r.id) && !r.report_key).map((r) => r.id), del = wbs.filter((r) => !sel.has(r.id) && r.report_key).map((r) => r.id);
    for (const [ids, v] of [[add, true], [del, false]]) {
      if (!ids.length) continue;
      const { error } = await rawFrom('wbs_items').update({ report_key: v }).in('id', ids);
      if (error) return toast(trErr(error), true);
    }
    toast('Kilometre taşları kaydedildi.'); close(); after();
  };
}
async function viewHistReport(main, no) {
  const { data: w, error } = await rawFrom('work_items').select('*').eq('item_no', no).maybeSingle();
  if (error) throw error;
  if (!w) { main.innerHTML = '<div class="card empty">Kayıt bulunamadı.</div>'; return; }
  const [auR, docs, acR, riR, wbR, ntR] = await Promise.all([
    sb.from('audit_logs').select('action,old_data,new_data,changed_at,changed_by').eq('table_name', 'work_items').eq('record_id', w.id).order('changed_at').limit(1000),
    loadDocs((q) => q.eq('work_item_id', w.id)).catch(() => []),
    sb.from('actions').select('id,title,status,created_at,completed_at,due_date,assignee_id,close_note').eq('work_item_id', w.id),
    sb.from('risks').select('id,ref_code,title,score,status,created_at,closed_at').eq('work_item_id', w.id),
    rawFrom('wbs_items').select('id,parent_id,sort,title,start_date,end_date,progress,is_milestone,report_key,actual_end,created_at').eq('work_item_id', w.id),
    sb.from('work_notes').select('body,note_type,created_at,author_id').eq('work_item_id', w.id),
    loadItems().catch(() => {}),
  ]);
  const au = auR.data || [], acts = acR.data || [], risks = riR.data || [], wbs = wbR.data || [], notes = ntR.data || [];
  const mails = (docs || []).filter((d) => d.category === 'eposta');
  // durum dönemleri
  let st0 = au.find((a) => a.action === 'INSERT')?.new_data?.status || au.find((a) => a.action === 'UPDATE' && a.old_data?.status !== a.new_data?.status)?.old_data?.status || w.status;
  const stCh = au.filter((a) => a.action === 'UPDATE' && a.old_data && a.new_data && a.old_data.status !== a.new_data.status);
  const dueCh = au.filter((a) => a.action === 'UPDATE' && a.old_data && a.new_data && (a.old_data.due_date || '') !== (a.new_data.due_date || ''));
  const t0 = new Date(Math.min(...[w.created_at, w.start_date, ...mails.map((d) => d.doc_date), ...acts.map((a) => a.created_at), ...wbs.map((r) => r.start_date)].filter(Boolean).map((x) => dt(x).getTime())));
  const tEnd = new Date(Math.max(...[new Date().toISOString(), w.due_date, w.est_due_date, w.completed_at, ...wbs.map((r) => r.end_date), ...acts.map((a) => a.due_date)].filter(Boolean).map((x) => dt(x).getTime())));
  const A = new Date(t0.getFullYear(), t0.getMonth(), 1), B = new Date(tEnd.getFullYear(), tEnd.getMonth() + 1, 1), span = B - A;
  const X = (d) => Math.max(0, Math.min(100, ((dt(d) - A) / span) * 100));
  const months = []; for (let d = new Date(A); d < B; d.setMonth(d.getMonth() + 1)) months.push(new Date(d));
  const segs = []; let cur = { s: st0, a: w.created_at };
  stCh.forEach((c) => { segs.push({ ...cur, b: c.changed_at }); cur = { s: c.new_data.status, a: c.changed_at }; });
  segs.push({ ...cur, b: OPEN(w) ? new Date().toISOString() : w.completed_at || new Date().toISOString() });
  // aksiyon izleri (çakışmayan satırlar)
  const tracks = [], aBars = acts.slice().sort((a, b) => (a.created_at < b.created_at ? -1 : 1)).map((a) => {
    const late = a.status === 'acik' && a.due_date && a.due_date < isoToday(), s = X(a.created_at), e = Math.max(s + 1.2, X(a.status === 'acik' ? (a.due_date && a.due_date > isoToday() ? a.due_date : new Date()) : a.completed_at || a.created_at));
    let t = tracks.findIndex((end) => end + 0.6 < s); if (t < 0) { tracks.push(0); t = tracks.length - 1; } tracks[t] = Math.max(e, s + 9);
    return { a, s, e, t, cls: a.status === 'tamamlandi' ? 'ok' : a.status === 'iptal' ? 'cx' : late ? 'late' : 'op' };
  });
  const ms = wbs.filter((r) => r.report_key).sort((a, b) => String(a.end_date).localeCompare(String(b.end_date))), msEdit = wbs.length && canEdit(w);
  const mailCat = (d) => { const k = d.mail_kinds || []; return k.includes('gecikme') || k.includes('sorun') ? 'risk' : k.includes('karar') || k.includes('onay') ? 'karar' : 'mail'; };
  // olaylar
  const ev = [];
  mails.forEach((d) => ev.push({ at: d.doc_date, cat: mailCat(d), ico: 'mail', cls: 'd-mail', doc: d.id, t: `<b>${esc(d.summary || d.title)}</b>`, s: `Yazışma · ${esc(mailName(d.mail_from) || '')}${(d.mail_kinds || []).length ? ' · ' + d.mail_kinds.map((k) => MKIND[k]).join(', ') : ''}` }));
  (docs || []).filter((d) => d.category === 'onay').forEach((d) => ev.push({ at: d.doc_date, cat: 'karar', ico: 'check', cls: 'd-solve', doc: d.id, t: `<b>${esc(d.title)}</b>`, s: `Onay dokümanı${d.approval_status ? ' · ' + DAPPR[d.approval_status] : ''}` }));
  stCh.forEach((c) => ev.push({ at: c.changed_at, cat: 'durum', ico: 'dots', cls: 'd-chg', t: `Durum: ${esc(STATUS[c.old_data.status] || c.old_data.status)} → <b>${esc(STATUS[c.new_data.status] || c.new_data.status)}</b>`, s: esc(c.changed_by ? pname(c.changed_by) : 'Sistem') }));
  dueCh.forEach((c) => ev.push({ at: c.changed_at, cat: 'durum', ico: 'clock', cls: 'd-new', t: `Bitiş tarihi: ${fD(c.old_data.due_date)} → <b>${fD(c.new_data.due_date)}</b>`, s: esc(c.changed_by ? pname(c.changed_by) : 'Sistem') }));
  acts.forEach((a) => { ev.push({ at: a.created_at, cat: 'aksiyon', ico: 'task', cls: 'd-note', t: `Aksiyon açıldı: <b>${esc(a.title)}</b>`, s: `${esc(pname(a.assignee_id))}${a.due_date ? ' · son tarih ' + fD(a.due_date) : ''}` });
    if (a.status === 'tamamlandi' && a.completed_at) ev.push({ at: a.completed_at, cat: 'aksiyon', ico: 'check', cls: 'd-solve', t: `Aksiyon kapandı: <b>${esc(a.title)}</b>`, s: esc(a.close_note ? (a.close_note.length > 140 ? a.close_note.slice(0, 140) + '…' : a.close_note) : pname(a.assignee_id)) }); });
  risks.forEach((r) => ev.push({ at: r.created_at, cat: 'risk', ico: 'shield', cls: 'd-block', t: `Risk eklendi: <b>${esc(r.title)}</b>`, s: `${esc(r.ref_code || '')} · skor ${r.score} (${rLvl(r.score)[0]})` }));
  ms.filter((r) => r.actual_end && Number(r.progress) >= 100).forEach((r) => ev.push({ at: r.actual_end + 'T12:00:00', cat: 'wbs', ico: 'list', cls: 'd-solve', t: `WBS tamamlandı: <b>${esc(r.title)}</b>`, s: `plan bitiş ${fD(r.end_date)}` }));
  notes.forEach((n) => ev.push({ at: n.created_at, cat: n.note_type === 'tikanma' ? 'risk' : 'not', ico: 'chat', cls: n.note_type === 'tikanma' ? 'd-block' : 'd-note', t: esc(n.body.length > 220 ? n.body.slice(0, 220) + '…' : n.body), s: `Not · ${esc(NOTE_T[n.note_type] || '')} · ${esc(pname(n.author_id))}` }));
  ev.push({ at: w.created_at, cat: 'durum', ico: 'plus', cls: 'd-new', t: '<b>Kayıt açıldı</b>', s: esc(w.created_by ? pname(w.created_by) : '') });
  ev.sort((a, b) => (a.at < b.at ? 1 : -1));
  // göstergeler
  const startD = w.start_date || w.created_at, endD = w.completed_at || new Date().toISOString();
  const est = w.est_due_date || (wbs.length ? wbs.map((r) => r.end_date).sort().pop() : null);
  const dev = !w.due_date ? null : !OPEN(w) && w.completed_at ? dDiff(w.due_date, w.completed_at.slice(0, 10)) : est ? dDiff(w.due_date, est) : w.due_date < isoToday() ? dDiff(w.due_date, isoToday()) : 0;
  const nKarar = mails.filter((d) => mailCat(d) === 'karar').length + (docs || []).filter((d) => d.category === 'onay').length;
  const openA = acts.filter((a) => a.status === 'acik'), openR = risks.filter((r) => ['acik', 'izleniyor'].includes(r.status));
  const sum = `Kayıt ${fD(w.created_at)} tarihinde açıldı${w.start_date ? `, ${fD(w.start_date)} tarihinde başladı` : ''}. Bugüne kadar ${mails.length} yazışma kaydedildi${nKarar ? `, bunların ${nKarar} tanesi karar veya onay içeriyor` : ''}. ${acts.length ? `${acts.length} aksiyonun ${acts.filter((a) => a.status === 'tamamlandi').length} tanesi kapandı. ` : ''}${w.due_date ? `Plan bitiş ${fD(w.due_date)}${est && est !== w.due_date ? `, tahmini bitiş ${fD(est)}` : ''}${dev ? ` (${dev > 0 ? '+' : ''}${dev} gün sapma)` : ''}.` : 'Bitiş tarihi girilmemiş.'}`;
  const pt = (d) => `<span class="pt c-${MAIL_COL(d)}" data-cat="${mailCat(d)}" style="left:${X(d.doc_date)}%" title="${esc(fD(d.doc_date) + ' · ' + (d.summary || d.title))}" data-doc="${d.id}"></span>`;
  const nT = Math.max(1, tracks.length), lbT = [];
  const msL = ms.map((r) => { const x = X(r.actual_end || r.end_date); let k = lbT.findIndex((e) => e < x); if (k < 0) { lbT.push(0); k = lbT.length - 1; } lbT[k] = x + Math.min(24, 1.2 + (r.title.length > 26 ? 26 : r.title.length) * 0.62); return { r, x, k }; });
  main.innerHTML = `<div class="hrep">
    <div class="ph noprint"><a class="btn o sm" href="#/kayit/${w.item_no}">${ico('right')}Kayda dön</a><span class="sp"></span><button type="button" class="btn sm" id="hrPrint">${ico('down')}PDF / Yazdır</button></div>
    <div class="card">
      <div class="rh"><div><div><span class="code">${esc(rc(w))}</span> <b style="font-size:17px">${esc(w.title)} · Tarihçe Raporu</b></div>
        <div class="muted" style="font-size:12px;margin-top:3px">Sorumlu: ${esc(pname(w.owner_id))} · Açılış ${fD(w.created_at)}${w.due_date ? ' · Plan bitiş ' + fD(w.due_date) : ''} · Durum: <span class="tag ${'t-' + w.status}">${esc(STATUS[w.status])}</span>${w.is_blocked ? ' <span class="tag t-iptal">Tıkalı</span>' : ''}</div></div>
        <span class="sp"></span><small class="muted">Rapor tarihi ${fDT(new Date())}</small></div>
      <div class="kp"><div><b>${Math.max(0, dDiff(startD.slice(0, 10), endD.slice(0, 10)))} gün</b><span>${OPEN(w) ? 'geçen süre' : 'toplam süre'}</span></div><div><b>${mails.length}</b><span>yazışma</span></div><div><b>${nKarar}</b><span>karar / onay</span></div><div><b>${acts.filter((a) => a.status === 'tamamlandi').length} / ${acts.length}</b><span>aksiyon kapandı</span></div><div><b class="${dev > 0 ? 'late' : ''}">${dev == null ? '—' : (dev > 0 ? '+' : '') + dev + ' gün'}</b><span>plana göre sapma</span></div></div>
      <div class="hchips noprint">${Object.entries(HR_CAT).map(([k, v]) => `<a class="on" data-cat-t="${k}"><i style="background:${v[1]}"></i>${v[0]}</a>`).join('')}</div>
      <div class="gt">
        <div class="ax"><div class="lg"><span class="tdy">│ Bugün</span> <span>┆ Plan bitiş</span></div><div class="axm">${months.map((m) => `<span style="left:${X(m)}%">${m.toLocaleDateString('tr-TR', { month: 'short' })}${m.getMonth() === 0 || +m === +months[0] ? ' ' + m.getFullYear() : ''}</span>`).join('')}</div></div>
        <div class="ln" data-cat="durum"><b>Durum</b><div class="tr">${segs.map((s) => `<span class="bd" style="left:${X(s.a)}%;width:${Math.max(0.8, X(s.b) - X(s.a))}%;background:${ST_COL[s.s] || 'var(--mute2)'}" title="${esc(STATUS[s.s] || s.s)} · ${fD(s.a)} – ${fD(s.b)}">${esc(STATUS[s.s] || s.s)}</span>`).join('')}</div></div>
        <div class="ln"><b>Yazışmalar</b><div class="tr">${mails.map(pt).join('') || '<small class="muted ept">Yazışma yok</small>'}</div></div>
        <div class="ln" data-cat="aksiyon" style="min-height:${nT * 24 + 18}px"><b>Aksiyonlar</b><div class="tr">${aBars.map((x) => `<span class="ab ${x.cls}" style="left:${x.s}%;width:${x.e - x.s}%;top:${9 + x.t * 24}px" title="${esc(x.a.title)} · ${fD(x.a.created_at)} – ${x.a.status === 'tamamlandi' ? fD(x.a.completed_at) : 'açık'}">${esc(x.a.title)}${x.a.status === 'tamamlandi' ? ' ✓' : ''}</span>`).join('') || '<small class="muted ept">Aksiyon yok</small>'}</div></div>
        <div class="ln" data-cat="wbs" style="min-height:${40 + Math.max(1, lbT.length) * 16}px"><b>Kilometre taşları${msEdit ? `<a class="msed noprint" id="hrMs">${ico('edit')}Seç</a>` : ''}</b><div class="tr">${msL.map(({ r, x, k }) => `<span class="dm ${Number(r.progress) >= 100 ? 'ok' : ''}" style="left:${x}%" title="${esc(r.title)} · ${Number(r.progress) >= 100 ? 'tamamlandı ' + fD(r.actual_end || r.end_date) : 'plan ' + fD(r.end_date) + ' · %' + Math.round(r.progress)}"></span><span class="dml" style="left:${x}%;top:${30 + k * 16}px" title="${esc(r.title)}">${esc(r.title.length > 26 ? r.title.slice(0, 25) + '…' : r.title)}</span>`).join('') || `<small class="muted ept">${wbs.length ? 'Kilometre taşı seçilmedi' + (msEdit ? ': “Seç” ile WBS’ten önemli adımları işaretleyin' : '') : 'WBS yok'}</small>`}</div></div>
        <div class="tdl" style="left:calc(150px + (100% - 150px) * ${X(new Date()) / 100})"></div>
        ${w.due_date ? `<div class="pdl" style="left:calc(150px + (100% - 150px) * ${X(w.due_date) / 100})"></div>` : ''}
      </div>
      <div class="hgrid">
        <div id="hrList">${(() => { let m = ''; return ev.map((e) => { const mk = dt(e.at).toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' }); const h = mk !== m ? `<div class="mo">${(m = mk)}</div>` : ''; return h + `<div class="ri" data-cat="${e.cat}" ${e.doc ? `data-doc="${e.doc}"` : ''}><span class="dt">${dt(e.at).toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit' })}</span><span class="dot ${e.cls}">${ico(e.ico)}</span><div><p>${e.t}</p><small>${e.s}</small></div></div>`; }).join(''); })()}</div>
        <div><div class="card hsum">
          <div class="ch">${ico('list')}Özet</div><p>${esc(sum)}</p>
          <div class="ch" style="margin-top:12px">${ico('warn')}Açık konular</div>
          ${openA.length || openR.length ? `<ul>${openA.sort((a, b) => String(a.due_date || '9').localeCompare(String(b.due_date || '9'))).slice(0, 8).map((a) => `<li>${esc(a.title)} <small class="${a.due_date && a.due_date < isoToday() ? 'late' : 'muted'}">· ${esc(pname(a.assignee_id))}${a.due_date ? ' · ' + fD(a.due_date) : ''}</small></li>`).join('')}${openR.slice(0, 5).map((r) => `<li>Risk: ${esc(r.title)} <small class="muted">· ${rLvl(r.score)[0]}</small></li>`).join('')}</ul>` : '<p class="muted">Açık aksiyon veya risk yok.</p>'}
        </div></div>
      </div>
    </div></div>`;
  const rep = $('.hrep', main);
  $$('[data-cat-t]', main).forEach((c) => (c.onclick = () => { c.classList.toggle('on'); rep.classList.toggle('x-' + c.dataset.catT, !c.classList.contains('on')); }));
  $('#hrPrint', main).onclick = () => window.print();
  $('#hrMs', main) && ($('#hrMs', main).onclick = () => msPick(w, wbs, () => viewHistReport(main, no)));
  $$('[data-doc]', main).forEach((el) => (el.onclick = () => { const d = (docs || []).find((x) => x.id === el.dataset.doc); d && docView(d); }));
}

// Fotoğraflar yüklenmeden önce küçültülür (en uzun kenar 2000 px, JPEG): depolama alanı korunur, ekranda netlik aynı kalır.
// Galeri için ayrıca 480 px'lik küçük resim üretilir. Fotoğraf dışındaki dosyalara dokunulmaz.
const IMG_OK = /^image\/(jpeg|png|webp)$/i;
async function imgShrink(file, o = {}) {
  const max = o.max || 2000, q = o.q || 0.82;
  if (!IMG_OK.test(file.type || '')) return { file, thumb: null };
  let bmp; try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (e) { return { file, thumb: null }; }
  const draw = (m, qq) => new Promise((res) => {
    const s = Math.min(1, m / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bmp.width * s)); c.height = Math.max(1, Math.round(bmp.height * s));
    const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(bmp, 0, 0, c.width, c.height);
    c.toBlob((b) => res(b), 'image/jpeg', qq);
  });
  let out = file;
  if (file.size > 400 * 1024 || Math.max(bmp.width, bmp.height) > max) {
    const b = await draw(max, q);
    if (b && b.size < file.size) out = new File([b], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg', lastModified: file.lastModified });
  }
  const thumb = o.thumb === false ? null : await draw(480, 0.72);
  bmp.close && bmp.close();
  return { file: out, thumb };
}
const isImgDoc = (d) => /^image\//i.test(d.mime_type || '') || /\.(jpe?g|png|webp|gif)$/i.test(d.file_name || '');

async function loadDocs(q) {
  let r = sb.from('documents').select('*').order('doc_date', { ascending: false }).limit(3000);
  if (q) r = q(r);
  const [{ data, error }] = await Promise.all([r, S.co && !S.items ? loadItems() : null]);
  if (error) throw error;
  if (!S.co) return data || [];
  // belgeler tablosunda şirket yok: bağlı kaydın şirketine göre süz (kayda bağlı olmayan belgeler herkese)
  const ids = new Set((S.items || []).map((w) => w.id));
  return (data || []).filter((d) => !d.work_item_id || ids.has(d.work_item_id));
}

// dosyayı yeni sekmede aç / indir (açılır pencere engeline takılmamak için sekme önce açılır)
async function docOpen(d, download) {
  const win = download ? null : window.open('', '_blank');
  if (win) win.document.write('<p style="font:14px sans-serif;color:#6B7383;padding:20px">Dosya açılıyor…</p>');
  const { data, error } = await sb.storage.from('belgeler').download(d.file_path);
  if (error || !data) { win && win.close(); return toast('Dosya açılamadı: ' + (error?.message || 'dosya alınamadı'), true); }
  const url = URL.createObjectURL(d.mime_type ? new Blob([data], { type: d.mime_type }) : data);
  if (win) { win.opener = null; win.location.href = url; } else { const a = document.createElement('a'); a.href = url; a.download = d.file_name || 'dosya'; document.body.appendChild(a); a.click(); a.remove(); }
  setTimeout(() => URL.revokeObjectURL(url), 120000);
}
const canInline = (d) => /^(application\/pdf|image\/(png|jpe?g|gif|webp)|text\/plain)$/i.test(d.mime_type || '') || /\.(pdf|png|jpe?g|gif|webp|txt)$/i.test(d.file_name || '');

async function docDelete(d) {
  if (!confirm(`“${d.title}” arşivden silinsin mi?${d.file_path ? ' Dosya da silinir.' : ''}`)) return false;
  if (d.file_path) { const { error } = await sb.storage.from('belgeler').remove([d.file_path, d.thumb_path].filter(Boolean)); if (error) { toast('Dosya silinemedi: ' + error.message, true); return false; } }
  const { error } = await sb.from('documents').delete().eq('id', d.id);
  if (error) { toast(trErr(error), true); return false; }
  toast('Doküman silindi.'); return true;
}

// doküman görüntüleme
function docView(d, after) {
  const w = itemById(d.work_item_id), mail = d.category === 'eposta';
  const { f, close } = modal(`${mHead(DICO[d.category] || 'doc', esc(DCAT[d.category] || 'Doküman'))}
    <h3 class="dvt">${esc(d.title)}</h3>
    <div class="dvm">
      ${mail && d.mail_from ? `<div><span>Gönderen</span><b>${esc(d.mail_from)}</b></div>` : ''}
      ${mail && d.mail_to ? `<div><span>Alıcı</span>${esc(d.mail_to)}</div>` : ''}
      ${mail && d.mail_cc ? `<div><span>Bilgi</span>${esc(d.mail_cc)}</div>` : ''}
      <div><span>Tarih</span>${fDT(d.doc_date)}</div>
      ${d.approval_status ? `<div><span>Onay Durumu</span><span class="tag ${DAPPR_T[d.approval_status]}">${DAPPR[d.approval_status]}</span></div>` : ''}
      ${w ? `<div><span>Bağlı Kayıt</span><a href="#/kayit/${w.item_no}" data-close>${rc(w)} · ${esc(w.title)}</a></div>` : ''}
      <div><span>Ekleyen</span>${esc(pname(d.created_by))} · ${fDT(d.created_at)}</div>
      ${d.file_path ? `<div><span>Dosya</span>${ico('clip')} ${esc(d.file_name || 'dosya')} <small class="muted">${fSize(d.file_size)}</small></div>` : ''}
      ${safeUrl(d.link_url) ? `<div><span>Bağlantı</span><a href="${esc(d.link_url)}" target="_blank" rel="noopener noreferrer">${esc(d.link_url.length > 70 ? d.link_url.slice(0, 70) + '…' : d.link_url)} ${ico('ext')}</a></div>` : ''}
    </div>
    ${d.file_path && isImgDoc(d) ? '<div class="dvimg"><img id="dvimg" alt=""></div>' : ''}
    ${d.body ? `<div class="dvb">${esc(d.body)}</div>` : ''}
    <div class="form-actions">${docCanEdit(d) ? `<button type="button" class="btn ghost" id="dvdel">${ico('x')}Sil</button><button type="button" class="btn o" id="dved">${ico('edit')}Düzenle</button>` : ''}<span class="sp"></span>
      ${d.file_path ? `${canInline(d) ? `<button type="button" class="btn o" id="dvopen">${ico('eye')}Aç</button>` : ''}<button type="button" class="btn" id="dvdl">${ico('down')}İndir</button>` : '<button type="button" class="btn" data-close>Kapat</button>'}</div>`, 760);
  f.onsubmit = (e) => e.preventDefault();
  $('#dvimg', f) && sb.storage.from('belgeler').createSignedUrl(d.file_path, 3600).then(({ data }) => { if (data?.signedUrl && $('#dvimg', f)) { $('#dvimg', f).src = data.signedUrl; $('#dvimg', f).onclick = () => docOpen(d); } });
  $('#dvopen', f) && ($('#dvopen', f).onclick = () => docOpen(d));
  $('#dvdl', f) && ($('#dvdl', f).onclick = () => docOpen(d, true));
  $('#dved', f) && ($('#dved', f).onclick = () => { close(); docForm(d, w, after); });
  $('#dvdel', f) && ($('#dvdel', f).onclick = async () => { if (await docDelete(d)) { close(); after && after(); } });
}

// dosyasız kayıt ekleme (e-posta metni yapıştırma, link) ya da düzenleme
function docForm(d = {}, w, after) {
  const ed = !!d.id;
  if (!ed && !docCanAdd(w)) return toast('Bu kayda doküman eklemek için kaydın sorumlusu, atananı ya da yönetici olmalısınız.', true);
  const { f, close } = modal(`${mHead(ed ? 'edit' : 'plus', ed ? 'Dokümanı Düzenle' : 'Not, E-posta Metni veya Bağlantı Ekle')}
    ${w ? `<p class="muted" style="margin:-4px 0 12px">${rc(w)} · ${esc(w.title)}</p>` : ''}
    <div class="grid2">
      ${fSel('category', 'Tür', DCAT, d.category || 'eposta')}
      <div class="fld"><label>Tarih *</label><input type="datetime-local" name="doc_date" value="${toLocalDT(d.doc_date)}" required></div>
      ${fIn('title', 'Başlık / Konu', d.title, { req: true, full: true, ph: 'Ör. Axata – teknik şartname revizyonu hk.' })}
      <div class="full grid2 dmail" style="gap:inherit">${fIn('mail_from', 'Gönderen', d.mail_from, { ph: 'Ad Soyad <e-posta>' })}${fIn('mail_to', 'Alıcı', d.mail_to)}${fIn('mail_cc', 'Bilgi (CC)', d.mail_cc, { full: true })}</div>
      <div class="dappr">${fSel('approval_status', 'Onay Durumu', DAPPR, d.approval_status || 'onaylandi')}</div>
      ${fIn('link_url', 'Bağlantı (SharePoint, Drive vb.)', d.link_url, { full: true, ph: 'https://…' })}
      ${fTa('body', 'Metin / Açıklama', d.body, { ph: 'E-posta metnini buraya yapıştırabilir ya da dokümanla ilgili açıklama yazabilirsiniz.' })}
      ${ed && d.file_path ? `<div class="fld full"><label>Dosya</label><div>${ico('clip')} ${esc(d.file_name)} <small class="muted">${fSize(d.file_size)} · dosya değiştirilemez; gerekirse yeni doküman olarak yükleyin</small></div></div>` : ''}
    </div>
    <div class="form-actions">${ed && docCanEdit(d) ? `<button type="button" class="btn ghost" id="dfdel">${ico('x')}Sil</button><span class="sp"></span>` : ''}<button type="button" class="btn o" data-close>Vazgeç</button><button class="btn" type="submit">${ico('check')}Kaydet</button></div>`, 720);
  f.body.style.minHeight = '150px';
  const vis = () => { $('.dmail', f).style.display = f.category.value === 'eposta' ? '' : 'none'; $('.dappr', f).style.display = f.category.value === 'onay' ? '' : 'none'; };
  f.category.onchange = vis; vis();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const t = (k) => f[k].value.trim() || null, mail = f.category.value === 'eposta';
    const v = { category: f.category.value, title: f.title.value.trim(), doc_date: fromLocalDT(f.doc_date.value), link_url: t('link_url'), body: t('body'),
      mail_from: mail ? t('mail_from') : null, mail_to: mail ? t('mail_to') : null, mail_cc: mail ? t('mail_cc') : null, approval_status: f.category.value === 'onay' ? f.approval_status.value : null };
    if (!v.title) return toast('Başlık girin.', true);
    if (v.link_url && !safeUrl(v.link_url)) return toast('Bağlantı http:// veya https:// ile başlamalı.', true);
    if (!ed && !v.link_url && !v.body) return toast('Metin ya da bağlantı girin. Dosya eklemek için “Dosya Yükle” düğmesini kullanın.', true);
    const btn = $('button[type=submit]', f); btn.disabled = true;
    const r = ed ? await sb.from('documents').update(v).eq('id', d.id) : await sb.from('documents').insert({ ...v, work_item_id: w.id, created_by: S.me.id });
    btn.disabled = false;
    if (r.error) return toast(trErr(r.error), true);
    toast(ed ? 'Doküman güncellendi.' : 'Arşive eklendi.'); close(); after && after();
  };
  $('#dfdel', f) && ($('#dfdel', f).onclick = async () => { if (await docDelete(d)) { close(); after && after(); } });
  (ed ? f.title : f.title).focus();
}

// dosya yükleme: seçilen her dosya için tür, başlık ve tarih kontrol edilir
async function docUpload(w, fileList, after) {
  if (!docCanAdd(w)) return toast('Bu kayda doküman eklemek için kaydın sorumlusu, atananı ya da yönetici olmalısınız.', true);
  const files = [...fileList], rows = [], skipped = [];
  const nImg = files.filter((x) => IMG_OK.test(x.type || '')).length;
  if (nImg) toast(nImg > 1 ? `${nImg} fotoğraf hazırlanıyor (küçültülüyor)…` : 'Fotoğraf hazırlanıyor…');
  const [{ data: wbsR }] = await Promise.all([rawFrom('wbs_items').select('id,parent_id,sort,title,created_at').eq('work_item_id', w.id).then((r) => r, () => ({ data: [] }))]);
  const wbsL = wbsTree(wbsR || []).filter((r) => !r.kids);
  for (const file0 of files) {
    if (DOC_BAD.test(file0.name)) { skipped.push(`${file0.name} (bu dosya türüne izin verilmiyor)`); continue; }
    const sh = await imgShrink(file0), file = sh.file;
    if (file.size > DOC_MAX) { skipped.push(`${file0.name} (25 MB sınırını aşıyor)`); continue; }
    let mail = null, mailErr = '';
    if (/\.(msg|eml)$/i.test(file.name)) { try { mail = await parseMail(file); } catch (e) { mailErr = e.message; } }
    rows.push({ file, thumb: sh.thumb, orig: file0.size, mail, mailErr, category: guessCat(file0.name, mail), title: (mail?.subject || file0.name.replace(/\.[^.]+$/, '')).slice(0, 300) || file0.name, date: mail?.date || (sh.thumb && file0.lastModified ? new Date(file0.lastModified).toISOString() : null), approval: 'onaylandi' });
  }
  if (!rows.length) return toast('Yüklenecek uygun dosya yok: ' + skipped.join(', '), true);
  const { f, close } = modal(`${mHead('upload', 'Dosya Yükle')}
    <p class="muted" style="margin:-4px 0 12px">${rc(w)} · ${esc(w.title)}</p>
    ${skipped.length ? `<div class="warnbox">${ico('warn')} Atlanan dosyalar: ${esc(skipped.join(', '))}</div>` : ''}
    ${rows.length > 1 || wbsL.length ? `<div class="upc">
      ${rows.length > 1 ? `<div class="fld"><label>Ortak açıklama (tüm dosyalara)</label><input id="upCt" maxlength="280" placeholder="Ör. Gölcük saha keşfi"></div>
      <div class="fld"><label>Ortak tür</label><select id="upCc"><option value="">— dosyaya göre —</option>${opts(DCAT, '')}</select></div>` : ''}
      ${wbsL.length ? `<div class="fld"><label>WBS görevi (isteğe bağlı)</label><select id="upW"><option value="">— bağlama —</option>${wbsL.map((r) => `<option value="${r.id}">${r.no} ${esc(r.title.length > 60 ? r.title.slice(0, 60) + '…' : r.title)}</option>`).join('')}</select></div>` : ''}
    </div>` : ''}
    <div class="uplist">${rows.map((r, i) => `<div class="upr" data-i="${i}">
      <div class="uph">${ico(r.mail ? 'mail' : 'clip')}<b>${esc(r.file.name)}</b><small class="muted">${r.orig > r.file.size ? `<s>${fSize(r.orig)}</s> → ${fSize(r.file.size)} (küçültüldü)` : fSize(r.file.size)}</small><span class="sp"></span><span class="ups"></span><a data-rmf="${i}" title="Listeden çıkar">${ico('x')}</a></div>
      ${r.mail ? `<div class="upm">${r.mail.from ? `<span><i>Gönderen</i> ${esc(r.mail.from)}</span>` : ''}${r.mail.to ? `<span><i>Alıcı</i> ${esc(r.mail.to.length > 140 ? r.mail.to.slice(0, 140) + '…' : r.mail.to)}</span>` : ''}${r.mail.attachments ? `<span><i>Ek</i> ${r.mail.attachments} dosya (e-postanın içinde saklanır)</span>` : ''}${r.mail.body ? `<span class="upb">${esc(r.mail.body.slice(0, 220))}${r.mail.body.length > 220 ? '…' : ''}</span>` : ''}</div>` : r.mailErr ? `<div class="upm"><span class="muted">${esc(r.mailErr)} Dosya yine de yüklenebilir.</span></div>` : ''}
      <div class="upf">
        <div class="fld"><label>Tür</label><select data-k="category">${opts(DCAT, r.category)}</select></div>
        <div class="fld upt"><label>Başlık / Konu</label><input data-k="title" value="${esc(r.title)}" maxlength="300"></div>
        <div class="fld"><label>Tarih</label><input type="datetime-local" data-k="date" value="${toLocalDT(r.date)}"></div>
        <div class="fld upa" ${r.category === 'onay' ? '' : 'style="display:none"'}><label>Onay Durumu</label><select data-k="approval">${opts(DAPPR, 'onaylandi')}</select></div>
      </div></div>`).join('')}</div>
    <div class="form-actions"><span class="muted" style="font-size:12px">Dosya başına en çok 25 MB. Outlook e-postasını masaüstüne sürükleyip (.msg) buraya yükleyebilirsiniz.</span><span class="sp"></span><button type="button" class="btn o" data-close>Vazgeç</button><button class="btn" type="submit">${ico('upload')}<span id="upbtn">${rows.length} Dosyayı Yükle</span></button></div>`, 880);
  const live = () => rows.filter((r) => !r.removed && !r.done);
  $$('.upr', f).forEach((el) => {
    const r = rows[el.dataset.i];
    $$('[data-k]', el).forEach((inp) => (inp.oninput = inp.onchange = () => { r[inp.dataset.k] = inp.value; if (inp.dataset.k === 'category') $('.upa', el).style.display = inp.value === 'onay' ? '' : 'none'; }));
    $('[data-rmf]', el).onclick = () => { r.removed = true; el.remove(); $('#upbtn', f).textContent = `${live().length} Dosyayı Yükle`; if (!live().length) close(); };
  });
  // ortak açıklama: "Gölcük saha keşfi (1)", "(2)"… boşaltılırsa dosya adlarına döner
  rows.forEach((r) => (r.title0 = r.title));
  $('#upCt', f) && ($('#upCt', f).oninput = (e) => { const v = e.target.value.trim(), L = live(); L.forEach((r, i) => { r.title = v ? (L.length > 1 ? `${v} (${i + 1})` : v) : r.title0; const el = $(`.upr[data-i="${rows.indexOf(r)}"] [data-k="title"]`, f); if (el) el.value = r.title; }); });
  $('#upCc', f) && ($('#upCc', f).onchange = (e) => { if (!e.target.value) return; live().forEach((r) => { r.category = e.target.value; const el = $(`.upr[data-i="${rows.indexOf(r)}"]`, f); $('[data-k="category"]', el).value = r.category; $('.upa', el).style.display = r.category === 'onay' ? '' : 'none'; }); });
  let busy = false;
  f.onsubmit = async (e) => {
    e.preventDefault(); if (busy) return;
    const todo = live(); if (!todo.length) return close();
    const wbsId = $('#upW', f)?.value || null;
    if (todo.some((r) => !String(r.title).trim())) return toast('Her dosya için başlık girin.', true);
    busy = true; const btn = $('button[type=submit]', f); btn.disabled = true;
    let ok = 0; const fails = [];
    for (const r of todo) {
      const el = $(`.upr[data-i="${rows.indexOf(r)}"]`, f), st = $('.ups', el);
      st.className = 'ups run'; st.textContent = 'yükleniyor…';
      const dir = `${w.id}/${crypto.randomUUID()}`, path = `${dir}/${safeKey(r.file.name)}`;
      let thumbPath = null;
      if (r.thumb) { const tp = `${dir}/kucuk.jpg`; const tu = await sb.storage.from('belgeler').upload(tp, r.thumb, { contentType: 'image/jpeg', upsert: false }); if (!tu.error) thumbPath = tp; }
      const up = await sb.storage.from('belgeler').upload(path, r.file, { contentType: r.file.type || (/\.msg$/i.test(r.file.name) ? 'application/vnd.ms-outlook' : /\.eml$/i.test(r.file.name) ? 'message/rfc822' : 'application/octet-stream'), upsert: false });
      if (up.error) { if (thumbPath) await sb.storage.from('belgeler').remove([thumbPath]); st.className = 'ups err'; st.textContent = 'yüklenemedi'; fails.push(`${r.file.name}: ${up.error.message}`); continue; }
      const m = r.mail || {};
      const ins = await sb.from('documents').insert({ work_item_id: w.id, created_by: S.me.id, category: r.category, title: String(r.title).trim().slice(0, 300), doc_date: fromLocalDT(r.date),
        mail_from: m.from || null, mail_to: m.to || null, mail_cc: m.cc || null, body: m.body ? m.body.slice(0, 200000) : null, approval_status: r.category === 'onay' ? r.approval : null,
        file_path: path, file_name: r.file.name.slice(0, 250), file_size: r.file.size, mime_type: r.file.type || null, thumb_path: thumbPath, wbs_id: wbsId });
      if (ins.error) { await sb.storage.from('belgeler').remove([path, thumbPath].filter(Boolean)); st.className = 'ups err'; st.textContent = 'kaydedilemedi'; fails.push(`${r.file.name}: ${trErr(ins.error)}`); continue; }
      r.done = true; ok++; st.className = 'ups ok'; st.textContent = '✓ yüklendi';
    }
    busy = false; btn.disabled = false;
    if (fails.length) { toast(`${ok} dosya yüklendi, ${fails.length} dosya yüklenemedi: ${fails.join(' · ')}`, true); $('#upbtn', f).textContent = 'Kalanları Tekrar Dene'; if (ok) after && after(true); return; }
    toast(ok === 1 ? 'Dosya arşive eklendi.' : `${ok} dosya arşive eklendi.`); close(); after && after();
  };
}
function pickFiles(cb) { const i = document.createElement('input'); i.type = 'file'; i.multiple = true; i.onchange = () => i.files.length && cb(i.files); i.click(); }
function dropZone(el, cb) {
  el.addEventListener('dragover', (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); el.classList.add('drop'); } });
  el.addEventListener('dragleave', (e) => { if (!el.contains(e.relatedTarget)) el.classList.remove('drop'); });
  el.addEventListener('drop', (e) => { if (!e.dataTransfer?.files?.length) return; e.preventDefault(); el.classList.remove('drop'); cb(e.dataTransfer.files); });
}

// doküman satırları
function docRows(list, o = {}) {
  if (!list.length) return `<div class="empty">${o.empty || 'Doküman yok.'}</div>`;
  return `<div class="dlist">${list.map((d) => { const w = o.item !== false && itemById(d.work_item_id); return `<div class="dr" data-doc="${d.id}">
    <span class="dic c-${d.category}">${ico(DICO[d.category] || 'doc')}</span>
    <div class="dm"><b>${esc(d.title)}</b>
      <small>${esc(DCAT[d.category])}${d.approval_status ? ` · <span class="tag ${DAPPR_T[d.approval_status]}">${DAPPR[d.approval_status]}</span>` : ''}${d.category === 'eposta' && d.mail_from ? ` · ${esc(mailName(d.mail_from))}${d.mail_to ? ' → ' + esc(mailName(d.mail_to.split(/[;,]/)[0])) + (d.mail_to.split(/[;,]/).length > 1 ? ' +' + (d.mail_to.split(/[;,]/).filter((x) => x.trim()).length - 1) : '') : ''}` : ''}${d.file_path ? ` · ${ico('clip')}${esc(d.file_name || '')} <span class="muted">${fSize(d.file_size)}</span>` : ''}${safeUrl(d.link_url) ? ` · ${ico('ext')}bağlantı` : ''}</small>
      ${w ? `<small><a class="code" href="#/kayit/${w.item_no}">${rc(w)}</a> ${esc(w.title)}</small>` : ''}</div>
    <div class="dd">${fD(d.doc_date)}<small>${esc(pname(d.created_by).split(' ')[0])}</small></div></div>`; }).join('')}</div>`;
}
function bindDocRows(box, list, after) { $$('[data-doc]', box).forEach((el) => (el.onclick = (e) => { if (e.target.closest('a')) return; const d = list.find((x) => x.id === el.dataset.doc); d && docView(d, after); })); }
const docSearch = (d, q) => !q || [d.title, d.mail_from, d.mail_to, d.mail_cc, d.file_name, d.body, DCAT[d.category]].join(' ').toLocaleLowerCase('tr-TR').includes(q.toLocaleLowerCase('tr-TR'));

// kayıt detayındaki doküman kartı
function docCard(box, w, docs, reload) {
  const can = docCanAdd(w), st = { c: '', q: '' };
  const cnt = docs.reduce((a, d) => ((a[d.category] = (a[d.category] || 0) + 1), a), {});
  box.innerHTML = `<div class="ch">${ico('folder')}Doküman Arşivi <span class="muted" style="font-weight:500;font-size:12px">${docs.length} doküman</span><span class="sp"></span>${can ? `<button class="btn sm o" id="dnote">${ico('plus')}Metin / Link</button><button class="btn sm" id="dup">${ico('upload')}Dosya Yükle</button>` : ''}</div>
    ${docs.length ? `<div class="dflt"><div class="chips">${['', ...Object.keys(DCAT).filter((k) => cnt[k])].map((k) => `<a data-c="${k}" class="${k === '' ? 'on' : ''}">${k ? DCAT[k] : 'Tümü'} <b>${k ? cnt[k] : docs.length}</b></a>`).join('')}</div><input id="dq" placeholder="Konu, kişi veya metin ara…"></div>` : ''}
    <div id="dls"></div>
    ${can ? `<div class="dzone">${ico('upload')} Dosyaları buraya sürükleyin <small>e-posta (.msg, .eml), PDF, Word, Excel, görsel…</small></div>` : ''}`;
  const draw = () => { const l = docs.filter((d) => (!st.c || d.category === st.c) && docSearch(d, st.q)); $('#dls', box).innerHTML = docRows(l, { item: false, empty: docs.length ? 'Bu filtreye uyan doküman yok.' : 'Henüz doküman yok. E-posta yazışmalarını, şartnameleri, teklifleri ve onayları buraya ekleyerek kaydın tarihçesini oluşturun.' }); bindDocRows($('#dls', box), l, reload); };
  $$('.chips a', box).forEach((a) => (a.onclick = () => { st.c = a.dataset.c; $$('.chips a', box).forEach((x) => x.classList.toggle('on', x === a)); draw(); }));
  $('#dq', box) && ($('#dq', box).oninput = (e) => { st.q = e.target.value.trim(); draw(); });
  if (can) {
    $('#dup', box).onclick = () => pickFiles((fl) => docUpload(w, fl, reload));
    $('#dnote', box).onclick = () => docForm({}, w, reload);
    $('.dzone', box).onclick = () => pickFiles((fl) => docUpload(w, fl, reload));
    dropZone(box, (fl) => docUpload(w, fl, reload));
  }
  draw();
}

// genel doküman arşivi sayfası
// Doküman Arşivi gruplu görünüm: Proje (alt projeler ana projenin altında) › Tür › Doküman. Kayda bağlı olmayanlar "Diğer".
const DCAT_ORD = ['eposta', 'onay', 'teklif', 'teknik_sartname', 'kapsam', 'sozlesme', 'toplanti', 'rapor', 'liste', 'fotograf', 'test', 'diger'];
function docGroups(list, OPN) {
  const R = new Map();
  list.forEach((d) => { const w = d.work_item_id && itemById(d.work_item_id), r = w ? itemById(itemRoot(w.id)) || w : null, k = r ? r.id : '_';
    if (!R.has(k)) R.set(k, { r, docs: [] }); R.get(k).docs.push(d); });
  const last = (L) => L.reduce((m, d) => (d.doc_date > m ? d.doc_date : m), '');
  const roots = [...R.values()].sort((a, b) => (!a.r) - (!b.r) || (last(b.docs) > last(a.docs) ? 1 : -1));
  const sz = (L) => fSize(L.reduce((s, d) => s + (d.file_size || 0), 0));
  const head = (key, lvl, inner, meta) => `<div class="dgh l${lvl}" data-gk="${key}"><i class="car">${OPN.has(key) ? '▾' : '▸'}</i>${inner}<span class="sp"></span><small class="muted">${meta}</small></div>`;
  const types = (L, pk) => DCAT_ORD.filter((c) => L.some((d) => d.category === c)).map((c) => {
    const D = L.filter((d) => d.category === c), key = pk + '|' + c, op = OPN.has(key);
    return `<div class="dg">${head(key, 3, `<span class="dic c-${c}">${ico(DICO[c] || 'doc')}</span><b>${esc(DCAT[c])}</b><span class="cnt">${D.length}</span>`, `${sz(D)}`)}
      <div class="dgb" ${op ? '' : 'hidden'}>${op ? (c === 'fotograf' || D.every(isImgDoc) ? docGallery(D) : docRows(D, { item: false })) : ''}</div></div>`;
  }).join('');
  return `<div class="dgs">${roots.map(({ r, docs: L }) => {
    const key = 'r:' + (r ? r.id : '_'), op = OPN.has(key);
    const subs = [...new Set(L.map((d) => d.work_item_id))].map(itemById).filter(Boolean).sort((a, b) => a.item_no - b.item_no);
    const flat = !r || (subs.length === 1 && subs[0].id === r.id);
    const body = !op ? '' : flat ? types(L, key) : subs.map((w) => {
      const D = L.filter((d) => d.work_item_id === w.id), k2 = key + '|w:' + w.id, o2 = OPN.has(k2);
      return `<div class="dg">${head(k2, 2, `<a class="code" href="#/kayit/${w.item_no}">${esc(rc(w))}</a><b>${esc(w.id === r.id ? w.title + ' (ana kayıt)' : w.title)}</b><span class="cnt">${D.length}</span>`, `${sz(D)} · ${fD(last(D))}`)}
        <div class="dgb" ${o2 ? '' : 'hidden'}>${o2 ? types(D, k2) : ''}</div></div>`;
    }).join('');
    return `<div class="dg top">${head(key, 1, r ? `<span class="dgi">${ico('folder')}</span><span class="code">${esc(rc(r))}</span><b>${esc(r.title)}</b>` : `<span class="dgi o">${ico('clip')}</span><b>Diğer</b><span class="muted" style="font-size:12px">kayda bağlı olmayan</span>`, `${L.length} dosya · ${sz(L)} · ${fD(last(L))}`)}
      <div class="dgb" ${op ? '' : 'hidden'}>${body}</div></div>`;
  }).join('')}</div>`;
}
function docGallery(D) {
  return `<div class="dgal">${D.slice().sort((a, b) => (a.doc_date < b.doc_date ? -1 : a.doc_date > b.doc_date ? 1 : String(a.title).localeCompare(String(b.title), 'tr', { numeric: true }))).map((d) => `<div class="dph" data-doc="${d.id}" title="${esc(d.title)}"><span class="im"><img data-th="${esc(d.thumb_path || d.file_path || '')}" alt="" loading="lazy"></span><b>${esc(d.title)}</b><small>${fD(d.doc_date)}</small></div>`).join('')}</div>`;
}
async function docThumbs(box) {
  const im = $$('img[data-th]:not([src])', box).filter((x) => x.dataset.th); if (!im.length) return;
  const paths = [...new Set(im.map((x) => x.dataset.th))];
  const { data } = await sb.storage.from('belgeler').createSignedUrls(paths, 3600);
  const U = Object.fromEntries((data || []).map((x) => [x.path, x.signedUrl || (x.signedURL ? (/^https?:/.test(x.signedURL) ? x.signedURL : SUPABASE_URL + '/storage/v1' + x.signedURL) : null)]).filter((x) => x[1]));
  im.forEach((x) => { if (U[x.dataset.th]) x.src = U[x.dataset.th]; });
}
function bindDocGroups(box, list, OPN, saveO, after) {
  const redraw = () => { box.innerHTML = docGroups(list, OPN); bindDocGroups(box, list, OPN, saveO, after); };
  $$('.dgh', box).forEach((h) => (h.onclick = (e) => { if (e.target.closest('a')) return; const k = h.dataset.gk; OPN.has(k) ? OPN.delete(k) : OPN.add(k); saveO(); redraw(); }));
  bindDocRows(box, list, after);
  docThumbs(box);
}
async function viewDocs(main) {
  await Promise.all([loadRefs(), loadItems()]);
  let docs;
  try { docs = await loadDocs(); } catch (e) { main.innerHTML = `<div class="card empty">Doküman arşivi yüklenemedi: ${esc(trErr(e))}</div>`; return; }
  const st = JSON.parse(sessionStorage.getItem('ssy_doc') || '{}');
  const F = { q: '', c: st.c || '', w: st.w || '', t: st.t || '', from: '', to: '' };
  const month = new Date(); month.setDate(1); month.setHours(0, 0, 0, 0);
  const items = [...new Set(docs.map((d) => d.work_item_id))].map(itemById).filter(Boolean).sort((a, b) => a.item_no - b.item_no);
  const kp = (k, cls, icon, label, val, sub) => kpiH('', cls, icon, label, val, sub).replace('class="card kpi"', `class="card kpi" data-k="${k}"`);
  main.innerHTML = `<div class="ph"><div><h1>Doküman Arşivi</h1><p>Projelere, taleplere ve isteklere eklenen e-posta yazışmaları, şartnameler, teklifler, onaylar ve diğer belgeler.</p></div><span class="sp"></span><button class="btn o" id="dexp">${ico('doc')}Excel’e Aktar</button><button class="btn" id="dnew">${ico('upload')}Doküman Ekle</button></div>
    <div class="dsum">${ico('folder')}<b>${docs.length}</b> doküman · ${items.length} kayıt · ${fSize(docs.reduce((s, d) => s + (d.file_size || 0) + 0, 0))}
      <span class="sp"></span>${['fotograf', 'eposta', 'onay'].filter((k) => docs.some((d) => d.category === k)).map((k) => `<a data-k="${k}">${DCAT[k]} <b>${docs.filter((d) => d.category === k).length}</b></a>`).join('')}${docs.some((d) => d.approval_status === 'bekliyor') ? `<a data-k="onay" class="dn">${docs.filter((d) => d.approval_status === 'bekliyor').length} onay bekliyor</a>` : ''}<a data-k="ay">Bu ay <b>${docs.filter((d) => new Date(d.created_at) >= month).length}</b></a></div>
    <div class="filters dfq">
      <input id="dfq" placeholder="Konu, kişi, dosya adı veya e-posta metninde ara…" style="flex:1;min-width:200px">
      <button type="button" class="btn o" id="dfTg">${ico('filter')}Filtrele</button>
    </div>
    <div class="filters" id="dfAdv" hidden>
      <select id="dfc"><option value="">Tür: Tümü</option>${opts(DCAT, '')}</select>
      <select id="dfw"><option value="">Kayıt: Tümü</option>${items.map((w) => `<option value="${w.id}">${esc(rc(w))} · ${esc(w.title.length > 50 ? w.title.slice(0, 50) + '…' : w.title)}</option>`).join('')}</select>
      <select id="dft"><option value="">Kayıt türü: Tümü</option><option value="plan">Projeler ve Planlar</option><option value="cr">Talep ve İstekler</option><option value="talep">Satın Alma Talepleri</option></select>
      <label class="dl">Tarih <input type="date" id="dff"> – <input type="date" id="dft2"></label>
    </div>
    <div id="dfx"></div>
    <div class="card" id="dlc"></div>`;
  $('#dfc').value = F.c; $('#dfw').value = items.some((w) => w.id === F.w) ? F.w : (F.w = ''); $('#dft').value = F.t;
  if (F.w || F.t || (F.c && DCAT[F.c])) $('#dfAdv').hidden = false;
  $('#dfTg').onclick = () => { $('#dfAdv').hidden = !$('#dfAdv').hidden; $('#dfTg').classList.toggle('on', !$('#dfAdv').hidden); };
  const OPN = new Set(JSON.parse(sessionStorage.getItem('ssy_doc_open') || '[]'));
  const saveO = () => sessionStorage.setItem('ssy_doc_open', JSON.stringify([...OPN]));
  const rowsF = () => docs.filter((d) => {
    if (F.c === 'ay') { if (new Date(d.created_at) < month) return false; } else if (F.c && d.category !== F.c) return false;
    if (F.w && d.work_item_id !== F.w) return false;
    if (F.t) { const w = itemById(d.work_item_id); const t = w?.item_type; if (F.t === 'plan' ? !PLAN_TYPES.includes(t) : t !== F.t) return false; }
    const dd = isoD(new Date(d.doc_date));
    if (F.from && dd < F.from) return false;
    if (F.to && dd > F.to) return false;
    return docSearch(d, F.q);
  });
  const reload = () => viewDocs(main);
  const draw = () => {
    sessionStorage.setItem('ssy_doc', JSON.stringify({ c: F.c, w: F.w, t: F.t }));
    $$('.dsum [data-k]').forEach((k) => k.classList.toggle('on', !!F.c && k.dataset.k === F.c));
    const l = rowsF(), any = F.c || F.w || F.t || F.from || F.to || F.q;
    $('#dfx').innerHTML = any ? `<div class="cphf">${ico('filter')}Süzülüyor · ${l.length} doküman <a id="dclr">Süzmeyi kaldır</a></div>` : '';
    $('#dclr') && ($('#dclr').onclick = () => { Object.assign(F, { q: '', c: '', w: '', t: '', from: '', to: '' }); ['#dfc', '#dfw', '#dft', '#dff', '#dft2', '#dfq'].forEach((s) => ($(s).value = '')); draw(); });
    if (any || !docs.length) {
      $('#dlc').innerHTML = docRows(l, { empty: docs.length ? 'Bu filtreye uyan doküman yok.' : 'Henüz doküman yok. Bir projenin veya talebin detayından ya da “Doküman Ekle” düğmesiyle ekleyebilirsiniz.' });
      bindDocRows($('#dlc'), l, reload);
      return;
    }
    $('#dlc').innerHTML = docGroups(l, OPN);
    bindDocGroups($('#dlc'), l, OPN, saveO, reload);
  };
  $$('.dsum [data-k]').forEach((k) => (k.onclick = () => { F.c = F.c === k.dataset.k ? '' : k.dataset.k; $('#dfc').value = DCAT[F.c] ? F.c : ''; draw(); }));
  $('#dfc').onchange = (e) => { F.c = e.target.value; draw(); };
  $('#dfw').onchange = (e) => { F.w = e.target.value; draw(); };
  $('#dft').onchange = (e) => { F.t = e.target.value; draw(); };
  $('#dff').onchange = (e) => { F.from = e.target.value; draw(); };
  $('#dft2').onchange = (e) => { F.to = e.target.value; draw(); };
  $('#dfq').oninput = (e) => { F.q = e.target.value.trim(); draw(); };
  $('#dexp').onclick = () => csvDl('Doküman Arşivi', [
    ['Tarih', (d) => fDT(d.doc_date)], ['Tür', (d) => DCAT[d.category]], ['Başlık / Konu', (d) => d.title], ['Kayıt', (d) => (itemById(d.work_item_id) ? rc(itemById(d.work_item_id)) : '')], ['Kayıt Adı', (d) => itemById(d.work_item_id)?.title || ''],
    ['Gönderen', (d) => d.mail_from || ''], ['Alıcı', (d) => d.mail_to || ''], ['Onay Durumu', (d) => DAPPR[d.approval_status] || ''], ['Dosya', (d) => d.file_name || ''], ['Boyut', (d) => fSize(d.file_size)], ['Bağlantı', (d) => d.link_url || ''], ['Ekleyen', (d) => pname(d.created_by)], ['Eklenme', (d) => fDT(d.created_at)],
  ], rowsF());
  $('#dnew').onclick = () => {
    const cand = (S.items || []).filter((w) => !w.is_deleted && docCanAdd(w)).sort((a, b) => b.item_no - a.item_no);
    if (!cand.length) return toast('Doküman ekleyebileceğiniz bir kayıt yok. Kaydın sorumlusu, atananı ya da yönetici olmalısınız.', true);
    const { f, close } = modal(`${mHead('upload', 'Doküman Ekle')}
      <div class="fld"><label>Hangi kayda eklenecek? *</label><select name="w">${cand.map((w) => `<option value="${w.id}" ${w.id === F.w ? 'selected' : ''}>${esc(rc(w))} · ${esc(w.title)}</option>`).join('')}</select></div>
      <div class="form-actions"><button type="button" class="btn o" data-close>Vazgeç</button><span class="sp"></span><button type="button" class="btn o" id="anote">${ico('plus')}Metin / Link</button><button class="btn" type="submit">${ico('upload')}Dosya Seç</button></div>`, 560);
    const pick = () => itemById(f.w.value);
    f.onsubmit = (e) => { e.preventDefault(); const w = pick(); pickFiles((fl) => { close(); docUpload(w, fl, reload); }); };
    $('#anote', f).onclick = () => { const w = pick(); close(); docForm({}, w, reload); };
  };
  draw();
}

// ---------------------------------------------------------------- RAPORLAR
const REP_TABS = { yonetim: ['star', 'Yönetim Raporu'], ozet: ['chart', 'Yönetim Özeti'], proje: ['list', 'Proje Durum Raporu'], aksiyon: ['check', 'Aksiyon Performansı'], talep: ['cr', 'Talep Analizi'], sozlesme: ['doc', 'Sözleşme Takvimi'], kpi: ['gear', 'Süreç KPI'] };
const REP_P = { ay: 'Bu Ay', '3ay': 'Son 3 Ay', yil: 'Bu Yıl', '12ay': 'Son 12 Ay', ozel: 'Özel Aralık' };
const SER = ['#257de0', '#f47230'];
const nTR = (v, d = 0) => Number(v || 0).toLocaleString('tr-TR', { maximumFractionDigits: d });
const pct = (a, b) => (b ? Math.round((a / b) * 100) : null);
const dayDiff = (a, b) => Math.round((dt(isoD(new Date(b))) - dt(isoD(new Date(a)))) / 864e5);

function repRange(st) {
  const t = today(); let a, b = t;
  if (st.p === 'ay') a = new Date(t.getFullYear(), t.getMonth(), 1);
  else if (st.p === '3ay') a = new Date(t.getFullYear(), t.getMonth() - 2, 1);
  else if (st.p === 'yil') a = new Date(t.getFullYear(), 0, 1);
  else if (st.p === 'ozel') { a = st.a ? dt(st.a) : new Date(t.getFullYear(), 0, 1); b = st.b ? dt(st.b) : t; if (b < a) [a, b] = [b, a]; }
  else a = new Date(t.getFullYear(), t.getMonth() - 11, 1);
  return { a, b, end: new Date(b.getFullYear(), b.getMonth(), b.getDate() + 1), label: `${a.toLocaleDateString('tr-TR')} – ${b.toLocaleDateString('tr-TR')}` };
}
const inR = (v, r) => { if (!v) return false; const d = dt(v); return d >= r.a && d < r.end; };
function repMonths(r, min = 6) {
  const out = []; let s = new Date(r.a.getFullYear(), r.a.getMonth(), 1);
  const last = new Date(r.b.getFullYear(), r.b.getMonth(), 1);
  const minStart = new Date(last.getFullYear(), last.getMonth() - (min - 1), 1);
  if (minStart < s) s = minStart;
  for (let d = s; d <= last && out.length < 36; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
    out.push({ key: isoD(d).slice(0, 7), a: d, end: new Date(d.getFullYear(), d.getMonth() + 1, 1), label: d.toLocaleDateString('tr-TR', { month: 'short' }) + (d.getMonth() === 0 || !out.length ? ' ' + String(d.getFullYear()).slice(2) : '') });
  }
  return out;
}
const inM = (v, m) => { if (!v) return false; const d = dt(v); return d >= m.a && d < m.end; };

// ---- grafikler (SVG / HTML), üzerine gelince ayrıntı
const niceMax = (v) => { if (v <= 4) return 4; const p = Math.pow(10, Math.floor(Math.log10(v))); return [1, 2, 2.5, 5, 10].find((x) => x * p >= v) * p; };
const tickF = (v, money) => (money ? (v >= 1e6 ? nTR(v / 1e6, 1) + ' mn' : v >= 1e4 ? nTR(v / 1e3) + ' bin' : nTR(v)) : v >= 1e4 ? nTR(v / 1e3) + ' bin' : nTR(v));
const tipA = (s) => esc(s).replace(/\n/g, '&#10;');
function colSvg(cats, series, o, W) {
  const H = o.h || (W < 500 ? 190 : 220), L = 40, R = 6, T = 12, B = 24;
  const st = !!o.stack, sum = (c) => c.vals.reduce((a, v) => a + (Number(v) || 0), 0);
  const max = niceMax(Math.max(0, ...(st ? cats.map(sum) : cats.flatMap((c) => c.vals)), o.avg || 0));
  const pw = W - L - R, ph = H - T - B, band = pw / Math.max(1, cats.length), n = st ? 1 : series.length;
  const bw = st ? Math.max(6, Math.min(40, band - 12)) : Math.max(4, Math.min(24, (band - 12 - (n - 1) * 2) / n));
  const seg = (x, v0, v1, top) => { if (!(v1 > v0)) return ''; const yb = y(v0), yt = y(v1), r = top ? Math.min(4, yb - yt, bw / 2) : 0; return `M${x},${yb}V${yt + r}Q${x},${yt} ${x + r},${yt}H${x + bw - r}Q${x + bw},${yt} ${x + bw},${yt + r}V${yb}Z`; };
  const stackP = (x, c) => { let acc = 0; const last = c.vals.reduce((k, v, j) => (v > 0 ? j : k), -1); return series.map((s2, j) => { const v = Number(c.vals[j]) || 0, d = seg(x, acc, acc + v, j === last); acc += v; return d ? `<path d="${d}" fill="${s2.color}"/>` : ''; }).join(''); };
  const y = (v) => T + ph - (v / max) * ph;
  const ticks = [0, 1, 2, 3, 4].map((i) => (max / 4) * i);
  const skip = Math.max(1, Math.ceil(cats.length / Math.max(2, Math.floor(pw / 44))));
  const bar = (x, v) => { const h = Math.max(0, ph * (v / max)), y0 = T + ph; if (!v) return ''; const r = Math.min(4, h, bw / 2); return `M${x},${y0}V${y0 - h + r}Q${x},${y0 - h} ${x + r},${y0 - h}H${x + bw - r}Q${x + bw},${y0 - h} ${x + bw},${y0 - h + r}V${y0}Z`; };
  const svg = `<svg class="cc" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.title || '')}">
    ${ticks.map((t) => `<line x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}" class="gl"/><text x="${L - 6}" y="${y(t) + 4}" class="tk" text-anchor="end">${tickF(t, o.money)}</text>`).join('')}
    ${cats.map((c, i) => { const x0 = L + band * i + (band - (n * bw + (n - 1) * 2)) / 2; return `<g class="hov" data-tip="${tipA(c.tip || `${c.label}\n` + series.map((s, j) => `${s.name}: ${o.money ? money(Math.round(c.vals[j])) : nTR(c.vals[j])}`).join('\n'))}"><rect x="${L + band * i}" y="${T}" width="${band}" height="${ph}" class="hit"/>${st ? stackP(x0, c) : series.map((s, j) => `<path d="${bar(x0 + j * (bw + 2), c.vals[j])}" fill="${s.color}"/>`).join('')}</g>${(cats.length - 1 - i) % skip === 0 ? `<text x="${L + band * i + band / 2}" y="${H - 6}" class="tk" text-anchor="middle">${esc(c.label)}</text>` : ''}`; }).join('')}
    <line x1="${L}" x2="${W - R}" y1="${T + ph}" y2="${T + ph}" class="ax"/>${o.avg ? `<line x1="${L}" x2="${W - R}" y1="${y(o.avg)}" y2="${y(o.avg)}" class="avg"/><text x="${W - R - 4}" y="${y(o.avg) - 5}" class="tk avgt" text-anchor="end">${o.avgLabel || 'ort.'} ${tickF(o.avg, o.money)}</text>` : ''}</svg>`;
  return svg;
}
const CC = new Map(); let ccSeq = 0;
function colChart(cats, series, o = {}) {
  const n = series.length;
  const lgd = n > 1 ? `<div class="lgd">${series.map((s) => `<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join('')}</div>` : '';
  const tv = `<details class="tv"><summary>Tablo olarak göster</summary><div class="tw"><table><thead><tr><th>${esc(o.catName || 'Ay')}</th>${series.map((s) => `<th class="r">${esc(s.name)}</th>`).join('')}</tr></thead><tbody>${cats.map((c) => `<tr><td>${esc(c.full || c.label)}</td>${c.vals.map((v) => `<td class="r">${o.money ? money(Math.round(v)) : nTR(v)}</td>`).join('')}</tr>`).join('')}</tbody></table></div></details>`;
  const id = 'cc' + (++ccSeq); CC.set(id, { cats, series, o });
  return `<div class="chart">${o.head ? `<div class="chead">${o.head.map(([l, v]) => `<div><small>${l}</small><b>${v}</b></div>`).join('')}</div>` : ''}${lgd}<div class="ccw" data-cc="${id}"></div>${tv}</div>`;
}
function renderCharts(root) {
  $$('.ccw[data-cc]', root).forEach((el) => { const c = CC.get(el.dataset.cc); if (!c) return; const W = Math.max(280, Math.round(el.clientWidth || 600)); if (el.dataset.w == W) return; el.dataset.w = W; el.innerHTML = colSvg(c.cats, c.series, c.o, W); });
}
let ccRz; window.addEventListener('resize', () => { clearTimeout(ccRz); ccRz = setTimeout(() => $('#rep') && renderCharts($('#rep')), 150); });
window.addEventListener('beforeprint', () => { $$('details.dmore').forEach((d) => (d.open = true)); $$('.ccw').forEach((e) => (e.dataset.w = '')); $('#rep') && renderCharts($('#rep')); });
// yatay çubuk (tek seri)
function hbars(rows, o = {}) {
  if (!rows.length) return `<div class="empty" style="padding:14px">${o.empty || 'Veri yok.'}</div>`;
  const max = Math.max(...rows.map((r) => r.v), 0) || 1;
  const two = rows.some((r) => r.sub);
  return `<div class="hb ${two ? 'two' : ''}">${rows.map((r) => `<div class="hbr hov" data-tip="${tipA(r.tip || `${r.label}: ${o.money ? money(Math.round(r.v)) : nTR(r.v)}`)}"><span class="hbl" title="${esc(r.label)}">${r.href ? `<a href="${r.href}">${esc(r.label)}</a>` : `<span class="hbn">${esc(r.label)}</span>`}${r.sub ? `<small>${esc(r.sub)}</small>` : ''}</span><span class="hbt"><i style="width:${Math.max(r.v ? 1.5 : 0, (r.v / max) * 100)}%;background:${r.color || o.color || SER[0]}"></i><b>${o.money ? moneyK(r.v) : nTR(r.v)}</b></span></div>`).join('')}</div>`;
}
// yığılmış yatay çubuk (durum dağılımı)
function sbars(rows, keys, o = {}) {
  if (!rows.length) return `<div class="empty" style="padding:14px">${o.empty || 'Veri yok.'}</div>`;
  const max = Math.max(...rows.map((r) => keys.reduce((a, k) => a + (r.p[k.k] || 0), 0)), 0) || 1;
  return `<div class="lgd">${keys.map((k) => `<span><i style="background:${k.c}"></i>${esc(k.n)}</span>`).join('')}</div><div class="hb">${rows.map((r) => { const tot = keys.reduce((a, k) => a + (r.p[k.k] || 0), 0); return `<div class="hbr"><span class="hbl">${r.href ? `<a href="${r.href}">${esc(r.label)}</a>` : esc(r.label)}</span><span class="hbt"><span class="sb" style="width:${(tot / max) * 100}%">${keys.filter((k) => r.p[k.k]).map((k) => `<i class="hov" style="flex:${r.p[k.k]};background:${k.c}" data-tip="${tipA(`${r.label} · ${k.n}: ${nTR(r.p[k.k])}`)}"></i>`).join('')}</span><b>${nTR(tot)}</b></span></div>`; }).join('')}</div>`;
}
function meter(done, total, lbl) {
  const p = pct(done, total);
  return `<div class="mtr"><div class="mtrh"><span>${lbl}</span><b>${p == null ? '—' : '%' + p}</b><small>${nTR(done)} / ${nTR(total)}</small></div><div class="mtrb"><i style="width:${p || 0}%"></i></div></div>`;
}
let repTipBound = false;
function bindRepTip() {
  if (repTipBound) return; repTipBound = true;
  const tip = document.createElement('div'); tip.id = 'rtip'; document.body.appendChild(tip);
  document.addEventListener('mousemove', (e) => {
    const h = e.target.closest?.('.rep [data-tip]');
    if (!h) { tip.style.display = 'none'; return; }
    tip.textContent = h.dataset.tip; tip.style.display = 'block';
    const r = tip.getBoundingClientRect(); let x = e.clientX + 14, y = e.clientY + 14;
    if (x + r.width > innerWidth - 8) x = e.clientX - r.width - 14; if (y + r.height > innerHeight - 8) y = e.clientY - r.height - 14;
    tip.style.left = x + 'px'; tip.style.top = y + 'px';
  });
}
const repKpi = (cls, icon, lbl, val, sub) => kpiH('', cls, icon, lbl, val, sub);
const repSec = (title, body, o = {}) => `<div class="card rsec ${o.cls || ''}"><div class="ch">${o.icon ? ico(o.icon) : ''}${title}${o.right ? `<span class="sp"></span>${o.right}` : ''}</div>${body}</div>`;
const miniTab = (cols, rows, empty) => (rows.length ? `<div class="tw"><table class="rtab"><thead><tr>${cols.map((c) => `<th class="${c[2] || ''}">${c[0]}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${cols.map((c) => `<td class="${c[2] || ''}">${c[1](r)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : `<div class="empty" style="padding:14px">${empty || 'Kayıt yok.'}</div>`);
const itemLink = (w) => `<a class="code" href="#/kayit/${w.item_no}">${rc(w)}</a> ${esc(w.title)}`;
const kindOf = (w) => (PLAN_TYPES.includes(w.item_type) ? 'plan' : w.item_type);
const KIND_L = { plan: 'Projeler ve Planlar', cr: 'Talep ve İstekler', talep: 'Satın Alma' };

async function viewReports(main, q) {
  bindRepTip();
  const tab = REP_TABS[q.get('r')] ? q.get('r') : 'yonetim';
  const st = { p: '12ay', a: '', b: '', k: '', o: '', ...JSON.parse(sessionStorage.getItem('ssy_rep') || '{}') };
  const save = () => sessionStorage.setItem('ssy_rep', JSON.stringify(st));
  const hasPeriod = ['yonetim', 'ozet', 'aksiyon', 'talep', 'kpi'].includes(tab);
  main.innerHTML = `<div class="ph noprint"><div><h1>Raporlar</h1><p>Tek raporda tüm tablo (Yönetim Raporu), yönetim özeti, proje durum raporu, aksiyon performansı, talep analizi, sözleşme takvimi ve süreç KPI karnesi. Her rapor yazdırılabilir (PDF) ve Excel’e aktarılabilir.</p></div><span class="sp"></span><button class="btn o" id="rxls">${ico('doc')}Excel’e Aktar</button><button class="btn" id="rprint">${ico('doc')}Yazdır / PDF</button></div>
    <div class="ptabs rtabs noprint">${Object.entries(REP_TABS).map(([k, v]) => `<a href="#/raporlar?r=${k}" class="${k === tab ? 'on' : ''}">${ico(v[0])}${v[1]}</a>`).join('')}</div>
    <div class="filters noprint" id="rflt">${hasPeriod ? `<div class="seg" id="rper">${Object.entries(REP_P).map(([k, v]) => `<a data-p="${k}" class="${st.p === k ? 'on' : ''}">${v}</a>`).join('')}</div><span id="rcus" ${st.p === 'ozel' ? '' : 'style="display:none"'} class="dl"><input type="date" id="ra" value="${esc(st.a)}"> – <input type="date" id="rb" value="${esc(st.b)}"></span>` : ''}<span id="rx"></span></div>
    <div class="rep" id="rep">${skel(4, true)}</div>`;
  const ctx = { xls: null };
  $('#rprint').onclick = () => window.print();
  $('#rxls').onclick = () => (ctx.xls ? ctx.xls() : toast('Bu raporda aktarılacak veri yok.', true));
  const draw = async () => { save(); ctx.xls = null; CC.clear(); const box = $('#rep'); if (!box) return; try { await REP_FN[tab](box, st, ctx, draw); renderCharts(box); } catch (e) { console.error(e); box.innerHTML = `<div class="card empty">Rapor hazırlanamadı: ${esc(trErr(e))}</div>`; } };
  if (hasPeriod) {
    $$('#rper a').forEach((a) => (a.onclick = () => { st.p = a.dataset.p; $$('#rper a').forEach((x) => x.classList.toggle('on', x === a)); $('#rcus').style.display = st.p === 'ozel' ? '' : 'none'; draw(); }));
    $('#ra').onchange = (e) => { st.a = e.target.value; draw(); };
    $('#rb').onchange = (e) => { st.b = e.target.value; draw(); };
  }
  await Promise.all([loadRefs(), loadItems(), loadActions().catch(() => {})]);
  await draw();
}
const repHead = (title, sub) => `<div class="rhead"><div><h2>${title}</h2><p>${sub}</p></div><div class="rbrand">${logo('lg-c')}<small>Sistem ve Süreç Geliştirme Yönetimi · ${new Date().toLocaleDateString('tr-TR')}</small></div></div>`;

const REP_FN = {
  // ---- 1. Yönetim özeti
  async ozet(box, st, ctx, draw) {
    const r = repRange(st), t = today();
    $('#rx').innerHTML = `<select id="rk"><option value="">Kapsam: Tümü</option>${opts(KIND_L, st.k)}</select><select id="ro"><option value="">Sorumlu: Tümü</option>${S.profiles.filter((p) => S.items.some((w) => w.owner_id === p.id)).map((p) => `<option value="${p.id}" ${p.id === st.o ? 'selected' : ''}>${esc(p.full_name || p.email)}</option>`).join('')}</select>`;
    $('#rk').onchange = (e) => { st.k = e.target.value; draw(); };
    $('#ro').onchange = (e) => { st.o = e.target.value; draw(); };
    const all = S.items.filter((w) => (!st.k || kindOf(w) === st.k) && (!st.o || w.owner_id === st.o));
    const open = all.filter(OPEN), late = open.filter(isLate), blocked = open.filter((w) => w.is_blocked);
    const created = all.filter((w) => inR(wStart(w), r)), done = all.filter((w) => w.status === 'tamamlandi' && inR(wEnd(w), r));
    const doneDue = done.filter((w) => w.due_date), onTime = doneDue.filter((w) => isoD(new Date(w.completed_at)) <= w.due_date);
    const lead = done.map((w) => dayDiff(wStart(w), wEnd(w))).filter((x) => x >= 0);
    const soon = open.filter((w) => w.due_date && dt(w.due_date) >= t && dt(w.due_date) <= new Date(t.getTime() + 30 * 864e5)).sort((a, b) => (a.due_date < b.due_date ? -1 : 1));
    const ms = repMonths(r);
    const kinds = ['plan', 'cr', 'talep'].filter((k) => !st.k || k === st.k);
    const stK = Object.keys(STATUS).map((k) => ({ k, n: STATUS[k], c: STATUS_COLOR[k] }));
    const waitRows = Object.keys(WAIT).filter((k) => k !== 'yok').map((k) => ({ label: WAIT[k], v: open.filter((w) => w.waiting_on === k).length })).filter((x) => x.v).sort((a, b) => b.v - a.v);
    const ownRows = [...new Set(open.map((w) => w.owner_id))].map((id) => ({ label: pname(id), v: open.filter((w) => w.owner_id === id).length, l: open.filter((w) => w.owner_id === id && isLate(w)).length })).sort((a, b) => b.v - a.v).slice(0, 10);
    box.innerHTML = `${repHead('Yönetim Özeti', `${r.label}${st.k ? ' · ' + KIND_L[st.k] : ''}${st.o ? ' · ' + esc(pname(st.o)) : ''}`)}
      <div class="kpis k6">
        ${repKpi('b', 'list', 'Açık Kayıt', open.length, `<small>${all.length} kayıttan</small>`)}
        ${repKpi('y', 'plus', 'Dönemde Açılan', created.length, '<small>yeni kayıt</small>')}
        ${repKpi('g', 'check', 'Dönemde Tamamlanan', done.length, lead.length ? `<small>ort. ${nTR(lead.reduce((a, b) => a + b, 0) / lead.length)} günde</small>` : '<small>tamamlanan kayıt</small>')}
        ${repKpi('g', 'clock', 'Zamanında Tamamlanma', doneDue.length ? '%' + pct(onTime.length, doneDue.length) : '—', `<small>${onTime.length} / ${doneDue.length} kayıt</small>`)}
        ${repKpi('r', 'warn', 'Geciken', late.length, late.length ? `<span class="dn">açık kayıtların %${pct(late.length, open.length)}’i</span>` : '<span class="up">gecikme yok</span>')}
        ${repKpi('r', 'lock', 'Tıkalı', blocked.length, blocked.length ? `<span class="dn">ort. ${nTR(blocked.reduce((a, w) => a + daysSince(w.blocked_since), 0) / blocked.length)} gündür</span>` : '<span class="up">tıkalı kayıt yok</span>')}
      </div>
      <div class="rgrid">
        ${repSec('Aylara Göre Açılan ve Tamamlanan Kayıtlar', colChart(ms.map((m) => ({ label: m.label, full: m.a.toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' }), vals: [all.filter((w) => inM(wStart(w), m)).length, all.filter((w) => w.status === 'tamamlandi' && inM(wEnd(w), m)).length] })), [{ name: 'Açılan', color: SER[0] }, { name: 'Tamamlanan', color: SER[1] }], { title: 'Aylara göre açılan ve tamamlanan' }), { icon: 'chart', cls: 'wide' })}
        ${repSec('Durum Dağılımı', sbars(kinds.map((k) => ({ label: KIND_L[k], href: k === 'plan' ? '#/kayitlar' : `#/kayitlar?tur=${k}`, p: Object.fromEntries(Object.keys(STATUS).map((s) => [s, all.filter((w) => kindOf(w) === k && w.status === s).length])) })), stK), { icon: 'list' })}
        ${repSec('Açık Kayıtlar: Kimi Bekliyoruz?', hbars(waitRows, { empty: 'Açık kayıtlarda bekleme bilgisi yok.' }), { icon: 'clock' })}
        ${repSec('Sorumluya Göre Açık Kayıtlar', hbars(ownRows.map((x) => ({ ...x, tip: `${x.label}: ${x.v} açık kayıt${x.l ? `, ${x.l} geciken` : ''}` })), { empty: 'Açık kayıt yok.' }), { icon: 'users' })}
      </div>
      ${repSec(`Geciken Kayıtlar <span class="cnt">${late.length}</span>`, miniTab([['Kayıt', itemLink], ['Sorumlu', (w) => esc(pname(w.owner_id))], ['Durum', (w) => tagS(w.status)], ['Bitiş', (w) => fD(w.due_date), 'nw'], ['Gecikme', (w) => `<b class="late">${daysSince(w.due_date)} gün</b>`, 'r nw']], late.sort((a, b) => (a.due_date < b.due_date ? -1 : 1)), 'Geciken kayıt yok.'), { icon: 'warn' })}
      ${repSec(`Tıkalı Kayıtlar <span class="cnt">${blocked.length}</span>`, miniTab([['Kayıt', itemLink], ['Kimi Bekliyoruz', (w) => esc(WAIT[w.waiting_on] || '—') + (w.waiting_party ? `<br><small class="muted">${esc(w.waiting_party)}</small>` : '')], ['Neden', (w) => esc(w.blocker_note || '—')], ['Süre', (w) => `<b class="late">${daysSince(w.blocked_since)} gün</b>`, 'r nw']], blocked.sort((a, b) => daysSince(b.blocked_since) - daysSince(a.blocked_since)), 'Tıkalı kayıt yok.'), { icon: 'lock' })}
      ${repSec(`Önümüzdeki 30 Günde Bitmesi Gerekenler <span class="cnt">${soon.length}</span>`, miniTab([['Kayıt', itemLink], ['Sorumlu', (w) => esc(pname(w.owner_id))], ['Durum', (w) => tagS(w.status)], ['Bitiş', (w) => fD(w.due_date), 'nw'], ['Kalan', (w) => `${dayDiff(t, w.due_date)} gün`, 'r nw']], soon, 'Önümüzdeki 30 günde bitiş tarihi olan açık kayıt yok.'), { icon: 'clock' })}`;
    ctx.xls = () => csvDl('Yönetim Özeti', [['Kayıt No', rc], ['Başlık', (w) => w.title], ['Kapsam', (w) => KIND_L[kindOf(w)]], ['Tür', (w) => TYPES[w.item_type]], ['Durum', (w) => STATUS[w.status]], ['Öncelik', (w) => PRIO[w.priority] || ''], ['Sorumlu', (w) => pname(w.owner_id)], ['Başlangıç', (w) => fD(w.start_date)], ['Bitiş', (w) => fD(w.due_date)], ['Tamamlanma', (w) => (w.completed_at ? fD(w.completed_at) : '')], ['Gecikme (gün)', (w) => (isLate(w) ? daysSince(w.due_date) : '')], ['Tıkalı', (w) => (w.is_blocked ? 'Evet' : '')], ['Tıkalı (gün)', (w) => (w.is_blocked ? daysSince(w.blocked_since) : '')], ['Kimi Bekliyoruz', (w) => (w.waiting_on && w.waiting_on !== 'yok' ? WAIT[w.waiting_on] : '')], ['Oluşturma', (w) => fD(w.created_at)]], all);
  },

  // ---- 2. Proje durum raporu
  async proje(box, st, ctx, draw) {
    const cand = S.items.filter((w) => PLAN_TYPES.includes(w.item_type) || w.item_type === 'cr' || w.item_type === 'talep').sort((a, b) => (OPEN(a) === OPEN(b) ? (a.item_no < b.item_no ? -1 : 1) : OPEN(a) ? -1 : 1));
    if (!cand.length) { box.innerHTML = '<div class="card empty">Rapor alınacak kayıt yok.</div>'; return; }
    const sel = cand.find((w) => w.id === st.w) || cand.find((w) => !w.parent_id && w.item_type === 'proje' && OPEN(w)) || cand[0];
    st.w = sel.id;
    $('#rx').innerHTML = `<select id="rw" style="min-width:320px;max-width:100%">${cand.map((w) => `<option value="${w.id}" ${w.id === sel.id ? 'selected' : ''}>${esc(rc(w))} · ${esc(w.title)}${OPEN(w) ? '' : ' (' + STATUS[w.status] + ')'}</option>`).join('')}</select>`;
    $('#rw').onchange = (e) => { st.w = e.target.value; draw(); };
    const w = sel, t = today();
    const desc = []; const walk = (id, d) => S.items.filter((x) => x.parent_id === id).sort((a, b) => a.item_no - b.item_no).forEach((x) => { if (desc.length < 300) { desc.push({ ...x, _d: d }); walk(x.id, d + 1); } });
    walk(w.id, 1);
    const ids = [w.id, ...desc.map((x) => x.id)];
    const acts = (S.actions || []).filter((a) => ids.includes(a.work_item_id));
    const [notesR, docsR, costR] = await Promise.all([
      sb.from('work_notes').select('*').in('work_item_id', ids).order('created_at', { ascending: false }).limit(12),
      sb.from('documents').select('id,work_item_id,category,title,doc_date,approval_status,mail_from').in('work_item_id', ids).order('doc_date', { ascending: false }).limit(500),
      loadCost((qq) => qq.in('item_id', ids)).catch(() => []),
      loadContracts().catch(() => {}),
    ]);
    if ($('#rw')?.value !== sel.id) return;
    const notes = notesR.data || [], docs = docsR.data || [], cs = sumPh(costR);
    const ctrs = (S.contracts || []).filter((c) => ids.includes(c.work_item_id));
    const openActs = acts.filter((a) => a.status === 'acik').sort((a, b) => ((a.due_date || '9') < (b.due_date || '9') ? -1 : 1));
    const subDone = desc.filter((x) => x.status === 'tamamlandi').length, subAll = desc.filter((x) => x.status !== 'iptal').length;
    const actDone = acts.filter((a) => a.status === 'tamamlandi').length, actAll = acts.filter((a) => a.status !== 'iptal').length;
    const risks = [w, ...desc].filter((x) => OPEN(x) && (x.is_blocked || isLate(x)));
    const dl = w.due_date ? dayDiff(t, w.due_date) : null;
    const timeTxt = !w.due_date ? (w.est_due_date ? `Planlamada · tahmini ${w.est_start_date ? fD(w.est_start_date) + ' → ' : 'bitiş '}${fD(w.est_due_date)}` : 'Bitiş tarihi yok') : !OPEN(w) ? (w.completed_at ? `${fD(w.completed_at)} tarihinde tamamlandı${w.completed_at && isoD(new Date(w.completed_at)) > w.due_date ? ` (${dayDiff(w.due_date, w.completed_at)} gün gecikmeli)` : ''}` : STATUS[w.status]) : dl < 0 ? `<b class="late">${-dl} gün gecikmede</b>` : `${dl} gün kaldı`;
    const tl = w.start_date && w.due_date ? Math.min(100, Math.max(0, Math.round(((t - dt(w.start_date)) / (dt(w.due_date) - dt(w.start_date) || 1)) * 100))) : null;
    const dcnt = docs.reduce((a, d) => ((a[d.category] = (a[d.category] || 0) + 1), a), {});
    const health = risks.some((x) => x.is_blocked) || (dl != null && dl < 0 && OPEN(w)) ? ['r', 'Riskli'] : risks.length || openActs.some(actLate) ? ['y', 'Dikkat'] : ['g', 'Yolunda'];
    box.innerHTML = `${repHead(`${rc(w)} · ${esc(w.title)}`, `${TYPES[w.item_type]} durum raporu · Sorumlu: ${esc(pname(w.owner_id))}${(w.work_assignees || []).length ? ' · Ekip: ' + w.work_assignees.map((a) => esc(pname(a.user_id))).join(', ') : ''}`)}
      <div class="rsum card">
        <div class="hl ${health[0]}"><span>Genel Durum</span><b>${health[1]}</b></div>
        <div><span>Durum</span>${tagS(w.status)}</div><div><span>Öncelik</span>${w.priority ? tagP(w.priority) : '—'}</div>
        <div><span>Plan</span><b>${fD(w.start_date)} → ${fD(w.due_date)}</b></div><div><span>Zaman</span><b>${timeTxt}</b></div>
        ${w.next_action ? `<div class="full"><span>Sıradaki Adım</span><b>${esc(w.next_action)}${w.next_action_date ? ` <small class="muted" style="font-weight:500">· ${fD(w.next_action_date)}</small>` : ''}</b></div>` : ''}
        ${w.description ? `<div class="full"><span>Açıklama</span><p>${esc(w.description)}</p></div>` : ''}
      </div>
      <div class="rgrid">
        ${repSec('İlerleme', `${tl != null && OPEN(w) ? meter(tl, 100, 'Geçen süre (plana göre)').replace(/<small>.*?<\/small>/, '<small>takvim</small>') : ''}${subAll ? meter(subDone, subAll, 'Tamamlanan alt kayıtlar') : ''}${actAll ? meter(actDone, actAll, 'Tamamlanan aksiyonlar') : ''}${!subAll && !actAll && !(tl != null && OPEN(w)) ? '<div class="empty" style="padding:14px">Alt kayıt veya aksiyon yok.</div>' : ''}`, { icon: 'chart' })}
        ${repSec('Maliyet Özeti', costR.length ? `<div class="rcost"><div><span>Planlanan</span><b>${money(Math.round(cs.planlanan))}</b><small>talepler</small></div><div><span>Gerçekleşen</span><b>${money(Math.round(cs.gerceklesen))}</b><small>satın alınan</small></div><div><span>Yıllık Bakım</span><b>${money(Math.round(cs.yillik))}</b><small>her yıl</small></div></div>${ctrs.length ? `<p class="muted" style="margin:10px 0 0;font-size:12.5px">${ctrs.length} sözleşme · yıllık ${moneyK(ctrs.reduce((a, c) => a + ctrYearTry(c), 0))}</p>` : ''}` : '<div class="empty" style="padding:14px">Bu kayda bağlı maliyet yok.</div>', { icon: 'money' })}
      </div>
      ${risks.length ? repSec(`Riskler ve Tıkanmalar <span class="cnt">${risks.length}</span>`, miniTab([['Kayıt', itemLink], ['Sorun', (x) => (x.is_blocked ? `<span class="tag t-devam">Tıkalı · ${daysSince(x.blocked_since)} gün</span>` : `<span class="tag t-bekliyor">${daysSince(x.due_date)} gün gecikme</span>`)], ['Açıklama', (x) => esc(x.is_blocked ? (x.blocker_note || '') + (x.waiting_party ? ` (Beklenen: ${x.waiting_party})` : '') : `Bitiş ${fD(x.due_date)}`)]], risks), { icon: 'warn' }) : ''}
      ${repSec(`Açık Aksiyonlar <span class="cnt">${openActs.length}</span>`, miniTab([['Aksiyon', (a) => `<b>${esc(a.ref_code || 'AKS')}</b> ${esc(a.title)}`], ['Kayıt', (a) => { const x = itemById(a.work_item_id); return x && x.id !== w.id ? `<a class="code" href="#/kayit/${x.item_no}">${rc(x)}</a>` : '—'; }], ['Sorumlu', (a) => esc(pname(a.assignee_id))], ['Son Tarih', (a) => (a.due_date ? (actLate(a) ? `<b class="late">${fD(a.due_date)}</b>` : fD(a.due_date)) : '—'), 'nw']], openActs, 'Açık aksiyon yok.'), { icon: 'check' })}
      ${desc.length ? repSec(`Alt Kayıtlar <span class="cnt">${desc.length}</span>`, miniTab([['Kayıt', (x) => `<span style="padding-left:${(x._d - 1) * 16}px">${itemLink(x)}</span>`], ['Sorumlu', (x) => esc(pname(x.owner_id))], ['Durum', (x) => tagS(x.status) + (x.is_blocked ? ' <span class="tag t-devam">Tıkalı</span>' : '')], ['Bitiş', (x) => (isLate(x) ? `<b class="late">${fD(x.due_date)}</b>` : fD(x.due_date)), 'nw']], desc), { icon: 'list' }) : ''}
      <div class="rgrid">
        ${repSec('Son Gelişmeler', notes.length ? `<div class="rnotes">${notes.slice(0, 8).map((n) => `<div><small>${fD(n.created_at)} · ${esc(pname(n.author_id))}${n.work_item_id !== w.id && itemById(n.work_item_id) ? ' · ' + rc(itemById(n.work_item_id)) : ''}</small><p>${esc(n.body.length > 300 ? n.body.slice(0, 300) + '…' : n.body)}</p></div>`).join('')}</div>` : '<div class="empty" style="padding:14px">Not yok.</div>', { icon: 'chat' })}
        ${repSec(`Dokümanlar <span class="cnt">${docs.length}</span>`, docs.length ? `<div class="chips" style="margin-bottom:10px">${Object.keys(DCAT).filter((k) => dcnt[k]).map((k) => `<a>${DCAT[k]} <b>${dcnt[k]}</b></a>`).join('')}</div><div class="rnotes">${docs.slice(0, 6).map((d) => `<div><small>${fD(d.doc_date)} · ${DCAT[d.category]}${d.approval_status ? ' · ' + DAPPR[d.approval_status] : ''}</small><p>${esc(d.title)}</p></div>`).join('')}</div>` : '<div class="empty" style="padding:14px">Doküman yok.</div>', { icon: 'clip' })}
      </div>`;
    ctx.xls = () => csvDl(`Durum Raporu ${rc(w)}`, [['Tür', (x) => x._t], ['Kayıt / Ref', (x) => x._r], ['Başlık', (x) => x._h], ['Sorumlu', (x) => x._o], ['Durum', (x) => x._s], ['Tarih', (x) => x._dd], ['Not', (x) => x._n]], [
      { _t: 'Ana kayıt', _r: rc(w), _h: w.title, _o: pname(w.owner_id), _s: STATUS[w.status], _dd: fD(w.due_date), _n: `Genel durum: ${health[1]}` },
      ...desc.map((x) => ({ _t: 'Alt kayıt', _r: rc(x), _h: x.title, _o: pname(x.owner_id), _s: STATUS[x.status], _dd: fD(x.due_date), _n: x.is_blocked ? 'Tıkalı: ' + (x.blocker_note || '') : isLate(x) ? 'Gecikmede' : '' })),
      ...acts.map((a) => ({ _t: 'Aksiyon', _r: a.ref_code || '', _h: a.title, _o: pname(a.assignee_id), _s: a.status === 'acik' ? (actLate(a) ? 'Gecikmiş' : 'Açık') : a.status === 'tamamlandi' ? 'Tamamlandı' : 'İptal', _dd: fD(a.due_date), _n: '' })),
      { _t: 'Maliyet', _r: '', _h: 'Planlanan / Gerçekleşen / Yıllık Bakım (TL)', _o: '', _s: '', _dd: '', _n: `${numTR(cs.planlanan)} / ${numTR(cs.gerceklesen)} / ${numTR(cs.yillik)}` },
    ]);
  },

  // ---- 3. Aksiyon performansı
  async aksiyon(box, st, ctx) {
    const r = repRange(st), t = today();
    if (!S.actionsReady) { box.innerHTML = '<div class="card empty">Aksiyon verisi yüklenemedi.</div>'; return; }
    const A = S.actions.filter((a) => a.status !== 'iptal');
    const open = A.filter((a) => a.status === 'acik'), late = open.filter(actLate);
    const done = A.filter((a) => a.status === 'tamamlandi' && inR(a.completed_at, r));
    const dueDone = done.filter((a) => a.due_date), onTime = dueDone.filter((a) => isoD(new Date(a.completed_at)) <= a.due_date);
    const people = [...new Set(A.map((a) => a.assignee_id).filter(Boolean))];
    const rows = people.map((id) => {
      const my = A.filter((a) => a.assignee_id === id), o = my.filter((a) => a.status === 'acik'), l = o.filter(actLate), d = my.filter((a) => a.status === 'tamamlandi' && inR(a.completed_at, r));
      const dd = d.filter((a) => a.due_date), ot = dd.filter((a) => isoD(new Date(a.completed_at)) <= a.due_date);
      const dur = d.map((a) => dayDiff(a.created_at, a.completed_at)).filter((x) => x >= 0);
      const oldest = o.length ? Math.max(...o.map((a) => daysSince(a.created_at))) : null;
      return { id, name: pname(id), open: o.length, late: l.length, done: d.length, ontime: dd.length ? pct(ot.length, dd.length) : null, dur: dur.length ? dur.reduce((a, b) => a + b, 0) / dur.length : null, oldest, lateDays: l.length ? Math.max(...l.map((a) => daysSince(a.due_date))) : 0 };
    }).sort((a, b) => b.late - a.late || b.open - a.open || b.done - a.done);
    const ms = repMonths(r);
    box.innerHTML = `${repHead('Aksiyon Performansı', r.label)}
      <div class="kpis">
        ${repKpi('b', 'check', 'Açık Aksiyon', open.length, `<small>${people.length} kişide</small>`)}
        ${repKpi('r', 'warn', 'Gecikmiş', late.length, late.length ? `<span class="dn">açıkların %${pct(late.length, open.length)}’i</span>` : '<span class="up">gecikme yok</span>')}
        ${repKpi('g', 'check', 'Dönemde Tamamlanan', done.length, '<small>aksiyon / görev</small>')}
        ${repKpi('g', 'clock', 'Zamanında Tamamlanma', dueDone.length ? '%' + pct(onTime.length, dueDone.length) : '—', `<small>${onTime.length} / ${dueDone.length} aksiyon</small>`)}
      </div>
      <div class="rgrid">
        ${repSec('Aylara Göre Açılan ve Tamamlanan Aksiyonlar', colChart(ms.map((m) => ({ label: m.label, full: m.a.toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' }), vals: [A.filter((a) => inM(a.created_at, m)).length, A.filter((a) => a.status === 'tamamlandi' && inM(a.completed_at, m)).length] })), [{ name: 'Açılan', color: SER[0] }, { name: 'Tamamlanan', color: SER[1] }]), { icon: 'chart', cls: 'wide' })}
        ${repSec('Kişilere Göre Açık Aksiyonlar', sbars(rows.filter((x) => x.open).map((x) => ({ label: x.name, p: { g: x.late, a: x.open - x.late } })), [{ k: 'g', n: 'Gecikmiş', c: '#E01A22' }, { k: 'a', n: 'Süresi var', c: '#1F3A68' }]) || '', { icon: 'users', cls: 'wide' })}
      </div>
      ${repSec('Kişi Bazında Performans', miniTab([['Kişi', (x) => whoH(x.id)], ['Açık', (x) => nTR(x.open), 'r'], ['Gecikmiş', (x) => (x.late ? `<b class="late">${x.late}</b>` : '0'), 'r'], ['En Uzun Gecikme', (x) => (x.lateDays ? `${x.lateDays} gün` : '—'), 'r nw'], ['Dönemde Tamamlanan', (x) => nTR(x.done), 'r'], ['Zamanında %', (x) => (x.ontime == null ? '—' : `%${x.ontime}`), 'r'], ['Ort. Tamamlama Süresi', (x) => (x.dur == null ? '—' : `${nTR(x.dur, 1)} gün`), 'r nw'], ['En Eski Açık', (x) => (x.oldest == null ? '—' : `${x.oldest} gün`), 'r nw']], rows, 'Aksiyon yok.'), { icon: 'users' })}
      ${repSec(`Gecikmiş Aksiyonlar <span class="cnt">${late.length}</span>`, miniTab([['Aksiyon', (a) => `<b>${esc(a.ref_code || 'AKS')}</b> ${esc(a.title)}`], ['Kayıt', (a) => { const x = itemById(a.work_item_id); return x ? itemLink(x) : '—'; }], ['Sorumlu', (a) => esc(pname(a.assignee_id))], ['Son Tarih', (a) => fD(a.due_date), 'nw'], ['Gecikme', (a) => `<b class="late">${daysSince(a.due_date)} gün</b>`, 'r nw']], late.sort((a, b) => (a.due_date < b.due_date ? -1 : 1)), 'Gecikmiş aksiyon yok.'), { icon: 'warn' })}`;
    ctx.xls = () => csvDl('Aksiyon Performansı', [['Kişi', (x) => x.name], ['Açık', (x) => x.open], ['Gecikmiş', (x) => x.late], ['En Uzun Gecikme (gün)', (x) => x.lateDays || ''], ['Dönemde Tamamlanan', (x) => x.done], ['Zamanında %', (x) => x.ontime ?? ''], ['Ort. Tamamlama Süresi (gün)', (x) => (x.dur == null ? '' : numTR(x.dur))], ['En Eski Açık (gün)', (x) => x.oldest ?? '']], rows);
  },

  // ---- 4. Talep analizi
  async talep(box, st, ctx) {
    const r = repRange(st), t = today();
    const [crR, prR] = await Promise.all([sb.from('change_requests').select('*'), sb.from('procurement_requests').select('*')]);
    if (crR.error) throw crR.error;
    const crs = (crR.data || []).map((c) => ({ ...c, w: itemById(c.work_item_id) })).filter((c) => c.w);
    const crStart = (c) => wStart(c.w);
    const prs = (prR.data || []).map((p) => ({ ...p, w: itemById(p.work_item_id) })).filter((p) => p.w);
    const inP = crs.filter((c) => inR(crStart(c), r)), prIn = prs.filter((p) => inR(p.w.created_at, r));
    const approved = inP.filter((c) => c.approval_result === 'onaylandi' || ['onaylandi', 'gelistirme', 'uat', 'canli', 'kapandi'].includes(c.stage));
    const rejected = inP.filter((c) => c.stage === 'reddedildi' || c.approval_result === 'reddedildi');
    const live = crs.filter((c) => c.live_date && inR(c.live_date, r));
    const leads = live.map((c) => dayDiff(crStart(c), c.w.due_date || c.live_date)).filter((x) => x >= 0);
    const openCr = crs.filter((c) => OPEN(c.w) && !['canli', 'kapandi', 'reddedildi'].includes(c.stage));
    const ms = repMonths(r);
    const grp = (list, f, map) => { const m = {}; list.forEach((x) => { const k = f(x) || '—'; m[k] = (m[k] || 0) + 1; }); return Object.entries(m).map(([k, v]) => ({ label: map ? map[k] || (k === '—' ? 'Belirtilmemiş' : k) : k === '—' ? 'Belirtilmemiş' : k, v })).sort((a, b) => b.v - a.v); };
    const prAmt = prIn.reduce((a, p) => a + (toTry(p.estimated_amount, p.currency, p.currency === 'TRY' ? 1 : null) || 0), 0);
    box.innerHTML = `${repHead('Talep Analizi', `${r.label} · talep ve istekler ile satın alma talepleri`)}
      <div class="kpis k6">
        ${repKpi('b', 'cr', 'Gelen Talep / İstek', inP.length, `<small>${openCr.length} talep hâlâ açık</small>`)}
        ${repKpi('g', 'check', 'Onaylanan', approved.length, inP.length ? `<small>gelenlerin %${pct(approved.length, inP.length)}’i</small>` : '<small>talep</small>')}
        ${repKpi('r', 'x', 'Reddedilen', rejected.length, '<small>talep</small>')}
        ${repKpi('g', 'check', 'Canlıya Alınan', live.length, leads.length ? `<small>ort. ${nTR(leads.reduce((a, b) => a + b, 0) / leads.length)} günde</small>` : '<small>dönemde</small>')}
        ${repKpi('y', 'clock', 'Açık Talep Yaşı', openCr.length ? nTR(openCr.reduce((a, c) => a + daysSince(crStart(c)), 0) / openCr.length) + ' gün' : '—', '<small>ortalama bekleme</small>')}
        ${repKpi('b', 'cart', 'Satın Alma Talebi', prIn.length, prAmt ? `<small>tahmini ${moneyK(prAmt)}</small>` : '<small>dönemde</small>')}
      </div>
      <div class="rgrid">
        ${repSec('Aylara Göre Gelen Talepler', colChart(ms.map((m) => ({ label: m.label, full: m.a.toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' }), vals: [crs.filter((c) => inM(crStart(c), m)).length, prs.filter((p) => inM(p.w.created_at, m)).length] })), [{ name: 'Talep / İstek', color: SER[0] }, { name: 'Satın Alma', color: SER[1] }]), { icon: 'chart', cls: 'wide' })}
        ${repSec('Aşamalara Göre (tüm açık ve kapalı talepler)', hbars(Object.keys(CR_STAGES).map((k) => ({ label: CR_STAGES[k], v: crs.filter((c) => c.stage === k).length, href: '#/kayitlar?tur=cr' })).filter((x) => x.v), { empty: 'Talep yok.' }), { icon: 'list' })}
        ${repSec('Departmana Göre (dönemde gelen)', hbars(grp(inP, (c) => c.department).slice(0, 12), { empty: 'Dönemde talep yok.' }), { icon: 'users' })}
        ${repSec('Talep Türüne Göre', hbars(grp(inP, (c) => c.request_kind, REQ_KIND), { empty: 'Dönemde talep yok.' }), { icon: 'cr' })}
        ${repSec('Kategoriye Göre', hbars(grp(inP, (c) => c.category, CR_CAT), { empty: 'Dönemde talep yok.' }), { icon: 'filter' })}
      </div>
      ${repSec(`En Uzun Bekleyen Açık Talepler <span class="cnt">${openCr.length}</span>`, miniTab([['Talep', (c) => itemLink(c.w)], ['Talep Eden', (c) => esc([c.requester_name, c.department].filter(Boolean).join(' · ') || '—')], ['Aşama', (c) => esc(CR_STAGES[c.stage] || c.stage)], ['Sorumlu', (c) => esc(pname(c.w.owner_id))], ['Açılış', (c) => fD(crStart(c)), 'nw'], ['Bekleme', (c) => `<b class="${daysSince(crStart(c)) > 30 ? 'late' : ''}">${daysSince(crStart(c))} gün</b>`, 'r nw']], openCr.sort((a, b) => (a.w.created_at < b.w.created_at ? -1 : 1)).slice(0, 25), 'Açık talep yok.'), { icon: 'clock' })}
      ${prs.length ? repSec(`Satın Alma Talepleri (dönemde) <span class="cnt">${prIn.length}</span>`, miniTab([['Talep', (p) => itemLink(p.w)], ['Tür', (p) => esc(REQ_T[p.request_type] || '—')], ['Adet', (p) => nTR(p.quantity), 'r'], ['Tahmini Tutar', (p) => (p.estimated_amount != null ? money(p.estimated_amount, p.currency) : '—'), 'r nw'], ['Onay', (p) => esc(APPROVAL[p.approval_result] || 'Bekliyor')], ['Durum', (p) => tagS(p.w.status)]], prIn, 'Dönemde satın alma talebi yok.'), { icon: 'cart' }) : ''}`;
    ctx.xls = () => csvDl('Talep Analizi', [['Kayıt No', (c) => rc(c.w)], ['Başlık', (c) => c.w.title], ['Tür', (c) => (c._pr ? 'Satın Alma' : REQ_KIND[c.request_kind] || '')], ['Talep Eden', (c) => c.requester_name || ''], ['Departman', (c) => c.department || ''], ['Aşama / Durum', (c) => (c._pr ? STATUS[c.w.status] : CR_STAGES[c.stage] || '')], ['Kategori', (c) => CR_CAT[c.category] || ''], ['Onay', (c) => APPROVAL[c.approval_result] || ''], ['Açılış', (c) => fD(crStart(c))], ['Canlı Tarihi', (c) => fD(c.live_date)], ['Bekleme (gün)', (c) => (OPEN(c.w) ? daysSince(crStart(c)) : '')], ['Sorumlu', (c) => pname(c.w.owner_id)]], [...inP, ...prIn.map((p) => ({ ...p, _pr: true }))]);
  },

  // ---- 6. Süreç KPI
  async kpi(box, st, ctx, draw) {
    const r = repRange(st), t = today();
    const len = r.end - r.a, pr = { a: new Date(r.a.getTime() - len), end: r.a, b: new Date(r.a.getTime() - 864e5) };
    const [crR, tg] = await Promise.all([sb.from('change_requests').select('*'), sb.from('app_settings').select('value').eq('key', 'kpi_targets').maybeSingle()]);
    if (crR.error) throw crR.error;
    const T = { cycle: 30, approve: 7, build: 21, ontime: 90, age: 30, act_ontime: 85, act_late: 10, proj_late: 10, blocked: 5, ...(tg.data?.value || {}) };
    const deps = [...new Set((crR.data || []).map((c) => c.department).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'tr'));
    $('#rx').innerHTML = `<select id="rdep"><option value="">Birim: Tümü</option>${deps.map((d) => `<option ${d === st.dep ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select>`;
    $('#rdep').onchange = (e) => { st.dep = e.target.value; draw(); };
    const all = (crR.data || []).map((c) => ({ ...c, w: itemById(c.work_item_id) })).filter((c) => c.w && c.stage !== 'reddedildi');
    const crs = all.filter((c) => !st.dep || c.department === st.dep);
    // iş tarihleri: kayıtların sisteme giriş tarihi değil, talebin gerçek başlangıç / onay / canlı tarihleri
    const sD = (c) => wStart(c.w);
    const eD = (c) => c.w.due_date || c.live_date || (c.w.status === 'tamamlandi' && c.w.completed_at ? isoD(new Date(c.w.completed_at)) : null); // bitiş tarihi
    const actD = (c) => c.live_date || (c.w.completed_at ? isoD(new Date(c.w.completed_at)) : null); // gerçekleşen (canlı) tarih
    const isDone = (c) => !!eD(c) && (['canli', 'kapandi'].includes(c.stage) || c.w.status === 'tamamlandi');
    const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
    const days = (a, b) => (a && b ? dayDiff(a, b) : null);
    const calc = (R) => {
      const done = crs.filter((c) => isDone(c) && inR(eD(c), R));
      const cyc = done.map((c) => days(sD(c), eD(c))).filter((x) => x != null && x >= 0);
      const apr = crs.filter((c) => c.approval_date && inR(c.approval_date, R)).map((c) => days(sD(c), c.approval_date)).filter((x) => x != null && x >= 0);
      const bld = done.filter((c) => c.approval_date).map((c) => days(c.approval_date, eD(c))).filter((x) => x != null && x >= 0);
      const wd = done.filter((c) => c.w.due_date && actD(c)), ot = wd.filter((c) => actD(c) <= c.w.due_date);
      const A = (S.actions || []).filter((a) => a.status === 'tamamlandi' && a.due_date && inR(a.completed_at, R)), aot = A.filter((a) => isoD(new Date(a.completed_at)) <= a.due_date);
      return { inN: crs.filter((c) => inR(sD(c), R)).length, doneN: done.length, cycle: avg(cyc), cycN: cyc.length, approve: avg(apr), aprN: apr.length, build: avg(bld), bldN: bld.length, ontime: wd.length ? (ot.length / wd.length) * 100 : null, otN: wd.length, act_ontime: A.length ? (aot.length / A.length) * 100 : null, aN: A.length };
    };
    const C = calc(r), P = calc(pr);
    const openCr = crs.filter((c) => !isDone(c) && OPEN(c.w));
    const age = avg(openCr.map((c) => daysSince(sD(c))));
    const oa = (S.actions || []).filter((a) => a.status === 'acik'), la = oa.filter(actLate);
    const pj = (S.items || []).filter((w) => PLAN_TYPES.includes(w.item_type) && OPEN(w)), pl = pj.filter((w) => w.due_date && dt(w.due_date) < t);
    const opAll = (S.items || []).filter(OPEN), bl = opAll.filter((w) => w.is_blocked);
    const fx = (v, u) => (v == null ? '—' : u === '%' ? '%' + nTR(v) : nTR(v, 1) + ' gün');
    // durum: hedefe göre yeşil / sarı (%20 tolerans) / kırmızı
    const rag = (v, tgt, low) => { if (v == null || tgt == null) return ['—', 'k0']; const ok = low ? v <= tgt : v >= tgt; if (ok) return ['Hedefte', 'k1']; const near = low ? v <= tgt * 1.2 : v >= tgt * 0.8; return near ? ['Hedefe yakın', 'k2'] : ['Hedefin dışında', 'k3']; };
    const trend = (v, p, low) => { if (v == null || p == null || Math.abs(v - p) < 0.05) return '<span class="muted">—</span>'; const better = low ? v < p : v > p; return `<span class="${better ? 'up' : 'dn'}">${v > p ? '▲' : '▼'} ${better ? 'iyileşti' : 'kötüleşti'}</span>`; };
    const K = [
      { k: 'cycle', g: 'Talep', n: 'Talep çevrim süresi', d: 'Başlangıç tarihinden bitiş tarihine ortalama süre', v: C.cycle, p: P.cycle, u: 'g', low: true, nn: C.cycN },
      { k: 'approve', g: 'Talep', n: 'Onay süresi', d: 'Talep başlangıcından onay tarihine ortalama süre', v: C.approve, p: P.approve, u: 'g', low: true, nn: C.aprN },
      { k: 'build', g: 'Talep', n: 'Uygulama süresi', d: 'Onay tarihinden bitiş tarihine ortalama süre', v: C.build, p: P.build, u: 'g', low: true, nn: C.bldN },
      { k: 'ontime', g: 'Talep', n: 'Zamanında teslim oranı', d: 'Canlıya alınma tarihi bitiş tarihini geçmeyen taleplerin oranı', v: C.ontime, p: P.ontime, u: '%', nn: C.otN },
      { k: 'age', g: 'Talep', n: 'Açık talep yaşı', d: 'Hâlâ açık taleplerin ortalama bekleme süresi (bugün itibarıyla)', v: age, p: null, u: 'g', low: true, nn: openCr.length, now: true },
      { k: 'act_ontime', g: 'Aksiyon', n: 'Aksiyon zamanında kapanma', d: 'Dönemde kapanan aksiyonlardan son tarihinde kapananların oranı', v: C.act_ontime, p: P.act_ontime, u: '%', nn: C.aN },
      { k: 'act_late', g: 'Aksiyon', n: 'Geciken aksiyon oranı', d: 'Açık aksiyonlardan son tarihi geçmiş olanların oranı (bugün itibarıyla)', v: oa.length ? (la.length / oa.length) * 100 : null, p: null, u: '%', low: true, nn: oa.length, now: true },
      { k: 'proj_late', g: 'Proje', n: 'Geciken proje oranı', d: 'Açık projelerden bitiş tarihi geçmiş olanların oranı (bugün itibarıyla)', v: pj.length ? (pl.length / pj.length) * 100 : null, p: null, u: '%', low: true, nn: pj.length, now: true },
      { k: 'blocked', g: 'Proje', n: 'Tıkalı kayıt oranı', d: 'Açık kayıtlardan “tıkalı” işaretli olanların oranı (bugün itibarıyla)', v: opAll.length ? (bl.length / opAll.length) * 100 : null, p: null, u: '%', low: true, nn: opAll.length, now: true },
    ].map((x) => ({ ...x, s: rag(x.v, T[x.k], x.low) }));
    const cnt = (c) => K.filter((x) => x.s[1] === c).length;
    // aylık eğilim
    const ms = repMonths(r);
    const mLbl = (m) => m.a.toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' });
    const mCyc = ms.map((m) => { const d = crs.filter((c) => isDone(c) && inM(eD(c), m)), x = d.map((c) => days(sD(c), eD(c))).filter((v) => v != null && v >= 0); return { label: m.label, full: mLbl(m), vals: [x.length ? Math.round(avg(x)) : 0], tip: `${mLbl(m)}\n${x.length ? `Ort. çevrim: ${nTR(avg(x), 1)} gün (${x.length} talep)` : 'Tamamlanan talep yok'}\nHedef: ≤ ${T.cycle} gün` }; });
    const mOt = ms.map((m) => { const d = crs.filter((c) => isDone(c) && c.w.due_date && actD(c) && inM(eD(c), m)), o = d.filter((c) => actD(c) <= c.w.due_date); const A = (S.actions || []).filter((a) => a.status === 'tamamlandi' && a.due_date && inM(a.completed_at, m)), ao = A.filter((a) => isoD(new Date(a.completed_at)) <= a.due_date);
      return { label: m.label, full: mLbl(m), vals: [d.length ? Math.round((o.length / d.length) * 100) : 0, A.length ? Math.round((ao.length / A.length) * 100) : 0], tip: `${mLbl(m)}\nTalep zamanında teslim: ${d.length ? '%' + pct(o.length, d.length) + ` (${o.length}/${d.length})` : 'veri yok'}\nAksiyon zamanında kapanma: ${A.length ? '%' + pct(ao.length, A.length) + ` (${ao.length}/${A.length})` : 'veri yok'}` }; });
    const mFlow = ms.map((m) => ({ label: m.label, full: mLbl(m), vals: [crs.filter((c) => inM(sD(c), m)).length, crs.filter((c) => isDone(c) && inM(eD(c), m)).length] }));
    // birim kırılımı
    const byDep = {}; all.forEach((c) => { const k = c.department || 'Belirtilmemiş'; (byDep[k] ||= []).push(c); });
    const depRows = Object.entries(byDep).map(([k, L]) => { const inP = L.filter((c) => inR(sD(c), r)), d = L.filter((c) => isDone(c) && inR(eD(c), r)), cy = d.map((c) => days(sD(c), eD(c))).filter((x) => x != null && x >= 0), wd = d.filter((c) => c.w.due_date && actD(c)), o = wd.filter((c) => actD(c) <= c.w.due_date), op = L.filter((c) => !isDone(c) && OPEN(c.w));
      return { k, inN: inP.length, doneN: d.length, cyc: avg(cy), ot: wd.length ? (o.length / wd.length) * 100 : null, open: op.length, age: avg(op.map((c) => daysSince(sD(c)))) }; }).filter((x) => x.inN || x.doneN || x.open).sort((a, b) => b.inN - a.inN || b.open - a.open);
    // türe göre süreler
    const kinds = Object.keys(REQ_KIND).concat(['_']).map((k) => { const L = crs.filter((c) => (c.request_kind || '_') === k && isDone(c) && inR(eD(c), r)); return { k, l: REQ_KIND[k] || 'Belirtilmemiş', n: L.length, apr: avg(L.filter((c) => c.approval_date).map((c) => days(sD(c), c.approval_date)).filter((x) => x >= 0)), bld: avg(L.filter((c) => c.approval_date).map((c) => days(c.approval_date, eD(c))).filter((x) => x >= 0)), cyc: avg(L.map((c) => days(sD(c), eD(c))).filter((x) => x >= 0)) }; }).filter((x) => x.n);
    // darboğaz: açık taleplerin aşamaları
    const stg = Object.keys(CR_STAGES).map((k) => { const L = openCr.filter((c) => c.stage === k); return { label: CR_STAGES[k], v: L.length, sub: L.length ? `ort. ${nTR(avg(L.map((c) => daysSince(sD(c)))))} gündür açık` : '', tip: `${CR_STAGES[k]}: ${L.length} açık talep${L.length ? '\nEn eski: ' + Math.max(...L.map((c) => daysSince(sD(c)))) + ' gün' : ''}` }; }).filter((x) => x.v);
    const mgr = isManager();
    box.innerHTML = `${repHead('Süreç KPI', `${r.label}${st.dep ? ' · ' + esc(st.dep) : ''} · önceki dönem: ${pr.a.toLocaleDateString('tr-TR')} – ${pr.b.toLocaleDateString('tr-TR')}`)}
      <div class="kpis">
        ${repKpi(cnt('k3') ? 'r' : cnt('k2') ? 'y' : 'g', 'chart', 'KPI Karnesi', `${cnt('k1')} / ${K.filter((x) => x.s[1] !== 'k0').length}`, `<small>hedefte · ${cnt('k2')} yakın · ${cnt('k3')} dışında</small>`)}
        ${repKpi('b', 'cr', 'Gelen / Tamamlanan Talep', `${C.inN} / ${C.doneN}`, `<small>önceki dönem ${P.inN} / ${P.doneN}</small>`)}
        ${repKpi(rag(C.cycle, T.cycle, true)[1] === 'k3' ? 'r' : 'g', 'clock', 'Ort. Çevrim Süresi', fx(C.cycle, 'g'), `<small>hedef ≤ ${T.cycle} gün · ${C.cycN} talep</small>`)}
        ${repKpi(rag(C.ontime, T.ontime)[1] === 'k3' ? 'r' : 'g', 'check', 'Zamanında Teslim', fx(C.ontime, '%'), `<small>hedef ≥ %${T.ontime} · ${C.otN} talep</small>`)}
      </div>
      ${repSec('KPI Karnesi', `<div class="tw"><table class="rtab kpit"><thead><tr><th>Alan</th><th>Gösterge</th><th class="r">Dönem</th><th class="r">Hedef</th><th>Durum</th><th class="r">Önceki Dönem</th><th>Eğilim</th><th class="r">Veri</th></tr></thead><tbody>${K.map((x) => `<tr><td class="muted">${x.g}</td><td><b>${x.n}</b><br><small class="muted">${x.d}</small></td><td class="r nw"><b>${fx(x.v, x.u)}</b></td><td class="r nw">${x.low ? '≤ ' : '≥ '}${fx(T[x.k], x.u)}</td><td><span class="kst ${x.s[1]}">${x.s[0]}</span></td><td class="r nw">${x.now ? '<small class="muted">anlık</small>' : fx(x.p, x.u)}</td><td class="nw">${x.now ? '' : trend(x.v, x.p, x.low)}</td><td class="r muted">${x.nn}</td></tr>`).join('')}</tbody></table></div><p class="muted" style="font-size:12px;margin:8px 0 0">Süreler kaydın <b>başlangıç</b> ve <b>bitiş</b> tarihlerinden hesaplanır (başlangıç girilmemişse kaydın açılış tarihi, bitiş girilmemişse tamamlanma tarihi kullanılır). Onay süresi başlangıçtan onay tarihine kadardır. “Hedefe yakın”: hedefin %20 yakınında. “Veri”: hesaplamaya giren kayıt sayısı; az veriyle hesaplanan değerleri temkinli yorumlayın.</p>`, { icon: 'check', right: mgr ? `<button class="btn sm o noprint" id="kpitg">${ico('edit')}Hedefleri Düzenle</button>` : '' })}
      <div class="rgrid">
        ${repSec('Aylık Ortalama Çevrim Süresi (gün)', colChart(mCyc, [{ name: 'Ort. çevrim süresi', color: SER[0] }], { title: 'Aylık ortalama çevrim süresi', avg: T.cycle, avgLabel: 'hedef', h: 200 }), { icon: 'clock' })}
        ${repSec('Aylık Zamanında Teslim / Kapanma (%)', colChart(mOt, [{ name: 'Talep zamanında teslim %', color: SER[0] }, { name: 'Aksiyon zamanında kapanma %', color: SER[1] }], { title: 'Zamanında oranlar', h: 200 }), { icon: 'check' })}
        ${repSec('Aylık Gelen ve Tamamlanan Talepler', colChart(mFlow, [{ name: 'Gelen (başlangıç)', color: SER[0] }, { name: 'Tamamlanan (canlı)', color: SER[1] }], { title: 'Gelen ve tamamlanan', h: 200 }), { icon: 'cr' })}
        ${repSec(`Darboğaz: Açık Taleplerin Aşamaları <span class="cnt">${openCr.length}</span>`, hbars(stg, { empty: 'Açık talep yok.' }), { icon: 'warn' })}
      </div>
      ${repSec('Birim Bazında Talep Performansı', miniTab([['Birim', (x) => esc(x.k)], ['Gelen', (x) => nTR(x.inN), 'r'], ['Tamamlanan', (x) => nTR(x.doneN), 'r'], ['Ort. Çevrim', (x) => (x.cyc == null ? '—' : `<span class="${x.cyc > T.cycle ? 'late' : ''}">${nTR(x.cyc, 1)} gün</span>`), 'r nw'], ['Zamanında %', (x) => (x.ot == null ? '—' : `<span class="${x.ot < T.ontime ? 'late' : ''}">%${nTR(x.ot)}</span>`), 'r'], ['Açık', (x) => nTR(x.open), 'r'], ['Açık Talep Yaşı', (x) => (x.age == null ? '—' : nTR(x.age) + ' gün'), 'r nw']], depRows, 'Dönemde talep yok.'), { icon: 'users' })}
      ${repSec('Talep Türüne Göre Süreler (dönemde tamamlanan)', miniTab([['Tür', (x) => esc(x.l)], ['Adet', (x) => nTR(x.n), 'r'], ['Ort. Onay', (x) => (x.apr == null ? '—' : nTR(x.apr, 1) + ' gün'), 'r nw'], ['Ort. Uygulama', (x) => (x.bld == null ? '—' : nTR(x.bld, 1) + ' gün'), 'r nw'], ['Ort. Toplam Çevrim', (x) => (x.cyc == null ? '—' : `<b>${nTR(x.cyc, 1)} gün</b>`), 'r nw']], kinds, 'Dönemde tamamlanan talep yok.'), { icon: 'cr' })}`;
    $('#kpitg') && ($('#kpitg').onclick = () => {
      const F = [['cycle', 'Talep çevrim süresi (en fazla, gün)'], ['approve', 'Onay süresi (en fazla, gün)'], ['build', 'Uygulama süresi (en fazla, gün)'], ['ontime', 'Zamanında teslim oranı (en az, %)'], ['age', 'Açık talep yaşı (en fazla, gün)'], ['act_ontime', 'Aksiyon zamanında kapanma (en az, %)'], ['act_late', 'Geciken aksiyon oranı (en fazla, %)'], ['proj_late', 'Geciken proje oranı (en fazla, %)'], ['blocked', 'Tıkalı kayıt oranı (en fazla, %)']];
      const { f, close } = modal(`${mHead('edit', 'KPI Hedefleri')}<p class="muted" style="font-size:12.5px;margin:-4px 0 12px">Hedefler tüm kullanıcılar için geçerlidir ve KPI karnesindeki renkleri belirler.</p><div class="grid2">${F.map(([k, l]) => fIn(k, l, T[k], { type: 'number', step: '1' })).join('')}</div><div class="form-actions"><span class="sp"></span><button type="button" class="btn o" data-close>Vazgeç</button><button class="btn" type="submit">${ico('check')}Kaydet</button></div>`, 680);
      f.onsubmit = async (e) => { e.preventDefault(); const v = {}; for (const [k] of F) { if (f[k].value === '') continue; const n = Number(f[k].value); if (!(n >= 0)) return toast('Hedefler 0 veya daha büyük olmalı.', true); v[k] = n; }
        const { error } = await sb.rpc('set_kpi_targets', { p: v }); if (error) return toast(trErr(error), true); toast('KPI hedefleri kaydedildi.'); close(); draw(); };
    });
    ctx.xls = () => csvDl('Surec_KPI', [['Alan', (x) => x.g], ['Gösterge', (x) => x.n], ['Tanım', (x) => x.d], ['Dönem Değeri', (x) => (x.v == null ? '' : numTR(Math.round(x.v * 10) / 10))], ['Birim', (x) => (x.u === '%' ? '%' : 'gün')], ['Hedef', (x) => `${x.low ? '<=' : '>='} ${T[x.k]}`], ['Durum', (x) => x.s[0]], ['Önceki Dönem', (x) => (x.now || x.p == null ? '' : numTR(Math.round(x.p * 10) / 10))], ['Veri (kayıt)', (x) => x.nn]], K);
  },

  // ---- 5. Sözleşme takvimi
  async sozlesme(box, st, ctx) {
    await Promise.all([loadContracts(), loadCtrProds()]);
    const t = today(), lim = new Date(t.getFullYear(), t.getMonth() + 12, 1);
    const act = (S.contracts || []).filter((c) => ['akt', 'sur'].includes(ctrState(c).k));
    const ev = [];
    act.forEach((c) => { const s = ctrState(c); if (s.notice && dt(s.notice) >= t && dt(s.notice) < lim) ev.push({ c, d: s.notice, k: 'notice', l: c.auto_renew ? 'Fesih bildirimi son gün' : 'Yenileme kararı son gün' }); if (s.end && dt(s.end) >= t && dt(s.end) < lim) ev.push({ c, d: s.end, k: 'end', l: c.auto_renew ? `Dönem sonu (fesih edilmezse ${c.renewal_months || 12} ay yenilenir)` : 'Sözleşme bitişi' }); });
    ev.sort((a, b) => (a.d < b.d ? -1 : 1));
    const months = []; for (let i = 0; i < 12; i++) { const d = new Date(t.getFullYear(), t.getMonth() + i, 1); months.push({ key: isoD(d).slice(0, 7), label: d.toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' }) }); }
    const byVendor = {}; act.forEach((c) => { const k = c.vendor_id ? vendName(c.vendor_id) : 'Tedarikçi belirtilmemiş'; byVendor[k] = (byVendor[k] || 0) + ctrYearTry(c); });
    const yearly = act.reduce((a, c) => a + ctrYearTry(c), 0), d90 = ev.filter((e) => e.k === 'notice' && dayDiff(t, e.d) <= 90);
    box.innerHTML = `${repHead('Sözleşme Takvimi', 'Önümüzdeki 12 ay: fesih bildirimi, yenileme ve bitiş tarihleri')}
      <div class="kpis">
        ${repKpi('b', 'doc', 'Aktif Sözleşme', act.length, `<small>${(S.contracts || []).length} kayıtlı</small>`)}
        ${repKpi('r', 'warn', '90 Gün İçinde Karar', d90.length, d90.length ? '<span class="dn">fesih / yenileme kararı</span>' : '<span class="up">yakın karar yok</span>')}
        ${repKpi('y', 'clock', '12 Ayda Kritik Tarih', ev.length, '<small>bildirim ve bitiş</small>')}
        ${repKpi('g', 'money', 'Yıllık Sözleşme Bedeli', moneyK(yearly), '<small>TL karşılığı</small>')}
      </div>
      <div class="rgrid">
        ${repSec('Takvim', ev.length ? `<div class="rcal">${months.filter((m) => ev.some((e) => e.d.startsWith(m.key))).map((m) => `<div class="rcm"><h4>${m.label}</h4>${ev.filter((e) => e.d.startsWith(m.key)).map((e) => { const dl = dayDiff(t, e.d); return `<div class="rce ${e.k === 'notice' ? (dl <= 30 ? 'r' : dl <= 60 ? 'y' : 'b') : 'n'}"><b>${fD(e.d)}</b><span>${esc(e.c.title)}<small>${esc(e.l)}${e.c.vendor_id ? ' · ' + esc(vendName(e.c.vendor_id)) : ''} · ${dl} gün kaldı</small></span></div>`; }).join('')}</div>`).join('')}</div>` : '<div class="empty" style="padding:14px">Önümüzdeki 12 ayda kritik tarih yok.</div>', { icon: 'clock', cls: 'wide' })}
        ${repSec('Tedarikçiye Göre Yıllık Bedel', hbars(Object.entries(byVendor).map(([k, v]) => ({ label: k, v })).filter((x) => x.v).sort((a, b) => b.v - a.v), { money: true, empty: 'Bedeli girilmiş sözleşme yok.' }), { icon: 'money', cls: 'wide' })}
      </div>`;
    ctx.xls = () => csvDl('Sözleşme Takvimi', [['Tarih', (e) => fD(e.d)], ['Olay', (e) => e.l], ['Sözleşme', (e) => e.c.title], ['Tedarikçi', (e) => (e.c.vendor_id ? vendName(e.c.vendor_id) : '')], ['Kalan Gün', (e) => dayDiff(t, e.d)], ['Yıllık Bedel (TL)', (e) => numTR(ctrYearTry(e.c))], ['Sorumlu', (e) => (e.c.owner_id ? pname(e.c.owner_id) : '')]], ev);
  },
};

// ---- Yönetim Raporu: projeler, talepler, gecikmeler, bekleme nedenleri, kararlar, bütçe, sözleşmeler, gelecek 90 gün — tek raporda
const cutS = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); if (s.length <= n) return s; const k = s.lastIndexOf(' ', n - 1); return s.slice(0, k > n * 0.6 ? k : n - 1) + '…'; };
const YR_GENERIC = /^(otomatik|toplu|girilen tarihler geri|hatal[ıi] giri[şs]|g[üu]ncelleme|tamamland[ıi]|d[üu]zeltme)(?=$|[\s.,!])/i;
async function yonData(st) {
  const r = repRange(st), t = today(), T = isoD(t), Y = t.getFullYear();
  const inP = (v) => inR(v, r);
  const all = (q) => q.then((x) => x.data || [], () => []);
  const items = S.items.filter((w) => !w.is_draft), byId = Object.fromEntries(items.map((w) => [w.id, w]));
  const [wbs, hist, docs, cost, budgets, lic, ccs] = await Promise.all([
    all(sb.from('wbs_items').select('id,work_item_id,parent_id,title,start_date,end_date,base_end,progress,owner_id,owner_text,is_milestone')),
    all(sb.from('wbs_history').select('wbs_id,work_item_id,old_end,new_end,reason,changed_at').order('changed_at')),
    all(sb.from('documents').select('id,work_item_id,title,summary,doc_date,mail_kinds').eq('category', 'eposta')),
    all(sb.from('cost_report').select('kind,source_id,item_id,cost_project_id,category,phase,recurring,label,cost_date,allocated_try')),
    all(rawFrom('cc_budgets').select('cost_center_id,amount_try').eq('year', Y)),
    all(sb.from('licenses').select('id')),
    all(sb.from('cost_centers').select('id')),
    loadRisks().catch(() => {}), loadContracts().catch(() => {}),
  ]);
  const W = wbs.filter((x) => byId[x.work_item_id]), H = hist.filter((h) => byId[h.work_item_id]), D = docs.filter((d) => byId[d.work_item_id]);
  const hasKid = new Set(W.map((x) => x.parent_id).filter(Boolean)), leaf = (x) => !hasKid.has(x.id);
  const wOf = {}; W.forEach((x) => (wOf[x.work_item_id] ||= []).push(x));
  const endOf = (w) => { const L = wOf[w.id]; return L?.length ? L.map((x) => x.end_date).filter(Boolean).sort().pop() : w.due_date || w.est_due_date; };
  const baseOf = (w) => { const L = (wOf[w.id] || []).filter((x) => x.base_end); return L.length ? L.map((x) => x.base_end).sort().pop() : null; };
  const slipOf = (w) => { const b = baseOf(w), e = endOf(w); return b && e ? dayDiff(b, e) : null; };
  const progOf = (w) => (w.progress_pct != null ? Math.round(w.progress_pct) : null);
  const root = (w) => { let x = w, k = 0; while (x?.parent_id && byId[x.parent_id] && k++ < 20) x = byId[x.parent_id]; return x; };
  const proj = items.filter((w) => w.item_type === 'proje'), reqs = items.filter((w) => w.item_type === 'cr' || w.item_type === 'talep');
  const openP = proj.filter(OPEN), openR = reqs.filter(OPEN);
  const doneIn = (L) => L.filter((w) => w.status === 'tamamlandi' && inP(w.completed_at || wEnd(w)));
  const doneP = doneIn(proj), doneR = doneIn(reqs), newP = proj.filter((w) => inP(wStart(w))), newR = reqs.filter((w) => inP(wStart(w)));
  const waitTxt = (w) => [w.waiting_on && w.waiting_on !== 'yok' ? WAIT[w.waiting_on] : '', w.waiting_party, w.is_blocked ? 'Tıkalı' + (w.blocker_note ? ': ' + w.blocker_note : '') : '', w.next_action].filter(Boolean).join(' · ');
  const waiting = items.filter((w) => OPEN(w) && ((w.waiting_on && !['yok', 'biz'].includes(w.waiting_on)) || w.is_blocked || /beklen/i.test(w.next_action || '')));
  // gecikmeler: dönemde elle yapılan ertelemeler ve yazılan sebepler
  const hP = H.filter((h) => inP(h.changed_at) && h.reason && !/^(Otomatik|Toplu)/i.test(h.reason) && h.new_end && h.old_end && h.new_end > h.old_end);
  const hG = {}; hP.forEach((h) => (hG[h.work_item_id] ||= []).push(h));
  const delays = Object.entries(hG).map(([id, L]) => {
    const w = byId[id], rs = {}; L.filter((h) => !YR_GENERIC.test(h.reason.trim())).forEach((h) => { const k = h.reason.trim(); rs[k] = (rs[k] || 0) + 1; });
    return { w, ev: new Set(L.map((h) => String(h.changed_at).slice(0, 16))).size, tasks: new Set(L.map((h) => h.wbs_id)).size, slip: slipOf(w), reasons: Object.entries(rs).sort((a, b) => b[1] - a[1]).map((x) => x[0]) };
  }).sort((a, b) => (b.slip ?? -999) - (a.slip ?? -999) || b.ev - a.ev);
  const noReason = H.filter((h) => inP(h.changed_at) && !(h.reason || '').trim()).length;
  const lateW = W.filter((x) => leaf(x) && x.end_date && x.end_date < T && Number(x.progress || 0) < 100 && OPEN(byId[x.work_item_id]));
  const lateA = (S.actions || []).filter((a) => !a.is_draft && actLate(a) && (!a.work_item_id || byId[a.work_item_id]));
  const mk = (d, k) => (d.mail_kinds || []).some((x) => k.includes(x));
  const crit = D.filter((d) => mk(d, ['gecikme', 'sorun']) && inP(d.doc_date)).sort((a, b) => (a.doc_date < b.doc_date ? 1 : -1));
  const seen = new Set();
  const decisions = D.filter((d) => mk(d, ['karar', 'onay']) && inP(d.doc_date)).sort((a, b) => (a.doc_date < b.doc_date ? 1 : -1)).filter((d) => { const k = cutS(d.summary || d.title, 80); if (seen.has(k)) return false; seen.add(k); return true; });
  // maliyet
  const cIn = cost.filter((c) => c.phase === 'gerceklesen' && inP(c.cost_date));
  const sumA = (L) => L.reduce((a, c) => a + Number(c.allocated_try || 0), 0);
  const grp = (L, f) => L.reduce((m, x) => ((m[f(x)] ||= []).push(x), m), {});
  const costTot = sumA(cIn);
  const byCat = Object.entries(grp(cIn, (c) => c.category)).map(([k, L]) => ({ label: CCAT[k] || k, v: sumA(L) })).sort((a, b) => b.v - a.v);
  const byPrj = Object.entries(grp(cIn, (c) => root(byId[c.cost_project_id] || byId[c.item_id])?.id || '')).map(([id, L]) => ({ w: byId[id], v: sumA(L) })).filter((x) => x.w).sort((a, b) => b.v - a.v);
  const topItems = Object.values(grp(cIn, (c) => c.source_id + '|' + c.kind)).map((L) => ({ label: L[0].label, cat: CCAT[L[0].category] || L[0].category, w: byId[L[0].item_id], v: sumA(L) })).sort((a, b) => b.v - a.v);
  const yearly = Object.values(grp(cost.filter((c) => c.phase === 'yillik'), (c) => c.source_id + '|' + c.kind)).map((L) => ({ label: L[0].label, w: byId[L[0].item_id], v: sumA(L) })).sort((a, b) => b.v - a.v);
  const yearlyTot = yearly.reduce((a, x) => a + x.v, 0), planned = sumA(cost.filter((c) => c.phase === 'planlanan'));
  const bud = budgets.filter((b) => ccs.some((c) => c.id === b.cost_center_id)), budTot = bud.reduce((a, b) => a + Number(b.amount_try || 0), 0);
  const yCost = sumA(cost.filter((c) => c.phase === 'gerceklesen' && String(c.cost_date || '').startsWith(String(Y))));
  // sözleşmeler
  const ctr = (S.contracts || []).filter((c) => c.status !== 'feshedildi').map((c) => ({ c, end: ctrEnd(c).end })).filter((x) => x.end && daysTo(x.end) <= 365 && daysTo(x.end) >= -30).sort((a, b) => (a.end < b.end ? -1 : 1));
  // riskler
  const risks = (S.risks || []).filter((x) => !x.is_draft && riskOpen(x) && (!x.work_item_id || byId[x.work_item_id]));
  const rl = [4, 3, 2, 1].map((k) => risks.filter((x) => rLvl(x.score)[1] === k).length);
  // önümüzdeki 90 gün
  const H90 = isoD(new Date(t.getTime() + 90 * 864e5));
  const inN = (d) => d && d >= T && d <= H90;
  const next = [
    ...W.filter((x) => x.is_milestone && inN(x.end_date) && OPEN(byId[x.work_item_id]) && Number(x.progress || 0) < 100).map((x) => ({ d: x.end_date, k: 'Kilometre taşı', w: byId[x.work_item_id], t: x.title })),
    ...openP.filter((w) => inN(endOf(w))).map((w) => ({ d: endOf(w), k: 'Proje bitişi', w, t: w.title })),
    ...openR.filter((w) => inN(w.due_date || w.est_due_date)).map((w) => ({ d: w.due_date || w.est_due_date, k: 'Talep bitişi', w, t: w.title })),
    ...(S.contracts || []).filter((c) => c.status !== 'feshedildi').flatMap((c) => [c.notice_date && inN(c.notice_date) ? { d: c.notice_date, k: 'Sözleşme', t: `${c.title}: fesih / yenileme bildirimi son günü` } : null, inN(ctrEnd(c).end) ? { d: ctrEnd(c).end, k: 'Sözleşme', t: `${c.title}: sözleşme bitişi` } : null]).filter(Boolean),
  ].sort((a, b) => (a.d < b.d ? -1 : 1));
  const notStarted = proj.filter((w) => ['planlama', 'yapilacak'].includes(w.status));
  // veri eksikleri
  const gaps = [
    ['Sorumlusu seçilmemiş WBS görevi', W.filter((x) => leaf(x) && !x.owner_id && Number(x.progress || 0) < 100 && OPEN(byId[x.work_item_id])).length, 'Gecikme uyarısı ve kişi bazlı takip çalışmıyor'],
    ['Bütçesi girilmemiş açık proje', openP.filter((w) => !Number(w.budget_try)).length, 'Proje bazında bütçe ile gerçekleşen karşılaştırılamıyor'],
    ['Masraf merkezi yıllık bütçesi (' + Y + ')', bud.length ? 0 : 1, 'Bütçe sapması hesaplanamıyor', bud.length ? 'girildi' : 'girilmemiş'],
    ['Risk kaydı', risks.length ? 0 : 1, 'Risk haritası boş kalıyor', risks.length ? risks.length + ' açık risk' : 'yok'],
    ['Lisans envanteri', lic.length ? 0 : 1, 'Lisans kullanım ve tasarruf analizi yapılamıyor', lic.length ? lic.length + ' lisans' : 'yok'],
    ['Sebep yazılmadan yapılan tarih değişikliği (dönemde)', noReason, 'Gecikmelerin nedeni raporlanamıyor'],
  ].filter((g) => g[1]).map((g) => ({ label: g[0], n: g[3] || nTR(g[1]), why: g[2] }));
  // yönetici özeti: veriden otomatik cümleler
  const hl = [];
  const d1 = delays.find((x) => x.slip > 0) || delays[0];
  if (d1) hl.push(`En büyük gecikme ${d1.w.title}${d1.slip > 0 ? `: ilk plana göre +${d1.slip} gün` : ''}${d1.reasons[0] ? `. Sebep: “${cutS(d1.reasons[0], 90)}”` : ''}.`);
  const soonE = next.filter((n) => n.k === 'Proje bitişi' && dayDiff(T, n.d) <= 14);
  if (soonE.length) hl.push(`Önümüzdeki 2 haftada biten ${soonE.length === 1 ? 'proje' : soonE.length + ' proje'}: ${soonE.slice(0, 3).map((n) => `${n.w.title} (${fD(n.d)})`).join(', ')}.`);
  const live = next.filter((n) => n.k === 'Kilometre taşı' && /canl[ıi]|go.?live/i.test(n.t));
  if (live.length) hl.push(`Canlıya geçişler: ${live.slice(0, 3).map((n) => `${n.w.title} ${fD(n.d)}`).join(', ')}.`);
  if (waiting.length) { const pc = Object.entries(grp(waiting, (w) => w.waiting_party || WAIT[w.waiting_on] || 'Diğer')).sort((a, b) => b[1].length - a[1].length)[0]; hl.push(`${waiting.length} iş dışarıdan yanıt veya karar bekliyor${pc && pc[1].length > 1 ? `; en çok bekletilen taraf: ${pc[0]} (${pc[1].length})` : ''}.`); }
  if (decisions[0]) hl.push(`Son karar (${fD(decisions[0].doc_date)}, ${rc(byId[decisions[0].work_item_id])}): ${cutS(decisions[0].summary || decisions[0].title, 140)}`);
  if (costTot) hl.push(`Dönemde ${moneyS(costTot)} harcama kaydedildi; en büyük kalem ${byCat[0].label.toLowerCase()} (%${pct(byCat[0].v, costTot)}).`);
  if (ctr[0]) hl.push(`${ctr[0].c.title} sözleşmesi ${fD(ctr[0].end)} tarihinde bitiyor (${daysTo(ctr[0].end)} gün kaldı).`);
  if (lateA.length) hl.push(`${lateA.length} aksiyonun tarihi geçti.`);
  // yönetimden beklenenler
  const need = [];
  items.filter((w) => OPEN(w) && w.waiting_on === 'onay').forEach((w) => need.push(`Onay bekleniyor: ${rc(w)} ${w.title}${w.waiting_party ? ' (' + w.waiting_party + ')' : ''}.`));
  items.filter((w) => OPEN(w) && w.is_blocked).forEach((w) => need.push(`Tıkalı iş: ${rc(w)} ${w.title}${w.blocker_note ? ' – ' + cutS(w.blocker_note, 100) : ''}.`));
  const lastCrit = {}; crit.forEach((d) => { if (!lastCrit[d.work_item_id] && OPEN(byId[d.work_item_id])) lastCrit[d.work_item_id] = d; });
  Object.values(lastCrit).slice(0, 3).forEach((d) => need.push(`${byId[d.work_item_id].title} (${rc(byId[d.work_item_id])}): ${cutS(d.summary || d.title, 150)}`));
  Object.entries(grp(waiting.filter((w) => w.waiting_on === 'tedarikci' && w.waiting_party), (w) => w.waiting_party)).slice(0, 2).forEach(([p, L]) => need.push(`Tedarikçiden bekleniyor (${p}): ${L.map((w) => rc(w) + ' ' + cutS(w.title, 50)).join(', ')} – takvim taahhüdü alınması.`));
  ctr.filter((x) => daysTo(x.end) <= 180).forEach((x) => need.push(`${x.c.title} sözleşmesi ${fD(x.end)} tarihinde bitiyor – yenileme / pazarlık sürecinin başlatılması.`));
  risks.filter((x) => rLvl(x.score)[1] === 4).slice(0, 2).forEach((x) => need.push(`Kritik risk: ${x.title}${x.mitigation ? ' – önlem: ' + cutS(x.mitigation, 80) : ''}.`));
  return {
    t, T, r, co: S.co ? coCur()?.name : 'Denge Grubu · Tüm şirketler', Y,
    proj, reqs, openP, openR, doneP, doneR, newP, newR, waiting, waitTxt, delays, noReason, lateW, lateA, crit, decisions,
    costTot, byCat, byPrj, topItems, yearly, yearlyTot, planned, budTot, yCost, ctr, risks, rl, next, notStarted, gaps, hl: hl.slice(0, 6), need: need.slice(0, 7),
    active: openP.filter((w) => ['devam', 'test', 'bekliyor'].includes(w.status)).map((w) => ({ w, p: progOf(w), end: endOf(w), slip: slipOf(w) })).sort((a, b) => (b.slip ?? -999) - (a.slip ?? -999)),
    cycle: (() => { const L = doneR.map((w) => dayDiff(wStart(w), w.completed_at || wEnd(w))).filter((x) => x >= 0); return L.length ? Math.round(L.reduce((a, b) => a + b, 0) / L.length) : null; })(),
    byId, rootOf: root,
  };
}
const slipH = (s) => (s == null ? '<span class="muted">—</span>' : `<b class="${s > 0 ? 'late' : 'ok'}">${s > 0 ? '+' : ''}${s} gün</b>`);
REP_FN.yonetim = async function (box, st, ctx) {
  $('#rx').innerHTML = `<button class="btn" id="ypp">${ico('doc')}PowerPoint İndir</button>`;
  const R = await yonData(st);
  $('#ypp').onclick = async (e) => {
    const b = e.currentTarget, old = b.innerHTML; b.disabled = true; b.innerHTML = '<i class="spin"></i>Hazırlanıyor…';
    try { const { yonetimPptx } = await import('./yonetim.js'); const blob = await yonetimPptx(yonPptData(R)); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `SSGY_Yonetim_Raporu_${R.T}.pptx`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); toast('Yönetim raporu indirildi'); } catch (er) { console.error(er); toast('Sunum hazırlanamadı: ' + trErr(er), true); }
    b.disabled = false; b.innerHTML = old;
  };
  const stC = ['devam', 'test', 'bekliyor', 'yapilacak', 'planlama', 'tamamlandi'].map((k) => ({ label: STATUS[k], v: R.proj.filter((w) => w.status === k).length, color: STATUS_COLOR[k] })).filter((x) => x.v);
  const lnk = (w) => (w ? itemLink(w) : '—');
  box.innerHTML = `${repHead('Yönetim Raporu', `${esc(R.co)} · ${R.r.label}`)}
    <div class="kpis k6">
      ${repKpi('b', 'list', 'Açık Proje', R.openP.length, `<small>${R.openP.filter((w) => w.status === 'devam').length} devam · ${R.notStarted.length} başlamadı</small>`)}
      ${repKpi('g', 'check', 'Dönemde Tamamlanan', R.doneP.length + R.doneR.length, `<small>${R.doneP.length} proje · ${R.doneR.length} talep</small>`)}
      ${repKpi('y', 'cr', 'Açık Talep', R.openR.length, `<small>dönemde ${R.newR.length} yeni talep</small>`)}
      ${repKpi('r', 'clock', 'Yanıt / Karar Bekleyen', R.waiting.length, `<small>${R.lateA.length} aksiyon gecikmede</small>`)}
      ${repKpi('r', 'warn', 'Ertelenen Proje', R.delays.length, `<small>dönemde elle tarih değişikliği</small>`)}
      ${repKpi('b', 'chart', 'Dönem Harcaması', R.costTot ? moneyK(R.costTot) : '—', `<small>${R.yearlyTot ? moneyK(R.yearlyTot) + ' yıllık tekrarlı' : 'gerçekleşen maliyet'}</small>`)}
    </div>
    ${repSec('Yönetici Özeti', R.hl.length ? `<ul class="yul">${R.hl.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '<div class="empty" style="padding:14px">Bu dönem için öne çıkan bir konu yok.</div>', { icon: 'star' })}
    <div class="rgrid">
      ${repSec('Proje Portföyü', hbars(stC), { icon: 'list' })}
      ${repSec('Talepler', `<div class="yst"><div><b>${R.newR.length}</b><small>dönemde açılan</small></div><div><b>${R.doneR.length}</b><small>dönemde kapanan</small></div><div><b>${R.cycle == null ? '—' : R.cycle + ' gün'}</b><small>ortalama çözüm</small></div><div><b>${R.openR.length}</b><small>açık talep</small></div></div>`, { icon: 'cr' })}
    </div>
    ${repSec(`Devam Eden Projeler <span class="cnt">${R.active.length}</span>`, miniTab([['Proje', (x) => lnk(x.w)], ['Sorumlu', (x) => esc(pname(x.w.owner_id))], ['Durum', (x) => tagS(x.w.status)], ['İlerleme', (x) => (x.p == null ? '—' : '%' + x.p), 'r'], ['Plan bitiş', (x) => fD(x.end), 'nw'], ['İlk plana göre', (x) => slipH(x.slip), 'r nw']], R.active, 'Devam eden proje yok.'), { icon: 'list' })}
    ${repSec(`Açık Talepler <span class="cnt">${R.openR.length}</span>`, miniTab([['Talep', lnk], ['Durum', (w) => tagS(w.status)], ['Açık (gün)', (w) => nTR(dayDiff(wStart(w), R.t)), 'r'], ['Bekleme / sonraki adım', (w) => esc(R.waitTxt(w) || '—')]], R.openR.slice().sort((a, b) => (wStart(a) < wStart(b) ? -1 : 1)), 'Açık talep yok.'), { icon: 'cr' })}
    ${repSec(`Gecikme Analizi (tarihçeden) <span class="cnt">${R.delays.length}</span>`, miniTab([['Proje', (x) => lnk(x.w)], ['İlk plana göre', (x) => slipH(x.slip), 'r nw'], ['Erteleme', (x) => x.ev + ' kez', 'r nw'], ['Görev', (x) => x.tasks, 'r'], ['Belirtilen sebep', (x) => (x.reasons.length ? x.reasons.slice(0, 2).map((s) => '“' + esc(cutS(s, 120)) + '”').join('<br>') : '<span class="muted">Sebep yazılmamış</span>')]], R.delays, 'Bu dönemde elle yapılmış erteleme yok.') + (R.noReason ? `<p class="muted yn">Bu dönemde ${R.noReason} tarih değişikliği sebep yazılmadan yapıldı.</p>` : ''), { icon: 'warn' })}
    <div class="rgrid">
      ${repSec(`Bekleme Nedenleri <span class="cnt">${R.waiting.length}</span>`, miniTab([['Kayıt', lnk], ['Neyi / kimi bekliyor', (w) => esc(R.waitTxt(w))]], R.waiting, 'Dışarıdan yanıt bekleyen iş yok.'), { icon: 'clock' })}
      ${repSec(`Gecikme / Sorun Bildiren Yazışmalar <span class="cnt">${R.crit.length}</span>`, R.crit.length ? `<ul class="yul sm">${R.crit.slice(0, 6).map((d) => `<li><b>${fD(d.doc_date)} · ${esc(rc(R.byId[d.work_item_id]))}</b> ${esc(cutS(d.summary || d.title, 180))}</li>`).join('')}</ul>` : '<div class="empty" style="padding:14px">Bu dönemde gecikme veya sorun olarak işaretlenmiş yazışma yok.</div>', { icon: 'mail' })}
    </div>
    ${repSec(`Bu Dönem Alınan Kararlar <span class="cnt">${R.decisions.length}</span>`, miniTab([['Tarih', (d) => fD(d.doc_date), 'nw'], ['Kayıt', (d) => lnk(R.byId[d.work_item_id])], ['Karar', (d) => esc(cutS(d.summary || d.title, 260))]], R.decisions, 'Bu dönemde karar olarak işaretlenmiş yazışma yok.'), { icon: 'check' })}
    <div class="rgrid">
      ${repSec(`Harcama Dağılımı <span class="cnt">${R.costTot ? money(Math.round(R.costTot)) : ''}</span>`, hbars(R.byCat, { money: true, empty: 'Bu dönemde gerçekleşen maliyet yok.' }) + (R.budTot ? meter(R.yCost, R.budTot, `${R.Y} bütçe kullanımı`) : ''), { icon: 'chart' })}
      ${repSec('Proje / Talep Bazında Harcama', hbars(R.byPrj.slice(0, 8).map((x) => ({ label: `${rc(x.w)} ${x.w.title}`, v: x.v, href: `#/kayit/${x.w.item_no}` })), { money: true, empty: 'Bu dönemde gerçekleşen maliyet yok.' }), { icon: 'bldg' })}
    </div>
    ${repSec('Alımlar: En Büyük Kalemler', miniTab([['Kalem', (x) => esc(x.label)], ['Tür', (x) => esc(x.cat)], ['Kayıt', (x) => (x.w ? `<a class="code" href="#/kayit/${x.w.item_no}">${rc(x.w)}</a>` : '—')], ['Tutar', (x) => money(Math.round(x.v)), 'r nw']], R.topItems.slice(0, 10), 'Bu dönemde alım kaydı yok.'), { icon: 'doc' })}
    <div class="rgrid">
      ${repSec('Sözleşmeler: Önümüzdeki 12 Ay', miniTab([['Sözleşme', (x) => `<a href="#/sozlesmeler">${esc(x.c.title)}</a>`], ['Bitiş', (x) => fD(x.end), 'nw'], ['Bildirim', (x) => fD(x.c.notice_date), 'nw'], ['Yıllık tutar', (x) => (x.c.annual_amount ? money(x.c.annual_amount, x.c.currency || 'TRY') : '—'), 'r nw'], ['Kalan', (x) => `<b class="${daysTo(x.end) <= 180 ? 'late' : ''}">${daysTo(x.end)} gün</b>`, 'r nw']], R.ctr, '12 ay içinde biten sözleşme yok.'), { icon: 'doc' })}
      ${repSec(`Yıllık Tekrarlayan Giderler <span class="cnt">${R.yearlyTot ? money(Math.round(R.yearlyTot)) : ''}</span>`, miniTab([['Kalem', (x) => esc(x.label)], ['Kayıt', (x) => (x.w ? `<a class="code" href="#/kayit/${x.w.item_no}">${rc(x.w)}</a>` : '—')], ['Yıllık', (x) => money(Math.round(x.v)), 'r nw']], R.yearly, 'Yıllık tekrarlayan gider kaydı yok.'), { icon: 'clock' })}
    </div>
    ${repSec(`Riskler <span class="cnt">${R.risks.length}</span>`, R.risks.length ? `<div class="yst"><div><b class="late">${R.rl[0]}</b><small>kritik</small></div><div><b>${R.rl[1]}</b><small>yüksek</small></div><div><b>${R.rl[2]}</b><small>orta</small></div><div><b>${R.rl[3]}</b><small>düşük</small></div></div>` + miniTab([['Risk', (x) => esc(x.title)], ['Skor', (x) => rBadge(x.score), 'nw'], ['Sorumlu', (x) => esc(x.owner_id ? pname(x.owner_id) : '—')], ['Önlem', (x) => esc(cutS(x.mitigation || '—', 120))]], R.risks.slice(0, 5)) : '<div class="empty" style="padding:14px">Açık risk kaydı yok.</div>', { icon: 'shield' })}
    ${repSec(`Önümüzdeki 90 Gün <span class="cnt">${R.next.length}</span>`, miniTab([['Tarih', (n) => fD(n.d), 'nw'], ['Tür', (n) => esc(n.k), 'nw'], ['Kayıt', (n) => (n.w ? `<a class="code" href="#/kayit/${n.w.item_no}">${rc(n.w)}</a>` : '—'), 'nw'], ['Açıklama', (n) => esc(n.k === 'Kilometre taşı' ? `${n.t} – ${n.w.title}` : n.t)]], R.next, '90 gün içinde planlı bir tarih yok.') + (R.notStarted.length ? `<p class="muted yn">Başlamayı bekleyen ${R.notStarted.length} proje var: ${R.notStarted.slice(0, 6).map((w) => esc(w.title)).join(', ')}${R.notStarted.length > 6 ? '…' : ''}</p>` : ''), { icon: 'clock' })}
    ${repSec('Yönetimden Beklenen Karar ve Destek', R.need.length ? `<ul class="yul">${R.need.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '<div class="empty" style="padding:14px">Yönetim kararı bekleyen konu yok.</div>', { icon: 'users' })}
    ${R.gaps.length ? repSec('Raporu Güçlendirmek İçin Eksik Bilgiler', miniTab([['Eksik', (g) => esc(g.label)], ['Adet', (g) => esc(g.n), 'r nw'], ['Etkisi', (g) => esc(g.why)]], R.gaps), { icon: 'warn', cls: 'yg' }) : ''}`;
  ctx.xls = () => csvDl('Yönetim Raporu', [['Kayıt No', rc], ['Başlık', (w) => w.title], ['Tür', (w) => TYPES[w.item_type]], ['Durum', (w) => STATUS[w.status]], ['Sorumlu', (w) => pname(w.owner_id)], ['Başlangıç', (w) => fD(w.start_date)], ['Bitiş', (w) => fD(w.due_date || w.est_due_date)], ['İlerleme', (w) => (w.progress_pct != null ? Math.round(w.progress_pct) : '')], ['Bekleme', (w) => R.waitTxt(w)]], [...R.openP, ...R.openR]);
};
// PowerPoint için düz veri (yalnızca metin ve sayılar)
function yonPptData(R) {
  const code = (w) => (w ? rc(w) : '');
  return {
    date: fD(R.T), period: R.r.label, co: R.co,
    kpi: [
      [String(R.openP.length), 'Açık proje', `${R.openP.filter((w) => w.status === 'devam').length} devam · ${R.notStarted.length} başlamadı`, 'n'],
      [String(R.doneP.length + R.doneR.length), 'Dönemde tamamlanan', `${R.doneP.length} proje · ${R.doneR.length} talep`, 'g'],
      [String(R.openR.length), 'Açık talep', `${R.waiting.length} iş yanıt / karar bekliyor`, 'a'],
      [R.costTot ? moneyS(R.costTot) : '—', 'Dönem harcaması', R.yearlyTot ? moneyS(R.yearlyTot) + ' yıllık tekrarlı' : 'gerçekleşen maliyet', 'n'],
    ],
    hl: R.hl,
    status: ['devam', 'test', 'bekliyor', 'yapilacak', 'planlama', 'tamamlandi'].map((k) => [STATUS[k], R.proj.filter((w) => w.status === k).length]).filter((x) => x[1]),
    projN: R.proj.length,
    active: R.active.map((x) => [code(x.w), x.w.title, x.p == null ? '—' : '%' + x.p, fD(x.end), x.slip]),
    req: { n: R.reqs.length, open: R.openR.length, done: R.doneR.length, nw: R.newR.length, cycle: R.cycle, rows: R.openR.map((w) => [code(w), w.title, STATUS[w.status], String(dayDiff(wStart(w), R.t)), R.waitTxt(w) || '—']) },
    delays: R.delays.map((x) => [`${code(x.w)} ${x.w.title}`, x.slip, x.ev + ' kez', String(x.tasks), x.reasons.slice(0, 2).map((s) => '“' + cutS(s, 110) + '”').join('; ') || 'Sebep yazılmamış']),
    noReason: R.noReason,
    waiting: R.waiting.map((w) => [`${code(w)} ${w.title}`, R.waitTxt(w)]),
    crit: R.crit.slice(0, 4).map((d) => `${fD(d.doc_date)} · ${code(R.byId[d.work_item_id])}: ${cutS(d.summary || d.title, 150)}`),
    lateA: R.lateA.length, lateW: R.lateW.length,
    decisions: R.decisions.map((d) => [fD(d.doc_date), code(R.byId[d.work_item_id]), cutS(d.summary || d.title, 240)]),
    costTot: R.costTot, byCat: R.byCat.map((x) => [x.label, Math.round(x.v)]), byPrj: R.byPrj.slice(0, 8).map((x) => [`${code(x.w)} ${x.w.title}`, Math.round(x.v)]),
    topItems: R.topItems.slice(0, 10).map((x) => [x.label, x.cat, code(x.w), Math.round(x.v)]),
    ctr: R.ctr.map((x) => [x.c.title, fD(x.end), fD(x.c.notice_date), x.c.annual_amount ? Number(x.c.annual_amount).toLocaleString('tr-TR') + ' ' + (x.c.currency || 'TRY') : '—', daysTo(x.end)]),
    yearly: R.yearly.map((x) => [x.label, x.w ? `${code(x.w)} ${x.w.title}` : '', Math.round(x.v)]), yearlyTot: Math.round(R.yearlyTot),
    risks: { lv: R.rl, rows: R.risks.slice(0, 6).map((x) => [x.title, `${x.score} · ${rLvl(x.score)[0]}`, x.owner_id ? pname(x.owner_id) : '—', cutS(x.mitigation || '—', 90)]) },
    next: R.next.map((n) => [fD(n.d), n.k, n.w ? code(n.w) : '—', n.k === 'Kilometre taşı' ? `${n.t} – ${n.w.title}` : n.t]),
    notStarted: R.notStarted.map((w) => w.title),
    need: R.need,
    gaps: R.gaps.map((g) => [g.label, g.n, g.why]),
  };
}

// ---------------------------------------------------------------- IT FATURA KONTROLÜ (ITaaS)
const ITF_TABS = { ozet: ['chart', 'Özet', 'Dönem Özeti'], kontrol: ['shield', 'Kontroller'], aylik: ['clock', 'Aylık', 'Aylık Karşılaştırma'], fiyat: ['money', 'Fiyatlar', 'Birim Fiyatlar'], dagilim: ['folder', 'Dağılım', 'Masraf Yeri Dağılımı'], yonlendir: ['right', 'Yönlendirme', 'Yönlendirme Kuralları (otomatik dağılım sonrası)'], bilet: ['cr', 'Biletler', 'İş Gücü ve 3. Parti Biletleri'], butce: ['chart', 'Bütçe', 'Bütçe Tahmini'], hizmet: ['gear', 'Katalog', 'Hizmet Kataloğu'] };
const ITF_BASIS = { kisi: 'Kullanıcı listesi', calisan: 'Çalışan listesi (HR)', cihaz: 'Kullanıcı cihazı listesi', kira: 'Kiralık cihaz listesi', isgucu: 'İş gücü biletleri', ucuncu: '3. parti biletleri', dogrudan: 'Doğrudan (masraf yeri seçilir)', diger: 'Diğer (masraf yeri seçilir)' };
const ITF_LISTS = { AD: 'Kullanıcı Hizmetleri (AD)', FI: 'FI', MM: 'MM', EWM: 'EWM', PM: 'PM', RE: 'RE', SD: 'SD', TM: 'TM', HR: 'HR (çalışan)', GIS: 'GIS', KYS: 'KYS (Sözleşme Takip)', EIS: 'EIS (Entegre İletişim)', CIHAZ: 'Kullanıcı cihazları', KIRA: 'Kiralık cihazlar' };
const ITF_MOD = ['EIS', 'GIS', 'KYS', 'PM', 'SD', 'TM', 'MM', 'FI', 'HR', 'RE', 'EWM'];
const ITF_STATUS = { taslak: 'Taslak', kontrol: 'Kontrolde', onaylandi: 'Onaylandı' };
const ITF_FT = { fatura: 'Fatura eki (hizmet listesi)', liste: 'Kullanıcı listeleri (Dump)', referans: 'Referans liste (masraf yerleri)', cihaz: 'Kullanıcı cihaz listesi', kira: 'Kiralık cihaz listesi', ik: 'İK personel listesi', yok: '— Aktarılmayacak' };
const MON_TR = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const perL = (d) => { const x = dt(d); return x ? `${MON_TR[x.getMonth()]} ${x.getFullYear()}` : '—'; };
const perSh = (d) => { const x = dt(d); return x ? `${MON_TR[x.getMonth()].slice(0, 3)} ${String(x.getFullYear()).slice(2)}` : '—'; };
const nrm = (s) => String(s ?? '').toLocaleLowerCase('tr').replace(/ı/g, 'i').replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ş/g, 's').replace(/ö/g, 'o').replace(/ç/g, 'c').normalize('NFD').replace(/[^a-z0-9]/g, '');
const sicilN = (v) => (v == null || v === '' ? '' : typeof v === 'number' ? String(Math.round(v)) : String(v).trim().replace(/\.0+$/, ''));
const numX = (v) => { if (v == null || v === '') return null; if (typeof v === 'number') return v; const s = String(v).trim(); const n = Number(/,/.test(s) ? s.replace(/\./g, '').replace(',', '.') : s); return isNaN(n) ? null : n; };
const strX = (v) => (v == null || v === '' || v === '-' ? null : String(v).trim() || null);
const r2 = (v) => Math.round(Number(v || 0) * 100) / 100;
const findHdr = (rows, keys, max = 15) => { for (let i = 0; i < Math.min(rows.length, max); i++) { const h = (rows[i] || []).map(nrm); if (keys.every((k) => h.some((x) => x.includes(k)))) return i; } return -1; };
const colOf = (h, ...ks) => { for (const k of ks) { const i = h.findIndex((x) => (k instanceof RegExp ? k.test(x) : x.includes(k))); if (i >= 0) return i; } return -1; };
const keyOf = (k) => { const s = sicilN(k); if (s.includes('@')) return { sicil: null, email: s.toLowerCase() }; if (/^\d+$/.test(s)) return { sicil: s, email: null }; return { sicil: null, email: null }; };
const nameMail = (v) => { const s = strX(v) || ''; const m = s.match(/^(.*?)\s*\(([^)]+@[^)]+)\)\s*$/); return m ? { name: m[1].trim(), email: m[2].trim().toLowerCase() } : { name: s || null, email: null }; };

// ---- dosya türü tespiti
function itfDetect(fname, sheets) {
  if (sheets.some((s) => nrm(s.name).includes('hizmetlistesi'))) return 'fatura';
  const ad = sheets.find((s) => nrm(s.name) === 'ad');
  if (ad) return (ad.rows[0] || []).map(nrm).some((x) => x.includes('masrafyeri')) ? 'referans' : 'liste';
  for (const s of sheets) { const hi = findHdr(s.rows, ['serino', 'hizmetadi']); if (hi >= 0) { const h = s.rows[hi].map(nrm); return h.some((x) => x.includes('zimmet') || x.includes('cagri')) || /kiral/i.test(fname) ? 'kira' : 'cihaz'; } }
  if (sheets.some((s) => ITF_MOD.includes(String(s.name).trim().toUpperCase()))) return 'liste';
  for (const s of sheets) if (findHdr(s.rows, ['sicil']) >= 0) return 'ik';
  return 'yok';
}

// ---- ayrıştırıcılar
function itfClassify(l) {
  const g = nrm(l.group), n = nrm(l.name), u = nrm(l.unit);
  if (/3\.?\s*parti/i.test(l.name)) return ['ucuncu', null];
  if (g.includes('isgucu') || n.startsWith('isgucu')) return ['isgucu', null];
  if (g.includes('kiralama')) return ['kira', 'KIRA'];
  if (g.includes('kullanicicihaz')) return ['cihaz', 'CIHAZ'];
  if (g.includes('kullanicihizmet')) return ['kisi', 'AD'];
  if (g.includes('dogrudan')) return ['dogrudan', null];
  if (u.includes('calisan')) return ['calisan', 'HR'];
  const m = String(l.name).match(/\(([A-Z]{2,4})\b/);
  if (m && ['FI', 'MM', 'EWM', 'PM', 'RE', 'SD', 'TM', 'HR'].includes(m[1])) return ['kisi', m[1]];
  if (/\bgis\b/i.test(l.name)) return ['kisi', 'GIS'];
  if (n.includes('sozlesmeveprotokol')) return ['kisi', 'KYS'];
  if (n.includes('entegreiletisim')) return ['kisi', 'EIS'];
  return ['diger', null];
}
function itfParseFatura(sheets) {
  const s = sheets.find((x) => nrm(x.name).includes('hizmetlistesi'));
  const hi = findHdr(s.rows, ['sno', 'hizmetadi']); if (hi < 0) throw new Error('Hizmet listesinde başlık satırı bulunamadı (S.No / Hizmet Adı).');
  const h = s.rows[hi].map(nrm);
  const c = { sno: colOf(h, /^sno$/), name: colOf(h, 'hizmetadi'), unit: colOf(h, /^birim$/), price: colOf(h, /^birimfiyat/), disc: colOf(h, /^indirimtl/, /^indirim$/), net: colOf(h, 'indirimlibirimfiyat'), owner: colOf(h, 'metriksorumlu'), grp: colOf(h, 'hizmetgrubu'), out: colOf(h, 'plansizkesinti'), sla: colOf(h, /^sla$/) };
  const kl = h.map((x, i) => [x, i]).filter(([x]) => x.includes('kizilay') || x.includes('lojistik')).map((x) => x[1]);
  c.qty = kl.length >= 2 ? kl[0] : c.sla + 1; c.amt = kl.length >= 2 ? kl[1] : c.sla + 2;
  const lines = []; let total = null;
  for (const r of s.rows.slice(hi + 1)) {
    const name = strX(r[c.name]);
    if (!name) { if (numX(r[c.amt]) != null && lines.length) total = numX(r[c.amt]); continue; }
    const l = { sno: numX(r[c.sno]) != null ? Math.round(numX(r[c.sno])) : null, name, unit: strX(r[c.unit]), unit_price: numX(r[c.price]), discount: numX(r[c.disc]) || 0, net_price: numX(r[c.net]), metric_owner: strX(r[c.owner]), group: strX(r[c.grp]), outage_min: numX(r[c.out]), sla: numX(r[c.sla]), qty: numX(r[c.qty]) || 0, amount: r2(numX(r[c.amt])) };
    if (l.net_price == null) l.net_price = l.unit_price;
    lines.push(l);
  }
  const tickets = [];
  const lab = sheets.find((x) => nrm(x.name).includes('isgucu'));
  if (lab) {
    const i = findHdr(lab.rows, ['talepno']);
    if (i >= 0) { const hh = lab.rows[i].map(nrm); const k = { no: colOf(hh, 'talepno'), t: colOf(hh, 'talepadi'), u: colOf(hh, /^birim$/), qr: colOf(hh, 'uzaktan'), qo: colOf(hh, 'yerinde'), a: colOf(hh, 'toplam') };
      for (const r of lab.rows.slice(i + 1)) { const no = strX(r[k.no]); const a = numX(r[k.a]); if (!no || !a) continue; const q = (numX(r[k.qr]) || 0) + (numX(r[k.qo]) || 0);
        tickets.push({ kind: 'isgucu', ticket_no: no, title: strX(r[k.t]), unit: strX(r[k.u]), qty_remote: numX(r[k.qr]), qty_onsite: numX(r[k.qo]), qty: r2(q), unit_price: q ? r2(a / q) : null, amount: r2(a) }); } }
  }
  const tp = sheets.find((x) => nrm(x.name).includes('3parti'));
  if (tp) {
    const i = findHdr(tp.rows, ['talepno']);
    if (i >= 0) { const hh = tp.rows[i].map(nrm); const k = { no: colOf(hh, 'talepno'), t: colOf(hh, /^talep.*adi/, 'isinadi'), s: colOf(hh, 'tedarikci'), p: colOf(hh, /^birimfiyati/), q: colOf(hh, /^adet/), a: colOf(hh, 'toplamfiyat') };
      for (const r of tp.rows.slice(i + 1)) { const no = strX(r[k.no]); const a = numX(r[k.a]); if (!no || !a) continue;
        tickets.push({ kind: 'ucuncu', ticket_no: no, title: strX(r[k.t]), supplier: strX(r[k.s]), unit: 'Adet', qty: numX(r[k.q]), unit_price: numX(r[k.p]), amount: r2(a) }); } }
  }
  if (total == null) total = r2(lines.reduce((a, l) => a + l.amount, 0));
  return { lines, tickets, total };
}
function itfParseListe(sheets) {
  const out = [], codes = [];
  for (const s of sheets) {
    const code = String(s.name).trim().toUpperCase();
    if (!(code === 'AD' || ITF_MOD.includes(code))) continue;
    const hi = findHdr(s.rows, ['sicil']); if (hi < 0) continue;
    const h = s.rows[hi].map(nrm);
    const c = { k: colOf(h, 'sicil'), n: colOf(h, 'metrikicerigi', 'adsoyad'), m: colOf(h, 'emailaddress', 'mail'), d: colOf(h, 'department', 'departman'), o: colOf(h, /^office$/), co: colOf(h, /^company$/) };
    let n = 0;
    for (const r of s.rows.slice(hi + 1)) {
      const raw = sicilN(r[c.k]); if (!raw) continue;
      const k = keyOf(raw); const em = c.m >= 0 ? strX(r[c.m])?.toLowerCase() : null;
      out.push({ list_code: code, raw_key: raw, sicil: k.sicil, email: k.email || em || null, name: strX(r[c.n]), department: c.d >= 0 ? strX(r[c.d]) : null, info: c.o >= 0 || c.co >= 0 ? { ofis: strX(r[c.o]), sirket: strX(r[c.co]) } : null });
      n++;
    }
    if (n) codes.push(code);
  }
  return { rows: out, codes };
}
function itfParseRef(sheets) {
  const s = sheets.find((x) => nrm(x.name) === 'ad' && findHdr(x.rows, ['masrafyeri']) >= 0) || sheets.find((x) => findHdr(x.rows, ['sicil', 'masrafyeri']) >= 0);
  if (!s) throw new Error('Referans listede “Sicil” ve “Masraf Yeri” sütunları bulunamadı.');
  const hi = findHdr(s.rows, ['sicil', 'masrafyeri']); const raw = s.rows[hi]; const h = raw.map(nrm);
  const c = { k: colOf(h, 'sicil'), n: colOf(h, 'metrikicerigi', 'adsoyad', 'isim'), m: colOf(h, 'emailaddress', 'mail'), d: colOf(h, /^department/, 'departman'), o: colOf(h, /^office$/, 'ofis'), co: colOf(h, /^company$/, 'sirket'), mm: colOf(h, 'malimerkez'), my: colOf(h, 'masrafyeri'), km: colOf(h, 'karmerkez'), pj: colOf(h, 'projenumara', 'projekodu', 'pyi'), dr: colOf(h, 'direktorluk') };
  const flagCols = raw.map((x, i) => [String(x ?? '').trim().toUpperCase(), i]).filter(([x]) => ITF_MOD.includes(x));
  const seen = new Set(); const rows = []; let dup = 0;
  for (const r of s.rows.slice(hi + 1)) {
    const sic = sicilN(r[c.k]); if (!sic) continue;
    if (seen.has(sic)) { dup++; continue; } seen.add(sic);
    rows.push({ sicil: sic, name: strX(r[c.n]), email: strX(r[c.m])?.toLowerCase() || null, department: strX(r[c.d]), office: strX(r[c.o]), company: strX(r[c.co]), fin_center: strX(r[c.mm]), cost_center_code: sicilN(r[c.my]) || null, profit_center: strX(r[c.km]), project_code: sicilN(r[c.pj]) || null, directorate: strX(r[c.dr]), flags: flagCols.filter(([, i]) => Number(r[i]) === 1).map(([x]) => x) });
  }
  return { rows, dup };
}
function itfParseDevices(sheets, kind) {
  const s = sheets.find((x) => findHdr(x.rows, ['serino', 'hizmetadi']) >= 0);
  const hi = findHdr(s.rows, ['serino', 'hizmetadi']); const h = s.rows[hi].map(nrm);
  const c = { svc: colOf(h, 'hizmetadi'), tur: colOf(h, 'cihazturu'), mk: colOf(h, 'markasi', 'marka'), md: colOf(h, 'modeli', 'model'), sn: colOf(h, 'serino'), ow: colOf(h, 'sahibi'), nm: colOf(h, 'adisoyadi', 'adsoyad'), sc: colOf(h, 'sicil'), dp: colOf(h, 'departman'), lc: colOf(h, 'lokasyon'), ct: colOf(h, 'sehri', 'sehir'), zt: colOf(h, 'zimmet'), cg: colOf(h, 'cagri') };
  const g = (r, i) => (i >= 0 ? strX(r[i]) : null);
  const rows = [];
  for (const r of s.rows.slice(hi + 1)) {
    const svc = g(r, c.svc); if (!svc) continue;
    const nm = nameMail(r[c.nm]); const sic = sicilN(r[c.sc]) || null; const sn = g(r, c.sn);
    const zt = c.zt >= 0 ? xlDate(r[c.zt]) : null;
    rows.push({ list_code: kind === 'kira' ? 'KIRA' : 'CIHAZ', raw_key: sic || nm.email || sn || '?', sicil: sic && /^\d+$/.test(sic) ? sic : null, email: nm.email, name: nm.name, department: g(r, c.dp), _svc: svc,
      info: { hizmet: svc, tur: g(r, c.tur), marka: g(r, c.mk), model: g(r, c.md), seri: sn, sahibi: g(r, c.ow), lokasyon: g(r, c.lc), sehir: g(r, c.ct), zimmet: zt ? isoD(zt) : null, cagri: g(r, c.cg) } });
  }
  return { rows };
}
function itfParseIK(sheets) {
  const s = sheets.find((x) => findHdr(x.rows, ['sicil']) >= 0);
  const hi = findHdr(s.rows, ['sicil']); const h = s.rows[hi].map(nrm);
  const c = { k: colOf(h, 'sicil'), n: colOf(h, 'adsoyad', 'adisoyadi', 'isimsoyisim', 'personeladi', /^isim$/, 'metrikicerigi'), a: colOf(h, /^ad$/, /^adi$/), sa: colOf(h, /^soyad/), d: colOf(h, 'departman', 'direktorluk', 'mudurluk', 'bolum', 'birim'), t: colOf(h, 'unvan', 'pozisyon', 'gorev'), st: colOf(h, 'durum', 'statu'), x: colOf(h, 'cikis', 'ayrilis', 'istenayr') };
  const seen = new Set(); const rows = [];
  for (const r of s.rows.slice(hi + 1)) {
    const sic = sicilN(r[c.k]); if (!sic || seen.has(sic)) continue; seen.add(sic);
    const nm = c.n >= 0 ? strX(r[c.n]) : [strX(r[c.a]), strX(r[c.sa])].filter(Boolean).join(' ') || null;
    const x = c.x >= 0 ? xlDate(r[c.x]) : null;
    rows.push({ sicil: sic, name: nm, department: c.d >= 0 ? strX(r[c.d]) : null, title: c.t >= 0 ? strX(r[c.t]) : null, status: c.st >= 0 ? strX(r[c.st]) : null, exit_date: x ? isoD(x) : null });
  }
  return { rows };
}

// ---- veri erişimi
async function itfAll(table, sel, f) {
  const N = 1000, view = table.startsWith('itf_alloc');
  const page = (from, cnt) => {
    let q = f(sb.from(table).select(sel, cnt ? { count: 'exact' } : undefined));
    for (const c of view ? ['period_id', 'service_id', 'cost_center_id', 'cost_project_id', 'linked', ...(table === 'itf_alloc_dist' ? ['dist_from_cc_id'] : [])] : ['id']) q = q.order(c, { nullsFirst: true });
    return q.range(from, from + N - 1);
  };
  // ilk sayfa toplam satır sayısını da getirir; kalan sayfalar sırayla değil aynı anda çekilir
  const first = await page(0, !view); if (first.error) throw first.error;
  const out = [...first.data];
  if (first.data.length < N) return out;
  if (view || first.count == null) {
    for (let from = N; ; from += N) { const { data, error } = await page(from); if (error) throw error; out.push(...data); if (data.length < N) break; }
    return out;
  }
  const rest = [];
  for (let from = N; from < first.count; from += N) rest.push(page(from));
  for (const r of await Promise.all(rest)) { if (r.error) throw r.error; out.push(...r.data); }
  return out;
}
async function itfIns(table, rows) { for (let i = 0; i < rows.length; i += 500) { const { error } = await sb.from(table).insert(rows.slice(i, i + 500)); if (error) throw error; } }
async function itfPeriods() { const { data, error } = await sb.from('itf_periods').select('*').order('period', { ascending: false }); if (error) throw error; return (S.itfPer = data || []); }
async function itfServices() { const { data, error } = await sb.from('itf_services').select('*').order('sno', { nullsFirst: false }); if (error) throw error; S.itfSvc = data || []; S.itfSvcMap = Object.fromEntries(S.itfSvc.map((s) => [s.id, s])); return S.itfSvc; }
const itfCache = new Map();
async function itfLoad(pid, parts = ['lines', 'people', 'usage', 'hr', 'tickets']) {
  const key = pid + ':' + parts.join(',');
  if (itfCache.has(key)) return itfCache.get(key);
  const by = (q) => q.eq('period_id', pid);
  const T = { lines: () => itfAll('itf_lines', '*', by), people: () => itfAll('itf_people', '*', by), usage: () => itfAll('itf_usage', '*', by), hr: () => itfAll('itf_hr', '*', by), tickets: () => itfAll('itf_tickets', '*', by) };
  const vals = await Promise.all(parts.map((p) => T[p]()));
  const d = Object.fromEntries(parts.map((p, i) => [p, vals[i]]));
  itfCache.set(key, d); return d;
}
const itfSvcOfLine = (l) => S.itfSvcMap?.[l.service_id] || {};
const itfDevMatch = (svcs, name) => { const n = nrm(name); return svcs.find((s) => nrm(s.name) === n) || svcs.find((s) => nrm(s.name).startsWith(n) || n.startsWith(nrm(s.name))); };

// ---- içe aktarma
async function itfImport(periodISO, files, log) {
  let { data: per } = await sb.from('itf_periods').select('*').eq('period', periodISO).maybeSingle();
  if (per?.status === 'onaylandi') throw new Error(`${perL(periodISO)} dönemi onaylanmış; önce durumunu “Kontrolde” yapın.`);
  if (!per) { const r = await sb.from('itf_periods').insert({ period: periodISO }).select('*').single(); if (r.error) throw r.error; per = r.data; log(`${perL(periodISO)} dönemi oluşturuldu.`); }
  const pid = per.id; const meta = { ...(per.files || {}) }; const res = {};
  await itfServices();
  const stamp = (t, f, n) => (meta[t] = { name: f.name, at: new Date().toISOString(), n });
  for (const f of files.filter((x) => x.type === 'fatura')) {
    const p = itfParseFatura(f.sheets);
    const ids = [];
    for (const l of p.lines) {
      let s = l.sno != null ? S.itfSvc.find((x) => x.sno === l.sno) : S.itfSvc.find((x) => x.sno == null && x.name.toLocaleLowerCase('tr') === l.name.toLocaleLowerCase('tr'));
      const base = { name: l.name, unit: l.unit, service_group: l.group, metric_owner: l.metric_owner };
      if (!s) { const [basis, list_code] = itfClassify(l); const r = await sb.from('itf_services').insert({ ...base, sno: l.sno, basis, list_code }).select('*').single(); if (r.error) throw r.error; s = r.data; S.itfSvc.push(s); }
      else if (s.name !== l.name || s.unit !== l.unit || s.service_group !== l.group || s.metric_owner !== l.metric_owner) { const r = await sb.from('itf_services').update(base).eq('id', s.id).select('*').single(); if (r.error) throw r.error; Object.assign(s, r.data); }
      ids.push(s.id);
    }
    const old = await itfAll('itf_lines', 'service_id,cost_center_id', (q) => q.eq('period_id', pid));
    const keepCc = Object.fromEntries(old.filter((x) => x.cost_center_id).map((x) => [x.service_id, x.cost_center_id]));
    let e = (await sb.from('itf_lines').delete().eq('period_id', pid)).error; if (e) throw e;
    const seen = new Set(); const rows = [];
    p.lines.forEach((l, i) => { if (seen.has(ids[i])) return; seen.add(ids[i]); rows.push({ period_id: pid, service_id: ids[i], unit_price: l.unit_price, discount: l.discount, net_price: l.net_price, qty: l.qty, amount: l.amount, outage_min: l.outage_min, sla: l.sla, cost_center_id: keepCc[ids[i]] || null }); });
    await itfIns('itf_lines', rows);
    const oldT = await itfAll('itf_tickets', 'kind,ticket_no,work_item_id,cost_center_id,note,auto_created', (q) => q.eq('period_id', pid));
    const tk = (t) => t.kind + '|' + String(t.ticket_no || '').trim().toUpperCase();
    const keepT = Object.fromEntries(oldT.map((t) => [tk(t), t]));
    e = (await sb.from('itf_tickets').delete().eq('period_id', pid)).error; if (e) throw e;
    await itfIns('itf_tickets', p.tickets.map((t) => { const o = keepT[tk(t)] || {}; return { ...t, period_id: pid, work_item_id: o.work_item_id || null, cost_center_id: o.cost_center_id || null, note: o.note || null, auto_created: !!o.auto_created }; }));
    await sb.from('itf_periods').update({ invoice_total: p.total }).eq('id', pid);
    stamp('fatura', f, rows.length); res.fatura = true;
    log(`Fatura: ${rows.length} hizmet satırı, ${p.tickets.length} bilet, toplam ${money(p.total)}.`);
  }
  for (const f of files.filter((x) => x.type === 'liste')) {
    const p = itfParseListe(f.sheets); if (!p.rows.length) { log(`${f.name}: kullanıcı listesi bulunamadı.`); continue; }
    const e = (await sb.from('itf_usage').delete().eq('period_id', pid).in('list_code', p.codes)).error; if (e) throw e;
    await itfIns('itf_usage', p.rows.map((r) => ({ ...r, period_id: pid })));
    stamp('liste', f, p.rows.length); log(`Kullanıcı listeleri: ${p.codes.join(', ')} · ${nTR(p.rows.length)} satır.`);
  }
  for (const f of files.filter((x) => x.type === 'cihaz' || x.type === 'kira')) {
    const p = itfParseDevices(f.sheets, f.type); const code = f.type === 'kira' ? 'KIRA' : 'CIHAZ';
    const svcs = S.itfSvc.filter((s) => s.list_code === code);
    let miss = 0;
    const rows = p.rows.map(({ _svc, ...r }) => { const s = itfDevMatch(svcs, _svc); if (!s) miss++; return { ...r, period_id: pid, service_id: s?.id || null }; });
    const e = (await sb.from('itf_usage').delete().eq('period_id', pid).eq('list_code', code)).error; if (e) throw e;
    await itfIns('itf_usage', rows);
    stamp(f.type, f, rows.length); log(`${ITF_FT[f.type]}: ${rows.length} cihaz${miss ? ` (${miss} cihazın hizmeti katalogda eşleşmedi — önce fatura ekini yükleyin)` : ''}.`);
  }
  for (const f of files.filter((x) => x.type === 'referans')) {
    const p = itfParseRef(f.sheets);
    const e = (await sb.from('itf_people').delete().eq('period_id', pid)).error; if (e) throw e;
    await itfIns('itf_people', p.rows.map((r) => ({ ...r, period_id: pid })));
    stamp('referans', f, p.rows.length); log(`Referans liste: ${nTR(p.rows.length)} kişi${p.dup ? ` (${p.dup} tekrar eden sicil atlandı)` : ''}.`);
  }
  for (const f of files.filter((x) => x.type === 'ik')) {
    const p = itfParseIK(f.sheets);
    const e = (await sb.from('itf_hr').delete().eq('period_id', pid)).error; if (e) throw e;
    await itfIns('itf_hr', p.rows.map((r) => ({ ...r, period_id: pid })));
    stamp('ik', f, p.rows.length); log(`İK listesi: ${nTR(p.rows.length)} personel.`);
  }
  await sb.from('itf_periods').update({ files: meta }).eq('id', pid);
  const { count } = await sb.from('itf_people').select('id', { count: 'exact', head: true }).eq('period_id', pid);
  if (!count) {
    const { data: prev } = await sb.from('itf_periods').select('id,period').lt('period', periodISO).order('period', { ascending: false });
    for (const pp of prev || []) { const { count: c2 } = await sb.from('itf_people').select('id', { count: 'exact', head: true }).eq('period_id', pp.id); if (c2) { const r = await sb.rpc('itf_copy_people', { p_from: pp.id, p_to: pid }); if (!r.error) log(`Bu dönem için referans liste yüklenmediği için ${perL(pp.period)} referansı kopyalandı (${nTR(r.data)} kişi).`); break; } }
  }
  const rv = await sb.rpc('itf_resolve', { p_period: pid }); if (rv.error) throw rv.error;
  if (res.fatura) { const sy = await sb.rpc('itf_sync_labor', { p_period: pid }); if (sy.error) throw sy.error; if (sy.data.linked || sy.data.created) log(`Biletler (iş gücü + 3. parti): ${sy.data.linked} bilet mevcut talebe bağlandı, ${sy.data.created} yeni talep + görev açıldı.`); }
  itfCache.clear();
  return pid;
}

function itfUpload(after, defPeriod) {
  let files = [];
  const guessP = (n) => { const m = String(n).match(/(20\d\d)[_\-. ]?(\d\d)/); return m && +m[2] >= 1 && +m[2] <= 12 ? `${m[1]}-${m[2]}` : null; };
  const lastM = () => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
  const { f, close } = modal(`${mHead('upload', 'IT Faturası Dosyaları Yükle')}
    <div class="cb">
      <div class="grid2"><div class="fld"><label>Fatura Dönemi *</label><input type="month" name="per" required value="${esc(defPeriod || lastM())}"></div>
      <div class="fld"><label>&nbsp;</label><small class="muted">Aynı türde dosya tekrar yüklenirse o dönemin eski verisinin yerine geçer.</small></div></div>
      <div class="dzone" id="iz">${ico('upload')}<b>Excel dosyalarını buraya sürükleyin</b><small>ya da <a id="ipick">bilgisayardan seçin</a> · fatura eki, kullanıcı listeleri (Dump), referans liste, cihaz ve kiralık cihaz tabloları, İK listesi</small></div>
      <div class="uplist" id="il"></div>
      <div class="ilog" id="ilog"></div>
    </div>
    <div class="form-actions"><button type="button" class="btn o" data-close>Kapat</button><button class="btn" type="submit" id="igo" disabled>${ico('check')}İçe Aktar</button></div>`, 760);
  const draw = () => {
    $('#il', f).innerHTML = files.map((x, i) => `<div class="upr"><span class="dic">${ico('doc')}</span><div class="upf"><b>${esc(x.name)}</b><small>${x.err ? `<span class="dn">${esc(x.err)}</span>` : `${x.sheets.length} sayfa`}</small></div>
      ${x.err ? '' : `<select data-i="${i}">${opts(ITF_FT, x.type)}</select>`}<a class="btn o sm" data-rm="${i}">${ico('x')}</a></div>`).join('');
    $$('select[data-i]', f).forEach((s) => (s.onchange = () => (files[+s.dataset.i].type = s.value)));
    $$('[data-rm]', f).forEach((b) => (b.onclick = () => { files.splice(+b.dataset.rm, 1); draw(); }));
    $('#igo', f).disabled = !files.some((x) => !x.err && x.type !== 'yok');
  };
  const add = async (list) => {
    for (const file of list) {
      const x = { name: file.name, sheets: [], type: 'yok' }; files.push(x); draw();
      try { if (!/\.xlsx$|\.xlsm$/i.test(file.name)) throw new Error('Yalnız .xlsx dosyaları okunabilir.'); x.sheets = await readXlsx(await file.arrayBuffer()); x.type = itfDetect(file.name, x.sheets); const g = guessP(file.name); if (g && !f.per.dataset.touched) f.per.value = g; }
      catch (e) { x.err = e.message; }
      draw();
    }
  };
  f.per.onchange = () => (f.per.dataset.touched = '1');
  $('#ipick', f).onclick = () => pickFiles(add);
  dropZone($('#iz', f), add);
  f.onsubmit = async (e) => {
    e.preventDefault();
    const b = $('#igo', f); b.disabled = true; b.textContent = 'Aktarılıyor…';
    const lg = $('#ilog', f); const log = (m) => (lg.innerHTML += `<div>${ico('check')}${esc(m)}</div>`);
    try {
      const order = ['fatura', 'referans', 'liste', 'cihaz', 'kira', 'ik'];
      const sel = files.filter((x) => !x.err && x.type !== 'yok').sort((a, z) => order.indexOf(a.type) - order.indexOf(z.type));
      const pid = await itfImport(f.per.value + '-01', sel, log);
      log('Aktarım tamamlandı.');
      toast('Dosyalar içe aktarıldı.');
      b.textContent = 'Tamam'; b.disabled = false; b.type = 'button'; b.onclick = () => { close(); after && after(pid); };
    } catch (err) { console.error(err); lg.innerHTML += `<div class="dn">${esc(trErr(err))}</div>`; b.disabled = false; b.innerHTML = `${ico('check')}Tekrar Dene`; }
  };
}

// ---- ekran
const dlt = (a, b, o = {}) => {
  if (a == null || b == null) return '<span class="muted">—</span>';
  const d = Number(a) - Number(b); if (Math.abs(d) < 0.005) return o.eq === false ? '' : '<span class="muted">=</span>';
  const p = Number(b) ? (d / Number(b)) * 100 : null, up = d > 0;
  return `<span class="${up ? 'dn' : 'up'}">${up ? '▲' : '▼'} ${o.money ? money(Math.abs(Math.round(d))) : nTR(Math.abs(d), 2)}${p != null && o.pct !== false ? ` <small>(%${nTR(Math.abs(p), 1)})</small>` : ''}</span>`;
};
const itfUnit = (u, P) => { const p = P.find((x) => x.sicil === u.sicil); return p?.directorate || (p?.cost_center_id ? ccById(p.cost_center_id)?.name : null) || p?.department || u.department || 'Birimi bilinmiyor'; };
const itfKey = (u) => u.sicil || u.email || u.raw_key;
// listelerde anonimleştirilmiş (hash) kimlikleri okunur etiketle göster; CSV'de ham değer kalır
const isHash = (v) => typeof v === 'string' && /^[0-9a-f]{24,64}$/i.test(v.trim());
const hidH = (v) => (isHash(v) ? `<span class="hid" title="Kaynak dosyada anonimleştirilmiş kimlik: ${esc(v)}">${ico('lock')}Kimlik gizli</span>` : esc(v ?? ''));
const itfSev = { r: ['r', 'warn', 'Hata'], y: ['y', 'warn', 'Uyarı'], b: ['b', 'eye', 'Bilgi'] };

function itfChecks(per, d, prevLines) {
  const out = []; const add = (sev, title, desc, cols, rows) => out.push({ sev, title, desc, cols, rows });
  const svc = itfSvcOfLine; const people = d.people, pSet = new Set(people.map((p) => p.sicil));
  const byList = {}; d.usage.forEach((u) => (byList[u.list_code] ||= []).push(u));
  // 1. fatura adedi ↔ liste adedi
  const cnt = [];
  d.lines.forEach((l) => { const s = svc(l); if (!s.list_code || !['kisi', 'calisan', 'cihaz', 'kira'].includes(s.basis)) return;
    const n = (byList[s.list_code] || []).filter((u) => !u.service_id || u.service_id === l.service_id).length;
    if (Number(l.qty) !== n) cnt.push({ s, l, n }); });
  if (cnt.length) add('r', 'Fatura adedi ile liste adedi uyuşmuyor', 'Faturada yazan kullanıcı/cihaz adedi, yüklenen listedeki kişi/cihaz sayısından farklı. Liste yüklenmediyse önce listeyi yükleyin.',
    [['Hizmet', (x) => `${x.s.sno ?? ''} ${x.s.name}`], ['Liste', (x) => ITF_LISTS[x.s.list_code] || x.s.list_code], ['Fatura Adedi', (x) => nTR(x.l.qty, 2), 'r'], ['Liste Adedi', (x) => (x.n ? nTR(x.n) : 'liste yok'), 'r'], ['Fark', (x) => nTR(x.l.qty - x.n, 2), 'r'], ['Fark Tutarı', (x) => money(Math.round((x.l.qty - x.n) * (x.l.net_price || 0))), 'r']], cnt);
  // 2. mükerrer
  const dup = [];
  Object.entries(byList).forEach(([code, us]) => { if (code === 'CIHAZ' || code === 'KIRA') return; const g = {}; us.forEach((u) => (g[itfKey(u)] ||= []).push(u)); Object.values(g).filter((a) => a.length > 1).forEach((a) => dup.push({ code, u: a[0], n: a.length })); });
  if (dup.length) add('r', 'Mükerrer kullanıcı', 'Aynı kişi aynı hizmet listesinde birden fazla kez faturalanmış.', [['Liste', (x) => x.code], ['Sicil / Anahtar', (x) => itfKey(x.u)], ['Ad Soyad', (x) => x.u.name || ''], ['Tekrar', (x) => x.n, 'r']], dup);
  // 3. cihaz
  const dv = [];
  ['CIHAZ', 'KIRA'].forEach((code) => { const us = byList[code] || [];
    const bs = {}; us.forEach((u) => u.info?.seri && (bs[u.info.seri] ||= []).push(u)); Object.entries(bs).filter(([, a]) => a.length > 1).forEach(([sn, a]) => dv.push({ t: 'Aynı seri no birden fazla satırda', code, u: a[0], n: a.length, x: sn }));
    if (code === 'CIHAZ') { const g = {}; us.forEach((u) => (g[(u.sicil || u.email || u.name) + '|' + u.service_id] ||= []).push(u)); Object.values(g).filter((a) => a.length > 1).forEach((a) => dv.push({ t: 'Aynı kişiye aynı hizmetten birden fazla cihaz', code, u: a[0], n: a.length, x: a.map((z) => z.info?.seri).join(', ') })); } });
  if (dv.length) add('r', 'Mükerrer cihaz', 'Aynı cihaz iki kez ya da aynı kişiye aynı türden birden fazla cihaz faturalanmış.', [['Kontrol', (x) => x.t], ['Liste', (x) => ITF_LISTS[x.code]], ['Kişi', (x) => `${x.u.name || ''} ${x.u.sicil ? '(' + x.u.sicil + ')' : ''}`], ['Hizmet', (x) => x.u.info?.hizmet || ''], ['Adet', (x) => x.n, 'r'], ['Seri No', (x) => x.x]], dv);
  const both = {}; (byList.CIHAZ || []).forEach((u) => { const k = u.sicil || u.name; (both[k] ||= new Set()).add(nrm(u.info?.hizmet).includes('masaustu') ? 'm' : 'n'); });
  const bothL = Object.entries(both).filter(([, s]) => s.size > 1).map(([k]) => (byList.CIHAZ || []).find((u) => (u.sicil || u.name) === k));
  if (bothL.length) add('b', 'Hem dizüstü hem masaüstü cihazı olan kullanıcılar', 'Hata olmayabilir; ihtiyaç teyidi için listelenmiştir.', [['Kişi', (u) => u.name || ''], ['Sicil', (u) => u.sicil || ''], ['Departman', (u) => u.department || '']], bothL);
  // 4. referans
  if (!people.length) add('y', 'Referans liste yok', 'Bu dönem için referans (masraf yeri) listesi yüklenmedi; dağılım yapılamaz.', [], []);
  else {
    const miss = {}; d.usage.forEach((u) => { if (u.sicil && pSet.has(u.sicil)) return; const k = itfKey(u); (miss[k] ||= { u, l: new Set() }).l.add(u.list_code); });
    const ml = Object.values(miss);
    if (ml.length) add('r', 'Faturalanan ama referans listede olmayan', 'Bu kişiler/cihazlar referans listede bulunamadı; maliyeti masraf yerine dağıtılamaz (“Dağıtılamayan” olarak görünür).', [['Anahtar', (x) => itfKey(x.u)], ['Ad Soyad', (x) => x.u.name || ''], ['Listeler', (x) => [...x.l].join(', ')], ['Departman', (x) => x.u.department || '']], ml);
    const hasFlags = people.some((p) => p.flags?.length);
    if (hasFlags) {
      const fl = [];
      ITF_MOD.forEach((code) => { const us = byList[code]; if (!us) return; const billed = new Set(us.map((u) => u.sicil).filter(Boolean));
        people.forEach((p) => { const f = p.flags?.includes(code); if (f && !billed.has(p.sicil)) fl.push({ code, p, t: 'Referansta işaretli, faturada yok' }); if (!f && billed.has(p.sicil)) fl.push({ code, p, t: 'Faturada var, referansta işaretli değil' }); }); });
      if (fl.length) add('y', 'Referans işaretleri ile fatura listeleri farklı', 'Referans listedeki modül işaretleri (EIS, FI, HR…) ile faturalanan kişiler karşılaştırıldı.', [['Modül', (x) => x.code], ['Durum', (x) => x.t], ['Sicil', (x) => x.p.sicil], ['Ad Soyad', (x) => x.p.name || ''], ['Departman', (x) => x.p.department || '']], fl);
    }
    if (byList.AD) { const ad = new Set(byList.AD.map(itfKey)); const notAd = people.filter((p) => !ad.has(p.sicil) && !(p.email && ad.has(p.email)));
      if (notAd.length) add('b', 'Referansta olup kullanıcı (AD) listesinde olmayan', 'Bu kişiler bu ay Kullanıcı Hizmetleri faturasında yok (ayrılmış ya da hesabı kapatılmış olabilir).', [['Sicil', (p) => p.sicil], ['Ad Soyad', (p) => p.name || ''], ['Departman', (p) => p.department || ''], ['Ofis', (p) => p.office || '']], notAd); }
    const noCc = people.filter((p) => !p.cost_center_id);
    if (noCc.length) add('y', 'Masraf yeri eşleşmeyen kişiler', 'Referans listede masraf yeri boş ya da sistemdeki masraf yerleriyle eşleşmiyor.', [['Sicil', (p) => p.sicil], ['Ad Soyad', (p) => p.name || ''], ['Departman', (p) => p.department || ''], ['Masraf Yeri (listede)', (p) => p.cost_center_code || 'boş']], noCc);
  }
  // 5. İK
  if (!d.hr.length) add('b', 'İK listesi yüklenmedi', 'Faturalanan kişilerin çalışıp çalışmadığını kontrol etmek için İK personel listesini yükleyin (sicil sütunu yeterli; ad, departman, çıkış tarihi varsa kullanılır).', [], []);
  else {
    const hr = Object.fromEntries(d.hr.map((h) => [h.sicil, h])); const end = new Date(dt(per.period).getFullYear(), dt(per.period).getMonth() + 1, 0);
    const billed = {}; d.usage.forEach((u) => { if (!u.sicil) return; (billed[u.sicil] ||= { u, l: new Set() }).l.add(u.list_code); });
    const notHr = [], left = []; let svc800 = 0;
    Object.values(billed).forEach((x) => { const h = hr[x.u.sicil];
      if (!h) { if (/^800\d{5}$/.test(x.u.sicil)) svc800++; else notHr.push(x); return; }
      if ((h.exit_date && dt(h.exit_date) <= end) || /ayr|pasif|çık|cik|isten|işten/i.test(h.status || '')) left.push({ ...x, h }); });
    if (left.length) add('r', 'İşten ayrılmış ama faturalanan', 'İK listesine göre ayrılmış görünen kişiler bu ay faturalanmış.', [['Sicil', (x) => x.u.sicil], ['Ad Soyad', (x) => x.h.name || x.u.name || ''], ['Çıkış', (x) => fD(x.h.exit_date)], ['Durum', (x) => x.h.status || ''], ['Listeler', (x) => [...x.l].join(', ')]], left);
    if (notHr.length) add('r', 'İK listesinde bulunmayan ama faturalanan', 'Bu siciller İK listesinde yok; çalışmıyor olabilir.', [['Sicil', (x) => x.u.sicil], ['Ad Soyad', (x) => x.u.name || ''], ['Listeler', (x) => [...x.l].join(', ')], ['Departman', (x) => x.u.department || '']], notHr);
    if (svc800) add('b', `800 ile başlayan ${svc800} sicil İK listesinde yok`, '800xxxxx siciller hizmet alımı / grup şirketi personeli olabilir; İK listesinde olmaması beklenebilir.', [], []);
  }
  // 6. fiyat
  if (prevLines?.length) { const pm = Object.fromEntries(prevLines.map((l) => [l.service_id, l]));
    const ch = d.lines.filter((l) => pm[l.service_id] && Number(pm[l.service_id].net_price) !== Number(l.net_price)).map((l) => ({ l, p: pm[l.service_id] }));
    if (ch.length) add('y', 'Birim fiyatı değişen hizmetler', 'Önceki döneme göre indirimli birim fiyatı değişti.', [['Hizmet', (x) => `${svc(x.l).sno ?? ''} ${svc(x.l).name}`], ['Önceki', (x) => money(x.p.net_price), 'r'], ['Bu Ay', (x) => money(x.l.net_price), 'r'], ['Değişim %', (x) => (x.p.net_price ? nTR(((x.l.net_price - x.p.net_price) / x.p.net_price) * 100, 1) : ''), 'r']], ch); }
  // 7. biletler
  ['isgucu', 'ucuncu'].forEach((k) => { const line = d.lines.find((l) => svc(l).basis === k); const ts = d.tickets.filter((t) => t.kind === k); const sum = r2(ts.reduce((a, t) => a + Number(t.amount), 0));
    if (line && Math.abs(Number(line.amount) - sum) > 1) add('r', `${k === 'isgucu' ? 'İş gücü' : '3. parti'} detay toplamı tutmuyor`, `Hizmet listesindeki tutar ${money(line.amount)}, detay sayfasındaki biletlerin toplamı ${money(sum)}.`, [], []); });
  const unl = d.tickets.filter((t) => !t.work_item_id && !t.cost_center_id);
  if (unl.length) add('y', 'Masraf yeri / kayıt bağlanmamış biletler', '“İş Gücü ve 3. Parti” sekmesinden masraf yeri seçin ya da bir kayda bağlayın.', [['Tür', (t) => (t.kind === 'isgucu' ? 'İş gücü' : '3. parti')], ['Talep No', (t) => t.ticket_no || ''], ['Konu', (t) => t.title || ''], ['Tutar', (t) => money(t.amount), 'r']], unl);
  const auto = d.tickets.filter((t) => t.auto_created);
  if (auto.length) add('b', 'Faturadan otomatik açılan talepler', 'Talep ve İstekler’de karşılığı bulunmayan iş gücü ve 3. parti biletleri için kayıt ve “eksik bilgileri tamamla” görevi açıldı.', [['Talep No', (t) => t.ticket_no], ['Konu', (t) => t.title || ''], ['Tür', (t) => (t.kind === 'isgucu' ? 'Geliştirme' : 'Donanım / Lisans')], ['Kayıt', (t) => { const w = itemById(t.work_item_id); return w ? rc(w) : ''; }]], auto);
  const ord = { r: 0, y: 1, b: 2 }; return out.sort((a, b) => ord[a.sev] - ord[b.sev]);
}

async function viewITF(main, q) {
  if (!isManager()) { main.innerHTML = '<div class="card empty">IT Fatura Kontrolü yalnız yönetici ve admin kullanıcılara açıktır.</div>'; return; }
  bindRepTip();
  await Promise.all([loadRefs(), loadItems(), itfPeriods(), itfServices()]);
  const tab = ITF_TABS[q.get('t')] ? q.get('t') : 'ozet';
  const pers = S.itfPer;
  let pid = q.get('d') || sessionStorage.getItem('ssy_itf');
  if (!pers.find((p) => p.id === pid)) pid = pers[0]?.id;
  if (pid) sessionStorage.setItem('ssy_itf', pid);
  const per = pers.find((p) => p.id === pid);
  const go = (t, d) => (location.hash = `#/it-fatura?t=${t}${d ? '&d=' + d : ''}`);
  main.innerHTML = `<div class="ph noprint"><div><h1>IT Fatura Kontrolü</h1><p>ITaaS fatura eklerini ve kullanıcı listelerini yükleyin; mükerrer, ayrılan personel ve adet kontrolleri, birim fiyat takibi, masraf yeri dağılımı ve bütçe tahmini tek yerde.</p></div><span class="sp"></span>
    <button class="btn o" id="ixls">${ico('doc')}Excel’e Aktar</button><button class="btn" id="iup">${ico('upload')}Dosya Yükle</button></div>
    ${pers.length ? `<div class="filters noprint"><select id="iper">${pers.map((p) => `<option value="${p.id}" ${p.id === pid ? 'selected' : ''}>${perL(p.period)} · ${ITF_STATUS[p.status]}</option>`).join('')}</select>
      <select id="ist">${opts(ITF_STATUS, per.status)}</select>
      <span class="muted" style="font-size:12px">${['fatura', 'liste', 'referans', 'cihaz', 'kira', 'ik'].map((k) => `<span class="ifile ${per.files?.[k] ? 'on' : ''}" title="${esc(per.files?.[k] ? `${per.files[k].name} · ${fDT(per.files[k].at)}` : 'yüklenmedi')}">${per.files?.[k] ? '✓' : '○'} ${ITF_FT[k].split(' (')[0]}</span>`).join('')}</span>
      <span class="sp"></span>${isAdmin() ? `<a class="btn o sm" id="idel">${ico('x')}Dönemi Sil</a>` : ''}</div>
    <div class="ptabs rtabs noprint scrl">${Object.entries(ITF_TABS).map(([k, v]) => `<a href="#/it-fatura?t=${k}&d=${pid}" class="${k === tab ? 'on' : ''}" title="${v[2] || v[1]}">${ico(v[0])}${v[1]}</a>`).join('')}</div>` : ''}
    <div class="rep" id="rep">${pers.length ? skel(4, true) : `<div class="card empty" style="padding:30px">${ico('upload')}<h3 style="margin:8px 0">Henüz fatura dönemi yok</h3><p class="muted">“Dosya Yükle” ile ilk ayın dosyalarını yükleyin: ITaaS fatura eki, kullanıcı listeleri (Dump), referans liste (masraf yerleri), kullanıcı cihaz ve kiralık cihaz tabloları, varsa İK personel listesi. Dosya türleri otomatik tanınır.</p></div>`}</div>`;
  const ctx = { xls: null };
  $('#iup').onclick = () => itfUpload((np) => { itfCache.clear(); go(tab, np); route(); }, per ? null : undefined);
  $('#ixls').onclick = () => (ctx.xls ? ctx.xls() : toast('Bu sekmede aktarılacak veri yok.', true));
  if (!per) return;
  $('#iper').onchange = (e) => go(tab, e.target.value);
  $('#ist').onchange = async (e) => { const { error } = await sb.from('itf_periods').update({ status: e.target.value }).eq('id', pid); if (error) return toast(trErr(error), true); toast('Dönem durumu güncellendi.'); await itfPeriods(); };
  if ($('#idel')) $('#idel').onclick = async () => {
    const { data: tk } = await sb.from('itf_tickets').select('work_item_id').eq('period_id', pid).eq('auto_created', true).not('work_item_id', 'is', null);
    const nA = new Set((tk || []).map((x) => x.work_item_id)).size;
    const { f, close } = modal(`${mHead('warn', perL(per.period) + ' Dönemini Sil')}
      <p style="margin:4px 0 10px">Bu döneme ait <b>tüm fatura verisi</b> (fatura satırları, kullanıcı listeleri, iş gücü ve 3. parti biletleri, İK listesi) kalıcı olarak silinir. Bu fatura ile ilk kez eklenip başka yerde kullanılmayan hizmet kalemleri de temizlenir.</p>
      ${nA ? `<label class="chk" style="font-weight:500;align-items:flex-start"><input type="checkbox" id="dlit" checked style="margin-top:2px"><span>Bu faturadan <b>otomatik açılan ${nA} talebi</b> de sil<br><small class="muted">Talepler; aksiyonları, notları ve masraf yeri dağılımlarıyla birlikte kalıcı silinir. Elle bağladığınız ya da alt kaydı olan talepler korunur. Kullanılmış kayıt numaraları (ör. SSY-T-…) tekrar verilmez.</small></span></label>` : '<p class="muted" style="font-size:12.5px">Bu faturadan otomatik açılmış talep yok.</p>'}
      <div class="fld" style="margin-top:12px"><label>Onaylamak için dönemi yazın: <b>${esc(perL(per.period))}</b></label><input id="dlok" autocomplete="off"></div>
      <div class="form-actions"><button type="button" class="btn o" data-close>Vazgeç</button><button class="btn" type="submit" id="dlgo" disabled>${ico('x')}Kalıcı Olarak Sil</button></div>`, 560);
    $('#dlok', f).oninput = (e) => ($('#dlgo', f).disabled = e.target.value.trim().toLocaleLowerCase('tr-TR') !== perL(per.period).toLocaleLowerCase('tr-TR'));
    f.onsubmit = async (e) => {
      e.preventDefault(); const b = $('#dlgo', f); b.disabled = true; b.textContent = 'Siliniyor…';
      const { data, error } = await sb.rpc('itf_delete_period', { p_id: pid, p_items: !!$('#dlit', f)?.checked });
      if (error) { b.disabled = false; b.innerHTML = `${ico('x')}Kalıcı Olarak Sil`; return toast(trErr(error), true); }
      close(); sessionStorage.removeItem('ssy_itf'); itfCache.clear(); S.items = null;
      toast(`Dönem silindi${data?.items ? ` · ${data.items} talep silindi` : ''}${data?.skipped ? ` · ${data.skipped} talep alt kaydı olduğu için korundu` : ''}${data?.services ? ` · ${data.services} hizmet kalemi temizlendi` : ''}.`);
      await itfServices(true).catch(() => {}); location.hash = '#/it-fatura?t=' + tab; route();
    };
  };
  const box = $('#rep');
  const idx = pers.indexOf(per), prev = pers[idx + 1] || null;
  const draw = async () => { CC.clear(); ctx.xls = null; try { await ITF_FN[tab](box, { per, prev, pers, ctx, draw }); renderCharts(box); } catch (e) { console.error(e); box.innerHTML = `<div class="card empty">Hazırlanamadı: ${esc(trErr(e))}</div>`; } };
  await draw();
}

const itfLineRow = (l) => ({ l, s: itfSvcOfLine(l) });
const ITF_FN = {
  async ozet(box, { per, prev, ctx }) {
    const [d, pd] = await Promise.all([itfLoad(per.id), prev ? itfLoad(prev.id, ['lines']) : { lines: [] }]);
    const total = Number(per.invoice_total ?? d.lines.reduce((a, l) => a + Number(l.amount), 0));
    const ptotal = prev ? Number(prev.invoice_total ?? pd.lines.reduce((a, l) => a + Number(l.amount), 0)) : null;
    const pm = Object.fromEntries(pd.lines.map((l) => [l.service_id, l]));
    const checks = itfChecks(per, d, pd.lines); const errs = checks.filter((c) => c.sev === 'r'), nErr = errs.length, nRow = errs.reduce((a, c) => a + (c.rows.length || 1), 0);
    const ad = d.lines.find((l) => itfSvcOfLine(l).list_code === 'AD'), pad = ad && pm[ad.service_id];
    const rows = d.lines.map(itfLineRow).sort((a, b) => (a.s.sno ?? 9999) - (b.s.sno ?? 9999));
    const byList = {}; d.usage.forEach((u) => (byList[u.list_code] ||= []).push(u));
    const lc = (x) => { if (!x.s.list_code || !['kisi', 'calisan', 'cihaz', 'kira'].includes(x.s.basis)) return '<span class="muted">—</span>'; const n = (byList[x.s.list_code] || []).filter((u) => !u.service_id || u.service_id === x.l.service_id).length; return n === Number(x.l.qty) ? `<span class="up">✓ ${nTR(n)}</span>` : `<span class="dn">✗ ${n ? nTR(n) : 'yok'}</span>`; };
    const grp = {}; rows.forEach((x) => (grp[x.s.service_group || (x.s.basis === 'ucuncu' ? '3. Parti' : 'Diğer')] = (grp[x.s.service_group || (x.s.basis === 'ucuncu' ? '3. Parti' : 'Diğer')] || 0) + Number(x.l.amount)));
    box.innerHTML = `<div class="kpis">
      ${repKpi('r', 'money', 'Fatura Toplamı (KDV hariç)', moneyK(total), `<span style="font-size:11.5px">${prev ? dlt(total, ptotal, { money: true }) + ' <span class="muted">önceki aya göre</span>' : '<span class="muted">ilk dönem</span>'}</span>`)}
      ${repKpi('b', 'users', 'Faturalanan Kullanıcı (AD)', ad ? nTR(ad.qty) : '—', `<span style="font-size:11.5px">${pad ? dlt(ad.qty, pad.qty, { pct: false }) + ' <span class="muted">kişi</span>' : ''}</span>`)}
      ${repKpi(nErr ? 'r' : 'g', 'shield', 'Hatalı Kontrol', nTR(nErr), `<a href="#/it-fatura?t=kontrol&d=${per.id}" style="font-size:11.5px">${nRow ? nTR(nRow) + ' kayıt · ' : ''}Kontrollere git →</a>`)}
      ${repKpi('y', 'cr', 'İş Gücü + 3. Parti', moneyK(d.tickets.reduce((a, t) => a + Number(t.amount), 0)), `<span class="muted" style="font-size:11.5px">${d.tickets.length} bilet · ${d.tickets.filter((t) => t.auto_created).length} otomatik talep</span>`)}
    </div>
    <div class="rgrid" style="margin-top:14px">
      ${repSec('Hizmet Grubuna Göre Tutar', hbars(Object.entries(grp).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ label: k, v })), { money: true }), { icon: 'chart' })}
      ${repSec('Önceki Aya Göre En Çok Değişenler', miniTab([['Hizmet', (x) => esc(x.s.name)], ['Değişim', (x) => dlt(x.l.amount, pm[x.l.service_id]?.amount ?? 0, { money: true }), 'r']], prev ? rows.filter((x) => Math.abs(Number(x.l.amount) - Number(pm[x.l.service_id]?.amount ?? 0)) > 0.5).sort((a, b) => Math.abs(b.l.amount - (pm[b.l.service_id]?.amount ?? 0)) - Math.abs(a.l.amount - (pm[a.l.service_id]?.amount ?? 0))).slice(0, 8) : [], prev ? 'Önceki aya göre değişiklik yok.' : 'Karşılaştırma için önceki dönem yok.'), { icon: 'clock' })}
      ${repSec(`Fatura Satırları <span class="cnt">${rows.length}</span>`, miniTab([['S.No', (x) => x.s.sno ?? ''], ['Hizmet', (x) => `${esc(x.s.name)}<br><small class="muted">${esc(x.s.service_group || '')}</small>`], ['Birim Fiyat', (x) => money(x.l.net_price), 'r'], ['Fiyat Δ', (x) => (pm[x.l.service_id] ? dlt(x.l.net_price, pm[x.l.service_id].net_price, { money: true }) : '<span class="muted">yeni</span>'), 'r'], ['Adet', (x) => nTR(x.l.qty, 2), 'r'], ['Adet Δ', (x) => (pm[x.l.service_id] ? dlt(x.l.qty, pm[x.l.service_id].qty, { pct: false }) : ''), 'r'], ['Liste', lc, 'r'], ['Tutar', (x) => money(x.l.amount), 'r'], ['Tutar Δ', (x) => (pm[x.l.service_id] ? dlt(x.l.amount, pm[x.l.service_id].amount, { money: true }) : ''), 'r']], rows), { icon: 'list', cls: 'wide' })}
    </div>`;
    ctx.xls = () => csvDl(`IT Fatura ${perL(per.period)}`, [['S.No', (x) => x.s.sno ?? ''], ['Hizmet', (x) => x.s.name], ['Grup', (x) => x.s.service_group || ''], ['Birim', (x) => x.s.unit || ''], ['Birim Fiyat', (x) => numTR(x.l.unit_price)], ['İndirim', (x) => numTR(x.l.discount)], ['İndirimli Fiyat', (x) => numTR(x.l.net_price)], ['Önceki Fiyat', (x) => numTR(pm[x.l.service_id]?.net_price)], ['Adet', (x) => numTR(x.l.qty)], ['Önceki Adet', (x) => numTR(pm[x.l.service_id]?.qty)], ['Tutar', (x) => numTR(x.l.amount)], ['Önceki Tutar', (x) => numTR(pm[x.l.service_id]?.amount)]], rows);
  },

  async kontrol(box, { per, prev, ctx }) {
    const [d, pd] = await Promise.all([itfLoad(per.id), prev ? itfLoad(prev.id, ['lines']) : { lines: [] }]);
    const ch = itfChecks(per, d, pd.lines);
    const n = (s) => ch.filter((c) => c.sev === s).length;
    box.innerHTML = `<div class="kpis">${repKpi('r', 'warn', 'Hata', n('r'), '<span class="muted" style="font-size:11.5px">düzeltilmesi / itiraz edilmesi gereken</span>')}${repKpi('y', 'warn', 'Uyarı', n('y'), '<span class="muted" style="font-size:11.5px">kontrol edilmesi önerilen</span>')}${repKpi('b', 'eye', 'Bilgi', n('b'), '<span class="muted" style="font-size:11.5px">bilgi amaçlı</span>')}${repKpi('g', 'users', 'Yüklenen Liste Satırı', nTR(d.usage.length), `<span class="muted" style="font-size:11.5px">${nTR(d.people.length)} referans · ${nTR(d.hr.length)} İK</span>`)}</div>
      <div class="ichk">${ch.map((c, i) => `<details class="card ic-${c.sev}" ${c.sev === 'r' && i < 3 ? 'open' : ''}><summary><span class="stag s-${c.sev}">${itfSev[c.sev][2]}</span><b>${esc(c.title)}</b>${c.rows.length ? `<span class="cnt">${nTR(c.rows.length)}</span>` : ''}<span class="sp"></span>${c.rows.length ? `<a class="btn o sm" data-csv="${i}">${ico('doc')}CSV</a>` : ''}</summary>
        <p class="muted">${esc(c.desc)}</p>${c.rows.length ? miniTab(c.cols.map((k) => [k[0], (r) => hidH(k[1](r)), k[2] || '']), c.rows.slice(0, 300)) + (c.rows.length > 300 ? `<p class="muted">İlk 300 satır gösteriliyor; tamamı için CSV indirin.</p>` : '') : ''}</details>`).join('') || '<div class="card empty">Bulgu yok.</div>'}</div>`;
    $$('[data-csv]', box).forEach((b) => (b.onclick = (e) => { e.preventDefault(); const c = ch[+b.dataset.csv]; csvDl(`${c.title} ${perL(per.period)}`, c.cols, c.rows); }));
    ctx.xls = () => csvDl(`IT Fatura Kontrolleri ${perL(per.period)}`, [['Seviye', (x) => itfSev[x.c.sev][2]], ['Kontrol', (x) => x.c.title], ['Ayrıntı', (x) => (x.r ? x.c.cols.map((k) => `${k[0]}: ${k[1](x.r)}`).join(' | ') : x.c.desc)]], ch.flatMap((c) => (c.rows.length ? c.rows.map((r) => ({ c, r })) : [{ c, r: null }])));
  },

  async aylik(box, { per, pers, ctx, draw }) {
    const st = { y: String(dt(per.period).getFullYear()), v: 'tutar', l: 'TUM', ...JSON.parse(sessionStorage.getItem('ssy_itfa') || '{}') };
    const years = [...new Set(pers.map((p) => String(dt(p.period).getFullYear())))];
    if (!years.includes(st.y)) st.y = years[0];
    const ps = pers.filter((p) => String(dt(p.period).getFullYear()) === st.y).sort((a, b) => a.period.localeCompare(b.period));
    const lines = ps.length ? await itfAll('itf_lines', '*', (q) => q.in('period_id', ps.map((p) => p.id))) : [];
    const svcIds = [...new Set(lines.map((l) => l.service_id))].map((id) => S.itfSvcMap[id]).filter(Boolean).sort((a, b) => (a.sno ?? 9999) - (b.sno ?? 9999));
    const cell = (sid, p) => lines.find((l) => l.service_id === sid && l.period_id === p.id);
    const val = (l) => (l ? Number(st.v === 'tutar' ? l.amount : l.qty) : null);
    const fmt = (v) => (v == null ? '<span class="muted">—</span>' : st.v === 'tutar' ? money(Math.round(v)) : nTR(v, 2));
    const tot = ps.map((p) => lines.filter((l) => l.period_id === p.id).reduce((a, l) => a + Number(l.amount), 0));
    // kullanıcı değişimi: seçili dönem ile önceki dönem
    const i = pers.indexOf(per), pv = pers[i + 1];
    let chg = '';
    if (pv) {
      const [a, b] = await Promise.all([itfLoad(per.id, ['usage', 'people']), itfLoad(pv.id, ['usage', 'people'])]);
      const lists = [...new Set(a.usage.map((u) => u.list_code))].sort();
      const pick = (us) => (st.l === 'TUM' ? us.filter((u) => u.list_code === 'AD' || !a.usage.some((x) => x.list_code === 'AD')) : us.filter((u) => u.list_code === st.l));
      const cur = pick(a.usage), old = pick(b.usage);
      const kc = new Map(cur.map((u) => [u.list_code + '|' + itfKey(u) + '|' + (u.info?.seri || ''), u])), ko = new Map(old.map((u) => [u.list_code + '|' + itfKey(u) + '|' + (u.info?.seri || ''), u]));
      const inn = [...kc].filter(([k]) => !ko.has(k)).map(([, u]) => ({ u, unit: itfUnit(u, a.people) })), outt = [...ko].filter(([k]) => !kc.has(k)).map(([, u]) => ({ u, unit: itfUnit(u, b.people) }));
      const g = {}; inn.forEach((x) => ((g[x.unit] ||= { i: 0, o: 0 }).i++)); outt.forEach((x) => ((g[x.unit] ||= { i: 0, o: 0 }).o++));
      const gr = Object.entries(g).map(([k, v]) => ({ k, ...v, n: v.i - v.o })).sort((x, y) => Math.abs(y.n) - Math.abs(x.n) || y.i + y.o - (x.i + x.o));
      const lname = st.l === 'TUM' ? 'Kullanıcı Hizmetleri (AD)' : ITF_LISTS[st.l] || st.l;
      chg = repSec(`Birim Bazında Giren / Çıkan · ${perL(pv.period)} → ${perL(per.period)}`, `<div class="filters" style="margin:0 0 10px"><select id="alst"><option value="TUM" ${st.l === 'TUM' ? 'selected' : ''}>Kullanıcı Hizmetleri (AD)</option>${lists.filter((x) => x !== 'AD').map((x) => `<option value="${x}" ${st.l === x ? 'selected' : ''}>${esc(ITF_LISTS[x] || x)}</option>`).join('')}</select><span class="muted" style="font-size:12.5px">${esc(lname)}: <b class="dn">+${inn.length}</b> giren, <b class="up">−${outt.length}</b> çıkan, net ${inn.length - outt.length >= 0 ? '+' : ''}${inn.length - outt.length}</span></div>
        ${miniTab([['Birim / Direktörlük', (x) => esc(x.k)], ['Giren', (x) => (x.i ? `<span class="dn">+${x.i}</span>` : '—'), 'r'], ['Çıkan', (x) => (x.o ? `<span class="up">−${x.o}</span>` : '—'), 'r'], ['Net', (x) => (x.n > 0 ? '+' : '') + x.n, 'r']], gr, 'Bu listede iki ay arasında değişiklik yok.')}
        ${inn.length + outt.length ? `<details class="tv"><summary>Kişi listesini göster (${inn.length + outt.length})</summary>${miniTab([['Durum', (x) => (x.t === 'g' ? '<span class="dn">Giren</span>' : '<span class="up">Çıkan</span>')], ['Ad Soyad', (x) => esc(x.u.name || '')], ['Sicil', (x) => esc(x.u.sicil || x.u.email || '')], ['Birim', (x) => esc(x.unit)], ['Liste', (x) => esc(x.u.list_code)]], [...inn.map((x) => ({ ...x, t: 'g' })), ...outt.map((x) => ({ ...x, t: 'c' }))])}</details>` : ''}`, { icon: 'users', cls: 'wide' });
      ctx.chg = { inn, outt };
    }
    box.innerHTML = `<div class="filters"><select id="ay">${years.map((y) => `<option ${y === st.y ? 'selected' : ''}>${y}</option>`).join('')}</select><div class="seg" id="av"><a data-v="tutar" class="${st.v === 'tutar' ? 'on' : ''}">Tutar</a><a data-v="adet" class="${st.v === 'adet' ? 'on' : ''}">Adet</a></div><span class="muted" style="font-size:12px">Hücrelerde önceki aya göre değişim gösterilir; artış kırmızı, azalış yeşil.</span></div>
      <div class="rgrid">
      ${repSec(`${st.y} Aylık Fatura Toplamı`, colChart(ps.map((p, k) => ({ label: perSh(p.period), full: perL(p.period), vals: [tot[k]] })), [{ name: 'Fatura', color: SER[0] }], { money: true }), { icon: 'chart', cls: 'wide' })}
      ${chg}
      ${repSec(`Hizmet × Ay (${st.v === 'tutar' ? 'tutar' : 'adet'})`, `<div class="tw"><table class="rtab imx"><thead><tr><th>Hizmet</th>${ps.map((p) => `<th class="r">${perSh(p.period)}</th>`).join('')}<th class="r">Toplam</th></tr></thead><tbody>
        ${svcIds.map((s) => `<tr><td>${s.sno ?? ''} ${esc(s.name)}</td>${ps.map((p, k) => { const l = cell(s.id, p), pl = k ? cell(s.id, ps[k - 1]) : null; return `<td class="r">${fmt(val(l))}${k && l ? `<br><small>${pl ? dlt(val(l), val(pl), { money: st.v === 'tutar', pct: false, eq: false }) : '<span class="muted">yeni</span>'}</small>` : ''}</td>`; }).join('')}<td class="r"><b>${st.v === 'tutar' ? money(Math.round(ps.reduce((a, p) => a + (val(cell(s.id, p)) || 0), 0))) : ''}</b></td></tr>`).join('')}
        <tr class="tot"><td><b>Toplam</b></td>${tot.map((t, k) => `<td class="r"><b>${money(Math.round(t))}</b>${k ? `<br><small>${dlt(t, tot[k - 1], { money: true, pct: false })}</small>` : ''}</td>`).join('')}<td class="r"><b>${money(Math.round(tot.reduce((a, b) => a + b, 0)))}</b></td></tr>
      </tbody></table></div>`, { icon: 'list', cls: 'wide' })}</div>`;
    const save = () => sessionStorage.setItem('ssy_itfa', JSON.stringify(st));
    $('#ay', box).onchange = (e) => { st.y = e.target.value; save(); draw(); };
    $$('#av a', box).forEach((a) => (a.onclick = () => { st.v = a.dataset.v; save(); draw(); }));
    if ($('#alst', box)) $('#alst', box).onchange = (e) => { st.l = e.target.value; save(); draw(); };
    ctx.xls = () => csvDl(`IT Fatura Aylık ${st.y}`, [['S.No', (s) => s.sno ?? ''], ['Hizmet', (s) => s.name], ...ps.flatMap((p) => [[`${perSh(p.period)} Adet`, (s) => numTR(cell(s.id, p)?.qty)], [`${perSh(p.period)} Tutar`, (s) => numTR(cell(s.id, p)?.amount)]])], svcIds);
  },

  async fiyat(box, { pers, ctx }) {
    const ps = pers.slice(0, 12).reverse();
    const lines = await itfAll('itf_lines', 'period_id,service_id,unit_price,discount,net_price', (q) => q.in('period_id', ps.map((p) => p.id)));
    const svcs = [...new Set(lines.map((l) => l.service_id))].map((id) => S.itfSvcMap[id]).filter(Boolean).filter((s) => s.basis !== 'ucuncu').sort((a, b) => (a.sno ?? 9999) - (b.sno ?? 9999));
    const c = (sid, p) => lines.find((l) => l.service_id === sid && l.period_id === p.id);
    const chg = []; svcs.forEach((s) => ps.forEach((p, k) => { if (!k) return; const a = c(s.id, ps[k - 1]), b = c(s.id, p); if (a && b && Number(a.net_price) !== Number(b.net_price)) chg.push({ s, p, a, b }); }));
    box.innerHTML = `<div class="rgrid">
      ${repSec(`Fiyat Değişiklikleri <span class="cnt">${chg.length}</span>`, miniTab([['Dönem', (x) => perL(x.p.period)], ['Hizmet', (x) => `${x.s.sno ?? ''} ${esc(x.s.name)}`], ['Önceki', (x) => money(x.a.net_price), 'r'], ['Yeni', (x) => money(x.b.net_price), 'r'], ['Değişim', (x) => dlt(x.b.net_price, x.a.net_price, { money: true }), 'r']], chg.reverse(), 'Yüklenen dönemlerde birim fiyat değişikliği yok.'), { icon: 'money', cls: 'wide' })}
      ${repSec('İndirimli Birim Fiyatlar (son 12 dönem)', `<div class="tw"><table class="rtab imx"><thead><tr><th>Hizmet</th><th>Birim</th>${ps.map((p) => `<th class="r">${perSh(p.period)}</th>`).join('')}<th class="r">İlk → Son</th></tr></thead><tbody>${svcs.map((s) => { const v = ps.map((p) => c(s.id, p)); const f = v.find(Boolean), l = [...v].reverse().find(Boolean);
        return `<tr><td>${s.sno ?? ''} ${esc(s.name)}</td><td class="muted">${esc(s.unit || '')}</td>${v.map((x, k) => { const pr = k ? v[k - 1] : null; const ch2 = x && pr && Number(x.net_price) !== Number(pr.net_price); return `<td class="r ${ch2 ? (x.net_price > pr.net_price ? 'pup' : 'pdn') : ''}">${x ? money(x.net_price) : '<span class="muted">—</span>'}</td>`; }).join('')}<td class="r">${f && l && f !== l ? dlt(l.net_price, f.net_price, { money: true }) : '<span class="muted">=</span>'}</td></tr>`; }).join('')}</tbody></table></div>`, { icon: 'list', cls: 'wide' })}</div>`;
    ctx.xls = () => csvDl('IT Hizmet Birim Fiyatları', [['S.No', (s) => s.sno ?? ''], ['Hizmet', (s) => s.name], ['Birim', (s) => s.unit || ''], ...ps.map((p) => [perSh(p.period), (s) => numTR(c(s.id, p)?.net_price)])], svcs);
  },

  async dagilim(box, { per, pers, ctx, draw }) {
    const st = { dim: 'my', ...JSON.parse(sessionStorage.getItem('ssy_itfd') || '{}') };
    const y = dt(per.period).getFullYear(); const ps = pers.filter((p) => dt(p.period).getFullYear() === y).sort((a, b) => a.period.localeCompare(b.period));
    const [al, d] = await Promise.all([itfAll(itfAllocT(), '*', (q) => q.in('period_id', ps.map((p) => p.id))), itfLoad(per.id, ['lines'])]);
    const dim = DIMS[st.dim];
    const keyL = (r) => dim[1](r) || ['_', 'Dağıtılamayan'];
    const cur = al.filter((r) => r.period_id === per.id);
    const g = {}; cur.forEach((r) => { const [k, l] = keyL(r); (g[k] ||= { k, l, v: 0, u: 0 }); g[k].v += Number(r.amount); g[k].u += r.users; });
    const rows = Object.values(g).sort((a, b) => (a.k === '_') - (b.k === '_') || b.v - a.v);
    const tot = rows.reduce((a, r) => a + r.v, 0), un = g._?.v || 0;
    const mx = {}; al.forEach((r) => { const [k, l] = keyL(r); (mx[k] ||= { k, l, m: {} }); mx[k].m[r.period_id] = (mx[k].m[r.period_id] || 0) + Number(r.amount); });
    const mrows = Object.values(mx).sort((a, b) => (a.k === '_') - (b.k === '_') || Object.values(b.m).reduce((x, z) => x + z, 0) - Object.values(a.m).reduce((x, z) => x + z, 0));
    const manual = d.lines.map(itfLineRow).filter((x) => ['dogrudan', 'diger'].includes(x.s.basis) || (x.s.list_code == null && !['isgucu', 'ucuncu'].includes(x.s.basis)));
    box.innerHTML = `<div class="filters"><div class="seg" id="ddim">${Object.entries(DIMS).map(([k, v]) => `<a data-k="${k}" class="${k === st.dim ? 'on' : ''}">${v[0]}</a>`).join('')}</div></div>
      <div class="kpis">${repKpi('b', 'money', 'Dağıtılan Tutar', moneyK(tot - un), `<span class="muted" style="font-size:11.5px">%${nTR(tot ? ((tot - un) / tot) * 100 : 0, 1)}</span>`)}${repKpi(un > 0.5 ? 'r' : 'g', 'warn', 'Dağıtılamayan', moneyK(un), '<span class="muted" style="font-size:11.5px">referansta olmayan kişi / seçilmemiş masraf yeri</span>')}${repKpi('y', 'folder', DIMS[st.dim][0] + ' Sayısı', rows.filter((r) => r.k !== '_').length, '')}${repKpi('g', 'users', 'Dağıtılan Kullanım', nTR(rows.filter((r) => r.k !== '_').reduce((a, r) => a + r.u, 0)), '<span class="muted" style="font-size:11.5px">kişi × hizmet</span>')}</div>
      <div class="rgrid" style="margin-top:14px">
      ${repSec(`${perL(per.period)} · ${DIMS[st.dim][0]} Bazında (ilk 15)`, hbars(rows.slice(0, 15).map((r) => ({ label: r.l, v: r.v })), { money: true }), { icon: 'chart' })}
      ${repSec(`Masraf Yeri Seçilecek Satırlar <span class="cnt">${manual.length}</span>`, manual.length ? `<p class="muted" style="margin:0 0 8px;font-size:12px">Kişi listesi olmayan (doğrudan) hizmetlerin masraf yerini seçin. Hizmet Kataloğu’nda varsayılan da tanımlayabilirsiniz.</p>${miniTab([['Hizmet', (x) => esc(x.s.name)], ['Tutar', (x) => money(x.l.amount), 'r'], ['Masraf Yeri', (x) => `<select data-ln="${x.l.id}" class="isel"><option value="">${x.s.cost_center_id ? 'Varsayılan: ' + esc(ccL(x.s.cost_center_id)) : '— Seçiniz'}</option>${ccOptions(x.l.cost_center_id)}</select>`]], manual)}` : '<div class="empty" style="padding:14px">Hepsi listelerden dağıtılıyor.</div>', { icon: 'gear' })}
      ${repSec(`${perL(per.period)} Dağılım Tablosu`, miniTab([[DIMS[st.dim][0], (r) => (r.k === '_' ? `<span class="dn">${esc(r.l)}</span>` : esc(r.l))], ['Kullanım', (r) => nTR(r.u), 'r'], ['Tutar', (r) => money(Math.round(r.v)), 'r'], ['Pay', (r) => '%' + nTR(tot ? (r.v / tot) * 100 : 0, 1), 'r']], rows), { icon: 'list', cls: 'wide' })}
      ${repSec(`${y} Aylık ${DIMS[st.dim][0]} Dağılımı`, `<div class="tw"><table class="rtab imx"><thead><tr><th>${DIMS[st.dim][0]}</th>${ps.map((p) => `<th class="r">${perSh(p.period)}</th>`).join('')}<th class="r">Toplam</th></tr></thead><tbody>${mrows.map((r) => `<tr><td>${esc(r.l)}</td>${ps.map((p, k) => `<td class="r">${r.m[p.id] ? money(Math.round(r.m[p.id])) : '<span class="muted">—</span>'}${k && r.m[p.id] != null ? `<br><small>${dlt(r.m[p.id] || 0, r.m[ps[k - 1].id] || 0, { money: true, pct: false, eq: false })}</small>` : ''}</td>`).join('')}<td class="r"><b>${money(Math.round(Object.values(r.m).reduce((a, b) => a + b, 0)))}</b></td></tr>`).join('')}</tbody></table></div>`, { icon: 'clock', cls: 'wide' })}</div>`;
    $$('#ddim a', box).forEach((a) => (a.onclick = () => { st.dim = a.dataset.k; sessionStorage.setItem('ssy_itfd', JSON.stringify(st)); draw(); }));
    $$('select[data-ln]', box).forEach((s) => (s.onchange = async () => { const { error } = await sb.from('itf_lines').update({ cost_center_id: s.value || null }).eq('id', s.dataset.ln); if (error) return toast(trErr(error), true); itfCache.clear(); toast('Masraf yeri kaydedildi.'); draw(); }));
    ctx.xls = () => csvDl(`IT Fatura Dağılımı ${y}`, [[DIMS[st.dim][0], (r) => r.l], ...ps.map((p) => [perSh(p.period), (r) => numTR(r.m[p.id])]), ['Toplam', (r) => numTR(Object.values(r.m).reduce((a, b) => a + b, 0))]], mrows);
  },

  async bilet(box, { per, ctx, draw }) {
    const d = await itfLoad(per.id, ['tickets']);
    const T = [...d.tickets].sort((a, b) => a.kind.localeCompare(b.kind) || Number(b.amount) - Number(a.amount));
    const items = (S.items || []).filter((w) => !w.is_deleted).sort((a, b) => b.item_no - a.item_no);
    const sum = (k) => T.filter((t) => t.kind === k).reduce((a, t) => a + Number(t.amount), 0);
    box.innerHTML = `<div class="kpis">${repKpi('b', 'users', 'İş Gücü', moneyK(sum('isgucu')), `<span class="muted" style="font-size:11.5px">${nTR(T.filter((t) => t.kind === 'isgucu').reduce((a, t) => a + Number(t.qty || 0), 0), 2)} adam/gün</span>`)}${repKpi('y', 'cart', '3. Parti', moneyK(sum('ucuncu')), `<span class="muted" style="font-size:11.5px">${T.filter((t) => t.kind === 'ucuncu').length} kalem</span>`)}${repKpi('g', 'cr', 'Kayda Bağlı', T.filter((t) => t.work_item_id).length + ' / ' + T.length, '')}${repKpi('r', 'task', 'Otomatik Açılan Talep', T.filter((t) => t.auto_created).length, '<span class="muted" style="font-size:11.5px">eksik bilgi görevi ile</span>')}</div>
      <div class="filters" style="margin-top:14px"><button class="btn o" id="bsync">${ico('cr')}Talep ve İsteklerle Eşleştir</button><span class="muted" style="font-size:12px">İş gücü (KLTK) ve 3. parti (DMSP) biletleri Ticket No ile eşleştirilir; karşılığı yoksa talep kaydı (iş gücü → geliştirme, 3. parti → donanım / lisans) ve “eksik bilgileri tamamla” görevi açılır.</span></div>
      ${repSec('Biletler', T.length ? `<div class="tw"><table class="rtab"><thead><tr><th>Tür</th><th>Talep No</th><th>Konu</th><th class="r">Miktar</th><th class="r">Tutar</th><th>Bağlı Kayıt</th><th>Masraf Yeri</th></tr></thead><tbody>${T.map((t) => { const w = itemById(t.work_item_id); return `<tr><td>${t.kind === 'isgucu' ? 'İş gücü' : '3. parti'}</td><td class="code">${esc(t.ticket_no || '')}</td><td>${esc(t.title || '')}${t.supplier ? `<br><small class="muted">${esc(t.supplier)}</small>` : ''}</td><td class="r">${nTR(t.qty, 2)} ${t.kind === 'isgucu' ? 'A/G' : ''}</td><td class="r">${money(t.amount)}</td>
        <td>${w ? `${itemLink(w)}${t.auto_created ? ' <span class="tag t-bekliyor">otomatik</span>' : ''}` : ''}<select data-tw="${t.id}" class="isel" style="${w ? 'display:none' : ''}"><option value="">— Kayıt seçin</option>${items.map((x) => `<option value="${x.id}" ${x.id === t.work_item_id ? 'selected' : ''}>${esc(rc(x))} · ${esc(x.title.slice(0, 60))}</option>`).join('')}</select>${w ? ` <a class="muted" data-unl="${t.id}" title="Bağlantıyı değiştir">${ico('edit')}</a>` : ''}</td>
        <td><select data-tc="${t.id}" class="isel"><option value="">${w ? 'Kaydın dağılımı' : '— Seçiniz'}</option>${ccOptions(t.cost_center_id)}</select></td></tr>`; }).join('')}</tbody></table></div>` : emptyH('Bu dönemde bilet yok', { img: 'cloud' }), { icon: 'list', cls: 'wide' })}`;
    $('#bsync', box).onclick = async () => { const { data, error } = await sb.rpc('itf_sync_labor', { p_period: per.id }); if (error) return toast(trErr(error), true); itfCache.clear(); await Promise.all([loadItems(), loadActions().catch(() => {})]); toast(`${data.linked} bilet bağlandı, ${data.created} yeni talep açıldı.`); draw(); };
    $$('[data-unl]', box).forEach((a) => (a.onclick = () => { const s = $(`select[data-tw="${a.dataset.unl}"]`, box); s.style.display = ''; a.style.display = 'none'; }));
    $$('select[data-tw]', box).forEach((s) => (s.onchange = async () => { const { error } = await sb.from('itf_tickets').update({ work_item_id: s.value || null }).eq('id', s.dataset.tw); if (error) return toast(trErr(error), true); itfCache.clear(); toast('Kayıt bağlandı.'); draw(); }));
    $$('select[data-tc]', box).forEach((s) => (s.onchange = async () => { const { error } = await sb.from('itf_tickets').update({ cost_center_id: s.value || null }).eq('id', s.dataset.tc); if (error) return toast(trErr(error), true); itfCache.clear(); toast('Masraf yeri kaydedildi.'); }));
    ctx.xls = () => csvDl(`IT Fatura Biletler ${perL(per.period)}`, [['Tür', (t) => (t.kind === 'isgucu' ? 'İş gücü' : '3. parti')], ['Talep No', (t) => t.ticket_no || ''], ['Konu', (t) => t.title || ''], ['Tedarikçi', (t) => t.supplier || ''], ['Miktar', (t) => numTR(t.qty)], ['Birim Fiyat', (t) => numTR(t.unit_price)], ['Tutar', (t) => numTR(t.amount)], ['Kayıt', (t) => { const w = itemById(t.work_item_id); return w ? rc(w) : ''; }], ['Masraf Yeri', (t) => (t.cost_center_id ? ccL(t.cost_center_id) : '')]], T);
  },

  async yonlendir(box, { per, ctx, draw }) {
    if (!S.itfSvc) await itfServices();
    const [rules, auto, routed, dist] = await Promise.all([
      sb.from('itf_route').select('*').order('created_at').then((r) => { if (r.error) throw r.error; return r.data || []; }),
      itfAll('itf_alloc', '*', (q) => q.eq('period_id', per.id)),
      itfAll('itf_alloc_routed', '*', (q) => q.eq('period_id', per.id)),
      itfAll('itf_alloc_dist', '*', (q) => q.eq('period_id', per.id)),
    ]);
    const svcL = (id) => (id ? S.itfSvcMap?.[id]?.name || 'Hizmet' : 'Tüm hizmetler');
    const fromL = (id) => (id ? esc(ccL(id)) : '<span class="muted">Tüm masraf yerleri (dağıtılamayan dahil)</span>');
    const toL = (id) => `${esc(ccL(id))}${ccById(id)?.is_virtual ? ` <span class="tag vtag">Sanal · ${ccDistOf(id).length} alıcı</span>` : ''}`;
    const byRule = {}; routed.forEach((r) => { if (r.route_id) byRule[r.route_id] = (byRule[r.route_id] || 0) + Number(r.amount); });
    const tot = auto.reduce((a, r) => a + Number(r.amount), 0), rt = Object.values(byRule).reduce((a, b) => a + b, 0);
    const vd = dist.filter((r) => r.dist_from_cc_id).reduce((a, r) => a + Number(r.amount), 0);
    const und = routed.filter((r) => !r.cost_center_id).reduce((a, r) => a + Number(r.amount), 0);
    const svcIds = [...new Set(auto.map((r) => r.service_id))];
    const svcs = (S.itfSvc || []).filter((x) => svcIds.includes(x.id));
    const fromCcs = [...new Set(auto.filter((r) => r.cost_center_id).map((r) => r.cost_center_id))].map(ccById).filter(Boolean).sort((a, b) => a.code.localeCompare(b.code));
    const prev = (f) => auto.filter((r) => !r.linked && (!f.service_id || r.service_id === f.service_id) && (!f.from_cc_id || r.cost_center_id === f.from_cc_id)).reduce((a, r) => a + Number(r.amount), 0);
    const list = rules.filter((r) => !r.period_id || r.period_id === per.id);
    box.innerHTML = `<div class="kpis">${repKpi('b', 'money', 'Otomatik Dağılım', moneyK(tot), '<span class="muted" style="font-size:11.5px">kişi listeleri ve seçimlere göre</span>')}${repKpi('y', 'right', 'Yönlendirilen', moneyK(rt), `<span class="muted" style="font-size:11.5px">${list.length} kural</span>`)}${repKpi('g', 'users', 'Sanal Merkezden Dağıtılan', moneyK(vd), '<span class="muted" style="font-size:11.5px">alıcı masraf yerlerine</span>')}${repKpi(und > 0.5 ? 'r' : 'g', 'warn', 'Hâlâ Dağıtılamayan', moneyK(und), '')}</div>
      <div class="rgrid" style="margin-top:14px">
      ${repSec('Yeni Yönlendirme Kuralı', `<p class="muted" style="margin:0 0 10px;font-size:12.5px">Otomatik dağılım yapıldıktan sonra, seçtiğiniz hizmetin ve/veya masraf yerinin payını başka bir masraf yerine aktarır. Hedef <b>sanal</b> bir merkezse tutar, o merkezin dağıtım anahtarına göre alıcılara dağıtılır. Fatura yeniden yüklense de kurallar korunur.</p>
        <form id="rtf" class="grid2">
          <div class="fld"><label>Geçerlilik</label><select name="scope"><option value="per">Sadece ${esc(perL(per.period))}</option><option value="all">Tüm dönemler (sonraki faturalar dahil)</option></select></div>
          <div class="fld"><label>Hizmet</label><select name="service_id"><option value="">Tüm hizmetler</option>${svcs.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select></div>
          <div class="fld"><label>Kaynak masraf yeri <small class="muted">(otomatik dağılımda payı olan)</small></label><select name="from_cc_id"><option value="">Tüm masraf yerleri (dağıtılamayan dahil)</option>${fromCcs.map((c) => `<option value="${c.id}">${esc(ccName(c))}</option>`).join('')}</select></div>
          <div class="fld"><label>Hedef masraf yeri *</label><select name="to_cc_id" required><option value="">Seçin…</option>${ccOptions(null)}</select></div>
          <div class="fld full"><label>Not</label><input name="note" placeholder="Ör. Ortak depo terminal lisansları ticari/afet arasında paylaşılıyor"></div>
          <div class="fld full rtprev muted" id="rtp"></div>
          <div class="form-actions full" style="margin-top:0"><span class="sp"></span><button class="btn" type="submit">${ico('plus')}Kuralı Ekle</button></div>
        </form>`, { icon: 'right', cls: 'wide' })}
      ${repSec(`Yönlendirme Kuralları <span class="cnt">${list.length}</span>`, list.length ? `<div class="tw"><table class="rtab rtrules"><thead><tr><th>Geçerlilik</th><th>Hizmet</th><th>Kaynak</th><th>Hedef</th><th class="r">Bu dönemde aktarılan</th><th>Not</th><th></th></tr></thead><tbody>${list.map((r) => `<tr><td class="nw">${r.period_id ? esc(perL(per.period)) : '<b>Tüm dönemler</b>'}</td><td>${esc(svcL(r.service_id))}</td><td>${fromL(r.from_cc_id)}</td><td>${toL(r.to_cc_id)}</td><td class="r nw">${byRule[r.id] ? money(Math.round(byRule[r.id])) : '<span class="muted" title="Bu dönemde eşleşen tutar yok ya da daha özel bir kural geçerli">—</span>'}</td><td><small>${esc(r.note || '')}</small></td><td><a class="vrm" data-rdel="${r.id}" title="Kuralı sil">${ico('x')}</a></td></tr>`).join('')}</tbody></table></div><p class="muted" style="font-size:12px;margin:8px 2px 0">Aynı tutara birden fazla kural uyarsa en özel olan geçerlidir: dönem kuralı › tüm dönemler; hizmet + masraf yeri › yalnız hizmet › yalnız masraf yeri. Kayda bağlı biletler kaydın dağılımını izler, yönlendirilmez.</p>` : '<div class="empty" style="padding:14px">Henüz kural yok. Otomatik dağılım olduğu gibi raporlanıyor.</div>', { icon: 'list', cls: 'wide' })}
      </div>`;
    const f = $('#rtf', box);
    const upd = () => { const v = { service_id: f.service_id.value, from_cc_id: f.from_cc_id.value }; $('#rtp', box).innerHTML = v.service_id || v.from_cc_id ? `Bu kural ${esc(perL(per.period))} döneminde yaklaşık <b>${money(Math.round(prev(v)))}</b> tutarı etkiler.` : 'Hizmet ya da kaynak masraf yerinden en az birini seçin.'; };
    f.service_id.onchange = upd; f.from_cc_id.onchange = upd; upd();
    f.onsubmit = async (e) => {
      e.preventDefault();
      const v = { period_id: f.scope.value === 'per' ? per.id : null, service_id: f.service_id.value || null, from_cc_id: f.from_cc_id.value || null, to_cc_id: f.to_cc_id.value || null, note: f.note.value.trim() || null };
      if (!v.service_id && !v.from_cc_id) return toast('Hizmet ya da kaynak masraf yerinden en az birini seçin.', true);
      if (!v.to_cc_id) return toast('Hedef masraf yerini seçin.', true);
      if (v.to_cc_id === v.from_cc_id) return toast('Kaynak ve hedef aynı olamaz.', true);
      const { error } = await sb.from('itf_route').insert(v); if (error) return toast(trErr(error), true);
      itfCache.clear(); toast('Kural eklendi; dağılım güncellendi.'); draw();
    };
    $$('[data-rdel]', box).forEach((a) => (a.onclick = async () => { if (!confirm('Bu yönlendirme kuralı silinsin mi? Tutar otomatik dağılımdaki yerine döner.')) return; const { error } = await sb.from('itf_route').delete().eq('id', a.dataset.rdel); if (error) return toast(trErr(error), true); itfCache.clear(); toast('Kural silindi.'); draw(); }));
    ctx.xls = () => csvDl(`IT Fatura Yonlendirme ${perL(per.period)}`, [['Hizmet', (r) => svcL(r.service_id)], ['Otomatik Masraf Yeri', (r) => (r.routed_from_cc_id ? ccById(r.routed_from_cc_id)?.code : '') || 'TANIMSIZ'], ['Yönlendirilen Masraf Yeri', (r) => ccById(r.cost_center_id)?.code || ''], ['Yönlendirilen Tanımı', (r) => ccById(r.cost_center_id)?.name || ''], ['Sanal', (r) => (ccById(r.cost_center_id)?.is_virtual ? 'Evet' : '')], ['Tutar (TL)', (r) => numTR(r.amount)]], routed.filter((r) => r.route_id));
  },
  async butce(box, { pers, ctx, draw }) {
    const st = { y: String(new Date().getFullYear() + (new Date().getMonth() >= 8 ? 1 : 0)), n: 3, inc: 0, dim: 'my', ...JSON.parse(sessionStorage.getItem('ssy_itfb') || '{}') };
    const base = pers.slice(0, Math.max(1, +st.n));
    const [al, cost] = await Promise.all([itfAll(itfAllocT(), '*', (q) => q.in('period_id', base.map((p) => p.id))), loadCost()]);
    const dim = DIMS[st.dim]; const keyL = (r) => dim[1](r) || ['_', 'Dağıtılamayan / masraf yeri yok'];
    const g = {}; const at = (r) => { const [k, l] = keyL(r); return (g[k] ||= { k, l, it: 0, plan: 0, cr: 0, other: 0 }); };
    const f = (1 + Number(st.inc || 0) / 100) * 12 / base.length;
    al.forEach((r) => (at(r).it += Number(r.amount) * f));
    const Y = +st.y;
    cost.filter((r) => (r.phase === 'yillik' || (r.phase === 'planlanan' && r.cost_date && dt(r.cost_date).getFullYear() === Y))).forEach((r) => { const w = itemById(r.item_id); const k = w ? kindOf(w) : 'other'; const v = Number(r.allocated_try || 0); const o = at(r); if (r.phase === 'yillik') o.other += v; else if (k === 'plan') o.plan += v; else if (k === 'cr' || k === 'talep') o.cr += v; else o.other += v; });
    const rows = Object.values(g).map((r) => ({ ...r, t: r.it + r.plan + r.cr + r.other })).filter((r) => r.t > 0.5).sort((a, b) => (a.k === '_') - (b.k === '_') || b.t - a.t);
    const T = rows.reduce((a, r) => ({ it: a.it + r.it, plan: a.plan + r.plan, cr: a.cr + r.cr, other: a.other + r.other, t: a.t + r.t }), { it: 0, plan: 0, cr: 0, other: 0, t: 0 });
    box.innerHTML = `<div class="filters"><label class="muted" style="font-size:12.5px">Bütçe yılı</label><select id="by">${[0, 1, 2].map((k) => new Date().getFullYear() + k).map((y) => `<option ${String(y) === st.y ? 'selected' : ''}>${y}</option>`).join('')}</select>
      <label class="muted" style="font-size:12.5px">IT faturası için son</label><select id="bn">${[1, 3, 6, 12].map((n) => `<option value="${n}" ${+st.n === n ? 'selected' : ''}>${n} ay ortalaması</option>`).join('')}</select>
      <label class="muted" style="font-size:12.5px">Beklenen fiyat artışı %</label><input id="binc" type="number" step="1" value="${esc(st.inc)}" style="width:90px">
      <div class="seg" id="bdim">${Object.entries(DIMS).map(([k, v]) => `<a data-k="${k}" class="${k === st.dim ? 'on' : ''}">${v[0]}</a>`).join('')}</div></div>
      <div class="kpis">${repKpi('r', 'money', `${st.y} Toplam IT Bütçesi`, moneyK(T.t), '')}${repKpi('b', 'chart', 'Aylık IT Faturası (yıllık)', moneyK(T.it), `<span class="muted" style="font-size:11.5px">${base.length} ay ort. × 12${+st.inc ? ` · +%${st.inc}` : ''}</span>`)}${repKpi('y', 'folder', 'Projeler', moneyK(T.plan), '<span class="muted" style="font-size:11.5px">planlanan</span>')}${repKpi('g', 'cr', 'Talepler + Bakım', moneyK(T.cr + T.other), '<span class="muted" style="font-size:11.5px">donanım, lisans, geliştirme, bakım</span>')}</div>
      <div class="rgrid" style="margin-top:14px">${repSec(`${st.y} Bütçe Tahmini · ${dim[0]} Bazında`, miniTab([[dim[0], (r) => (r.k === '_' ? `<span class="dn">${esc(r.l)}</span>` : esc(r.l))], ['IT Faturası', (r) => money(Math.round(r.it)), 'r'], ['Projeler', (r) => money(Math.round(r.plan)), 'r'], ['Talepler', (r) => money(Math.round(r.cr)), 'r'], ['Bakım / Diğer', (r) => money(Math.round(r.other)), 'r'], ['Toplam', (r) => `<b>${money(Math.round(r.t))}</b>`, 'r'], ['Pay', (r) => '%' + nTR(T.t ? (r.t / T.t) * 100 : 0, 1), 'r']], [...rows, { k: 'T', l: 'TOPLAM', ...T }], 'Tahmin için veri yok.'), { icon: 'list', cls: 'wide' })}
      ${repSec('Nasıl hesaplanır?', `<ul class="muted" style="font-size:12.5px;line-height:1.7;margin:0;padding-left:18px"><li><b>IT faturası:</b> seçilen son dönemlerin masraf yeri dağılımının aylık ortalaması × 12 × (1 + artış %). İş gücü ve 3. parti biletleri de bu ortalamaya dahildir.</li><li><b>Projeler / Talepler:</b> ${st.y} yılına tarihli <i>planlanan</i> maliyetler (talep kalemleri, geliştirme tahminleri), kayıtların masraf dağılımına göre. Faturada zaten gerçekleşmiş tutarlar burada tekrar sayılmaz.</li><li><b>Bakım:</b> sistem ve lisansların yıllık bakım bedelleri.</li><li>Masraf yeri seçilmemiş tutarlar “Dağıtılamayan” satırındadır.</li></ul>`, { icon: 'eye', cls: 'wide' })}</div>`;
    const save = () => sessionStorage.setItem('ssy_itfb', JSON.stringify(st));
    $('#by', box).onchange = (e) => { st.y = e.target.value; save(); draw(); };
    $('#bn', box).onchange = (e) => { st.n = +e.target.value; save(); draw(); };
    $('#binc', box).onchange = (e) => { st.inc = Number(e.target.value) || 0; save(); draw(); };
    $$('#bdim a', box).forEach((a) => (a.onclick = () => { st.dim = a.dataset.k; save(); draw(); }));
    ctx.xls = () => csvDl(`IT Bütçe Tahmini ${st.y}`, [[dim[0], (r) => r.l], ['IT Faturası', (r) => numTR(r.it)], ['Projeler', (r) => numTR(r.plan)], ['Talepler', (r) => numTR(r.cr)], ['Bakım / Diğer', (r) => numTR(r.other)], ['Toplam', (r) => numTR(r.t)]], [...rows, { l: 'TOPLAM', ...T }]);
  },

  async hizmet(box, { ctx, draw }) {
    const L = S.itfSvc;
    box.innerHTML = repSec(`Hizmet Kataloğu <span class="cnt">${L.length}</span>`, `<p class="muted" style="margin:0 0 10px;font-size:12.5px">Her hizmetin maliyetinin neye göre dağıtılacağını belirler. Fatura ekinden otomatik oluşturulur; gerekirse burada değiştirin. Kişi listesi olmayan hizmetler için varsayılan masraf yeri seçebilirsiniz.</p>
      ${miniTab([['S.No', (s) => s.sno ?? ''], ['Hizmet', (s) => `${esc(s.name)}<br><small class="muted">${esc(s.service_group || '')} · ${esc(s.unit || '')}</small>`], ['Dağıtım Esası', (s) => `<select data-b="${s.id}" class="isel">${opts(ITF_BASIS, s.basis)}</select>`], ['Liste', (s) => `<select data-l="${s.id}" class="isel"><option value="">—</option>${opts(ITF_LISTS, s.list_code || '')}</select>`], ['Varsayılan Masraf Yeri', (s) => `<select data-c="${s.id}" class="isel"><option value="">—</option>${ccOptions(s.cost_center_id)}</select>`]], L, 'Henüz hizmet yok; fatura ekini yükleyin.')}`, { icon: 'gear' });
    const up = async (id, v) => { const { error } = await sb.from('itf_services').update(v).eq('id', id); if (error) return toast(trErr(error), true); await itfServices(); itfCache.clear(); toast('Kaydedildi.'); };
    $$('select[data-b]', box).forEach((s) => (s.onchange = () => up(s.dataset.b, { basis: s.value })));
    $$('select[data-l]', box).forEach((s) => (s.onchange = () => up(s.dataset.l, { list_code: s.value || null })));
    $$('select[data-c]', box).forEach((s) => (s.onchange = () => up(s.dataset.c, { cost_center_id: s.value || null })));
    ctx.xls = () => csvDl('IT Hizmet Kataloğu', [['S.No', (s) => s.sno ?? ''], ['Hizmet', (s) => s.name], ['Grup', (s) => s.service_group || ''], ['Birim', (s) => s.unit || ''], ['Dağıtım Esası', (s) => ITF_BASIS[s.basis]], ['Liste', (s) => s.list_code || ''], ['Varsayılan Masraf Yeri', (s) => (s.cost_center_id ? ccL(s.cost_center_id) : '')]], L);
  },
};


// ---------------------------------------------------------------- BİLDİRİMLER (uygulama içi)
const NK_ICO = { risk: 'shield', atama: 'task', onay: 'check', tamamlandi: 'check', not: 'edit', dokuman: 'clip', sorumlu: 'users', hatirlatma: 'clock', sozlesme: 'doc', gecikme: 'warn' };
const NK_CLS = { risk: 'r', atama: 'b', onay: 'y', tamamlandi: 'g', not: 'b', dokuman: 'b', sorumlu: 'b', hatirlatma: 'y', sozlesme: 'y', gecikme: 'r' };
const ago = (ts) => { const s = (Date.now() - new Date(ts)) / 1000; if (s < 60) return 'şimdi'; if (s < 3600) return Math.floor(s / 60) + ' dk önce'; if (s < 86400) return Math.floor(s / 3600) + ' sa önce'; if (s < 7 * 86400) return Math.floor(s / 86400) + ' gün önce'; return fD(ts); };
const nUnread = () => (S.notifs || []).filter((n) => !n.is_read).length;
async function loadNotifs() {
  const { data, error } = await sb.from('notifications').select('*').order('created_at', { ascending: false }).limit(100);
  if (error) { S.notifs = S.notifs || []; return; }
  S.notifs = data || []; drawBell();
}
// tarihe bağlı hatırlatmalar: her kullanıcı kendi hatırlatmalarını üretir (aynı anahtar bir kez)
async function genReminders() {
  const me = S.me; if (!me) return;
  if (!S.items) await loadItems().catch(() => {});
  const t = today(), d = (v) => Math.round((dt(v) - t) / 864e5), rows = [];
  const add = (kind, key, title, body, link) => rows.push({ user_id: me.id, kind, ref_key: key, title: title.slice(0, 300), body: body ? body.slice(0, 1000) : null, link });
  for (const a of S.actions || []) {
    if (a.assignee_id !== me.id || a.status !== 'acik' || !a.due_date) continue;
    const w = itemById(a.work_item_id), link = w ? '#/kayit/' + w.item_no : '#/aksiyonlar', n = d(a.due_date), ctx = w ? w.title + ' · ' : '';
    if (n < 0) add('gecikme', `alate:${a.id}:${a.due_date}`, `Gecikmiş ${ACT_T[a.action_type]?.toLocaleLowerCase('tr') || 'aksiyon'}: ${a.title}`, `${ctx}son tarih ${fD(a.due_date)} (${-n} gün geçti)`, link);
    else if (n === 0) add('hatirlatma', `atoday:${a.id}:${a.due_date}`, `Bugün son gün: ${a.title}`, ctx + fD(a.due_date), link);
    else if (n === 1) add('hatirlatma', `atom:${a.id}:${a.due_date}`, `Yarın son gün: ${a.title}`, ctx + fD(a.due_date), link);
  }
  for (const w of S.items || []) {
    if (w.owner_id !== me.id || !OPEN(w) || !w.due_date) continue;
    const n = d(w.due_date), link = '#/kayit/' + w.item_no;
    if (n < 0) add('gecikme', `wlate:${w.id}:${w.due_date}`, `Bitiş tarihi geçti: ${w.title}`, `${rc(w)} · bitiş ${fD(w.due_date)} (${-n} gün geçti)`, link);
    else if (n <= 3) add('hatirlatma', `wsoon:${w.id}:${w.due_date}`, `Bitişe ${n === 0 ? 'bugün' : n + ' gün'} kaldı: ${w.title}`, `${rc(w)} · bitiş ${fD(w.due_date)}`, link);
  }
  for (const c of S.contracts || []) {
    const mine = c.owner_id ? c.owner_id === me.id : c.created_by === me.id;
    if (!mine && !isManager()) continue;
    const s = ctrState(c); if (s.k !== 'akt' || s.lvl < 2) continue;
    add('sozlesme', `ctr${s.lvl}:${c.id}:${s.notice || s.end}`, `Sözleşme: ${c.title} — ${s.dl} gün kaldı`, s.sub, '#/sozlesmeler');
  }
  if (rows.length) { const { error } = await sb.from('notifications').upsert(rows, { onConflict: 'user_id,ref_key', ignoreDuplicates: true }); if (error) console.warn(error); }
  await loadNotifs();
}
function nItem(n) {
  return `<a class="nitem ${n.is_read ? '' : 'un'}" data-n="${n.id}"><span class="ic ${NK_CLS[n.kind] || 'b'}">${ico(NK_ICO[n.kind] || 'bell')}</span><div><b>${esc(n.title)}</b>${n.body ? `<small>${esc(n.body)}</small>` : ''}<em>${ago(n.created_at)}</em></div></a>`;
}
async function nOpen(id) {
  const n = (S.notifs || []).find((x) => x.id === id); if (!n) return;
  if (!n.is_read) { n.is_read = true; drawBell(); sb.from('notifications').update({ is_read: true }).eq('id', id).then(() => {}); }
  $('#npanel')?.classList.remove('open');
  if (n.link) location.hash = n.link;
}
async function nReadAll() {
  const ids = (S.notifs || []).filter((n) => !n.is_read).map((n) => n.id); if (!ids.length) return;
  S.notifs.forEach((n) => (n.is_read = true)); drawBell();
  const { error } = await sb.from('notifications').update({ is_read: true }).eq('user_id', S.me.id).eq('is_read', false); if (error) toast(trErr(error), true);
  if (location.hash.startsWith('#/bildirimler')) route();
}
const deskOn = () => 'Notification' in window && Notification.permission === 'granted';
function drawBell() {
  const k = nUnread(), b = $('#nbn'); if (!b) return;
  b.textContent = k > 99 ? '99+' : k; b.style.display = k ? '' : 'none';
  document.title = (k ? `(${k}) ` : '') + 'Kzly SSY';
  const p = $('#npanel'); if (!p || !p.classList.contains('open')) return;
  const L = (S.notifs || []).slice(0, 15);
  p.innerHTML = `<div class="nh"><b>Bildirimler</b>${k ? `<span class="cnt">${k} yeni</span>` : ''}<span class="sp"></span>${k ? '<a id="nall">Tümünü okundu say</a>' : ''}</div>
    <div class="nlist">${L.length ? L.map(nItem).join('') : '<div class="empty" style="padding:22px">Bildirim yok.</div>'}</div>
    <div class="nf"><a href="#/bildirimler">Tüm bildirimler</a>${'Notification' in window && !deskOn() && Notification.permission !== 'denied' ? `<a id="ndesk">${ico('bell')}Masaüstü bildirimlerini aç</a>` : ''}</div>`;
  $$('[data-n]', p).forEach((a) => (a.onclick = (e) => { e.preventDefault(); nOpen(a.dataset.n); }));
  if ($('#nall', p)) $('#nall', p).onclick = (e) => { e.stopPropagation(); nReadAll(); };
  if ($('#ndesk', p)) $('#ndesk', p).onclick = async (e) => { e.stopPropagation(); const r = await Notification.requestPermission(); toast(r === 'granted' ? 'Masaüstü bildirimleri açıldı. Uygulama açık sekmedeyken yeni bildirimler ekranın köşesinde görünür.' : 'Tarayıcı izin vermedi.', r !== 'granted'); drawBell(); };
}
let nTimer, nChan;
function initNotifs() {
  $('#nbtn').onclick = (e) => { e.stopPropagation(); $('#umenu')?.classList.remove('open'); const p = $('#npanel'); p.classList.toggle('open'); drawBell(); };
  $('#npanel').onclick = (e) => e.stopPropagation();
  document.addEventListener('click', () => $('#npanel')?.classList.remove('open'));
  genReminders();
  clearInterval(nTimer); nTimer = setInterval(async () => { await Promise.all([loadActions().catch(() => {}), loadContracts().catch(() => {})]); genReminders(); }, 30 * 60 * 1000);
  if (nChan) sb.removeChannel(nChan);
  nChan = sb.channel('bildirim-' + S.me.id).on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${S.me.id}` }, ({ new: n }) => {
    if ((S.notifs || []).some((x) => x.id === n.id)) return;
    S.notifs = [n, ...(S.notifs || [])]; drawBell();
    if (n.actor_id) { MUT = Date.now(); cacheClear(); } // başkası bir şey değiştirdi: sonraki sayfa taze veri çeksin
    if (n.actor_id) { toast(n.title); if (deskOn() && document.hidden) { try { const dn = new Notification(n.title, { body: n.body || '', tag: n.id }); dn.onclick = () => { window.focus(); nOpen(n.id); dn.close(); }; } catch (e) {} } }
  }).subscribe();
}
// ---------------------------------------------------------------- E-POSTA ÖZETİ
const mailLbl = () => `E-posta özeti: ${S.me?.email_digest === false ? 'Kapalı' : 'Açık'}`;
async function toggleDigest() {
  const on = S.me.email_digest === false;
  const { data, error } = await sb.rpc('set_email_digest', { p_on: on });
  if (error) return toast(trErr(error), true);
  S.me.email_digest = data !== false && on;
  $('#mailL') && ($('#mailL').textContent = mailLbl());
  $('#dgon') && ($('#dgon').checked = S.me.email_digest);
  toast(S.me.email_digest ? 'Günlük e-posta özeti açıldı.' : 'Günlük e-posta özeti kapatıldı.');
}
const digestFn = async (mode) => {
  const { data, error } = await sb.functions.invoke('daily-digest', { body: { mode } });
  if (error) { let m = error.message; try { const j = await error.context.json(); m = j.error || m; } catch (e) {} throw new Error(m); }
  return data;
};
const digestH = (d) => !d?.count ? '<div class="muted" style="padding:6px 0">Bugün için geciken ya da yaklaşan bir işiniz yok; bu durumda e-posta gönderilmez.</div>'
  : d.sections.map((s) => `<div class="dgs"><b>${esc(s.title)} <span class="muted">(${s.rows.length})</span></b>${s.rows.map((r) => `<a class="dgr ${r.late ? 'late' : ''}" href="${esc(r.link || '#/')}"><span>${esc(r.t)}</span>${r.s ? `<small>${esc(r.s)}</small>` : ''}</a>`).join('')}</div>`).join('');
// ---- Veri yedekleri (yalnız yönetici)
const fmtSize = (n) => (n >= 1048576 ? (n / 1048576).toLocaleString('tr-TR', { maximumFractionDigits: 1 }) + ' MB' : Math.max(1, Math.round(n / 1024)).toLocaleString('tr-TR') + ' KB');
const bkVer = (x) => x.verified === true ? `<span class="ok" style="color:var(--ok,#2E9E5B);font-weight:600" title="${esc(x.verify_note || '')}">✓ Doğrulandı</span>`
  : x.verified === false ? `<small class="late" title="${esc(x.verify_note || '')}">✗ Başarısız</small> <button class="btn sm o" data-bkv="${x.id}">Tekrar dene</button>`
  : `<button class="btn sm o" data-bkv="${x.id}" title="Dosyayı açıp deneme olarak geri yükler; canlı veriye dokunmaz">Doğrula</button>`;
async function backupCard(box) {
  if (!box) return;
  const draw = async () => {
    const [{ data: log, error }, { data: set }] = await Promise.all([sb.from('backup_log').select('*').order('created_at', { ascending: false }).limit(20), sb.rpc('backup_settings')]);
    if (error) { box.innerHTML = `<div class="ch">${ico('shield')}Veri Yedekleri</div><div class="muted">${esc(trErr(error))}</div>`; return; }
    const st = set || { mail: true, keep: 12 }, L = log || [], last = L.find((x) => x.status === 'ok');
    const ago = last ? Math.floor((Date.now() - new Date(last.created_at)) / 864e5) : null;
    box.innerHTML = `<div class="ch">${ico('shield')}Veri Yedekleri<span class="sp"></span><button class="btn sm" id="bkrun">${ico('plus')}Şimdi Yedek Al</button></div>
      <p class="muted" style="font-size:12.5px;margin:2px 0 10px">Her <b>pazar 03:00</b>’te tüm veriler otomatik yedeklenir ve uygulamanın özel deposunda saklanır.${st.mail ? ' Yedek dosyası ayrıca yöneticilere e-posta eki olarak gönderilir.' : ''} ${last ? `Son başarılı yedek: <b>${fD(last.created_at)}</b> ${ago === 0 ? '(bugün)' : `(${ago} gün önce)`}.` : '<span class="late">Henüz başarılı yedek yok.</span>'}${ago != null && ago > 8 ? ' <span class="late">Son yedek 8 günden eski, kontrol edin.</span>' : ''}</p>
      <div class="vrow"><label class="chk" style="font-weight:500;font-size:12.5px"><input type="checkbox" id="bkmail" ${st.mail ? 'checked' : ''}>Yedeği yöneticilere e-postayla da gönder</label><span class="sp"></span>
        <label style="font-size:12.5px">Saklanacak yedek sayısı</label><select id="bkkeep" style="width:auto">${[4, 8, 12, 26, 52].map((n) => `<option value="${n}" ${n === Number(st.keep) ? 'selected' : ''}>${n} (${n === 52 ? '1 yıl' : n === 26 ? '6 ay' : n === 12 ? '3 ay' : n === 8 ? '2 ay' : '1 ay'})</option>`).join('')}</select></div>
      ${L.length ? `<div class="tw"><table class="rtab"><thead><tr><th>Tarih</th><th>Tür</th><th class="r">Kayıt</th><th class="r">Boyut</th><th>E-posta</th><th>Doğrulama</th><th></th></tr></thead><tbody>${L.map((x) => `<tr><td class="nw">${fDT(x.created_at)}</td><td>${x.kind === 'elle' ? 'Elle' : 'Otomatik'}</td>${x.status === 'ok'
        ? `<td class="r">${Number(x.row_count || 0).toLocaleString('tr-TR')}</td><td class="r nw">${fmtSize(x.size_bytes || 0)}</td><td>${x.mailed ? '✓ Gönderildi' : x.error ? `<small class="late" title="${esc(x.error)}">Gönderilemedi</small>` : '<small class="muted">—</small>'}</td><td class="nw">${bkVer(x)}</td><td class="nw"><a class="btn sm o" data-bkdl="${esc(x.path)}">${ico('doc')}İndir</a></td>`
        : `<td colspan="5"><small class="late">Hata: ${esc(x.error || '')}</small></td>`}</tr>`).join('')}</tbody></table></div>` : ''}
      <p class="muted" style="font-size:11.5px;margin-top:8px">Yedek, tüm tablolardaki kayıtları (talepler, aksiyonlar, maliyetler, masraf yerleri, sözleşmeler, IT faturaları…) ve doküman dosyalarının listesini içerir; kullanıcı şifreleri ve gizli anahtarlar yer almaz. Kişisel veri içerdiği için indirdiğiniz dosyayı güvenli bir yerde saklayın. Her yedek alındıktan sonra otomatik <b>doğrulanır</b>: dosya açılır ve tüm kayıtlar deneme olarak geri yüklenip sayılır (canlı veriye dokunulmaz); sorun çıkarsa yöneticilere e-posta gider. Geri yükleme gerektiğinde bu dosya kullanılır.</p>`;
    $('#bkrun', box).onclick = async (e) => {
      const b = e.currentTarget; b.disabled = true; b.innerHTML = `${ico('clock')}Yedek alınıyor…`;
      try {
        const { data, error } = await sb.functions.invoke('backup', { body: { mode: 'run' } });
        if (error) { let m = error.message; try { const j = await error.context.json(); m = j.error || m; } catch (x) {} throw new Error(m); }
        toast(`Yedek alındı: ${Number(data.rows).toLocaleString('tr-TR')} kayıt, ${fmtSize(data.size)}.${data.mailed ? ' E-postayla da gönderildi.' : ''}`);
      } catch (err) { toast('Yedek alınamadı: ' + err.message, true); }
      draw();
    };
    const saveSet = async () => { const { error } = await sb.rpc('set_backup_settings', { p: { mail: $('#bkmail', box).checked, keep: Number($('#bkkeep', box).value) } }); if (error) return toast(trErr(error), true); toast('Yedek ayarı kaydedildi.'); draw(); };
    $('#bkmail', box).onchange = saveSet; $('#bkkeep', box).onchange = saveSet;
    $$('[data-bkv]', box).forEach((b) => (b.onclick = async () => {
      b.disabled = true; b.textContent = 'Doğrulanıyor…';
      const { data, error } = await sb.functions.invoke('backup', { body: { mode: 'verify', id: b.dataset.bkv } });
      if (error) { let m = error.message; try { const j = await error.context.json(); m = j.error || m; } catch (e) {} toast(m, true); return draw(); }
      toast(data.ok ? 'Yedek doğrulandı: ' + data.note : 'Doğrulama başarısız: ' + data.note, !data.ok);
      draw();
    }));
    $$('[data-bkdl]', box).forEach((a) => (a.onclick = async () => {
      const { data, error } = await sb.storage.from('yedekler').createSignedUrl(a.dataset.bkdl, 120, { download: true });
      if (error) return toast(/not.?found|Object not found/i.test(error.message) ? 'Bu yedek saklama süresi dolduğu için silinmiş.' : trErr(error), true);
      location.href = data.signedUrl;
    }));
  };
  box.innerHTML = `<div class="ch">${ico('shield')}Veri Yedekleri</div><div class="muted" style="padding:6px 0">Yükleniyor…</div>`;
  draw();
}
async function digestCard(box) {
  const adm = isAdmin();
  box.innerHTML = `<div class="ch">${ico('mail')}Günlük E-posta Özeti<span class="sp"></span><span id="dgst" class="muted" style="font-size:12px">kontrol ediliyor…</span></div>
    <p class="muted" style="font-size:12.5px;margin:0 0 10px"><span id="dgwhen">Hafta içi her gün saat 07:30 itibarıyla</span>, ilgilenmeniz gereken konu varsa e-posta adresinize (${esc(S.me.email)}) kısa bir özet gönderilir: onayınızı bekleyenler, geciken / bugün / yarın biten aksiyonlarınız, bitişi 3 gün içinde olan ya da geçmiş kayıtlarınız ve süresi yaklaşan sözleşmeler.</p>
    <div class="row" style="gap:8px;flex-wrap:wrap;align-items:center"><label class="chk"><input type="checkbox" id="dgon" ${S.me.email_digest === false ? '' : 'checked'}> Bana günlük özet gönder</label><span class="sp"></span>
      <button class="btn o sm" id="dgpv">${ico('eye')}Bugünkü özetimi göster</button><button class="btn sm" id="dgts">${ico('mail')}Bana test e-postası gönder</button>${adm ? `<button class="btn o sm" id="dgrun" title="Bugün özet almamış herkese şimdi gönder">Şimdi herkese gönder</button>` : ''}</div>
    <div id="dgpvb" style="display:none;margin-top:12px"></div><div id="dgadm"></div>`;
  $('#dgon', box).onchange = () => toggleDigest();
  $('#dgpv', box).onclick = async () => {
    const b = $('#dgpvb', box); if (b.style.display !== 'none') { b.style.display = 'none'; return; }
    b.style.display = ''; b.innerHTML = '<div class="muted">Hazırlanıyor…</div>';
    const { data, error } = await sb.rpc('my_digest'); b.innerHTML = error ? `<div class="late">${esc(trErr(error))}</div>` : `<div class="dgbox">${digestH(data)}</div>`;
  };
  const busy = async (btn, fn) => { const h = btn.innerHTML; btn.disabled = true; btn.textContent = 'Gönderiliyor…'; try { await fn(); } catch (e) { toast(e.message || String(e), true); } btn.disabled = false; btn.innerHTML = h; };
  $('#dgts', box).onclick = (e) => busy(e.currentTarget, async () => { const r = await digestFn('test'); toast(`Test e-postası gönderildi: ${r.to}`); draw(); });
  $('#dgrun', box) && ($('#dgrun', box).onclick = (e) => { if (!confirm('Bugün özet almamış ve bekleyen işi olan herkese şimdi e-posta gönderilsin mi?')) return; busy(e.currentTarget, async () => { const r = await digestFn('run'); toast(`${r.sent || 0} kişiye gönderildi${r.failed ? `, ${r.failed} hata` : ''}${r.empty ? ` · ${r.empty} kişinin bekleyen işi yok` : ''}.`, !!r.failed); draw(); }); });
  const draw = async () => {
    let st; try { st = await digestFn('status'); } catch (e) { $('#dgst', box).textContent = 'Durum alınamadı'; return; }
    $('#dgst', box).innerHTML = st.configured ? `<span class="tag t-tamamlandi">Gönderim açık</span>` : `<span class="tag t-bekliyor">Gönderici ayarlanmadı</span>`;
    $('#dgwhen', box).textContent = `${st.days === 'her_gun' ? 'Her gün' : 'Hafta içi her gün'} saat ${st.time || '07:30'} itibarıyla`;
    if (!st.mine || st.mode === 'kapali') $('#dgst', box).innerHTML += ` <span class="tag t-yapilacak" title="Yönetici e-posta özetini şu an yalnızca seçili kişilere gönderiyor">${st.mode === 'kapali' ? 'Gönderim kapalı' : 'Alıcı listesinde değilsiniz'}</span>`;
    $('#dgts', box).disabled = !st.configured; $('#dgrun', box) && ($('#dgrun', box).disabled = !st.configured);
    if (!adm) return;
    S.dgSt = st;
    $('#dgadm', box).innerHTML = `<details class="dgset" id="dgset" ${S.dgOpen ? 'open' : ''}><summary>${ico('gear')}E-posta ayarları <small class="muted">· alıcılar, gönderim saati, SMTP</small></summary><div id="dgsetb" class="muted" style="padding:10px 0">Yükleniyor…</div></details>` + (st.configured ? `<p class="muted" style="font-size:12px;margin:12px 0 6px">Gönderen hesap: ${esc(st.sender || '')}</p>` : `<div class="ccwarn" style="margin-top:12px">${ico('warn')}<span><b>Gmail bağlantısı bekleniyor.</b> Supabase panelinde <b>Edge Functions → Secrets</b> bölümüne <code>GMAIL_USER</code> (gönderen Gmail adresi) ve <code>GMAIL_APP_PASSWORD</code> (Gmail “uygulama şifresi”) eklenince gönderim kendiliğinden başlar.</span></div>`)
      + ((st.log || []).length ? `<div class="tw" style="margin-top:8px"><table class="mtable"><thead><tr><th>Zaman</th><th>Kişi</th><th>Tür</th><th class="r">Konu</th><th>Sonuç</th></tr></thead><tbody>${st.log.map((l) => `<tr><td>${fDT(l.sent_at)}</td><td>${esc(pname(l.user_id))}</td><td>${l.kind === 'test' ? 'Test' : 'Günlük özet'}</td><td class="r">${l.item_count}</td><td>${l.status === 'ok' ? '<span class="tag t-tamamlandi">Gönderildi</span>' : `<span class="tag t-devam" title="${esc(l.error || '')}">Hata</span> <small class="muted">${esc((l.error || '').slice(0, 80))}</small>`}</td></tr>`).join('')}</tbody></table></div>` : '');
    const ds = $('#dgset', box); ds.ontoggle = () => { S.dgOpen = ds.open; if (ds.open && !$('#esf', box)) emailSettings($('#dgsetb', box), draw); }; if (ds.open) emailSettings($('#dgsetb', box), draw);
  };
  draw();
}
const EM_MODE = { secili: 'Yalnızca seçtiğim kişiler', herkes: 'Herkes (özeti açık olan tüm aktif kullanıcılar)', kapali: 'Kapalı (hiç kimseye gönderme)' };
async function emailSettings(host, after) {
  if (!host || host.dataset.busy) return; host.dataset.busy = '1';
  const [{ data: row }, { data: pset }] = await Promise.all([sb.from('app_settings').select('value,updated_at,updated_by').eq('key', 'email').maybeSingle(), sb.rpc('smtp_password_set')]);
  delete host.dataset.busy;
  const v = row?.value || {}, sm = v.smtp || {}, st = S.dgSt || {};
  const rec = new Set(v.recipients || []);
  const people = (S.profiles || []).filter((p) => p.is_active).sort((a, b) => (a.full_name || '').localeCompare(b.full_name || '', 'tr'));
  host.innerHTML = `<form id="esf" class="esf">
    <div class="grid2">
      <div class="fld full"><label>Kimlere gönderilsin?</label><select name="mode">${opts(EM_MODE, v.mode || 'herkes')}</select></div>
      <div class="fld full" id="esrec"><label>Alıcılar</label><div class="esp">${people.map((p) => `<label class="chk"><input type="checkbox" name="rc" value="${p.id}" ${rec.has(p.id) ? 'checked' : ''}> ${esc(p.full_name || p.email)}${p.email_digest === false ? ' <small class="muted">(özeti kapalı)</small>' : ''}</label>`).join('')}</div></div>
      <div class="fld"><label>Gönderim saati (Türkiye)</label><input name="time" type="time" value="${esc(v.time || '07:30')}" required></div>
      <div class="fld"><label>Günler</label><select name="days">${opts({ hafta_ici: 'Hafta içi (Pzt–Cum)', her_gun: 'Her gün' }, v.days || 'hafta_ici')}</select></div>
      <div class="fld full"><label>Uygulama adresi (e-postadaki bağlantılar)</label><input name="app_url" type="url" value="${esc(v.app_url || '')}" placeholder="https://..."></div>
    </div>
    <div class="ch" style="margin:14px 0 6px;font-size:13px">${ico('mail')}SMTP (gönderen hesap)</div>
    <div class="grid2">
      <div class="fld"><label>SMTP sunucusu</label><input name="host" value="${esc(sm.host || 'smtp.gmail.com')}" required></div>
      <div class="fld"><label>Port</label><select name="port">${opts({ 465: '465 (SSL — önerilen)', 587: '587 (STARTTLS)' }, String(sm.port || 465))}</select></div>
      <div class="fld"><label>Kullanıcı (gönderen e-posta)</label><input name="user" type="email" value="${esc(sm.user || '')}" placeholder="${esc(st.sender && !sm.user ? st.sender + ' (Supabase secret)' : 'ornek@gmail.com')}"></div>
      <div class="fld"><label>Gönderen adı</label><input name="from_name" value="${esc(sm.from_name || '')}" placeholder="Kızılay Lojistik SSY"></div>
      <div class="fld full"><label>Şifre / uygulama şifresi</label><input name="pass" type="password" autocomplete="new-password" placeholder="${pset ? '•••••••• kayıtlı — değiştirmek için yeni şifreyi yazın' : st.pass_env ? 'Supabase secret kullanılıyor — burada değiştirmek için yazın' : 'Gmail uygulama şifresi (16 karakter)'}">
        <small class="muted" style="display:block;margin-top:4px">Şifre şifreli kasada (vault) saklanır; kaydedildikten sonra ekranda bir daha gösterilmez.</small></div>
    </div>
    <div class="form-actions"><small class="muted" style="margin-right:auto">${row?.updated_at ? `Son değişiklik: ${fDT(row.updated_at)}${row.updated_by ? ' · ' + esc(pname(row.updated_by)) : ''}` : ''}</small><button class="btn" type="submit">${ico('check')}Ayarları Kaydet</button></div>
  </form>`;
  const f = $('#esf', host);
  const syncRec = () => ($('#esrec', f).style.display = f.mode.value === 'secili' ? '' : 'none');
  f.mode.onchange = syncRec; syncRec();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const rc = $$('input[name=rc]:checked', f).map((x) => x.value);
    if (f.mode.value === 'secili' && !rc.length) return toast('En az bir alıcı seçin ya da “Kapalı”yı seçin.', true);
    const b = $('button[type=submit]', f); b.disabled = true;
    const p = { mode: f.mode.value, recipients: rc, time: f.time.value, days: f.days.value, app_url: f.app_url.value.trim(), smtp: { host: f.host.value.trim(), port: Number(f.port.value), user: f.user.value.trim(), from_name: f.from_name.value.trim() } };
    let { error } = await sb.rpc('set_email_settings', { p });
    if (!error && f.pass.value.trim()) ({ error } = await sb.rpc('set_smtp_password', { p: f.pass.value }));
    b.disabled = false;
    if (error) return toast(trErr(error), true);
    f.pass.value = '';
    toast('E-posta ayarları kaydedildi.');
    after && after();
  };
}

async function viewNotifs(main, q) {
  await loadNotifs();
  const f = q.get('f') || 'tum';
  const L = (S.notifs || []).filter((n) => f === 'tum' || !n.is_read);
  main.innerHTML = `<div class="ph"><div><h1>Bildirimler</h1><p>Size atanan aksiyon ve görevler, onay talepleri, kayıtlarınıza eklenen notlar ve dokümanlar, yaklaşan ve geciken tarihler.</p></div><span class="sp"></span>${nUnread() ? `<button class="btn o" id="nra">${ico('check')}Tümünü okundu say</button>` : ''}</div>
    <div class="filters"><div class="seg"><a href="#/bildirimler" class="${f === 'tum' ? 'on' : ''}">Tümü</a><a href="#/bildirimler?f=yeni" class="${f === 'yeni' ? 'on' : ''}">Okunmamış (${nUnread()})</a></div>
    ${'Notification' in window ? (deskOn() ? '<span class="muted" style="font-size:12.5px">✓ Masaüstü bildirimleri açık</span>' : Notification.permission === 'denied' ? '<span class="muted" style="font-size:12.5px">Masaüstü bildirimleri tarayıcıda engellenmiş (adres çubuğundaki kilit simgesinden açabilirsiniz).</span>' : `<button class="btn o sm" id="nd2">${ico('bell')}Masaüstü bildirimlerini aç</button>`) : ''}</div>
    <div class="card nlist big">${L.length ? L.map(nItem).join('') : '<div class="empty">Bildirim yok.</div>'}</div>
    <p class="muted" style="font-size:12px;margin-top:10px">Son 100 bildirim gösterilir. Tarih hatırlatmaları (yarın / bugün son gün, geciken aksiyonlar, bitişi yaklaşan kayıtlar, sözleşme fesih–yenileme tarihleri) uygulamayı açtığınızda ve açık kaldığı sürece 30 dakikada bir kontrol edilir.</p><div class="card dgcard" id="dgc" style="margin-top:16px"></div>${isAdmin() ? '<div class="card dgcard" id="bkc" style="margin-top:16px"></div>' : ''}`;
  digestCard($('#dgc'));
  isAdmin() && backupCard($('#bkc'));
  $$('[data-n]', main).forEach((a) => (a.onclick = (e) => { e.preventDefault(); nOpen(a.dataset.n); }));
  if ($('#nra')) $('#nra').onclick = nReadAll;
  if ($('#nd2')) $('#nd2').onclick = async () => { await Notification.requestPermission(); route(); };
}

// ---------------------------------------------------------------- YÖNETİM PANELİ (tek ekran dashboard)
const DASH_G = { ozet: ['warn', 'Öne Çıkanlar'], maliyet: ['money', 'Maliyetler'], portfoy: ['list', 'Portföy'] };
async function viewDash(main) {
  bindRepTip();
  const mgr = isManager();
  main.innerHTML = skel(6);
  await Promise.all([loadRefs(), loadItems(), loadActions().catch(() => {})]);
  const [cost, pers] = await Promise.all([loadCost().catch(() => []), mgr ? itfPeriods().catch(() => []) : []]);
  const Y = Number(sessionStorage.getItem('ssy_dash_y') || new Date().getFullYear());
  const G = DASH_G[sessionStorage.getItem('ssy_dash_g')] ? sessionStorage.getItem('ssy_dash_g') : 'ozet';
  const t = today(), yS = new Date(Y, 0, 1), yE = new Date(Y + 1, 0, 1);
  const inY = (v) => { if (!v) return false; const d = dt(v); return d >= yS && d < yE; };
  // IT faturası
  const yPers = pers.filter((p) => dt(p.period).getFullYear() === Y).sort((a, b) => a.period.localeCompare(b.period));
  const [alloc, lastLines, prevLines] = mgr && pers.length ? await Promise.all([
    yPers.length ? itfAll(itfAllocT(), '*', (q) => q.in('period_id', yPers.map((p) => p.id))) : [],
    itfAll('itf_lines', 'service_id,amount', (q) => q.eq('period_id', pers[0].id)),
    pers[1] ? itfAll('itf_lines', 'service_id,amount', (q) => q.eq('period_id', pers[1].id)) : [],
    itfServices().catch(() => []),
  ]) : [[], [], []];
  const invT = (p) => Number(p.invoice_total || 0);
  const itfYear = yPers.reduce((a, p) => a + invT(p), 0);
  const lastP = pers[0], prevP = pers[1];
  // proje ve talep maliyetleri (gerçekleşen, bu yıl)
  const realY = cost.filter((r) => r.phase === 'gerceklesen' && inY(r.cost_date));
  const realT = realY.reduce((a, r) => a + Number(r.allocated_try || 0), 0);
  const planY = cost.filter((r) => r.phase === 'planlanan' && inY(r.cost_date)).reduce((a, r) => a + Number(r.allocated_try || 0), 0);
  const maint = cost.filter((r) => r.phase === 'yillik').reduce((a, r) => a + Number(r.allocated_try || 0), 0);
  // aylık seri
  const ms = Array.from({ length: 12 }, (_, i) => new Date(Y, i, 1));
  const monthly = ms.map((m) => { const e = new Date(Y, m.getMonth() + 1, 1); const p = yPers.find((x) => dt(x.period).getMonth() === m.getMonth());
    return { label: MON_TR[m.getMonth()].slice(0, 3), full: `${MON_TR[m.getMonth()]} ${Y}`, vals: [p ? invT(p) : 0, realY.filter((r) => { const d = dt(r.cost_date); return d >= m && d < e; }).reduce((a, r) => a + Number(r.allocated_try || 0), 0)] }; });
  // masraf yeri bazında yıllık IT maliyeti
  const ccSum = {}; const addCc = (id, v) => { const k = id || '_'; ccSum[k] = (ccSum[k] || 0) + v; };
  alloc.forEach((r) => addCc(r.cost_center_id, Number(r.amount)));
  realY.forEach((r) => addCc(r.cost_center_id, Number(r.allocated_try || 0)));
  const ccRows = Object.entries(ccSum).filter(([k]) => k !== '_').map(([k, v]) => { const c = ccById(k); return { label: c ? c.name || c.code : 'Tanımsız', sub: c ? c.code : '', v, tip: `${ccL(k)}: ${money(Math.round(v))}` }; }).sort((a, b) => b.v - a.v).slice(0, 10);
  const unalloc = ccSum._ || 0;
  // hizmet grupları (son fatura)
  const grp = {}; lastLines.forEach((l) => { const s = S.itfSvcMap?.[l.service_id] || {}; const g = s.service_group || (s.basis === 'ucuncu' ? '3. Parti' : 'Diğer'); grp[g] = (grp[g] || 0) + Number(l.amount); });
  // portföy
  const all = S.items || [], open = all.filter(OPEN), late = open.filter(isLate), blocked = open.filter((w) => w.is_blocked);
  const acts = (S.actions || []).filter((a) => a.status === 'acik'), actLateL = acts.filter(actLate), appr = acts.filter((a) => a.action_type === 'onay');
  const ctrs = (S.contracts || []).map((c) => ({ c, s: ctrState(c) }));
  const ctrNeedL = ctrs.filter((x) => x.s.k === 'akt' && x.s.lvl >= 2);
  const stK = Object.keys(STATUS).map((k) => ({ k, n: STATUS[k], c: STATUS_COLOR[k] }));
  const kinds = ['plan', 'cr', 'talep'];
  const crs = (await sb.from('change_requests').select('work_item_id,stage')).data || [];
  // yaklaşan 30 gün
  const lim = new Date(t); lim.setDate(lim.getDate() + 30);
  const up = [];
  acts.filter((a) => a.due_date && dt(a.due_date) <= lim && (mgr || a.assignee_id === S.me.id)).forEach((a) => { const w = itemById(a.work_item_id); up.push({ d: a.due_date, ic: a.action_type === 'onay' ? 'check' : 'task', t: a.title, s: `${ACT_T[a.action_type]} · ${pname(a.assignee_id)}${w ? ' · ' + rc(w) : ''}`, h: w ? '#/kayit/' + w.item_no : '#/aksiyonlar' }); });
  open.filter((w) => w.due_date && dt(w.due_date) <= lim && (mgr || w.owner_id === S.me.id)).forEach((w) => up.push({ d: w.due_date, ic: 'folder', t: w.title, s: `${rc(w)} bitiş · ${pname(w.owner_id)}`, h: '#/kayit/' + w.item_no }));
  ctrs.filter((x) => x.s.k === 'akt' && x.s.dl != null && x.s.dl <= 30).forEach((x) => up.push({ d: isoD(new Date(t.getTime() + x.s.dl * 864e5)), ic: 'doc', t: x.c.title, s: x.s.sub, h: '#/sozlesmeler' }));
  up.sort((a, b) => a.d.localeCompare(b.d));
  const upRow = (x) => `<a href="${x.h}"><span class="ic b">${ico(x.ic)}</span><div><b>${esc(x.t)}</b><small>${esc(x.s)}</small></div><em>${dLbl(x.d)}</em></a>`;
  const dLbl = (d) => { const n = Math.round((dt(d) - t) / 864e5); return n < 0 ? `<span class="dn">${-n} gün gecikti</span>` : n === 0 ? '<span class="dn">bugün</span>' : n === 1 ? 'yarın' : `${n} gün`; };
  const alerts = [
    late.length && ['r', 'warn', `${late.length} kaydın bitiş tarihi geçti`, '#/kayitlar'],
    blocked.length && ['r', 'lock', `${blocked.length} kayıt tıkalı`, '#/kayitlar'],
    actLateL.length && ['r', 'clock', `${actLateL.length} aksiyon gecikmiş`, '#/aksiyonlar'],
    appr.length && ['y', 'check', `${appr.length} onay bekliyor`, '#/aksiyonlar'],
    ctrNeedL.length && ['y', 'doc', `${ctrNeedL.length} sözleşmede 30 gün içinde fesih / yenileme kararı gerekiyor`, '#/sozlesmeler'],
    mgr && lastP && prevP && invT(prevP) && (invT(lastP) - invT(prevP)) / invT(prevP) > 0.03 && ['y', 'money', `IT faturası ${perL(lastP.period)} ayında %${nTR(((invT(lastP) - invT(prevP)) / invT(prevP)) * 100, 1)} arttı`, `#/it-fatura?t=ozet&d=${lastP.id}`],
    mgr && unalloc > 1 && ['y', 'folder', `${money(Math.round(unalloc))} IT maliyeti masraf yerine dağıtılamadı`, '#/it-fatura?t=dagilim'],
  ].filter(Boolean);
  const w7 = new Date(t); w7.setDate(w7.getDate() + 7); const b7 = new Date(t); b7.setDate(b7.getDate() - 7);
  const mineA = (a) => mgr || a.assignee_id === S.me.id, mineW = (w) => mgr || w.owner_id === S.me.id;
  const pulse = [
    ['task', 'Bu hafta bitecek aksiyon', acts.filter((a) => mineA(a) && a.due_date && dt(a.due_date) >= t && dt(a.due_date) <= w7).length, '#/aksiyonlar'],
    ['folder', 'Bu hafta bitecek kayıt', open.filter((w) => mineW(w) && w.due_date && dt(w.due_date) >= t && dt(w.due_date) <= w7).length, '#/kayitlar'],
    ['check', 'Son 7 günde biten aksiyon', (S.actions || []).filter((a) => mineA(a) && a.status === 'tamamlandi' && a.completed_at && new Date(a.completed_at) >= b7).length, '#/aksiyonlar'],
    ['star', 'Son 7 günde tamamlanan kayıt', all.filter((w) => mineW(w) && w.status === 'tamamlandi' && w.completed_at && new Date(w.completed_at) >= b7).length, '#/kayitlar'],
  ];
  const pulseH = `<div class="pulse"><h4>Haftalık Nabız</h4><div class="pgrid">${pulse.map(([i, l, n, h]) => `<a href="${h}"><span class="ic ${n ? 'b' : 'g'}">${ico(i)}</span><b>${n}</b><small>${l}</small></a>`).join('')}</div></div>`;
  const mVals = monthly.map((m) => (mgr ? m.vals[0] + m.vals[1] : m.vals[1])), mHas = mVals.filter((v) => v > 0);
  const mAvg = mHas.length ? mHas.reduce((a, v) => a + v, 0) / mHas.length : 0, mMaxI = mVals.indexOf(Math.max(...mVals));
  const years = [...new Set([new Date().getFullYear(), ...pers.map((p) => dt(p.period).getFullYear())])].sort((a, b) => b - a);
  main.innerHTML = `<div class="ph noprint dph"><span class="sp"></span>
      <select id="dy" class="isel" style="padding:8px 11px">${years.map((y) => `<option ${y === Y ? 'selected' : ''}>${y}</option>`).join('')}</select><button class="btn o" id="dprint">${ico('doc')}Yazdır / PDF</button></div>
    <div class="rep dash" id="rep">${repHead('Yönetim Paneli', `IT maliyetleri, proje ve talep portföyü, aksiyonlar ve sözleşmeler · ${Y} · ${new Date().toLocaleDateString('tr-TR')} itibarıyla`)}
    <div class="kpis k6">
      ${mgr ? repKpi('r', 'money', `${Y} IT Maliyeti`, moneyK(itfYear + realT), `<small>fatura ${moneyK(itfYear)} · proje/talep ${moneyK(realT)}</small>`) : repKpi('r', 'money', `${Y} Proje / Talep Maliyeti`, moneyK(realT), '<small>gerçekleşen</small>')}
      ${mgr ? repKpi('b', 'device', 'Son IT Faturası', lastP ? moneyK(invT(lastP)) : '—', lastP ? `<small>${perL(lastP.period)}${prevP ? ' · ' + dlt(invT(lastP), invT(prevP), { money: true }) : ''}</small>` : '<small>fatura yüklenmedi</small>') : repKpi('b', 'chart', 'Planlanan Maliyet', moneyK(planY), `<small>${Y} talepleri</small>`)}
      ${repKpi('b', 'list', 'Açık Kayıt', open.length, `<small>${open.filter((w) => kindOf(w) === 'plan').length} proje/plan · ${open.filter((w) => w.item_type === 'cr').length} talep</small>`)}
      ${repKpi(late.length ? 'r' : 'g', 'warn', 'Geciken Kayıt', late.length, blocked.length ? `<span class="dn">${blocked.length} tıkalı</span>` : '<small>tıkalı kayıt yok</small>')}
      ${repKpi(actLateL.length ? 'r' : 'g', 'check', 'Açık Aksiyon', acts.length, `<small>${actLateL.length} gecikmiş · ${appr.length} onay</small>`)}
      ${repKpi(ctrNeedL.length ? 'y' : 'g', 'doc', 'Karar Bekleyen Sözleşme', ctrNeedL.length, `<small>${ctrs.filter((x) => x.s.k === 'akt' || x.s.k === 'sur').length} aktif sözleşme</small>`)}
    </div>
    <div class="ptabs rtabs noprint dtabs">${Object.entries(DASH_G).map(([k, v]) => `<a data-g="${k}" class="${k === G ? 'on' : ''}">${ico(v[0])}${v[1]}</a>`).join('')}</div>
    <div class="rgrid dgrp" data-g="ozet">
      ${repSec('Dikkat Gerektirenler', (alerts.length ? `<div class="dal">${alerts.map(([c, i, txt, h]) => `<a class="dali" href="${h}"><span class="ic ${c}">${ico(i)}</span><span>${txt}</span>${ico('right')}</a>`).join('')}</div>` : '<div class="empty" style="padding:14px">Her şey yolunda.</div>') + pulseH, { icon: 'warn' })}
      ${repSec('Önümüzdeki 30 Gün', up.length ? `<div class="dup">${up.slice(0, 6).map(upRow).join('')}${up.length > 6 ? `<details class="dmore"><summary><span class="o">Tümünü gör (+${up.length - 6})</span><span class="c">Daha az göster</span></summary>${up.slice(6, 40).map(upRow).join('')}${up.length > 40 ? `<p class="muted" style="font-size:12px;margin:6px 0 0">+${up.length - 40} kayıt daha</p>` : ''}</details>` : ''}</div>` : '<div class="empty" style="padding:14px">30 gün içinde tarih yok.</div>', { icon: 'clock' })}
    </div>
    <div class="rgrid dgrp" data-g="maliyet">
      ${repSec(`${Y} Aylık Maliyet`, colChart(mgr ? monthly : monthly.map((m) => ({ ...m, vals: [m.vals[1]] })), mgr ? [{ name: 'IT Faturası', color: SER[0] }, { name: 'Proje ve Talepler (gerçekleşen)', color: SER[1] }] : [{ name: 'Proje ve Talepler (gerçekleşen)', color: SER[0] }], { money: true, stack: true, avg: mHas.length > 1 ? mAvg : 0, h: 240, head: [[`${Y} toplamı`, moneyK(mVals.reduce((a, v) => a + v, 0))], [`Aylık ortalama (${mHas.length} ay)`, mHas.length ? moneyK(mAvg) : '—'], ['En yüksek ay', mHas.length ? `${monthly[mMaxI].full} · ${moneyK(mVals[mMaxI])}` : '—']] }), { icon: 'chart', cls: 'wide' })}
      ${mgr ? repSec(`${Y} IT Maliyeti · Masraf Yeri (ilk 10)`, hbars(ccRows, { money: true, empty: 'Masraf yerine dağıtılmış maliyet yok.' }) + (unalloc > 1 ? `<p class="muted" style="font-size:12px;margin:8px 0 0">Dağıtılamayan: ${money(Math.round(unalloc))} · <a href="#/it-fatura?t=dagilim">ayrıntı</a></p>` : ''), { icon: 'folder' }) : ''}
      ${mgr ? repSec(`IT Faturası · Hizmet Grubu${lastP ? ' (' + perL(lastP.period) + ')' : ''}`, hbars(Object.entries(grp).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ label: k, v })), { money: true, empty: 'Henüz fatura yüklenmedi.' }), { icon: 'device' }) : ''}
      ${repSec('Projelere Göre Maliyet', projCostTable(costByItem(cost), { limit: 8 }), { icon: 'folder' })}
      ${repSec('Maliyet Özeti', `<div class="rsum dsum"><div><small>Planlanan (${Y})</small><b>${moneyK(planY)}</b></div><div><small>Gerçekleşen (${Y})</small><b>${moneyK(realT)}</b></div><div><small>Yıllık bakım</small><b>${moneyK(maint)}</b></div>${mgr ? `<div><small>IT faturası (${Y})</small><b>${moneyK(itfYear)}</b><em>${yPers.length} ay</em></div><div><small>Tahmini yıllık IT faturası</small><b>${yPers.length ? moneyK((itfYear / yPers.length) * 12) : '—'}</b><em><a href="#/it-fatura?t=butce">bütçe tahmini →</a></em></div>` : ''}</div>`, { icon: 'money', cls: 'wide' })}
    </div>
    <div class="rgrid dgrp" data-g="portfoy">
      ${repSec('Portföy Durumu', sbars(kinds.map((k) => ({ label: KIND_L[k], href: k === 'plan' ? '#/kayitlar' : `#/kayitlar?tur=${k}`, p: Object.fromEntries(Object.keys(STATUS).map((s) => [s, all.filter((w) => kindOf(w) === k && w.status === s).length])) })), stK), { icon: 'list' })}
      ${repSec('Talep Aşamaları', hbars(Object.entries(CR_STAGES).map(([k, l]) => ({ label: l, v: crs.filter((c) => c.stage === k && OPEN(itemById(c.work_item_id) || {})).length })).filter((x) => x.v), { empty: 'Açık talep yok.' }), { icon: 'cr' })}
    </div>
    </div>`;
  const showG = (g) => { $$('.dgrp', main).forEach((x) => x.classList.toggle('off', x.dataset.g !== g)); $$('.dtabs a', main).forEach((a) => a.classList.toggle('on', a.dataset.g === g)); sessionStorage.setItem('ssy_dash_g', g); renderCharts($('#rep')); };
  const rh = $('#rep .rhead', main), dph = $('.dph', main); if (rh && dph) rh.appendChild(dph);
  $$('.dtabs a', main).forEach((a) => (a.onclick = () => showG(a.dataset.g)));
  showG(G);
  $('#dy').onchange = (e) => { sessionStorage.setItem('ssy_dash_y', e.target.value); route(); };
  $('#dprint').onclick = () => window.print();
  renderCharts($('#rep'));
}

// ---------------------------------------------------------------- HIZLI DURUM
function quickStatus(btn) {
  const open = document.querySelector('.qspop'); if (open) { const same = open.dataset.for === btn.dataset.qs; open.remove(); if (same) return; }
  const w = itemById(btn.dataset.qs); if (!w) return;
  const pop = document.createElement('div');
  pop.className = 'qspop'; pop.dataset.for = w.id; pop.setAttribute('role', 'menu');
  pop.innerHTML = `<div class="qh">${esc(rc(w))} · Durum</div>` + Object.entries(STATUS).map(([k, l]) => `<button type="button" role="menuitem" data-s="${k}" class="${k === w.status ? 'on' : ''}"><i style="background:${STATUS_COLOR[k]}"></i>${l}${k === w.status ? ico('check') : ''}</button>`).join('');
  document.body.appendChild(pop);
  const r = btn.getBoundingClientRect(), ph = pop.offsetHeight, pw = pop.offsetWidth;
  pop.style.left = Math.max(8, Math.min(r.left, innerWidth - pw - 8)) + 'px';
  pop.style.top = (r.bottom + ph + 8 > innerHeight && r.top - ph - 6 > 0 ? r.top - ph - 6 : r.bottom + 6) + 'px';
  const close = () => { pop.remove(); document.removeEventListener('click', out, true); removeEventListener('scroll', close, true); document.removeEventListener('keydown', esc1); };
  const out = (e) => { if (!pop.contains(e.target) && !btn.contains(e.target)) close(); };
  const esc1 = (e) => { if (e.key === 'Escape') close(); };
  setTimeout(() => { document.addEventListener('click', out, true); addEventListener('scroll', close, true); document.addEventListener('keydown', esc1); });
  $('button', pop)?.focus();
  pop.onclick = async (e) => {
    const b = e.target.closest('[data-s]'); if (!b) return;
    const st = b.dataset.s; close();
    if (st === w.status) return;
    if (['tamamlandi', 'iptal'].includes(st) && S.actions.some((a) => a.work_item_id === w.id && a.status === 'acik') && !confirm(`${rc(w)} için bekleyen aksiyonlar var. Yine de "${STATUS[st]}" yapılsın mı?`)) return;
    btn.disabled = true;
    const { error } = await sb.from('work_items').update({ status: st }).eq('id', w.id);
    btn.disabled = false;
    if (error) return toast(trErr(error), true);
    const old = w.status; w.status = st;
    $$(`[data-qs="${w.id}"]`).forEach((x) => (x.outerHTML = tagQ(w)));
    $$(`[data-qs="${w.id}"]`).forEach((x) => (x.onclick = (ev) => { ev.stopPropagation(); quickStatus(x); }));
    toast(`${rc(w)}: ${STATUS[old]} → ${STATUS[st]}`);
    renderSide();
  };
}

// ---------------------------------------------------------------- HIZLI ARAMA (Ctrl+K)
const trLow = (x) => String(x || '').toLocaleLowerCase('tr-TR');
function closeCmdK() { document.querySelector('.cmdk-bg')?.remove(); }
function openCmdK() {
  if (!S.me || document.querySelector('.cmdk-bg')) return;
  const bg = document.createElement('div');
  bg.className = 'cmdk-bg';
  bg.innerHTML = `<div class="cmdk" role="dialog" aria-label="Hızlı arama"><div class="cki">${ico('search')}<input id="ckq" placeholder="Kayıt, aksiyon, sözleşme, tedarikçi, masraf yeri veya sayfa ara…" autocomplete="off" spellcheck="false"><kbd>Esc</kbd></div><div class="ckl" id="ckl"></div><div class="ckf"><span><kbd>↑</kbd><kbd>↓</kbd> seç</span><span><kbd>Enter</kbd> aç</span><span><kbd>Ctrl</kbd><kbd>K</kbd> her yerden</span></div></div>`;
  document.body.appendChild(bg);
  bg.onclick = (e) => { if (e.target === bg) closeCmdK(); };
  const inp = $('#ckq', bg), list = $('#ckl', bg);
  const pages = MENU.filter((m) => m[0] !== 'grp' && (m[3] !== 'admin' || isAdmin()) && (m[3] !== 'mgr' || isManager())).map((m) => ({ g: 'Sayfalar', i: m[0], t: m[1], s: '', h: m[2], k: trLow(m[1]) }));
  const items = (S.items || []).map((w) => ({ g: 'Kayıtlar', i: w.item_type === 'cr' ? 'cr' : w.item_type === 'talep' ? 'cart' : 'list', t: `${rc(w)} · ${w.title}`, s: `${TYPES[w.item_type] || ''} · ${STATUS[w.status] || ''}`, h: '#/kayit/' + w.item_no, k: trLow(rc(w) + ' ' + w.title + ' ' + (w.description || '')), open: OPEN(w), d: w.last_update_at }));
  const acts = (S.actions || []).map((a) => { const w = a.work_item_id ? itemById(a.work_item_id) : null; return { g: 'Aksiyonlar', i: 'check', t: a.title, s: `${a.status === 'acik' ? 'Açık' : 'Kapalı'}${a.due_date ? ' · ' + fD(a.due_date) : ''}${w ? ' · ' + rc(w) : ''}`, h: w ? '#/kayit/' + w.item_no : '#/aksiyonlar', k: trLow(a.title + ' ' + (a.description || '')), open: a.status === 'acik' }; });
  const ctrs = (S.contracts || []).map((c) => ({ g: 'Sözleşmeler', i: 'doc', t: c.title, s: [c.contract_no, c.vendor_id ? vendName(c.vendor_id) : ''].filter(Boolean).join(' · '), h: '#/sozlesmeler', k: trLow(c.title + ' ' + (c.contract_no || '') + ' ' + (c.vendor_id ? vendName(c.vendor_id) : '')) }));
  const vends = (S.vendors || []).map((v) => ({ g: 'Tedarikçiler', i: 'truck', t: v.name, s: v.tax_no ? 'VKN ' + v.tax_no : '', h: '#/tedarikci/' + v.id, k: trLow(v.name + ' ' + (v.tax_no || '')) }));
  const ccs = (S.ccs || []).map((c) => ({ g: 'Masraf Yerleri', i: 'money', t: ccName(c), s: [c.fin_center_name, c.umbrella_name].filter(Boolean).join(' · '), h: '#/masraf-merkezleri', k: trLow([c.code, c.name, c.fin_center_code, c.fin_center_name, c.umbrella_name].join(' ')) }));
  const all = [...pages, ...items, ...acts, ...ctrs, ...vends, ...ccs];
  let res = [], sel = 0;
  const hl = (t, q) => { if (!q) return esc(t); const i = trLow(t).indexOf(q); return i < 0 ? esc(t) : esc(t.slice(0, i)) + '<mark>' + esc(t.slice(i, i + q.length)) + '</mark>' + esc(t.slice(i + q.length)); };
  const draw = () => {
    const q = trLow(inp.value.trim()), words = q.split(/\s+/).filter(Boolean);
    if (!q) {
      const recent = items.filter((x) => x.open).sort((a, b) => String(b.d || '').localeCompare(String(a.d || ''))).slice(0, 6).map((x) => ({ ...x, g: 'Son güncellenen kayıtlar' }));
      res = [...recent, ...pages.slice(0, 8)];
    } else {
      const lim = {}; res = [];
      all.forEach((x) => { if (!words.every((wd) => x.k.includes(wd))) return; lim[x.g] = (lim[x.g] || 0) + 1; if (lim[x.g] <= (x.g === 'Kayıtlar' ? 12 : 6)) res.push({ ...x, sc: (x.k.startsWith(q) ? 0 : 1) + (x.open === false ? 0.5 : 0) }); });
      const order = ['Sayfalar', 'Kayıtlar', 'Aksiyonlar', 'Sözleşmeler', 'Tedarikçiler', 'Masraf Yerleri'];
      res.sort((a, b) => order.indexOf(a.g) - order.indexOf(b.g) || a.sc - b.sc);
    }
    sel = Math.min(sel, Math.max(0, res.length - 1));
    let g = '';
    list.innerHTML = res.length ? res.map((x, i) => `${x.g !== g ? `<div class="ckg">${esc((g = x.g))}</div>` : ''}<a class="cko ${i === sel ? 'on' : ''}" data-i="${i}" href="${x.h}">${ico(x.i)}<span><b>${hl(x.t, words[0])}</b>${x.s ? `<small>${esc(x.s)}</small>` : ''}</span></a>`).join('') : `<div class="ckn">“${esc(inp.value)}” için sonuç bulunamadı.</div>`;
  };
  const go = (i) => { const x = res[i]; if (!x) return; closeCmdK(); if (location.hash === x.h) route(); else location.hash = x.h; };
  inp.oninput = () => { sel = 0; draw(); };
  inp.onkeydown = (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + res.length) % Math.max(1, res.length); draw(); $('.cko.on', list)?.scrollIntoView({ block: 'nearest' }); }
    else if (e.key === 'Enter') { e.preventDefault(); go(sel); }
    else if (e.key === 'Escape') { e.preventDefault(); closeCmdK(); }
  };
  list.onclick = (e) => { const a = e.target.closest('.cko'); if (!a) return; e.preventDefault(); go(+a.dataset.i); };
  list.onmousemove = (e) => { const a = e.target.closest('.cko'); if (a && +a.dataset.i !== sel) { sel = +a.dataset.i; $$('.cko', list).forEach((x) => x.classList.toggle('on', +x.dataset.i === sel)); } };
  draw(); inp.focus();
}
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); document.querySelector('.cmdk-bg') ? closeCmdK() : openCmdK(); }
  else if (e.key === '/' && !e.ctrlKey && !e.metaKey && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '') && !document.activeElement?.isContentEditable && !document.querySelector('.modal-bg,.cmdk-bg')) { e.preventDefault(); openCmdK(); }
});

// ---------------------------------------------------------------- TOPLU MASRAF YERİ ATAMA
async function bulkAlloc(after) {
  await loadCC();
  if (!(S.ccs || []).length) return toast(isManager() ? 'Önce “Masraf Merkezleri” sayfasından masraf yerlerini tanımlayın.' : 'Henüz masraf yeri tanımlanmamış. Yöneticinize başvurun.', true);
  await loadItems();
  const { data, error } = await sb.from('cost_allocations').select('target_id').eq('target', 'kayit');
  if (error) return toast(trErr(error), true);
  const own = new Set((data || []).map((x) => x.target_id));
  const eff = (w) => { let p = w, n = 0; while (p && n++ < 20) { if (own.has(p.id)) return p; p = itemById(p.parent_id); } return null; };
  const cands = (S.items || []).filter((w) => canEdit(w)).sort((a, b) => (a.ref_seq || a.item_no) - (b.ref_seq || b.item_no));
  const picked = new Set();
  const { f, close } = modal(`${mHead('money', 'Toplu Masraf Yeri Atama')}
    <p class="almeta">Seçtiğiniz kayıtlara tek seferde masraf yeri (%100) atanır. Alt kayıtlar (talepler, satın almalar) masraf yerini bağlı oldukları projeden otomatik alır; çoğu zaman yalnızca projeye atamak yeterlidir.</p>
    <div class="grid2"><div class="fld"><label>Masraf Yeri *</label><select id="bcc" required><option value="">— Masraf yeri seçin</option>${ccOptions('')}</select></div>
      <div class="fld"><label>PYI Proje (isteğe bağlı)</label><select id="bpj" disabled><option value="">— Yok</option></select></div></div>
    <div class="filters bfil"><input id="bq" placeholder="Kayıt ara…"><select id="bty"><option value="">Tür: Tümü</option>${opts(TYPES, '')}</select>
      <label class="chk"><input type="checkbox" id="bclosed"> Kapalıları da göster</label><label class="chk"><input type="checkbox" id="bhas"> Masraf yeri olanları da göster</label></div>
    <div class="blist" id="bl"></div>
    <div class="form-actions"><span id="bsum" class="muted"></span><span class="sp"></span><button type="button" class="btn o" data-close>Vazgeç</button><button class="btn" type="submit" id="bgo">${ico('check')}Ata</button></div>`, 760);
  const fl = { q: '', t: '', closed: false, has: false };
  const vis = () => cands.filter((w) => (fl.closed || OPEN(w)) && (fl.has || !eff(w)) && (!fl.t || w.item_type === fl.t) && (!fl.q || trLow(rc(w) + ' ' + w.title).includes(trLow(fl.q))));
  const sum = () => { $('#bsum', f).textContent = picked.size ? `${picked.size} kayıt seçildi` : 'Kayıt seçin'; $('#bgo', f).disabled = !picked.size; };
  const draw = () => {
    const v = vis();
    $('#bl', f).innerHTML = v.length ? `<label class="bro bhd"><input type="checkbox" id="ball" ${v.every((w) => picked.has(w.id)) ? 'checked' : ''}><span>Görünenlerin tümünü seç (${v.length})</span></label>` + v.map((w) => { const e = eff(w); return `<label class="bro"><input type="checkbox" data-b="${w.id}" ${picked.has(w.id) ? 'checked' : ''}><span class="code">${rc(w)}</span><span class="bt">${esc(w.title)}<small>${TYPES[w.item_type]} · ${STATUS[w.status]}</small></span>${e ? `<span class="tag ${e.id === w.id ? 't-test' : 't-yapilacak'}">${e.id === w.id ? 'Tanımlı' : 'Üstten: ' + esc(rc(e))}</span>` : '<span class="tag t-bekliyor">Tanımsız</span>'}</label>`; }).join('')
      : `<div class="empty">${cands.length ? 'Masraf yeri eksik kayıt kalmadı. Tümünü görmek için yukarıdaki kutuları işaretleyin.' : 'Düzenleme yetkiniz olan kayıt yok.'}</div>`;
    $$('[data-b]', f).forEach((c) => (c.onchange = () => { c.checked ? picked.add(c.dataset.b) : picked.delete(c.dataset.b); $('#ball', f) && ($('#ball', f).checked = vis().every((w) => picked.has(w.id))); sum(); }));
    $('#ball', f) && ($('#ball', f).onchange = (e) => { vis().forEach((w) => (e.target.checked ? picked.add(w.id) : picked.delete(w.id))); draw(); });
    sum();
  };
  $('#bcc', f).onchange = (e) => { const pjs = e.target.value ? ccProjects(e.target.value) : []; const s2 = $('#bpj', f); s2.innerHTML = `<option value="">— Yok</option>${pjs.map((p) => `<option value="${p.id}" ${pjs.length === 1 ? 'selected' : ''}>${esc(p.code)} · ${esc(p.name)}</option>`).join('')}`; s2.disabled = !pjs.length; };
  $('#bq', f).oninput = (e) => { fl.q = e.target.value.trim(); draw(); };
  $('#bty', f).onchange = (e) => { fl.t = e.target.value; draw(); };
  $('#bclosed', f).onchange = (e) => { fl.closed = e.target.checked; draw(); };
  $('#bhas', f).onchange = (e) => { fl.has = e.target.checked; draw(); };
  f.onsubmit = async (e) => {
    e.preventDefault();
    const cc = $('#bcc', f).value, pj = $('#bpj', f).value || null;
    if (!cc) return toast('Masraf yeri seçin.', true);
    if (!picked.size) return toast('En az bir kayıt seçin.', true);
    const over = [...picked].filter((id) => own.has(id)).length;
    if (over && !confirm(`${over} kaydın mevcut masraf yeri dağılımı bu seçimle değiştirilecek. Devam edilsin mi?`)) return;
    const btn = $('#bgo', f); btn.disabled = true;
    let ok = 0; const bad = [];
    for (const id of picked) {
      btn.textContent = `Atanıyor… ${ok + bad.length + 1}/${picked.size}`;
      const { error: er } = await sb.rpc('set_cost_allocation', { p_target: 'kayit', p_target_id: id, p_rows: [{ cost_center_id: cc, cost_project_id: pj, percent: 100 }] });
      if (er) bad.push(`${rc(itemById(id))}: ${trErr(er)}`); else ok++;
    }
    close();
    if (bad.length) toast(`${ok} kayda atandı, ${bad.length} kayıtta hata: ${bad[0]}`, true); else toast(`${ok} kayda masraf yeri atandı: ${ccL(cc)}`);
    after && after();
  };
  draw();
}

// ---------------------------------------------------------------- KİŞİ EKLE
function personForm(after, def = {}) {
  if (!isAdmin()) return toast('Yeni kişiyi yalnızca yönetici tanımlayabilir.', true);
  const role0 = def.role || 'kisi';
  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  bg.innerHTML = `<form class="modal card" id="pf" style="width:min(480px,100%)">
    <div class="ch">${ico('users')}Yeni Kişi Tanımla<span class="sp"></span><a id="pfx">${ico('x')}</a></div>
    <div class="grid2">
      ${fIn('full_name', 'Ad Soyad', '', { req: true, full: true, ph: 'Ör. Ayşe Yılmaz' })}
      ${fSel('role', 'Kullanıcı tipi', ROLE_NEW, role0, { full: true })}
      <div class="fld full" id="pfco"><label>Şirket</label><select name="company_id"><option value="">— Seçiniz</option>${(S.companies || []).map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></div>
      ${fIn('email', 'E-posta', '', { full: true, type: 'email', ph: 'ornek@kurum.com' })}
      ${fIn('phone', 'Telefon', '', { full: true, type: 'tel', ph: '05xx xxx xx xx' })}
      ${fSel('sure', 'Kullanım süresi', USE_TERMS, '', { full: true })}
      <div class="fld full" id="pfex" style="display:none"><label>Kullanım bitiş tarihi *</label><input type="date" name="expires_at" min="${isoD(new Date())}"></div>
    </div>
    <p class="muted" style="font-size:12px;margin-top:10px" id="pfh"></p>
    <div class="form-actions"><button type="button" class="btn o" id="pfc">Vazgeç</button><button class="btn" type="submit">${ico('check')}Kişiyi Ekle</button></div>
  </form>`;
  document.body.appendChild(bg);
  const f = $('#pf', bg), close = () => bg.remove();
  $('#pfx', bg).onclick = close; $('#pfc', bg).onclick = close;
  const HINT = { kisi: '<b>Kişi (girişsiz):</b> sisteme giriş yapamaz ve e-posta almaz. Yalnızca aksiyon ve görev atanabilen bir isimdir; takibini SSGY ekibi yapar. E-posta isteğe bağlıdır.',
    sirket: '<b>Şirket Kullanıcısı:</b> yalnızca seçilen şirkette, proje kartında yer aldığı veya atandığı projeleri görür (maliyet, sözleşme, tedarikçi göremez). Kendisine atanan aksiyonu kapatabilir, not ve doküman ekleyebilir. Geçici şifre size bir kez gösterilir.',
    ssgy: '<b>SSGY Ekibi:</b> dört şirketin tüm kayıtlarını görür, ekler ve düzenler. Silme, kullanıcılar ve ayarlar yöneticidedir. Geçici şifre size bir kez gösterilir.',
    admin: '<b>Yönetici:</b> her şeye erişir; silme, kullanıcılar ve ayarlar dahil. Geçici şifre size bir kez gösterilir.' };
  const sync = () => { const r = f.role.value; $('#pfco', f).style.display = r === 'sirket' ? '' : 'none'; f.email.required = r !== 'kisi'; f.email.previousElementSibling.textContent = r === 'kisi' ? 'E-posta (isteğe bağlı)' : 'E-posta *'; $('#pfh', f).innerHTML = HINT[r] || ''; };
  f.role.onchange = sync; sync();
  f.sure.onchange = () => { const v = f.sure.value; $('#pfex', f).style.display = v ? '' : 'none'; f.expires_at.required = !!v; if (v && v !== 'tarih') f.expires_at.value = termEnd(v); };
  f.full_name.focus();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const btn = $('button[type=submit]', f); btn.disabled = true; btn.textContent = 'Ekleniyor…';
    const body = { full_name: f.full_name.value.trim(), email: f.email.value.trim(), phone: f.phone.value.trim(), role: f.role.value, company_id: f.company_id.value || null, expires_at: f.sure.value ? f.expires_at.value || null : null };
    if (body.role === 'sirket' && !body.company_id) { btn.disabled = false; btn.innerHTML = `${ico('check')}Kişiyi Ekle`; return toast('Şirket kullanıcısı için şirket seçin.', true); }
    const { data, error } = await sb.functions.invoke('kisi-ekle', { body });
    let msg = data?.error;
    if (error) { try { msg = (await error.context.json()).error; } catch { msg = /Failed to send|404|not found/i.test(error.message) ? 'Kişi ekleme servisi henüz kurulmadı.' : error.message; } }
    if (msg) { btn.disabled = false; btn.innerHTML = `${ico('check')}Kişiyi Ekle`; return toast(msg, true); }
    await loadRefs();
    if (!data.password) { toast(`${body.full_name} eklendi. Aksiyon ve görev atanabilir; giriş yapamaz, e-posta almaz.`); close(); after && after(data.id); return; }
    f.innerHTML = `<div class="ch">${ico('check')}${esc(body.full_name)} eklendi<span class="sp"></span></div>
      <p>Kişi aktif ve görev atanabilir durumda. Sisteme girmesi gerekirse aşağıdaki bilgileri kendisine iletin. <b>Bu şifre bir daha gösterilmeyecek.</b></p>
      <div class="cred"><div><label>E-posta</label><b>${esc(data.email)}</b></div><div><label>Geçici şifre</label><b id="pw">${esc(data.password)}</b></div></div>
      <div class="form-actions"><button type="button" class="btn o" id="cp">${ico('doc')}Kopyala</button><button type="button" class="btn" id="ok">Tamam</button></div>`;
    $('#cp', f).onclick = () => { navigator.clipboard?.writeText(`E-posta: ${data.email}\nGeçici şifre: ${data.password}`); toast('Kopyalandı.'); };
    $('#ok', f).onclick = () => { close(); after && after(data.id); };
  };
}

// ---------------------------------------------------------------- KULLANICILAR
// ---------------------------------------------------------------- SİLİNEN KAYITLAR (yönetici)
async function viewDeleted(main) {
  main.innerHTML = `<div class="ph"><div><h1>Silinen Kayıtlar</h1><p>Silinen projeler, görevler ve talepler kalıcı olarak yok edilmez, burada arşivde tutulur. Geri alınan kayıt numarası, aksiyonları, maliyetleri ve tarihçesiyle olduğu gibi geri gelir.</p></div></div>
    <div class="card" style="padding:6px 10px" id="dlb"><div class="muted" style="padding:12px">Yükleniyor…</div></div>`;
  const { data, error } = await sb.rpc('deleted_items', { p_company: S.co });
  const box = $('#dlb');
  if (!box) return;
  if (error) { box.innerHTML = `<div class="empty">${esc(trErr(error))}</div>`; return; }
  const L = data || [];
  if (!L.length) { box.innerHTML = emptyH('Silinmiş kayıt yok', { sub: 'Bir kayıt silindiğinde burada görünür ve geri alınabilir.' }); return; }
  box.innerHTML = `<div class="tw"><table><thead><tr><th>Kod</th><th>Başlık</th><th>Tür</th><th>Durum</th><th>Silinme</th><th>Silen</th><th></th></tr></thead><tbody>
    ${L.map((x) => `<tr style="cursor:default"><td class="nw"><b>${esc(x.ref_code || '#' + x.item_no)}</b></td>
      <td>${esc(x.title)}${x.parent_code ? `<br><small class="muted">Üst kayıt: ${esc(x.parent_code)} · ${esc(x.parent_title || '')}${x.parent_deleted ? ' <span class="late">(o da silinmiş, birlikte geri gelir)</span>' : ''}</small>` : ''}${x.actions || x.kids ? `<br><small class="muted">${[x.actions ? x.actions + ' aksiyon' : '', x.kids ? x.kids + ' alt kayıt' : ''].filter(Boolean).join(' · ')}</small>` : ''}</td>
      <td>${esc(TYPES[x.item_type] || x.item_type)}</td><td>${esc(STATUS[x.status] || x.status || '')}</td>
      <td class="nw">${x.deleted_at ? fDT(x.deleted_at) : '<small class="muted">bilinmiyor</small>'}</td><td>${esc(x.deleted_by || '—')}</td>
      <td class="nw"><button class="btn sm" data-rs="${x.id}" data-no="${x.item_no}" data-rc="${esc(x.ref_code || '')}">Geri Al</button></td></tr>`).join('')}
    </tbody></table></div>`;
  $$('[data-rs]', box).forEach((b) => (b.onclick = async () => {
    if (!confirm(`${b.dataset.rc} geri alınsın mı? Kayıt listelere ve raporlara yeniden dahil olur.`)) return;
    b.disabled = true;
    const { data: n, error: e } = await sb.rpc('restore_item', { p_id: b.dataset.rs });
    if (e) { b.disabled = false; return toast(trErr(e), true); }
    toast(n > 1 ? `${b.dataset.rc} ve silinmiş üst kaydı geri alındı.` : `${b.dataset.rc} geri alındı.`);
    await loadItems();
    location.hash = '#/kayit/' + b.dataset.no;
  }));
}

async function viewUsers(main) {
  await loadRefs();
  const hasPhone = S.profiles.some((p) => 'phone' in p);
  main.innerHTML = `
  <div class="ph"><div><h1>Kullanıcılar</h1><p>Yönetici: her şey · SSGY Ekibi: dört şirketin tüm kayıtları · Şirket Kullanıcısı: yalnız kendi şirketinde yer aldığı projeler · Kişi: giriş yapamaz, yalnız atanabilir isim. Kendi kaydolan kişiler pasif başlar.</p></div><span class="sp"></span><button class="btn" id="newP">${ico('plus')}Yeni Kişi Ekle</button></div>
  <div class="card" style="padding:6px 10px"><div class="tw"><table class="utab mc"><thead><tr><th>Ad Soyad</th><th>E-posta</th>${hasPhone ? '<th>Telefon</th>' : ''}<th>Kullanıcı tipi</th><th>Şirket</th><th>Kullanım süresi</th><th>Durum</th><th></th></tr></thead><tbody>
  ${S.profiles.map((p) => `<tr data-id="${p.id}" style="cursor:default"><td><input class="fn" value="${esc(p.full_name || '')}" placeholder="Ad Soyad" style="border:1px solid var(--line);border-radius:7px;padding:6px 8px;width:100%;min-width:160px"><br><small class="muted">Kayıt ${fD(p.created_at)}${p.must_change_pw ? ' · şifresini henüz belirlemedi' : ''}</small></td><td>${/@kisi\.invalid$/.test(p.email || '') ? '<span class="muted">— (girişsiz)</span>' : esc(p.email)}</td>${hasPhone ? `<td><input class="ph2" value="${esc(p.phone || '')}" placeholder="Telefon" style="border:1px solid var(--line);border-radius:7px;padding:6px 8px;width:125px"></td>` : ''}
    <td><select class="rl" style="border:1px solid var(--line);border-radius:7px;padding:6px" ${p.id === S.me.id ? 'disabled title="Kendi rolünüzü değiştiremezsiniz"' : ''}>${opts(ROLE_NEW[p.role] ? ROLE_NEW : { ...ROLE_NEW, [p.role]: ROLES[p.role] || p.role }, p.role)}</select></td>
    <td><select class="co" style="border:1px solid var(--line);border-radius:7px;padding:6px;${p.role === 'sirket' ? '' : 'display:none'}"><option value="">— Seçiniz</option>${(S.companies || []).map((c) => `<option value="${c.id}" ${c.id === p.company_id ? 'selected' : ''}>${esc(c.short_name || c.name)}</option>`).join('')}</select>${p.role === 'sirket' ? '' : '<span class="muted coa">Tüm şirketler</span>'}</td>
    <td class="nw">${p.id === S.me.id ? '<small class="muted">Süresiz</small>' : `<select class="exs" style="border:1px solid var(--line);border-radius:7px;padding:6px"><option value="">Süresiz</option><option value="t" ${p.expires_at ? 'selected' : ''}>Bitiş tarihi</option></select> <input type="date" class="exd" value="${p.expires_at || ''}" style="border:1px solid var(--line);border-radius:7px;padding:5px;${p.expires_at ? '' : 'display:none'}">${p.expires_at ? '<br>' + expInfo(p) : ''}`}</td>
    <td><label class="chk"><input type="checkbox" class="ac" ${p.is_active ? 'checked' : ''} ${p.id === S.me.id ? 'disabled' : ''}>${p.is_active ? 'Aktif' : p.expires_at && dt(p.expires_at) < today() ? '<span class="late">Pasif (süre doldu)</span>' : '<span class="late">Pasif</span>'}</label></td>
<td class="nw"><button class="btn sm o sv">Kaydet</button>${p.id !== S.me.id && isAdmin() && p.role !== 'kisi' ? ` <button class="btn sm o rpw" title="Şifre sıfırla: yeni geçici şifre oluştur">${ico('lock')}Şifre</button>` : ''}${p.id !== S.me.id ? ` <button class="btn sm ghost udel" title="Hesabı kalıcı olarak sil">${ico('x')}Sil</button>` : ''}</td></tr>`).join('')}
  </tbody></table></div></div>
  `;
  $('#newP').onclick = () => personForm(() => viewUsers(main), { role: 'sirket' });
  $$('tr[data-id]').forEach((tr) => {
    const exs = $('.exs', tr);
    if (exs) exs.onchange = () => { $('.exd', tr).style.display = exs.value ? '' : 'none'; if (exs.value && !$('.exd', tr).value) $('.exd', tr).value = termEnd(3); };
    const ud = $('.udel', tr);
    if (ud) ud.onclick = async () => {
      const pr = S.profiles.find((x) => x.id === tr.dataset.id);
      if (!confirm(`${pr.full_name || pr.email} kalıcı olarak silinsin mi? Bu işlem geri alınamaz.\n\nSistemde kaydı, aksiyonu veya notu olan kişiler silinmez; onları pasife alın.`)) return;
      const { data, error } = await sb.rpc('delete_user', { p_id: tr.dataset.id });
      if (error) return toast(trErr(error), true);
      toast(`${data.deleted} silindi.`); viewUsers(main);
    };
    $('.rl', tr).onchange = () => { const sir = $('.rl', tr).value === 'sirket'; $('.co', tr).style.display = sir ? '' : 'none'; const a = $('.coa', tr); if (a) a.style.display = sir ? 'none' : ''; };
    const rp = $('.rpw', tr); if (rp) rp.onclick = () => adminResetPw(S.profiles.find((x) => x.id === tr.dataset.id), () => viewUsers(main));
    $('.sv', tr).onclick = async () => {
      const upd = { full_name: $('.fn', tr).value.trim() || null };
      if ($('.ph2', tr)) upd.phone = $('.ph2', tr).value.trim() || null;
      if (exs) { upd.expires_at = exs.value ? $('.exd', tr).value || null : null; if (exs.value && !upd.expires_at) return toast('Bitiş tarihini seçin ya da “Süresiz” yapın.', true); }
      if (!$('.rl', tr).disabled) upd.role = $('.rl', tr).value;
      upd.company_id = upd.role === 'sirket' || (!upd.role && $('.co', tr).style.display !== 'none') ? $('.co', tr).value || null : null;
      if (upd.role === 'sirket' && !upd.company_id) return toast('Şirket kullanıcısı için şirket seçin.', true);
      if (upd.role === 'kisi' && !confirm('Kişi (girişsiz) tipine geçen kullanıcı artık sisteme giriş yapamaz ve e-posta almaz. Devam edilsin mi?')) return;
      if (!$('.ac', tr).disabled) upd.is_active = $('.ac', tr).checked;
      const { error } = await sb.from('profiles').update(upd).eq('id', tr.dataset.id);
      if (error) return toast(trErr(error), true);
      toast('Kullanıcı güncellendi.');
      if (tr.dataset.id === S.me.id) S.me = { ...S.me, ...upd };
      viewUsers(main);
    };
  });
}

function viewSoon(main, name) {
  main.innerHTML = `<div class="card empty" style="padding:60px 20px"><div class="ic r" style="margin:0 auto 14px">${ico('clock')}</div><h2 style="color:var(--ink);font-size:18px">${esc(name)}</h2><p style="margin-top:6px">Bu bölüm sonraki sürümde eklenecek. Veritabanı tabloları hazır.</p></div>`;
}

// ---------------------------------------------------------------- GİRİŞ
const loginSide = () => `<div class="lside" aria-hidden="true"><img class="lcr" src="${IMG.crescent}" alt=""><div class="ltx">${logo('lg-w')}<p>Projeler, talepler, aksiyonlar, sözleşmeler ve IT maliyetleri tek platformda.</p></div></div>`;
function viewLogin(msg) {
  ROOT().innerHTML = `<div class="login">${loginSide()}<form class="box" id="lf">
    <div class="lbrand">${logo('lg-c')}<span>Sistem ve Süreç Geliştirme Yönetimi</span></div>
    <h2>Giriş Yap</h2><p class="muted">Kurumsal e-posta adresiniz ve şifrenizle giriş yapın.</p>
    <div class="fld"><label>E-posta</label><input name="email" type="email" autocomplete="username" required></div>
    <div class="fld"><label>Şifre</label><input name="password" type="password" autocomplete="current-password" required></div>
    ${msg ? `<div class="err">${esc(msg)}</div>` : ''}
    <button class="btn" type="submit">Giriş Yap</button>
    <a class="lnk fgt" id="fgt" href="javascript:void 0">Şifremi unuttum</a>
  </form></div>`;
  $('#fgt').onclick = () => viewForgot($('#lf').email.value.trim());
  $('#lf').onsubmit = async (e) => {
    e.preventDefault();
    const b = $('button', e.target); b.disabled = true; b.textContent = 'Giriş yapılıyor…';
    const { error } = await sb.auth.signInWithPassword({ email: e.target.email.value.trim(), password: e.target.password.value });
    if (error) return viewLogin(trErr(error));
    idleTouch();
    boot();
  };
}
// ---------------------------------------------------------------- ŞİFRE
// Supabase kuralıyla aynı: en az 10 karakter; küçük (a-z), büyük (A-Z) harf, rakam ve sembol
const pwErr = (a, b) => (a.length < 10 ? 'Şifre en az 10 karakter olmalı.' : !/[a-z]/.test(a) || !/[A-Z]/.test(a) ? 'Şifre en az bir büyük ve bir küçük harf içermeli (Türkçe karakterler harf sayılmaz: ç, ğ, ı, ö, ş, ü).' : !/\d/.test(a) ? 'Şifre en az bir rakam içermeli.' : !/[^A-Za-z0-9\s]/.test(a) ? 'Şifre en az bir sembol içermeli (ör. ! ? * - . @).' : a !== b ? 'Şifreler birbiriyle aynı değil.' : '');
const pwHint = '<small class="muted" style="display:block;margin-top:4px">En az 10 karakter; büyük harf, küçük harf, rakam ve sembol (ör. ! ? * -).</small>';
function viewForgot(email) {
  ROOT().innerHTML = `<div class="login">${loginSide()}<form class="box" id="ff">
    <div class="lbrand">${logo('lg-c')}<span>Sistem ve Süreç Geliştirme Yönetimi</span></div>
    <h2>Şifremi Unuttum</h2><p class="muted">E-posta adresinizi yazın; şifrenizi yenilemeniz için bir bağlantı gönderelim.</p>
    <div class="fld"><label>E-posta</label><input name="email" type="email" autocomplete="username" required value="${esc(email || '')}"></div>
    <button class="btn" type="submit">Sıfırlama Bağlantısı Gönder</button>
    <a class="lnk fgt" id="bk" href="javascript:void 0">← Girişe dön</a>
  </form></div>`;
  $('#bk').onclick = () => viewLogin();
  $('#ff').onsubmit = async (e) => {
    e.preventDefault();
    const em = e.target.email.value.trim(), b = $('button', e.target); b.disabled = true; b.textContent = 'Gönderiliyor…';
    const { error } = await sb.functions.invoke('sifre', { body: { mode: 'forgot', email: em } });
    if (error) { b.disabled = false; b.textContent = 'Sıfırlama Bağlantısı Gönder'; return toast(/Failed to send|fetch/i.test(error.message) ? 'Sunucuya ulaşılamadı. Biraz sonra yeniden deneyin.' : 'İstek gönderilemedi.', true); }
    $('#ff').innerHTML = `<div class="lbrand">${logo('lg-c')}<span>Sistem ve Süreç Geliştirme Yönetimi</span></div>
      <h2>E-postanızı kontrol edin</h2><p class="muted" style="margin-top:8px"><b>${esc(em)}</b> adresi sistemde kayıtlıysa birkaç dakika içinde bir şifre sıfırlama bağlantısı gelecek. Bağlantı 1 saat geçerlidir.</p>
      <p class="muted" style="font-size:12.5px">E-posta gelmezse gereksiz (spam) klasörüne bakın ya da yöneticinizden şifrenizi sıfırlamasını isteyin.</p>
      <button class="btn" type="button" id="bk2">Girişe Dön</button>`;
    $('#bk2').onclick = () => viewLogin();
  };
}
// zorunlu şifre belirleme: geçici şifreyle ilk giriş, yönetici sıfırlaması ya da e-postadaki sıfırlama bağlantısı
function viewSetPassword(me) {
  const rec = S.recovery;
  ROOT().innerHTML = `<div class="login">${loginSide()}<form class="box" id="sp">
    <div class="lbrand">${logo('lg-c')}<span>Sistem ve Süreç Geliştirme Yönetimi</span></div>
    <h2>${rec ? 'Yeni Şifre Belirleyin' : 'Şifrenizi Belirleyin'}</h2>
    <p class="muted">${rec ? 'Hesabınız için yeni bir şifre belirleyin.' : `Hoş geldiniz${me.full_name ? ', ' + esc(me.full_name.split(' ')[0]) : ''}. Size verilen geçici şifre yerine yalnızca sizin bileceğiniz bir şifre belirleyin.`}</p>
    <div class="fld"><label>Yeni şifre</label><input name="p1" type="password" autocomplete="new-password" required>${pwHint}</div>
    <div class="fld"><label>Yeni şifre (tekrar)</label><input name="p2" type="password" autocomplete="new-password" required></div>
    <div class="err" id="spe" style="display:none"></div>
    <button class="btn" type="submit">Şifremi Kaydet ve Devam Et</button>
    <a class="lnk fgt" id="spo" href="javascript:void 0">Çıkış Yap</a>
  </form></div>`;
  const f = $('#sp'), err = (m) => { const x = $('#spe'); x.textContent = m; x.style.display = m ? '' : 'none'; };
  $('#spo').onclick = async () => { S.recovery = false; await sb.auth.signOut(); boot(); };
  f.p1.focus();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const m = pwErr(f.p1.value, f.p2.value); if (m) return err(m);
    const b = $('button', f); b.disabled = true; b.textContent = 'Kaydediliyor…';
    const { error } = await sb.auth.updateUser({ password: f.p1.value });
    if (error) { b.disabled = false; b.textContent = 'Şifremi Kaydet ve Devam Et'; return err(trErr(error)); }
    await sb.rpc('password_changed');
    S.recovery = false; toast('Şifreniz kaydedildi.'); boot();
  };
}
function pwChangeForm() {
  const { f, close } = modal(`${mHead('lock', 'Şifremi Değiştir')}
    <div class="fld"><label>Mevcut şifre</label><input name="p0" type="password" autocomplete="current-password" required></div>
    <div class="fld"><label>Yeni şifre</label><input name="p1" type="password" autocomplete="new-password" required>${pwHint}</div>
    <div class="fld"><label>Yeni şifre (tekrar)</label><input name="p2" type="password" autocomplete="new-password" required></div>
    <div class="form-actions"><span class="sp"></span><button type="button" class="btn o" data-close>Vazgeç</button><button class="btn" type="submit">${ico('check')}Şifreyi Değiştir</button></div>`, 440);
  f.p0.focus();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const m = pwErr(f.p1.value, f.p2.value); if (m) return toast(m, true);
    if (f.p1.value === f.p0.value) return toast('Yeni şifre eskisinden farklı olmalı.', true);
    const b = $('button[type=submit]', f); b.disabled = true;
    const { error: e0 } = await sb.auth.signInWithPassword({ email: S.me.email, password: f.p0.value });
    if (e0) { b.disabled = false; return toast(/Invalid login/i.test(e0.message) ? 'Mevcut şifre hatalı.' : trErr(e0), true); }
    const { error } = await sb.auth.updateUser({ password: f.p1.value });
    if (error) { b.disabled = false; return toast(trErr(error), true); }
    await sb.rpc('password_changed');
    close(); toast('Şifreniz değiştirildi.');
  };
}
async function adminResetPw(p, after) {
  const { f, close } = modal(`${mHead('lock', 'Şifre Sıfırla')}
    <p><b>${esc(p.full_name || p.email)}</b> için yeni bir geçici şifre oluşturulacak. Mevcut şifresi hemen geçersiz olur; kişi ilk girişte kendi şifresini belirlemek zorunda kalır.</p>
    <p class="muted" style="font-size:12.5px">Kişi kendi şifresini unuttuysa giriş ekranındaki “Şifremi unuttum” ile e-postayla da sıfırlayabilir.</p>
    <div class="form-actions"><span class="sp"></span><button type="button" class="btn o" data-close>Vazgeç</button><button class="btn" type="submit">${ico('lock')}Geçici Şifre Oluştur</button></div>`, 460);
  f.onsubmit = async (e) => {
    e.preventDefault();
    const b = $('button[type=submit]', f); b.disabled = true;
    const { data, error } = await sb.functions.invoke('sifre', { body: { mode: 'admin_reset', user: p.id } });
    let msg = data?.error;
    if (error) { try { msg = (await error.context.json()).error; } catch { msg = error.message; } }
    if (msg) { b.disabled = false; return toast(msg, true); }
    f.innerHTML = `<div class="ch">${ico('check')}Geçici şifre oluşturuldu<span class="sp"></span></div>
      <p>Aşağıdaki bilgileri kişiye güvenli bir yoldan iletin. İlk girişte kendi şifresini belirleyecek. <b>Bu şifre bir daha gösterilmeyecek.</b></p>
      <div class="cred"><div><label>E-posta</label><b>${esc(data.email)}</b></div><div><label>Geçici şifre</label><b>${esc(data.password)}</b></div></div>
      <div class="form-actions"><button type="button" class="btn o" id="cp">${ico('doc')}Kopyala</button><button type="button" class="btn" id="ok">Tamam</button></div>`;
    $('#cp', f).onclick = () => { navigator.clipboard?.writeText(`E-posta: ${data.email}\nGeçici şifre: ${data.password}`); toast('Kopyalandı.'); };
    $('#ok', f).onclick = () => { close(); after && after(); };
  };
}
function viewPending(me) {
  const exp = me?.expires_at && dt(me.expires_at) < today();
  ROOT().innerHTML = `<div class="login">${loginSide()}<div class="box"><div class="lbrand">${logo('lg-c')}<span>Sistem ve Süreç Geliştirme Yönetimi</span></div>
  ${exp ? `<h2>Kullanım süreniz doldu</h2><p class="muted" style="margin-top:8px">Hesabınızın kullanım süresi ${fD(me.expires_at)} tarihinde sona erdi ve hesabınız pasife alındı. Süre uzatımı için yöneticinize başvurun.</p>`
    : `<h2>Hesabınız aktif değil</h2><p class="muted" style="margin-top:8px">Hesabınız henüz onaylanmadı ya da bir yönetici tarafından pasife alındı. Erişim için yöneticinize başvurun; aktif edildikten sonra bu sayfayı yenileyin.</p>`}
  <button class="btn" id="rf">Yenile</button><button class="btn o" id="lo" style="margin-top:8px">Çıkış Yap</button></div></div>`;
  $('#rf').onclick = boot;
  $('#lo').onclick = async () => { await sb.auth.signOut(); boot(); };
}

// ---------------------------------------------------------------- oturum zaman aşımı
// 60 dk boyunca fare/klavye/dokunma olmazsa oturum kapanır. Son işlem zamanı
// localStorage'da tutulur; böylece aynı tarayıcıdaki tüm sekmeler birlikte sayar.
const IDLE_MIN = 60, IDLE_KEY = 'ssy_last_act';
const IDLE_MSG = `${IDLE_MIN} dakika işlem yapılmadığı için oturumunuz güvenlik amacıyla kapatıldı. Lütfen tekrar giriş yapın.`;
function idleTouch() { try { localStorage.setItem(IDLE_KEY, String(Date.now())); } catch { /* yok say */ } }
function idleExpired() {
  let t = 0;
  try { t = Number(localStorage.getItem(IDLE_KEY) || 0); } catch { /* yok say */ }
  return t > 0 && Date.now() - t > IDLE_MIN * 60000;
}
let idleTimer = 0, idleBound = false;
function idleStart() {
  idleTouch();
  if (!idleBound) {
    idleBound = true;
    let last = 0;
    const h = () => { const n = Date.now(); if (n - last > 15000) { last = n; if (S.me && !idleExpired()) idleTouch(); } };
    ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'scroll'].forEach((ev) => addEventListener(ev, h, { passive: true, capture: true }));
    document.addEventListener('visibilitychange', () => { if (!document.hidden) idleCheck(); });
  }
  clearInterval(idleTimer);
  idleTimer = setInterval(idleCheck, 30000);
}
async function idleCheck() {
  if (!S.me || !idleExpired()) return;
  clearInterval(idleTimer);
  S.me = null;
  $$('.modal-bg').forEach((m) => m.remove());
  try { localStorage.removeItem(CO_KEY); } catch (e) {}
  await sb.auth.signOut({ scope: 'local' });
  location.hash = '#/';
  viewLogin(IDLE_MSG);
}

// dönem seçimi (ay / çeyrek / yıl) — oturum boyunca hatırlanır
const GP_KEY = 'ssy_gp_per';
const gpPerList = (k) => {
  const n = new Date(), y = n.getFullYear(), m = n.getMonth(), out = [];
  if (k === 'ay') for (let i = 0; i < 24; i++) { const d = new Date(y, m - i, 1); out.push([`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, d.toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' })]); }
  else if (k === 'ceyrek') { let q = Math.floor(m / 3), yy = y; for (let i = 0; i < 8; i++) { out.push([`${yy}-Q${q + 1}`, `${yy} · ${q + 1}. çeyrek (${['Oca–Mar', 'Nis–Haz', 'Tem–Eyl', 'Eki–Ara'][q]})`]); if (--q < 0) { q = 3; yy--; } } }
  else for (let i = 0; i < 4; i++) out.push([String(y - i), String(y - i)]);
  return out;
};
function gpPer() {
  let p; try { p = JSON.parse(sessionStorage.getItem(GP_KEY)); } catch (e) {}
  if (!p || !['ay', 'ceyrek', 'yil'].includes(p.k) || !gpPerList(p.k).some((x) => x[0] === p.v)) p = { k: 'ceyrek', v: gpPerList('ceyrek')[0][0] };
  const [yy, rest] = p.v.split('-'), y = +yy;
  const s = p.k === 'ay' ? new Date(y, +rest - 1, 1) : p.k === 'ceyrek' ? new Date(y, (+rest.slice(1) - 1) * 3, 1) : new Date(y, 0, 1);
  const e = p.k === 'ay' ? new Date(y, +rest, 1) : p.k === 'ceyrek' ? new Date(y, (+rest.slice(1)) * 3, 1) : new Date(y + 1, 0, 1);
  return { ...p, s, e, label: gpPerList(p.k).find((x) => x[0] === p.v)[1] };
}
const COST_GRP = (c) => (['donanim', 'cihaz', 'kira'].includes(c) ? 'D' : ['lisans', 'bakim'].includes(c) ? 'L' : ['gelistirme', 'danismanlik'].includes(c) ? 'G' : 'O');
const KIND3 = (k) => (k === 'donanim' ? 'D' : k === 'lisans' ? 'L' : 'G');

// ---------------------------------------------------------------- DENGE GRUBU PANELİ (yalnızca "Tüm şirketler" görünümünde; dört şirketin genel özeti)
async function groupData() {
  const mgr = isManager(), Y = new Date().getFullYear(), t = today(), P = gpPer();
  const all = (q) => q.then((r) => r.data || [], () => []);
  const [wi, ac, rk, cost, pers, ctr, wr, crs] = await Promise.all([
    all(rawFrom('work_items').select('id,item_no,ref_code,title,company_id,parent_id,item_type,status,is_blocked,due_date,budget_try,completed_at').eq('is_deleted', false).eq('is_draft', false)),
    all(rawFrom('actions').select('company_id,status,due_date,close_status').eq('is_draft', false)),
    all(rawFrom('risks').select('id,ref_code,work_item_id,title,description,category,probability,impact,score,owner_id,response,mitigation,contingency,status,review_date,company_id').eq('is_draft', false)),
    all(rawFrom('cost_report').select('company_id,phase,category,allocated_try,cost_date').eq('is_draft', false)),
    mgr ? all(rawFrom('itf_periods').select('company_id,period,invoice_total').order('period', { ascending: false })) : [],
    all(rawFrom('contracts').select('*')),
    sb.rpc('weekly_report', { p_company: null }).then((r) => r.data?.projects || [], () => []),
    all(rawFrom('change_requests').select('work_item_id,request_kind')),
  ]);
  const inY = (v) => v && dt(v).getFullYear() === Y;
  const inP = (v) => { if (!v) return false; const d = dt(v); return d >= P.s && d < P.e; };
  const num = (v) => Number(v || 0);
  const byId = Object.fromEntries(wi.map((w) => [w.id, w])), kind = Object.fromEntries(crs.map((c) => [c.work_item_id, c.request_kind]));
  const root = (w) => { let x = w, n = 0; while (x && x.parent_id && byId[x.parent_id] && n++ < 20) x = byId[x.parent_id]; return x; };
  // riskli kayıtlar: açık riski olan proje / talep (alt kayıttaki risk üst projeye sayılır)
  const rOpenL = rk.filter(riskOpen).map((r) => { const w = r.work_item_id && byId[r.work_item_id], top = w && root(w); return { ...r, w, top: top && ['proje', 'cr'].includes(top.item_type) ? top : null }; }).sort((a, b) => b.score - a.score);
  const M = (cid) => {
    const f = (a) => (cid ? a.filter((x) => x.company_id === cid) : a);
    const w = f(wi), open = w.filter((x) => OPEN(x) && PLAN_TYPES.includes(x.item_type));
    const proj = f(wr).filter((p) => p.status !== 'tamamlandi');
    const rag = { kirmizi: 0, sari: 0, yesil: 0 }; proj.forEach((p) => (rag[wkRag(p)] = (rag[wkRag(p)] || 0) + 1));
    const a = f(ac), r = f(rk).filter((x) => ['acik', 'izleniyor', 'gerceklesti'].includes(x.status));
    const cs = f(cost), p = f(pers), c = f(ctr);
    const pr = w.filter((x) => x.item_type === 'proje' && !x.parent_id), tq = w.filter((x) => x.item_type === 'cr');
    const kc = (L) => { const o = { D: 0, L: 0, G: 0 }; L.forEach((x) => o[KIND3(kind[x.id])]++); return o; };
    const csP = cs.filter((x) => x.phase === 'gerceklesen' && inP(x.cost_date)), cg = { D: 0, L: 0, G: 0, O: 0 }; csP.forEach((x) => (cg[COST_GRP(x.category)] += num(x.allocated_try)));
    const rl = f(rOpenL).filter((x) => x.top && OPEN(x.top)), riskyIds = new Set(rl.map((x) => x.top.id));
    return {
      proj: proj.length, rag, open: open.length,
      pOpen: pr.filter(OPEN).length, pClosed: pr.filter((x) => !OPEN(x)).length,
      tOpen: kc(tq.filter(OPEN)), tClosed: kc(tq.filter((x) => !OPEN(x))), tOpenN: tq.filter(OPEN).length, tClosedN: tq.filter((x) => !OPEN(x)).length,
      itP: p.filter((x) => inP(x.period)).reduce((s, x) => s + num(x.invoice_total), 0), cost: cg, costP: cg.D + cg.L + cg.G + cg.O,
      riskyP: [...riskyIds].filter((id) => byId[id].item_type === 'proje').length, riskyT: [...riskyIds].filter((id) => byId[id].item_type === 'cr').length,
      late: open.filter((x) => x.due_date && dt(x.due_date) < t).length,
      blocked: open.filter((x) => x.is_blocked).length,
      done: w.filter((x) => x.status === 'tamamlandi' && inY(x.completed_at)).length,
      aOpen: a.filter((x) => x.status === 'acik').length,
      aLate: a.filter((x) => x.status === 'acik' && x.due_date && dt(x.due_date) < t).length,
      aWait: a.filter((x) => x.close_status === 'onay_bekliyor').length,
      rOpen: r.length, rCrit: r.filter((x) => x.score >= 15).length, rHigh: r.filter((x) => x.score >= 10 && x.score < 15).length,
      real: cs.filter((x) => x.phase === 'gerceklesen' && inY(x.cost_date)).reduce((s, x) => s + num(x.allocated_try), 0),
      plan: cs.filter((x) => x.phase === 'planlanan' && inY(x.cost_date)).reduce((s, x) => s + num(x.allocated_try), 0),
      budget: w.filter((x) => !x.parent_id && x.item_type === 'proje' && OPEN(x)).reduce((s, x) => s + num(x.budget_try), 0),
      itLast: p[0] || null, itYear: p.filter((x) => inY(x.period)).reduce((s, x) => s + num(x.invoice_total), 0),
      ctr: c.filter((x) => x.status === 'aktif').length, ctrNeed: c.filter(ctrNeed).length,
      any: w.length + a.length + c.length + cs.length > 0,
    };
  };
  const cos = S.companies, T = M(null), per = Object.fromEntries(cos.map((c) => [c.id, M(c.id)]));
  return { mgr, Y, t, P, wi, ac, rk, rOpenL, cost, pers, ctr, wr, cos, T, per };
}
// kurul sunumu verisi: başlıklar ve "öne çıkanlar" o günkü verilerden yazılır
const moneyS = (v) => (v >= 1e6 ? (v / 1e6).toLocaleString('tr-TR', { maximumFractionDigits: 1 }) + ' mn ₺' : v >= 1e3 ? Math.round(v / 1e3).toLocaleString('tr-TR') + ' bin ₺' : Math.round(v).toLocaleString('tr-TR') + ' ₺');
function kurulData(G) {
  const { mgr, Y, t, cos, T, per, wr, pers } = G;
  const rT = T.rag, proj = T.proj;
  const lastIt = mgr ? pers.slice().sort((a, b) => String(b.period).localeCompare(String(a.period)))[0] : null;
  const ragOrd = { kirmizi: 0, sari: 1, yesil: 2 };
  const open = wr.filter((p) => p.status !== 'tamamlandi').sort((a, b) => ragOrd[wkRag(a)] - ragOrd[wkRag(b)] || String(a.code).localeCompare(String(b.code)));
  const att = open.filter((p) => wkRag(p) !== 'yesil');
  const short = (s, n = 34) => (s.length > n ? s.slice(0, n - 1).trim() + '…' : s);
  const bullets = [];
  cos.forEach((c) => { const m = per[c.id]; if (!m.proj) return; const bad = m.rag.kirmizi + m.rag.sari; bullets.push(bad ? `${coShort(c)}: ${m.proj} projeden ${[m.rag.kirmizi ? m.rag.kirmizi + ' kırmızı' : '', m.rag.sari ? m.rag.sari + ' sarı' : ''].filter(Boolean).join(', ')}` + ` (${att.filter((p) => p.company_id === c.id).slice(0, 2).map((p) => p.code).join(', ')}${att.filter((p) => p.company_id === c.id).length > 2 ? '…' : ''})` : `${coShort(c)}: ${m.proj} projenin tümü yolunda`); });
  bullets.push(T.aLate ? `${T.aLate} geciken aksiyon var` : 'Geciken aksiyon yok');
  if (T.blocked) bullets.push(`${T.blocked} iş tıkalı, karar ya da destek bekliyor`);
  if (T.rCrit) bullets.push(`${T.rCrit} kritik risk açık`);
  const none = cos.filter((c) => !per[c.id].proj).map(coShort);
  if (none.length) bullets.push(`${none.join(', ').replace(/, ([^,]*)$/, ' ve $1')}: proje kaydı henüz yok`);
  return {
    date: t.toLocaleDateString('tr-TR'), month: t.toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' }), year: Y,
    companies: cos.map((c) => ({ name: c.name, short: coShort(c), svg: CO_LOGOS[c.ref_prefix], rag: [per[c.id].rag.kirmizi, per[c.id].rag.sari, per[c.id].rag.yesil] })),
    title2: proj ? `Grup özeti: ${proj} açık projenin ${rT.yesil} tanesi yolunda` : 'Grup özeti',
    stats: [
      [String(proj), 'Açık proje', `${rT.kirmizi} kırmızı · ${rT.sari} sarı · ${rT.yesil} yeşil`, false],
      [`${T.late} / ${T.aLate}`, 'Geciken iş / aksiyon', `${T.aOpen} açık aksiyon`, T.late + T.aLate > 0],
      [String(T.done), `${Y}'da tamamlanan iş`, 'proje, talep ve görev', false],
      [moneyS(T.real), `Maliyet ${Y}`, lastIt ? `IT faturası ${moneyS(Number(lastIt.invoice_total || 0))} (${dt(lastIt.period).toLocaleDateString('tr-TR', { month: 'long' })})` : 'proje ve talep maliyetleri', false],
    ],
    bullets: bullets.slice(0, 5),
    title3: !open.length ? 'Proje durumu' : !att.length ? 'Proje durumu: tüm projeler yolunda' : att.length === 1 ? `Proje durumu: dikkat gerektiren tek proje ${att[0].code}` : `Proje durumu: ${att.length} proje dikkat gerektiriyor`,
    risk: (() => {
      const rl = (G.rOpenL || []).filter((r) => !r.top || OPEN(r.top));
      const lv = (r) => rLvl(r.score)[1];
      const recs = new Set(rl.filter((r) => r.top).map((r) => r.top.id)).size, crit = rl.filter((r) => lv(r) === 4).length, high = rl.filter((r) => lv(r) === 3).length, late = rl.filter(riskRevLate).length;
      return {
        title: !rl.length ? 'Riskler: açık risk bulunmuyor' : crit ? `Riskler: ${recs} proje / talepte ${rl.length} açık risk, ${crit} kritik` : `Riskler: ${recs} proje / talepte ${rl.length} açık risk, kritik yok`,
        stats: [
          [String(rl.length), 'Açık risk', `${recs} proje / talep etkileniyor`, false],
          [String(crit), 'Kritik risk', 'skor 15 ve üzeri', crit > 0],
          [String(high), 'Yüksek risk', 'skor 10–14', false],
          [String(late), 'Geciken kontrol', late ? 'gözden geçirme tarihi geçmiş' : 'tüm riskler güncel', late > 0],
        ],
        byCo: cos.map((c) => ({ short: coShort(c), lv: [4, 3, 2, 1].map((k) => rl.filter((r) => r.company_id === c.id && lv(r) === k).length), recs: new Set(rl.filter((r) => r.company_id === c.id && r.top).map((r) => r.top.id)).size })),
        rows: rl.map((r) => { const w = r.top || r.w; return { lvl: lv(r), co: coShort(coById(r.company_id)), rec: w ? `${w.ref_code || ''}\n${short(w.title, 40)}` : 'Genel risk', risk: `${r.ref_code || ''} ${r.title}`.trim(), desc: short(r.description || '', 110), score: `${r.score} · ${rLvl(r.score)[0]}`, owner: r.owner_id ? pname(r.owner_id) : 'Atanmadı', mit: short(r.mitigation || '—', 90), rev: r.review_date ? fD(r.review_date) + (riskRevLate(r) ? ' (gecikti)' : '') : '—', late: riskRevLate(r) }; }),
      };
    })(),
    cost: (() => {
      // dönem: paneldeki seçim (ay / çeyrek / yıl); karşılaştırma bir önceki aynı uzunluktaki dönem
      const P = G.P, when = P.k === 'yil' ? `${P.v} yılında` : `${P.label.replace(/ \(.*\)$/, '')} döneminde`, mo = P.k === 'ay' ? 1 : P.k === 'ceyrek' ? 3 : 12;
      const ps = new Date(P.s.getFullYear(), P.s.getMonth() - mo, 1), pe = P.s;
      const inR = (v, a, b) => { if (!v) return false; const d = dt(v); return d >= a && d < b; };
      const sumP = (cid, a, b) => {
        const f = (L) => (cid ? L.filter((x) => x.company_id === cid) : L);
        const g = { D: 0, L: 0, G: 0, O: 0 };
        f(G.cost).filter((x) => x.phase === 'gerceklesen' && inR(x.cost_date, a, b)).forEach((x) => (g[COST_GRP(x.category)] += Number(x.allocated_try || 0)));
        const it = f(G.pers || []).filter((x) => inR(x.period, a, b)).reduce((t, x) => t + Number(x.invoice_total || 0), 0);
        return { it, ...g, tot: it + g.D + g.L + g.G + g.O };
      };
      const cur = sumP(null, P.s, P.e), prev = sumP(null, ps, pe);
      const prevLbl = P.k === 'ay' ? ps.toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' }) : P.k === 'ceyrek' ? `${ps.getFullYear()} · ${Math.floor(ps.getMonth() / 3) + 1}. çeyrek` : String(ps.getFullYear());
      const chg = prev.tot ? Math.round(((cur.tot - prev.tot) / prev.tot) * 100) : null;
      const byCo = cos.map((c) => ({ short: coShort(c), ...sumP(c.id, P.s, P.e), req: per[c.id].tOpen, reqN: per[c.id].tOpenN }));
      const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
      const big = byCo.slice().sort((a, b) => b.tot - a.tot)[0];
      const cats = [['IT faturası', cur.it], ['Donanım', cur.D], ['Lisans', cur.L], ['Geliştirme', cur.G]].sort((a, b) => b[1] - a[1]);
      const bullets = [];
      if (cur.tot) {
        if (big?.tot) bullets.push(`En yüksek harcama ${big.short}: ${moneyS(big.tot)} (toplamın %${pct(big.tot, cur.tot)})`);
        if (cats[0][1]) bullets.push(`En büyük kalem: ${cats[0][0]} (%${pct(cats[0][1], cur.tot)})`);
        if (chg != null) bullets.push(`Önceki döneme (${prevLbl}) göre ${chg > 0 ? '%' + chg + ' artış' : chg < 0 ? '%' + -chg + ' azalış' : 'değişim yok'}`);
      } else bullets.push('Bu dönem için girilmiş gerçekleşen maliyet ya da IT faturası yok');
      const fut = (ph) => G.cost.filter((x) => x.phase === ph).reduce((t, x) => t + Number(x.allocated_try || 0), 0), plan = fut('planlanan'), yearly = fut('yillik');
      if (plan) bullets.push(`Planlanan, henüz gerçekleşmemiş maliyet: ${moneyS(plan)}`);
      if (yearly) bullets.push(`Yıllık tekrarlayan bakım / lisans yükü: ${moneyS(yearly)}`);
      const oq = T.tOpen; if (T.tOpenN) bullets.push(`Açık talep ${T.tOpenN}: ${oq.D} donanım, ${oq.L} lisans, ${oq.G} geliştirme (henüz maliyete yansımadı)`);
      const noIt = cos.filter((c) => per[c.id].proj && !sumP(c.id, P.s, P.e).it).map(coShort);
      if (G.mgr && noIt.length && noIt.length < cos.length) bullets.push(`${noIt.join(', ')}: bu dönem IT faturası girilmemiş`);
      return {
        label: P.label,
        title: cur.tot ? `Maliyetler: ${when} ${moneyS(cur.tot)} harcandı` : `Maliyetler: ${P.label.replace(/ \(.*\)$/, '')}`,
        stats: [
          [cur.tot ? moneyS(cur.tot) : '—', 'Dönem toplamı', 'IT faturası + proje / talep', false],
          [cur.it ? moneyS(cur.it) : '—', 'IT faturası', cur.tot ? `toplamın %${pct(cur.it, cur.tot)}` : 'dönemde fatura yok', false],
          [cur.D + cur.L + cur.G + cur.O ? moneyS(cur.D + cur.L + cur.G + cur.O) : '—', 'Proje ve talep maliyeti', `D ${moneyS(cur.D).replace(' ₺', '')} · L ${moneyS(cur.L).replace(' ₺', '')} · G ${moneyS(cur.G).replace(' ₺', '')}`, false],
          [chg == null ? '—' : (chg > 0 ? '+' : '') + '%' + chg, 'Önceki döneme göre', prev.tot ? `${prevLbl}: ${moneyS(prev.tot)}` : `${prevLbl}: kayıt yok`, chg != null && chg >= 20],
        ],
        series: [['IT faturası', 'it'], ['Donanım', 'D'], ['Lisans', 'L'], ['Geliştirme', 'G'], ['Diğer', 'O']].filter(([, k]) => byCo.some((c) => c[k] > 0)),
        byCo, bullets: bullets.slice(0, 5),
        rows: byCo.map((c) => [c.short, c.it, c.D, c.L, c.G, c.O, c.tot, c.reqN ? `${c.reqN} (D ${c.req.D} · L ${c.req.L} · G ${c.req.G})` : '—']),
        total: ['Grup toplamı', cur.it, cur.D, cur.L, cur.G, cur.O, cur.tot, T.tOpenN ? `${T.tOpenN} (D ${T.tOpen.D} · L ${T.tOpen.L} · G ${T.tOpen.G})` : '—'],
      };
    })(),
    projects: open.map((p) => [wkRag(p), p.code || '', short(p.title.replace(/\(\s+/g, '(').replace(/\s+\)/g, ')'), 64), coShort(coById(p.company_id)), STATUS[p.status] || p.status, p.progress != null ? '%' + p.progress : '—', p.due ? fD(p.due) : p.est_due ? '~' + fD(p.est_due) : '—', short((p.reasons || [])[0] || '', 46)]),
  };
}
async function kurulDownload(btn) {
  const old = btn.innerHTML; btn.disabled = true; btn.innerHTML = `<i class="spin"></i>Hazırlanıyor…`;
  try {
    const G = await groupData();
    const { kurulPptx } = await import('./kurul.js');
    const blob = await kurulPptx(kurulData(G));
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `Denge_Grubu_Kurul_Raporu_${isoD(G.t)}.pptx`;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    toast('Kurul sunumu indirildi');
  } catch (e) { console.error(e); toast('Sunum hazırlanamadı: ' + trErr(e), true); }
  btn.disabled = false; btn.innerHTML = old;
}
// ---------------------------------------------------------------- ŞİRKET KURULUMU
// Her şirket için 11 kurulum adımı verilerden otomatik kontrol edilir (rehberdeki tabloyla aynı sıra).
async function setupData() {
  const all = (q) => q.then((r) => r.data || [], () => []);
  const Y = new Date().getFullYear();
  const [prof, wi, ctr, vp, cc, bud, itf, st, ...mi] = await Promise.all([
    all(rawFrom('profiles').select('id,role,is_active,company_id,expires_at')),
    all(rawFrom('work_items').select('id,company_id,parent_id,item_type,status,due_date,est_due_date,budget_try,project_team(role)').eq('is_deleted', false).eq('is_draft', false)),
    all(rawFrom('contracts').select('id,company_id,status')),
    all(rawFrom('vendor_products').select('id,company_id,is_active')),
    all(rawFrom('cost_centers').select('id,company_id,is_active')),
    all(rawFrom('cc_budgets').select('cost_center_id,year,amount_try').eq('year', Y)),
    all(rawFrom('itf_periods').select('company_id,period').order('period', { ascending: false })),
    Promise.race([cached('wkst', 300000, () => wkFn({ mode: 'status' })).then((r) => r, () => null), new Promise((r) => setTimeout(() => r('wait'), 2500))]),
    ...S.companies.map((c) => sb.rpc('missing_info', { p_limit: 1, p_company: c.id }).then((r) => r.data || null, () => null)),
  ]);
  const now = today(), m1 = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const out = S.companies.map((c, ci) => {
    const f = (L) => L.filter((x) => x.company_id === c.id);
    const users = f(prof).filter((x) => x.role === 'sirket' && x.is_active && (!x.expires_at || dt(x.expires_at) >= now));
    const kisi = f(prof).filter((x) => x.role === 'kisi' && x.is_active);
    const w = f(wi), roots = w.filter((x) => x.item_type === 'proje' && !x.parent_id), open = roots.filter(OPEN);
    const noDue = open.filter((x) => !x.due_date && !(x.status === 'planlama' && x.est_due_date)).length, noBud = open.filter((x) => !(Number(x.budget_try) > 0)).length;
    const noTeam = open.filter((x) => new Set((x.project_team || []).map((t) => t.role).filter((r) => ['sponsor', 'sahip', 'yonetici'].includes(r))).size < 3).length;
    const crs = w.filter((x) => x.item_type === 'cr'), crOpen = crs.filter(OPEN).length;
    const ct = f(ctr).filter((x) => x.status === 'aktif').length, pr = f(vp).filter((x) => x.is_active).length;
    const ccs = f(cc).filter((x) => x.is_active), ccIds = new Set(ccs.map((x) => x.id)), budT = bud.filter((b) => ccIds.has(b.cost_center_id)).reduce((t, b) => t + Number(b.amount_try || 0), 0);
    const lastIt = f(itf)[0];
    const sc = st === 'wait' ? { wait: 1 } : (st?.scopes || []).find((x) => x.scope === c.id);
    const M = mi[ci], miN = M ? M.reduce((t, g) => t + Number(g.n || 0), 0) : null, noRisk = M ? Number((M.find((g) => g.k === 'norisk') || {}).n || 0) : null;
    const has = roots.length > 0;
    const steps = [
      ['Şirket kullanıcısı', users.length ? ['ok', `${users.length} aktif kullanıcı`] : ['todo', 'Şirket kullanıcısı açılmamış'], '#/kullanicilar', true],
      ['Girişsiz paydaşlar (kişi)', kisi.length ? ['ok', `${kisi.length} kişi`] : ['opt', 'İsteğe bağlı · sponsor ya da irtibat kişisi yok'], '#/kullanicilar', true],
      ['Projeler', !has ? ['todo', 'Proje kaydı yok'] : noDue || noBud ? ['part', [noDue ? `${noDue} projede bitiş / tahmini bitiş yok` : '', noBud ? `${noBud} projede bütçe yok` : ''].filter(Boolean).join(' · ')] : ['ok', `${roots.length} proje, ${open.length} açık`], '#/kayitlar'],
      ['Proje ekibi (sponsor, sahip, yönetici)', !has ? ['todo', 'Önce projeler girilmeli'] : noTeam ? ['part', `${noTeam} açık projede ekip eksik`] : ['ok', 'Tüm açık projelerde ekip tam'], '#/kayitlar'],
      ['Talepler (donanım, lisans, geliştirme)', crs.length ? ['ok', `${crs.length} talep, ${crOpen} açık`] : ['opt', 'Talep kaydı yok · açık talep yoksa sorun değil'], '#/kayitlar?tur=cr'],
      ['Sözleşmeler ve lisanslar', ct ? ['ok', `${ct} aktif sözleşme · ${pr} ürün / lisans`] : pr ? ['part', `${pr} ürün / lisans var, sözleşme yok`] : ['todo', 'Sözleşme ve ürün kaydı yok'], '#/sozlesmeler'],
      ['Masraf merkezleri ve bütçe', !ccs.length ? ['todo', 'Masraf merkezi tanımlı değil'] : budT ? ['ok', `${ccs.length} masraf merkezi · ${Y} bütçesi ${moneyS(budT)}`] : ['part', `${ccs.length} masraf merkezi · ${Y} bütçesi girilmemiş`], '#/masraf-merkezleri'],
      ['IT faturası', !lastIt ? ['todo', 'Hiç fatura yüklenmemiş'] : dt(lastIt.period) >= m1 ? ['ok', `Son fatura: ${dt(lastIt.period).toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' })}`] : ['part', `Son fatura: ${dt(lastIt.period).toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' })} · güncel değil`], '#/it-fatura'],
      ['Riskler', !has ? ['todo', 'Önce projeler girilmeli'] : noRisk == null ? ['part', 'Kontrol edilemedi'] : noRisk ? ['part', `${noRisk} kırmızı / sarı projede risk kaydı yok`] : ['ok', 'Kırmızı / sarı projelerin riskleri girilmiş'], '#/riskler'],
      ['Haftalık e-posta alıcıları', sc?.wait ? ['part', 'Kontrol ediliyor…'] : !sc ? ['part', 'Kontrol edilemedi'] : sc.enabled === false ? ['part', 'Bu şirketin haftalık raporu kapalı'] : sc.recipients?.length ? ['ok', `${sc.recipients.length} alıcı${has ? '' : ' · proje girilince gönderilmeye başlar'}`] : ['todo', 'Alıcı seçilmemiş'], '#/haftalik', true],
      ['Eksik bilgiler', !has ? ['todo', 'Önce projeler girilmeli'] : miN == null ? ['part', 'Kontrol edilemedi'] : miN ? ['part', `${miN} eksik bilgi`] : ['ok', 'Eksik bilgi yok'], '#/'],
    ];
    const done = steps.filter((x) => ['ok', 'opt'].includes(x[1][0])).length;
    return { c, steps, done };
  });
  out.wait = st === 'wait';
  return out;
}
async function viewSetup(main, again) {
  main.innerHTML = `<div class="ph"><h1>Şirket Kurulumu</h1></div><div class="card"><i class="spin"></i> Kurulum durumu kontrol ediliyor…</div>`;
  const D = await setupData();
  // e-posta durumu geç geldiyse sayfayı beklemeden çiz, gelince yenile
  if (D.wait && !again) cached('wkst', 300000, () => wkFn({ mode: 'status' })).then(() => { if ((location.hash || '').startsWith('#/kurulum')) viewSetup(main, true); }, () => {});
  const IC = { ok: ['check', 'su-ok', 'Tamam'], part: ['clock', 'su-part', 'Eksik var'], todo: ['x', 'su-todo', 'Yapılmadı'], opt: ['check', 'su-opt', 'İsteğe bağlı'] };
  const card = (x) => {
    const pc = Math.round((x.done / x.steps.length) * 100);
    return `<div class="card su-card"><div class="su-h">${coLogo(x.c.ref_prefix, 'su-lg')}<div><b>${esc(x.c.name)}</b><small>${x.done} / ${x.steps.length} adım tamam</small></div><span class="su-pc ${pc === 100 ? 'ok' : ''}">%${pc}</span></div>
      <div class="prog"><u style="width:${Math.max(2, pc)}%"></u></div>
      <ol class="su-l">${x.steps.map(([t, [k, d], h, noCo], i) => `<li class="${IC[k][1]}"><span class="su-i" title="${IC[k][2]}">${k === 'todo' ? `<em>${i + 1}</em>` : ico(IC[k][0])}</span><div><b>${esc(t)}</b><small>${esc(d)}</small></div>${k === 'ok' || k === 'opt' ? '' : `<a href="${h}" class="su-go" data-co="${noCo ? '' : x.c.id}">Git${ico('right')}</a>`}</li>`).join('')}</ol></div>`;
  };
  const tot = D.reduce((t, x) => t + x.done, 0), max = D.reduce((t, x) => t + x.steps.length, 0);
  main.innerHTML = `<div class="ph"><h1>Şirket Kurulumu</h1><button type="button" class="btn ghost" id="suRe">${ico('clock')}Yeniden kontrol et</button></div>
    <p class="muted" style="margin:-6px 0 14px">Dört şirketin sisteme geçişi: her adım kayıtlardan otomatik kontrol edilir, kimsenin işaretlemesi gerekmez. Grup geneli <b>${tot} / ${max}</b> adım tamam. “Git” bağlantısı ilgili ekranı o şirket seçili olarak açar.</p>
    <div class="su-grid">${D.map(card).join('')}</div>`;
  $('#suRe').onclick = () => viewSetup(main);
  $$('.su-go', main).forEach((a) => (a.onclick = async (e) => {
    const co = a.dataset.co, h = a.getAttribute('href');
    if (co && S.co !== co) { e.preventDefault(); history.replaceState(null, '', h); await setCo(co, { msg: `${coShort(coById(co))} seçildi` }); }
  }));
}

async function viewGroup(main) {
  if (S.co) {
    main.innerHTML = `<div class="hero"><h1>Denge Grubu <span>Paneli</span></h1><p>Bu panel dört şirketin genel özetidir; yalnızca <b>Tüm şirketler</b> görünümünde açılır. Şu an <b>${esc(coCur()?.name || '')}</b> seçili.</p>${heroArt()}</div>
      <div class="card" style="padding:22px;display:flex;gap:14px;align-items:center;flex-wrap:wrap"><span>Paneli görmek için üst menüdeki şirket seçiciden <b>Tüm şirketler</b>'i seçin.</span><button type="button" class="btn" id="gpAll">${ico('bldg')}Tüm şirketlere geç</button></div>`;
    $('#gpAll').onclick = () => setCo(null, { msg: 'Tüm şirketler seçildi' });
    return;
  }
  main.innerHTML = skel(6);
  const { mgr, Y, t, P, wr, ctr, cos, T, per, rOpenL } = await groupData();
  const ragBar = (g) => { const n = g.kirmizi + g.sari + g.yesil; return n ? `<div class="gp-rag" title="Kırmızı ${g.kirmizi} · Sarı ${g.sari} · Yeşil ${g.yesil}">${['kirmizi', 'sari', 'yesil'].map((k) => (g[k] ? `<span class="r-${k}" style="flex:${g[k]}">${g[k]}</span>` : '')).join('')}</div>` : '<div class="gp-rag empty">Açık proje yok</div>'; };
  const bad = (v, sfx = '') => (v ? `<b class="late">${v}${sfx}</b>` : `<span class="muted">0</span>`);
  const mon = (v) => (v ? moneyK(v) : '<span class="muted">—</span>');
  const dlg = (o) => `<span class="gp-k" title="Donanım · Lisans · Geliştirme"><i>D</i>${o.D}<i>L</i>${o.L}<i>G</i>${o.G}</span>`;
  const card = (c) => {
    const m = per[c.id];
    return `<div class="card gp-card"><div class="gp-logo">${coLogo(c.ref_prefix, 'lg-c')}</div>
      <div class="gp-nm">${esc(c.name)}</div>
      ${ragBar(m.rag)}
      ${m.any ? `<dl class="gp-dl">
        <dt>Proje (açık / kapalı)</dt><dd>${m.pOpen}<small> / ${m.pClosed}</small></dd>
        <dt>Açık talep</dt><dd>${m.tOpenN} ${dlg(m.tOpen)}</dd>
        <dt>Kapalı talep</dt><dd>${m.tClosedN} ${dlg(m.tClosed)}</dd>
        <dt>Riskli proje / talep</dt><dd>${bad(m.riskyP)}<small> / </small>${bad(m.riskyT)}</dd>
        <dt>Geciken iş / aksiyon</dt><dd>${bad(m.late)}<small> / </small>${bad(m.aLate)}</dd>
        ${mgr ? `<dt>IT faturası <small>(dönem)</small></dt><dd>${mon(m.itP)}</dd>` : ''}
        <dt>Donanım <small>(dönem)</small></dt><dd>${mon(m.cost.D)}</dd>
        <dt>Lisans <small>(dönem)</small></dt><dd>${mon(m.cost.L)}</dd>
        <dt>Geliştirme <small>(dönem)</small></dt><dd>${mon(m.cost.G)}</dd>
        <dt>Sözleşme kararı</dt><dd>${bad(m.ctrNeed)}<small> / ${m.ctr} aktif</small></dd>
      </dl>` : '<div class="gp-none">Bu şirkette henüz kayıt yok.</div>'}
      <button type="button" class="btn o gp-go" data-goco="${c.id}">${coShort(c)} ekranına geç${ico('right')}</button></div>`;
  };
  // dönem seçici
  const perBar = `<div class="card gp-per"><span class="gp-pl">${ico('clock')}Dönem</span>
    <div class="seg">${[["ay", "Ay"], ["ceyrek", "Çeyrek"], ["yil", "Yıl"]].map(([k, l]) => `<a data-pk="${k}" class="${P.k === k ? "on" : ""}">${l}</a>`).join('')}</div>
    <select id="gpPv">${gpPerList(P.k).map(([v, l]) => `<option value="${v}" ${v === P.v ? 'selected' : ''}>${l}</option>`).join('')}</select>
    <small class="muted">IT faturası ve maliyetler bu döneme göre; diğer sayılar bugünkü durum.</small></div>`;
  // 1) proje ve talep durumu
  const kTd = (o, n) => `<td class="r">${o.D}</td><td class="r">${o.L}</td><td class="r">${o.G}</td><td class="r b">${n}</td>`;
  const ptRow = (l, m, cls = '') => `<tr class="${cls}"><td>${l}</td><td class="r">${m.pOpen}</td><td class="r">${m.pClosed}</td>${kTd(m.tOpen, m.tOpenN)}${kTd(m.tClosed, m.tClosedN)}<td class="r">${bad(m.riskyP)}</td><td class="r">${bad(m.riskyT)}</td></tr>`;
  const ptTab = `<div class="tw"><table class="mtable gp-tab gp-pt"><thead><tr><th rowspan="2">Şirket</th><th colspan="2" class="c">Proje</th><th colspan="4" class="c">Açık talep</th><th colspan="4" class="c">Kapalı talep</th><th colspan="2" class="c">Riskli</th></tr>
    <tr><th class="r">Açık</th><th class="r">Kapalı</th><th class="r">Donanım</th><th class="r">Lisans</th><th class="r">Geliştirme</th><th class="r">Toplam</th><th class="r">Donanım</th><th class="r">Lisans</th><th class="r">Geliştirme</th><th class="r">Toplam</th><th class="r">Proje</th><th class="r">Talep</th></tr></thead>
    <tbody>${cos.map((c) => ptRow(esc(coShort(c)), per[c.id])).join('')}${ptRow('<b>Grup toplamı</b>', T, 'tot')}</tbody></table></div>`;
  // 2-3) dönem maliyetleri
  const hasO = T.cost.O > 0;
  const cRow = (l, m, cls = '') => `<tr class="${cls}"><td>${l}</td>${mgr ? `<td class="r">${mon(m.itP)}</td>` : ''}<td class="r">${mon(m.cost.D)}</td><td class="r">${mon(m.cost.L)}</td><td class="r">${mon(m.cost.G)}</td>${hasO ? `<td class="r">${mon(m.cost.O)}</td>` : ''}<td class="r b">${mon(m.costP)}</td>${mgr ? `<td class="r b">${mon(m.costP + m.itP)}</td>` : ''}</tr>`;
  const cTab = `<div class="tw"><table class="mtable gp-tab"><thead><tr><th>Şirket</th>${mgr ? '<th class="r">IT faturası</th>' : ''}<th class="r">Donanım</th><th class="r">Lisans</th><th class="r">Geliştirme</th>${hasO ? '<th class="r">Diğer</th>' : ''}<th class="r">Maliyet toplamı</th>${mgr ? '<th class="r">Genel toplam</th>' : ''}</tr></thead>
    <tbody>${cos.map((c) => cRow(esc(coShort(c)), per[c.id])).join('')}${cRow('<b>Grup toplamı</b>', T, 'tot')}</tbody></table></div>
    <p class="muted gp-note">Maliyetler gerçekleşen kayıtlardır (Donanım: donanım, cihaz, kira · Lisans: lisans, bakım · Geliştirme: geliştirme, danışmanlık).${mgr ? ' IT faturası, dönemdeki aylık faturaların toplamıdır.' : ''}</p>`;
  // 4) riskli projeler ve talepler
  const coTag = (id) => `<span class="cotag">${esc(coShort(coById(id)))}</span>`;
  const rl = rOpenL.filter((r) => !r.top || OPEN(r.top));
  const rTab = rl.length ? `<div class="tw"><table class="rtab2 gp-rk"><thead><tr><th>Şirket</th><th>Proje / Talep</th><th>Risk</th><th>Skor</th><th>Sorumlu</th><th>Önlem</th><th>Gözden geçirme</th><th>Durum</th></tr></thead><tbody>
    ${rl.map((r) => { const w = r.top || r.w; return `<tr class="${r.score >= 15 ? 'rk-row' : ''}"><td>${coTag(r.company_id)}</td>
      <td>${w ? `<a class="code" href="#/kayit/${w.item_no}">${esc(w.ref_code || '')}</a> <small class="muted">${w.item_type === 'cr' ? 'Talep' + (r.top && r.top.item_type === 'cr' ? '' : '') : 'Proje'}</small><br><span class="gp-wt">${esc(w.title)}</span>${r.w && r.top && r.w.id !== r.top.id ? `<br><small class="muted">Alt kayıt: ${esc(r.w.ref_code || '')}</small>` : ''}` : '<span class="muted">Kayda bağlı değil</span>'}</td>
      <td><span class="muted code">${esc(r.ref_code || '')}</span> <b>${esc(r.title)}</b>${r.description ? `<div class="gp-ds">${esc(r.description)}</div>` : ''}<small class="muted">${RCAT[r.category] || ''}${r.response ? ' · ' + RRESP_S[r.response] : ''}</small></td>
      <td class="nw">${rBadge(r.score)}<br><small class="muted">O ${r.probability} × E ${r.impact}</small></td>
      <td>${r.owner_id ? esc(pname(r.owner_id)) : '<span class="late">Atanmadı</span>'}</td>
      <td>${r.mitigation ? `<div class="gp-ds">${esc(r.mitigation)}</div>` : '<span class="muted">—</span>'}${r.contingency ? `<small class="muted">B planı: ${esc(r.contingency)}</small>` : ''}</td>
      <td class="nw ${riskRevLate(r) ? 'late' : ''}">${fD(r.review_date)}${riskRevLate(r) ? `<br><small>${daysSince(r.review_date)} gün gecikti</small>` : ''}</td>
      <td><span class="tag ${RST[r.status][1]}">${RST[r.status][0]}</span></td></tr>`; }).join('')}</tbody></table></div>`
    : '<div class="empty" style="padding:14px">Açık riski olan proje ya da talep yok.</div>';
  // genel göstergeler
  const rows = [
    ['Açık proje (haftalık durum)', (m) => m.proj],
    ['Kırmızı proje', (m) => m.rag.kirmizi, 1], ['Sarı proje', (m) => m.rag.sari],
    ['Geciken iş', (m) => m.late, 1], ['Tıkalı iş', (m) => m.blocked, 1],
    [`${Y} tamamlanan iş`, (m) => m.done],
    ['Açık aksiyon', (m) => m.aOpen], ['Geciken aksiyon', (m) => m.aLate, 1], ['Onay bekleyen kapanış', (m) => m.aWait],
    ['Açık risk', (m) => m.rOpen], ['Kritik risk', (m) => m.rCrit, 1], ['Yüksek risk', (m) => m.rHigh],
    ['Açık proje bütçesi', (m) => m.budget, 0, 1], [`${Y} gerçekleşen maliyet`, (m) => m.real, 0, 1], [`${Y} planlanan maliyet`, (m) => m.plan, 0, 1],
    ...(mgr ? [[`${Y} IT faturası`, (m) => m.itYear, 0, 1]] : []),
    ['Aktif sözleşme', (m) => m.ctr], ['Karar bekleyen sözleşme', (m) => m.ctrNeed, 1],
  ];
  const cell = (v, warn, mn) => `<td class="r">${mn ? (v ? moneyK(v) : '—') : warn && v ? `<b class="late">${v}</b>` : v}</td>`;
  const table = `<div class="tw"><table class="mtable gp-tab"><thead><tr><th>Gösterge</th>${cos.map((c) => `<th class="r">${esc(coShort(c))}</th>`).join('')}<th class="r">Grup toplamı</th></tr></thead><tbody>
    ${rows.map(([l, fn, w, mn]) => `<tr><td>${l}</td>${cos.map((c) => cell(fn(per[c.id]), w, mn)).join('')}${cell(fn(T), w, mn)}</tr>`).join('')}</tbody></table></div>`;
  const att = wr.filter((p) => p.status !== 'tamamlandi' && wkRag(p) !== 'yesil').sort((a, b) => (wkRag(a) === 'kirmizi' ? 0 : 1) - (wkRag(b) === 'kirmizi' ? 0 : 1) || String(a.code).localeCompare(String(b.code)));
  const attH = att.length ? `<div class="gp-list">${att.slice(0, 12).map((p) => `<a class="gp-li" href="#/kayit/${p.no}"><span class="dot r-${wkRag(p)}"></span><span class="gp-lt">${coTag(p.company_id)}<b>${esc(p.code || '')}</b> ${esc(p.title)}<small>${esc((p.reasons || []).slice(0, 2).join(' · ') || RAGS[wkRag(p)][2])}</small></span>${ico('right')}</a>`).join('')}</div>${att.length > 12 ? `<p class="muted" style="margin-top:8px;font-size:12.5px">+${att.length - 12} proje daha · <a href="#/haftalik">Haftalık Durum</a></p>` : ''}`
    : '<div class="empty" style="padding:14px">Kırmızı ya da sarı durumda proje yok.</div>';
  const cn = ctr.filter(ctrNeed).map((c) => ({ c, s: ctrState(c) })).sort((a, b) => (a.s.end || 0) - (b.s.end || 0));
  const ctrH = cn.length ? `<div class="gp-list">${cn.slice(0, 10).map(({ c, s }) => `<a class="gp-li" href="#/sozlesmeler"><span class="dot r-sari"></span><span class="gp-lt">${coTag(c.company_id)}<b>${esc(c.title || c.contract_no || 'Sözleşme')}</b><small>${esc(s.label)}${s.sub ? ' · ' + esc(s.sub) : ''}</small></span>${ico('right')}</a>`).join('')}</div>`
    : '<div class="empty" style="padding:14px">Önümüzdeki dönemde karar gerektiren sözleşme yok.</div>';
  const riskyN = T.riskyP + T.riskyT;
  main.innerHTML = `
  <div class="hero"><h1>Denge Grubu <span>Paneli</span></h1><button type="button" class="btn gp-ppt" id="kurulBtn">${ico('doc')}Kurul Sunumu İndir</button>
    <p>Dört şirketin genel özeti: projeler, talepler, maliyetler, riskler ve sözleşmeler · ${t.toLocaleDateString('tr-TR')}.</p>${heroArt()}</div>
  ${perBar}
  <div class="kpis">
    ${kpiH('', 'r', 'folder', 'Açık / Kapalı Proje', `${T.pOpen} / ${T.pClosed}`, `<span class="${T.rag.kirmizi ? 'dn' : 'up'}">${T.rag.kirmizi} kırmızı · ${T.rag.sari} sarı · ${T.rag.yesil} yeşil</span>`)}
    ${kpiH('', 'b', 'cr', 'Açık / Kapalı Talep', `${T.tOpenN} / ${T.tClosedN}`, `<span class="muted">Açık: ${T.tOpen.D} donanım · ${T.tOpen.L} lisans · ${T.tOpen.G} geliştirme</span>`)}
    ${kpiH('', 'y', 'shield', 'Riskli Proje / Talep', `${T.riskyP} / ${T.riskyT}`, `<span class="${riskyN ? 'dn' : 'up'}">${T.rCrit} kritik · ${T.rHigh} yüksek risk</span>`)}
    ${kpiH('', 'g', 'money', mgr ? 'Dönem IT Faturası + Maliyet' : 'Dönem Maliyeti', moneyK(T.costP + (mgr ? T.itP : 0)), `<span class="muted">${esc(P.label)}</span>`)}
  </div>
  <div class="gp-cards">${cos.map(card).join('')}</div>
  ${repSec('Proje ve Talep Durumu', ptTab, { icon: 'cr', right: '<small class="muted">Bugünkü durum</small>' })}
  ${repSec('Dönem Maliyetleri', cTab, { icon: 'money', right: `<small class="muted">${esc(P.label)}</small>` })}
  ${repSec('Riskli Projeler ve Talepler', rTab, { icon: 'warn', right: `<small class="muted">${rl.length} açık risk · ${riskyN} kayıt</small>` })}
  ${repSec('Genel Göstergeler', table, { icon: 'chart' })}
  <div class="grid2 gp-two">
    ${repSec('Dikkat Gerektiren Projeler', attH, { icon: 'warn', right: `<small class="muted">${att.length} proje</small>` })}
    ${repSec('Karar Bekleyen Sözleşmeler', ctrH, { icon: 'doc', right: `<small class="muted">${cn.length} sözleşme</small>` })}
  </div>`;
  const setP = (p) => { sessionStorage.setItem(GP_KEY, JSON.stringify(p)); const y = window.scrollY; viewGroup(main).then(() => window.scrollTo(0, y)); };
  main.querySelectorAll('[data-pk]').forEach((b) => (b.onclick = () => { if (b.dataset.pk !== P.k) setP({ k: b.dataset.pk, v: gpPerList(b.dataset.pk)[0][0] }); }));
  $('#gpPv').onchange = (e) => setP({ k: P.k, v: e.target.value });
  $('#kurulBtn').onclick = (e) => kurulDownload(e.currentTarget);
  main.querySelectorAll('[data-goco]').forEach((b) => (b.onclick = () => { S.skipHash = true; location.hash = '#/'; setCo(b.dataset.goco, { msg: coById(b.dataset.goco).name + ' seçildi' }); }));
}

// ---------------------------------------------------------------- başlat
async function boot() {
  MUT = Date.now(); cacheClear(); delete S.allItems; // oturum değişti: önceki kullanıcının verisi kullanılmasın
  ROOT().innerHTML = `<div class="boot">${logo('lg-c')}<i class="spin"></i></div>`;
  const rc = new URLSearchParams(location.search).get('rc');
  if (rc) {
    history.replaceState(null, '', location.pathname + (location.hash || ''));
    const { error: re } = await sb.auth.verifyOtp({ token_hash: rc, type: 'recovery' });
    if (re) return viewLogin('Şifre sıfırlama bağlantısı geçersiz ya da süresi dolmuş. “Şifremi unuttum” ile yeniden isteyin.');
    S.recovery = true;
    idleTouch();
  }
  const { data } = await sb.auth.getSession();
  S.session = data.session;
  if (!S.session) return viewLogin();
  if (idleExpired()) { await sb.auth.signOut({ scope: 'local' }); return viewLogin(IDLE_MSG); }
  const { data: me, error } = await sb.from('profiles').select('*').eq('id', S.session.user.id).maybeSingle();
  if (error) return viewLogin(trErr(error));
  if (!me || !me.is_active || (me.expires_at && dt(me.expires_at) < today())) return viewPending(me);
  if (S.recovery || me.must_change_pw) return viewSetPassword(me);
  S.me = me;
  idleStart();
  if (!(await initCo())) return;
  await loadRefs();
  shell();
  route();
}
// şirket bağlamını kur: şirket kullanıcısı kendi şirketine sabit; diğerleri son seçimi kullanır, yoksa seçim ekranı
async function initCo() {
  const { data } = await sb.from('companies').select('id,code,name,short_name,ref_prefix,sort,is_active').order('sort');
  S.companies = (data || []).filter((c) => c.is_active !== false);
  if (isSirket()) { S.co = S.me.company_id || null; return true; }
  let v = null; try { v = localStorage.getItem(CO_KEY); } catch (e) {}
  if (v === 'all') { S.co = null; return true; }
  if (v && coById(v)) { S.co = v; return true; }
  await viewCoPick();
  return false;
}
async function viewCoPick() {
  const me = S.me;
  ROOT().innerHTML = `<div class="copick"><div class="cp-in">
    <div class="cp-top"><div><h1>Hoş geldiniz, ${esc((me.full_name || me.email).split(' ')[0])}</h1><p>Hangi şirketle çalışmak istiyorsunuz? Seçiminizi daha sonra üst bardan değiştirebilirsiniz.</p></div><button class="btn sec" id="cpout">${ico('out')}Çıkış</button></div>
    <div class="cp-grid" id="cpg">${S.companies.map((c) => `<button type="button" class="cp-card" data-co="${c.id}"><span class="cp-logo">${coLogo(c.ref_prefix, 'lg-c')}</span><b>${esc(c.name)}</b><small data-n="${c.id}">&nbsp;</small></button>`).join('')}</div>
    <button type="button" class="cp-card cp-all" data-co="all"><span class="cp-ic">${ico('bldg')}</span><span><b>Denge Grubu · Tüm şirketler</b><small>Dört şirketin kayıtlarını birlikte görün. Yeni kayıt eklemek için bir şirket seçmeniz gerekir.</small></span><small data-n="all"></small></button>
  </div></div>`;
  $('#cpout').onclick = async () => { await sb.auth.signOut(); boot(); };
  ROOT().querySelectorAll('[data-co]').forEach((b) => (b.onclick = async () => {
    await setCo(b.dataset.co === 'all' ? null : b.dataset.co, { boot: true });
    await loadRefs(); shell(); route();
  }));
  // şirket başına açık proje / iş sayısı (yalnızca bilgi)
  const { data } = await rawFrom('work_items').select('company_id,parent_id,item_type,status').eq('is_deleted', false).eq('is_draft', false);
  const open = (data || []).filter((w) => !['tamamlandi', 'iptal'].includes(w.status));
  const txt = (a) => { const pr = a.filter((w) => !w.parent_id && w.item_type === 'proje').length; return a.length ? `${pr} açık proje · ${a.length} açık kayıt` : 'Henüz kayıt yok'; };
  S.companies.forEach((c) => { const el = ROOT().querySelector(`[data-n="${c.id}"]`); if (el) el.textContent = txt(open.filter((w) => w.company_id === c.id)); });
  const al = ROOT().querySelector('[data-n="all"]'); if (al) al.textContent = txt(open);
}
sb.auth.onAuthStateChange((ev) => { if (ev === 'SIGNED_OUT') { S.me = null; } });
boot();

// ---------------------------------------------------------------- WBS (İş Kırılım Yapısı)
const WBS_UI = {}; // proje bazında görünüm tercihi (aç/kapa, ölçek)
const addD = (iso, n) => { const d = dt(iso); d.setDate(d.getDate() + n); return isoD(d); };
const dDiff = (a, b) => Math.round((dt(b) - dt(a)) / 864e5);
// ---------------------------------------------------------------- tatil / iş günü takvimi
// Cumartesi, Pazar ve Tatil Takvimindeki tam günler çalışılmaz; yarım günler çalışma günü sayılır.
// Proje "iş günü takvimi" açıksa WBS süreleri ve bağımlılık gecikmeleri iş günüyle hesaplanır.
const HOL = { rows: [] };
const loadHol = () => cached('hol', 300000, async () => { const { data, error } = await rawFrom('holidays').select('*').order('day'); if (error) throw error; HOL.rows = data || []; return HOL.rows; }).catch(() => HOL.rows);
const holOf = (iso, co) => HOL.rows.filter((h) => h.day === iso && (!h.company_id || h.company_id === co));
const holOff = (iso, co) => holOf(iso, co).some((h) => !h.half);
const isWeekend = (iso) => { const g = dt(iso).getDay(); return g === 0 || g === 6; };
let WC = { on: false, off: new Set(), co: null };
const wcal = (w) => ({ on: !!w?.wbs_workdays, off: new Set(w?.wbs_cal_off || []), co: w?.company_id || null });
const isWork = (iso, C = WC) => C.off.has(iso) || (!isWeekend(iso) && !holOff(iso, C.co));
const nextW = (iso, C = WC) => { let d = iso; for (let k = 0; k < 120 && !isWork(d, C); k++) d = addD(d, 1); return d; };
const wAdd = (iso, n, raw, C = WC) => { if (!C.on || raw || !n) return addD(iso, n); const st = n < 0 ? -1 : 1; let d = iso, k = Math.abs(n); for (let g = 0; k > 0 && g < 6000; g++) { d = addD(d, st); if (isWork(d, C)) k--; } return d; };
const wDiff = (a, b, raw, C = WC) => { if (!C.on || raw) return dDiff(a, b); if (b < a) return -wDiff(b, a, raw, C); let n = 0, d = a; for (let g = 0; d < b && g < 6000; g++) { d = addD(d, 1); if (isWork(d, C)) n++; } return n; };
const snapW = (iso, raw, C = WC) => (!C.on || raw || !iso ? iso : nextW(iso, C));
const holLbl = (iso, co) => { const h = holOf(iso, co); return h.length ? h.map((x) => x.label + (x.half ? ' (yarım gün)' : '')).join(' · ') : isWeekend(iso) ? (dt(iso).getDay() === 6 ? 'Cumartesi' : 'Pazar') : ''; };
const offDay = (iso, co) => !!iso && (isWeekend(iso) || holOff(iso, co));
// tatile / hafta sonuna denk gelen tarih için sor: sonraki iş günü (tarih döner), 'keep' (olduğu gibi) veya null (vazgeç)
const holAsk = (iso, co, what) => new Promise((res) => {
  const nx = nextW(iso, { on: true, off: new Set(), co });
  const { bg, f, close } = modal(`${mHead('clock', 'Çalışılmayan güne denk geliyor')}
    <p style="margin-top:0">${what} <b>${fD(iso)}</b> tarihi çalışılmayan bir gün: <b>${esc(holLbl(iso, co))}</b>.</p>
    <p class="muted" style="font-size:12.5px">Bilerek bu güne planlıyorsanız “Yine de bu tarih” deyin; değilse ilk iş gününe alınsın.</p>
    <div class="form-actions"><button type="button" class="btn ghost" data-a="x">Vazgeç</button><span class="sp"></span><button type="button" class="btn o" data-a="keep">Yine de ${fD(iso)}</button><button type="button" class="btn" data-a="next">${ico('right')}İlk iş günü: ${fD(nx)}</button></div>`, 480);
  let done = false; const fin = (v) => { if (done) return; done = true; close(); res(v); };
  $$('[data-a]', f).forEach((b) => (b.onclick = () => fin(b.dataset.a === 'x' ? null : b.dataset.a === 'next' ? nx : 'keep')));
  $$('[data-close]', bg).forEach((b) => (b.onclick = () => fin(null)));
  bg.onclick = (e) => { if (e.target === bg) fin(null); };
  f.onsubmit = (e) => { e.preventDefault(); fin(nx); };
});
// formdaki tarih alanları için: çalışılmayan güne denk gelenleri sorar; false dönerse kaydetme
const holCheck = async (pairs, co) => {
  for (const [el, what] of pairs) {
    if (!el || !el.value || !offDay(el.value, co)) continue;
    const a = await holAsk(el.value, co, what);
    if (a === null) return false;
    if (a !== 'keep') el.value = a;
  }
  return true;
};
const fDs = (v) => { const x = fD(v); return x && x.length === 10 ? x.slice(0, 5) : x; };

function wbsTree(rows) {
  const by = {}; rows.forEach((r) => ((by[r.parent_id || ''] ||= []).push(r)));
  Object.values(by).forEach((l) => l.sort((a, b) => a.sort - b.sort || (a.created_at < b.created_at ? -1 : 1)));
  const out = [];
  const walk = (pid, pre, lvl) => (by[pid || ''] || []).forEach((r, i) => { const no = pre ? `${pre}.${i + 1}` : String(i + 1); out.push({ ...r, no, lvl, kids: (by[r.id] || []).length }); walk(r.id, no, lvl + 1); });
  walk(null, '', 0);
  return out;
}

// Tüm WBS'ler: proje bazında özet liste + seçilen projenin WBS kartı
async function viewWbsAll(main, q) {
  await loadItems();
  const { data, error } = await noDraft(rawFrom('wbs_items').select('id,work_item_id,parent_id,start_date,end_date,progress,is_milestone,title,base_end,owner_id,owner_text'));
  if (error) { main.innerHTML = `<div class="card empty">${esc(trErr(error))}</div>`; return; }
  const t0 = isoToday(), par = new Set((data || []).map((r) => r.parent_id).filter(Boolean));
  const P = {};
  (data || []).forEach((r) => { (P[r.work_item_id] ||= []).push(r); });
  const list = Object.keys(P).map((id) => itemById(id)).filter(Boolean).map((w) => {
    const R = P[w.id], L = R.filter((r) => !par.has(r.id)), dn = (r) => Number(r.progress) >= 100;
    const s = R.map((r) => r.start_date).sort()[0], e = R.map((r) => r.end_date).sort().pop(), be = R.filter((r) => r.base_end).map((r) => r.base_end).sort().pop();
    const ms = L.filter((r) => r.is_milestone && !dn(r)).sort((a, b) => (a.end_date < b.end_date ? -1 : 1))[0];
    return { w, n: L.length, done: L.filter(dn).length, late: L.filter((r) => !dn(r) && r.end_date < t0).length, act: L.filter((r) => !dn(r) && r.start_date <= t0 && r.end_date >= t0).length,
      s, e, slip: be && e > be ? Math.round((dt(e) - dt(be)) / 864e5) : 0, ms, pct: w.progress_pct != null ? Math.round(Number(w.progress_pct)) : Math.round(L.filter(dn).length / (L.length || 1) * 100) };
  }).sort((a, b) => (a.w.status === 'tamamlandi') - (b.w.status === 'tamamlandi') || b.late - a.late || String(rc(a.w)).localeCompare(String(rc(b.w))));
  const sel = q.get('p') && list.find((x) => String(x.w.item_no) === q.get('p'));
  const opt = list.map((x) => `<option value="${x.w.item_no}" ${sel && sel === x ? 'selected' : ''}>${esc(rc(x.w))} · ${esc(x.w.title)}</option>`).join('');
  const T = list.reduce((a, x) => { a.n += x.n; a.late += x.late; a.act += x.act; return a; }, { n: 0, late: 0, act: 0 });
  const yuk = q.get('v') === 'yuk';
  const tabs = `<div class="seg wb-tabs"><a href="#/wbs${sel ? '?p=' + sel.w.item_no : ''}" class="${yuk ? '' : 'on'}">${ico('list')}Projeler</a><a href="#/wbs?v=yuk${sel ? '&p=' + sel.w.item_no : ''}" class="${yuk ? 'on' : ''}">${ico('users')}Kişi Yükü</a></div>`;
  if (yuk) return wbsLoad(main, q, data || [], par, list, sel, opt, tabs);
  main.innerHTML = `<div class="ph"><div><h1>WBS Planları</h1><p>Tüm projelerin iş kırılım planları. Bir proje seçin; WBS’i burada görüntüleyip düzenleyebilirsiniz.</p></div></div>
    <div class="filters wbsf">${tabs}<select id="wbP" aria-label="Proje"><option value="">Tüm projeler (${list.length})</option>${opt}</select>
      ${sel ? `<a class="btn o" href="#/kayit/${sel.w.item_no}">${ico('right')}Proje sayfasına git</a><a class="btn o" href="#/wbs">${ico('list')}Tüm listeye dön</a>` : ''}</div>
    ${sel ? '<div class="card wbc" id="wbsc"><div class="ch">' + ico('list') + 'WBS</div><div class="muted">Yükleniyor…</div></div>' : !list.length ? '<div class="card empty">Henüz WBS’i olan proje yok. Proje sayfasındaki “WBS” kartından plan oluşturabilir ya da Excel yükleyebilirsiniz.</div>' : `
    <div class="kpis">${kpiH('', 'b', 'list', 'WBS’li proje', list.length, `<small>${T.n} görev</small>`)}${kpiH('', 'g', 'clock', 'Şu an süren görev', T.act, '<small>bugün tarih aralığında</small>')}${kpiH('', T.late ? 'r' : 'g', 'warn', 'Geciken görev', T.late, `<small>${list.filter((x) => x.late).length} projede</small>`)}</div>
    <div class="card tw"><table class="tbl wbl"><thead><tr><th>Proje</th><th>Sorumlu</th><th>Durum</th><th class="r">Görev</th><th style="width:150px">İlerleme</th><th>Başlangıç</th><th>Bitiş</th><th class="r">Geciken</th><th>Sıradaki kilometre taşı</th></tr></thead><tbody>
    ${list.map((x) => `<tr data-p="${x.w.item_no}" class="clk"><td><span class="code">${esc(rc(x.w))}</span> ${esc(x.w.title)}</td><td>${esc(pname(x.w.owner_id))}</td><td>${tagS(x.w.status)}</td><td class="r">${x.done}/${x.n}</td>
      <td><div class="wk-pg"><div class="wk-bar"><u style="width:${Math.max(2, x.pct)}%"></u></div><b>%${x.pct}</b></div></td><td>${fD(x.s)}</td><td>${fD(x.e)}${x.slip ? ` <span class="late" title="İlk plana göre kayma">+${x.slip} g</span>` : ''}</td>
      <td class="r">${x.late ? `<span class="late"><b>${x.late}</b></span>` : '<span class="muted">0</span>'}</td><td>${x.ms ? `◆ ${esc(x.ms.title)} <span class="muted">${fD(x.ms.end_date)}</span>` : '<span class="muted">—</span>'}</td></tr>`).join('')}
    </tbody></table></div>`}`;
  $('#wbP').onchange = (e) => { location.hash = '#/wbs' + (e.target.value ? '?p=' + e.target.value : ''); };
  $$('tr[data-p]', main).forEach((r) => (r.onclick = () => { location.hash = '#/wbs?p=' + r.dataset.p; }));
  if (sel) { const box = $('#wbsc'); let cur = sel.w; const soft = async () => { const y = window.scrollY; cur = await wbsFresh(cur); await wbsCard(box, cur, canEdit(cur), soft); window.scrollTo(0, y); }; wbsCard(box, cur, canEdit(cur), soft).catch((e) => console.error(e)); }
}
// Kişi yükü: tamamlanmamış WBS görevlerinin kişilere ve haftalara dağılımı (tüm projeler birlikte)
const WL_HI = 5, WL_MID = 3; // haftada 5+ görev aşırı yük, 3-4 yoğun
function wbsLoad(main, q, data, par, list, sel, opt, tabs) {
  const NW = 12, ws0 = q.get('w') || wkMon(new Date()), weeks = Array.from({ length: NW }, (_, i) => wkAdd(ws0, i * 7));
  const pj = Object.fromEntries(list.map((x) => [x.w.id, x.w]));
  const L = data.filter((r) => !par.has(r.id) && Number(r.progress) < 100 && pj[r.work_item_id] && (!sel || r.work_item_id === sel.w.id) && pj[r.work_item_id].status !== 'tamamlandi');
  const P = {};
  // dış sorumlular "Axata & KT & Lojistik" gibi grup yazılmış olabilir: & , / ile ayrılır, her ekip ayrı satırda sayılır
  const owners = (r) => r.owner_id ? [[r.owner_id, pname(r.owner_id), false]]
    : r.owner_text ? r.owner_text.split(/\s*(?:&|,|\/|\+)\s*/).map((s) => s.trim()).filter(Boolean).map((s) => ['t:' + s.toLocaleLowerCase('tr-TR'), s.charAt(0).toLocaleUpperCase('tr-TR') + s.slice(1), true]) : [['_', 'Sorumlusu atanmamış', false]];
  L.forEach((r) => owners(r).forEach(([k, name, ext]) => {
    const o = (P[k] ||= { k, name, ext, none: k === '_', W: weeks.map(() => []), all: 0 });
    weeks.forEach((w, i) => { if (r.start_date <= wkAdd(w, 6) && r.end_date >= w) o.W[i].push(r); });
    o.all++;
  }));
  const people = Object.values(P).filter((o) => o.W.some((x) => x.length)).sort((a, b) => a.none - b.none || Math.max(...b.W.map((x) => x.length)) - Math.max(...a.W.map((x) => x.length)) || a.name.localeCompare(b.name, 'tr'));
  const lvl = (n) => (n >= WL_HI ? 'hi' : n >= WL_MID ? 'mid' : n ? 'lo' : '');
  const over = people.filter((o) => !o.none && o.W.some((x) => x.length >= WL_HI));
  const thisW = wkMon(new Date());
  main.innerHTML = `<div class="ph"><div><h1>WBS Planları</h1><p>Kişi yükü: tamamlanmamış WBS görevlerinin kişilere ve haftalara dağılımı. Bir görev başlangıç–bitiş aralığına giren her haftada sayılır. Hücreye tıklayınca görevler listelenir.</p></div></div>
    <div class="filters wbsf">${tabs}<select id="wbP" aria-label="Proje"><option value="">Tüm projeler (${list.length})</option>${opt}</select>
      <span class="sp"></span><div class="seg"><a id="wlP" title="Önceki 4 hafta">‹</a><a id="wlT" class="${ws0 === thisW ? 'on' : ''}">Bu hafta</a><a id="wlN" title="Sonraki 4 hafta">›</a></div></div>
    <div class="kpis">${kpiH('', 'b', 'users', 'Görevi olan kişi', people.filter((o) => !o.none).length, `<small>${fD(weeks[0])} – ${fD(wkAdd(weeks[NW - 1], 6))}</small>`)}${kpiH('', over.length ? 'r' : 'g', 'warn', 'Aşırı yüklenen kişi', over.length, `<small>${over.length ? esc(over.slice(0, 3).map((o) => o.name).join(', ')) : 'Haftada ' + WL_HI + '+ görevi olan yok'}</small>`)}${kpiH('', P._ ? 'y' : 'g', 'task', 'Sorumlusu atanmamış görev', P._ ? P._.all : 0, '<small>WBS’te sorumlu seçilmemiş</small>')}</div>
    ${people.length ? `<div class="card tw"><table class="tbl wl"><thead><tr><th>Kişi</th>${weeks.map((w) => `<th class="c ${w === thisW ? 'now' : ''}" title="${fD(w)} – ${fD(wkAdd(w, 6))}">${fD(w).slice(0, 5)}<small>${w === thisW ? 'bu hafta' : 'H' + isoWeek(w)}</small></th>`).join('')}</tr></thead><tbody>
      ${people.map((o) => `<tr class="${o.none ? 'none' : ''}"><td><span class="av s">${esc(o.none ? '?' : initials(o.name))}</span> ${esc(o.name)}${o.ext ? ' <span class="muted">(dış)</span>' : ''}</td>${o.W.map((x, i) => `<td class="c ${weeks[i] === thisW ? 'now' : ''}">${x.length ? `<a class="wl-c ${lvl(x.length)}" data-wl="${o.k}|${i}">${x.length}</a>` : ''}</td>`).join('')}</tr>`).join('')}
    </tbody></table></div>
    <p class="muted" style="font-size:11.5px;margin-top:8px"><span class="wl-c lo">1–2</span> normal · <span class="wl-c mid">${WL_MID}–${WL_HI - 1}</span> yoğun · <span class="wl-c hi">${WL_HI}+</span> aşırı yük (aynı haftada süren görev sayısı)</p>`
    : '<div class="card empty">Bu dönemde sorumluya atanmış, tamamlanmamış WBS görevi yok.</div>'}`;
  const go = (w, p) => { const s = new URLSearchParams({ v: 'yuk' }); if (p) s.set('p', p); if (w && w !== thisW) s.set('w', w); location.hash = '#/wbs?' + s.toString(); };
  const curP = sel ? sel.w.item_no : '';
  $('#wbP').onchange = (e) => go(q.get('w'), e.target.value);
  $('#wlP').onclick = () => go(wkAdd(ws0, -28), curP); $('#wlN').onclick = () => go(wkAdd(ws0, 28), curP); $('#wlT').onclick = () => go(thisW, curP);
  $$('[data-wl]', main).forEach((a) => (a.onclick = () => {
    const [k, i] = a.dataset.wl.split('|'), o = P[k], R = o.W[i].slice().sort((x, y) => (x.end_date < y.end_date ? -1 : 1)), w = weeks[i];
    const { f } = modal(`${mHead('users', `${esc(o.name)} · ${fD(w)} – ${fD(wkAdd(w, 6))}`)}
      <p class="muted" style="margin-top:0;font-size:12.5px">Bu hafta süren ${R.length} görev${R.length >= WL_HI ? ' · <b class="late">aşırı yük</b>' : ''}</p>
      <div class="tw"><table class="tbl"><thead><tr><th>Proje</th><th>Görev</th><th>Sorumlu (WBS)</th><th>Başlangıç</th><th>Bitiş</th><th class="r">İlerleme</th></tr></thead><tbody>
      ${R.map((r) => { const p = pj[r.work_item_id]; return `<tr><td><a href="#/wbs?p=${p.item_no}" data-close><span class="code">${esc(rc(p))}</span></a></td><td>${r.is_milestone ? '◆ ' : ''}${esc(r.title)}</td><td class="muted">${esc(r.owner_id ? pname(r.owner_id) : r.owner_text || '—')}</td><td>${fD(r.start_date)}</td><td>${fD(r.end_date)}${r.end_date < isoToday() ? ' <span class="late">gecikti</span>' : ''}</td><td class="r">%${Math.round(Number(r.progress))}</td></tr>`; }).join('')}
      </tbody></table></div><div class="form-actions"><span class="sp"></span><button type="button" class="btn o" data-close>Kapat</button></div>`, 760);
    f.onsubmit = (e) => e.preventDefault();
  }));
}
const isoWeek = (iso) => { const d = dt(iso); d.setDate(d.getDate() + 3 - ((d.getDay() + 6) % 7)); const y = new Date(d.getFullYear(), 0, 4); return 1 + Math.round(((d - y) / 864e5 - 3 + ((y.getDay() + 6) % 7)) / 7); };
// Projeler arası bağımlılık: dış öncüllerin tarihleri (d.ext) ve bu projeye bağlı dış ardıllar (WBS_UI[w.id].out)
async function wbsExt(w, deps0, inT) {
  const U = (WBS_UI[w.id] ||= { closed: new Set(), z: 'gun' });
  const extIds = [...new Set(deps0.filter((d) => !inT.has(d.pred_id)).map((d) => d.pred_id))];
  const outQ = inT.size ? rawFrom('wbs_deps').select('*').in('pred_id', [...inT]).neq('work_item_id', w.id).then((r) => r, () => ({ data: [] })) : { data: [] };
  const [{ data: ex }, { data: out }] = await Promise.all([extIds.length ? rawFrom('wbs_items').select('id,work_item_id,title,start_date,end_date,progress').in('id', extIds) : { data: [] }, outQ]);
  const proj = (id) => itemById(id);
  const E = Object.fromEntries((ex || []).map((r) => [r.id, r]));
  deps0.forEach((d) => { const r = E[d.pred_id]; if (!r) return; const p = proj(r.work_item_id);
    d.ext = { s: r.start_date, e: r.end_date, prog: Number(r.progress), title: r.title, pid: r.work_item_id, pno: p?.item_no, code: p ? rc(p) : 'Diğer proje', lbl: `${p ? rc(p) : 'Diğer proje'} › ${r.title}` }; });
  U.out = [];
  if (out?.length) {
    const { data: sx } = await rawFrom('wbs_items').select('id,work_item_id,title,start_date').in('id', [...new Set(out.map((d) => d.succ_id))]);
    const S = Object.fromEntries((sx || []).map((r) => [r.id, r]));
    U.out = out.filter((d) => S[d.succ_id]).map((d) => { const s = S[d.succ_id], p = proj(s.work_item_id); return { ...d, code: p ? rc(p) : 'Diğer proje', pno: p?.item_no, title: s.title, s: s.start_date }; });
  }
}
// WBS değişince projenin hesaplanan alanlarını (tarih, % tamamlanma) tazele; liste önbelleğini de güncelle
async function wbsFresh(w) {
  const { data } = await rawFrom('work_items').select('*').eq('id', w.id).maybeSingle();
  if (!data) return w;
  const n = { ...w, ...data }, i = (S.items || []).findIndex((x) => x.id === w.id); if (i >= 0) S.items[i] = { ...S.items[i], ...data };
  const pc = $('#main .det [data-wpct]'); if (pc && data.progress_pct != null) pc.textContent = '%' + Math.round(Number(data.progress_pct));
  // Genel Bilgiler formundaki tarihleri WBS'ten gelen yeni değerlerle eşitle (sayfayı yeniden açmaya gerek kalmasın)
  const df = $('#df');
  if (df) {
    const { count } = await rawFrom('wbs_items').select('id', { count: 'exact', head: true }).eq('work_item_id', w.id);
    ['start_date', 'due_date', 'est_start_date', 'est_due_date'].forEach((k) => {
      const el = df.querySelector(`[name="${k}"]`); if (!el) return;
      const v = data[k] || ''; if (el.value !== v) { el.value = v; el.classList.add('wb-flash'); setTimeout(() => el.classList.remove('wb-flash'), 1600); }
      if (count) el.disabled = true;
    });
  }
  return n;
}
async function wbsCard(box, w, edit, reload) {
  const [{ data: rows, error }, { data: hist }, { data: deps0 }] = await Promise.all([
    rawFrom('wbs_items').select('*').eq('work_item_id', w.id),
    rawFrom('wbs_history').select('*').eq('work_item_id', w.id).order('changed_at', { ascending: false }),
    rawFrom('wbs_deps').select('*').eq('work_item_id', w.id).then((r) => r, () => ({ data: [] })),
  ]);
  if (error) { box.innerHTML = `<div class="ch">${ico('list')}WBS</div><div class="muted">WBS yüklenemedi: ${esc(error.message)}</div>`; return; }
  await loadHol(); WC = wcal(w);
  const U = (WBS_UI[w.id] ||= { closed: new Set(), z: 'gun' });
  const tree = wbsTree(rows || []);
  const inT = new Set(tree.map((r) => r.id));
  await wbsExt(w, deps0 || [], inT);
  const deps = (deps0 || []).filter((d) => inT.has(d.succ_id) && (inT.has(d.pred_id) || d.ext));
  const noOf = Object.fromEntries(tree.map((r) => [r.id, r.no]));
  const plan = tree.length ? wbsSchedule(tree, deps) : { changes: [], conflicts: [] };
  const CP = tree.length ? wbsCritical(tree, deps) : { fl: {}, crit: new Set() };
  const nCrit = tree.filter((r) => !r.kids && CP.crit.has(r.id)).length;
  const cfl = new Set(plan.conflicts.map((c) => c.id));
  U.deps = deps; U.CP = CP;
  const tstC = tree.filter((r) => !r.kids && !r.is_test && /test|uat/i.test(r.title.replace(/İ/g, 'i')));
  deps.forEach((d) => d.ext && (noOf[d.pred_id] = '↗' + d.ext.code.replace(/^[A-ZÇĞİÖŞÜ]+-/, '')));
  const H = {}; (hist || []).forEach((h) => (H[h.wbs_id] ||= []).push(h));
  const leaves = tree.filter((r) => !r.kids), today0 = isoToday();
  const late = (r) => Number(r.progress) < 100 && r.end_date < today0;
  const done = leaves.filter((r) => Number(r.progress) >= 100).length, prog = leaves.filter((r) => Number(r.progress) > 0 && Number(r.progress) < 100).length;
  const nLate = leaves.filter(late).length;
  const pct = w.progress_pct != null ? Number(w.progress_pct) : 0;
  const tops = tree.filter((r) => !r.parent_id);
  const s0 = tops.length ? tops.map((r) => r.start_date).sort()[0] : null, e0 = tops.length ? tops.map((r) => r.end_date).sort().pop() : null;
  const bEnd = rows.filter((r) => r.base_end).map((r) => r.base_end).sort().pop();
  const ms = leaves.filter((r) => r.is_milestone).sort((a, b) => (a.end_date < b.end_date ? -1 : 1));
  const nextMs = ms.find((r) => Number(r.progress) < 100) || ms[ms.length - 1];
  const slip = bEnd && e0 ? dDiff(bEnd, e0) : 0;
  const head = `<div class="ch"><a class="wb-tg" id="wbTg" title="Aç / Kapat"><i class="car">▾</i>${ico('list')}WBS · İş Kırılım Yapısı</a> ${tree.length ? `<span class="muted" style="font-weight:500;font-size:12px">${leaves.length} görev</span><span class="wb-sum">%${Math.round(pct)} tamamlandı · ${fDs(s0)} → ${fDs(e0)}${nLate ? ` · <b class="late">${nLate} geciken</b>` : ''}${plan.conflicts.length ? ` · <b style="color:#D97706">${plan.conflicts.length} çakışma</b>` : ''}</span>` : ''}<span class="sp"></span>
    ${edit ? `<button class="btn sm" id="wbAdd">${ico('plus')}Aşama</button>${tree.length ? `<button class="btn sm o" id="wbAddT">${ico('plus')}Görev</button>` : ''}<button class="btn sm o" id="wbImp">${ico('upload')}Excel'den Aktar</button><button class="btn sm o" id="wbCopy" title="${tree.length ? 'Başka projenin WBS satırlarını bu planın sonuna ekler; mevcut satırlar değişmez' : 'Başka projenin WBS planını bu projeye kopyalar'}">${ico('folder')}${tree.length ? 'Başka Projeden Ekle' : 'Başka Projeden Kopyala'}</button>` : ''}
    <button class="btn sm o wb-calb ${WC.on ? 'on' : ''}" id="wbCal" title="Hafta sonu ve tatil günleri sürelere sayılmasın">${ico('clock')}İş günü takvimi: ${WC.on ? 'Açık' : 'Kapalı'}</button>
    ${tree.length ? `<button class="btn sm o" id="wbExp">${ico('down')}Excel'e İndir</button>` : ''}${edit && tree.length ? `<button class="btn sm o wb-del" id="wbClr" title="Bu projedeki tüm WBS satırlarını siler">${ico('x')}WBS'i Sil</button>` : ''}</div>
    ${(() => { const n = tree.filter((r) => !r.kids && !r.owner_id && Number(r.progress) < 100).length; return n ? `<div class="wb-plan wb-nown">${ico('users')}<span><b>${n} görevin sorumlu kişisi yok.</b> Bu görevler için gecikme bildirimi, izinde iş devri ve ekip gecikme takibi çalışmaz.</span>${edit ? '<button class="btn sm" id="wbOwn">Sorumlu Ata</button>' : ''}</div>` : ''; })()}
    ${edit && (plan.changes.length || plan.conflicts.length || plan.loop) ? `<div class="wb-plan ${plan.loop || plan.conflicts.length ? 'bad' : ''}">${ico('warn')}<span>${plan.loop ? 'Bağımlılıklar döngü oluşturuyor.' : ''}${plan.changes.length ? `Bağımlılıklara göre <b>${plan.changes.length} görevin</b> tarihi güncellenmeli${plan.end1 !== plan.end0 ? ` · proje bitişi ${fD(plan.end0)} → <b>${fD(plan.end1)}</b>` : ''}.` : ''}${plan.conflicts.length ? ` <b>${plan.conflicts.length} çakışma:</b> başlamış veya sabit tarihli görev öncülünden önce başlıyor.` : ''}</span>${plan.changes.length || plan.conflicts.length ? '<button class="btn sm" id="wbPlan">Önizle ve Uygula</button>' : ''}</div>` : ''}`;
  if (!tree.length) {
    box.innerHTML = head + `<div class="empty" style="padding:18px">Bu projede henüz WBS yok.${edit ? ' “Aşama” ile elle başlayabilir, hazır Excel planınızı “Excel’den Aktar” ile yükleyebilir ya da benzer bir projenin planını “Başka Projeden Kopyala” ile alabilirsiniz. WBS girildiğinde projenin başlangıç/bitiş tarihleri ve tamamlanma oranı WBS’ten otomatik hesaplanır.' : ''}</div>`;
    bindWbsHead(box, w, edit, tree, reload);
    return;
  }
  const kp = `<div class="wb-kp">
    <div class="wb-k"><small>Fiziksel İlerleme</small><b>%${Math.round(pct)}</b><div class="wb-pb"><i style="width:${pct}%"></i></div><span>Görev süresine göre ağırlıklı</span></div>
    <div class="wb-k"><small>Görevler</small><b>${leaves.length}</b><div class="wb-s3"><i style="width:${(done / leaves.length) * 100}%;background:var(--green)"></i><i style="width:${(prog / leaves.length) * 100}%;background:var(--wb-on)"></i></div><span>${done} bitti · ${prog} devam · ${leaves.length - done - prog} başlamadı</span></div>
    <div class="wb-k ${nLate ? 'bad' : ''}"><small>Geciken Görev</small><b>${nLate}</b><span>Bitişi geçmiş, %100 olmayan</span></div>
    <div class="wb-k"><small>Kilometre Taşı</small><b class="sm">${nextMs ? '◆ ' + esc(nextMs.title) : '—'}</b><span>${nextMs ? 'Plan: ' + fD(nextMs.end_date) + (Number(nextMs.progress) >= 100 ? ' · tamamlandı' : '') : 'Görevde “kilometre taşı” işaretleyin'}</span></div>
    <div class="wb-k wide"><small>Plan (WBS'ten) ${w.status === 'planlama' ? '· tahmini' : ''}</small><b class="sm">${fD(s0)} → ${fD(e0)}</b><span>${bEnd ? `İlk plan bitiş ${fD(bEnd)}${slip ? ` · <em class="${slip > 0 ? 'late' : 'ok'}">${slip > 0 ? '+' : ''}${slip} gün</em>` : ' · kayma yok'}` : w.status === 'planlama' ? 'İlk plan, proje “Devam Ediyor”a alınınca dondurulur' : ''}${nLate && e0 < today0 ? ` · <em class="late">bitiş ${dDiff(e0, today0)} gün geçti</em>` : ''}${nCrit ? `<br>Kritik yol: <b class="late">${nCrit} görev</b>${deps.length ? '' : ' <span title="Görevler bağımlılıkla bağlanınca kritik yol anlamlı hale gelir">(bağımlılık yok)</span>'}` : ''}</span></div>
  </div>`;
  // zaman ekseni
  const DW = { gun: 24, hafta: 9, ay: 3.2 }[U.z];
  const mn = [s0, ...rows.map((r) => r.base_start).filter(Boolean)].sort()[0], mx = [e0, today0, ...rows.map((r) => r.base_end).filter(Boolean)].sort().pop();
  let S0 = dt(addD(mn, -2)); S0.setDate(S0.getDate() - ((S0.getDay() + 6) % 7)); // pazartesiye hizala
  if (U.z === 'ay') S0 = new Date(S0.getFullYear(), S0.getMonth(), 1);
  const nd = Math.max(dDiff(isoD(S0), mx) + 8, 14), X = (iso) => dDiff(isoD(S0), iso) * DW, Wd = nd * DW;
  let hd = '', cols = '';
  for (let i = 0; i < nd; i++) {
    const d = new Date(+S0 + i * 864e5), iso = isoD(d), we = d.getDay() === 0 || d.getDay() === 6, mon = d.getDay() === 1, m1 = d.getDate() === 1;
    const ho = holOf(iso, w.company_id), hc = ho.some((h) => !h.half) ? 'ho' : ho.length ? 'hh' : '', ht = ho.length ? ` title="${esc(holLbl(iso, w.company_id))}${WC.off.has(iso) ? ' · bu projede çalışılır' : ''}"` : '';
    if (U.z === 'gun') {
      if (mon) hd += `<b class="wb-wk" style="left:${i * DW}px">${d.getDate()} ${d.toLocaleDateString('tr-TR', { month: 'short' })}</b>`;
      hd += `<i class="wb-dy ${we ? 'we' : ''} ${hc} ${iso === today0 ? 'td' : ''}" style="left:${i * DW}px;width:${DW}px"${ht}>${d.getDate()}</i>`;
      cols += `<i class="wb-col ${we ? 'we' : ''} ${hc} ${mon ? 'wkb' : ''}" style="left:${i * DW}px;width:${DW}px"${ht}></i>`;
    } else if (U.z === 'hafta') {
      if (m1 || i === 0) hd += `<b class="wb-wk" style="left:${i * DW}px">${d.toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' })}</b>`;
      if (mon) { hd += `<i class="wb-dy" style="left:${i * DW}px;width:${7 * DW}px">${d.getDate()}</i>`; cols += `<i class="wb-col wkb" style="left:${i * DW}px;width:${7 * DW}px"></i>`; }
    } else if (m1 || i === 0) {
      const dm = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate() - d.getDate() + 1;
      if (d.getMonth() === 0 || i === 0) hd += `<b class="wb-wk" style="left:${i * DW}px">${d.getFullYear()}</b>`;
      hd += `<i class="wb-dy" style="left:${i * DW}px;width:${dm * DW}px">${d.toLocaleDateString('tr-TR', { month: 'short' })}</i>`;
      cols += `<i class="wb-col wkb ${d.getMonth() % 2 ? 'we' : ''}" style="left:${i * DW}px;width:${dm * DW}px"></i>`;
    }
  }
  // satırlar (kapalı üst satırların altı gizli)
  const hidden = new Set(); tree.forEach((r) => { if (r.parent_id && (hidden.has(r.parent_id) || U.closed.has(r.parent_id))) hidden.add(r.id); });
  const vis = tree.filter((r) => !hidden.has(r.id) && (!U.cp || CP.crit.has(r.id)));
  const prc = (v) => `<span class="wb-pr"><span class="m"><i class="${v >= 100 ? 'f' : ''}" style="width:${v}%"></i></span><span>%${Math.round(v)}</span></span>`;
  const EDM = edit && U.ed;
  const ppl = EDM ? Object.entries(activeProfiles ? activeProfiles() : {}).sort((a, b) => String(a[1]).localeCompare(String(b[1]), 'tr')) : [];
  const predTxt = (r) => deps.filter((d) => d.succ_id === r.id && !d.ext).map((d) => depLbl(d, noOf[d.pred_id]).replace('·', '')).join(', ');
  // ardıllar: bu satır bitince (ya da başlayınca) hangi satırlar bekliyor
  const sucTxt = (r) => deps.filter((d) => d.pred_id === r.id && noOf[d.succ_id]).map((d) => noOf[d.succ_id]).join(', ');
  const depTip = (r) => { const a = deps.filter((d) => d.succ_id === r.id).map((d) => `${noOf[d.pred_id] || d.ext?.code || ''} · ${DEP_T[d.dep_type]}${d.lag_days ? ` ${d.lag_days > 0 ? '+' : ''}${d.lag_days} gün` : ''}`), b = deps.filter((d) => d.pred_id === r.id && noOf[d.succ_id]).map((d) => `${noOf[d.succ_id]} · ${tree.find((x) => x.id === d.succ_id)?.title || ''}`);
    return [a.length ? 'Öncül (bunu bekler):\n' + a.join('\n') : '', b.length ? 'Ardıl (bunu bekleyen):\n' + b.join('\n') : ''].filter(Boolean).join('\n\n'); };
  const L = vis.map((r) => {
    const p = Number(r.progress), lt = late(r), hh = H[r.id] || [];
    if (EDM) {
      const who = r.owner_id ? pname(r.owner_id) : r.owner_text || '', xd = deps.filter((d) => d.succ_id === r.id && d.ext);
      const own = `<select class="wi ${!r.kids && !r.owner_id ? 'nown' : ''}" data-f="owner" title="${esc(r.owner_text ? 'Ekip / firma: ' + r.owner_text : '')}"><option value="">${r.kids ? '—' : 'Kişi seçin'}</option>${ppl.map(([id, n]) => `<option value="${id}" ${id === r.owner_id ? 'selected' : ''}>${esc(n)}</option>`).join('')}${r.owner_id && !ppl.some(([id]) => id === r.owner_id) ? `<option value="${r.owner_id}" selected>${esc(who)}</option>` : ''}</select>`;
      return `<div class="wb-r ed ${r.kids ? 'wph' : ''} ${cfl.has(r.id) ? 'cf' : ''} ${CP.crit.has(r.id) ? 'kr' : ''} l${r.lvl}" data-id="${r.id}">
      <span class="no">${U.cp ? '' : '<i class="wb-dg" title="Sürükleyerek taşıyın">⠿</i>'}<a data-open title="Ayrıntıları aç (not, test, fiili tarih)">${r.no}</a></span><span class="t">${r.kids ? `<a class="car" data-tg="${r.id}">${U.closed.has(r.id) ? '▸' : '▾'}</a>` : ''}${r.is_milestone ? '<i class="wb-ms">◆</i>' : ''}${r.fixed ? `<i class="wb-lk" title="Sabit tarih">${ico('lock')}</i>` : ''}<input class="wi" data-f="title" value="${esc(r.title)}" maxlength="300"></span>
      <span class="pd">${r.kids ? '' : `<input class="wi" data-f="pred" value="${esc(predTxt(r))}" title="Öncül satır numaraları, virgülle: 1.2, 1.3 · Başla→Başla için BB (1.2BB) · Bitir→Bitir için BiBi · gecikme +2g / öne çekme -1g${xd.length ? `
Diğer projelerden: ${xd.map((d) => d.ext.code).join(', ')} (formdan düzenlenir)` : ''}">${xd.length ? `<i class="wb-xp" title="${esc(xd.map((d) => d.ext.lbl).join('\n'))}">↗${xd.length}</i>` : ''}${sucTxt(r) ? `<i class="wb-su ed" title="${esc('Ardıl (bunu bekleyen): ' + sucTxt(r) + '\nArdılın kendi satırından düzenlenir.')}">→ ${sucTxt(r)}</i>` : ''}`}</span>
      <span class="who">${own}${r.owner_text ? `<small class="wb-team">${esc(r.owner_text)}</small>` : ''}</span>
      ${r.kids ? `<span class="d c">${wDiff(r.start_date, r.end_date)}</span>${prc(p)}<span class="d">${fDs(r.start_date)}</span><span class="d ${lt ? 'late' : ''}">${fDs(r.end_date)}</span>`
        : `<span><input class="wi c" data-f="dur" type="number" min="0" max="3650" value="${wDiff(r.start_date, r.end_date, r.allow_holiday)}"${r.allow_holiday ? ' title="Tatil / hafta sonunda da çalışılır: süre takvim günü"' : ''}></span><span><input class="wi c" data-f="progress" type="number" min="0" max="100" value="${Math.round(p)}"></span><span><input class="wi" data-f="start" type="date" value="${r.start_date}"></span><span><input class="wi ${lt ? 'late' : ''}" data-f="end" type="date" value="${r.end_date}"></span>`}</div>`;
    }
    const who = r.owner_id ? pname(r.owner_id) + (r.owner_text ? ` (${r.owner_text})` : '') : r.owner_text ? r.owner_text + ' · kişi atanmamış' : '';
    const htip = hh.length ? '\nTarih geçmişi:\n' + hh.map((h) => `• ${fD(h.changed_at)} ${pname(h.changed_by)}: ${h.old_start !== h.new_start ? `başl. ${fD(h.old_start)}→${fD(h.new_start)} ` : ''}${h.old_end !== h.new_end ? `bitiş ${fD(h.old_end)}→${fD(h.new_end)} (${dDiff(h.old_end, h.new_end) > 0 ? '+' : ''}${dDiff(h.old_end, h.new_end)} gün)` : ''}${h.reason ? ` · “${h.reason}”` : ''}`).join('\n') : '';
    return `<div class="wb-r ${r.kids ? 'wph' : ''} ${cfl.has(r.id) ? 'cf' : ''} ${CP.crit.has(r.id) ? 'kr' : ''} l${r.lvl}" data-id="${r.id}" title="${esc(`${r.no} · ${r.title}${who ? '\nSorumlu: ' + who : ''}\n${fD(r.start_date)} → ${fD(r.end_date)} · %${Math.round(p)}${CP.crit.has(r.id) ? '\nKRİTİK YOL: gecikirse proje bitişi kayar' : CP.fl[r.id] != null && p < 100 ? `\nEsneklik: ${CP.fl[r.id]} gün (proje bitişini kaydırmadan)` : ''}${r.actual_start ? `\nFiili: ${fD(r.actual_start)} → ${r.actual_end ? fD(r.actual_end) : 'devam ediyor'}` : ''}${r.base_end && (r.base_end !== r.end_date || r.base_start !== r.start_date) ? `\nİlk plan: ${fD(r.base_start)} → ${fD(r.base_end)}` : ''}${r.note ? '\nNot: ' + r.note : ''}${htip}`)}">
      <span class="no">${r.no}</span><span class="t">${r.kids ? `<a class="car" data-tg="${r.id}">${U.closed.has(r.id) ? '▸' : '▾'}</a>` : ''}${r.is_milestone ? '<i class="wb-ms">◆</i>' : ''}${r.fixed ? `<i class="wb-lk" title="Sabit tarih: bağımlılıkla kaydırılmaz">${ico('lock')}</i>` : ''}${CP.crit.has(r.id) && !r.kids ? '<i class="wb-kb" title="Kritik yol">K</i>' : ''}${r.is_test && !r.kids ? `<i class="wb-tb ${r.test_result || ''}" title="Test görevi · ${r.test_result === 'gecti' ? 'Geçti' : r.test_result === 'kaldi' ? 'Kaldı' : 'henüz test edilmedi'}">${r.test_result === 'gecti' ? 'T✓' : r.test_result === 'kaldi' ? 'T✗' : 'T'}</i>` : ''}${cfl.has(r.id) ? `<i class="wb-cf" title="${esc((plan.conflicts.find((c) => c.id === r.id) || {}).why ? `Çakışma: öncül (${plan.conflicts.find((c) => c.id === r.id).why}) nedeniyle en erken ${fD(plan.conflicts.find((c) => c.id === r.id).req)} başlamalı` : '')}">⚠</i>` : ''}<span class="tt">${esc(r.title)}</span>${r.kids && U.closed.has(r.id) ? `<em class="wb-more">${tree.filter((x) => x.parent_id === r.id).length} alt satır</em>` : ''}${hh.length ? `<em class="wb-rev">↻ ${hh.length}</em>` : ''}</span>
      <span class="pd" title="${esc(depTip(r))}">${(() => { const pr = deps.filter((d) => d.succ_id === r.id).map((d) => depLbl(d, noOf[d.pred_id])).join(', '), su = sucTxt(r); return `${pr ? `<i class="wb-pr">${pr}</i>` : ''}${su ? `<i class="wb-su">→ ${su}</i>` : ''}`; })()}</span><span class="who">${r.owner_id ? `<i class="gav">${esc(initials(pname(r.owner_id)))}</i>${esc(pname(r.owner_id))}${r.owner_text ? `<small class="wb-team">${esc(r.owner_text)}</small>` : ''}` : r.owner_text ? `<span class="wb-team nk" title="Sorumlu kişi atanmamış: bildirim, izin devri ve gecikme takibi çalışmaz">${esc(r.owner_text)}</span>` : ''}</span><span class="d c">${wDiff(r.start_date, r.end_date, r.allow_holiday)}</span>${prc(p)}<span class="d">${fDs(r.start_date)}</span><span class="d ${lt ? 'late' : ''}">${fDs(r.end_date)}</span></div>`;
  }).join('');
  const R = vis.map((r) => {
    const p = Number(r.progress), lt = late(r), l = X(r.start_date), wd = Math.max(dDiff(r.start_date, r.end_date), 0.5) * DW;
    let b = '';
    if (r.kids) b = `<div class="wb-sm" style="left:${l}px;width:${wd}px"><div class="ln"><i style="width:${p}%"></i></div></div>`;
    else if (r.is_milestone) b = `<i class="wb-dia ${p >= 100 ? 'ok' : lt ? 'late' : ''}" style="left:${X(r.end_date)}px"></i>`;
    else b = `<div class="wb-b ${p >= 100 ? 'done' : lt ? 'late' : ''} ${CP.crit.has(r.id) ? 'crit' : ''}" style="left:${l}px;width:${wd}px"><i style="width:${p}%"></i></div>`;
    if (!r.kids && r.actual_start) {
      const ae = r.actual_end || (today0 > r.actual_start ? today0 : r.actual_start), ds = dDiff(r.start_date, r.actual_start), de = r.actual_end ? dDiff(r.end_date, r.actual_end) : null;
      b += `<i class="wb-ac ${ds > 0 || de > 0 ? 'lt' : ''}" style="left:${X(r.actual_start)}px;width:${Math.max(dDiff(r.actual_start, ae) + (r.actual_end ? 0 : 0), 0.5) * DW}px" title="${esc(`Fiili: ${fD(r.actual_start)} → ${r.actual_end ? fD(r.actual_end) : 'devam ediyor'}\nBaşlangıç farkı: ${ds > 0 ? '+' : ''}${ds} gün${de != null ? ` · Bitiş farkı: ${de > 0 ? '+' : ''}${de} gün` : ''}`)}"></i>`;
    }
    if (r.base_end && (r.base_end !== r.end_date || r.base_start !== r.start_date)) b += `<i class="wb-gh" style="left:${X(r.base_start)}px;width:${Math.max(dDiff(r.base_start, r.base_end), 0.5) * DW}px" title="İlk plan ${fD(r.base_start)} → ${fD(r.base_end)}"></i>`;
    return `<div class="wb-tr ${r.kids ? 'wph' : ''}" data-id="${r.id}">${b}</div>`;
  }).join('');
  box.innerHTML = head + kp + `<div class="wb-bar"><span class="seg" id="wbZ">${[['gun', 'Gün'], ['hafta', 'Hafta'], ['ay', 'Ay']].map(([k, l]) => `<a data-z="${k}" class="${U.z === k ? 'on' : ''}">${l}</a>`).join('')}</span><span class="seg"><a id="wbOpen">Tümünü Aç</a><a id="wbClose">Kapat</a></span>${edit && tree.length ? `<span class="seg wb-edb"><a id="wbEd" class="${U.ed ? 'on' : ''}" title="Hücrelere doğrudan yazın; Enter/Tab ile geçin, Esc ile vazgeçin">${ico('edit')}${U.ed ? 'Düzenleme açık' : 'Tabloyu Düzenle'}</a></span>` : ''}${EDM ? `<span class="seg"><a id="wbSortD" title="Her seviyedeki satırları başlangıç tarihine göre dizer">Tarihe Göre Sırala</a>${U.undo ? '<a id="wbUndo" title="Son sıralama değişikliğini geri alır">↶ Geri Al</a>' : ''}</span>` : ''}<span class="seg"><a id="wbCp" class="${U.cp ? 'on' : ''}" title="Gecikirse proje bitişini kaydıran görevler">Kritik Yol${nCrit ? ` (${nCrit})` : ''}</a></span>${edit && tops.length > 1 ? '<span class="seg"><a id="wbSeq" title="Her aşama bir öncekinin bitişine bağlanır (Bitir → Başla)">Aşamaları Sırayla Bağla</a></span>' : ''}${edit && tstC.length ? `<span class="seg"><a id="wbTst" title="Adında “test” veya “UAT” geçen görevleri test görevi (kanıt gerekli) olarak işaretler">Test Görevlerini İşaretle (${tstC.length})</a></span>` : ''}<span class="sp"></span>
    <span class="wb-lg"><span><i class="wb-b" style="position:static;display:inline-block;width:16px;height:8px"></i>Görev (dolu kısım = ilerleme)</span><span><i class="wb-b late" style="position:static;display:inline-block;width:16px;height:8px"></i>Gecikmiş</span><span><i style="display:inline-block;width:16px;height:3px;background:#9AA2B4;vertical-align:2px"></i>İlk plan</span><span><i class="wb-b crit" style="position:static;display:inline-block;width:16px;height:8px"></i>Kritik</span><span><i class="wb-ac" style="position:static;display:inline-block;width:16px;vertical-align:2px"></i>Fiili</span><span>◆ Kilometre taşı</span></span></div>
    <div class="wb-g ${EDM ? 'ed' : ''}"><div class="wb-L"><div class="wb-hd"><span>WBS</span><span>Görev</span><span title="Öncül: bu satırın beklediği satırlar · → Ardıl: bu satırı bekleyen satırlar">Öncül → Ardıl</span><span>Sorumlu</span><span class="c">Gün</span><span>İlerleme</span><span>Başl.</span><span>Bitiş</span></div>${L}</div>
    <div class="wb-R" id="wbR"><div style="position:relative;width:${Wd}px;min-height:100%"><div class="wb-hd">${hd}</div>${cols}${wbsArrows(vis, deps, X, DW, cfl)}${today0 >= isoD(S0) ? `<i class="wb-td" style="left:${X(today0) + (U.z === 'gun' ? DW / 2 : 0)}px"></i>` : ''}${R}</div></div></div>`;
  // bugüne kaydır
  const rr = $('#wbR', box); if (rr) { const fx = today0 < s0 ? X(today0) - rr.clientWidth * 0.08 : today0 > e0 ? X(e0) - rr.clientWidth * 0.7 : X(today0) - rr.clientWidth * 0.35; rr.scrollLeft = U.sl != null && U.slz === U.z ? U.sl : Math.max(0, fx); rr.addEventListener('scroll', () => { U.sl = rr.scrollLeft; U.slz = U.z; }, { passive: true }); }
  const re = () => wbsCard(box, w, edit, reload);
  $$('[data-tg]', box).forEach((a) => (a.onclick = (e) => { e.stopPropagation(); const id = a.dataset.tg; U.closed.has(id) ? U.closed.delete(id) : U.closed.add(id); re(); }));
  $$('#wbZ a', box).forEach((a) => (a.onclick = () => { U.z = a.dataset.z; re(); }));
  $('#wbOpen', box).onclick = () => { U.closed.clear(); re(); };
  $('#wbClose', box).onclick = () => { tree.filter((r) => r.kids).forEach((r) => U.closed.add(r.id)); re(); };
  $('#wbCp', box).onclick = () => { U.cp = !U.cp; if (U.cp) U.closed.clear(); re(); };
  $('#wbTst', box) && ($('#wbTst', box).onclick = async () => {
    if (!confirm(`Adında “test” veya “UAT” geçen ${tstC.length} görev “Test görevi (kanıt gerekli)” olarak işaretlensin mi?\n\n${tstC.slice(0, 12).map((r) => `${r.no} ${r.title}`).join('\n')}${tstC.length > 12 ? `\n… +${tstC.length - 12}` : ''}\n\nBu görevler ancak sonuç “Geçti” ve kanıt dosyası varsa %100 yapılabilir. Zaten %100 olanlar etkilenmez.`)) return;
    const { error } = await sb.from('wbs_items').update({ is_test: true }).in('id', tstC.map((r) => r.id)); if (error) return toast(error.message, true);
    toast(`${tstC.length} görev test görevi olarak işaretlendi.`); reload();
  });
  $('#wbSeq', box) && ($('#wbSeq', box).onclick = async () => {
    const T = tops.slice().sort((a, b) => a.sort - b.sort), add = [];
    for (let i = 1; i < T.length; i++) if (!deps.some((d) => d.pred_id === T[i - 1].id && d.succ_id === T[i].id)) add.push({ work_item_id: w.id, pred_id: T[i - 1].id, succ_id: T[i].id, dep_type: 'FS', lag_days: 0 });
    if (!add.length) return toast('Aşamalar zaten sırayla bağlı.');
    if (!confirm(`${add.length} bağımlılık eklenecek: her aşama, bir önceki aşama bitince başlar (Bitir → Başla, aynı gün).\n\nEklendikten sonra tarih değişikliklerini önizleyip onaylayacaksınız. Devam edilsin mi?`)) return;
    let ok = 0; const errs = [];
    for (const d of add) { const { error } = await sb.from('wbs_deps').insert(d); if (error) errs.push(error.message); else ok++; }
    toast(`${ok} bağımlılık eklendi${errs.length ? ` · ${errs.length} eklenemedi: ${errs[0]}` : ''}.`, !!errs.length); U.auto = true; reload();
  });
  // satır üstüne gelince iki taraf birlikte vurgulansın
  $$('.wb-r, .wb-tr', box).forEach((el) => { el.onmouseenter = () => $$(`[data-id="${el.dataset.id}"]`, box).forEach((x) => x.classList.add('hv')); el.onmouseleave = () => $$('.hv', box).forEach((x) => x.classList.remove('hv')); });
  const openF = (id) => wbsForm(w, tree, tree.find((r) => r.id === id), H, edit, reload, null, deps);
  if (EDM) {
    $$('.wb-r [data-open]', box).forEach((a) => (a.onclick = (e) => { e.stopPropagation(); openF(a.closest('.wb-r').dataset.id); }));
    wbsInline(box, w, tree, deps, U, reload);
    wbsDrag(box, w, tree, U, reload);
  } else $$('.wb-r', box).forEach((el) => (el.onclick = () => openF(el.dataset.id)));
  $('#wbEd', box) && ($('#wbEd', box).onclick = () => { U.ed = !U.ed; U.want = null; re(); });
  $('#wbPlan', box) && ($('#wbPlan', box).onclick = () => wbsPlanPreview(w, plan, reload));
  if (U.auto) { U.auto = false; if (edit && (plan.changes.length || plan.loop)) wbsPlanPreview(w, plan, reload); }
  bindWbsHead(box, w, edit, tree, reload);
}

// ---------------------------------------------------------------- EKİP GECİKME TAKİBİ
// Kişi başına açık / geciken iş, gecikme süresi ve dönemde zamanında kapatma oranı.
// İşler: açık aksiyonlar (son tarih), WBS görevleri (bitiş, %100 değil) ve sorumlu olunan kayıtlar (bitiş tarihi).
const TD_T = { action: 'Aksiyon', wbs: 'WBS görevi', item: 'Kayıt' };
async function viewTeamDelay(main, q) {
  if (!isManager()) { main.innerHTML = '<div class="card empty">Bu sayfa yöneticilere açıktır.</div>'; return; }
  const per = q.get('d') || '90', ty = q.get('t') || 'hepsi', td = isoToday(), wk = addD(td, 7), from = per === 'all' ? '0000' : addD(td, -Number(per));
  const [items, acts, wb, lv] = await Promise.all([loadItems(), loadActions().catch(() => []),
    itfAll('wbs_items', 'id,work_item_id,parent_id,title,owner_id,start_date,end_date,progress,actual_end', (x) => x).catch(() => []),
    rawFrom('leaves').select('user_id,start_date,end_date').eq('status', 'aktif').lte('start_date', td).gte('end_date', td).then((r) => r.data || [], () => [])]);
  const iby = Object.fromEntries(items.map((w) => [w.id, w]));
  const par = new Set(wb.map((r) => r.parent_id).filter(Boolean));
  const late = (d) => (d ? dDiff(d, td) : 0);
  const R = [];
  if (ty === 'hepsi' || ty === 'action') (acts || []).filter((a) => a.assignee_id && a.status !== 'iptal').forEach((a) => {
    const w = iby[a.work_item_id];
    R.push({ t: 'action', who: a.assignee_id, title: a.title, ctx: w ? `${w.ref_code || ''} · ${w.title}` : 'Bağımsız aksiyon', due: a.due_date, open: a.status === 'acik', done: a.completed_at ? isoD(new Date(a.completed_at)) : null, cr: a.created_at ? isoD(new Date(a.created_at)) : null, link: w ? `#/kayit/${w.item_no}` : '#/aksiyonlar' });
  });
  if (ty === 'hepsi' || ty === 'wbs') wb.filter((r) => r.owner_id && !par.has(r.id) && iby[r.work_item_id] && iby[r.work_item_id].status !== 'iptal').forEach((r) => {
    const w = iby[r.work_item_id], fin = Number(r.progress) >= 100 || !!r.actual_end;
    R.push({ t: 'wbs', who: r.owner_id, title: r.title, ctx: `${w.ref_code || ''} · ${w.title}`, due: r.end_date, open: !fin && OPEN(w), done: r.actual_end || null, link: `#/kayit/${w.item_no}` });
  });
  if (ty === 'hepsi' || ty === 'item') items.filter((w) => w.owner_id && w.status !== 'iptal').forEach((w) => {
    R.push({ t: 'item', who: w.owner_id, title: w.title, ctx: `${w.ref_code || ''} · ${TYPES[w.item_type] || ''} · ${STATUS[w.status] || w.status}`, due: w.due_date, open: OPEN(w), done: w.completed_at ? isoD(new Date(w.completed_at)) : null, cr: w.created_at ? isoD(new Date(w.created_at)) : null, link: `#/kayit/${w.item_no}` });
  });
  // son tarihi açılıştan önce olan (geçmişe dönük girilmiş) kayıtlar zamanında kapatma oranına katılmaz
  R.forEach((r) => { r.late = r.open && r.due && r.due < td ? late(r.due) : 0; r.cl = !r.open && r.done && r.due && r.done >= from && !(r.cr && r.due < r.cr); r.ok = r.cl && r.done <= r.due; r.cd = r.cl ? Math.max(0, dDiff(r.due, r.done)) : 0; });
  const P = {};
  R.forEach((r) => { const x = (P[r.who] ||= { id: r.who, open: 0, late: [], soon: 0, cl: 0, ok: 0, cd: 0 }); if (r.open) { x.open++; if (r.late) x.late.push(r); else if (r.due && r.due <= wk) x.soon++; } if (r.cl) { x.cl++; if (r.ok) x.ok++; else x.cd += r.cd; } });
  const onLv = new Set(lv.map((l) => l.user_id));
  const rows = Object.values(P).filter((x) => x.open || x.cl).map((x) => ({ ...x, avg: x.late.length ? Math.round(x.late.reduce((s, r) => s + r.late, 0) / x.late.length) : 0, max: Math.max(0, ...x.late.map((r) => r.late)), rate: x.cl ? Math.round((x.ok / x.cl) * 100) : null }))
    .sort((a, b) => b.late.length - a.late.length || b.avg - a.avg || b.open - a.open);
  const T = { open: rows.reduce((s, x) => s + x.open, 0), late: rows.reduce((s, x) => s + x.late.length, 0), cl: rows.reduce((s, x) => s + x.cl, 0), ok: rows.reduce((s, x) => s + x.ok, 0) };
  const allLate = rows.flatMap((x) => x.late), avgAll = allLate.length ? Math.round(allLate.reduce((s, r) => s + r.late, 0) / allLate.length) : 0;
  const bk = [['1–7 gün', 1, 7], ['8–30 gün', 8, 30], ['31–90 gün', 31, 90], ['90+ gün', 91, 1e9]].map(([l, a, b]) => [l, allLate.filter((r) => r.late >= a && r.late <= b).length]);
  const tone = (n) => (n >= 30 ? 'r' : n >= 8 ? 'a' : 'g');
  const seg = (k, v, L) => `<span class="seg">${L.map(([a, b]) => `<a href="#/ekip?${new URLSearchParams({ d: per, t: ty, [k]: a })}" class="${v === a ? 'on' : ''}">${b}</a>`).join('')}</span>`;
  const maxL = Math.max(1, ...rows.map((x) => x.late.length));
  main.innerHTML = `<div class="ph"><div><h1>Ekip Gecikme Takibi</h1><p>Ekibe atanan işlerde ne kadar gecikme var: kişi başına açık ve geciken işler, ortalama gecikme ve dönem içinde zamanında kapatma oranı. ${S.co ? `<b>${esc(coCur()?.name || '')}</b> kayıtları.` : 'Tüm şirketler.'}</p></div></div>
    <div class="td-f">${seg('t', ty, [['hepsi', 'Tüm işler'], ['action', 'Aksiyonlar'], ['wbs', 'WBS görevleri'], ['item', 'Kayıtlar']])}
      <span class="muted" style="font-size:12.5px">Kapanan işler:</span>${seg('d', per, [['30', 'Son 30 gün'], ['90', '90 gün'], ['180', '180 gün'], ['all', 'Tümü']])}</div>
    <div class="td-k">
      <div class="card td-kc"><small>Açık iş</small><b>${T.open}</b><span class="muted">${rows.length} kişide</span></div>
      <div class="card td-kc ${T.late ? 'r' : 'g'}"><small>Geciken iş</small><b>${T.late}</b><span class="muted">açık işlerin %${T.open ? Math.round((T.late / T.open) * 100) : 0}’i</span></div>
      <div class="card td-kc ${tone(avgAll)}"><small>Ortalama gecikme</small><b>${avgAll} <em>gün</em></b><span class="muted">en uzun ${Math.max(0, ...allLate.map((r) => r.late))} gün</span></div>
      <div class="card td-kc ${T.cl ? (T.ok / T.cl >= 0.8 ? 'g' : T.ok / T.cl >= 0.6 ? 'a' : 'r') : ''}"><small>Zamanında kapatma</small><b>${T.cl ? '%' + Math.round((T.ok / T.cl) * 100) : '—'}</b><span class="muted">${T.ok} / ${T.cl} iş · ${per === 'all' ? 'tüm zamanlar' : `son ${per} gün`}</span></div>
      <div class="card td-kc td-bk"><small>Gecikme yaşı</small>${bk.map(([l, n]) => `<div><span>${l}</span><i style="width:${allLate.length ? Math.max(n ? 6 : 0, (n / allLate.length) * 100) : 0}%"></i><b>${n}</b></div>`).join('')}</div>
    </div>
    <div class="card"><div class="ch">${ico('users')}Kişi bazında<span class="muted" style="font-weight:500;font-size:12px;margin-left:8px">satıra tıklayınca geciken işler açılır</span></div>
    ${rows.length ? `<div class="tw"><table class="mtable mc td-t"><thead><tr><th>Kişi</th><th class="n">Açık</th><th>Geciken</th><th class="n">Ort. gecikme</th><th class="n">En uzun</th><th class="n">7 gün içinde biten</th><th class="n">Kapanan</th><th class="n">Zamanında</th></tr></thead><tbody>
      ${rows.map((x) => `<tr class="td-p ${x.late.length ? '' : 'nl'}" data-p="${x.id}"><td><b>${esc(pname(x.id))}</b>${onLv.has(x.id) ? ' <span class="tag lv-on">İzinde</span>' : ''}${S.pmap[x.id]?.role === 'kisi' ? ' <small class="muted">kişi</small>' : ''}</td>
        <td class="n">${x.open}</td><td><div class="td-bar"><i class="${x.late.length ? tone(x.avg) : ''}" style="width:${(x.late.length / maxL) * 100}%"></i><b>${x.late.length}</b>${x.open ? `<small class="muted">%${Math.round((x.late.length / x.open) * 100)}</small>` : ''}</div></td>
        <td class="n"><span class="td-d ${x.late.length ? tone(x.avg) : ''}">${x.late.length ? x.avg + ' gün' : '—'}</span></td><td class="n">${x.max ? x.max + ' gün' : '—'}</td><td class="n">${x.soon || '—'}</td>
        <td class="n">${x.cl || '—'}</td><td class="n">${x.rate == null ? '—' : `<span class="td-d ${x.rate >= 80 ? 'g' : x.rate >= 60 ? 'a' : 'r'}">%${x.rate}</span>`}${x.cl - x.ok ? `<small class="muted" title="Geç kapananların ortalama gecikmesi"> · ort. ${Math.round(x.cd / (x.cl - x.ok))} gün geç</small>` : ''}</td></tr>
        <tr class="td-x" data-x="${x.id}" hidden><td colspan="8">${x.late.length ? `<div class="td-l">${x.late.sort((a, b) => b.late - a.late).map((r) => `<a href="${r.link}"><span class="td-d ${tone(r.late)}">${r.late} gün</span><span class="tag">${TD_T[r.t]}</span><b>${esc(r.title)}</b><small class="muted">${esc(r.ctx)} · bitiş ${fD(r.due)}</small></a>`).join('')}</div>` : '<span class="muted">Geciken işi yok.</span>'}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty" style="padding:18px">Bu filtrede atanmış iş yok.</div>'}
    <p class="muted" style="font-size:12px;margin:10px 2px 0">Gecikme: bitiş / son tarihi geçmiş ve hâlâ açık iş; takvim günüyle sayılır. Zamanında kapatma: seçilen dönemde kapanan işlerden son tarihinde veya öncesinde kapananların oranı (WBS’te fiili bitiş girilmiş görevler sayılır). Sisteme geçmişe dönük girilen, son tarihi açılış gününden önce olan kayıtlar bu orana katılmaz.</p></div>`;
  $$('.td-p', main).forEach((tr) => (tr.onclick = () => { const x = $(`[data-x="${tr.dataset.p}"]`, main); x.hidden = !x.hidden; tr.classList.toggle('op', !x.hidden); }));
}
// ---------------------------------------------------------------- İZİN VE İŞ DEVRİ
// SSGY ekibi izin girer; izin döneminde takibi gereken işler (açık aksiyon, WBS görevi, sorumlu olunan kayıt)
// izinden önce başkasına devredilir. İzin bitince işler otomatik geri döner (isteğe bağlı).
const LV_KIND = { yillik: 'Yıllık izin', mazeret: 'Mazeret izni', rapor: 'Sağlık raporu', egitim: 'Eğitim / görev', diger: 'Diğer' };
const LV_T = { action: ['check', 'Aksiyonlar'], wbs: ['task', 'WBS görevleri'], item: ['list', 'Sorumlu olduğu projeler ve kayıtlar'] };
const teamProfiles = () => Object.fromEntries(S.profiles.filter((p) => p.is_active && ['admin', 'manager', 'ssgy'].includes(p.role)).map((p) => [p.id, p.full_name || p.email]));
const lvWork = (a, b) => { let n = 0; for (let d = a, g = 0; d <= b && g < 400; d = addD(d, 1), g++) if (isWork(d, { on: true, off: new Set(), co: null })) n++; return n; };
const lvHol = (a, b) => { const h = []; for (let d = a, g = 0; d <= b && g < 400; d = addD(d, 1), g++) holOf(d, null).forEach((x) => { if (!isWeekend(d) || x.kind === 'kopru') h.push({ d, x }); }); return h; };
const lvHolTxt = (a, b) => { const h = lvHol(a, b); return h.length ? `<div class="lv-hol">${ico('star')}<span>İzin içindeki tatiller (izinden düşülmez): ${h.map(({ d, x }) => `<b class="${x.kind === 'kopru' ? 'kp' : ''}">${fD(d).slice(0, 5)}</b> ${esc(x.kind === 'kopru' ? 'köprü izni' : x.half ? 'yarım gün' : 'resmi tatil')}`).join(' · ')}</span></div>` : ''; };
const lvCan = (l) => isManager() || l.user_id === S.me.id;
async function lvLoad() {
  const [{ data: L, error }, { data: H }] = await Promise.all([rawFrom('leaves').select('*').eq('status', 'aktif').order('start_date'), rawFrom('leave_handovers').select('leave_id,obj_type,obj_id,to_id,returned_at,applied_at')]);
  if (error) throw error;
  return { L: L || [], H: H || [] };
}
// izin dönemindeki devredilmemiş iş sayısı (yalnızca yaklaşan / süren izinler için)
const lvPending = async (l) => { const { data } = await sb.rpc('leave_items', { p_leave: l.id }); const r = data || []; return { all: r, pend: r.filter((x) => x.in_period && !x.handed_to).length, done: r.filter((x) => x.handed_to).length }; };
async function homeLeave(box) {
  if (!box || isSirket()) return;
  await loadHol();
  const { L } = await lvLoad().catch(() => ({ L: [] }));
  const td = isoToday(), soon = addD(td, 7);
  const near = L.filter((l) => !l.returned_at && l.end_date >= td && l.start_date <= soon && (l.user_id === S.me.id || isAdmin()));
  if (!near.length) return;
  const rows = (await Promise.all(near.map(async (l) => ({ l, ...(await lvPending(l)) })))).filter((x) => x.pend);
  if (!rows.length) return;
  box.innerHTML = rows.map(({ l, pend }) => `<a class="alert lv-al" href="#/izinler?devir=${l.id}">${ico('users')}<div><b>${l.user_id === S.me.id ? 'İzninizden önce' : esc(pname(l.user_id)) + ' izne çıkıyor:'} ${pend} iş henüz devredilmedi</b>
    <small>İzin ${fD(l.start_date)} – ${fD(l.end_date)}${l.start_date <= td ? ' · izin başladı' : ` · ${dDiff(td, l.start_date)} gün kaldı`}. Devralacak kişiyi seçmek için tıklayın.</small></div><span class="sp"></span><span class="btn sm">İşleri Devret</span></a>`).join('');
}
async function viewLeaves(main, q) {
  await loadHol();
  const { L, H } = await lvLoad();
  const td = isoToday();
  const cur = L.filter((l) => l.end_date >= td || (!l.returned_at && H.some((h) => h.leave_id === l.id && !h.returned_at)));
  const past = L.filter((l) => !cur.includes(l)).reverse().slice(0, 30);
  const pend = Object.fromEntries(await Promise.all(cur.filter((l) => l.start_date <= addD(td, 45)).map(async (l) => [l.id, await lvPending(l).catch(() => null)])));
  const hc = (l) => H.filter((h) => h.leave_id === l.id), open = (l) => hc(l).filter((h) => !h.returned_at);
  const card = (l) => {
    const P = pend[l.id], on = l.start_date <= td && l.end_date >= td, hs = hc(l), op = open(l), wd = lvWork(l.start_date, l.end_date);
    const plan = op.length && op.every((h) => !h.applied_at);
    const to = [...new Set(op.map((h) => h.to_id))].map(pname).join(', ');
    const st = on ? '<span class="tag lv-on">İzinde</span>' : l.end_date < td ? '<span class="tag">Bitti</span>' : `<span class="tag lv-up">${dDiff(td, l.start_date)} gün sonra</span>`;
    const dv = P && P.pend ? `<span class="lv-bad">${ico('warn')}${P.pend} iş devredilmedi</span>` : plan ? `<span class="lv-pl">${ico('clock')}${op.length} iş ${fD(l.start_date)} sabahı otomatik devredilecek → ${esc(to)}</span>` : op.length ? `<span class="lv-ok">${ico('check')}${op.length} iş devredildi → ${esc(to)}</span>` : P ? '<span class="muted">Devredilecek iş yok</span>' : hs.length ? `<span class="muted">${hs.length} iş geri döndü</span>` : '';
    return `<div class="lv-c ${on ? 'on' : ''}">
      <div class="lv-h"><span class="av">${esc((pname(l.user_id) || '?').split(' ').map((x) => x[0]).slice(0, 2).join(''))}</span><div><b>${esc(pname(l.user_id))}</b> ${st}
        <div class="muted" style="font-size:12.5px">${fD(l.start_date)} – ${fD(l.end_date)} · <b>${wd}</b> iş günü · ${LV_KIND[l.kind] || l.kind}${l.backup_id ? ` · yerine: <b>${esc(pname(l.backup_id))}</b>` : ''}${l.return_back ? '' : ' · işler dönüşte geri dönmez'}</div>
        ${l.note ? `<div style="font-size:12.5px;margin-top:3px">${esc(l.note)}</div>` : ''}${l.end_date >= td ? lvHolTxt(l.start_date, l.end_date) : ''}</div></div>
      <div class="lv-d">${dv}</div>
      ${lvCan(l) ? `<div class="lv-a">${l.end_date >= td || op.length ? `<button class="btn sm ${P && P.pend ? '' : 'o'}" data-dv="${l.id}">${ico('users')}İşleri Devret</button>` : ''}
        ${op.length ? `<button class="btn sm o" data-rt="${l.id}" data-pl="${plan ? 1 : ''}" title="${plan ? 'Planlanan devri iptal et (işler zaten sizde)' : `Devredilen işleri ${esc(pname(l.user_id))} üzerine geri al`}">${ico('out')}${plan ? 'Devri İptal Et' : 'İşleri Geri Al'}</button>` : ''}
        ${l.end_date >= td ? `<button class="btn sm ghost" data-ed="${l.id}">${ico('edit')}Düzenle</button><button class="btn sm ghost" data-cx="${l.id}">${ico('x')}İptal</button>` : ''}</div>` : ''}
    </div>`;
  };
  main.innerHTML = `<div class="ph"><div><h1>İzin ve İş Devri</h1><p>Ekip izinleri ve izin süresince işlerin kimde olduğu. İzne çıkmadan önce açık aksiyonlarınızı, WBS görevlerinizi ve sorumlu olduğunuz kayıtları devredin; izin bitince işler otomatik size geri döner.</p></div>
    ${S.me.role !== 'kisi' ? `<div class="ph-a"><button class="btn" id="lvNew">${ico('plus')}İzin Gir</button></div>` : ''}</div>
    ${(() => { const up = HOL.rows.filter((h) => h.day >= td && h.day <= addD(td, 365) && !h.company_id && (!isWeekend(h.day) || h.kind === 'kopru')).sort((a, b) => (a.day < b.day ? -1 : 1)); return up.length ? `<div class="card lv-up-h"><div class="ch">${ico('star')}Önümüzdeki 12 ayın tatil ve köprü izinleri <span class="muted" style="font-weight:500;font-size:12px;margin-left:6px">izin planlarken dikkate alın</span></div><div class="lv-hc">${up.map((h) => `<span class="lv-hd ${h.kind === 'kopru' ? 'kp' : ''}" title="${esc(h.label)}"><b>${fD(h.day).slice(0, 5)}</b><small>${['Paz', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt'][new Date(h.day + 'T12:00').getDay()]}</small><i>${esc(h.kind === 'kopru' ? 'Köprü izni' : h.half ? 'Yarım gün' : h.label.replace(/ \(.*\)$/, '').slice(0, 34))}</i></span>`).join('')}</div></div>` : ''; })()}
    <div class="card"><div class="ch">${ico('users')}Süren ve yaklaşan izinler <span class="muted" style="font-weight:500;font-size:12px;margin-left:6px">${cur.length}</span></div>
      ${cur.length ? `<div class="lv-l">${cur.map(card).join('')}</div>` : '<div class="empty" style="padding:18px">Girilmiş izin yok.</div>'}</div>
    ${past.length ? `<details class="card lv-past"><summary class="ch">${ico('clock')}Geçmiş izinler <span class="muted" style="font-weight:500;font-size:12px;margin-left:6px">${past.length}</span></summary><div class="lv-l">${past.map(card).join('')}</div></details>` : ''}`;
  const re = () => viewLeaves(main, new URLSearchParams());
  $('#lvNew') && ($('#lvNew').onclick = () => leaveForm({}, re));
  $$('[data-ed]', main).forEach((b) => (b.onclick = () => leaveForm(L.find((l) => l.id === b.dataset.ed), re)));
  $$('[data-dv]', main).forEach((b) => (b.onclick = () => leaveHandover(L.find((l) => l.id === b.dataset.dv), re)));
  $$('[data-rt]', main).forEach((b) => (b.onclick = async () => {
    const l = L.find((x) => x.id === b.dataset.rt);
    const pl = !!b.dataset.pl;
    if (!confirm(pl ? 'Planlanan devir iptal edilsin mi?\n\nİşler zaten sizin üzerinizde; izin başladığında kimseye devredilmez.' : `Devredilen işler ${pname(l.user_id)} üzerine geri alınsın mı?\n\nDevralan kişi bu arada işi başkasına verdiyse o iş olduğu yerde kalır.`)) return;
    const { data, error } = await sb.rpc('leave_return', { p_leave: l.id }); if (error) return toast(trErr(error), true);
    toast(pl ? 'Planlanan devir iptal edildi.' : `${data || 0} iş geri alındı.`); re();
  }));
  $$('[data-cx]', main).forEach((b) => (b.onclick = async () => {
    const l = L.find((x) => x.id === b.dataset.cx), op = open(l).length;
    if (!confirm(`${pname(l.user_id)} · ${fD(l.start_date)} – ${fD(l.end_date)} izni iptal edilsin mi?${op ? `\n\nDevredilen ${op} iş geri alınacak.` : ''}`)) return;
    if (op) { const { error } = await sb.rpc('leave_return', { p_leave: l.id }); if (error) return toast(trErr(error), true); }
    const { error } = await sb.from('leaves').update({ status: 'iptal' }).eq('id', l.id); if (error) return toast(trErr(error), true);
    toast('İzin iptal edildi.'); re();
  }));
  const dv = q?.get('devir'); if (dv && L.find((l) => l.id === dv)) leaveHandover(L.find((l) => l.id === dv), re);
}
function leaveForm(l, after) {
  const ed = !!l.id, team = teamProfiles(), mgr = isManager();
  const uid = l.user_id || S.me.id;
  const { f, close } = modal(`${mHead(ed ? 'edit' : 'plus', ed ? 'İzni Düzenle' : 'İzin Gir')}
    <div class="grid2">
      ${mgr ? fSel('user_id', 'İzne çıkan', team[uid] ? team : { ...team, [uid]: pname(uid) }, uid, { req: true, full: true }) : `<div class="fld full"><label>İzne çıkan</label><input value="${esc(pname(uid))}" disabled></div>`}
      ${fIn('start_date', 'İlk izin günü', l.start_date || '', { type: 'date', req: true })}
      ${fIn('end_date', 'Son izin günü', l.end_date || '', { type: 'date', req: true })}
      <div class="full muted lv-wd" id="lvWd"></div>
      ${fSel('kind', 'İzin türü', LV_KIND, l.kind || 'yillik')}
      ${fSel('backup_id', 'Yerine bakacak kişi (varsayılan devralan)', activeProfiles(), l.backup_id || '', { empty: 'Seçilmedi' })}
      <label class="chk full"><input type="checkbox" name="return_back" ${l.id && !l.return_back ? '' : 'checked'}> İzin bitince devredilen işler otomatik geri dönsün</label>
      ${fIn('note', 'Not (isteğe bağlı)', l.note || '', { full: true, ph: 'Ör. acil durumda telefonla ulaşılabilir' })}
    </div>
    <div class="form-actions"><span class="sp"></span><button type="button" class="btn o" data-close>Vazgeç</button><button class="btn">${ed ? 'Kaydet' : `Kaydet ve İşleri Devret ${ico('right')}`}</button></div>`, 600);
  const wdU = () => { const a = f.start_date.value, b = f.end_date.value; $('#lvWd', f).innerHTML = a && b && b >= a ? `${ico('clock')}<b>${lvWork(a, b)}</b> iş günü` + lvHolTxt(a, b) : ''; };
  f.start_date.oninput = () => { if (!f.end_date.value || f.end_date.value < f.start_date.value) f.end_date.value = f.start_date.value; wdU(); };
  f.end_date.oninput = wdU; wdU();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(f));
    if (fd.end_date < fd.start_date) return toast('Son izin günü, ilk günden önce olamaz.', true);
    const row = { user_id: fd.user_id || uid, start_date: fd.start_date, end_date: fd.end_date, kind: fd.kind, backup_id: fd.backup_id || null, return_back: !!fd.return_back, note: fd.note?.trim() || null };
    if (row.backup_id === row.user_id) return toast('Yerine bakacak kişi izne çıkan kişiyle aynı olamaz.', true);
    const r = ed ? await sb.from('leaves').update(row).eq('id', l.id).select().single() : await sb.from('leaves').insert(row).select().single();
    if (r.error) return toast(trErr(r.error), true);
    close(); toast(ed ? 'İzin güncellendi.' : 'İzin kaydedildi.');
    await after();
    if (!ed) leaveHandover(r.data, after);
  };
}
async function leaveHandover(l, after) {
  const { data, error } = await sb.rpc('leave_items', { p_leave: l.id });
  if (error) return toast(trErr(error), true);
  const rows = (data || []).sort((a, b) => (b.in_period - a.in_period) || String(a.due || '9').localeCompare(String(b.due || '9')));
  const ap = { ...activeProfiles() }; delete ap[l.user_id];
  const def = l.backup_id && ap[l.backup_id] ? l.backup_id : '';
  const td = isoToday();
  const grp = (k) => { const R = rows.filter((r) => r.obj_type === k); if (!R.length) return ''; return `<div class="lv-g"><div class="sub">${ico(LV_T[k][0])}${LV_T[k][1]} <span class="muted">(${R.length})</span></div>
    ${k === 'item' ? '<p class="muted" style="font-size:12px;margin:0 0 6px">Proje sorumluluğu kısa izinlerde genelde değişmez; gerekiyorsa işaretleyin.</p>' : ''}
    ${R.map((r) => `<div class="lv-r ${r.handed_to ? 'dn' : ''}"><label class="chk"><input type="checkbox" data-k="${r.obj_type}|${r.obj_id}" ${r.handed_to || (r.in_period && k !== 'item') ? 'checked' : ''}></label>
      <div class="lv-t"><b>${esc(r.title)}</b><small class="muted">${esc(k === 'item' ? r.ctx.replace(/ · (\w+)$/, (m, s) => ' · ' + (STATUS[s] || s)) : r.ctx)}${r.due ? ` · ${k === 'wbs' ? `${fD(r.start_d)} – ` : 'son tarih '}<span class="${r.due < td ? 'late' : ''}">${fD(r.due)}</span>` : ''}${r.in_period ? ' · <span class="lv-ip">izin döneminde</span>' : k !== 'item' && r.due && r.due < l.start_date ? ' · <span class="lv-pre">izinden önce bitmeli</span>' : ''}</small></div>
      <select data-to="${r.obj_type}|${r.obj_id}">${opts(ap, r.handed_to || def, 'Devralan seçin…')}</select></div>`).join('')}</div>`; };
  const { f, close } = modal(`${mHead('users', `İşleri Devret · ${esc(pname(l.user_id))}`)}
    <p style="margin-top:0;font-size:13px">İzin: <b>${fD(l.start_date)} – ${fD(l.end_date)}</b> (${lvWork(l.start_date, l.end_date)} iş günü). İzin döneminde son tarihi gelen ya da çalışılması gereken işler işaretli geldi.
    ${l.start_date > isoToday() ? `<b>Devir izin başladığı gün (${fD(l.start_date)} sabahı) otomatik yapılır;</b> o güne kadar işler sizde kalır, devralan kişiye şimdiden bilgi gider.` : ''}
    ${l.return_back ? 'İzin bitince devredilen işler otomatik geri döner.' : '<b>İşler dönüşte geri dönmeyecek.</b>'}</p>
    ${rows.length ? `<div class="lv-all"><span>Seçilenlerin tümünü</span><select id="lvAll">${opts(ap, def, 'kişi seçin…')}</select><button type="button" class="btn sm o" id="lvAp">Uygula</button><span class="sp"></span><a id="lvSel">Tümünü seç</a> · <a id="lvNo">Hiçbirini</a></div>
      <div class="lv-gs">${['action', 'wbs', 'item'].map(grp).join('')}</div>` : '<div class="empty" style="padding:18px">Bu kişinin üzerinde devredilecek açık iş yok.</div>'}
    <div class="form-actions"><span class="muted" id="lvCnt" style="font-size:12.5px"></span><span class="sp"></span><button type="button" class="btn o" data-close>Kapat</button>${rows.length ? `<button class="btn">${ico('users')}${l.start_date > isoToday() ? 'Devri Planla' : 'Seçilenleri Devret'}</button>` : ''}</div>`, 860);
  const cnt = () => { const n = $$('[data-k]:checked', f).length; $('#lvCnt', f) && ($('#lvCnt', f).textContent = `${n} iş seçili`); };
  $$('[data-k]', f).forEach((c) => (c.onchange = cnt)); cnt();
  $$('select[data-to]', f).forEach((s) => (s.onchange = () => { const c = f.querySelector(`[data-k="${s.dataset.to}"]`); if (s.value && c) { c.checked = true; cnt(); } }));
  $('#lvAp', f) && ($('#lvAp', f).onclick = () => { const v = $('#lvAll', f).value; if (!v) return toast('Önce kişi seçin.', true); $$('[data-k]:checked', f).forEach((c) => (f.querySelector(`select[data-to="${c.dataset.k}"]`).value = v)); });
  $('#lvSel', f) && ($('#lvSel', f).onclick = () => { $$('[data-k]', f).forEach((c) => (c.checked = true)); cnt(); });
  $('#lvNo', f) && ($('#lvNo', f).onclick = () => { $$('[data-k]', f).forEach((c) => (c.checked = false)); cnt(); });
  f.onsubmit = async (e) => {
    e.preventDefault();
    const sel = $$('[data-k]:checked', f).map((c) => { const [t, id] = c.dataset.k.split('|'); return { t, id, to: f.querySelector(`select[data-to="${c.dataset.k}"]`).value }; });
    if (!sel.length) return toast('Devredilecek işi seçin.', true);
    const miss = sel.filter((x) => !x.to).length; if (miss) return toast(`${miss} iş için devralan seçilmedi.`, true);
    const r0 = rows.reduce((m, r) => ((m[r.obj_type + '|' + r.obj_id] = r.handed_to), m), {});
    const ch = sel.filter((x) => r0[x.t + '|' + x.id] !== x.to);
    if (!ch.length) { close(); return toast('Değişiklik yok.'); }
    const btn = $('button:not([type=button])', f); btn.disabled = true;
    const { data: n, error: er } = await sb.rpc('leave_handover', { p_leave: l.id, p_items: ch });
    if (er) { btn.disabled = false; return toast(trErr(er), true); }
    close(); toast(l.start_date > isoToday() ? `${n} işin devri planlandı: ${fD(l.start_date)} sabahı otomatik yapılacak. Devralan kişilere bilgi gitti.` : `${n} iş devredildi. Devralan kişilere bildirim gitti.`); after && after();
  };
}
// ---------------------------------------------------------------- TATİL TAKVİMİ
// Yıl yıl girilir; yöneticiler düzenler, herkes görür. Sabit tarihli resmi tatiller sonraki yıla kopyalanabilir,
// dini bayramlar (her yıl değişir) ve köprü izinleri elle eklenir.
const HOL_KIND = { resmi: 'Resmi tatil', kopru: 'Köprü izni', kurum: 'Kurum izni' };
const HOL_FIXED = [['01-01', 'Yılbaşı', false], ['04-23', 'Ulusal Egemenlik ve Çocuk Bayramı', false], ['05-01', 'Emek ve Dayanışma Günü', false], ['05-19', 'Atatürk’ü Anma, Gençlik ve Spor Bayramı', false],
  ['07-15', 'Demokrasi ve Millî Birlik Günü', false], ['08-30', 'Zafer Bayramı', false], ['10-28', 'Cumhuriyet Bayramı arifesi (öğleden sonra)', true], ['10-29', 'Cumhuriyet Bayramı', false]];
async function viewHolidays(main, q) {
  MUT = Date.now(); await loadHol();
  const can = isManager();
  const yNow = new Date().getFullYear();
  const years = [...new Set([yNow, yNow + 1, ...HOL.rows.map((h) => Number(h.day.slice(0, 4)))])].sort();
  const Y = Number(q.get('y')) || (HOL.rows.some((h) => h.day.startsWith(String(yNow + 1))) && new Date().getMonth() === 11 ? yNow + 1 : yNow);
  const L = HOL.rows.filter((h) => h.day.startsWith(String(Y)));
  const wk = L.filter((h) => !h.half && !isWeekend(h.day));
  const cos = Object.fromEntries((S.companies || []).map((c) => [c.id, coShort(c)]));
  const td = isoToday();
  main.innerHTML = `<div class="ph"><div><h1>Tatil Takvimi</h1><p>Resmi tatiller, köprü ve kurum izinleri. İş günü takvimi açık projelerde bu günler WBS süresine sayılmaz; aksiyon ve kayıtlarda bitiş tarihi bu günlere denk gelirse uyarı verilir.</p></div>
    ${can ? `<div class="ph-a"><button class="btn o" id="hcp" ${HOL_FIXED.every(([md]) => L.some((h) => h.day.endsWith(md) && !h.company_id)) ? 'hidden' : ''}>${ico('plus')}${Y} sabit resmi tatillerini ekle</button><button class="btn" id="hnew">${ico('plus')}Gün Ekle</button></div>` : ''}</div>
    <div class="tabs hol-y">${years.map((y) => `<a href="#/tatiller?y=${y}" class="${y === Y ? 'on' : ''}">${y}</a>`).join('')}</div>
    <div class="card"><div class="ch">${ico('clock')}${Y} · ${L.length} gün<span class="muted" style="font-weight:500;font-size:12px;margin-left:8px">hafta içine denk gelen tam gün: <b>${wk.length}</b></span></div>
    ${L.length ? `<div class="tw"><table class="mtable mc hol-t"><thead><tr><th>Tarih</th><th>Açıklama</th><th>Tür</th><th>Süre</th><th>Şirket</th>${can ? '<th></th>' : ''}</tr></thead><tbody>
      ${L.map((h) => `<tr class="${h.day < td ? 'past' : ''}"><td><b>${fD(h.day)}</b> <span class="muted">${esc(dt(h.day).toLocaleDateString('tr-TR', { weekday: 'long' }))}</span>${isWeekend(h.day) ? ' <small class="muted">· hafta sonu</small>' : ''}</td>
        <td>${esc(h.label)}</td><td><span class="tag hk-${h.kind}">${HOL_KIND[h.kind] || h.kind}</span></td><td>${h.half ? 'Yarım gün' : 'Tam gün'}</td><td>${h.company_id ? esc(cos[h.company_id] || '') : '<span class="muted">Tüm şirketler</span>'}</td>
        ${can ? `<td class="nw"><button class="btn sm o" data-he="${h.id}">${ico('edit')}Düzenle</button> <button class="btn sm ghost" data-hd="${h.id}">${ico('x')}Sil</button></td>` : ''}</tr>`).join('')}
      </tbody></table></div>` : `<div class="empty" style="padding:18px">${Y} için tatil girilmemiş.${can ? ` “${Y} sabit resmi tatillerini ekle” ile resmi tatilleri alabilir, bayram ve köprü izinlerini “Gün Ekle” ile girebilirsiniz.` : ''}</div>`}
    <p class="muted" style="font-size:12px;margin:10px 2px 0">Yarım günler (arife) planlamada çalışma günü sayılır, takvimde gösterilir. Dini bayram tarihleri her yıl değiştiği için elle girilir.</p></div>`;
  if (!can) return;
  const re = () => viewHolidays(main, q);
  $('#hnew').onclick = () => holForm({ day: `${Y}-01-01` }, re, true);
  $$('[data-he]', main).forEach((b) => (b.onclick = () => holForm(HOL.rows.find((h) => h.id === b.dataset.he), re)));
  $$('[data-hd]', main).forEach((b) => (b.onclick = async () => {
    const h = HOL.rows.find((x) => x.id === b.dataset.hd); if (!confirm(`${fD(h.day)} · ${h.label} silinsin mi?`)) return;
    const { error } = await sb.from('holidays').delete().eq('id', h.id); if (error) return toast(trErr(error), true); toast('Silindi.'); re();
  }));
  $('#hcp').onclick = async () => {
    const Yn = Y, have = new Set(HOL.rows.map((h) => h.day + '|' + (h.company_id || '')));
    const rows = HOL_FIXED.map(([md, label, half]) => ({ day: `${Yn}-${md}`, label, kind: 'resmi', half, company_id: null })).filter((r) => !have.has(r.day + '|'));
    if (!rows.length) return toast(`${Yn} sabit resmi tatilleri zaten ekli.`);
    if (!confirm(`${Yn} yılı için ${rows.length} sabit resmi tatil eklenecek (Yılbaşı, 23 Nisan, 1 Mayıs, 19 Mayıs, 15 Temmuz, 30 Ağustos, 28–29 Ekim).\n\nRamazan / Kurban bayramları ve köprü izinlerini ayrıca “Gün Ekle” ile girmeniz gerekir. Devam edilsin mi?`)) return;
    const { error } = await sb.from('holidays').insert(rows); if (error) return toast(trErr(error), true);
    toast(`${rows.length} gün eklendi.`); re();
  };
}
function holForm(h, after, multi) {
  const ed = !!h.id;
  const coOpts = Object.fromEntries((S.companies || []).map((c) => [c.id, c.name]));
  const { f, close } = modal(`${mHead(ed ? 'edit' : 'plus', ed ? 'Tatil Gününü Düzenle' : 'Tatil / İzin Günü Ekle')}
    <div class="grid2">
      ${fIn('day', ed ? 'Tarih' : 'Başlangıç tarihi', h.day, { type: 'date', req: true })}
      ${ed ? '<div></div>' : fIn('day2', 'Bitiş tarihi (birden çok gün için)', '', { type: 'date' })}
      ${fIn('label', 'Açıklama', h.label, { req: true, full: true, ph: 'Ör. Ramazan Bayramı / Köprü izni' })}
      ${fSel('kind', 'Tür', HOL_KIND, h.kind || 'resmi')}
      ${fSel('half', 'Süre', { '': 'Tam gün', '1': 'Yarım gün (arife)' }, h.half ? '1' : '')}
      ${fSel('company_id', 'Geçerli olduğu şirket', coOpts, h.company_id || '', { empty: 'Tüm şirketler', full: true })}
    </div>
    ${ed ? '' : '<p class="muted" style="font-size:12px">Bitiş tarihi girerseniz aradaki her gün ayrı satır olarak eklenir (ör. 9–11 Mart bayram). Hafta sonları da eklenir; zaten çalışılmayan gün oldukları için sonucu değiştirmez.</p>'}
    <div class="form-actions"><span class="sp"></span><button type="button" class="btn o" data-close>Vazgeç</button><button class="btn">${ed ? 'Kaydet' : 'Ekle'}</button></div>`, 560);
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const fd = Object.fromEntries(new FormData(f));
    const base = { label: fd.label.trim(), kind: fd.kind, half: !!fd.half, company_id: fd.company_id || null };
    if (ed) { const { error } = await sb.from('holidays').update({ ...base, day: fd.day }).eq('id', h.id); if (error) return toast(/duplicate|unique/i.test(error.message) ? 'Bu tarih için zaten bir kayıt var.' : trErr(error), true); toast('Güncellendi.'); close(); return after(); }
    const days = []; let d = fd.day; const end = fd.day2 && fd.day2 > fd.day ? fd.day2 : fd.day;
    while (d <= end && days.length < 31) { days.push(d); d = addD(d, 1); }
    const { error } = await sb.from('holidays').insert(days.map((x) => ({ ...base, day: x })));
    if (error) return toast(/duplicate|unique/i.test(error.message) ? 'Seçilen tarihlerden biri zaten ekli.' : trErr(error), true);
    toast(days.length > 1 ? `${days.length} gün eklendi.` : 'Eklendi.'); close();
    if (!location.hash.includes('y=' + fd.day.slice(0, 4))) location.hash = '#/tatiller?y=' + fd.day.slice(0, 4); else after();
  };
}
// WBS sıralama: sürükle-bırak (fare ve dokunmatik), tarihe göre sırala, son değişikliği geri al
async function wbsSaveOrder(w, tree, U, items, reload, msg) {
  if (!items.length) return toast('Sıra zaten bu şekilde.');
  U.undo = tree.map((r) => ({ id: r.id, parent_id: r.parent_id || '', sort: r.sort }));
  const { error } = await sb.rpc('wbs_reorder', { p_wi: w.id, p_items: items });
  if (error) { U.undo = null; return toast(trErr(error), true); }
  toast(msg); reload();
}
function wbsDrag(box, w, tree, U, reload) {
  const get = (id) => tree.find((r) => r.id === id);
  const sub = (id) => { const s = new Set([id]); tree.forEach((r) => { if (r.parent_id && s.has(r.parent_id)) s.add(r.id); }); return s; };
  const depth = (id) => { const s = sub(id), a = get(id); return Math.max(...tree.filter((r) => s.has(r.id)).map((r) => r.lvl)) - a.lvl; };
  const kidsOf = (pid) => tree.filter((r) => (r.parent_id || null) === (pid || null));
  // hedef sıralama: A satırı, P üst satırının altında idx konumuna
  const plan = (a, pid, idx) => {
    const L = kidsOf(pid).filter((r) => r.id !== a.id); L.splice(idx, 0, a);
    return L.map((r, k) => ({ id: r.id, parent_id: pid || '', sort: (k + 1) * 10 })).filter((x) => { const r = get(x.id); return r.sort !== x.sort || (r.parent_id || '') !== x.parent_id; });
  };
  $('#wbSortD', box) && ($('#wbSortD', box).onclick = () => {
    if (!confirm('Her seviyedeki satırlar (aşamalar, iş paketleri, görevler) başlangıç tarihine göre dizilsin mi?\n\nWBS numaraları değişir; bağımlılıklar, tarihler ve sorumlular aynen kalır. Beğenmezseniz “Geri Al” ile eski sıraya dönebilirsiniz.')) return;
    const items = [], by = {};
    tree.forEach((r) => (by[r.parent_id || ''] ||= []).push(r));
    Object.entries(by).forEach(([pid, L]) => L.slice().sort((a, b) => (a.start_date < b.start_date ? -1 : a.start_date > b.start_date ? 1 : a.end_date < b.end_date ? -1 : a.end_date > b.end_date ? 1 : a.sort - b.sort))
      .forEach((r, k) => { if (r.sort !== (k + 1) * 10) items.push({ id: r.id, parent_id: pid, sort: (k + 1) * 10 }); }));
    wbsSaveOrder(w, tree, U, items, reload, 'Satırlar başlangıç tarihine göre sıralandı.');
  });
  $('#wbUndo', box) && ($('#wbUndo', box).onclick = async () => {
    const old = U.undo; if (!old) return;
    const { error } = await sb.rpc('wbs_reorder', { p_wi: w.id, p_items: old });
    if (error) return toast(trErr(error), true);
    U.undo = null; toast('Önceki sıralamaya dönüldü.'); reload();
  });
  const Lc = $('.wb-L', box); if (!Lc) return;
  $$('.wb-dg', box).forEach((h) => (h.onpointerdown = (e) => {
    if (e.button > 0) return;
    e.preventDefault();
    const row = h.closest('.wb-r'), a = get(row.dataset.id), own = sub(a.id), dA = depth(a.id);
    const ln = document.createElement('i'); ln.className = 'wb-dl'; Lc.appendChild(ln);
    const gh = document.createElement('div'); gh.className = 'wb-dgh'; gh.textContent = `${a.no} ${a.title}`; document.body.appendChild(gh);
    row.classList.add('dragging'); document.body.classList.add('wb-dragging');
    let tgt = null, vy = 0;
    const scr = setInterval(() => { if (vy) window.scrollBy(0, vy); }, 16);
    const mv = (ev) => {
      gh.style.left = ev.clientX + 14 + 'px'; gh.style.top = ev.clientY + 10 + 'px';
      vy = ev.clientY < 70 ? -12 : ev.clientY > innerHeight - 50 ? 12 : 0;
      $$('.wb-r.dtin', box).forEach((x) => x.classList.remove('dtin'));
      const el = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.wb-L .wb-r'); tgt = null; ln.style.display = 'none';
      if (!el) return;
      const T = get(el.dataset.id), rc0 = el.getBoundingClientRect(), fy = (ev.clientY - rc0.top) / rc0.height;
      if (!T || own.has(T.id)) return;
      const open = T.kids && !U.closed.has(T.id);
      let pid, idx, lvl, mode;
      if (T.kids && T.lvl < 2 && fy > 0.3 && fy < 0.7) { mode = 'in'; pid = T.id; idx = kidsOf(T.id).filter((r) => r.id !== a.id).length; lvl = T.lvl + 1; }
      else if (fy <= 0.5) { mode = 'before'; pid = T.parent_id || null; idx = kidsOf(pid).filter((r) => r.id !== a.id).findIndex((r) => r.id === T.id); lvl = T.lvl; }
      else if (open) { mode = 'first'; pid = T.id; idx = 0; lvl = T.lvl + 1; }
      else { mode = 'after'; pid = T.parent_id || null; idx = kidsOf(pid).filter((r) => r.id !== a.id).findIndex((r) => r.id === T.id) + 1; lvl = T.lvl; }
      const bad = lvl + dA > 2;
      if (mode === 'in') el.classList.add('dtin');
      else { const lr = Lc.getBoundingClientRect(); ln.style.display = 'block'; ln.style.top = (mode === 'before' ? rc0.top : rc0.bottom) - lr.top + Lc.scrollTop - 1 + 'px'; ln.style.left = 40 + lvl * 18 + 'px'; }
      ln.classList.toggle('bad', bad); el.classList.toggle('dtbad', bad && mode === 'in');
      gh.classList.toggle('bad', bad);
      gh.dataset.tip = bad ? 'WBS en fazla 3 seviye olabilir' : '';
      if (!bad) tgt = { pid, idx };
    };
    const up = () => {
      clearInterval(scr); removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('pointercancel', up);
      ln.remove(); gh.remove(); row.classList.remove('dragging'); document.body.classList.remove('wb-dragging');
      $$('.wb-r.dtin,.wb-r.dtbad', box).forEach((x) => x.classList.remove('dtin', 'dtbad'));
      if (!tgt) return;
      if (tgt.pid && U.closed.has(tgt.pid)) U.closed.delete(tgt.pid);
      const items = plan(a, tgt.pid, tgt.idx); if (!items.length) return;
      row.classList.add('saving');
      wbsSaveOrder(w, tree, U, items, reload, `“${a.title}” taşındı.`);
    };
    addEventListener('pointermove', mv); addEventListener('pointerup', up); addEventListener('pointercancel', up); mv(e);
  }));
}
// toplu sorumlu atama: kişisi olmayan görevler ekip / firma yazısına göre gruplanır; ekip bilgisi korunur
function wbsOwnForm(w, tree, reload) {
  const R = tree.filter((r) => !r.kids && Number(r.progress) < 100);
  const P = Object.entries(activeProfiles()).sort((a, b) => String(a[1]).localeCompare(String(b[1]), 'tr'));
  const byId = Object.fromEntries(tree.map((r) => [r.id, r]));
  const G = {}; R.filter((r) => !r.owner_id).forEach((r) => (G[r.owner_text || ''] ||= []).push(r));
  const keys = Object.keys(G).sort((a, b) => G[b].length - G[a].length);
  // ekip yazısı birebir bir kişinin adıysa o kişi hazır seçili gelir
  const auto = (k) => (P.find(([, n]) => String(n).toLocaleLowerCase('tr-TR') === k.trim().toLocaleLowerCase('tr-TR')) || [''])[0];
  const sel = (k, v = '') => `<select ${k}><option value="">Kişi seçin…</option>${P.map(([id, n]) => `<option value="${id}" ${id === v ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>`;
  const { f, close } = modal(`${mHead('users', 'Sorumlu Ata')}
    <p style="margin-top:0;font-size:13px">Sorumlu kişi, görevi takip eden ve bildirim alan kişidir. “Axata & İlgili Ekip” gibi ekip / firma bilgisi silinmez, kişinin yanında görünmeye devam eder. Bir grubun kişisini seçince o gruptaki tüm görevlere uygulanır; tek tek de değiştirebilirsiniz.</p>
    <div class="ow-gs">${keys.map((k, gi) => `<div class="ow-g"><div class="ow-gh"><label class="chk"><input type="checkbox" data-ga="${gi}" checked></label><b>${k ? esc(k) : '<span class="muted">Ekip yazılmamış</span>'}</b><span class="muted">${G[k].length} görev</span><span class="sp"></span>${sel(`data-gs="${gi}"`, auto(k))}</div>
      <div class="ow-rs">${G[k].map((r) => `<div class="ow-r"><label class="chk"><input type="checkbox" data-g="${gi}" data-id="${r.id}" checked></label><span class="ow-t"><b>${r.no} ${esc(r.title)}</b><small class="muted">${esc(byId[r.parent_id]?.title || '')} · ${fD(r.start_date)} – ${fD(r.end_date)}</small></span>${sel(`data-rs="${r.id}"`, auto(k))}</div>`).join('')}</div></div>`).join('')}</div>
    <div class="form-actions"><span class="muted" id="owCnt" style="font-size:12.5px"></span><span class="sp"></span><button type="button" class="btn o" data-close>Vazgeç</button><button class="btn">${ico('check')}Kaydet</button></div>`, 820);
  const cnt = () => { const n = $$('[data-rs]', f).filter((s) => s.value && f.querySelector(`[data-id="${s.dataset.rs}"]`).checked).length; $('#owCnt', f).textContent = `${n} göreve kişi atanacak`; };
  $$('[data-gs]', f).forEach((s) => (s.onchange = () => { $$(`[data-g="${s.dataset.gs}"]`, f).forEach((c) => { if (c.checked) f.querySelector(`[data-rs="${c.dataset.id}"]`).value = s.value; }); cnt(); }));
  $$('[data-ga]', f).forEach((c) => (c.onchange = () => { $$(`[data-g="${c.dataset.ga}"]`, f).forEach((x) => (x.checked = c.checked)); cnt(); }));
  $$('[data-rs],[data-g]', f).forEach((x) => x.addEventListener('change', cnt)); cnt();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const by = {}; $$('[data-rs]', f).forEach((s) => { if (s.value && f.querySelector(`[data-id="${s.dataset.rs}"]`).checked) (by[s.value] ||= []).push(s.dataset.rs); });
    const ks = Object.keys(by); if (!ks.length) return toast('Önce kişi seçin.', true);
    const btn = $('button:not([type=button])', f); btn.disabled = true;
    for (const uid of ks) { const { error } = await sb.from('wbs_items').update({ owner_id: uid }).in('id', by[uid]); if (error) { btn.disabled = false; return toast(trErr(error), true); } }
    close(); toast(`${ks.reduce((s, k) => s + by[k].length, 0)} göreve sorumlu kişi atandı.`); reload();
  };
}
// proje bazında iş günü takvimi ve "bu projede çalışılan tatil günleri"
async function wbsCalForm(w, edit, tree, reload) {
  await loadHol();
  const on0 = !!w.wbs_workdays, off0 = new Set(w.wbs_cal_off || []);
  const lo = [tree.map((r) => r.start_date).sort()[0], isoToday()].filter(Boolean).sort()[0];
  const hi = [tree.map((r) => r.end_date).sort().pop(), addD(isoToday(), 365)].filter(Boolean).sort().pop();
  const days = HOL.rows.filter((h) => !h.half && h.day >= lo && h.day <= hi && (!h.company_id || h.company_id === w.company_id));
  const { f, close } = modal(`${mHead('clock', 'İş Günü Takvimi')}
    <label class="chk" style="font-size:14px"><input type="checkbox" name="on" ${on0 ? 'checked' : ''} ${edit ? '' : 'disabled'}> <b>Bu projede iş günü takvimini kullan</b></label>
    <p class="muted" style="font-size:12.5px;margin:6px 0 12px">Açıkken WBS süreleri ve bağımlılık gecikmeleri iş günüyle sayılır: Cumartesi, Pazar ve Tatil Takvimindeki günler atlanır; tatile denk gelen başlangıç ilk iş gününe kayar.
    ${on0 ? '' : '<br><b>Mevcut satırlar yerinden oynamaz;</b> yalnızca bundan sonra düzenlediğiniz satırlar ve onlara bağlı görevler yeni kurala göre hesaplanır.'}</p>
    <div class="sub">Bu projede çalışılacak tatil günleri</div>
    <p class="muted" style="font-size:12px;margin:2px 0 8px">İşaretlediğiniz günler bu proje için normal iş günü sayılır (ör. bayramda canlıya geçiş). Tek bir görev için istisna gerekiyorsa görevde “Hafta sonu / tatilde de çalışılır” işaretleyin.</p>
    <div class="cal-off">${days.length ? days.map((h) => `<label class="chk"><input type="checkbox" name="off" value="${h.day}" ${off0.has(h.day) ? 'checked' : ''} ${edit ? '' : 'disabled'}> <b>${fD(h.day)}</b> <span class="muted">${esc(dt(h.day).toLocaleDateString('tr-TR', { weekday: 'short' }))} · ${esc(h.label)}</span></label>`).join('') : '<span class="muted">Proje süresince tatil günü yok. Tatilleri “Tatil Takvimi” ekranından ekleyebilirsiniz.</span>'}</div>
    <div class="form-actions"><a href="#/tatiller" class="btn ghost" data-close>${ico('ext')}Tatil Takvimi</a><span class="sp"></span><button type="button" class="btn o" data-close>Kapat</button>${edit ? '<button class="btn">Kaydet</button>' : ''}</div>`, 560);
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const on = !!f.on.checked, off = $$('[name=off]:checked', f).map((x) => x.value).sort();
    const { error } = await sb.from('work_items').update({ wbs_workdays: on, wbs_cal_off: off }).eq('id', w.id);
    if (error) return toast(trErr(error), true);
    w.wbs_workdays = on; w.wbs_cal_off = off;
    toast(on ? 'İş günü takvimi açık. Hafta sonu ve tatiller sürelere sayılmayacak.' : 'İş günü takvimi kapatıldı; süreler takvim günüyle sayılır.');
    close(); reload();
  };
}
function bindWbsHead(box, w, edit, tree, reload) {
  const inDet = location.hash.startsWith('#/kayit/');
  const cl = () => (inDet ? !SEC.open.has('wbs') : localStorage.getItem('ssy_wbs_cl') === '1');
  box.classList.toggle('cl', cl());
  $('#wbTg', box) && ($('#wbTg', box).onclick = () => { if (inDet) { if (cl()) SEC.open.add('wbs'); else SEC.open.delete('wbs'); } else localStorage.setItem('ssy_wbs_cl', cl() ? '0' : '1'); box.classList.toggle('cl', cl()); });
  $('#wbAdd', box) && ($('#wbAdd', box).onclick = () => wbsForm(w, tree, null, {}, edit, reload, null));
  $('#wbAddT', box) && ($('#wbAddT', box).onclick = () => wbsForm(w, tree, null, {}, edit, reload, (tree.filter((r) => r.lvl < 2).pop() || {}).id || null));
  $('#wbImp', box) && ($('#wbImp', box).onclick = () => wbsImport(w, tree, reload));
  $('#wbCopy', box) && ($('#wbCopy', box).onclick = () => wbsCopy(w, reload, tree));
  $('#wbCal', box) && ($('#wbCal', box).onclick = () => wbsCalForm(w, edit, tree, reload));
  $('#wbOwn', box) && ($('#wbOwn', box).onclick = () => wbsOwnForm(w, tree, reload));
  $('#wbClr', box) && ($('#wbClr', box).onclick = () => wbsClear(w, tree, (WBS_UI[w.id] || {}).deps || [], reload));
  $('#wbExp', box) && ($('#wbExp', box).onclick = () => {
    const deps = WBS_UI[w.id]?.deps || [];
    const rows = [['WBS', 'Görev', 'Öncül', 'Sorumlu', WC.on ? 'Süre (iş günü)' : 'Süre (gün)', 'İlerleme %', 'Başlangıç', 'Bitiş', 'İlk Plan Başlangıç', 'İlk Plan Bitiş', 'Kilometre Taşı', 'Not']].concat(
      tree.map((r) => [r.no, '  '.repeat(r.lvl) + r.title, deps.filter((d) => d.succ_id === r.id).map((d) => depLbl(d, (tree.find((x) => x.id === d.pred_id) || {}).no || d.ext?.code)).join(', '), r.owner_id ? pname(r.owner_id) : r.owner_text || '', wDiff(r.start_date, r.end_date, r.allow_holiday), Math.round(Number(r.progress)), fD(r.start_date), fD(r.end_date), r.base_start ? fD(r.base_start) : '', r.base_end ? fD(r.base_end) : '', r.is_milestone ? 'Evet' : '', r.note || '']));
    const csv = '\ufeff' + rows.map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })); a.download = `${rc(w)}_WBS.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  });
}

function wbsForm(w, tree, r, H, edit, reload, parent0, deps = []) {
  const U = (WBS_UI[w.id] ||= { closed: new Set(), z: 'gun' });
  const ed = !!r, kids = ed && r.kids > 0, dis = !edit;
  const par = ed ? r.parent_id : parent0;
  const parOpts = { '': '— (Aşama: en üst seviye)' };
  tree.filter((x) => x.lvl < 2 && (!ed || (x.id !== r.id && !String(x.no + '.').startsWith(r.no + '.')))).forEach((x) => (parOpts[x.id] = `${'  '.repeat(x.lvl)}${x.no} ${x.title}`));
  const ppl = Object.fromEntries(activeProfiles ? Object.entries(activeProfiles()) : []);
  const s = r?.start_date || (par ? tree.filter((x) => x.parent_id === par).map((x) => x.end_date).sort().pop() || tree.find((x) => x.id === par)?.start_date : tree.map((x) => x.end_date).sort().pop()) || isoToday();
  const e = r?.end_date || wAdd(snapW(s), 1);
  const hh = (ed && H[r.id]) || [];
  const pcts = Object.fromEntries(Array.from({ length: 21 }, (_, i) => [String(i * 5), `%${i * 5}`]));
  const { f, close } = modal(`${mHead(ed ? 'edit' : 'plus', ed ? `WBS ${r.no} · Düzenle` : par ? 'Yeni Görev' : 'Yeni Aşama')}
    <div class="grid2">
      ${fIn('title', 'Ad', r?.title, { req: true, full: true, dis })}
      ${fSel('parent_id', 'Bağlı olduğu üst satır', parOpts, par || '', { full: true, dis })}
      ${fSel('owner_id', 'Sorumlu kişi (takip eden)', ppl, r?.owner_id || '', { dis, empty: '—' })}
      ${fIn('owner_text', 'Ekip / Firma (isteğe bağlı)', r?.owner_text, { dis, ph: 'Ör. Axata & İlgili Ekip' })}
      ${fIn('start_date', 'Başlangıç', s, { type: 'date', req: true, dis: dis || kids })}
      ${fIn('dur', WC.on ? 'Süre (iş günü)' : 'Süre (gün)', wDiff(r ? s : snapW(s), e, r?.allow_holiday), { type: 'number', dis: dis || kids })}
      ${fIn('end_date', 'Bitiş', e, { type: 'date', req: true, dis: dis || kids })}
      ${fSel('progress', 'Tamamlanma', pcts, String(Math.round(Number(r?.progress || 0) / 5) * 5), { dis: dis || kids })}
      ${kids ? '<div class="full muted" style="font-size:12px">Bu satırın tarihleri ve tamamlanma oranı alt satırlarından otomatik hesaplanır.</div>' : ''}
      ${ed && !kids ? `${fIn('actual_start', 'Fiili Başlangıç', r.actual_start, { type: 'date', dis })}${fIn('actual_end', 'Fiili Bitiş', r.actual_end, { type: 'date', dis })}
      <div class="full wb-pa">${(() => { const fl = U.CP?.fl?.[r.id], cr = U.CP?.crit?.has(r.id), ds = r.actual_start ? dDiff(r.start_date, r.actual_start) : null, de = r.actual_end ? dDiff(r.end_date, r.actual_end) : null;
        return `<span><small>Plan</small>${fD(r.start_date)} → ${fD(r.end_date)}</span><span><small>Fiili</small>${r.actual_start ? `${fD(r.actual_start)} → ${r.actual_end ? fD(r.actual_end) : 'devam ediyor'}` : 'başlamadı'}</span><span><small>Fark</small>${ds == null ? '—' : `başl. <b class="${ds > 0 ? 'late' : 'ok'}">${ds > 0 ? '+' : ''}${ds} gün</b>${de != null ? ` · bitiş <b class="${de > 0 ? 'late' : 'ok'}">${de > 0 ? '+' : ''}${de} gün</b>` : ''}`}</span><span><small>Kritik Yol</small>${Number(r.progress) >= 100 ? 'tamamlandı' : cr ? '<b class="late">Kritik: gecikirse proje bitişi kayar</b>' : fl != null ? `${fl} gün esneklik` : '—'}</span>`; })()}</div>
      <div class="full muted" style="font-size:11.5px;margin-top:-6px">Fiili başlangıç, ilerleme ilk girildiğinde bugünün tarihiyle otomatik dolar; fiili bitiş %100 olunca dolar. Gerçek tarih farklıysa elle düzeltebilirsiniz.</div>` : ''}
      ${WC.on && !kids ? `<div class="full muted wb-calh">${ico('clock')}<span>Bu projede iş günü takvimi açık: Cumartesi, Pazar ve resmi tatil / köprü izin günleri süreye sayılmaz.</span></div>` : ''}
      <div class="fld full wb-chks"><label class="chk"><input type="checkbox" name="is_milestone" ${r?.is_milestone ? 'checked' : ''} ${dis ? 'disabled' : ''}> Kilometre taşı (ör. Canlıya geçiş)</label>${kids || !WC.on ? '' : `<label class="chk" title="Ör. bayramda yapılacak canlıya geçiş"><input type="checkbox" name="allow_holiday" ${r?.allow_holiday ? 'checked' : ''} ${dis ? 'disabled' : ''}> Hafta sonu / tatilde de çalışılır</label>`}${kids ? '' : `<label class="chk"><input type="checkbox" name="fixed" ${r?.fixed ? 'checked' : ''} ${dis ? 'disabled' : ''}> Sabit tarih (bağımlılıkla kaydırılmasın)</label><label class="chk"><input type="checkbox" name="is_test" ${r?.is_test ? 'checked' : ''} ${dis ? 'disabled' : ''}> Test görevi (kanıt gerekli)</label>`}</div>
      ${kids ? '' : `<div class="full wb-test" id="wbT" ${r?.is_test ? '' : 'hidden'}><div class="sub" style="margin-top:4px">Test Sonucu ve Kanıt</div>
        <div class="grid2">${fSel('test_result', 'Sonuç', { gecti: '✓ Geçti', kaldi: '✗ Kaldı' }, r?.test_result || '', { empty: 'Henüz test edilmedi', dis })}<div class="fld"><label>Son güncelleme</label><div class="muted" style="padding-top:8px;font-size:12.5px">${r?.test_at ? `${fDT(r.test_at)} · ${esc(pname(r.test_by))}` : '—'}</div></div></div>
        <div class="fld full"><label>Test notu</label><textarea name="test_note" rows="2" maxlength="2000" placeholder="Ör. 25 senaryo çalıştırıldı, 2 hata giderildi" ${dis ? 'disabled' : ''}>${esc(r?.test_note || '')}</textarea></div>
        <div class="fld full"><label>Kanıt dosyaları <span class="muted" style="font-weight:400">(ekran görüntüsü, tutanak, test raporu)</span></label><div id="wbEv" class="wb-ev">${ed ? '<span class="muted">Yükleniyor…</span>' : '<span class="muted">Kanıt dosyalarını satırı kaydettikten sonra ekleyebilirsiniz.</span>'}</div></div>
        <p class="muted" style="font-size:11.5px;margin:0">Test görevi ancak sonuç <b>Geçti</b> ve en az bir kanıt dosyası varsa %100 yapılabilir. Dosyalar projenin Doküman Arşivi’ne “Test Kanıtı” olarak da kaydedilir.</p></div>`}
      ${ed ? `<div class="sub full">Bağımlılıklar</div><div class="full wb-deps">
        ${deps.filter((d) => d.succ_id === r.id).map((d) => { const p = tree.find((x) => x.id === d.pred_id) || { no: `<a href="#/wbs?p=${d.ext.pno}" class="wb-xp">${esc(d.ext.code)}</a>`, title: d.ext.title + ` (bitiş ${fD(d.ext.e)} · %${Math.round(d.ext.prog)})`, x: 1 }; return `<div class="wb-dp ${p.x ? 'ext' : ''}"><span><b>${p.no}</b> ${esc(p.title)}</span><span class="muted">${DEP_T[d.dep_type]}${d.lag_days ? ` · ${d.lag_days > 0 ? '+' : ''}${d.lag_days} gün` : ''}</span>${edit ? `<a data-dd="${d.id}" title="Kaldır">${ico('x')}</a>` : ''}</div>`; }).join('') || '<div class="muted" style="font-size:12.5px">Öncülü yok: bu satır başka bir satıra bağlı değil.</div>'}
        ${(() => { const su = deps.filter((d) => d.pred_id === r.id).map((d) => tree.find((x) => x.id === d.succ_id) && { d, x: tree.find((x) => x.id === d.succ_id) }).filter(Boolean); return su.length ? `<div class="wb-sul"><small>Bu satırı bekleyen (ardıl)</small>${su.map(({ d, x }) => `<div class="wb-dp su"><span><b>${x.no}</b> ${esc(x.title)}</span><span class="muted">${DEP_T[d.dep_type]}${d.lag_days ? ` · ${d.lag_days > 0 ? '+' : ''}${d.lag_days} gün` : ''}</span></div>`).join('')}<p class="muted">Ardıl bağlantısı, ardıl satırın kendi formundan değiştirilir.</p></div>` : ''; })()}
        ${edit ? `<div class="wb-dadd"><select id="dpP"><option value="">+ Öncül seç (bu satırdan önce gelmesi gereken)…</option>${tree.filter((x) => x.id !== r.id && !String(x.no + '.').startsWith(r.no + '.') && !String(r.no + '.').startsWith(x.no + '.') && !deps.some((d) => d.succ_id === r.id && d.pred_id === x.id)).map((x) => `<option value="${x.id}">${'\u2003'.repeat(x.lvl)}${x.no} ${esc(x.title.slice(0, 70))}</option>`).join('')}</select><select id="dpT">${Object.entries(DEP_T).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select><input id="dpL" type="number" value="0" title="Gün farkı (+ bekleme, − örtüşme)" style="width:70px"><button type="button" class="btn sm" id="dpAdd">Ekle</button></div>
          <a class="wb-xtg" id="dpXo">${ico('plus')}Başka projedeki bir göreve bağla</a>
          <div class="wb-dadd wb-xadd" id="dpX" hidden><select id="dpXp"><option value="">Proje seçin…</option>${(S.items || []).filter((x) => x.id !== w.id && PLAN_TYPES.includes(x.item_type) && x.status !== 'iptal').sort((a, b) => String(rc(a)).localeCompare(String(rc(b)))).map((x) => `<option value="${x.id}">${esc(rc(x))} · ${esc(x.title.slice(0, 60))}</option>`).join('')}</select><select id="dpXt" disabled><option value="">Önce proje seçin</option></select></div>` : ''}
        ${(WBS_UI[w.id]?.out || []).filter((d) => d.pred_id === r.id).length ? `<div class="wb-xout">${ico('warn')}<span><b>Başka projeler bu göreve bağlı:</b> ${(WBS_UI[w.id].out).filter((d) => d.pred_id === r.id).map((d) => `<a href="#/wbs?p=${d.pno}">${esc(d.code)}</a> › ${esc(d.title)} <span class="muted">(${fD(d.s)})</span>`).join(' · ')}<br><small>Bu görevin tarihini kaydırırsanız o projelerde uyarı çıkar.</small></span></div>` : ''}
      </div>` : '<div class="full muted" style="font-size:12px">Bağımlılıkları (öncül) satırı kaydettikten sonra ekleyebilirsiniz.</div>'}
      ${fTa('note', 'Not / Teslimat', r?.note, { dis })}
      <div class="fld full wb-shf" id="wsh" style="display:none"><label class="chk"><input type="checkbox" name="shift_next" checked ${dis ? 'disabled' : ''}> <span id="wsht"></span></label></div>
      <div class="fld full" id="wrs" style="display:none"><label>Tarih değişikliğinin sebebi <span id="wrq"></span></label><input name="change_reason" placeholder="Ör. Tedarikçi donanım teslimini erteledi"></div>
    </div>
    ${hh.length ? `<div class="sub" style="margin-top:12px">Tarih geçmişi</div><div class="wb-hist">${hh.map((h) => `<div><b>${h.old_start !== h.new_start ? `Başl. ${fD(h.old_start)} → ${fD(h.new_start)} ` : ''}${h.old_end !== h.new_end ? `Bitiş ${fD(h.old_end)} → ${fD(h.new_end)} <em class="${dDiff(h.old_end, h.new_end) > 0 ? 'late' : 'ok'}">${dDiff(h.old_end, h.new_end) > 0 ? '+' : ''}${dDiff(h.old_end, h.new_end)} gün</em>` : ''}</b><small>${fDT(h.changed_at)} · ${esc(pname(h.changed_by))}${h.reason ? ` · “${esc(h.reason)}”` : ''}</small></div>`).join('')}</div>` : ''}
    ${ed && r.base_end ? `<div class="muted" style="font-size:12px;margin-top:8px">İlk plan: ${fD(r.base_start)} → ${fD(r.base_end)}</div>` : ''}
    <div class="form-actions">${ed && edit ? `<button type="button" class="btn ghost" id="wdel">${ico('x')}Sil</button><button type="button" class="btn o sm" id="wup" title="Yukarı taşı">↑</button><button type="button" class="btn o sm" id="wdn" title="Aşağı taşı">↓</button>` : ''}<span class="sp"></span><button type="button" class="btn o" data-close>Kapat</button>${edit ? `<button class="btn" type="submit">${ed ? 'Kaydet' : 'Ekle'}</button>` : ''}</div>`, 620);
  const iS = $('[name=start_date]', f), iD = $('[name=dur]', f), iE = $('[name=end_date]', f), rs = $('#wrs', f);
  const chk = () => {
    if (!ed || kids) return;
    const ch = iS.value !== r.start_date || iE.value !== r.end_date, later = iE.value > r.end_date, req = later && w.status !== 'planlama';
    rs.style.display = ch ? '' : 'none';
    const sh = shiftSet(); $('#wsh', f).style.display = sh.ids.length ? '' : 'none';
    if (sh.ids.length) $('#wsht', f).innerHTML = `Bundan sonraki <b>${sh.ids.length} görevi</b> de <b>${sh.d > 0 ? '+' : ''}${sh.d} gün</b> kaydır <span class="muted">(%100 bitmiş ve sabit tarihli görevler hariç)</span>`;
    $('#wrq', f).textContent = req ? '*' : '(isteğe bağlı)'; $('[name=change_reason]', f).required = req;
  };
  // toplu kaydırma: başlangıç değiştiyse aynı gün/sonra başlayanlar; yalnız bitiş uzadıysa bu görevin bitişinden sonra başlayanlar
  const shiftSet = () => {
    if (!ed || kids || !iS.value || !iE.value) return { ids: [], d: 0 };
    const ds = dDiff(r.start_date, iS.value), de = dDiff(r.end_date, iE.value);
    const d = ds || de, from = ds ? r.start_date : r.end_date;
    if (!d) return { ids: [], d: 0 };
    const ids = tree.filter((x) => !x.kids && x.id !== r.id && !x.fixed && Number(x.progress) < 100 && x.start_date >= from).map((x) => x.id);
    return { ids, d };
  };
  const rawF = () => !!$('[name=allow_holiday]', f)?.checked;
  iS.oninput = () => { if (iS.value && iD.value !== '') iE.value = wAdd(iS.value, Math.max(0, Number(iD.value)), rawF()); chk(); };
  iD.oninput = () => { if (iS.value && iD.value !== '') iE.value = wAdd(iS.value, Math.max(0, Number(iD.value)), rawF()); chk(); };
  iE.oninput = () => { if (iS.value && iE.value) iD.value = wDiff(iS.value, iE.value, rawF()); chk(); };
  $('[name=allow_holiday]', f) && ($('[name=allow_holiday]', f).onchange = () => iD.oninput());
  const sib = () => tree.filter((x) => (x.parent_id || null) === (r.parent_id || null));
  const mv = async (dir) => {
    const L = sib(), i = L.findIndex((x) => x.id === r.id), j = i + dir; if (j < 0 || j >= L.length) return;
    const o = L.slice(); [o[i], o[j]] = [o[j], o[i]];
    for (let k = 0; k < o.length; k++) if (o[k].sort !== (k + 1) * 10) { const { error } = await sb.from('wbs_items').update({ sort: (k + 1) * 10 }).eq('id', o[k].id); if (error) return toast(error.message, true); }
    close(); reload();
  };
  $$('[data-dd]', f).forEach((a) => (a.onclick = async () => { const { error } = await sb.from('wbs_deps').delete().eq('id', a.dataset.dd); if (error) return toast(error.message, true); toast('Bağımlılık kaldırıldı.'); U.auto = true; close(); reload(); }));
  $('#dpXo', f) && ($('#dpXo', f).onclick = () => { const x = $('#dpX', f); x.hidden = !x.hidden; $('#dpP', f).disabled = !x.hidden; $('#dpXo', f).classList.toggle('on', !x.hidden); });
  $('#dpXp', f) && ($('#dpXp', f).onchange = async (e) => {
    const s = $('#dpXt', f); s.disabled = true; s.innerHTML = '<option value="">Yükleniyor…</option>';
    if (!e.target.value) { s.innerHTML = '<option value="">Önce proje seçin</option>'; return; }
    const { data } = await rawFrom('wbs_items').select('*').eq('work_item_id', e.target.value);
    const T = wbsTree(data || []);
    s.innerHTML = T.length ? `<option value="">Görev seçin…</option>${T.map((x) => `<option value="${x.id}">${'\u2003'.repeat(x.lvl)}${x.no} ${esc(x.title.slice(0, 60))} · ${fD(x.end_date)}</option>`).join('')}` : '<option value="">Bu projede WBS yok</option>';
    s.disabled = !T.length;
  });
  $('#dpAdd', f) && ($('#dpAdd', f).onclick = async () => {
    const xo = !$('#dpX', f).hidden, pid = xo ? $('#dpXt', f).value : $('#dpP', f).value; if (!pid) return toast(xo ? 'Önce başka projeden görevi seçin.' : 'Önce öncül satırı seçin.', true);
    const { error } = await sb.from('wbs_deps').insert({ work_item_id: w.id, pred_id: pid, succ_id: r.id, dep_type: $('#dpT', f).value, lag_days: Number($('#dpL', f).value || 0) });
    if (error) return toast(error.message, true);
    toast('Bağımlılık eklendi; tarihler kontrol ediliyor…'); U.auto = true; close(); reload();
  });
  $('#wup', f) && ($('#wup', f).onclick = () => mv(-1));
  $('#wdn', f) && ($('#wdn', f).onclick = () => mv(1));
  $('#wdel', f) && ($('#wdel', f).onclick = async () => {
    if (!confirm(`${r.no} · ${r.title}${kids ? '\nALT SATIRLARIYLA BİRLİKTE' : ''} silinsin mi?`)) return;
    const { error } = await sb.from('wbs_items').delete().eq('id', r.id); if (error) return toast(error.message, true);
    toast('WBS satırı silindi.'); close(); reload();
  });
  let evN = 0;
  const tb = f.querySelector('[name=is_test]'); tb && (tb.onchange = () => { $('#wbT', f).hidden = !tb.checked; });
  const evLoad = async () => {
    const box = $('#wbEv', f); if (!box || !ed) return;
    const { data } = await rawFrom('documents').select('id,title,file_name,file_path,file_size,created_at,created_by').eq('wbs_id', r.id).order('created_at');
    evN = (data || []).length;
    box.innerHTML = (data || []).map((d) => `<div class="wb-evr"><a data-evo="${esc(d.file_path)}">${ico('clip')}${esc(d.file_name || d.title)}</a><span class="muted">${fDT(d.created_at)} · ${esc(pname(d.created_by))}</span></div>`).join('')
      + (edit ? `<button type="button" class="btn sm o" id="wbEvAdd">${ico('upload')}Kanıt Ekle</button>` : '') + (!evN && !edit ? '<span class="muted">Kanıt yok.</span>' : '');
    $$('[data-evo]', box).forEach((a) => (a.onclick = async () => { const { data: u, error } = await sb.storage.from('belgeler').createSignedUrl(a.dataset.evo, 120); if (error) return toast(error.message, true); window.open(u.signedUrl, '_blank', 'noopener'); }));
    $('#wbEvAdd', box) && ($('#wbEvAdd', box).onclick = () => pickFiles(async (files) => {
      const b = $('#wbEvAdd', box); b.disabled = true; let ok = 0;
      for (const file0 of files) {
        b.textContent = `Yükleniyor… ${ok + 1}/${files.length}`;
        const { file } = await imgShrink(file0, { thumb: false });
        if (file.size > 26214400) { toast(`${file.name}: 25 MB sınırını aşıyor.`, true); continue; }
        const path = `${w.id}/${crypto.randomUUID()}/${safeKey(file.name)}`;
        const up = await sb.storage.from('belgeler').upload(path, file, { contentType: file.type || 'application/octet-stream', upsert: false });
        if (up.error) { toast(`${file.name}: ${up.error.message}`, true); continue; }
        const ins = await sb.from('documents').insert({ work_item_id: w.id, wbs_id: r.id, created_by: S.me.id, category: 'test', title: `Test kanıtı · ${r.no} ${r.title}`.slice(0, 300), doc_date: new Date().toISOString(), file_path: path, file_name: file.name.slice(0, 250), file_size: file.size, mime_type: file.type || null });
        if (ins.error) { await sb.storage.from('belgeler').remove([path]); toast(`${file.name}: ${trErr(ins.error)}`, true); continue; }
        ok++;
      }
      if (ok) toast(ok === 1 ? 'Kanıt dosyası eklendi.' : `${ok} kanıt dosyası eklendi.`);
      evLoad();
    }));
  };
  evLoad();
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const fd = Object.fromEntries(new FormData(f));
    const row = { title: fd.title.trim(), parent_id: fd.parent_id || null, owner_id: fd.owner_id || null, owner_text: (fd.owner_text || '').trim() || null, is_milestone: !!fd.is_milestone, note: (fd.note || '').trim() || null };
    if (!kids) { row.fixed = !!fd.fixed; row.is_test = !!fd.is_test; if (row.is_test) { row.test_result = fd.test_result || null; row.test_note = (fd.test_note || '').trim() || null; } }
    if (!kids && row.is_test && Number(fd.progress || 0) >= 100 && !(Number(r?.progress) >= 100)) {
      if (row.test_result !== 'gecti') return toast('Test görevi %100 yapılamaz: önce test sonucunu “Geçti” olarak girin.', true);
      if (!evN) return toast('Test görevi %100 yapılamaz: en az bir test kanıtı dosyası ekleyin.', true);
    }
    if (!kids && WC.on && !fd.allow_holiday && !dis) {
      // tatile / hafta sonuna denk gelen başlangıç ya da bitiş: sonraki iş gününe al veya bilerek o güne planla
      for (const [el, what] of [[iS, 'Başlangıç'], [iE, 'Bitiş']]) {
        if (!el.value || isWork(el.value)) continue;
        const a = await holAsk(el.value, w.company_id, `${what}:`);
        if (a === null) return;
        if (a === 'keep') { fd.allow_holiday = 'on'; break; }
        if (el === iS) { const n = Math.max(0, Number(iD.value || 0)); iS.value = a; iE.value = wAdd(a, n); } else iE.value = a;
      }
      fd.start_date = iS.value; fd.end_date = iE.value;
    }
    if (!kids && WC.on) row.allow_holiday = !!fd.allow_holiday;
    if (!kids) { row.start_date = fd.start_date; row.end_date = fd.end_date; row.progress = Number(fd.progress || 0); }
    if (ed && !kids) { row.actual_start = row.progress > 0 || fd.actual_start !== (r.actual_start || '') ? fd.actual_start || null : null; row.actual_end = row.progress >= 100 ? fd.actual_end || null : null; if (row.actual_start && row.actual_end && row.actual_end < row.actual_start) return toast('Fiili bitiş, fiili başlangıçtan önce olamaz.', true); }
    if (!kids && row.end_date < row.start_date) return toast('Bitiş, başlangıçtan önce olamaz.', true);
    if (fd.change_reason) row.change_reason = fd.change_reason.trim();
    if (!ed) { const L = tree.filter((x) => (x.parent_id || null) === row.parent_id); row.sort = (L.length ? Math.max(...L.map((x) => x.sort)) : 0) + 10; row.work_item_id = w.id; }
    const q = ed ? sb.from('wbs_items').update(row).eq('id', r.id) : sb.from('wbs_items').insert(row);
    const { error } = await q; if (error) return toast(error.message, true);
    const sh = fd.shift_next ? shiftSet() : { ids: [] };
    if (sh.ids.length) {
      const { data: n, error: e2 } = await sb.rpc('wbs_shift', { p_ids: sh.ids, p_days: sh.d, p_reason: `Toplu kaydırma: ${r.no} ${r.title} (${sh.d > 0 ? '+' : ''}${sh.d} gün)${row.change_reason ? ' · ' + row.change_reason : ''}` });
      if (e2) return toast(e2.message, true);
      toast(`WBS güncellendi; sonraki ${n} görev ${sh.d > 0 ? '+' : ''}${sh.d} gün kaydırıldı, proje tarihleri yeniden hesaplandı.`); U.auto = true; close(); reload(); return;
    }
    toast(ed ? 'WBS güncellendi; proje tarihleri ve tamamlanma oranı yeniden hesaplandı.' : 'WBS satırı eklendi.'); U.auto = true; close(); reload();
  };
}

// Excel'den aktarım: “TASK / Görev, ASSIGNED TO / Sorumlu, PROGRESS / İlerleme, START / Başlangıç, END / Bitiş” başlıklı sayfa
// Başka projeden WBS kopyala: tarihler yeni başlangıca kaydırılır, ilerleme %0, fiili tarih/tarihçe alınmaz
// WBS tablosunda satır içi düzenleme: hücreden çıkınca (Enter/Tab) tek alan kaydedilir
function wbsInline(box, w, tree, deps, U, reload) {
  const byNo = Object.fromEntries(tree.map((r) => [r.no, r])), get = (id) => tree.find((r) => r.id === id);
  const cell = (id, f) => box.querySelector(`.wb-r[data-id="${id}"] [data-f="${f}"]`);
  const flash = (id, f, ok) => { const el = cell(id, f); if (!el) return; el.classList.add(ok ? 'wi-ok' : 'wi-err'); setTimeout(() => el.classList.remove('wi-ok', 'wi-err'), 1400); };
  // yeniden çizimden sonra imleç kaldığı hücreye döner, son kaydedilen hücre yeşil/kırmızı yanar
  if (U.want) { const el = cell(U.want.id, U.want.f); if (el) { el.focus({ preventScroll: true }); el.select?.(); } }
  if (U.fl) { const x = U.fl; U.fl = null; flash(x.id, x.f, x.ok); }
  const parsePred = (r, s) => {
    const out = [];
    for (const tok of String(s || '').split(/[,;\s]+/).filter(Boolean)) {
      const m = tok.toLocaleUpperCase('tr-TR').replace(/İ/g, 'I').match(/^(\d+(?:\.\d+)*)(BB|BIBI|BS)?(?:([+-]\d+)G?)?$/);
      if (!m) throw new Error(`“${tok}” anlaşılamadı. Örnek: 1.2, 1.3BB, 2.1+2g`);
      const pr = byNo[m[1]]; if (!pr) throw new Error(`${m[1]} numaralı satır yok`);
      if (pr.id === r.id) throw new Error('Satır kendisinin öncülü olamaz');
      if ((pr.no + '.').startsWith(r.no + '.') || (r.no + '.').startsWith(pr.no + '.')) throw new Error(`${pr.no} bu satırın üstü veya altı; öncül olamaz`);
      out.push({ pred_id: pr.id, dep_type: m[2] === 'BB' ? 'SS' : m[2] === 'BIBI' ? 'FF' : 'FS', lag_days: Number(m[3] || 0) });
    }
    return out;
  };
  const save = async (el) => {
    const id = el.closest('.wb-r').dataset.id, r = get(id), f = el.dataset.f, v = el.value.trim();
    const fail = (msg) => { toast(msg, true); U.fl = { id, f, ok: false }; reload(); };
    let row = null, auto = false;
    if (f === 'title') { if (!v) return fail('Görev adı boş olamaz.'); if (v === r.title) return; row = { title: v }; }
    else if (f === 'owner') { if ((v || null) === (r.owner_id || null)) return; row = { owner_id: v || null }; }
    else if (f === 'progress') { const n = Math.round(Number(v)); if (v === '' || isNaN(n) || n < 0 || n > 100) return fail('İlerleme 0 ile 100 arasında olmalı.'); if (n === Math.round(Number(r.progress))) return; row = { progress: n }; }
    else if (f === 'dur' || f === 'start' || f === 'end') {
      let s = r.start_date, e = r.end_date;
      let raw = !!r.allow_holiday;
      const ask = async (d, what) => { if (!WC.on || raw || isWork(d)) return d; const a = await holAsk(d, w.company_id, what); if (a === 'keep') { raw = true; return d; } return a; };
      if (f === 'dur') { const n = Math.round(Number(v)); if (v === '' || isNaN(n) || n < 0) return fail('Süre 0 veya daha büyük bir gün sayısı olmalı.'); e = wAdd(s, n, raw); }
      if (f === 'start') { if (!v) return fail('Başlangıç boş olamaz.'); const n = wDiff(s, e, raw); const v2 = await ask(v, `${r.no} ${r.title} başlangıcı:`); if (!v2) { U.fl = { id, f, ok: false }; return reload(); } e = wAdd(v2, n, raw); s = v2; } // süre korunur
      if (f === 'end') { if (!v) return fail('Bitiş boş olamaz.'); const v2 = await ask(v, `${r.no} ${r.title} bitişi:`); if (!v2) { U.fl = { id, f, ok: false }; return reload(); } e = v2; }
      if (e < s) return fail('Bitiş, başlangıçtan önce olamaz.');
      if (s === r.start_date && e === r.end_date) return;
      row = { start_date: s, end_date: e }; auto = true;
      if (raw && !r.allow_holiday) row.allow_holiday = true;
      if (e > r.end_date && w.status !== 'planlama') {
        const why = prompt(`${r.no} ${r.title}\nBitiş ${fD(r.end_date)} → ${fD(e)} (+${dDiff(r.end_date, e)} gün)\n\nTarih değişikliğinin sebebi (zorunlu):`);
        if (!why || !why.trim()) { toast('Sebep girilmediği için tarih değişmedi.', true); U.fl = { id, f, ok: false }; return reload(); }
        row.change_reason = why.trim().slice(0, 300);
      }
    } else if (f === 'pred') {
      let want; try { want = parsePred(r, v); } catch (e) { return fail(e.message); }
      const cur = deps.filter((d) => d.succ_id === id && !d.ext), key = (d) => `${d.pred_id}|${d.dep_type}|${d.lag_days}`;
      const del = cur.filter((d) => !want.some((x) => key(x) === key(d))), add = want.filter((x) => !cur.some((d) => key(d) === key(x)));
      if (!del.length && !add.length) return;
      if (del.length) { const { error } = await sb.from('wbs_deps').delete().in('id', del.map((d) => d.id)); if (error) return fail(trErr(error)); }
      for (const x of add) { const { error } = await sb.from('wbs_deps').insert({ work_item_id: w.id, succ_id: id, ...x }); if (error) return fail(error.message.includes('duplicate') ? 'Aynı öncül iki kez yazılmış.' : trErr(error)); }
      U.fl = { id, f, ok: true }; U.auto = true; return reload();
    }
    if (!row) return;
    const { error } = await sb.from('wbs_items').update(row).eq('id', id);
    if (error) return fail(error.message);
    U.fl = { id, f, ok: true }; if (auto) U.auto = true; reload();
  };
  $$('.wb-r.ed [data-f]', box).forEach((el) => {
    el.onclick = (e) => e.stopPropagation();
    el.dataset.v0 = el.value;
    el.onfocus = () => { U.want = { id: el.closest('.wb-r').dataset.id, f: el.dataset.f }; };
    // açılır liste seçilince, diğerleri hücreden çıkınca kaydedilir (tarih yazarken her rakamda kaydetmesin)
    el.onchange = () => { if (el.tagName === 'SELECT') save(el); };
    el.onblur = () => { if (el.tagName !== 'SELECT' && el.value !== el.dataset.v0) { el.dataset.v0 = el.value; save(el); } };
    el.onkeydown = (e) => {
      if (e.key === 'Escape') { el.value = el.dataset.v0; U.want = null; el.blur(); }
      else if (e.key === 'Enter') {
        e.preventDefault();
        // Enter: aynı sütunda bir alttaki satıra geç (Shift+Enter: yukarı)
        const rows = $$('.wb-r.ed', box), i = rows.indexOf(el.closest('.wb-r'));
        for (let j = i + (e.shiftKey ? -1 : 1); j >= 0 && j < rows.length; j += e.shiftKey ? -1 : 1) { const n = rows[j].querySelector(`[data-f="${el.dataset.f}"]`); if (n) { n.focus(); n.select?.(); return; } }
        el.blur();
      }
    };
  });
}
// WBS'i topluca sil: onay için “SİL” yazılması istenir
function wbsClear(w, tree, deps, reload) {
  const L = tree.filter((r) => !r.kids), ph = tree.filter((r) => !r.parent_id).length, done = L.filter((r) => Number(r.progress) > 0).length;
  const xo = (WBS_UI[w.id]?.out || []).length, xi = (deps || []).filter((d) => d.ext).length;
  const { f, close } = modal(`${mHead('x', "WBS'i Sil")}
    <p style="margin-top:0">Bu projedeki <b>tüm WBS</b> silinecek: <b>${ph} aşama, ${L.length} görev</b>${(deps || []).length ? `, ${(deps || []).length} bağımlılık` : ''} ve tarih değişiklik geçmişi. <b>Bu işlem geri alınamaz.</b></p>
    <ul class="wb-clr">${done ? `<li class="bad">${done} görevde ilerleme girilmiş; bu bilgiler de silinir.</li>` : ''}${xi || xo ? `<li class="bad">Başka projelerle ${xi + xo} bağlantı var; bunlar da kaldırılır.</li>` : ''}
      <li>Projenin tarihleri olduğu gibi kalır; tamamlanma oranı boşalır.</li><li>Test kanıtı dosyaları silinmez, Doküman Arşivi'nde kalır.</li>
      <li>Silindikten sonra boş WBS'e yeniden ekleyebilir, Excel'den aktarabilir ya da başka projeden kopyalayabilirsiniz.</li></ul>
    <div class="fld"><label>Onaylamak için <b>SİL</b> yazın</label><input name="ok" autocomplete="off" placeholder="SİL"></div>
    <div class="form-actions"><span class="sp"></span><button type="button" class="btn o" data-close>Vazgeç</button><button class="btn" type="submit" id="wcl" disabled>${ico('x')}WBS'i Sil</button></div>`, 560);
  f.ok.oninput = () => { $('#wcl', f).disabled = f.ok.value.trim().toLocaleUpperCase('tr-TR') !== 'SİL'; };
  f.onsubmit = async (e) => {
    e.preventDefault(); if ($('#wcl', f).disabled) return; $('#wcl', f).disabled = true;
    const { data: n, error } = await sb.rpc('wbs_clear', { p_wi: w.id });
    if (error) { $('#wcl', f).disabled = false; return toast(trErr(error), true); }
    toast(`WBS silindi (${n} satır).`); close(); reload();
  };
}
async function wbsCopy(w, reload, cur = []) {
  // hedefte WBS varsa: mevcut satırlara dokunmadan sonuna eklenir
  const ap = cur.length > 0, curTops = cur.filter((r) => !r.parent_id), curEnd = ap ? cur.map((r) => r.end_date).sort().pop() : null;
  const curLeaf = ap ? cur.filter((r) => !cur.some((c) => c.parent_id === r.id)).sort((a, b) => (a.end_date === b.end_date ? (b.sort || 0) - (a.sort || 0) : a.end_date < b.end_date ? 1 : -1))[0] : null;
  const { data, error } = await rawFrom('wbs_items').select('id,work_item_id,parent_id,sort,title,start_date,end_date,is_milestone,owner_id,owner_text,allow_holiday');
  if (error) return toast(error.message, true);
  const P = {}; (data || []).forEach((r) => (P[r.work_item_id] ||= []).push(r));
  const src = Object.keys(P).filter((id) => id !== w.id).map((id) => itemById(id)).filter(Boolean)
    .sort((a, b) => (a.parent_id === w.parent_id && w.parent_id ? -1 : 0) - (b.parent_id === w.parent_id && w.parent_id ? -1 : 0) || String(rc(a)).localeCompare(String(rc(b))));
  if (!src.length) return toast('Kopyalanabilecek WBS’i olan başka proje yok.', true);
  // planlamadaki projede tahmini başlangıç öncelikli (başlangıç alanı açılış tarihiyle dolu olabilir)
  const st0 = ap ? wAdd(curEnd, 1) : (w.status === 'planlama' ? w.est_start_date || w.start_date : w.start_date || w.est_start_date) || isoToday();
  const { f, close } = modal(`${mHead('folder', ap ? 'Başka Projeden WBS Ekle' : 'Başka Projeden WBS Kopyala')}
    ${ap ? `<div class="wb-apn">${ico('check')}<div><b>Mevcut planınız korunur.</b> Bu projede ${curTops.length} aşama var (bitiş ${fD(curEnd)}). Seçtiğiniz satırlar planın <b>sonuna</b>, ${curTops.length + 1}. aşamadan itibaren eklenir; mevcut satırların adı, tarihi, ilerlemesi ve bağlantıları değişmez.</div></div>` : ''}
    <p class="muted" style="margin-top:0;font-size:12.5px">Seçtiğiniz projenin aşamaları, görevleri, kilometre taşları ve bağımlılıkları bu projeye ${ap ? 'eklenir' : 'kopyalanır'}. Tarihler aşağıdaki başlangıç tarihine göre kaydırılır, süreler aynı kalır. İlerleme %0 olur; fiili tarihler ve değişiklik geçmişi kopyalanmaz.</p>
    <div class="grid2">${fSel('src', 'Kaynak proje', Object.fromEntries(src.map((x) => [x.id, `${rc(x)} · ${x.title}`])), '', { empty: 'Seçin…' })}${fIn('start', ap ? 'Eklenen bölümün başlangıcı' : 'Bu projenin WBS başlangıcı', st0, { type: 'date' })}</div>
    <label class="chk" style="margin:4px 0 6px"><input type="checkbox" name="keep" checked>Görev sorumluları aynı kalsın <span class="muted">(işaretsizse sorumlular boş kopyalanır)</span></label>
    ${ap && curLeaf ? `<label class="chk" style="margin:0 0 10px"><input type="checkbox" name="link" checked>Eklenen ilk aşamayı mevcut planın son satırına bağla <span class="muted">(${esc(curLeaf.no || '')} ${esc(curLeaf.title)} bitince başlasın)</span></label>` : ''}
    <div id="wcp"></div>
    <div id="wcsel"></div>
    <div class="form-actions"><span class="sp"></span><button type="button" class="btn o" data-close>Vazgeç</button><button class="btn" type="submit" id="wcgo" disabled>${ap ? 'Sonuna Ekle' : 'Kopyala'}</button></div>`, 760);
  // satır seçimi: işareti kaldırılan satır (ve altındakiler) kopyalanmaz
  const off = new Set(); let lastSrc = '';
  const kidsOf = (R, id) => R.filter((r) => r.parent_id === id);
  const subtree = (R, id) => [id, ...kidsOf(R, id).flatMap((k) => subtree(R, k.id))];
  const drawSel = (R) => {
    const rows = []; const walk = (pid, pre, lvl) => R.filter((r) => (r.parent_id || null) === pid).sort((a, b) => a.sort - b.sort).forEach((r, i) => { const no = pre ? `${pre}.${i + 1}` : String(i + 1); rows.push({ r, no, lvl }); walk(r.id, no, lvl + 1); });
    walk(null, '', 0);
    const isOff = (r) => { for (let x = r; x; x = R.find((y) => y.id === x.parent_id)) if (off.has(x.id)) return true; return false; };
    const nOn = rows.filter(({ r }) => !isOff(r)).length;
    $('#wcsel', f).innerHTML = `<div class="wb-csh"><b>Kopyalanacak satırlar</b><span class="muted">${nOn} / ${rows.length} seçili · istemediklerinizin işaretini kaldırın</span><span class="sp"></span><a data-all="1">Tümünü seç</a><a data-all="0">Tümünü kaldır</a></div>
      <div class="wb-cpt">${rows.map(({ r, no, lvl }) => { const kid = kidsOf(R, r.id).length, dis = !off.has(r.id) && isOff(r); return `<label class="wb-cpr l${lvl}${isOff(r) ? ' off' : ''}${kid ? ' ph' : ''}"><input type="checkbox" data-cs="${r.id}" ${isOff(r) ? '' : 'checked'} ${dis ? 'disabled' : ''}><span class="no">${no}</span><span class="tt">${r.is_milestone ? '◆ ' : ''}${esc(r.title)}${kid ? ` <small class="muted">(${kid} alt satır)</small>` : ''}</span><span class="dt">${fD(r.start_date)} → ${fD(r.end_date)}</span></label>`; }).join('')}</div>`;
    $$('[data-cs]', f).forEach((c) => (c.onchange = () => { c.checked ? off.delete(c.dataset.cs) : off.add(c.dataset.cs); pv(); }));
    $$('[data-all]', f).forEach((a) => (a.onclick = () => { off.clear(); if (a.dataset.all === '0') R.filter((r) => !r.parent_id).forEach((r) => off.add(r.id)); pv(); }));
  };
  // iş günü takvimi açıksa: görevler kaynaktaki iş günü aralığı ve iş günü süresiyle yerleşir; hafta sonu/tatile düşmez
  const shiftW = (R, d0) => {
    const par = new Set(R.map((r) => r.parent_id).filter(Boolean)), a = R.map((r) => r.start_date).sort()[0];
    const snap = (d) => (!WC.on || isWork(d) ? d : wAdd(d, 1)), s0 = snap(d0), out = {};
    R.filter((r) => !par.has(r.id)).forEach((r) => {
      let s = wAdd(s0, wDiff(a, r.start_date)); if (!r.allow_holiday) s = snap(s);
      out[r.id] = { s, e: wAdd(s, wDiff(r.start_date, r.end_date, r.allow_holiday), r.allow_holiday) };
    });
    const fill = (r) => { if (out[r.id]) return out[r.id]; const k = R.filter((x) => x.parent_id === r.id).map(fill); return (out[r.id] = { s: k.map((x) => x.s).sort()[0], e: k.map((x) => x.e).sort().pop() }); };
    R.forEach(fill); return out;
  };
  const skipIds = (R) => { const s = new Set(); off.forEach((id) => subtree(R, id).forEach((x) => s.add(x))); return s; };
  const pv = () => {
    const s = f.src.value, d0 = f.start.value;
    if (s !== lastSrc) { off.clear(); lastSrc = s; }
    const sk = skipIds(P[s] || []), R = (P[s] || []).filter((r) => !sk.has(r.id));
    if (s) drawSel(P[s] || []); else $('#wcsel', f).innerHTML = '';
    $('#wcgo', f).disabled = !s || !d0 || !R.length;
    if (!s || !d0) { $('#wcp', f).innerHTML = ''; return; }
    if (!R.length) { $('#wcp', f).innerHTML = '<div class="kc rej">Kopyalanacak satır seçilmedi.</div>'; return; }
    const par = new Set(R.map((r) => r.parent_id).filter(Boolean)), L = R.filter((r) => !par.has(r.id));
    const a = R.map((r) => r.start_date).sort()[0], b = R.map((r) => r.end_date).sort().pop(), sh = dDiff(a, d0);
    const DW = shiftW(R, d0), n0 = Object.values(DW).map((x) => x.s).sort()[0], n1 = Object.values(DW).map((x) => x.e).sort().pop();
    const ph = R.filter((r) => !r.parent_id).length, ms = L.filter((r) => r.is_milestone).length;
    $('#wcp', f).innerHTML = `<div class="wb-cpv"><div><small>${ap ? 'Eklenecek' : 'Kopyalanacak'}</small><b>${ph} aşama · ${L.length} görev</b>${ms ? `<span>${ms} kilometre taşı</span>` : ''}</div>
      <div><small>Kaynaktaki plan</small><b>${fD(a)} → ${fD(b)}</b><span>${dDiff(a, b) + 1} gün</span></div>
      <div><small>${ap ? 'Eklenen bölüm' : 'Bu projedeki plan'}</small><b>${fD(n0)} → ${fD(n1)}</b><span>${WC.on ? `${wDiff(n0, n1) + 1} iş günü · hafta sonu ve tatiller atlanır` : sh === 0 ? 'tarihler aynı' : `${sh > 0 ? '+' : ''}${sh} gün kaydırılır`}</span></div></div>
      ${ap ? `<p class="muted" style="font-size:12px;margin:8px 0 0">Eklendikten sonra plan: ${fD([cur.map((r) => r.start_date).sort()[0], n0].sort()[0])} → ${fD([curEnd, n1].sort().pop())} · mevcut ${cur.length} satır değişmeyecek.${n0 <= curEnd ? ' <b style="color:#D97706">Başlangıç, mevcut planın bitişinden önce; iki bölüm üst üste binecek.</b>' : ''}</p>` : ''}
      ${w.status === 'planlama' ? '' : `<p class="muted" style="font-size:12px;margin:8px 0 0">Proje “Planlamada” durumunda olmadığı için ${ap ? 'eklenen satırların' : 'bu'} tarihler${ap ? 'i' : ''} ilk plan (baz) olarak kaydedilir.</p>`}`;
  };
  f.src.onchange = pv; f.start.oninput = pv; f.start.onchange = pv;
  f.onsubmit = async (e) => {
    e.preventDefault(); const b = $('#wcgo', f); b.disabled = true;
    const { data: n, error } = await sb.rpc('wbs_copy', { p_src: f.src.value, p_dst: w.id, p_start: f.start.value, p_keep_owner: f.keep.checked, p_skip: [...skipIds(P[f.src.value] || [])], p_append: ap, p_link_last: !!(ap && f.link?.checked), p_dates: WC.on ? (() => { const sk = skipIds(P[f.src.value] || []); return shiftW((P[f.src.value] || []).filter((r) => !sk.has(r.id)), f.start.value); })() : null });
    if (error) { b.disabled = false; return toast(trErr(error), true); }
    toast(ap ? `${n} WBS satırı planın sonuna eklendi; mevcut satırlar değişmedi.` : `${n} WBS satırı kopyalandı; proje tarihleri ve tamamlanma oranı WBS'ten hesaplandı.`); close(); reload();
  };
}
function wbsImport(w, tree, reload) {
  const { f, close } = modal(`${mHead('upload', "WBS'i Excel'den Aktar")}
    <p class="muted" style="margin-top:0;font-size:12.5px">Görev, Sorumlu, İlerleme, Başlangıç ve Bitiş sütunları olan bir .xlsx dosyası seçin (ör. Excel'in “Proje Zaman Çizelgesi” şablonu). Sorumlusu boş ve “1.”, “2.” gibi numarayla başlayan satırlar <b>aşama</b>, altındakiler <b>görev</b> olarak alınır.</p>
    <div class="fld"><input type="file" accept=".xlsx,.xlsm" id="wbf"></div>
    <div id="wbp"></div>
    <div class="form-actions"><span class="sp"></span><button type="button" class="btn o" data-close>Vazgeç</button><button class="btn" type="submit" id="wbgo" disabled>Aktar</button></div>`, 760);
  let plan = null;
  $('#wbf', f).onchange = async (e) => {
    const file = e.target.files[0]; if (!file) return;
    try {
      const sheets = await readXlsx(await file.arrayBuffer());
      const norm = (s) => String(s ?? '').toLocaleLowerCase('tr-TR').replace(/ı/g, 'i').replace(/\s+/g, ' ').trim();
      let sh, hi = -1, C = {};
      for (const s of sheets) {
        for (let i = 0; i < Math.min(s.rows.length, 30); i++) {
          const r = (s.rows[i] || []).map(norm);
          const fi = (re) => r.findIndex((c) => re.test(c));
          const t = fi(/^(task|görev|iş|faaliyet|aktivite)/), st = fi(/^(start|başla|başl)/), en = fi(/^(end|bitiş|finish)/);
          if (t >= 0 && st >= 0 && en >= 0) { sh = s; hi = i; C = { t, st, en, who: fi(/^(assigned|sorumlu)/), p: fi(/^(progress|ilerleme|tamamlan)/) }; break; }
        }
        if (sh) break;
      }
      if (!sh) throw new Error('Başlık satırı bulunamadı (Görev / Başlangıç / Bitiş sütunları gerekli).');
      const pp = S.profiles.map((p) => [norm(p.full_name), p.id]);
      const items = []; let cur = null; const seen = {}, dups = [];
      for (const raw of sh.rows.slice(hi + 1)) {
        const t = String(raw[C.t] ?? '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
        const sd = xlDate(raw[C.st]), ed2 = xlDate(raw[C.en]);
        if (!t || !sd || !ed2) continue;
        const who = C.who >= 0 ? String(raw[C.who] ?? '').trim() : '';
        let pv = C.p >= 0 ? Number(raw[C.p]) || 0 : 0; if (pv <= 1) pv *= 100; pv = Math.max(0, Math.min(100, Math.round(pv)));
        const s1 = isoD(sd), e1 = isoD(ed2) < s1 ? s1 : isoD(ed2);
        if (!who && /^\d+\s*[.)-]/.test(t)) { cur = { title: t.replace(/^\d+\s*[.)-]\s*/, ''), start_date: s1, end_date: e1, kids: [] }; items.push(cur); continue; }
        if (!cur) { cur = { title: 'Genel', start_date: s1, end_date: e1, kids: [] }; items.push(cur); }
        const k = norm(t); if (seen[k]) dups.push(t); seen[k] = 1;
        const pid = (pp.find(([n]) => n && n === norm(who)) || [])[1];
        cur.kids.push({ title: t, owner_id: pid || null, owner_text: pid ? null : who || null, start_date: s1, end_date: e1, progress: pv, is_milestone: /^canl[ıi]$/i.test(t) || /canlıya geçiş/i.test(t) });
      }
      if (!items.length) throw new Error('Aktarılacak satır bulunamadı.');
      plan = items;
      const nT = items.reduce((a, x) => a + x.kids.length, 0);
      $('#wbp', f).innerHTML = `<div class="alert ok" style="margin:6px 0">“${esc(sh.name)}” sayfasından <b>${items.length} aşama</b>, <b>${nT} görev</b> okundu · ${fD(items.map((x) => x.start_date).sort()[0])} → ${fD(items.flatMap((x) => [x.end_date, ...x.kids.map((k) => k.end_date)]).sort().pop())}</div>
        ${dups.length ? `<div class="alert" style="margin:6px 0"><b>${dups.length} tekrarlanan görev adı var:</b><br><small>${dups.map(esc).join('<br>')}</small><label class="chk" style="margin-top:6px"><input type="checkbox" id="wbdup" checked> Tekrarlananları atla</label></div>` : ''}
        ${tree.length ? `<div class="alert" style="margin:6px 0"><label class="chk"><input type="checkbox" id="wbrep"> Bu projedeki mevcut WBS (${tree.length} satır) silinsin ve yerine bu dosya gelsin</label><small>İşaretlemezseniz dosyadaki aşamalar mevcut WBS'in sonuna eklenir.</small></div>` : ''}
        <div class="wb-prev">${items.map((x, i) => `<div class="wph"><b>${i + 1}. ${esc(x.title)}</b><span>${x.kids.length} görev</span></div>${x.kids.slice(0, 4).map((k, j) => `<div><span>${i + 1}.${j + 1} ${esc(k.title)}</span><span>${esc(k.owner_id ? pname(k.owner_id) : k.owner_text || '—')} · ${fDs(k.start_date)}→${fDs(k.end_date)} · %${k.progress}</span></div>`).join('')}${x.kids.length > 4 ? `<div class="muted">… ${x.kids.length - 4} görev daha</div>` : ''}`).join('')}</div>`;
      $('#wbgo', f).disabled = false;
    } catch (err) { plan = null; $('#wbgo', f).disabled = true; $('#wbp', f).innerHTML = `<div class="alert">${esc(err.message)}</div>`; }
  };
  f.onsubmit = async (ev) => {
    ev.preventDefault(); if (!plan) return;
    const btn = $('#wbgo', f); btn.disabled = true; btn.textContent = 'Aktarılıyor…';
    try {
      if ($('#wbrep', f)?.checked) {
        if (!confirm(`Mevcut ${tree.length} WBS satırı ve tarih geçmişleri silinecek. Emin misiniz?`)) { btn.disabled = false; btn.textContent = 'Aktar'; return; }
        const { error } = await sb.from('wbs_items').delete().eq('work_item_id', w.id).is('parent_id', null); if (error) throw error;
      }
      const skip = !!$('#wbdup', f)?.checked, seen = {};
      const base = $('#wbrep', f)?.checked ? 0 : Math.max(0, ...tree.filter((x) => !x.parent_id).map((x) => x.sort));
      for (let i = 0; i < plan.length; i++) {
        const x = plan[i];
        const { data: ph, error } = await sb.from('wbs_items').insert({ work_item_id: w.id, title: x.title, start_date: x.start_date, end_date: x.end_date, sort: base + (i + 1) * 10 }).select('id').single();
        if (error) throw error;
        const kids = x.kids.filter((k) => { const n = k.title.toLocaleLowerCase('tr-TR'); if (skip && seen[n]) return false; seen[n] = 1; return true; })
          .map((k, j) => ({ ...k, work_item_id: w.id, parent_id: ph.id, sort: (j + 1) * 10 }));
        if (kids.length) { const { error: e2 } = await sb.from('wbs_items').insert(kids); if (e2) throw e2; }
      }
      toast('WBS aktarıldı; proje tarihleri ve tamamlanma oranı WBS\'ten hesaplandı.'); close(); reload();
    } catch (err) { toast(err.message, true); btn.disabled = false; btn.textContent = 'Aktar'; }
  };
}

// ---- WBS planlayıcı: bağımlılıklara göre tarihleri hesapla (FS/SS/FF + gün farkı)
// Kural: ardılın başlangıcı = öncül kısıtlarının en geçi (aynı gün başlar: Excel düzeni). Başlamış (%>0) ve
// “sabit tarih” görevler kaydırılmaz; kısıtı ihlal ediyorlarsa çakışma olarak bildirilir.
const DEP_T = { FS: 'Bitir → Başla', SS: 'Başla → Başla', FF: 'Bitir → Bitir' };
const depLbl = (d, no) => `${no}${d.dep_type === 'SS' ? '·BB' : d.dep_type === 'FF' ? '·BiBi' : ''}${d.lag_days ? (d.lag_days > 0 ? '+' : '') + d.lag_days + 'g' : ''}`;
function wbsSchedule(tree, deps, force = false) {
  const rw = (id) => !!by0[id]?.allow_holiday;
  const by = Object.fromEntries(tree.map((r) => [r.id, r])), by0 = by;
  const kids = {}; tree.forEach((r) => r.parent_id && (kids[r.parent_id] ||= []).push(r.id));
  const leafs = tree.filter((r) => !r.kids);
  const sub = {}; const subL = (id) => (sub[id] ||= kids[id] ? kids[id].flatMap(subL) : [id]);
  const cur = Object.fromEntries(leafs.map((r) => [r.id, { s: r.start_date, e: r.end_date }]));
  const span = (id) => { const L = subL(id).map((x) => cur[x]); return { s: L.map((x) => x.s).sort()[0], e: L.map((x) => x.e).sort().pop() }; };
  const s0 = Object.fromEntries(tree.map((r) => [r.id, span(r.id).s]));
  const preds = {}; deps.forEach((d) => (preds[d.succ_id] ||= []).push(d));
  const anc = (r) => { const a = []; let p = by[r.parent_id]; while (p) { a.push(p); p = by[p.parent_id]; } return a; };
  const reqOf = (id, dur) => (preds[id] || []).map((d) => {
    if (!by[d.pred_id] && !d.ext) return null;
    const P = by[d.pred_id] ? span(d.pred_id) : { s: d.ext.s, e: d.ext.e };
    if (!by[d.pred_id]) { const v = d.dep_type === 'SS' ? wAdd(P.s, d.lag_days) : d.dep_type === 'FF' ? wAdd(P.e, d.lag_days - dur, rw(id)) : wAdd(P.e, d.lag_days); return { v, why: d.ext.lbl }; }
    const v = d.dep_type === 'SS' ? wAdd(P.s, d.lag_days) : d.dep_type === 'FF' ? wAdd(P.e, d.lag_days - dur, rw(id)) : wAdd(P.e, d.lag_days);
    return { v, why: `${by[d.pred_id].no} ${by[d.pred_id].title}` };
  }).filter(Boolean);
  const need = (L) => {
    let best = null;
    const take = (x, off) => { const v = off ? wAdd(x.v, off) : x.v; if (!best || v > best.v) best = { v, why: x.why }; };
    reqOf(L.id, wDiff(cur[L.id].s, cur[L.id].e, rw(L.id))).forEach((x) => take(x, 0));
    anc(L).forEach((A) => { if (!preds[A.id]) return; const sp = span(A.id); reqOf(A.id, wDiff(sp.s, sp.e)).forEach((x) => take(x, wDiff(s0[A.id], L.start_date))); });
    if (best && !rw(L.id)) best.v = snapW(best.v);
    return best;
  };
  const movable = (L) => !L.fixed && (force || !(Number(L.progress) > 0));
  const why = {}; let loop = false, it = 0;
  for (; it < 400; it++) {
    let ch = false;
    for (const L of leafs) {
      if (!movable(L)) continue;
      const n = need(L); if (!n || n.v <= cur[L.id].s) continue; // yalnız ileri itilir: elle geciktirilen görev öncülüne geri çekilmez
      const d = wDiff(cur[L.id].s, cur[L.id].e, rw(L.id));
      cur[L.id] = { s: n.v, e: wAdd(n.v, d, rw(L.id)) }; why[L.id] = n.why; ch = true;
    }
    if (!ch) break;
  }
  if (it >= 400) loop = true;
  const changes = leafs.filter((L) => cur[L.id].s !== L.start_date || cur[L.id].e !== L.end_date)
    .map((L) => ({ id: L.id, no: L.no, title: L.title, s0: L.start_date, e0: L.end_date, s1: cur[L.id].s, e1: cur[L.id].e, why: why[L.id] }));
  const conflicts = leafs.filter((L) => !movable(L)).map((L) => { const n = need(L); return n && n.v > cur[L.id].s ? { id: L.id, no: L.no, title: L.title, req: n.v, why: n.why, s: cur[L.id].s, kind: L.fixed ? 'sabit tarih' : Number(L.progress) >= 100 ? '%100 bitmiş' : `başlamış (%${Math.round(L.progress)})` } : null; }).filter(Boolean);
  const ends = Object.values(cur).map((x) => x.e).sort();
  return { force, tree, deps, changes, conflicts, loop, end0: leafs.map((L) => L.end_date).sort().pop(), end1: ends.pop() };
}

function wbsPlanPreview(w, plan, reload) {
  const sh = plan.e1 !== plan.e0;
  const { f, close } = modal(`${mHead('clock', 'Bağımlılıklara Göre Tarih Güncellemesi')}
    ${plan.loop ? '<div class="alert">Bağımlılıklar bir döngü oluşturuyor; tarihler hesaplanamadı. Son eklenen bağımlılığı kontrol edin.</div>' : ''}
    <p style="margin-top:0">${plan.changes.length} görevin tarihi bağımlılıklara göre değişecek.${plan.end0 !== plan.end1 ? ` Proje bitişi <b>${fD(plan.end0)} → ${fD(plan.end1)}</b> <em class="${dDiff(plan.end0, plan.end1) > 0 ? 'late' : 'ok'}" style="font-style:normal;font-weight:700">(${dDiff(plan.end0, plan.end1) > 0 ? '+' : ''}${dDiff(plan.end0, plan.end1)} gün)</em>.` : ' Proje bitişi değişmiyor.'}</p>
    <div class="tw" style="max-height:340px;overflow:auto"><table class="wb-pt"><thead><tr><th>WBS</th><th>Görev</th><th>Şu an</th><th>Yeni</th><th>Fark</th><th>Sebep (öncül)</th></tr></thead><tbody>
    ${plan.changes.map((c) => { const d = dDiff(c.s0, c.s1); return `<tr><td>${c.no}</td><td>${esc(c.title)}</td><td>${fDs(c.s0)} → ${fDs(c.e0)}</td><td><b>${fDs(c.s1)} → ${fDs(c.e1)}</b></td><td class="${d > 0 ? 'late' : 'ok'}">${d > 0 ? '+' : ''}${d} gün</td><td class="muted">${esc(c.why || '')}</td></tr>`; }).join('')}
    </tbody></table></div>
    ${plan.conflicts.length ? `<div class="alert" style="margin-top:10px;display:block"><b>${plan.conflicts.length} çakışma</b> (başlamış veya bitmiş görev; kaydırılmadı):${plan.tree && !plan.force ? ` <button type="button" class="btn sm" id="wbForce" style="margin-left:8px">Çakışanları da kaydır</button>` : ''}<br><small>${plan.conflicts.map((c) => `${c.no} ${esc(c.title)} · ${c.kind}; en erken ${fD(c.req)} başlamalıydı (öncül: ${esc(c.why)})`).join('<br>')}</small></div>` : ''}
    <div class="form-actions"><span class="muted" style="font-size:12px">Her değişiklik görevin tarih geçmişine “Otomatik kaydırma” olarak yazılır.</span><span class="sp"></span><button type="button" class="btn o" data-close>Şimdi değil</button>${plan.changes.length && !plan.loop ? '<button class="btn" type="submit">Uygula</button>' : ''}</div>`, 860);
  $('#wbForce', f) && ($('#wbForce', f).onclick = () => { close(); wbsPlanPreview(w, wbsSchedule(plan.tree, plan.deps, true), reload); });
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const btn = $('button[type=submit]', f); btn.disabled = true;
    try {
      let n = 0;
      for (const c of plan.changes) {
        btn.textContent = `Uygulanıyor… ${++n}/${plan.changes.length}`;
        const { error } = await sb.from('wbs_items').update({ start_date: c.s1, end_date: c.e1, change_reason: `Otomatik kaydırma: bağımlılık (${c.why})`.slice(0, 300) }).eq('id', c.id);
        if (error) throw error;
      }
      toast(`${plan.changes.length} görevin tarihi güncellendi; proje tarihleri yeniden hesaplandı.`); close(); reload();
    } catch (e) { toast(e.message, true); btn.disabled = false; btn.textContent = 'Uygula'; }
  };
}

// bağımlılık okları (gantt): öncül bitişi/başlangıcı → ardıl başlangıcı/bitişi
function wbsArrows(vis, deps, X, DW, cfl) {
  const idx = Object.fromEntries(vis.map((r, i) => [r.id, i])), by = Object.fromEntries(vis.map((r) => [r.id, r]));
  const RH = 30, TOP = 50, P = [];
  let maxX = 0;
  deps.forEach((d) => {
    if (idx[d.pred_id] == null || idx[d.succ_id] == null) return;
    const a = by[d.pred_id], b = by[d.succ_id];
    const endX = (r) => (r.is_milestone && !r.kids ? X(r.end_date) : X(r.start_date) + Math.max(dDiff(r.start_date, r.end_date), 0.5) * DW);
    const x1 = d.dep_type === 'SS' ? X(a.start_date) : endX(a);
    const x2 = d.dep_type === 'FF' ? endX(b) : X(b.start_date);
    const y1 = TOP + idx[d.pred_id] * RH + RH / 2, y2 = TOP + idx[d.succ_id] * RH + RH / 2;
    const bad = (d.dep_type === 'FF' ? x2 < x1 : x2 < x1 - 0.5) || cfl.has(d.succ_id);
    const dir = d.dep_type === 'FF' ? -1 : 1, g = 7;
    const ym = y2 + (y2 > y1 ? -RH / 2 : RH / 2);
    const path = d.dep_type !== 'FF' && x2 - g >= x1 + g
      ? `M${x1} ${y1}H${x1 + g}V${y2}H${x2 - 1}`
      : `M${x1} ${y1}H${x1 + g}V${ym}H${x2 - g * dir}V${y2}H${x2 + (dir < 0 ? 1 : -1)}`;
    maxX = Math.max(maxX, x1 + g, x2 + g);
    P.push(`<path class="${bad ? 'bad' : ''}" d="${path}" marker-end="url(#${bad ? 'wbAhB' : 'wbAh'})"><title>${esc(`${a.no} → ${b.no} · ${DEP_T[d.dep_type]}${d.lag_days ? ` ${d.lag_days > 0 ? '+' : ''}${d.lag_days} gün` : ''}`)}</title></path>`);
  });
  if (!P.length) return '';
  return `<svg class="wb-arr" width="${maxX + 20}" height="${TOP + vis.length * RH}"><defs><marker id="wbAh" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L8 4L0 8z"/></marker><marker id="wbAhB" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L8 4L0 8z" class="bad"/></marker></defs>${P.join('')}</svg>`;
}

// kritik yol: geriye doğru hesap (en geç bitiş). Esneklik = proje bitişini kaydırmadan görevin kayabileceği gün.
function wbsCritical(tree, deps) {
  const leafs = tree.filter((r) => !r.kids); if (!leafs.length) return { fl: {}, crit: new Set(), E: null };
  const kids = {}; tree.forEach((r) => r.parent_id && (kids[r.parent_id] ||= []).push(r.id));
  const by = Object.fromEntries(tree.map((r) => [r.id, r]));
  const sub = {}; const subL = (id) => (sub[id] ||= kids[id] ? kids[id].flatMap(subL) : [id]);
  const B = leafs.map((r) => r.start_date).sort()[0], n = (iso) => dDiff(B, iso);
  const S = {}, F = {}; leafs.forEach((r) => { S[r.id] = n(r.start_date); F[r.id] = n(r.end_date); });
  const spS = (id) => Math.min(...subL(id).map((x) => S[x])), spF = (id) => Math.max(...subL(id).map((x) => F[x]));
  const E = Math.max(...Object.values(F));
  const LF = {}; leafs.forEach((r) => (LF[r.id] = E));
  const LS = (x) => LF[x] - (F[x] - S[x]);
  for (let it = 0; it < 300; it++) {
    let ch = false;
    const cap = (x, v) => { if (v < LF[x]) { LF[x] = v; ch = true; } };
    for (const d of deps) {
      if (!by[d.pred_id] || !by[d.succ_id]) continue;
      const sL = subL(d.succ_id), s0 = spS(d.succ_id), f0 = spF(d.succ_id);
      const lsS = Math.min(...sL.map((c) => LS(c) - (S[c] - s0)));   // ardılın en geç başlangıcı
      const lfS = Math.min(...sL.map((c) => LF[c] + (f0 - F[c])));   // ardılın en geç bitişi
      const pL = subL(d.pred_id), ps0 = spS(d.pred_id);
      if (d.dep_type === 'FS') pL.forEach((c) => cap(c, lsS - d.lag_days));
      else if (d.dep_type === 'FF') pL.forEach((c) => cap(c, lfS - d.lag_days));
      else pL.forEach((c) => cap(c, lsS - d.lag_days + (S[c] - ps0) + (F[c] - S[c])));
    }
    if (!ch) break;
  }
  const fl = {}, crit = new Set();
  leafs.forEach((r) => { fl[r.id] = LF[r.id] - F[r.id]; if (fl[r.id] <= 0 && Number(r.progress) < 100) crit.add(r.id); });
  tree.filter((r) => r.kids).forEach((r) => { const L = subL(r.id).filter((x) => Number(by[x].progress) < 100); fl[r.id] = L.length ? Math.min(...L.map((x) => fl[x])) : null; if (L.some((x) => crit.has(x))) crit.add(r.id); });
  return { fl, crit, E: addD(B, E) };
}
