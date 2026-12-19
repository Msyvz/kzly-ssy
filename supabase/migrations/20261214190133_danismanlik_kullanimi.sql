-- danismanlik_kullanimi (Supabase migration 20261214190133)
create table public.consultancy_logs (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.vendor_products(id) on delete cascade,
  work_item_id uuid references public.work_items(id) on delete set null,
  work_date date not null default current_date,
  quantity numeric(10,2) not null check (quantity > 0),
  unit text check (unit in ('gun','saat')),
  unit_price numeric(14,2) check (unit_price >= 0),
  currency text,
  fx_rate numeric,
  amount numeric generated always as (round(quantity * unit_price, 2)) stored,
  description text,
  created_by uuid default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index consultancy_logs_product on public.consultancy_logs (product_id);
create index consultancy_logs_item on public.consultancy_logs (work_item_id);

-- birim, fiyat, para birimi üründen; proje boşsa ürünün projesi; kur güvencesi
create or replace function app.consult_rules() returns trigger language plpgsql security definer set search_path = '' as $$
declare p public.vendor_products;
begin
  select * into p from public.vendor_products where id = new.product_id;
  if tg_op = 'INSERT' or new.product_id is distinct from old.product_id then
    new.unit := coalesce(new.unit, p.consultancy_unit, 'gun');
    new.unit_price := coalesce(new.unit_price, p.consultancy_unit_price);
    new.currency := coalesce(new.currency, p.currency, 'TRY');
  end if;
  if new.unit_price is null then raise exception 'Bu ürün için danışmanlık birim fiyatı girilmemiş. Önce ürün kartına danışmanlık fiyatını girin.' using errcode = '23514'; end if;
  if new.work_item_id is null then new.work_item_id := p.work_item_id; end if;
  new.fx_rate := app.fx_fix(new.currency, new.fx_rate, new.work_date);
  return new;
end $$;
create trigger consult_rules before insert or update on public.consultancy_logs for each row execute function app.consult_rules();
create trigger touch before update on public.consultancy_logs for each row execute function app.touch();
create trigger audit after insert or update or delete on public.consultancy_logs for each row execute function app.audit();

alter table public.consultancy_logs enable row level security;
create policy sel on public.consultancy_logs for select to authenticated using ((select app.is_active()));
create policy ins on public.consultancy_logs for insert to authenticated with check ((select app.is_manager()) or (work_item_id is not null and app.can_edit_item(work_item_id)));
create policy upd on public.consultancy_logs for update to authenticated using ((select app.is_manager()) or (work_item_id is not null and app.can_edit_item(work_item_id))) with check ((select app.is_manager()) or (work_item_id is not null and app.can_edit_item(work_item_id)));
create policy del on public.consultancy_logs for delete to authenticated using ((select app.is_manager()) or (work_item_id is not null and app.can_edit_item(work_item_id)));

revoke all on public.consultancy_logs from anon;
grant select, insert, update, delete on public.consultancy_logs to authenticated;
revoke truncate, references, trigger on public.consultancy_logs from authenticated;

drop policy team_history on public.audit_logs;
create policy team_history on public.audit_logs for select to authenticated using ((select app.is_active()) and table_name = any (array['work_items','work_assignees','work_notes','change_requests','procurement_requests','vendor_products','assets','vendors','request_lines','catalog_items','cost_centers','cost_allocations','consultancy_logs']));

-- maliyet raporuna danışmanlık
create or replace view public.cost_report with (security_invoker = on) as
with src as (
  select 'kalem'::text as kind, rl.id as source_id, rl.work_item_id as item_id, null::uuid as product_id,
         case when cr.request_kind = 'lisans' then 'lisans' when rl.acquisition = 'kira' then 'kira' else 'donanim' end as category,
         'planlanan'::text as phase, false as recurring,
         coalesce(ci.name, rl.description, 'Kalem') as label, rl.line_total_try as amount_try,
         coalesce(cr.approval_date, w.created_at::date) as cost_date
  from public.request_lines rl
  join public.work_items w on w.id = rl.work_item_id
  left join public.change_requests cr on cr.work_item_id = rl.work_item_id
  left join public.catalog_items ci on ci.id = rl.catalog_item_id
  where w.is_deleted is not true
  union all
  select 'gelistirme', cr.id, cr.work_item_id, null, 'gelistirme', 'planlanan', false, 'Geliştirme eforu (tahmini)',
         round(cr.estimated_cost * app.rate_try(cr.currency, cr.fx_rate), 2), coalesce(cr.approval_date, w.created_at::date)
  from public.change_requests cr join public.work_items w on w.id = cr.work_item_id
  where w.is_deleted is not true and cr.request_kind = 'gelistirme' and cr.estimated_cost is not null
  union all
  select 'gelistirme', cr.id, cr.work_item_id, null, 'gelistirme', 'gerceklesen', false, 'Geliştirme eforu (gerçekleşen)',
         round(cr.actual_cost * app.rate_try(cr.currency, cr.fx_rate), 2), coalesce(cr.live_date, cr.approval_date, w.created_at::date)
  from public.change_requests cr join public.work_items w on w.id = cr.work_item_id
  where w.is_deleted is not true and cr.request_kind = 'gelistirme' and cr.actual_cost is not null
  union all
  select 'urun', vp.id, vp.work_item_id, vp.id, 'lisans', 'gerceklesen', false, vp.name || ' – lisans',
         round(vp.license_cost * app.rate_try(vp.currency, vp.fx_rate), 2), vp.purchase_date
  from public.vendor_products vp where vp.license_cost is not null and vp.license_cost <> 0
  union all
  select 'urun', vp.id, vp.work_item_id, vp.id, 'bakim', 'yillik', true, vp.name || ' – bakım (yıllık)',
         round(vp.maintenance_cost * (12.0 / case vp.maintenance_period when 'aylik' then 1 when '3aylik' then 3 when '6aylik' then 6 else 12 end) * app.rate_try(vp.currency, vp.fx_rate), 2),
         vp.maintenance_start
  from public.vendor_products vp
  where vp.maintenance_cost is not null and vp.maintenance_cost <> 0 and vp.is_active is not false and (vp.maintenance_end is null or vp.maintenance_end >= current_date)
  union all
  select 'cihaz', a.id, coalesce(a.work_item_id, p.work_item_id), a.product_id, 'cihaz', 'gerceklesen', false,
         concat_ws(' ', a.brand, a.model, case when a.serial_no is not null then '(' || a.serial_no || ')' end),
         round(a.purchase_cost * app.rate_try(a.currency, a.fx_rate), 2), a.purchase_date
  from public.assets a left join public.vendor_products p on p.id = a.product_id
  where a.purchase_cost is not null and a.purchase_cost <> 0
  union all
  select 'danismanlik', cl.id, coalesce(cl.work_item_id, vp.work_item_id), cl.product_id, 'danismanlik', 'gerceklesen', false,
         vp.name || ' – danışmanlık ' || trim(to_char(cl.quantity, 'FM999999990.##')) || case cl.unit when 'saat' then ' saat' else ' gün' end || coalesce(' · ' || cl.description, ''),
         round(cl.amount * app.rate_try(cl.currency, cl.fx_rate), 2), cl.work_date
  from public.consultancy_logs cl join public.vendor_products vp on vp.id = cl.product_id
)
select s.kind, s.source_id, s.item_id, s.category, s.phase, s.recurring, s.label, s.amount_try, s.cost_date,
       ch.how as allocation_source, ch.tid as allocation_target_id,
       al.cost_center_id, coalesce(al.percent, 100) as percent,
       round(s.amount_try * coalesce(al.percent, 100) / 100, 2) as allocated_try
from src s
left join lateral (
  select g.tgt, g.tid, g.how from (values
    (1, case s.kind when 'kalem' then 'kalem' when 'urun' then 'urun' when 'cihaz' then 'cihaz' end, s.source_id, 'ozel'),
    (2, 'urun', s.product_id, 'urun'),
    (3, 'kayit', app.alloc_item(s.item_id), 'kayit')
  ) as g(pr, tgt, tid, how)
  where g.tgt is not null and g.tid is not null
    and exists (select 1 from public.cost_allocations c where c.target = g.tgt and c.target_id = g.tid)
  order by g.pr limit 1
) ch on true
left join public.cost_allocations al on al.target = ch.tgt and al.target_id = ch.tid;
grant select on public.cost_report to authenticated;
revoke all on public.cost_report from anon;
