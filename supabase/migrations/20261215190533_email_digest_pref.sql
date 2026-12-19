-- email_digest_pref (Supabase migration 20261215190533)
create or replace function public.set_email_digest(p_on boolean) returns boolean language sql volatile security definer set search_path = '' as $$
  update public.profiles set email_digest = p_on where id = auth.uid() and is_active returning email_digest $$;
revoke all on function public.set_email_digest(boolean) from public, anon;
grant execute on function public.set_email_digest(boolean) to authenticated;
