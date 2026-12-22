-- WBS uyarıları canlı: günlük e-posta özetine WBS bölümü (app.digest_items içine, sözleşmelerden önce) + her iş günü 07:25 (TR) zil bildirimleri
-- digest_items, pg_get_functiondef ile okunup "-- sözleşmeler" satırından önce WBS bölümü eklenerek yeniden oluşturuldu.
select cron.schedule('ssy-wbs-uyari', '25 4 * * 1-5', 'select app.wbs_alerts(false)');
