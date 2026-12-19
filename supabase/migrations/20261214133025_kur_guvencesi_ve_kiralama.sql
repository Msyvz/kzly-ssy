-- kur_guvencesi_ve_kiralama (Supabase migration 20261214133025)
-- dövizli tutarda kur boş/1 ise o günün (yoksa en yakın önceki) TCMB kurunu kullan
create or replace function app.fx_fix(p_cur text, p_rate numeric, p_date date default current_date) returns numeric
language plpgsql stable security definer set search_path = '' as $$
declare r numeric;
begin
  if p_cur is null or p_cur = 'TRY' then return 1; end if;
  if p_rate is not null and p_rate > 1 then return p_rate; end if;
  select forex_selling into r from public.fx_rates where currency = p_cur and rate_date <= coalesce(p_date, current_date) order by rate_date desc limit 1;
  if r is null then raise exception 'Döviz kuru girilmeli (% için kur bulunamadı)', p_cur; end if;
  return r;
end $$;
revoke all on function app.fx_fix(text, numeric, date) from public, anon;

-- kiralama alanları
alter table public.request_lines
  add column if not exists acquisition text not null default 'satin' check (acquisition in ('satin', 'kira')),
  add column if not exists rent_period text check (rent_period in ('aylik', 'yillik')),
  add column if not exists rent_term integer check (rent_term is null or rent_term between 1 and 600);
alter table public.request_lines drop column line_total, drop column line_total_try;
alter table public.request_lines alter column fx_rate drop not null;
alter table public.request_lines
  add column line_total numeric(16,2) generated always as (round(quantity * unit_price * case when acquisition = 'kira' then coalesce(rent_term, 1) else 1 end, 2)) stored,
  add column line_total_try numeric(16,2) generated always as (round(quantity * unit_price * case when acquisition = 'kira' then coalesce(rent_term, 1) else 1 end * coalesce(fx_rate, 1), 2)) stored;
alter table public.request_lines add constraint request_lines_rent_chk check (acquisition = 'satin' or (rent_period is not null and rent_term is not null));

alter table public.catalog_items
  add column if not exists acquisition text not null default 'satin' check (acquisition in ('satin', 'kira')),
  add column if not exists rent_period text check (rent_period in ('aylik', 'yillik'));

create or replace function app.request_line_rules() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.fx_rate := app.fx_fix(new.currency, new.fx_rate, current_date);
  if new.acquisition = 'satin' then new.rent_period := null; new.rent_term := null; end if;
  if new.catalog_item_id is not null then
    update public.catalog_items c set unit_price = new.unit_price, currency = new.currency, price_date = current_date,
           acquisition = new.acquisition, rent_period = new.rent_period
     where c.id = new.catalog_item_id and (c.unit_price is distinct from new.unit_price or c.currency is distinct from new.currency
           or c.acquisition is distinct from new.acquisition or c.rent_period is distinct from new.rent_period);
  end if;
  return new;
end $$;

-- aynı güvence: sistem/ürün, cihaz ve geliştirme talepleri
create or replace function app.product_rules() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.fx_rate := app.fx_fix(new.currency, new.fx_rate, new.purchase_date);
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
create or replace function app.asset_rules() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.company_id is null then
    select company_id into new.company_id from public.work_items where id = new.work_item_id;
    if new.company_id is null then select id into new.company_id from public.companies order by created_at limit 1; end if;
  end if;
  new.fx_rate := app.fx_fix(new.currency, new.fx_rate, new.purchase_date);
  if new.warranty_months is not null and new.purchase_date is not null then
    new.warranty_start := coalesce(new.warranty_start, new.purchase_date);
    new.warranty_end := (new.warranty_start + make_interval(months => new.warranty_months))::date;
  end if;
  return new;
end $$;
create or replace function app.cr_cost() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.request_kind in ('donanim', 'lisans') then
    new.currency := 'TRY'; new.fx_rate := 1; new.effort_unit_price := null;
    new.estimated_cost := (select sum(line_total_try) from public.request_lines where work_item_id = new.work_item_id);
    return new;
  end if;
  if (new.estimated_cost is not null or new.actual_cost is not null or new.effort_unit_price is not null) then
    new.fx_rate := app.fx_fix(new.currency, new.fx_rate, current_date);
  elsif new.currency = 'TRY' then new.fx_rate := 1; end if;
  if new.effort_unit_price is not null then
    new.estimated_cost := case when new.estimated_effort_days is null then null else round(new.estimated_effort_days * new.effort_unit_price, 2) end;
    new.actual_cost    := case when new.actual_effort_days    is null then null else round(new.actual_effort_days    * new.effort_unit_price, 2) end;
  end if;
  return new;
end $$;

-- hatalı kaydedilen dövizli kalemleri düzelt (kayıt günündeki TCMB kuruyla)
update public.request_lines l set fx_rate = app.fx_fix(l.currency, null, l.created_at::date) where l.currency <> 'TRY' and l.fx_rate <= 1;
