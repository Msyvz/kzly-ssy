-- app_settings_email (Supabase migration 20261216084905)
create table if not exists public.app_settings (
  key text primary key, value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(), updated_by uuid references public.profiles(id) on delete set null);
alter table public.app_settings enable row level security;
drop policy if exists app_settings_read on public.app_settings;
create policy app_settings_read on public.app_settings for select to authenticated using (app.is_admin());
revoke all on public.app_settings from anon, authenticated;
grant select on public.app_settings to authenticated;
grant select on public.app_settings to service_role;

insert into public.app_settings(key, value) values ('email', jsonb_build_object(
  'mode', 'secili', 'recipients', jsonb_build_array('759d8c67-7bd4-43e2-90b1-4a8b945b8179'),
  'time', '07:30', 'days', 'hafta_ici', 'app_url', 'https://msyvz.github.io/kzly-ssy/',
  'smtp', jsonb_build_object('host','smtp.gmail.com','port',465,'user',null,'from_name','Kızılay Lojistik SSY')))
on conflict (key) do nothing;

create or replace function public.set_email_settings(p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v jsonb; t text; hh int; mm int; dw text;
begin
  if not app.is_admin() then raise exception 'Bu ayarı yalnızca yönetici değiştirebilir.'; end if;
  t := coalesce(p->>'time','07:30');
  if t !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception 'Saat SS:DD biçiminde olmalı (ör. 07:30).'; end if;
  if coalesce(p->>'mode','') not in ('herkes','secili','kapali') then raise exception 'Geçersiz alıcı seçimi.'; end if;
  if coalesce((p->'smtp'->>'port')::int, 0) not between 1 and 65535 then raise exception 'SMTP port geçersiz.'; end if;
  if coalesce(p->'smtp'->>'host','') !~ '^[A-Za-z0-9.-]+$' then raise exception 'SMTP sunucu adı geçersiz.'; end if;
  v := jsonb_build_object('mode', p->>'mode', 'recipients', coalesce(p->'recipients','[]'::jsonb), 'time', t,
    'days', case when p->>'days' = 'her_gun' then 'her_gun' else 'hafta_ici' end,
    'app_url', nullif(trim(coalesce(p->>'app_url','')),''),
    'smtp', jsonb_build_object('host', p->'smtp'->>'host', 'port', (p->'smtp'->>'port')::int,
      'user', nullif(trim(coalesce(p->'smtp'->>'user','')),''), 'from_name', nullif(trim(coalesce(p->'smtp'->>'from_name','')),'')));
  insert into public.app_settings(key, value, updated_at, updated_by) values ('email', v, now(), auth.uid())
    on conflict (key) do update set value = excluded.value, updated_at = now(), updated_by = auth.uid();
  hh := split_part(t, ':', 1)::int; mm := split_part(t, ':', 2)::int;
  dw := case when v->>'days' = 'her_gun' then '*' when hh < 3 then '0-4' else '1-5' end;
  perform cron.schedule('ssy-gunluk-ozet', format('%s %s * * %s', mm, (hh + 21) % 24, dw), $c$
    select net.http_post(url := 'https://wjuzgxgezhzplmzbywtm.supabase.co/functions/v1/daily-digest',
      headers := jsonb_build_object('Content-Type','application/json','x-cron-key',(select decrypted_secret from vault.decrypted_secrets where name='digest_cron_key')),
      body := '{}'::jsonb, timeout_milliseconds := 60000) $c$);
  return v;
end $$;
revoke all on function public.set_email_settings(jsonb) from public, anon;
grant execute on function public.set_email_settings(jsonb) to authenticated;

create or replace function public.set_smtp_password(p text) returns boolean language plpgsql security definer set search_path = '' as $$
declare sid uuid;
begin
  if not app.is_admin() then raise exception 'Bu ayarı yalnızca yönetici değiştirebilir.'; end if;
  if coalesce(trim(p),'') = '' then raise exception 'Şifre boş olamaz.'; end if;
  select id into sid from vault.secrets where name = 'smtp_password';
  if sid is null then perform vault.create_secret(regexp_replace(p,'\s','','g'), 'smtp_password', 'SMTP şifresi');
  else perform vault.update_secret(sid, regexp_replace(p,'\s','','g')); end if;
  return true;
end $$;
revoke all on function public.set_smtp_password(text) from public, anon;
grant execute on function public.set_smtp_password(text) to authenticated;

create or replace function public.smtp_password_set() returns boolean language sql stable security definer set search_path = '' as $$
  select app.is_admin() and exists (select 1 from vault.secrets where name = 'smtp_password') $$;
revoke all on function public.smtp_password_set() from public, anon;
grant execute on function public.smtp_password_set() to authenticated;

create or replace function public.email_config() returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce((select value from public.app_settings where key = 'email'), '{}'::jsonb)
    || jsonb_build_object('smtp_pass', (select decrypted_secret from vault.decrypted_secrets where name = 'smtp_password')) $$;
revoke all on function public.email_config() from public, anon, authenticated;
grant execute on function public.email_config() to service_role;

create or replace function public.digest_recipients() returns table(user_id uuid, email text, full_name text, digest jsonb)
language sql stable security definer set search_path = '' as $$
  with s as (select coalesce((select value from public.app_settings where key = 'email'), '{"mode":"herkes"}'::jsonb) v)
  select p.id, coalesce(u.email, p.email), p.full_name, app.digest_items(p.id)
  from public.profiles p join auth.users u on u.id = p.id, s
  where p.is_active and p.email_digest and coalesce(u.email, p.email) is not null
    and u.email not like '%@ssy-test.local'
    and (s.v->>'mode' = 'herkes' or (s.v->>'mode' = 'secili' and s.v->'recipients' ? p.id::text)) $$;
revoke all on function public.digest_recipients() from public, anon, authenticated;
grant execute on function public.digest_recipients() to service_role;
