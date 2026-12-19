-- virtual_cost_center_dist (Supabase migration 20261217104618)
alter table public.cost_centers add column if not exists is_virtual boolean not null default false,
  add column if not exists dist_basis text not null default 'yuzde' check (dist_basis in ('yuzde','ciro','kisi'));

create table if not exists public.cost_center_dist (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references public.cost_centers(id) on delete cascade,
  receiver_id uuid not null references public.cost_centers(id) on delete restrict,
  weight numeric(18,4) not null check (weight > 0),
  created_at timestamptz not null default now(),
  updated_by uuid,
  unique (sender_id, receiver_id),
  check (sender_id <> receiver_id)
);
create index if not exists cost_center_dist_recv on public.cost_center_dist(receiver_id);
alter table public.cost_center_dist enable row level security;
drop policy if exists sel on public.cost_center_dist;
create policy sel on public.cost_center_dist for select to authenticated using ((select app.is_active()));
revoke all on public.cost_center_dist from anon, authenticated;
grant select on public.cost_center_dist to authenticated;
grant select, insert, update, delete on public.cost_center_dist to service_role;

create or replace function public.set_cc_dist(p_sender uuid, p_virtual boolean, p_basis text, p_rows jsonb)
returns void language plpgsql security definer set search_path = public, app as $f$
declare r jsonb; rid uuid; w numeric;
begin
  if not app.is_manager() then raise exception 'Dağıtım anahtarını yalnızca yönetici tanımlayabilir'; end if;
  if not exists (select 1 from cost_centers where id = p_sender) then raise exception 'Masraf merkezi bulunamadı'; end if;
  if p_basis not in ('yuzde','ciro','kisi') then raise exception 'Geçersiz dağıtım esası'; end if;
  if p_virtual and exists (select 1 from cost_center_dist where receiver_id = p_sender) then
    raise exception 'Bu masraf merkezi başka bir sanal merkezin alıcısı; önce oradan çıkarın';
  end if;
  update cost_centers set is_virtual = p_virtual, dist_basis = p_basis, updated_at = now() where id = p_sender;
  delete from cost_center_dist where sender_id = p_sender;
  if not p_virtual then return; end if;
  for r in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    rid := (r->>'receiver_id')::uuid; w := (r->>'weight')::numeric;
    if rid is null or w is null or w <= 0 then continue; end if;
    if rid = p_sender then raise exception 'Sanal merkez kendisine dağıtılamaz'; end if;
    if exists (select 1 from cost_centers where id = rid and is_virtual) then
      raise exception 'Alıcı masraf merkezi sanal olamaz (%)', (select code from cost_centers where id = rid);
    end if;
    insert into cost_center_dist(sender_id, receiver_id, weight, updated_by) values (p_sender, rid, w, auth.uid())
      on conflict (sender_id, receiver_id) do update set weight = cost_center_dist.weight + excluded.weight;
  end loop;
end $f$;
revoke all on function public.set_cc_dist(uuid, boolean, text, jsonb) from public, anon;
grant execute on function public.set_cc_dist(uuid, boolean, text, jsonb) to authenticated;

-- Kişi sayısı esası: en son IT faturası dönemindeki personel sayısı
create or replace function public.cc_headcount()
returns table(cost_center_id uuid, people integer, period date) language sql stable security definer set search_path = public, app as $f$
  with lp as (select p.id, p.period from itf_periods p where exists (select 1 from itf_people x where x.period_id = p.id) order by p.period desc limit 1)
  select x.cost_center_id, count(*)::int, lp.period from itf_people x join lp on lp.id = x.period_id
  where app.is_active() and x.cost_center_id is not null group by x.cost_center_id, lp.period
$f$;
revoke all on function public.cc_headcount() from public, anon;
grant execute on function public.cc_headcount() to authenticated;

create or replace view public.cost_report_dist with (security_invoker = true) as
select r.kind, r.source_id, r.item_id, r.category, r.phase, r.recurring, r.label, r.amount_try, r.cost_date,
  r.allocation_source, r.allocation_target_id,
  coalesce(d.receiver_id, r.cost_center_id) as cost_center_id,
  case when d.receiver_id is null then r.percent else round(r.percent * d.share, 4) end as percent,
  case when d.receiver_id is null then r.allocated_try else round(r.allocated_try * d.share, 2) end as allocated_try,
  r.cost_project_id,
  case when d.receiver_id is null then null else r.cost_center_id end as dist_from_cc_id,
  d.share as dist_ratio
from public.cost_report r
left join public.cost_centers c on c.id = r.cost_center_id and c.is_virtual
left join lateral (select x.receiver_id, x.weight / sum(x.weight) over () as share
                   from public.cost_center_dist x where x.sender_id = c.id) d on true;
grant select on public.cost_report_dist to authenticated;

create or replace view public.itf_alloc_dist with (security_invoker = true) as
select a.period_id, a.period, a.service_id,
  coalesce(d.receiver_id, a.cost_center_id) as cost_center_id, a.cost_project_id, a.linked,
  case when d.receiver_id is null then a.users else 0 end as users,
  case when d.receiver_id is null then a.amount else round(a.amount * d.share, 2) end as amount,
  case when d.receiver_id is null then null else a.cost_center_id end as dist_from_cc_id,
  d.share as dist_ratio
from public.itf_alloc a
left join public.cost_centers c on c.id = a.cost_center_id and c.is_virtual
left join lateral (select x.receiver_id, x.weight / sum(x.weight) over () as share
                   from public.cost_center_dist x where x.sender_id = c.id) d on true;
grant select on public.itf_alloc_dist to authenticated;
