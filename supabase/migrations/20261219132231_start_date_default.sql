create or replace function app.work_item_rules() returns trigger language plpgsql security definer set search_path to '' as $function$
begin
  if tg_op = 'UPDATE' then
    -- ekip üyesi şirketi, sorumluyu veya silinme durumunu değiştiremez
    if auth.uid() is not null and not app.is_admin() and
       (new.company_id is distinct from old.company_id
        or new.owner_id is distinct from old.owner_id
        or new.created_by is distinct from old.created_by
        or new.is_deleted is distinct from old.is_deleted) then
      raise exception 'Bu alanları yalnızca yönetici değiştirebilir';
    end if;
    new.last_update_at := now();
  end if;

  -- başlangıç tarihi girilmediyse kaydın sisteme açılış tarihi kullanılır
  if new.start_date is null then
    new.start_date := (coalesce(new.created_at, now()) at time zone 'Europe/Istanbul')::date;
  end if;

  if new.is_blocked then
    new.blocked_since := coalesce(new.blocked_since, now());
  else
    new.blocked_since := null;
  end if;

  if new.status = 'tamamlandi' then
    new.completed_at := coalesce(new.completed_at, now());
  else
    new.completed_at := null;
  end if;
  return new;
end $function$;

-- mevcut boş başlangıç tarihlerini açılış tarihiyle doldur
update public.work_items set start_date = (created_at at time zone 'Europe/Istanbul')::date where start_date is null;
