-- WBS satırlarını tek istekte yeniden sırala / başka üst satırın altına taşı.
-- security invoker: mevcut RLS (WBS düzenleme yetkisi) aynen geçerli; seviye ve proje kuralları app.wbs_rules tetikleyicisinde.
create or replace function public.wbs_reorder(p_wi uuid, p_items jsonb)
returns integer language plpgsql security invoker set search_path = '' as $$
declare n int := 0; x jsonb;
begin
  -- önce üst satır değişenler (seviye kontrolü doğru sırayla işlesin diye üst seviyeden başlayarak)
  for x in select value from jsonb_array_elements(p_items) loop
    update public.wbs_items b
       set sort = (x->>'sort')::int,
           parent_id = nullif(x->>'parent_id', '')::uuid
     where b.id = (x->>'id')::uuid and b.work_item_id = p_wi
       and (b.sort is distinct from (x->>'sort')::int or b.parent_id is distinct from nullif(x->>'parent_id', '')::uuid);
    if found then n := n + 1; end if;
  end loop;
  return n;
end $$;
revoke all on function public.wbs_reorder(uuid, jsonb) from public, anon;
grant execute on function public.wbs_reorder(uuid, jsonb) to authenticated;
