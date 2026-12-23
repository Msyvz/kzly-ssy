-- WBS'i topluca silme: projedeki tüm WBS satırları, bağımlılıkları ve tarih geçmişi silinir.
-- Test kanıtı dosyaları silinmez (Doküman Arşivi'nde kalır, satır bağlantısı boşalır).
-- Toplu silmede satır satır yukarı hesaplama yapılmaz (app.wbs_bulk bayrağı); sonda proje bir kez hesaplanır.
create or replace function app.wbs_after()
 returns trigger language plpgsql security definer set search_path to '' as $function$
begin
  if current_setting('app.wbs_bulk', true) = '1' then return coalesce(new, old); end if;
  if tg_op = 'DELETE' then
    perform app.wbs_roll(old.parent_id, old.work_item_id);
    return old;
  end if;
  if tg_op = 'UPDATE' and old.parent_id is distinct from new.parent_id then
    perform app.wbs_roll(old.parent_id, old.work_item_id);
  end if;
  if tg_op = 'INSERT' or (new.start_date, new.end_date, new.progress, new.parent_id) is distinct from (old.start_date, old.end_date, old.progress, old.parent_id) then
    perform app.wbs_roll(new.parent_id, new.work_item_id);
  end if;
  return new;
end $function$;

create or replace function public.wbs_clear(p_wi uuid)
returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if not app.can_edit_item(p_wi) then raise exception 'Bu projenin WBS''ini silme yetkiniz yok'; end if;
  select count(*) into n from public.wbs_items where work_item_id = p_wi;
  perform set_config('app.wbs_bulk', '1', true);
  delete from public.wbs_deps where work_item_id = p_wi
     or pred_id in (select id from public.wbs_items where work_item_id = p_wi)
     or succ_id in (select id from public.wbs_items where work_item_id = p_wi);
  delete from public.wbs_items where work_item_id = p_wi;
  perform set_config('app.wbs_bulk', '0', true);
  perform app.wbs_project_roll(p_wi);
  return n;
end $$;
revoke all on function public.wbs_clear(uuid) from public, anon;
grant execute on function public.wbs_clear(uuid) to authenticated;
