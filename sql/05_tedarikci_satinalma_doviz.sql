-- 05: Tedarikçi kartı, talep efor fiyatlama, satın alınan sistemler, kalem bazlı cihazlar, döviz kurları

-- 1) TEDARİKÇİ
alter table public.vendors
  add column if not exists address text,
  add column if not exists phone text,
  add column if not exists email text,
  add column if not exists tax_no text,
  add column if not exists tax_office text,
  add column if not exists effort_unit text not null default 'gun' check (effort_unit in ('gun','saat')),
  add column if not exists effort_unit_price numeric(14,2) check (effort_unit_price is null or effort_unit_price >= 0),
  add column if not exists effort_currency text not null default 'TRY' check (effort_currency in ('TRY','USD','EUR','GBP')),
  add column if not exists is_active boolean not null default true;
create unique index if not exists vendors_tax_no_uq on public.vendors(tax_no) where tax_no is not null and tax_no <> '';

-- tedarikçi kartını (fiyatlar dahil) yalnız yönetici / birim müdürü değiştirir
drop policy if exists ins on public.vendors;
drop policy if exists upd on public.vendors;
create policy ins on public.vendors for insert to authenticated with check ((select app.is_admin()) or (select app.is_manager()));
create policy upd on public.vendors for update to authenticated using ((select app.is_admin()) or (select app.is_manager())) with check ((select app.is_admin()) or (select app.is_manager()));

-- 2) TALEP EFOR FİYATI (talep anındaki fiyat kayda kopyalanır; tedarikçi fiyatı sonradan değişse de eski talep bozulmaz)
alter table public.change_requests
  add column if not exists effort_unit text not null default 'gun' check (effort_unit in ('gun','saat')),
  add column if not exists effort_unit_price numeric(14,2) check (effort_unit_price is null or effort_unit_price >= 0),
  add column if not exists fx_rate numeric(14,6) not null default 1 check (fx_rate > 0);

create or replace function app.cr_cost() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.currency = 'TRY' then new.fx_rate := 1; end if;
  if new.effort_unit_price is not null then
    new.estimated_cost := case when new.estimated_effort_days is null then null else round(new.estimated_effort_days * new.effort_unit_price, 2) end;
    new.actual_cost    := case when new.actual_effort_days    is null then null else round(new.actual_effort_days    * new.effort_unit_price, 2) end;
  end if;
  return new;
end $$;
drop trigger if exists cr_cost on public.change_requests;
create trigger cr_cost before insert or update on public.change_requests for each row execute function app.cr_cost();

-- 3) DÖVİZ KURLARI (TCMB)
create table if not exists public.fx_rates (
  rate_date date not null,
  currency text not null check (currency in ('USD','EUR','GBP')),
  forex_buying numeric(14,6),
  forex_selling numeric(14,6) not null,
  source text not null default 'TCMB',
  fetched_at timestamptz not null default now(),
  primary key (rate_date, currency)
);
alter table public.fx_rates enable row level security;
create policy sel on public.fx_rates for select to authenticated using ((select app.is_active()));
-- yazma yalnız sunucu fonksiyonu (service role) ile

-- 4) SATIN ALINAN SİSTEM / ÜRÜNLER
create table if not exists public.vendor_products (
  id uuid primary key default gen_random_uuid(),
  vendor_id uuid not null references public.vendors(id),
  work_item_id uuid references public.work_items(id) on delete set null,
  name text not null check (length(trim(name)) > 0),
  description text,
  purchase_date date,
  currency text not null default 'TRY' check (currency in ('TRY','USD','EUR','GBP')),
  fx_rate numeric(14,6) not null default 1 check (fx_rate > 0),
  license_cost numeric(14,2) check (license_cost is null or license_cost >= 0),
  consultancy_unit text not null default 'gun' check (consultancy_unit in ('gun','saat')),
  consultancy_unit_price numeric(14,2) check (consultancy_unit_price is null or consultancy_unit_price >= 0),
  warranty_months integer not null default 0 check (warranty_months between 0 and 240),
  warranty_end date,
  maintenance_cost numeric(14,2) check (maintenance_cost is null or maintenance_cost >= 0),
  maintenance_period text not null default 'yillik' check (maintenance_period in ('aylik','3aylik','6aylik','yillik')),
  maintenance_start date,
  maintenance_end date,
  is_active boolean not null default true,
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists vendor_products_vendor on public.vendor_products(vendor_id);
create index if not exists vendor_products_item on public.vendor_products(work_item_id);

create or replace function app.product_rules() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.currency = 'TRY' then new.fx_rate := 1; end if;
  -- garanti bitişi = alım tarihi + garanti ayı; bakım, garanti bitince otomatik başlar
  if new.purchase_date is not null then
    new.warranty_end := case when new.warranty_months > 0
      then (new.purchase_date + make_interval(months => new.warranty_months))::date else null end;
    new.maintenance_start := coalesce(new.warranty_end, new.purchase_date);
  else
    new.warranty_end := null; new.maintenance_start := null;
  end if;
  if tg_op = 'UPDATE' then new.created_by := old.created_by; end if;
  return new;
end $$;
create trigger product_rules before insert or update on public.vendor_products for each row execute function app.product_rules();
create trigger touch before update on public.vendor_products for each row execute function app.touch();
create trigger audit after insert or update or delete on public.vendor_products for each row execute function app.audit();

alter table public.vendor_products enable row level security;
create policy sel on public.vendor_products for select to authenticated using ((select app.is_active()));
create policy ins on public.vendor_products for insert to authenticated with check (
  (select app.is_admin()) or (select app.is_manager()) or (work_item_id is not null and app.can_edit_item(work_item_id)));
create policy upd on public.vendor_products for update to authenticated
  using ((select app.is_admin()) or (select app.is_manager()) or (work_item_id is not null and app.can_edit_item(work_item_id)))
  with check ((select app.is_admin()) or (select app.is_manager()) or (work_item_id is not null and app.can_edit_item(work_item_id)));
create policy del on public.vendor_products for delete to authenticated using ((select app.is_admin()) or (select app.is_manager()));

-- 5) KALEM BAZLI CİHAZLAR (ör. CCTV kameraları)
alter table public.assets drop constraint if exists assets_asset_type_check;
alter table public.assets add constraint assets_asset_type_check check (asset_type in
  ('yazici','el_terminali','barkod_okuyucu','masaustu','dizustu','mobil','kamera','nvr','sunucu','ag_cihazi','ups','lisansli_cihaz','diger'));
alter table public.assets alter column asset_tag drop not null;
alter table public.assets
  add column if not exists work_item_id uuid references public.work_items(id) on delete set null,
  add column if not exists product_id uuid references public.vendor_products(id) on delete set null,
  add column if not exists warranty_months integer check (warranty_months is null or warranty_months between 0 and 240),
  add column if not exists fx_rate numeric(14,6) not null default 1 check (fx_rate > 0),
  add column if not exists notes text;
alter table public.assets drop constraint if exists assets_currency_chk;
alter table public.assets add constraint assets_currency_chk check (currency in ('TRY','USD','EUR','GBP'));
create index if not exists assets_item on public.assets(work_item_id);

create or replace function app.asset_rules() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.company_id is null then
    select company_id into new.company_id from public.work_items where id = new.work_item_id;
    if new.company_id is null then select id into new.company_id from public.companies order by created_at limit 1; end if;
  end if;
  if new.currency = 'TRY' then new.fx_rate := 1; end if;
  if new.warranty_months is not null and new.purchase_date is not null then
    new.warranty_start := coalesce(new.warranty_start, new.purchase_date);
    new.warranty_end := (new.warranty_start + make_interval(months => new.warranty_months))::date;
  end if;
  return new;
end $$;
drop trigger if exists asset_rules on public.assets;
create trigger asset_rules before insert or update on public.assets for each row execute function app.asset_rules();
create policy del on public.assets for delete to authenticated using ((select app.is_admin()) or (select app.is_manager())
  or (work_item_id is not null and app.can_edit_item(work_item_id)));

-- tarihçe: ekip, kayda bağlı ürün ve cihaz değişikliklerini görebilsin
drop policy if exists team_history on public.audit_logs;
create policy team_history on public.audit_logs for select to authenticated using (
  (select app.is_active()) and table_name in ('work_items','work_assignees','work_notes','change_requests','procurement_requests','vendor_products','assets','vendors'));

-- (uygulandı) yetkiler
grant select, insert, update, delete on public.vendor_products to authenticated;
grant select on public.fx_rates to authenticated;
revoke truncate, references, trigger on public.vendor_products, public.fx_rates from anon, authenticated;
revoke all on public.vendor_products, public.fx_rates from anon;
grant delete on public.assets to authenticated;
alter function app.ref_prefix(text) set search_path = '';
