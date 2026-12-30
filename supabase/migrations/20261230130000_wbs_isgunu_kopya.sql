-- WBS kopyalama: iş günü takvimine göre tarih kaydırma (p_dates) + tatil izni de kopyalanır
drop function if exists public.wbs_copy(uuid, uuid, date, boolean, uuid[], boolean, boolean);
create or replace function public.wbs_copy(p_src uuid, p_dst uuid, p_start date, p_keep_owner boolean default true,
  p_skip uuid[] default '{}'::uuid[], p_append boolean default false, p_link_last boolean default false, p_dates jsonb default null)
returns integer language plpgsql set search_path to '' as $function$
declare off int; r record; m jsonb := '{}'::jsonb; nid uuid; n int := 0; sk uuid[] := coalesce(p_skip, '{}');
  has_dst boolean; ds date; de date; base_sort int := 0; last_leaf uuid; first_top uuid;
begin
  if p_src = p_dst then raise exception 'Kaynak ve hedef proje aynı olamaz'; end if;
  has_dst := exists (select 1 from public.wbs_items where work_item_id = p_dst);
  if has_dst and not p_append then raise exception 'Hedef projede zaten WBS var'; end if;
  if not exists (select 1 from public.wbs_items where work_item_id = p_src) then raise exception 'Kaynak projede WBS yok'; end if;
  if has_dst then
    select coalesce(max(sort), 0) into base_sort from public.wbs_items where work_item_id = p_dst and parent_id is null;
    -- mevcut planın son satırı: en geç biten alt satır (eşitlikte en sondaki)
    select x.id into last_leaf from public.wbs_items x
     where x.work_item_id = p_dst and not exists (select 1 from public.wbs_items c where c.parent_id = x.id)
     order by x.end_date desc, x.sort desc limit 1;
  end if;
  with recursive t as (
    select w.id, w.start_date from public.wbs_items w where w.work_item_id = p_src and w.parent_id is null and not (w.id = any(sk))
    union all
    select w.id, w.start_date from public.wbs_items w join t on w.parent_id = t.id where not (w.id = any(sk))
  ) select p_start - min(start_date) into off from t;
  if off is null then raise exception 'Kopyalanacak satır seçilmedi'; end if;
  for r in
    with recursive t as (
      select w.*, 0 as d from public.wbs_items w where w.work_item_id = p_src and w.parent_id is null and not (w.id = any(sk))
      union all
      select w.*, t.d + 1 from public.wbs_items w join t on w.parent_id = t.id where not (w.id = any(sk))
    ) select * from t order by d, sort
  loop
    -- iş günü takvimine göre arayüzde hesaplanan tarihler (varsa) kullanılır
    ds := coalesce((p_dates->r.id::text->>'s')::date, r.start_date + off);
    de := coalesce((p_dates->r.id::text->>'e')::date, r.end_date + off);
    insert into public.wbs_items(work_item_id, parent_id, sort, title, owner_id, owner_text, start_date, end_date, progress, is_milestone, note, fixed, is_test, allow_holiday)
    values (p_dst, case when r.parent_id is null then null else (m->>r.parent_id::text)::uuid end,
            case when r.parent_id is null then base_sort + r.sort else r.sort end, r.title,
            case when p_keep_owner then r.owner_id end, case when p_keep_owner then r.owner_text end,
            ds, de, 0, r.is_milestone, r.note, false, r.is_test, r.allow_holiday)
    returning id into nid;
    if r.parent_id is null and first_top is null then first_top := nid; end if;
    m := m || jsonb_build_object(r.id::text, nid);
    n := n + 1;
  end loop;
  insert into public.wbs_deps(work_item_id, pred_id, succ_id, dep_type, lag_days)
    select p_dst, (m->>d.pred_id::text)::uuid, (m->>d.succ_id::text)::uuid, d.dep_type, d.lag_days
    from public.wbs_deps d where d.work_item_id = p_src and m ? d.pred_id::text and m ? d.succ_id::text;
  if p_link_last and last_leaf is not null and first_top is not null then
    insert into public.wbs_deps(work_item_id, pred_id, succ_id, dep_type, lag_days) values (p_dst, last_leaf, first_top, 'FS', 0);
  end if;
  return n;
end $function$;
grant execute on function public.wbs_copy(uuid, uuid, date, boolean, uuid[], boolean, boolean, jsonb) to authenticated;
