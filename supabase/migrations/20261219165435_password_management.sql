-- Şifre yönetimi: ilk girişte / yönetici sıfırlamasından sonra şifre değişimi zorunlu
alter table public.profiles add column if not exists must_change_pw boolean not null default true;
comment on column public.profiles.must_change_pw is 'true: kişi geçici şifreyle giriyor; uygulama yeni şifre belirlemeden devam ettirmez.';
-- mevcut kişiler: hiç giriş yapmamış olanlar geçici şifrededir
update public.profiles p set must_change_pw = exists (select 1 from auth.users u where u.id = p.id and u.last_sign_in_at is null);

-- kişi şifresini değiştirdikten sonra bayrağı kendisi kapatır (profiles güncellemesi yalnız yöneticiye açık)
create or replace function public.password_changed() returns boolean
language sql security definer set search_path = '' as $$
  update public.profiles set must_change_pw = false where id = (select auth.uid()) returning false;
$$;
revoke all on function public.password_changed() from public, anon;
grant execute on function public.password_changed() to authenticated;
