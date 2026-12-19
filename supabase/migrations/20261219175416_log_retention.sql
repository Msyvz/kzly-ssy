-- İşlem geçmişi saklama süresi: 2 yıl. Daha eski kayıtlar her ayın 1'inde 04:00 (TR) silinir.
create or replace function app.purge_old_logs() returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  delete from public.audit_logs where changed_at < now() - interval '2 years';
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function app.purge_old_logs() from public, anon, authenticated;

select cron.unschedule('ssy-log-temizlik') where exists (select 1 from cron.job where jobname = 'ssy-log-temizlik');
select cron.schedule('ssy-log-temizlik', '0 1 1 * *', 'select app.purge_old_logs()');

-- Site erişim kontrolü (edge function site-kontrol): saatte bir (dakika 20)
select cron.unschedule('ssy-site-kontrol') where exists (select 1 from cron.job where jobname = 'ssy-site-kontrol');
select cron.schedule('ssy-site-kontrol', '20 * * * *', $c$
  select net.http_post(url := 'https://wjuzgxgezhzplmzbywtm.supabase.co/functions/v1/site-kontrol',
    headers := jsonb_build_object('Content-Type','application/json','x-cron-key',(select decrypted_secret from vault.decrypted_secrets where name='digest_cron_key')),
    body := '{}'::jsonb, timeout_milliseconds := 60000) $c$);
