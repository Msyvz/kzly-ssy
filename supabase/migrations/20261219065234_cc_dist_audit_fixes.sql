-- cc_dist_audit_fixes (Supabase migration 20261219065234)
alter function app.cc_in_group(public.cost_centers, text, text) set search_path = public, app;
alter table public.cost_center_dist_group add column if not exists id uuid not null default gen_random_uuid();
drop trigger if exists audit on public.cost_center_dist;
create trigger audit after insert or update or delete on public.cost_center_dist for each row execute function app.audit();
drop trigger if exists audit on public.cost_center_dist_group;
create trigger audit after insert or update or delete on public.cost_center_dist_group for each row execute function app.audit();
drop trigger if exists audit on public.itf_route;
create trigger audit after insert or update or delete on public.itf_route for each row execute function app.audit();
