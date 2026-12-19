-- kzly_ssy_kurulum (Supabase migration 20261214080931)
create schema app;  -- yardımcı fonksiyonlar (dışarıya açılmaz)

-- 1) TABLOLAR ---------------------------------------------------------
create table public.companies (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  full_name text,
  role text not null default 'member' check (role in ('admin','member')),
  is_active boolean not null default false,  -- yönetici açana kadar pasif
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.vendors (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  contact text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.customers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  contact text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.locations (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.contracts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  vendor_id uuid references public.vendors(id),
  contract_no text,
  scope text,
  start_date date,
  end_date date,
  notice_date date,
  annual_amount numeric(14,2),
  currency text not null default 'TRY',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Proje, görev, CR, talep ve süreçlerin ortak takip tablosu
create table public.work_items (
  id uuid primary key default gen_random_uuid(),
  item_no bigint generated always as identity unique,
  company_id uuid not null references public.companies(id),
  parent_id uuid references public.work_items(id),
  item_type text not null check (item_type in ('proje','gorev','cr','talep','surec')),
  title text not null,
  description text,
  process_name text,
  current_step text,
  status text not null default 'yapilacak'
    check (status in ('bekliyor','yapilacak','devam','test','tamamlandi','iptal')),
  priority text not null default 'orta' check (priority in ('kritik','yuksek','orta','dusuk')),
  owner_id uuid not null references public.profiles(id),
  waiting_on text not null default 'yok'
    check (waiting_on in ('yok','biz','tedarikci','musteri','onay')),
  waiting_party text,
  is_blocked boolean not null default false,
  blocked_since timestamptz,
  blocker_note text,
  next_action text,
  next_action_date date,
  start_date date,
  due_date date,
  completed_at timestamptz,
  estimated_hours numeric(8,1),
  actual_hours numeric(8,1),
  is_deleted boolean not null default false,
  created_by uuid default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_update_at timestamptz not null default now(),
  constraint blocked_needs_reason check (
    not is_blocked or (coalesce(trim(blocker_note),'') <> '' and waiting_on <> 'yok'))
);

create table public.work_assignees (
  id uuid primary key default gen_random_uuid(),
  work_item_id uuid not null references public.work_items(id),
  user_id uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  unique (work_item_id, user_id)
);

create table public.work_notes (
  id uuid primary key default gen_random_uuid(),
  work_item_id uuid not null references public.work_items(id),
  author_id uuid not null default auth.uid() references public.profiles(id),
  note_type text not null default 'guncelleme'
    check (note_type in ('guncelleme','tikanma','cozum')),
  body text not null,
  attachment_path text,
  created_at timestamptz not null default now()
);

create table public.change_requests (
  id uuid primary key default gen_random_uuid(),
  work_item_id uuid not null unique references public.work_items(id),
  requester_name text,
  department text,
  erp_module text,
  business_need text,
  category text check (category in ('hata','iyilestirme','yeni','yasal')),
  stage text not null default 'yeni' check (stage in
    ('yeni','analiz','tahmin','onaylandi','reddedildi','gelistirme','uat','canli','kapandi')),
  vendor_id uuid references public.vendors(id),
  estimated_effort_days numeric(8,1),
  actual_effort_days numeric(8,1),
  estimated_cost numeric(14,2),
  actual_cost numeric(14,2),
  license_cost numeric(14,2),
  currency text not null default 'TRY',
  approved_by_name text,
  approval_result text check (approval_result in ('onaylandi','reddedildi')),
  approval_date date,
  live_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.procurement_requests (
  id uuid primary key default gen_random_uuid(),
  work_item_id uuid not null unique references public.work_items(id),
  requester_name text,
  request_type text check (request_type in ('donanim','lisans')),
  quantity integer check (quantity > 0),
  justification text,
  estimated_amount numeric(14,2),
  currency text not null default 'TRY',
  order_no text,
  approved_by_name text,
  approval_result text check (approval_result in ('onaylandi','reddedildi')),
  approval_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.assets (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  asset_tag text not null,
  serial_no text not null unique,
  asset_type text not null check (asset_type in
    ('yazici','el_terminali','barkod_okuyucu','masaustu','dizustu','mobil')),
  brand text,
  model text,
  location_id uuid references public.locations(id),
  status text not null default 'stokta'
    check (status in ('stokta','zimmetli','arizada','serviste','hurda','kayip')),
  vendor_id uuid references public.vendors(id),
  invoice_no text,
  purchase_date date,
  purchase_cost numeric(14,2),
  currency text not null default 'TRY',
  warranty_start date,
  warranty_end date,
  useful_life_months integer,
  accumulated_depreciation numeric(14,2),
  maintenance_contract_id uuid references public.contracts(id),
  request_id uuid references public.procurement_requests(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, asset_tag)
);

create table public.asset_assignments (
  id uuid primary key default gen_random_uuid(),
  asset_id uuid not null references public.assets(id),
  person_name text not null,
  department text,
  location_id uuid references public.locations(id),
  delivered_at date not null default current_date,
  returned_at date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- bir cihaz aynı anda tek kişide olabilir
create unique index one_open_assignment on public.asset_assignments(asset_id) where returned_at is null;

create table public.maintenance_records (
  id uuid primary key default gen_random_uuid(),
  asset_id uuid not null references public.assets(id),
  fault_date date not null default current_date,
  description text not null,
  service_name text,
  cost numeric(14,2),
  under_warranty boolean,
  resolved_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.licenses (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  product_name text not null,
  vendor_id uuid references public.vendors(id),
  license_type text,
  period text,
  quantity integer not null default 1,
  used_quantity integer not null default 0,
  unit_cost numeric(14,2),
  total_cost numeric(14,2),
  currency text not null default 'TRY',
  purchase_date date,
  maintenance_start date,
  maintenance_end date,
  renewal_date date,
  work_item_id uuid references public.work_items(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.financial_records (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  source_type text not null check (source_type in ('proje','cr','varlik','lisans','talep')),
  source_id uuid not null,
  cost_type text not null check (cost_type in ('donanim','yazilim','lisans','bakim','hizmet')),
  record_stage text not null check (record_stage in ('butce','taahhut','gerceklesen')),
  amount numeric(14,2) not null,
  currency text not null default 'TRY',
  fx_rate numeric(12,4) not null default 1,
  amount_try numeric(16,2) generated always as (round(amount * fx_rate, 2)) stored,
  vendor_id uuid references public.vendors(id),
  contract_id uuid references public.contracts(id),
  document_no text,
  document_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.audit_logs (
  id bigint generated always as identity primary key,
  table_name text not null,
  record_id uuid,
  action text not null,
  old_data jsonb,
  new_data jsonb,
  changed_by uuid,
  changed_at timestamptz not null default now()
);

create index on public.work_items(company_id, status);
create index on public.work_items(owner_id);
create index on public.work_assignees(user_id);
create index on public.work_notes(work_item_id, created_at desc);

-- 2) YETKİ FONKSİYONLARI ----------------------------------------------
create function app.is_active() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid() and is_active)
$$;

create function app.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles
                 where id = auth.uid() and is_active and role = 'admin')
$$;

create function app.can_edit_item(item uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.is_admin() or (app.is_active() and (
    exists (select 1 from public.work_items where id = item and owner_id = auth.uid())
    or exists (select 1 from public.work_assignees where work_item_id = item and user_id = auth.uid())))
$$;

grant usage on schema app to authenticated;
grant execute on all functions in schema app to authenticated;

-- 3) OTOMATİK KURALLAR ------------------------------------------------
create function app.new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, new.email, new.raw_user_meta_data ->> 'full_name');
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function app.new_user();

create function app.touch() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

create function app.work_item_rules() returns trigger
language plpgsql security definer set search_path = '' as $$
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
end $$;
create trigger work_item_rules before insert or update on public.work_items
  for each row execute function app.work_item_rules();

create function app.note_touches_item() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.work_items set last_update_at = now() where id = new.work_item_id;
  return new;
end $$;
create trigger note_touches_item after insert on public.work_notes
  for each row execute function app.note_touches_item();

create function app.audit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    insert into public.audit_logs(table_name, record_id, action, old_data, changed_by)
    values (tg_table_name, old.id, tg_op, to_jsonb(old), auth.uid());
    return old;
  elsif tg_op = 'UPDATE' then
    insert into public.audit_logs(table_name, record_id, action, old_data, new_data, changed_by)
    values (tg_table_name, new.id, tg_op, to_jsonb(old), to_jsonb(new), auth.uid());
  else
    insert into public.audit_logs(table_name, record_id, action, new_data, changed_by)
    values (tg_table_name, new.id, tg_op, to_jsonb(new), auth.uid());
  end if;
  return new;
end $$;

-- 4) GÜVENLİK (Row-Level Security) ------------------------------------
do $$
declare t text;
begin
  foreach t in array array['companies','profiles','vendors','customers','locations','contracts',
    'work_items','work_assignees','work_notes','change_requests','procurement_requests','assets',
    'asset_assignments','maintenance_records','licenses','financial_records','audit_logs']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    if t <> 'audit_logs' then
      execute format('grant insert, update on public.%I to authenticated', t);
      execute format('create trigger audit after insert or update or delete on public.%I
                      for each row execute function app.audit()', t);
      if t not in ('work_assignees','work_notes') then
        execute format('create trigger touch before update on public.%I
                        for each row execute function app.touch()', t);
      end if;
    end if;
  end loop;

  -- ekibin okuyup yazabildiği tablolar
  foreach t in array array['vendors','customers','locations','assets','asset_assignments',
    'maintenance_records']
  loop
    execute format('create policy sel on public.%I for select to authenticated using ((select app.is_active()))', t);
    execute format('create policy ins on public.%I for insert to authenticated with check ((select app.is_active()))', t);
    execute format('create policy upd on public.%I for update to authenticated using ((select app.is_active())) with check ((select app.is_active()))', t);
  end loop;

  -- ekip görür, yalnızca yönetici yazar
  foreach t in array array['companies','licenses']
  loop
    execute format('create policy sel on public.%I for select to authenticated using ((select app.is_active()))', t);
    execute format('create policy adm on public.%I for all to authenticated using ((select app.is_admin())) with check ((select app.is_admin()))', t);
  end loop;

  -- yalnızca yönetici
  foreach t in array array['contracts','financial_records']
  loop
    execute format('create policy adm on public.%I for all to authenticated using ((select app.is_admin())) with check ((select app.is_admin()))', t);
  end loop;

  -- işe bağlı ayrıntılar: ekip görür, işin sorumlusu/atananı yazar
  foreach t in array array['change_requests','procurement_requests']
  loop
    execute format('create policy sel on public.%I for select to authenticated using ((select app.is_active()))', t);
    execute format('create policy ins on public.%I for insert to authenticated with check (app.can_edit_item(work_item_id))', t);
    execute format('create policy upd on public.%I for update to authenticated using (app.can_edit_item(work_item_id)) with check (app.can_edit_item(work_item_id))', t);
  end loop;
end $$;

create policy sel on public.profiles for select to authenticated
  using (id = auth.uid() or (select app.is_active()));
create policy upd on public.profiles for update to authenticated
  using ((select app.is_admin())) with check ((select app.is_admin()));

create policy sel on public.work_items for select to authenticated
  using ((select app.is_active()));
create policy ins on public.work_items for insert to authenticated
  with check ((select app.is_admin()) or
              ((select app.is_active()) and owner_id = auth.uid() and created_by = auth.uid()));
create policy upd on public.work_items for update to authenticated
  using (app.can_edit_item(id)) with check ((select app.is_active()));

create policy sel on public.work_assignees for select to authenticated
  using ((select app.is_active()));
create policy adm on public.work_assignees for all to authenticated
  using ((select app.is_admin())) with check ((select app.is_admin()));
grant delete on public.work_assignees to authenticated;

create policy sel on public.work_notes for select to authenticated
  using ((select app.is_active()));
create policy ins on public.work_notes for insert to authenticated
  with check (author_id = auth.uid() and app.can_edit_item(work_item_id));

create policy adm on public.audit_logs for select to authenticated
  using ((select app.is_admin()));

-- 5) ANA EKRAN GÖRÜNÜMÜ -----------------------------------------------
create view public.v_dashboard with (security_invoker = true) as
select w.id, w.item_no, c.name as sirket, w.item_type, w.title, w.process_name, w.current_step,
       w.status, w.priority, p.full_name as sorumlu,
       (select string_agg(coalesce(u.full_name, u.email), ', ')
          from public.work_assignees a join public.profiles u on u.id = a.user_id
         where a.work_item_id = w.id) as atananlar,
       w.waiting_on, w.waiting_party, w.is_blocked,
       case when w.is_blocked then current_date - w.blocked_since::date end as tikanma_gunu,
       w.blocker_note, w.next_action, w.next_action_date, w.due_date,
       (w.due_date < current_date and w.status not in ('tamamlandi','iptal')) as gecikti,
       w.last_update_at,
       (select n.body from public.work_notes n where n.work_item_id = w.id
         order by n.created_at desc limit 1) as son_not
  from public.work_items w
  join public.companies c on c.id = w.company_id
  join public.profiles p on p.id = w.owner_id
 where not w.is_deleted;

revoke all on public.v_dashboard from anon, authenticated;
grant select on public.v_dashboard to authenticated, service_role;

-- 6) BAŞLANGIÇ VERİSİ --------------------------------------------------
insert into public.companies (code, name) values ('KZLY-LOJ', 'Kızılay Lojistik');

-- script'ten önce açılmış kullanıcılar varsa profillerini oluştur
insert into public.profiles (id, email)
select id, email from auth.users where email is not null;
