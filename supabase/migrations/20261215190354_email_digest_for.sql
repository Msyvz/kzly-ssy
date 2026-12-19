-- email_digest_for (Supabase migration 20261215190354)
create or replace function public.digest_for(p_user uuid) returns jsonb language sql stable security definer set search_path = '' as $$ select app.digest_items(p_user) $$;
revoke all on function public.digest_for(uuid) from public, anon, authenticated;
grant execute on function public.digest_for(uuid) to service_role;
create extension if not exists pg_net;
create extension if not exists pg_cron;
