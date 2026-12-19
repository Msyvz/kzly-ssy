-- bildirim_index_fix (Supabase migration 20261215161035)
drop index public.notifications_user_key;
alter table public.notifications add constraint notifications_user_key unique (user_id, ref_key);
create or replace function app.notify(p_user uuid, p_kind text, p_title text, p_body text, p_link text, p_key text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_user is null or p_user = auth.uid() then return; end if;
  if not exists (select 1 from public.profiles where id = p_user and is_active) then return; end if;
  insert into public.notifications (user_id, kind, title, body, link, ref_key, actor_id)
    values (p_user, p_kind, left(p_title, 300), left(p_body, 1000), p_link, p_key, auth.uid())
    on conflict (user_id, ref_key) do nothing;
end $$;
revoke all on function app.notify(uuid, text, text, text, text, text) from public, anon, authenticated;
