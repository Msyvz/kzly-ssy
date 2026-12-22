-- toplu kaydırma: verilen yaprak WBS satırlarını N gün kaydır (yetki RLS ile: security invoker)
create or replace function public.wbs_shift(p_ids uuid[], p_days integer, p_reason text default null)
returns integer language plpgsql security invoker set search_path = '' as $$
declare n integer;
begin
  if p_days is null or p_days = 0 or coalesce(array_length(p_ids, 1), 0) = 0 then return 0; end if;
  if abs(p_days) > 3650 then raise exception 'Kaydırma en fazla 10 yıl olabilir'; end if;
  update public.wbs_items w
     set start_date = w.start_date + p_days, end_date = w.end_date + p_days, change_reason = left(p_reason, 300)
   where w.id = any(p_ids)
     and not exists (select 1 from public.wbs_items k where k.parent_id = w.id);
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.wbs_shift(uuid[], integer, text) from public, anon;
grant execute on function public.wbs_shift(uuid[], integer, text) to authenticated;
