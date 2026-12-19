-- masraf_yeri_pyi_yapisi (Supabase migration 20261215075714)
-- Masraf yeri (cost_centers) üst kırılımları
alter table public.cost_centers
  add column if not exists fin_center_code text,
  add column if not exists fin_center_name text,
  add column if not exists profit_center_code text,
  add column if not exists profit_center_name text,
  add column if not exists umbrella_code text,
  add column if not exists umbrella_name text,
  add column if not exists gl_account text;

-- PYI proje kodları
create table if not exists public.cost_projects (
  id uuid primary key default gen_random_uuid(),
  code text not null,
  name text not null,
  umbrella_code text,
  umbrella_name text,
  is_active boolean not null default true,
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists cost_projects_code_uq on public.cost_projects (lower(trim(code)));

-- masraf yeri <-> PYI (çoka çok)
create table if not exists public.cost_center_projects (
  cost_center_id uuid not null references public.cost_centers(id) on delete cascade,
  project_id uuid not null references public.cost_projects(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (cost_center_id, project_id)
);
create index if not exists ccp_project on public.cost_center_projects (project_id);

alter table public.cost_projects enable row level security;
alter table public.cost_center_projects enable row level security;
create policy sel on public.cost_projects for select to authenticated using ((select app.is_active()));
create policy ins on public.cost_projects for insert to authenticated with check ((select app.is_manager()));
create policy upd on public.cost_projects for update to authenticated using ((select app.is_manager())) with check ((select app.is_manager()));
create policy del on public.cost_projects for delete to authenticated using ((select app.is_manager()));
create policy sel on public.cost_center_projects for select to authenticated using ((select app.is_active()));
create policy ins on public.cost_center_projects for insert to authenticated with check ((select app.is_manager()));
create policy del on public.cost_center_projects for delete to authenticated using ((select app.is_manager()));
revoke all on public.cost_projects, public.cost_center_projects from anon;
revoke truncate, references, trigger on public.cost_projects, public.cost_center_projects from authenticated;
grant select, insert, update, delete on public.cost_projects to authenticated;
grant select, insert, delete on public.cost_center_projects to authenticated;
create trigger audit after insert or update or delete on public.cost_projects for each row execute function app.audit();
create trigger touch before update on public.cost_projects for each row execute function app.touch();

-- dağıtım satırına PYI
alter table public.cost_allocations add column if not exists cost_project_id uuid references public.cost_projects(id) on delete restrict;
create index if not exists cost_alloc_prj on public.cost_allocations (cost_project_id);
drop index if exists public.cost_alloc_uq;
create unique index cost_alloc_uq on public.cost_allocations (target, target_id, cost_center_id, coalesce(cost_project_id, '00000000-0000-0000-0000-000000000000'::uuid));

create or replace function app.alloc_rules() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.target = 'kalem' then select work_item_id into new.work_item_id from public.request_lines where id = new.request_line_id;
  elsif new.target = 'urun' then select work_item_id into new.work_item_id from public.vendor_products where id = new.product_id;
  elsif new.target = 'cihaz' then select coalesce(a.work_item_id, p.work_item_id) into new.work_item_id from public.assets a left join public.vendor_products p on p.id = a.product_id where a.id = new.asset_id;
  end if;
  if new.cost_project_id is not null and not exists (select 1 from public.cost_center_projects where cost_center_id = new.cost_center_id and project_id = new.cost_project_id) then
    raise exception 'Seçilen PYI proje kodu bu masraf yerine bağlı değil.' using errcode = '23514';
  end if;
  return new;
end $$;

create or replace function public.set_cost_allocation(p_target text, p_target_id uuid, p_rows jsonb)
returns void language plpgsql set search_path = '' as $$
begin
  if p_target not in ('kayit','kalem','urun','cihaz') then raise exception 'Geçersiz hedef'; end if;
  delete from public.cost_allocations where target = p_target and target_id = p_target_id;
  insert into public.cost_allocations (target, work_item_id, request_line_id, product_id, asset_id, cost_center_id, cost_project_id, percent)
  select p_target,
         case when p_target = 'kayit' then p_target_id end,
         case when p_target = 'kalem' then p_target_id end,
         case when p_target = 'urun'  then p_target_id end,
         case when p_target = 'cihaz' then p_target_id end,
         r.cost_center_id, r.cost_project_id, r.percent
  from jsonb_to_recordset(coalesce(p_rows, '[]'::jsonb)) as r(cost_center_id uuid, cost_project_id uuid, percent numeric);
end $$;

-- rapora PYI sütunu
do $$ declare d text; begin
  d := pg_get_viewdef('public.cost_report'::regclass, true);
  d := replace(d, 'AS allocated_try
   FROM src s', 'AS allocated_try,
    al.cost_project_id
   FROM src s');
  if position('al.cost_project_id' in d) = 0 then raise exception 'view patch failed'; end if;
  execute 'create or replace view public.cost_report with (security_invoker = on) as ' || rtrim(d, ';');
end $$;

-- ekip geçmişi
alter policy team_history on public.audit_logs using (( SELECT app.is_active() AS is_active) AND (table_name = ANY (ARRAY['work_items','work_assignees','work_notes','change_requests','procurement_requests','vendor_products','assets','vendors','request_lines','catalog_items','catalog_prices','cost_centers','cost_allocations','consultancy_logs','cost_projects'])));
