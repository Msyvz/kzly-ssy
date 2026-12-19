-- action_depends_any_record (Supabase migration 20261217104012)
create or replace function app.action_rules() returns trigger language plpgsql security definer set search_path = public, app as $f$
declare cur uuid; n int := 0;
begin
  if tg_op = 'UPDATE' and auth.uid() is not null and not app.is_admin() then
    if new.created_by is distinct from old.created_by
       or new.work_item_id is distinct from old.work_item_id then
      raise exception 'Aksiyonu açan kişi ve bağlı kayıt yalnızca yönetici tarafından değiştirilebilir';
    end if;
    if new.approval_result is distinct from old.approval_result
       and auth.uid() <> old.assignee_id and not app.is_manager() then
      raise exception 'Onay kararını yalnızca onaylayıcı verebilir';
    end if;
  end if;
  if new.depends_on is not null then
    if new.depends_on = new.id then raise exception 'Aksiyon kendisine bağlanamaz'; end if;
    if not exists (select 1 from public.actions d where d.id = new.depends_on) then
      raise exception 'Bağlanan aksiyon bulunamadı';
    end if;
    cur := new.depends_on;
    while cur is not null and n < 200 loop
      select d.depends_on into cur from public.actions d where d.id = cur;
      if cur = new.id then raise exception 'Döngüsel bağımlılık: seçilen aksiyon zaten bu aksiyonun bitmesini bekliyor'; end if;
      n := n + 1;
    end loop;
  end if;
  if new.approval_result is not null then
    new.status := 'tamamlandi';
  end if;
  if new.status = 'tamamlandi' then
    new.completed_at := coalesce(new.completed_at, now());
  else
    new.completed_at := null;
  end if;
  return new;
end $f$;
