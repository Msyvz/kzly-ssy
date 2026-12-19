-- masraf_merkezleri (Supabase migration 20261214185134)
-- 1) Masraf merkezleri
create table public.cost_centers (
  id uuid primary key default gen_random_uuid(),
  code text not null check (length(trim(code)) > 0),
  name text not null check (length(trim(name)) > 0),
  unit text,
  notes text,
  is_active boolean not null default true,
  created_by uuid default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index cost_centers_code_uq on public.cost_centers (lower(trim(code)));
alter table public.cost_centers enable row level security;
create policy sel on public.cost_centers for select to authenticated using ((select app.is_active()));
create policy ins on public.cost_centers for insert to authenticated with check ((select app.is_manager()));
create policy upd on public.cost_centers for update to authenticated using ((select app.is_manager())) with check ((select app.is_manager()));
create policy del on public.cost_centers for delete to authenticated using ((select app.is_manager()));
create trigger touch before update on public.cost_centers for each row execute function app.touch();
create trigger audit after insert or update or delete on public.cost_centers for each row execute function app.audit();

-- 2) Dağılımlar: kayıt (proje/alt proje/talep) varsayılanı veya tek bir kalem/ürün/cihaz için özel dağılım
create table public.cost_allocations (
  id uuid primary key default gen_random_uuid(),
  target text not null check (target in ('kayit','kalem','urun','cihaz')),
  work_item_id uuid references public.work_items(id) on delete cascade,
  request_line_id uuid references public.request_lines(id) on delete cascade,
  product_id uuid references public.vendor_products(id) on delete cascade,
  asset_id uuid references public.assets(id) on delete cascade,
  target_id uuid generated always as (coalesce(request_line_id, product_id, asset_id, case when target = 'kayit' then work_item_id end)) stored,
  cost_center_id uuid not null references public.cost_centers(id) on delete restrict,
  percent numeric(7,4) not null check (percent > 0 and percent <= 100),
  created_by uuid default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint cost_alloc_target_chk check (
    (target = 'kayit' and work_item_id is not null and request_line_id is null and product_id is null and asset_id is null) or
    (target = 'kalem' and request_line_id is not null and product_id is null and asset_id is null) or
    (target = 'urun'  and product_id is not null and request_line_id is null and asset_id is null) or
    (target = 'cihaz' and asset_id is not null and request_line_id is null and product_id is null))
);
create unique index cost_alloc_uq on public.cost_allocations (target, target_id, cost_center_id);
create index cost_alloc_tgt on public.cost_allocations (target, target_id);
create index cost_alloc_cc on public.cost_allocations (cost_center_id);
create index cost_alloc_wi on public.cost_allocations (work_item_id);

-- kalem/ürün/cihaz dağılımında, yetki kontrolü için bağlı kaydı otomatik doldur
create or replace function app.alloc_rules() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.target = 'kalem' then select work_item_id into new.work_item_id from public.request_lines where id = new.request_line_id;
  elsif new.target = 'urun' then select work_item_id into new.work_item_id from public.vendor_products where id = new.product_id;
  elsif new.target = 'cihaz' then select coalesce(a.work_item_id, p.work_item_id) into new.work_item_id from public.assets a left join public.vendor_products p on p.id = a.product_id where a.id = new.asset_id;
  end if;
  return new;
end $$;
create trigger alloc_rules before insert or update on public.cost_allocations for each row execute function app.alloc_rules();

-- bir dağılımın toplamı %100 olmalı (işlem sonunda kontrol)
create or replace function app.alloc_sum_chk() returns trigger language plpgsql security definer set search_path = '' as $$
declare r record; t numeric;
begin
  r := coalesce(new, old);
  select coalesce(sum(percent), 0) into t from public.cost_allocations where target = r.target and target_id = r.target_id;
  if t <> 0 and abs(t - 100) > 0.01 then
    raise exception 'Masraf merkezi dağılımının toplamı %%100 olmalı (şu an %%%).', round(t, 2) using errcode = '23514';
  end if;
  return null;
end $$;
create constraint trigger alloc_sum after insert or update or delete on public.cost_allocations
  deferrable initially deferred for each row execute function app.alloc_sum_chk();

alter table public.cost_allocations enable row level security;
create policy sel on public.cost_allocations for select to authenticated using ((select app.is_active()));
create policy ins on public.cost_allocations for insert to authenticated with check ((select app.is_manager()) or (work_item_id is not null and app.can_edit_item(work_item_id)));
create policy upd on public.cost_allocations for update to authenticated using ((select app.is_manager()) or (work_item_id is not null and app.can_edit_item(work_item_id))) with check ((select app.is_manager()) or (work_item_id is not null and app.can_edit_item(work_item_id)));
create policy del on public.cost_allocations for delete to authenticated using ((select app.is_manager()) or (work_item_id is not null and app.can_edit_item(work_item_id)));
create trigger touch before update on public.cost_allocations for each row execute function app.touch();
create trigger audit after insert or update or delete on public.cost_allocations for each row execute function app.audit();

-- 3) Dağılımı tek seferde kaydet (boş liste = özel dağılımı kaldır, varsayılana dön)
create or replace function public.set_cost_allocation(p_target text, p_target_id uuid, p_rows jsonb)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  if p_target not in ('kayit','kalem','urun','cihaz') then raise exception 'Geçersiz hedef'; end if;
  delete from public.cost_allocations where target = p_target and target_id = p_target_id;
  insert into public.cost_allocations (target, work_item_id, request_line_id, product_id, asset_id, cost_center_id, percent)
  select p_target,
         case when p_target = 'kayit' then p_target_id end,
         case when p_target = 'kalem' then p_target_id end,
         case when p_target = 'urun'  then p_target_id end,
         case when p_target = 'cihaz' then p_target_id end,
         r.cost_center_id, r.percent
  from jsonb_to_recordset(coalesce(p_rows, '[]'::jsonb)) as r(cost_center_id uuid, percent numeric);
end $$;

-- 4) En yakın dağılımı olan kayıt (kendisi ya da üst kayıtlarından biri)
create or replace function app.alloc_item(item uuid) returns uuid language sql stable security definer set search_path = '' as $$
  with recursive up as (
    select w.id, w.parent_id, 0 as d from public.work_items w where w.id = item
    union all
    select w.id, w.parent_id, up.d + 1 from public.work_items w join up on w.id = up.parent_id where up.d < 20)
  select up.id from up where exists (select 1 from public.cost_allocations c where c.target = 'kayit' and c.target_id = up.id) order by up.d limit 1
$$;

-- döviz → TL çarpanı (hata vermeyen sürüm, rapor için)
create or replace function app.rate_try(cur text, rate numeric) returns numeric language sql stable security definer set search_path = '' as $$
  select case when cur is null or cur = 'TRY' then 1
              when rate > 1 then rate
              else (select forex_selling from public.fx_rates where currency = cur order by rate_date desc limit 1) end
$$;

-- 5) Maliyet raporu: her bedel, geçerli masraf merkezi dağılımıyla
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

-- 6) Yetkiler
revoke all on public.cost_centers, public.cost_allocations, public.cost_report from anon;
grant select, insert, update, delete on public.cost_centers, public.cost_allocations to authenticated;
revoke truncate, references, trigger on public.cost_centers, public.cost_allocations from authenticated;
grant select on public.cost_report to authenticated;
revoke execute on function public.set_cost_allocation(text, uuid, jsonb) from public, anon;
grant execute on function public.set_cost_allocation(text, uuid, jsonb) to authenticated;

-- geçmişte görünsün
drop policy team_history on public.audit_logs;
create policy team_history on public.audit_logs for select to authenticated using ((select app.is_active()) and table_name = any (array['work_items','work_assignees','work_notes','change_requests','procurement_requests','vendor_products','assets','vendors','request_lines','catalog_items','cost_centers','cost_allocations']));
