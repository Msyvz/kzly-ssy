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
