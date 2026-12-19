-- katalog_tedarikci_fiyatlari (Supabase migration 20261214191653)
create table public.catalog_prices (
  id uuid primary key default gen_random_uuid(),
  catalog_item_id uuid not null references public.catalog_items(id) on delete cascade,
  vendor_id uuid references public.vendors(id) on delete cascade,
  acquisition text not null default 'satin' check (acquisition in ('satin','kira')),
  rent_period text check (rent_period in ('aylik','yillik')),
  unit_price numeric(14,2) not null check (unit_price >= 0),
  currency text not null default 'TRY' check (currency in ('TRY','USD','EUR','GBP')),
  price_date date not null default current_date,
  notes text,
  created_by uuid default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint catalog_prices_rent_chk check ((acquisition = 'satin' and rent_period is null) or (acquisition = 'kira' and rent_period is not null))
);
create unique index catalog_prices_uq on public.catalog_prices (catalog_item_id, coalesce(vendor_id, '00000000-0000-0000-0000-000000000000'::uuid), acquisition, coalesce(rent_period, ''));
create index catalog_prices_vendor on public.catalog_prices (vendor_id);
alter table public.catalog_prices enable row level security;
create policy sel on public.catalog_prices for select to authenticated using ((select app.is_active()));
create policy ins on public.catalog_prices for insert to authenticated with check ((select app.is_active()));
create policy upd on public.catalog_prices for update to authenticated using ((select app.is_active())) with check ((select app.is_active()));
create policy del on public.catalog_prices for delete to authenticated using ((select app.is_manager()) or created_by = auth.uid());
create trigger touch before update on public.catalog_prices for each row execute function app.touch();
create trigger audit after insert or update or delete on public.catalog_prices for each row execute function app.audit();
revoke all on public.catalog_prices from anon;
grant select, insert, update, delete on public.catalog_prices to authenticated;
revoke truncate, references, trigger on public.catalog_prices from authenticated;

-- talep kalemine tedarikçi
alter table public.request_lines add column vendor_id uuid references public.vendors(id) on delete set null;
create index request_lines_vendor on public.request_lines (vendor_id);

-- mevcut veriyi taşı
insert into public.catalog_prices (catalog_item_id, vendor_id, acquisition, rent_period, unit_price, currency, price_date, created_by)
select id, vendor_id, coalesce(acquisition, 'satin'), case when acquisition = 'kira' then coalesce(rent_period, 'aylik') end, unit_price, coalesce(currency, 'TRY'), coalesce(price_date, current_date), created_by
from public.catalog_items where unit_price is not null;
update public.request_lines rl set vendor_id = c.vendor_id from public.catalog_items c where c.id = rl.catalog_item_id and rl.vendor_id is null;

-- talepte girilen fiyat: o tedarikçinin fiyatını ekle / güncelle (diğer tedarikçilerinkine dokunma)
create or replace function app.request_line_rules() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.fx_rate := app.fx_fix(new.currency, new.fx_rate, current_date);
  if new.acquisition = 'satin' then new.rent_period := null; new.rent_term := null; end if;
  if new.catalog_item_id is not null and new.unit_price is not null then
    insert into public.catalog_prices as cp (catalog_item_id, vendor_id, acquisition, rent_period, unit_price, currency, price_date)
    values (new.catalog_item_id, new.vendor_id, coalesce(new.acquisition, 'satin'), case when new.acquisition = 'kira' then coalesce(new.rent_period, 'aylik') end, new.unit_price, coalesce(new.currency, 'TRY'), current_date)
    on conflict (catalog_item_id, coalesce(vendor_id, '00000000-0000-0000-0000-000000000000'::uuid), acquisition, coalesce(rent_period, ''))
    do update set unit_price = excluded.unit_price, currency = excluded.currency, price_date = current_date
      where cp.unit_price is distinct from excluded.unit_price or cp.currency is distinct from excluded.currency;
    -- katalogdaki "son fiyat" bilgisi
    update public.catalog_items c set unit_price = new.unit_price, currency = new.currency, price_date = current_date,
           acquisition = new.acquisition, rent_period = new.rent_period, vendor_id = new.vendor_id
     where c.id = new.catalog_item_id and (c.unit_price is distinct from new.unit_price or c.currency is distinct from new.currency
           or c.acquisition is distinct from new.acquisition or c.rent_period is distinct from new.rent_period or c.vendor_id is distinct from new.vendor_id);
  end if;
  return new;
end $$;

drop policy team_history on public.audit_logs;
create policy team_history on public.audit_logs for select to authenticated using ((select app.is_active()) and table_name = any (array['work_items','work_assignees','work_notes','change_requests','procurement_requests','vendor_products','assets','vendors','request_lines','catalog_items','catalog_prices','cost_centers','cost_allocations','consultancy_logs']));
