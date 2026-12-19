-- cc_dist_groups_live (Supabase migration 20261218091914)
create table if not exists public.cost_center_dist_group (
  sender_id uuid not null references public.cost_centers(id) on delete cascade,
  grp_type text not null check (grp_type in ('fc','pc','uc')),
  grp_code text not null,
  created_at timestamptz not null default now(),
  primary key (sender_id, grp_type, grp_code)
);
alter table public.cost_center_dist_group enable row level security;
drop policy if exists sel on public.cost_center_dist_group;
create policy sel on public.cost_center_dist_group for select to authenticated using ((select app.is_active()));
revoke all on public.cost_center_dist_group from anon, authenticated;
grant select on public.cost_center_dist_group to authenticated;
grant all on public.cost_center_dist_group to service_role;

alter table public.cost_center_dist add column if not exists src text not null default 'elle' check (src in ('elle','grup'));

-- c, g grubunun üyesi mi?
create or replace function app.cc_in_group(c public.cost_centers, t text, code text) returns boolean language sql immutable as $f$
  select case t when 'fc' then c.fin_center_code = code when 'pc' then c.profit_center_code = code when 'uc' then c.umbrella_code = code else false end
$f$;

-- Sanal merkezin bağlı gruplarındaki eksik üyeleri ekle (ağırlık: mevcut ortalama), artık uymayanları çıkar
create or replace function app.cc_group_sync(p_sender uuid) returns void language plpgsql security definer set search_path = public, app as $f$
declare w numeric;
begin
  if not exists (select 1 from cost_centers where id = p_sender and is_virtual) then return; end if;
  delete from cost_center_dist d where d.sender_id = p_sender and d.src = 'grup' and not exists (
    select 1 from cost_centers c join cost_center_dist_group g on g.sender_id = p_sender
    where c.id = d.receiver_id and c.is_active and not c.is_virtual and app.cc_in_group(c, g.grp_type, g.grp_code));
  select coalesce(avg(weight), 1) into w from cost_center_dist where sender_id = p_sender;
  insert into cost_center_dist(sender_id, receiver_id, weight, src)
  select distinct p_sender, c.id, w, 'grup' from cost_centers c join cost_center_dist_group g on g.sender_id = p_sender
  where c.id <> p_sender and c.is_active and not c.is_virtual and app.cc_in_group(c, g.grp_type, g.grp_code)
  on conflict (sender_id, receiver_id) do nothing;
end $f$;

create or replace function app.trg_cc_group() returns trigger language plpgsql security definer set search_path = public, app as $f$
declare s uuid;
begin
  for s in select distinct g.sender_id from cost_center_dist_group g
           where g.sender_id <> new.id and (app.cc_in_group(new, g.grp_type, g.grp_code)
              or (tg_op = 'UPDATE' and app.cc_in_group(old, g.grp_type, g.grp_code))) loop
    perform app.cc_group_sync(s);
  end loop;
  return null;
end $f$;
drop trigger if exists cc_group_sync on public.cost_centers;
create trigger cc_group_sync after insert or update of fin_center_code, profit_center_code, umbrella_code, is_active, is_virtual on public.cost_centers
  for each row execute function app.trg_cc_group();

drop function if exists public.set_cc_dist(uuid, boolean, text, jsonb);
create or replace function public.set_cc_dist(p_sender uuid, p_virtual boolean, p_basis text, p_rows jsonb, p_groups jsonb default '[]'::jsonb)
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
  delete from cost_center_dist_group where sender_id = p_sender;
  if not p_virtual then return; end if;
  insert into cost_center_dist_group(sender_id, grp_type, grp_code)
    select distinct p_sender, g->>'t', g->>'c' from jsonb_array_elements(coalesce(p_groups, '[]'::jsonb)) g
    where g->>'t' in ('fc','pc','uc') and coalesce(g->>'c','') <> '';
  for r in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    rid := (r->>'receiver_id')::uuid; w := (r->>'weight')::numeric;
    if rid is null or w is null or w <= 0 then continue; end if;
    if rid = p_sender then raise exception 'Sanal merkez kendisine dağıtılamaz'; end if;
    if exists (select 1 from cost_centers where id = rid and is_virtual) then
      raise exception 'Alıcı masraf merkezi sanal olamaz (%)', (select code from cost_centers where id = rid);
    end if;
    insert into cost_center_dist(sender_id, receiver_id, weight, updated_by, src)
      values (p_sender, rid, w, auth.uid(), case when r->>'src' = 'grup' then 'grup' else 'elle' end)
      on conflict (sender_id, receiver_id) do update set weight = cost_center_dist.weight + excluded.weight;
  end loop;
  perform app.cc_group_sync(p_sender);
end $f$;
revoke all on function public.set_cc_dist(uuid, boolean, text, jsonb, jsonb) from public, anon;
grant execute on function public.set_cc_dist(uuid, boolean, text, jsonb, jsonb) to authenticated;
revoke all on function app.cc_group_sync(uuid) from public, anon, authenticated;
