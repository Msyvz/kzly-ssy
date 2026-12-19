-- danismanlik_para_birimi (Supabase migration 20261214191242)
alter table public.vendor_products add column consultancy_currency text check (consultancy_currency in ('TRY','USD','EUR','GBP'));
-- mevcut kayıtlar: fiyat tedarikçi kartından kopyalanmışsa tedarikçinin para birimi, değilse ürünün para birimi
update public.vendor_products vp set consultancy_currency = case
    when v.effort_unit_price is not null and vp.consultancy_unit_price = v.effort_unit_price and v.effort_currency is not null then v.effort_currency
    else vp.currency end
  from public.vendors v where v.id = vp.vendor_id and vp.consultancy_unit_price is not null;

create or replace function app.consult_rules() returns trigger language plpgsql security definer set search_path = '' as $$
declare p public.vendor_products;
begin
  select * into p from public.vendor_products where id = new.product_id;
  if tg_op = 'INSERT' or new.product_id is distinct from old.product_id then
    new.unit := coalesce(new.unit, p.consultancy_unit, 'gun');
    new.unit_price := coalesce(new.unit_price, p.consultancy_unit_price);
    new.currency := coalesce(new.currency, p.consultancy_currency, p.currency, 'TRY');
  end if;
  if new.unit_price is null then raise exception 'Bu ürün için danışmanlık birim fiyatı girilmemiş. Önce ürün kartına danışmanlık fiyatını girin.' using errcode = '23514'; end if;
  if new.work_item_id is null then new.work_item_id := p.work_item_id; end if;
  new.fx_rate := app.fx_fix(new.currency, new.fx_rate, new.work_date);
  return new;
end $$;
