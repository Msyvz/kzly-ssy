-- SSGY ekibi izinleri ve izin öncesi iş devri
create table if not exists public.leaves (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  start_date date not null,
  end_date date not null,
  kind text not null default 'yillik' check (kind in ('yillik', 'mazeret', 'rapor', 'egitim', 'diger')),
  note text check (char_length(note) <= 500),
  backup_id uuid references public.profiles(id) on delete set null,
  return_back boolean not null default true,
  status text not null default 'aktif' check (status in ('aktif', 'iptal')),
  returned_at timestamptz,
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  check (end_date >= start_date)
);
create index if not exists leaves_user_idx on public.leaves (user_id, start_date);
create index if not exists leaves_backup_idx on public.leaves (backup_id);
create index if not exists leaves_created_by_idx on public.leaves (created_by);

create table if not exists public.leave_handovers (
  id uuid primary key default gen_random_uuid(),
  leave_id uuid not null references public.leaves(id) on delete cascade,
  obj_type text not null check (obj_type in ('action', 'wbs', 'item')),
  obj_id uuid not null,
  from_id uuid references public.profiles(id) on delete set null,
  to_id uuid references public.profiles(id) on delete set null,
  title text,
  returned_at timestamptz,
  created_at timestamptz not null default now(),
  unique (leave_id, obj_type, obj_id)
);
create index if not exists leave_handovers_from_idx on public.leave_handovers (from_id);
create index if not exists leave_handovers_to_idx on public.leave_handovers (to_id);

alter table public.leaves enable row level security;
alter table public.leave_handovers enable row level security;
create policy leaves_read on public.leaves for select to authenticated using ((select app.is_active()));
create policy leaves_ins on public.leaves for insert to authenticated with check ((select app.is_manager()) or ((select app.is_full()) and user_id = (select auth.uid())));
create policy leaves_upd on public.leaves for update to authenticated using ((select app.is_manager()) or user_id = (select auth.uid())) with check ((select app.is_manager()) or user_id = (select auth.uid()));
create policy leaves_del on public.leaves for delete to authenticated using ((select app.is_manager()) or user_id = (select auth.uid()));
create policy lh_read on public.leave_handovers for select to authenticated using ((select app.is_active()));
grant select, insert, update, delete on public.leaves to authenticated;
grant select on public.leave_handovers to authenticated;

-- izin döneminde takibi gereken işler (açık aksiyonlar, izinle çakışan WBS görevleri, sorumlu olunan açık kayıtlar)
create or replace function public.leave_items(p_leave uuid)
returns table (obj_type text, obj_id uuid, title text, ctx text, link text, due date, start_d date, in_period boolean, handed_to uuid)
language sql stable security invoker set search_path = '' as $$
  with l as (select * from public.leaves where id = p_leave)
  select 'action', a.id, a.title, coalesce(w.ref_code || ' · ' || w.title, 'Bağımsız aksiyon'),
         '#/aksiyonlar', a.due_date, null::date,
         a.due_date is null or a.due_date <= l.end_date + 3,
         (select h.to_id from public.leave_handovers h where h.leave_id = l.id and h.obj_type = 'action' and h.obj_id = a.id and h.returned_at is null)
  from l join public.actions a on a.status = 'acik' and (a.assignee_id = l.user_id or exists (select 1 from public.leave_handovers h where h.leave_id = l.id and h.obj_type = 'action' and h.obj_id = a.id))
  left join public.work_items w on w.id = a.work_item_id
  union all
  select 'wbs', b.id, b.title, w.ref_code || ' · ' || w.title, '#/kayit/' || w.item_no, b.end_date, b.start_date,
         b.start_date <= l.end_date + 3 and b.end_date >= l.start_date,
         (select h.to_id from public.leave_handovers h where h.leave_id = l.id and h.obj_type = 'wbs' and h.obj_id = b.id and h.returned_at is null)
  from l join public.wbs_items b on coalesce(b.progress, 0) < 100 and b.actual_end is null
       and (b.owner_id = l.user_id or exists (select 1 from public.leave_handovers h where h.leave_id = l.id and h.obj_type = 'wbs' and h.obj_id = b.id))
       and not exists (select 1 from public.wbs_items k where k.parent_id = b.id)
  join public.work_items w on w.id = b.work_item_id and not w.is_deleted and w.status not in ('tamamlandi', 'iptal')
  where b.start_date <= l.end_date + 14
  union all
  select 'item', w.id, w.title, coalesce(w.ref_code, '') || ' · ' || w.status, '#/kayit/' || w.item_no, coalesce(w.due_date, w.est_due_date), w.start_date,
         false,
         (select h.to_id from public.leave_handovers h where h.leave_id = l.id and h.obj_type = 'item' and h.obj_id = w.id and h.returned_at is null)
  from l join public.work_items w on not w.is_deleted and w.status not in ('tamamlandi', 'iptal')
       and (w.owner_id = l.user_id or exists (select 1 from public.leave_handovers h where h.leave_id = l.id and h.obj_type = 'item' and h.obj_id = w.id))
$$;

-- seçilen işleri devret: p_items = [{t:'action'|'wbs'|'item', id, to}]
create or replace function public.leave_handover(p_leave uuid, p_items jsonb)
returns int language plpgsql security definer set search_path = '' as $$
declare l public.leaves; x jsonb; n int := 0; tt text; t uuid; who text; r record;
begin
  select * into l from public.leaves where id = p_leave;
  if l.id is null or l.status <> 'aktif' then raise exception 'İzin bulunamadı'; end if;
  if not (app.is_manager() or l.user_id = auth.uid()) then raise exception 'Bu izin için devir yetkiniz yok'; end if;
  for x in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    t := nullif(x->>'to', '')::uuid;
    if t is null or t = l.user_id or not exists (select 1 from public.profiles where id = t and is_active and role <> 'sirket') then continue; end if;
    if x->>'t' = 'action' then
      update public.actions set assignee_id = t where id = (x->>'id')::uuid and status = 'acik' and (assignee_id = l.user_id or exists (select 1 from public.leave_handovers h where h.leave_id = l.id and h.obj_id = (x->>'id')::uuid)) returning title into tt;
    elsif x->>'t' = 'wbs' then
      update public.wbs_items set owner_id = t, owner_text = null where id = (x->>'id')::uuid and (owner_id = l.user_id or exists (select 1 from public.leave_handovers h where h.leave_id = l.id and h.obj_id = (x->>'id')::uuid)) returning title into tt;
    elsif x->>'t' = 'item' then
      update public.work_items set owner_id = t where id = (x->>'id')::uuid and not is_deleted and (owner_id = l.user_id or exists (select 1 from public.leave_handovers h where h.leave_id = l.id and h.obj_id = (x->>'id')::uuid)) returning title into tt;
    else continue; end if;
    if not found then continue; end if;
    insert into public.leave_handovers (leave_id, obj_type, obj_id, from_id, to_id, title)
      values (l.id, x->>'t', (x->>'id')::uuid, l.user_id, t, tt)
      on conflict (leave_id, obj_type, obj_id) do update set to_id = excluded.to_id, returned_at = null, created_at = now();
    n := n + 1;
  end loop;
  if n > 0 then update public.leaves set returned_at = null where id = l.id; end if;
  select full_name into who from public.profiles where id = l.user_id;
  for r in select h.to_id, count(*) c, string_agg('• ' || h.title, E'\n' order by h.title) b
           from public.leave_handovers h where h.leave_id = l.id and h.returned_at is null and h.created_at > now() - interval '1 minute' group by 1 loop
    perform app.notify(r.to_id, 'atama', coalesce(who, 'Ekip arkadaşınız') || ' izinde (' || to_char(l.start_date, 'DD.MM') || '–' || to_char(l.end_date, 'DD.MM.YYYY') || '): size ' || r.c || ' iş devredildi',
      left(r.b || case when l.return_back then E'\n\nİzin bitince işler otomatik geri döner.' else '' end, 1000), '#/izinler', 'leave:' || l.id || ':' || r.to_id || ':' || n);
  end loop;
  return n;
end $$;

-- işleri izinli kişiye geri ver (yalnızca hâlâ devralanın üzerindeyse)
create or replace function app.leave_return_do(p_leave uuid) returns int language plpgsql security definer set search_path = '' as $$
declare l public.leaves; h record; n int := 0;
begin
  select * into l from public.leaves where id = p_leave;
  for h in select * from public.leave_handovers where leave_id = p_leave and returned_at is null loop
    if h.obj_type = 'action' then update public.actions set assignee_id = h.from_id where id = h.obj_id and assignee_id = h.to_id and status = 'acik';
    elsif h.obj_type = 'wbs' then update public.wbs_items set owner_id = h.from_id where id = h.obj_id and owner_id = h.to_id;
    else update public.work_items set owner_id = h.from_id where id = h.obj_id and owner_id = h.to_id; end if;
    if found then n := n + 1; end if;
    update public.leave_handovers set returned_at = now() where id = h.id;
  end loop;
  update public.leaves set returned_at = now() where id = p_leave;
  if n > 0 then
    perform app.notify(l.user_id, 'atama', 'İzin dönüşü: ' || n || ' iş size geri döndü', 'İzniniz süresince devredilen işler tekrar sizin üzerinizde.', '#/izinler', 'leave-ret:' || p_leave);
  end if;
  return n;
end $$;
revoke all on function app.leave_return_do(uuid) from public, anon, authenticated;

create or replace function public.leave_return(p_leave uuid) returns int language plpgsql security definer set search_path = '' as $$
declare u uuid;
begin
  select user_id into u from public.leaves where id = p_leave;
  if u is null then raise exception 'İzin bulunamadı'; end if;
  if not (app.is_manager() or u = auth.uid()) then raise exception 'Yetkiniz yok'; end if;
  return app.leave_return_do(p_leave);
end $$;
revoke all on function public.leave_return(uuid) from public, anon;
grant execute on function public.leave_return(uuid) to authenticated;
grant execute on function public.leave_items(uuid) to authenticated;
revoke all on function public.leave_handover(uuid, jsonb) from public, anon;
grant execute on function public.leave_handover(uuid, jsonb) to authenticated;

-- günlük: izni biten ve "geri dönsün" seçili izinlerde işleri iade et; 3 gün kala devredilmemiş işler için hatırlat
create or replace function app.leave_daily() returns jsonb language plpgsql security definer set search_path = '' as $$
declare t date := (now() at time zone 'Europe/Istanbul')::date; l record; n int; ret int := 0; rem int := 0; who text; m uuid;
begin
  for l in select * from public.leaves where status = 'aktif' and return_back and returned_at is null and end_date < t loop
    perform app.leave_return_do(l.id); ret := ret + 1;
  end loop;
  for l in select * from public.leaves where status = 'aktif' and start_date between t and t + 3 loop
    select count(*) into n from public.actions a where a.assignee_id = l.user_id and a.status = 'acik' and (a.due_date is null or a.due_date <= l.end_date + 3)
      and not exists (select 1 from public.leave_handovers h where h.leave_id = l.id and h.obj_id = a.id and h.returned_at is null);
    select n + count(*) into n from public.wbs_items b join public.work_items w on w.id = b.work_item_id and not w.is_deleted and w.status not in ('tamamlandi', 'iptal')
      where b.owner_id = l.user_id and coalesce(b.progress, 0) < 100 and b.actual_end is null and b.start_date <= l.end_date + 3 and b.end_date >= l.start_date
        and not exists (select 1 from public.wbs_items k where k.parent_id = b.id);
    if n = 0 then continue; end if;
    select full_name into who from public.profiles where id = l.user_id;
    perform app.notify(l.user_id, 'hatirlatma', 'İzninizden önce ' || n || ' iş devredilmedi', 'İzin: ' || to_char(l.start_date, 'DD.MM.YYYY') || '–' || to_char(l.end_date, 'DD.MM.YYYY') || '. İzinler ekranından “İşleri Devret” ile devralacak kişiyi seçin.', '#/izinler', 'leave-rem:' || l.id || ':' || t);
    for m in select id from public.profiles where is_active and role = 'admin' and id <> l.user_id loop
      perform app.notify(m, 'hatirlatma', coalesce(who, 'Ekip üyesi') || ' izne çıkıyor: ' || n || ' iş devredilmedi', 'İzin: ' || to_char(l.start_date, 'DD.MM.YYYY') || '–' || to_char(l.end_date, 'DD.MM.YYYY'), '#/izinler', 'leave-rem:' || l.id || ':' || m || ':' || t);
    end loop;
    rem := rem + 1;
  end loop;
  return jsonb_build_object('iade', ret, 'hatirlatma', rem);
end $$;
revoke all on function app.leave_daily() from public, anon, authenticated;
select cron.schedule('ssy-izin-gunluk', '10 4 * * *', 'select app.leave_daily()');
