create table if not exists public.cc_budgets (
  id uuid primary key default gen_random_uuid(),
  year int not null check (year between 2000 and 2100),
  cost_center_id uuid not null references public.cost_centers(id) on delete cascade,
  amount_try numeric(16,2) not null check (amount_try >= 0),
  note text,
  updated_by uuid default auth.uid(),
  updated_at timestamptz not null default now(),
  unique (year, cost_center_id)
);
alter table public.cc_budgets enable row level security;
drop policy if exists sel on public.cc_budgets;
drop policy if exists ins on public.cc_budgets;
drop policy if exists upd on public.cc_budgets;
drop policy if exists del on public.cc_budgets;
create policy sel on public.cc_budgets for select to authenticated using ((select app.is_active()));
create policy ins on public.cc_budgets for insert to authenticated with check ((select app.is_manager()));
create policy upd on public.cc_budgets for update to authenticated using ((select app.is_manager())) with check ((select app.is_manager()));
create policy del on public.cc_budgets for delete to authenticated using ((select app.is_manager()));
revoke all on public.cc_budgets from anon;
grant select, insert, update, delete on public.cc_budgets to authenticated, service_role;
drop trigger if exists audit on public.cc_budgets;
create trigger audit after insert or update or delete on public.cc_budgets for each row execute function app.audit();
drop trigger if exists touch on public.cc_budgets;
create trigger touch before update on public.cc_budgets for each row execute function app.touch();

insert into public.app_settings(key, value) values ('budget', '{"warn": 80}'::jsonb) on conflict (key) do nothing;
drop policy if exists app_settings_budget_read on public.app_settings;
create policy app_settings_budget_read on public.app_settings for select to authenticated using (key = 'budget' and (select app.is_active()));

create or replace function public.set_budget_warn(p int) returns int language plpgsql security definer set search_path = '' as $$
begin
  if not app.is_manager() then raise exception 'Bu ayarı yalnızca yönetici değiştirebilir.'; end if;
  if p not between 50 and 100 then raise exception 'Uyarı eşiği %%50–%%100 arasında olmalı.'; end if;
  insert into public.app_settings(key, value, updated_at, updated_by) values ('budget', jsonb_build_object('warn', p), now(), auth.uid())
    on conflict (key) do update set value = excluded.value, updated_at = now(), updated_by = auth.uid();
  return p;
end $$;
revoke all on function public.set_budget_warn(int) from public, anon;
grant execute on function public.set_budget_warn(int) to authenticated;
