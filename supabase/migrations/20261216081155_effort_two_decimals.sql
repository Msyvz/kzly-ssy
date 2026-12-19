-- effort_two_decimals (Supabase migration 20261216081155)
alter table public.change_requests alter column estimated_effort_days type numeric(10,2), alter column actual_effort_days type numeric(10,2);
alter table public.work_items alter column estimated_hours type numeric(10,2), alter column actual_hours type numeric(10,2);
