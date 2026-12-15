-- Kzly_SSY : Aksiyonlar (aksiyon, görev, onay, takip) + Birim Müdürü rolü - 2. kurulum adımı
-- Görünürlük: yönetici ve birim müdürü tüm aksiyonları görür. Diğerleri yalnızca
--   * kendisine atanan veya kendisinin açtığı aksiyonları,
--   * sorumlusu olduğu kayıtlardaki aksiyonları,
--   * kendi aksiyonuna bağlı (önceki/sonraki) aksiyonları görür.

-- 1) Birim Müdürü rolü
alter table public.profiles drop constraint profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role in ('admin','manager','member'));

create function app.is_manager() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles
                 where id = auth.uid() and is_active and role in ('admin','manager'))
$$;

-- 2) Tablo
create table public.actions (
  id uuid primary key default gen_random_uuid(),
  action_no bigint generated always as identity unique,
  work_item_id uuid references public.work_items(id),          -- boşsa kişisel aksiyon
  depends_on uuid references public.actions(id),               -- önce bitmesi gereken aksiyon
  action_type text not null default 'aksiyon'
    check (action_type in ('aksiyon','gorev','onay','takip')),
  title text not null,
  description text,
  assignee_id uuid not null references public.profiles(id),
  due_date date,
  status text not null default 'acik' check (status in ('acik','tamamlandi','iptal')),
  approval_result text check (approval_result in ('onaylandi','reddedildi')),
  result_note text,
  completed_at timestamptz,
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint approval_only_for_onay check (approval_result is null or action_type = 'onay'),
  constraint not_self_dependent check (depends_on is null or depends_on <> id)
);
create index on public.actions (assignee_id, status);
create index on public.actions (work_item_id);
create index on public.actions (created_by, status);
create index on public.actions (depends_on);

-- 3) Görünürlük kuralı (RLS içinde kendi tablosunu okuyabilmesi için security definer)
create function app.can_see_action(act uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.is_manager() or (app.is_active() and exists (
    select 1 from public.actions a where a.id = act and (
         a.assignee_id = auth.uid()
      or a.created_by = auth.uid()
      or exists (select 1 from public.work_items w where w.id = a.work_item_id and w.owner_id = auth.uid())
      -- bu aksiyon benim aksiyonuma bağlı (benimki bitmeden başlayamaz)
      or exists (select 1 from public.actions d where d.id = a.depends_on and d.assignee_id = auth.uid())
      -- benim aksiyonum bu aksiyona bağlı (bunun bitmesini bekliyorum)
      or exists (select 1 from public.actions d where d.depends_on = a.id and d.assignee_id = auth.uid())
  )))
$$;
grant execute on function app.is_manager() to authenticated;
grant execute on function app.can_see_action(uuid) to authenticated;

-- 4) Otomatik kurallar
create function app.action_rules() returns trigger
language plpgsql security definer set search_path = '' as $$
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
  -- bağlı aksiyon aynı kayda ait olmalı
  if new.depends_on is not null and not exists (
       select 1 from public.actions d where d.id = new.depends_on
         and d.work_item_id is not distinct from new.work_item_id) then
    raise exception 'Bağlı aksiyon aynı kayda ait olmalı';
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
end $$;
create trigger action_rules before insert or update on public.actions
  for each row execute function app.action_rules();
create trigger touch before update on public.actions
  for each row execute function app.touch();
create trigger audit after insert or update or delete on public.actions
  for each row execute function app.audit();

-- 5) Güvenlik
alter table public.actions enable row level security;
revoke all on public.actions from anon, authenticated;
grant select, insert, update on public.actions to authenticated;
grant all on public.actions to service_role;

create policy sel on public.actions for select to authenticated
  using (app.can_see_action(id));
-- yönetici / birim müdürü herkese; diğerleri kendine veya sorumlusu/atananı olduğu kayıt üzerinden ekibe atar
create policy ins on public.actions for insert to authenticated
  with check ((select app.is_manager()) or ((select app.is_active()) and created_by = auth.uid() and
    (assignee_id = auth.uid() or (work_item_id is not null and app.can_edit_item(work_item_id)))));
create policy upd on public.actions for update to authenticated
  using ((select app.is_manager()) or ((select app.is_active()) and
    (assignee_id = auth.uid() or created_by = auth.uid() or
     (work_item_id is not null and app.can_edit_item(work_item_id)))))
  -- kişisel aksiyonu başkasına devretmek için bağlı kayıtta yetki gerekir
  with check ((select app.is_manager()) or ((select app.is_active()) and
    (assignee_id = auth.uid() or
     (work_item_id is not null and app.can_edit_item(work_item_id)))));

-- 6) Aksiyon geçmişi yalnızca aksiyonu görebilenlere görünür
create policy action_history on public.audit_logs for select to authenticated
  using (table_name = 'actions' and app.can_see_action(record_id));
