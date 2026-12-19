-- itf_delete_period (Supabase migration 20261216084922)
create or replace function public.itf_delete_period(p_id uuid, p_items boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare ids uuid[] := '{}'; skipped int := 0; per timestamptz; nsv int := 0; nwi int := 0;
begin
  if not app.is_admin() then raise exception 'Dönemi yalnızca yönetici silebilir.'; end if;
  select created_at into per from public.itf_periods where id = p_id;
  if per is null then raise exception 'Dönem bulunamadı.'; end if;
  if p_items then
    select coalesce(array_agg(distinct t.work_item_id), '{}') into ids from public.itf_tickets t
      where t.period_id = p_id and t.auto_created and t.work_item_id is not null
        and not exists (select 1 from public.itf_tickets o where o.work_item_id = t.work_item_id and o.period_id <> p_id);
    select count(*) into skipped from public.work_items w where w.id = any(ids) and exists (select 1 from public.work_items c where c.parent_id = w.id);
    ids := array(select w.id from public.work_items w where w.id = any(ids) and not exists (select 1 from public.work_items c where c.parent_id = w.id));
  end if;
  delete from public.itf_periods where id = p_id;
  if cardinality(ids) > 0 then
    delete from public.notifications where link in (select '#/kayit/' || item_no from public.work_items where id = any(ids));
    delete from public.actions where work_item_id = any(ids);
    delete from public.work_notes where work_item_id = any(ids);
    delete from public.work_assignees where work_item_id = any(ids);
    delete from public.change_requests where work_item_id = any(ids);
    delete from public.procurement_requests where work_item_id = any(ids);
    delete from public.licenses where work_item_id = any(ids);
    delete from public.cost_allocations where target = 'kayit' and target_id = any(ids);
    delete from public.work_items where id = any(ids);
    get diagnostics nwi = row_count;
  end if;
  delete from public.itf_services s where s.created_at >= per
    and not exists (select 1 from public.itf_lines l where l.service_id = s.id)
    and not exists (select 1 from public.itf_usage u where u.service_id = s.id);
  get diagnostics nsv = row_count;
  return jsonb_build_object('items', nwi, 'skipped', skipped, 'services', nsv);
end $$;
revoke all on function public.itf_delete_period(uuid, boolean) from public, anon;
grant execute on function public.itf_delete_period(uuid, boolean) to authenticated;
