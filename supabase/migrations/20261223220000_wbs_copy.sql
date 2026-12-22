-- WBS 4. aşama: başka projeden WBS kopyalama
-- Kaynağın aşama/görev/kilometre taşı ve bağımlılıkları, yeni başlangıç tarihine kaydırılarak kopyalanır.
-- İlerleme %0, fiili tarihler ve tarihçe kopyalanmaz. Yetki: çağıranın RLS hakları (security invoker).
create or replace function public.wbs_copy(p_src uuid, p_dst uuid, p_start date, p_keep_owner boolean default true)
returns int language plpgsql security invoker set search_path = '' as $$
declare off int; r record; m jsonb := '{}'::jsonb; nid uuid; n int := 0;
begin
  if p_src = p_dst then raise exception 'Kaynak ve hedef proje aynı olamaz'; end if;
  if exists (select 1 from public.wbs_items where work_item_id = p_dst) then raise exception 'Hedef projede zaten WBS var'; end if;
  select p_start - min(start_date) into off from public.wbs_items where work_item_id = p_src;
  if off is null then raise exception 'Kaynak projede WBS yok'; end if;
  for r in
    with recursive t as (
      select w.*, 0 as d from public.wbs_items w where w.work_item_id = p_src and w.parent_id is null
      union all
      select w.*, t.d + 1 from public.wbs_items w join t on w.parent_id = t.id
    ) select * from t order by d, sort
  loop
    insert into public.wbs_items(work_item_id, parent_id, sort, title, owner_id, owner_text, start_date, end_date, progress, is_milestone, note, fixed)
    values (p_dst, case when r.parent_id is null then null else (m->>r.parent_id::text)::uuid end, r.sort, r.title,
            case when p_keep_owner then r.owner_id end, case when p_keep_owner then r.owner_text end,
            r.start_date + off, r.end_date + off, 0, r.is_milestone, r.note, false)
    returning id into nid;
    m := m || jsonb_build_object(r.id::text, nid);
    n := n + 1;
  end loop;
  insert into public.wbs_deps(work_item_id, pred_id, succ_id, dep_type, lag_days)
    select p_dst, (m->>d.pred_id::text)::uuid, (m->>d.succ_id::text)::uuid, d.dep_type, d.lag_days
    from public.wbs_deps d where d.work_item_id = p_src and m ? d.pred_id::text and m ? d.succ_id::text;
  return n;
end $$;
revoke execute on function public.wbs_copy(uuid, uuid, date, boolean) from public, anon;
grant execute on function public.wbs_copy(uuid, uuid, date, boolean) to authenticated;
