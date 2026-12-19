-- email_log_grants (Supabase migration 20261216063422)
revoke all on public.email_log from anon, authenticated;
grant select, insert on public.email_log to service_role;
grant select on public.email_log to authenticated;
