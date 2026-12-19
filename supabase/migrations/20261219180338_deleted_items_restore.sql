-- Silinen (arşive alınan) kayıtlar: listeleme ve geri alma — yalnızca yönetici (admin)
create or replace function public.deleted_items() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.is_admin() then raise exception 'Bu ekranı yalnızca yönetici görebilir'; end if;
  return (select coalesce(jsonb_agg(to_jsonb(x) order by x.deleted_at desc nulls last), '[]'::jsonb) from (
    select w.id, w.item_no, w.ref_code, w.title, w.item_type, w.status,
      p.ref_code as parent_code, p.title as parent_title, p.is_deleted as parent_deleted,
      (select count(*) from public.work_items c where c.parent_id = w.id) as kids,
      (select count(*) from public.actions a where a.work_item_id = w.id) as actions,
      a.changed_at as deleted_at,
      (select coalesce(pr.full_name, pr.email) from public.profiles pr where pr.id = a.changed_by) as deleted_by
    from public.work_items w
    left join public.work_items p on p.id = w.parent_id
    left join lateral (
      select l.changed_at, l.changed_by from public.audit_logs l
      where l.table_name = 'work_items' and l.record_id::text = w.id::text
        and l.new_data->>'is_deleted' = 'true' and coalesce(l.old_data->>'is_deleted', 'false') = 'false'
      order by l.changed_at desc limit 1) a on true
    where w.is_deleted) x);
end $$;

-- Geri alma: kaydı ve (silinmişse) üst kayıtlarını geri getirir; döndürür: geri gelen kayıt sayısı
create or replace function public.restore_item(p_id uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  if not app.is_admin() then raise exception 'Bu işlemi yalnızca yönetici yapabilir'; end if;
  with recursive up as (
    select id, parent_id from public.work_items where id = p_id
    union all
    select w.id, w.parent_id from public.work_items w join up on w.id = up.parent_id)
  update public.work_items set is_deleted = false where id in (select id from up) and is_deleted;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'Kayıt bulunamadı ya da zaten silinmemiş'; end if;
  return n;
end $$;

revoke all on function public.deleted_items() from public, anon;
revoke all on function public.restore_item(uuid) from public, anon;
grant execute on function public.deleted_items() to authenticated;
grant execute on function public.restore_item(uuid) to authenticated;

-- Yedek doğrulama sonucu (edge function backup yazar)
alter table public.backup_log add column if not exists verified boolean;
alter table public.backup_log add column if not exists verify_note text;
