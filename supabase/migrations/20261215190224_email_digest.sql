-- email_digest (Supabase migration 20261215190224)
alter table public.profiles add column if not exists email_digest boolean not null default true;

create table if not exists public.email_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete cascade,
  sent_on date not null default ((now() at time zone 'Europe/Istanbul')::date),
  sent_at timestamptz not null default now(),
  kind text not null default 'ozet',
  item_count int not null default 0,
  status text not null,
  error text
);
create index if not exists email_log_user_idx on public.email_log(user_id, sent_on);
alter table public.email_log enable row level security;
create policy email_log_read on public.email_log for select to authenticated using (user_id = auth.uid() or app.is_admin());

-- bir kullanıcının günlük özeti
create or replace function app.digest_items(p_user uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  t date := (now() at time zone 'Europe/Istanbul')::date;
  mgr boolean; sec jsonb := '[]'::jsonb; r record; rows jsonb; e date; n int; notice date; dl int; what text;
begin
  select role in ('admin','manager') into mgr from public.profiles where id = p_user and is_active;
  if mgr is null then return jsonb_build_object('sections','[]'::jsonb,'count',0); end if;

  -- onay bekleyenler
  select coalesce(jsonb_agg(jsonb_build_object('t', a.title, 's', concat_ws(' · ', w.ref_code, w.title, case when a.due_date is not null then 'son tarih ' || to_char(a.due_date,'DD.MM.YYYY') end), 'link', case when w.item_no is not null then '#/kayit/' || w.item_no else '#/aksiyonlar' end, 'late', a.due_date < t) order by a.due_date nulls last), '[]')
    into rows from public.actions a left join public.work_items w on w.id = a.work_item_id
    where a.assignee_id = p_user and a.status = 'acik' and a.action_type = 'onay';
  if jsonb_array_length(rows) > 0 then sec := sec || jsonb_build_array(jsonb_build_object('k','onay','title','Onayınızı bekleyenler','rows',rows)); end if;

  -- aksiyonlar: gecikmiş, bugün, yarın
  select coalesce(jsonb_agg(jsonb_build_object('t', a.title, 's', concat_ws(' · ', w.ref_code,
      case when a.due_date < t then (t - a.due_date) || ' gün gecikti' when a.due_date = t then 'bugün son gün' else 'yarın son gün' end, to_char(a.due_date,'DD.MM.YYYY')),
      'link', case when w.item_no is not null then '#/kayit/' || w.item_no else '#/aksiyonlar' end, 'late', a.due_date < t) order by a.due_date), '[]')
    into rows from public.actions a left join public.work_items w on w.id = a.work_item_id
    where a.assignee_id = p_user and a.status = 'acik' and a.action_type <> 'onay' and a.due_date <= t + 1;
  if jsonb_array_length(rows) > 0 then sec := sec || jsonb_build_array(jsonb_build_object('k','aksiyon','title','Aksiyonlarınız (geciken, bugün ve yarın)','rows',rows)); end if;

  -- sorumlu olduğu kayıtlar: bitişi geçmiş veya 3 gün içinde
  select coalesce(jsonb_agg(jsonb_build_object('t', w.ref_code || ' · ' || w.title, 's',
      case when w.due_date < t then 'bitiş ' || to_char(w.due_date,'DD.MM.YYYY') || ' (' || (t - w.due_date) || ' gün geçti)' when w.due_date = t then 'bitiş bugün' else 'bitişe ' || (w.due_date - t) || ' gün · ' || to_char(w.due_date,'DD.MM.YYYY') end,
      'link', '#/kayit/' || w.item_no, 'late', w.due_date < t) order by w.due_date), '[]')
    into rows from public.work_items w
    where w.owner_id = p_user and not w.is_deleted and w.status not in ('tamamlandi','iptal') and w.due_date <= t + 3;
  if jsonb_array_length(rows) > 0 then sec := sec || jsonb_build_array(jsonb_build_object('k','kayit','title','Bitişi yaklaşan veya geçen kayıtlarınız','rows',rows)); end if;

  -- sözleşmeler (uygulamadaki kuralın aynısı: 30 gün ve altı)
  rows := '[]'::jsonb;
  for r in select * from public.contracts c where c.status = 'aktif' and c.end_date is not null
             and (mgr or coalesce(c.owner_id, c.created_by) = p_user) order by c.end_date loop
    e := r.end_date; n := 0;
    if r.auto_renew then while e < t and n < 200 loop e := (e + make_interval(months => coalesce(r.renewal_months,12)))::date; n := n + 1; end loop; end if;
    continue when e < t;
    notice := case when r.notice_days is not null then e - r.notice_days end;
    if notice is not null and notice >= t then dl := notice - t; what := case when r.auto_renew then 'fesih bildirimi son gün ' else 'yenileme kararı son gün ' end || to_char(notice,'DD.MM.YYYY');
    else dl := e - t; what := case when r.auto_renew then 'dönem sonu ' || to_char(e,'DD.MM.YYYY') || ', bildirim süresi geçti, yenilenecek' else 'bitiş ' || to_char(e,'DD.MM.YYYY') end; end if;
    continue when dl > 30;
    rows := rows || jsonb_build_array(jsonb_build_object('t', r.title || ' — ' || dl || ' gün kaldı', 's', what, 'link', '#/sozlesmeler', 'late', dl <= 7));
  end loop;
  if jsonb_array_length(rows) > 0 then sec := sec || jsonb_build_array(jsonb_build_object('k','sozlesme','title','Süresi yaklaşan sözleşmeler','rows',rows)); end if;

  return jsonb_build_object('sections', sec, 'count', (select coalesce(sum(jsonb_array_length(x->'rows')),0) from jsonb_array_elements(sec) x));
end $$;
revoke all on function app.digest_items(uuid) from public, anon, authenticated;
grant execute on function app.digest_items(uuid) to service_role;

-- giriş yapmış kullanıcı kendi özetini önizler
create or replace function public.my_digest() returns jsonb language sql stable security definer set search_path = '' as $$
  select app.digest_items(auth.uid()) $$;
revoke all on function public.my_digest() from public, anon;
grant execute on function public.my_digest() to authenticated;

-- edge function için: gönderilecek kişiler (yalnızca service_role)
create or replace function public.digest_recipients() returns table(user_id uuid, email text, full_name text, digest jsonb)
language sql stable security definer set search_path = '' as $$
  select p.id, coalesce(u.email, p.email), p.full_name, app.digest_items(p.id)
  from public.profiles p join auth.users u on u.id = p.id
  where p.is_active and p.email_digest and coalesce(u.email, p.email) is not null
    and u.email not like '%@ssy-test.local' $$;
revoke all on function public.digest_recipients() from public, anon, authenticated;
grant execute on function public.digest_recipients() to service_role;

-- zamanlayıcı anahtarı (vault) ve kontrolü
do $$ begin
  if not exists (select 1 from vault.secrets where name = 'digest_cron_key') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(24), 'hex'), 'digest_cron_key', 'günlük e-posta özeti zamanlayıcı anahtarı');
  end if; end $$;
create or replace function public.digest_key_ok(k text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from vault.decrypted_secrets where name = 'digest_cron_key' and decrypted_secret = k) $$;
revoke all on function public.digest_key_ok(text) from public, anon, authenticated;
grant execute on function public.digest_key_ok(text) to service_role;
