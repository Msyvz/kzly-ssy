-- Proje bütçesini yönetici, kayıt sorumlusu ya da düzenleme yetkili proje ekibi girebilir
create or replace function public.set_project_budget(p_id uuid, p_amount numeric) returns numeric
language plpgsql security definer set search_path = '' as $$
declare t text;
begin
  select item_type into t from public.work_items where id = p_id and not is_deleted;
  if t is null then raise exception 'Kayıt bulunamadı.'; end if;
  if t <> 'proje' then raise exception 'Bütçe yalnız projelere girilebilir.'; end if;
  if not (app.is_manager() or app.can_edit_item(p_id)) then raise exception 'Proje bütçesini yalnız yönetici, kayıt sorumlusu ya da proje ekibi değiştirebilir.'; end if;
  if p_amount is not null and (p_amount < 0 or p_amount > 1e13) then raise exception 'Geçersiz bütçe tutarı.'; end if;
  update public.work_items set budget_try = nullif(round(p_amount, 2), 0) where id = p_id;
  return (select budget_try from public.work_items where id = p_id);
end $$;
revoke all on function public.set_project_budget(uuid, numeric) from public, anon;
grant execute on function public.set_project_budget(uuid, numeric) to authenticated;
