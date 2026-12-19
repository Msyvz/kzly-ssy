# Acil Durumda Geri Yükleme Kılavuzu — Kzly_SSY

Bu kılavuz, verilerde ciddi bir kayıp ya da bozulma olduğunda ne yapılacağını anlatır.
Önce aşağıdaki tablodan durumunuza uyan satırı bulun.

| Durum | Çözüm | Teknik bilgi gerekir mi? |
|---|---|---|
| Bir proje, görev ya da talep yanlışlıkla silindi | **Silinen Kayıtlar** ekranından “Geri Al” | Hayır |
| Bir kayıttaki alan yanlış değiştirildi | Kaydın **Tarihçe** sekmesinden eski değere bakıp elle düzeltin | Hayır |
| Çok sayıda kayıt bozuldu ya da silindi, veritabanı kullanılamıyor | Yedekten geri yükleme (aşağıda) | Evet, destekle yapılır |
| Uygulama sayfası açılmıyor (veriler sağlam) | GitHub → Msyvz/kzly-ssy → Settings → Pages: kaynak **main / docs** olmalı | Hayır |

## 1. Yedekler nerede?

- **Uygulamada:** Bildirimler → Veri Yedekleri. Son yedekler listelenir, “İndir” ile alınır.
- **E-postada:** Her pazar 03:00’te alınan yedek, yöneticilere e-posta eki olarak da gelir (`ssy-yedek-…json.gz`).
- Her yedek alındıktan sonra **otomatik doğrulanır**. Listede “✓ Doğrulandı” yazan yedekler açılıp geri yüklenebildiği test edilmiş yedeklerdir.
- Doğrulama başarısız olursa yöneticilere “⚠️ SSY veri yedeği doğrulanamadı” e-postası gider.

## 2. Yedekten geri yükleme — adımlar

1. **Durumu dondurun.** Kullanıcılara sisteme veri girmemelerini söyleyin. Geri yüklemeden sonra girilen veriler kaybolabilir.
2. **Doğru yedeği seçin.** Sorundan önceki en son “✓ Doğrulandı” yedeğini indirin. Dosyayı silmeyin ve değiştirmeyin.
3. **Şimdiki hâlin de yedeğini alın.** “Şimdi Yedek Al” ile mevcut durumu saklayın, gerekirse geri dönebilmek için.
4. **Geri yüklemeyi yaptırın.** Bu adım veritabanında toplu işlem gerektirir.
   - Claude Code’a şunu yazın: *“Kzly_SSY için şu yedek dosyasından geri yükleme yap: [dosya]. Önce hangi tabloların etkileneceğini göster, onayımı al.”*
   - Ya da teknik destek veren kişiye bu kılavuzu ve yedek dosyasını verin.
   - Yedek dosyası her tablonun tüm kayıtlarını JSON olarak içerir. Kayıt numaraları ve bağlantılar (ID’ler) olduğu gibi korunur.
5. **Kontrol edin.** Geri yüklemeden sonra kontrol edin:
   - Ana sayfadaki sayılar,
   - birkaç önemli proje,
   - Maliyetler ve IT Fatura ekranları.
   Sonra kullanıcılara haber verin.

## 3. Yedekte olmayanlar

- **Kullanıcı şifreleri:** Kullanıcılar “Şifremi unuttum” ile yeni şifre belirler.
- **E-posta (SMTP) şifresi ve gizli anahtarlar:** Supabase panelinden yeniden girilir.
- **Doküman dosyalarının kendisi:** Yedekte yalnızca dosyaların listesi vardır. Dosyalar Supabase’deki “belgeler” deposunda ayrıca durur.

## 4. Önleyici kontroller (ayda bir, 5 dakika)

- [ ] Veri Yedekleri listesinde son yedek bu hafta mı, “✓ Doğrulandı” mı?
- [ ] Silinen Kayıtlar ekranında yanlışlıkla silinmiş bir kayıt var mı?
- [ ] Site erişim kontrolünden uyarı e-postası geldi mi?
