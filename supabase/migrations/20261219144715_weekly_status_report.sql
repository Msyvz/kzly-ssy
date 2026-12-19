-- Haftalık paydaş durum raporu
create table if not exists public.weekly_status (
  id uuid primary key default gen_random_uuid(),
  work_item_id uuid not null references public.work_items(id) on delete cascade,
  week_start date not null,
  rag text not null check (rag in ('yesil','sari','kirmizi')),
  auto_rag text check (auto_rag in ('yesil','sari','kirmizi')),
  summary text,
  done_text text,
  next_text text,
  issues_text text,
  progress int check (progress between 0 and 100),
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  updated_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (work_item_id, week_start),
  constraint week_is_monday check (extract(isodow from week_start) = 1)
);
create index if not exists weekly_status_week_idx on public.weekly_status(week_start);

alter table public.weekly_status enable row level security;
create policy weekly_status_read on public.weekly_status for select to authenticated using ((select app.is_active()));
create policy weekly_status_ins on public.weekly_status for insert to authenticated
  with check ((select app.is_active()) and (app.can_edit_item(work_item_id) or (select app.is_manager())));
create policy weekly_status_upd on public.weekly_status for update to authenticated
  using ((select app.is_active()) and (app.can_edit_item(work_item_id) or (select app.is_manager())))
  with check ((select app.is_active()) and (app.can_edit_item(work_item_id) or (select app.is_manager())));
create policy weekly_status_del on public.weekly_status for delete to authenticated using ((select app.is_manager()));
grant select, insert, update, delete on public.weekly_status to authenticated;

create or replace function app.weekly_status_rules() returns trigger language plpgsql set search_path = '' as $$
begin
  new.week_start := date_trunc('week', new.week_start)::date;
  new.updated_by := coalesce(auth.uid(), new.updated_by);
  if tg_op = 'INSERT' then new.created_by := coalesce(auth.uid(), new.created_by); end if;
  if tg_op = 'UPDATE' then new.created_by := old.created_by; new.created_at := old.created_at; end if;
  return new;
end $$;
create trigger weekly_rules before insert or update on public.weekly_status for each row execute function app.weekly_status_rules();
create trigger touch before update on public.weekly_status for each row execute function app.touch();
create trigger audit after insert or update or delete on public.weekly_status for each row execute function app.audit();

-- Ayarlar (gönderim günü/saati, alıcılar)
insert into public.app_settings(key, value) values
  ('weekly_report', '{"enabled":false,"day":5,"hour":16,"recipients":[],"extra_emails":[]}'::jsonb)
on conflict (key) do nothing;
create policy app_settings_weekly_read on public.app_settings for select to authenticated
  using (key = 'weekly_report' and (select app.is_manager()));

create or replace function public.set_weekly_settings(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v jsonb := '{}'::jsonb; e text; ids jsonb := '[]'::jsonb; mails jsonb := '[]'::jsonb; x text;
begin
  if not app.is_manager() then raise exception 'Haftalık rapor ayarlarını yalnızca yönetici değiştirebilir.'; end if;
  if p ? 'enabled' then v := v || jsonb_build_object('enabled', coalesce((p->>'enabled')::boolean, false)); end if;
  if p ? 'day' then
    if (p->>'day')::int not between 1 and 7 then raise exception 'Gün 1–7 arasında olmalı.'; end if;
    v := v || jsonb_build_object('day', (p->>'day')::int);
  end if;
  if p ? 'hour' then
    if (p->>'hour')::int not between 0 and 23 then raise exception 'Saat 0–23 arasında olmalı.'; end if;
    v := v || jsonb_build_object('hour', (p->>'hour')::int);
  end if;
  if p ? 'recipients' then
    for x in select jsonb_array_elements_text(p->'recipients') loop
      if exists (select 1 from public.profiles where id = x::uuid) then ids := ids || to_jsonb(x); end if;
    end loop;
    v := v || jsonb_build_object('recipients', ids);
  end if;
  if p ? 'extra_emails' then
    for e in select lower(trim(jsonb_array_elements_text(p->'extra_emails'))) loop
      if e = '' then continue; end if;
      if e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Geçersiz e-posta adresi: %', e; end if;
      if not mails ? e then mails := mails || to_jsonb(e); end if;
    end loop;
    if jsonb_array_length(mails) > 30 then raise exception 'En fazla 30 ek adres girilebilir.'; end if;
    v := v || jsonb_build_object('extra_emails', mails);
  end if;
  insert into public.app_settings(key, value, updated_at, updated_by) values ('weekly_report', v, now(), auth.uid())
    on conflict (key) do update set value = public.app_settings.value || excluded.value, updated_at = now(), updated_by = auth.uid();
  return (select value from public.app_settings where key = 'weekly_report');
end $$;
revoke all on function public.set_weekly_settings(jsonb) from public, anon;
grant execute on function public.set_weekly_settings(jsonb) to authenticated;

-- Rapor verisi: üst düzey projeler, otomatik RAG ve gerekçeleri
create or replace function public.weekly_report(p_week date default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  ws date := date_trunc('week', coalesce(p_week, (now() at time zone 'Europe/Istanbul')::date))::date;
  we date := ws + 6;
  td date := (now() at time zone 'Europe/Istanbul')::date;
  rd date;
  res jsonb;
begin
  if not (coalesce(auth.role(), '') = 'service_role' or app.is_active()) then raise exception 'yetkisiz'; end if;
  rd := least(we, td);
  with pr as (
    select w.* from public.work_items w
    where w.item_type = 'proje' and w.parent_id is null and not w.is_deleted and w.status <> 'iptal'
      and coalesce(w.start_date, (w.created_at at time zone 'Europe/Istanbul')::date) <= we
      and (w.status <> 'tamamlandi' or (w.completed_at at time zone 'Europe/Istanbul')::date >= ws)
  ),
  ch as (  -- alt kayıtlar (1 ve 2. seviye)
    select pr.id pid, c.* from pr join public.work_items c on not c.is_deleted and c.status <> 'iptal'
      and (c.parent_id = pr.id or c.parent_id in (select id from public.work_items where parent_id = pr.id))
  ),
  ac as (
    select pr.id pid, a.* from pr join public.actions a on a.status <> 'iptal'
      and (a.work_item_id = pr.id or a.work_item_id in (select id from ch where ch.pid = pr.id))
  ),
  rk as (
    select pr.id pid, r.* from pr join public.risks r on r.status in ('acik','izleniyor','gerceklesti')
      and (r.work_item_id = pr.id or r.work_item_id in (select id from ch where ch.pid = pr.id))
  ),
  m as (
    select pr.id,
      (select count(*) from ch where ch.pid = pr.id) ch_n,
      (select count(*) from ch where ch.pid = pr.id and ch.status = 'tamamlandi') ch_done,
      (select count(*) from ac where ac.pid = pr.id) a_n,
      (select count(*) from ac where ac.pid = pr.id and ac.status = 'tamamlandi') a_done,
      (select count(*) from ac where ac.pid = pr.id and ac.status = 'acik') a_open,
      (select count(*) from ac where ac.pid = pr.id and ac.status = 'acik' and ac.due_date < rd) a_late,
      (select count(*) from ac where ac.pid = pr.id and ac.status = 'tamamlandi'
         and (ac.completed_at at time zone 'Europe/Istanbul')::date between ws and we) a_closed_w,
      (select count(*) from ac where ac.pid = pr.id and ac.close_status = 'onay_bekliyor') a_wait,
      (select count(*) from rk where rk.pid = pr.id) r_open,
      (select count(*) from rk where rk.pid = pr.id and rk.score >= 15) r_crit,
      (select count(*) from rk where rk.pid = pr.id and rk.score between 10 and 14) r_high,
      (select count(*) from ch where ch.pid = pr.id and ch.is_blocked and ch.status <> 'tamamlandi') ch_blocked,
      (select count(*) from ch where ch.pid = pr.id and ch.status <> 'tamamlandi' and ch.due_date < rd) ch_late
    from pr
  ),
  calc as (
    select pr.*, m.ch_n, m.ch_done, m.a_n, m.a_done, m.a_open, m.a_late, m.a_closed_w, m.a_wait, m.r_open, m.r_crit, m.r_high, m.ch_blocked, m.ch_late,
      case when pr.status = 'tamamlandi' then 100
           when m.ch_n > 0 then round(100.0 * m.ch_done / m.ch_n)::int
           when m.a_n > 0 then round(100.0 * m.a_done / m.a_n)::int end prog
    from pr join m on m.id = pr.id
  ),
  rs as (
    select c.*, array_remove(array[
        case when c.status <> 'tamamlandi' and c.is_blocked then 'Proje blokajda' || coalesce(': ' || nullif(c.blocker_note, ''), '') end,
        case when c.status <> 'tamamlandi' and c.due_date < rd then 'Bitiş tarihi geçti (' || to_char(c.due_date, 'DD.MM.YYYY') || ')' end,
        case when c.r_crit > 0 then c.r_crit || ' kritik risk' end,
        case when c.a_late >= 3 then c.a_late || ' geciken aksiyon' end
      ], null) red,
      array_remove(array[
        case when c.status <> 'tamamlandi' and c.due_date between rd and rd + 14 and coalesce(c.prog, 0) < 80
          then 'Bitişe ' || (c.due_date - rd) || ' gün var, ilerleme %' || coalesce(c.prog, 0) end,
        case when c.a_late between 1 and 2 then c.a_late || ' geciken aksiyon' end,
        case when c.r_high > 0 then c.r_high || ' yüksek risk' end,
        case when c.ch_blocked > 0 then c.ch_blocked || ' alt iş blokajda' end,
        case when c.ch_late > 0 then c.ch_late || ' alt işin bitiş tarihi geçti' end,
        case when c.status <> 'tamamlandi' and c.waiting_on <> 'yok' then 'Bekleniyor: ' ||
          case c.waiting_on when 'biz' then 'ekibimiz' when 'tedarikci' then 'tedarikçi' when 'musteri' then 'iş birimi' when 'onay' then 'onay' else c.waiting_on end
          || coalesce(' (' || nullif(c.waiting_party, '') || ')', '') end
      ], null) yel
    from calc c
  )
  select jsonb_build_object(
    'week_start', ws, 'week_end', we, 'ref_date', rd, 'generated_at', now(),
    'projects', coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'no', r.item_no, 'code', r.ref_code, 'title', r.title, 'status', r.status, 'priority', r.priority,
      'owner_id', r.owner_id, 'owner', (select full_name from public.profiles where id = r.owner_id),
      'start', coalesce(r.start_date, (r.created_at at time zone 'Europe/Istanbul')::date), 'due', r.due_date,
      'completed_at', r.completed_at, 'next_action', r.next_action, 'next_action_date', r.next_action_date,
      'progress', r.prog,
      'auto_rag', case when r.status = 'tamamlandi' then 'yesil' when cardinality(r.red) > 0 then 'kirmizi' when cardinality(r.yel) > 0 then 'sari' else 'yesil' end,
      'reasons', to_jsonb(r.red || r.yel),
      'n', jsonb_build_object('children', r.ch_n, 'children_done', r.ch_done, 'acts', r.a_n, 'acts_open', r.a_open,
            'acts_late', r.a_late, 'acts_closed_week', r.a_closed_w, 'acts_wait', r.a_wait,
            'children_late', r.ch_late, 'risks_open', r.r_open, 'risks_crit', r.r_crit, 'risks_high', r.r_high),
      'closed_week', coalesce((select jsonb_agg(x.t order by x.d) from (
          select ac.title t, ac.completed_at d from ac where ac.pid = r.id and ac.status = 'tamamlandi'
            and (ac.completed_at at time zone 'Europe/Istanbul')::date between ws and we
          union all
          select ch.title, ch.completed_at from ch where ch.pid = r.id and ch.status = 'tamamlandi'
            and (ch.completed_at at time zone 'Europe/Istanbul')::date between ws and we
          order by 2 limit 8) x), '[]'::jsonb),
      'upcoming', coalesce((select jsonb_agg(jsonb_build_object('t', x.title, 'd', x.due_date) order by x.due_date) from (
          select ac.title, ac.due_date from ac where ac.pid = r.id and ac.status = 'acik' and ac.due_date between rd and we + 7
          order by ac.due_date limit 6) x), '[]'::jsonb),
      'manual', (select to_jsonb(s) - 'created_by' - 'created_at' from public.weekly_status s where s.work_item_id = r.id and s.week_start = ws),
      'manual_by', (select p.full_name from public.weekly_status s join public.profiles p on p.id = s.updated_by where s.work_item_id = r.id and s.week_start = ws),
      'prev_rag', (select s.rag from public.weekly_status s where s.work_item_id = r.id and s.week_start = ws - 7)
    ) order by case r.status when 'tamamlandi' then 2 else 1 end, r.ref_code), '[]'::jsonb)
  ) into res from rs r;
  return res;
end $$;
revoke all on function public.weekly_report(date) from public, anon;
grant execute on function public.weekly_report(date) to authenticated, service_role;

-- E-posta alıcıları (yalnızca sunucu)
create or replace function public.weekly_recipients() returns table(user_id uuid, email text, full_name text)
language sql stable security definer set search_path = '' as $$
  with s as (select coalesce((select value from public.app_settings where key = 'weekly_report'), '{}'::jsonb) v)
  select p.id, coalesce(u.email, p.email), p.full_name
  from public.profiles p join auth.users u on u.id = p.id, s
  where p.is_active and coalesce(u.email, p.email) is not null and u.email not like '%@ssy-test.local'
    and case when jsonb_array_length(coalesce(s.v->'recipients', '[]')) > 0 then s.v->'recipients' ? p.id::text
             else p.role in ('admin','manager') end
  union
  select null, e, null from s, jsonb_array_elements_text(coalesce(s.v->'extra_emails', '[]')) e
  where e not like '%@ssy-test.local'
$$;
revoke all on function public.weekly_recipients() from public, anon, authenticated;
grant execute on function public.weekly_recipients() to service_role;
