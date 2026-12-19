# Kzly_SSY · Sistem ve Süreç Yönetimi

Kızılay Lojistik için proje, talep, aksiyon, tedarikçi, sistem/lisans, cihaz, ürün kataloğu ve maliyet (masraf yeri / PYI) takip uygulaması.

## Kullanım

Uygulama tek bir HTML dosyasıdır: `docs/index.html`. GitHub Pages bu dosyayı yayınlar; ayrıca dosya indirilip Chrome'da da açılabilir.
Veriler Supabase'de (proje: Kzly_SSY) tutulur; erişim satır düzeyi güvenlik (RLS) kurallarıyla korunur.

## Klasörler

| Klasör | İçerik |
|---|---|
| `src/` | Uygulama kaynak kodu (`app.js`, `style.css`, `index.html`) |
| `docs/index.html` | Derlenmiş, yayına hazır tek dosya (GitHub Pages buradan yayınlar) |
| `sql/` | Veritabanı değişikliklerinin kayıtları |
| `supabase/functions/` | Sunucu fonksiyonları (`kur-getir`: TCMB kuru, `kisi-ekle`: kişi tanımlama) |

## Derleme

```bash
npm install
node build.mjs
cp dist/Kzly_SSY.html docs/index.html
```

## Veritabanı değişiklikleri

`supabase/migrations/` klasörü, Supabase'de (Kzly_SSY) uygulanmış tüm veritabanı değişikliklerini sırasıyla içerir
(dosya adı: `<tarih-saat>_<ad>.sql`). Yeni bir boş Supabase projesine bu dosyalar sırayla çalıştırılarak aynı yapı kurulabilir.
`sql/` klasöründeki eski dosyalar ilk sürümlerden kalmadır; güncel ve eksiksiz liste `supabase/migrations/` klasörüdür.
Şifreler ve gizli anahtarlar bu dosyalarda yer almaz (Supabase Vault ve Edge Function sırlarında tutulur).

## Veri yedekleri

- Her pazar 03:00'te (TR) `backup` Edge Function'ı tüm tabloları JSON olarak yedekler, gzip'ler ve Supabase'deki özel
  `yedekler` deposuna koyar. Ayara göre yedek, yöneticilere e-posta eki olarak da gönderilir.
- Uygulamada **Bildirimler → Veri Yedekleri** (yalnız yönetici): yedek listesi, indirme, "Şimdi Yedek Al", e-posta ve saklama sayısı ayarı.
- Yedekte kullanıcı şifreleri ve gizli anahtarlar yoktur; doküman dosyalarının kendisi değil listesi yer alır.
