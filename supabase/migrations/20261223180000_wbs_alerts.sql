-- WBS 3. aşama: günlük uyarılar (zil) + günlük e-posta özeti bölümü
-- Her görev/uyarı türü kişi başına bir kez bildirilir (app.wbs_notified ile); bildirimler proje bazında tek satırda toplanır.
create table if not exists app.wbs_notified (
  wbs_id uuid not null references public.wbs_items(id) on delete cascade,
  kind text not null,
  key text not null,
  user_id uuid not null references public.profiles(id) on delete cascade,
  at timestamptz not null default now(),
  primary key (wbs_id, kind, key, user_id)
);
create index if not exists wbs_notified_user on app.wbs_notified(user_id);
alter table app.wbs_notified enable row level security;
revoke all on app.wbs_notified from public, anon, authenticated;

-- aday uyarılar: başlaması gereken (%0), geciken, 7 gündür güncellenmeyen, 3 gün içinde kilometre taşı
create or replace function app.wbs_alert_rows(p_t date)
returns table(wbs_id uuid, work_item_id uuid, item_no int, ref_code text, ptitle text, title text, kind text, key text, user_id uuid, info text)
language sql stable security definer set search_path = '' as $$
  with L as (
    select w.*, i.item_no, i.ref_code, i.title as ptitle, i.owner_id as powner
    from public.wbs_items w join public.work_items i on i.id = w.work_item_id
    where not i.is_deleted and i.status not in ('planlama', 'tamamlandi', 'iptal')
      and not exists (select 1 from public.wbs_items k where k.parent_id = w.id)
  ), C as (
    select L.*, 'start'::text as kind, L.start_date::text as key, 'başlangıç ' || to_char(L.start_date, 'DD.MM') as info from L
      where L.progress = 0 and L.start_date <= p_t and L.end_date >= p_t and not L.is_milestone
    union all
    select L.*, 'late', L.end_date::text, 'bitiş ' || to_char(L.end_date, 'DD.MM') || ' · ' || (p_t - L.end_date) || ' gün gecikti · %' || round(L.progress) from L
      where L.progress < 100 and L.end_date < p_t
    union all
    select L.*, 'stale', to_char(p_t, 'IYYY-IW'), '%' || round(L.progress) || ' · ' || (p_t - (L.updated_at at time zone 'Europe/Istanbul')::date) || ' gündür güncellenmedi' from L
      where L.progress > 0 and L.progress < 100 and L.updated_at < now() - interval '7 days' and L.end_date >= p_t
    union all
    select L.*, 'ms', L.end_date::text, 'kilometre taşı ' || to_char(L.end_date, 'DD.MM') || case when L.end_date = p_t then ' (bugün)' else ' (' || (L.end_date - p_t) || ' gün kaldı)' end from L
      where L.is_milestone and L.progress < 100 and L.end_date between p_t and p_t + 3
  )
  select distinct C.id, C.work_item_id, C.item_no, C.ref_code, C.ptitle, C.title, C.kind, C.key, u.uid, C.info
  from C cross join lateral (values (C.owner_id), (C.powner)) as u(uid)
  join public.profiles p on p.id = u.uid and p.is_active
$$;

-- günlük çalıştırma: p_dry = true ise hiçbir şey göndermez, ne gönderileceğini döner
create or replace function app.wbs_alerts(p_dry boolean default true)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare t date := (now() at time zone 'Europe/Istanbul')::date; g record; out jsonb := '[]'::jsonb; lbl text;
begin
  for g in
    select a.user_id, a.work_item_id, a.item_no, a.ref_code, a.ptitle, a.kind, count(*) as n,
           string_agg(a.title || ' (' || a.info || ')', E'\n' order by a.title) as body,
           array_agg(a.wbs_id) as ids, array_agg(a.key) as keys
    from app.wbs_alert_rows(t) a
    where not exists (select 1 from app.wbs_notified x where x.wbs_id = a.wbs_id and x.kind = a.kind and x.key = a.key and x.user_id = a.user_id)
    group by 1, 2, 3, 4, 5, 6
  loop
    lbl := case g.kind when 'start' then 'başlaması gereken görev (%0)' when 'late' then 'geciken görev'
                       when 'stale' then 'görev 7 gündür güncellenmedi' else 'kilometre taşı yaklaşıyor' end;
    out := out || jsonb_build_object('user', g.user_id, 'proje', g.ref_code, 'tur', g.kind, 'adet', g.n, 'baslik', g.ref_code || ' · ' || g.n || ' ' || lbl, 'icerik', g.body);
    if not p_dry then
      perform app.notify(g.user_id, case when g.kind = 'late' then 'gecikme' else 'hatirlatma' end, 'WBS · ' || g.ref_code || ' · ' || g.n || ' ' || lbl, left(g.body, 1000),
                         '#/kayit/' || g.item_no, 'wbs:' || g.kind || ':' || g.work_item_id || ':' || t);
      insert into app.wbs_notified(wbs_id, kind, key, user_id)
        select u.i, g.kind, u.k, g.user_id from unnest(g.ids, g.keys) as u(i, k) on conflict do nothing;
    end if;
  end loop;
  return out;
end $$;
revoke execute on function app.wbs_alerts(boolean) from public, anon, authenticated;
revoke execute on function app.wbs_alert_rows(date) from public, anon, authenticated;

-- günlük e-posta özeti için WBS bölümü (sorumlu olduğu görevler + sorumlu olduğu projelerin görevleri)
create or replace function app.digest_wbs(p_user uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  with t as (select (now() at time zone 'Europe/Istanbul')::date as d)
  select coalesce(jsonb_agg(jsonb_build_object('t', i.ref_code || ' · ' || w.title,
      's', case when w.end_date < t.d then 'bitiş ' || to_char(w.end_date, 'DD.MM.YYYY') || ' · ' || (t.d - w.end_date) || ' gün gecikti · %' || round(w.progress)
                when w.is_milestone then 'kilometre taşı ' || to_char(w.end_date, 'DD.MM.YYYY')
                else 'başlangıç ' || to_char(w.start_date, 'DD.MM.YYYY') || ' · henüz başlamadı (%0)' end,
      'link', '#/kayit/' || i.item_no, 'late', w.end_date < t.d) order by w.end_date), '[]'::jsonb)
  from public.wbs_items w join public.work_items i on i.id = w.work_item_id cross join t
  where (w.owner_id = p_user or i.owner_id = p_user) and not i.is_deleted and i.status not in ('planlama', 'tamamlandi', 'iptal')
    and not exists (select 1 from public.wbs_items k where k.parent_id = w.id)
    and w.progress < 100
    and (w.end_date < t.d or (w.progress = 0 and w.start_date <= t.d and not w.is_milestone) or (w.is_milestone and w.end_date between t.d and t.d + 3))
$$;
revoke execute on function app.digest_wbs(uuid) from public, anon, authenticated;
