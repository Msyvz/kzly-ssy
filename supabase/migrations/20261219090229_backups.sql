insert into storage.buckets (id, name, public, file_size_limit) values ('yedekler', 'yedekler', false, 52428800)
  on conflict (id) do update set public = false;
drop policy if exists yedekler_admin_read on storage.objects;
create policy yedekler_admin_read on storage.objects for select to authenticated using (bucket_id = 'yedekler' and app.is_admin());

create table if not exists public.backup_log (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  kind text not null check (kind in ('otomatik','elle')),
  status text not null check (status in ('ok','hata')),
  path text, size_bytes bigint, row_count bigint, tables jsonb, mailed boolean default false, error text,
  created_by uuid
);
alter table public.backup_log enable row level security;
drop policy if exists backup_log_admin on public.backup_log;
create policy backup_log_admin on public.backup_log for select to authenticated using (app.is_admin());
revoke all on public.backup_log from anon, authenticated;
grant select on public.backup_log to authenticated;
grant select, insert, update, delete on public.backup_log to service_role;

insert into public.app_settings(key, value) values ('backup', '{"mail": true, "keep": 12}'::jsonb) on conflict (key) do nothing;

create or replace function public.set_backup_settings(p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v jsonb;
begin
  if not app.is_admin() then raise exception 'Bu ayarı yalnızca yönetici değiştirebilir.'; end if;
  v := jsonb_build_object('mail', coalesce((p->>'mail')::boolean, true), 'keep', least(52, greatest(2, coalesce((p->>'keep')::int, 12))));
  insert into public.app_settings(key, value, updated_at, updated_by) values ('backup', v, now(), auth.uid())
    on conflict (key) do update set value = excluded.value, updated_at = now(), updated_by = auth.uid();
  return v;
end $$;
revoke all on function public.set_backup_settings(jsonb) from public, anon;
grant execute on function public.set_backup_settings(jsonb) to authenticated;

create or replace function public.backup_settings() returns jsonb language sql stable security definer set search_path = '' as $$
  select case when app.is_admin() or auth.role() = 'service_role' then (select value from public.app_settings where key = 'backup') end $$;
revoke all on function public.backup_settings() from public, anon;
grant execute on function public.backup_settings() to authenticated, service_role;

-- Pazar 03:00 (TR) = Pazar 00:00 UTC
select cron.schedule('ssy-haftalik-yedek', '0 0 * * 0', $c$
  select net.http_post(url := 'https://wjuzgxgezhzplmzbywtm.supabase.co/functions/v1/backup',
    headers := jsonb_build_object('Content-Type','application/json','x-cron-key',(select decrypted_secret from vault.decrypted_secrets where name='digest_cron_key')),
    body := '{}'::jsonb, timeout_milliseconds := 120000) $c$);
