-- WBS 4. aşama: projeler arası bağımlılık
-- Öncül başka projede olabilir; bağımlılık ardılın projesine kaydedilir (yetki: ardıl projeyi düzenleyebilen).
create or replace function app.wbs_dep_rules() returns trigger
language plpgsql security definer set search_path = '' as $$
declare wp uuid; ws uuid;
begin
  select work_item_id into wp from public.wbs_items where id = new.pred_id;
  select work_item_id into ws from public.wbs_items where id = new.succ_id;
  if wp is null or ws is null then raise exception 'WBS satırı bulunamadı'; end if;
  if wp <> ws and not app.can_see_item(wp) and not app.is_full() then raise exception 'Öncül projeyi görme yetkiniz yok'; end if;
  new.work_item_id := ws;
  if wp = ws and (exists (with recursive up(id) as (select parent_id from public.wbs_items where id = new.succ_id
                                       union all select w.parent_id from public.wbs_items w join up on w.id = up.id where up.id is not null)
             select 1 from up where id = new.pred_id)
     or exists (with recursive up(id) as (select parent_id from public.wbs_items where id = new.pred_id
                                          union all select w.parent_id from public.wbs_items w join up on w.id = up.id where up.id is not null)
                select 1 from up where id = new.succ_id)) then
    raise exception 'Bir satır kendi üst veya alt satırına bağlanamaz';
  end if;
  if exists (with recursive r(id) as (select succ_id from public.wbs_deps where pred_id = new.succ_id and id <> new.id
                                      union select d.succ_id from public.wbs_deps d join r on d.pred_id = r.id where d.id <> new.id)
             select 1 from r where id = new.pred_id) then
    raise exception 'Bu bağımlılık döngü oluşturur (A → B → A)';
  end if;
  return new;
end $$;
create index if not exists wbs_deps_pred on public.wbs_deps(pred_id);

-- günlük uyarılara: başka projedeki öncülü kaydığı için tarihi tutmayan görev (ardıl projenin sorumlusuna ve görev sorumlusuna)
create or replace function app.wbs_alert_rows(p_t date)
returns table(wbs_id uuid, work_item_id uuid, item_no int, ref_code text, ptitle text, title text, kind text, key text, user_id uuid, info text)
language sql stable security definer set search_path = '' as $$
  with L as (
    select w.*, i.item_no, i.ref_code, i.title as ptitle, i.owner_id as powner
    from public.wbs_items w join public.work_items i on i.id = w.work_item_id
    where not i.is_deleted and i.status not in ('planlama', 'tamamlandi', 'iptal')
      and not exists (select 1 from public.wbs_items k where k.parent_id = w.id)
  ), X as (
    select d.succ_id, max(case d.dep_type when 'SS' then p.start_date + d.lag_days else p.end_date + d.lag_days end) as req,
           string_agg(pi.ref_code || ' › ' || p.title, ', ') as src
    from public.wbs_deps d join public.wbs_items p on p.id = d.pred_id join public.work_items pi on pi.id = p.work_item_id
    where p.work_item_id <> d.work_item_id and d.dep_type in ('FS', 'SS') and not pi.is_deleted
    group by d.succ_id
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
    union all
    select L.*, 'xdep', X.req::text, 'başka projedeki öncül kaydı (' || X.src || ') · en erken ' || to_char(X.req, 'DD.MM') || ' başlayabilir, plan ' || to_char(L.start_date, 'DD.MM') from L join X on X.succ_id = L.id
      where L.progress < 100 and L.start_date < X.req
  )
  select distinct C.id, C.work_item_id, C.item_no, C.ref_code, C.ptitle, C.title, C.kind, C.key, u.uid, C.info
  from C cross join lateral (values (C.owner_id), (C.powner)) as u(uid)
  join public.profiles p on p.id = u.uid and p.is_active
$$;
revoke execute on function app.wbs_alert_rows(date) from public, anon, authenticated;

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
                       when 'stale' then 'görev 7 gündür güncellenmedi' when 'xdep' then 'görev başka projedeki gecikmeden etkileniyor'
                       else 'kilometre taşı yaklaşıyor' end;
    out := out || jsonb_build_object('user', g.user_id, 'proje', g.ref_code, 'tur', g.kind, 'adet', g.n, 'baslik', g.ref_code || ' · ' || g.n || ' ' || lbl, 'icerik', g.body);
    if not p_dry then
      perform app.notify(g.user_id, case when g.kind in ('late', 'xdep') then 'gecikme' else 'hatirlatma' end, 'WBS · ' || g.ref_code || ' · ' || g.n || ' ' || lbl, left(g.body, 1000),
                         '#/kayit/' || g.item_no, 'wbs:' || g.kind || ':' || g.work_item_id || ':' || t);
      insert into app.wbs_notified(wbs_id, kind, key, user_id)
        select u.i, g.kind, u.k, g.user_id from unnest(g.ids, g.keys) as u(i, k) on conflict do nothing;
    end if;
  end loop;
  return out;
end $$;
revoke execute on function app.wbs_alerts(boolean) from public, anon, authenticated;
