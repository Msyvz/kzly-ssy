-- weekly_report(): "alt işin bitiş tarihi geçti" sarı kuralı ve 'no' (item_no) alanı eklendi.
-- Fonksiyonun son hali 20261219144715_weekly_status_report.sql içindedir (create or replace ile aynı tanım).

-- Zamanlayıcı: saatte bir çalışır; fonksiyon yalnız ayarlanan gün/saatte ve haftada bir kez gönderir.
select cron.schedule('ssy-haftalik-rapor', '5 * * * *', $c$
  select net.http_post(url := 'https://wjuzgxgezhzplmzbywtm.supabase.co/functions/v1/weekly-report',
    headers := jsonb_build_object('Content-Type','application/json','x-cron-key',(select decrypted_secret from vault.decrypted_secrets where name='digest_cron_key')),
    body := '{}'::jsonb, timeout_milliseconds := 120000) $c$);
