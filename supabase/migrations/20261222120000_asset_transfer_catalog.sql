-- Cihaz transferi, maliyetin kaldığı proje, katalog bağlantısı
alter table public.assets add column if not exists catalog_item_id uuid references public.catalog_items(id) on delete set null;
alter table public.assets add column if not exists cost_work_item_id uuid references public.work_items(id) on delete set null;
create index if not exists assets_catalog_item_id_idx on public.assets(catalog_item_id);
create index if not exists assets_cost_work_item_id_idx on public.assets(cost_work_item_id);

create table if not exists public.asset_transfers (
  id uuid primary key default gen_random_uuid(),
  asset_id uuid not null references public.assets(id) on delete cascade,
  from_work_item_id uuid references public.work_items(id) on delete set null,
  to_work_item_id uuid references public.work_items(id) on delete set null,
  from_company_id uuid references public.companies(id) on delete set null,
  to_company_id uuid references public.companies(id) on delete set null,
  transfer_date date not null default current_date,
  cost_moved boolean not null default false,
  warranty_end date,
  note text,
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists asset_transfers_asset_id_idx on public.asset_transfers(asset_id);
create index if not exists asset_transfers_from_idx on public.asset_transfers(from_work_item_id);
create index if not exists asset_transfers_to_idx on public.asset_transfers(to_work_item_id);
create index if not exists asset_transfers_from_co_idx on public.asset_transfers(from_company_id);
create index if not exists asset_transfers_to_co_idx on public.asset_transfers(to_company_id);
create index if not exists asset_transfers_created_by_idx on public.asset_transfers(created_by);
alter table public.asset_transfers enable row level security;
drop policy if exists sel on public.asset_transfers;
create policy sel on public.asset_transfers for select to authenticated using ((select app.is_full()));
-- yazma yalnızca transfer_asset() üzerinden (security definer)

-- Transfer: garanti sürüyorsa maliyet cihazla birlikte yeni projeye geçer; bittiyse (ya da bilinmiyorsa) alındığı projede kalır.
create or replace function public.transfer_asset(p_asset uuid, p_to uuid, p_date date default current_date, p_note text default null, p_status text default null)
returns json language plpgsql security definer set search_path to '' as $$
declare a public.assets; t public.work_items; moved boolean; cost_at uuid;
begin
  if not (select app.is_full()) then raise exception 'Cihaz transferi için yetkiniz yok.' using errcode = '42501'; end if;
  select * into a from public.assets where id = p_asset for update;
  if a.id is null then raise exception 'Cihaz bulunamadı.'; end if;
  select * into t from public.work_items where id = p_to and is_deleted is not true;
  if t.id is null then raise exception 'Hedef proje bulunamadı.'; end if;
  if a.work_item_id = p_to then raise exception 'Cihaz zaten bu projede.'; end if;
  p_date := coalesce(p_date, current_date);
  moved := a.warranty_end is not null and a.warranty_end >= p_date;
  cost_at := case when moved then null else coalesce(a.cost_work_item_id, a.work_item_id) end;
  if cost_at = p_to then cost_at := null; end if;
  insert into public.asset_transfers(asset_id, from_work_item_id, to_work_item_id, from_company_id, to_company_id, transfer_date, cost_moved, warranty_end, note)
  values (a.id, a.work_item_id, p_to, a.company_id, t.company_id, p_date, moved, a.warranty_end, nullif(trim(p_note), ''));
  update public.assets set work_item_id = p_to, company_id = t.company_id, cost_work_item_id = cost_at,
    status = coalesce(nullif(p_status, ''), status), updated_at = now() where id = a.id;
  return json_build_object('cost_moved', moved, 'cost_work_item_id', cost_at);
end $$;
revoke all on function public.transfer_asset(uuid, uuid, date, text, text) from public, anon;
grant execute on function public.transfer_asset(uuid, uuid, date, text, text) to authenticated;

-- Katalog: cihaz kaydedilince marka+model ile katalog ürününe bağla (yoksa oluştur), tedarikçi fiyatı yoksa ekle
create or replace function app.asset_catalog()
returns trigger language plpgsql security definer set search_path to '' as $$
declare nm text := nullif(regexp_replace(trim(concat_ws(' ', new.brand, new.model)), '\s+', ' ', 'g'), '');
begin
  if new.catalog_item_id is null and nullif(trim(coalesce(new.model, '')), '') is not null then
    select id into new.catalog_item_id from public.catalog_items
      where lower(regexp_replace(trim(coalesce(brand, '')), '\s+', ' ', 'g')) = lower(regexp_replace(trim(coalesce(new.brand, '')), '\s+', ' ', 'g'))
        and lower(regexp_replace(trim(coalesce(model, '')), '\s+', ' ', 'g')) = lower(regexp_replace(trim(new.model), '\s+', ' ', 'g'))
      order by is_active desc nulls last, created_at limit 1;
    if new.catalog_item_id is null then
      insert into public.catalog_items(kind, name, brand, model, unit, is_active, created_by)
      values ('donanim', nm, nullif(trim(new.brand), ''), regexp_replace(trim(new.model), '\s+', ' ', 'g'), 'adet', true, auth.uid())
      returning id into new.catalog_item_id;
    end if;
  end if;
  if new.catalog_item_id is not null and new.vendor_id is not null and coalesce(new.purchase_cost, 0) > 0
     and not exists (select 1 from public.catalog_prices where catalog_item_id = new.catalog_item_id and vendor_id = new.vendor_id) then
    insert into public.catalog_prices(catalog_item_id, vendor_id, acquisition, unit_price, currency, price_date, notes, created_by)
    values (new.catalog_item_id, new.vendor_id, 'satin', new.purchase_cost, coalesce(new.currency, 'TRY'), coalesce(new.purchase_date, current_date), 'Cihaz kaydından', auth.uid());
  end if;
  return new;
end $$;
drop trigger if exists asset_catalog on public.assets;
create trigger asset_catalog before insert or update of brand, model, vendor_id, purchase_cost, catalog_item_id on public.assets
  for each row execute function app.asset_catalog();

-- Maliyet raporu ve dağıtım kuralı: cihaz maliyeti "maliyetin kaldığı proje"ye yazılır
do $$ declare v text := pg_get_viewdef('public.cost_report'::regclass); n text;
begin
  n := replace(v, 'COALESCE(a.work_item_id, p.work_item_id) AS "coalesce"', 'COALESCE(a.cost_work_item_id, a.work_item_id, p.work_item_id) AS "coalesce"');
  if n = v then raise exception 'cost_report: değişiklik uygulanamadı'; end if;
  execute 'create or replace view public.cost_report as ' || n;
end $$;
do $$ declare f text := pg_get_functiondef('app.alloc_rules'::regproc); n text;
begin
  n := replace(f, 'select coalesce(a.work_item_id, p.work_item_id) into new.work_item_id', 'select coalesce(a.cost_work_item_id, a.work_item_id, p.work_item_id) into new.work_item_id');
  if n = f then raise exception 'alloc_rules: değişiklik uygulanamadı'; end if;
  execute n;
end $$;

grant select on public.asset_transfers to authenticated;
