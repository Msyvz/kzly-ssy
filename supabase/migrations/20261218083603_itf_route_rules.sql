-- itf_route_rules (Supabase migration 20261218083603)
create table if not exists public.itf_route (
  id uuid primary key default gen_random_uuid(),
  period_id uuid references public.itf_periods(id) on delete cascade,
  service_id uuid references public.itf_services(id) on delete cascade,
  from_cc_id uuid references public.cost_centers(id) on delete cascade,
  to_cc_id uuid not null references public.cost_centers(id) on delete restrict,
  note text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  check (service_id is not null or from_cc_id is not null),
  check (from_cc_id is distinct from to_cc_id)
);
alter table public.itf_route enable row level security;
drop policy if exists itf_route_mgr on public.itf_route;
create policy itf_route_mgr on public.itf_route for all to authenticated using (app.is_manager()) with check (app.is_manager());
revoke all on public.itf_route from anon;
grant select, insert, update, delete on public.itf_route to authenticated, service_role;

-- Otomatik dağılım + yönlendirme kuralları (en özel kural geçerli: dönem > hizmet > masraf yeri)
create or replace view public.itf_alloc_routed with (security_invoker = true) as
select a.period_id, a.period, a.service_id,
  coalesce(r.to_cc_id, a.cost_center_id) as cost_center_id,
  case when r.id is null then a.cost_project_id else null end as cost_project_id,
  a.linked, a.users, a.amount,
  case when r.id is null then null else a.cost_center_id end as routed_from_cc_id,
  r.id as route_id
from public.itf_alloc a
left join lateral (
  select x.id, x.to_cc_id from public.itf_route x
  where not a.linked
    and (x.period_id is null or x.period_id = a.period_id)
    and (x.service_id is null or x.service_id = a.service_id)
    and (x.from_cc_id is null or x.from_cc_id = a.cost_center_id)
  order by (x.period_id is not null)::int * 4 + (x.service_id is not null)::int * 2 + (x.from_cc_id is not null)::int desc, x.created_at desc
  limit 1) r on true;
grant select on public.itf_alloc_routed to authenticated;

drop view if exists public.itf_alloc_dist;
create view public.itf_alloc_dist with (security_invoker = true) as
select a.period_id, a.period, a.service_id,
  coalesce(d.receiver_id, a.cost_center_id) as cost_center_id, a.cost_project_id, a.linked,
  case when d.receiver_id is null then a.users else 0 end as users,
  case when d.receiver_id is null then a.amount else round(a.amount * d.share, 2) end as amount,
  case when d.receiver_id is null then null else a.cost_center_id end as dist_from_cc_id,
  d.share as dist_ratio, a.routed_from_cc_id, a.route_id
from public.itf_alloc_routed a
left join public.cost_centers c on c.id = a.cost_center_id and c.is_virtual
left join lateral (select x.receiver_id, x.weight / sum(x.weight) over () as share
                   from public.cost_center_dist x where x.sender_id = c.id) d on true;
grant select on public.itf_alloc_dist to authenticated;
