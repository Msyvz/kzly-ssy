-- İzin devri: gelecek tarihli izinlerde devir "planlı" kaydedilir, izin başladığı gün otomatik uygulanır.
alter table public.leave_handovers add column if not exists applied_at timestamptz;
update public.leave_handovers set applied_at = created_at where applied_at is null;

create or replace function public.leave_handover(p_leave uuid, p_items jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare l public.leaves; x jsonb; n int := 0; tt text; t uuid; who text; r record; oid uuid; old public.leave_handovers;
        fut boolean;
begin
  select * into l from public.leaves where id = p_leave;
  if l.id is null or l.status <> 'aktif' then raise exception 'İzin bulunamadı'; end if;
  if not (app.is_manager() or l.user_id = auth.uid()) then raise exception 'Bu izin için devir yetkiniz yok'; end if;
  fut := l.start_date > (now() at time zone 'Europe/Istanbul')::date;
  for x in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    t := nullif(x->>'to', '')::uuid; oid := (x->>'id')::uuid; tt := null;
    if t is null or t = l.user_id or not exists (select 1 from public.profiles where id = t and is_active and role <> 'sirket') then continue; end if;
    select * into old from public.leave_handovers h where h.leave_id = l.id and h.obj_type = x->>'t' and h.obj_id = oid;
    if fut then
      -- planlı devir: iş şimdilik izin sahibinde kalır (önceden uygulanmış bir devir varsa geri alınır)
      if old.id is not null and old.applied_at is not null and old.returned_at is null then
        if x->>'t' = 'action' then update public.actions set assignee_id = l.user_id where id = oid and assignee_id = old.to_id and status = 'acik';
        elsif x->>'t' = 'wbs' then update public.wbs_items set owner_id = l.user_id where id = oid and owner_id = old.to_id;
        else update public.work_items set owner_id = l.user_id where id = oid and owner_id = old.to_id; end if;
      end if;
      if x->>'t' = 'action' then select title into tt from public.actions where id = oid and status = 'acik' and assignee_id = l.user_id;
      elsif x->>'t' = 'wbs' then select title into tt from public.wbs_items where id = oid and owner_id = l.user_id;
      elsif x->>'t' = 'item' then select title into tt from public.work_items where id = oid and not is_deleted and owner_id = l.user_id;
      else continue; end if;
      if tt is null then continue; end if;
    else
      if x->>'t' = 'action' then
        update public.actions set assignee_id = t where id = oid and status = 'acik' and (assignee_id = l.user_id or old.id is not null) returning title into tt;
      elsif x->>'t' = 'wbs' then
        update public.wbs_items set owner_id = t where id = oid and (owner_id = l.user_id or old.id is not null) returning title into tt;
      elsif x->>'t' = 'item' then
        update public.work_items set owner_id = t where id = oid and not is_deleted and (owner_id = l.user_id or old.id is not null) returning title into tt;
      else continue; end if;
      if not found then continue; end if;
    end if;
    insert into public.leave_handovers (leave_id, obj_type, obj_id, from_id, to_id, title, applied_at)
      values (l.id, x->>'t', oid, l.user_id, t, tt, case when fut then null else now() end)
      on conflict (leave_id, obj_type, obj_id) do update set to_id = excluded.to_id, title = excluded.title, returned_at = null, created_at = now(), applied_at = excluded.applied_at;
    n := n + 1;
  end loop;
  if n > 0 then update public.leaves set returned_at = null where id = l.id; end if;
  select full_name into who from public.profiles where id = l.user_id;
  for r in select h.to_id, count(*) c, string_agg('• ' || h.title, E'\n' order by h.title) b
           from public.leave_handovers h where h.leave_id = l.id and h.returned_at is null and h.created_at > now() - interval '1 minute' group by 1 loop
    if fut then
      perform app.notify(r.to_id, 'atama', coalesce(who, 'Ekip arkadaşınız') || ' ' || to_char(l.start_date, 'DD.MM.YYYY') || '’de izne çıkıyor: o gün size ' || r.c || ' iş devredilecek',
        left(r.b || E'\n\nİşler izin başladığı sabah otomatik olarak üzerinize geçer' || case when l.return_back then ', izin bitince geri döner.' else '.' end, 1000), '#/izinler', 'leave-plan:' || l.id || ':' || r.to_id || ':' || n);
    else
      perform app.notify(r.to_id, 'atama', coalesce(who, 'Ekip arkadaşınız') || ' izinde (' || to_char(l.start_date, 'DD.MM') || '–' || to_char(l.end_date, 'DD.MM.YYYY') || '): size ' || r.c || ' iş devredildi',
        left(r.b || case when l.return_back then E'\n\nİzin bitince işler otomatik geri döner.' else '' end, 1000), '#/izinler', 'leave:' || l.id || ':' || r.to_id || ':' || n);
    end if;
  end loop;
  return n;
end $$;

-- planlı devirleri uygula (izin başladığı gün)
create or replace function app.leave_apply(p_leave uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare l public.leaves; h record; n int := 0; who text; r record;
begin
  select * into l from public.leaves where id = p_leave;
  for h in select * from public.leave_handovers where leave_id = p_leave and applied_at is null and returned_at is null loop
    if h.obj_type = 'action' then update public.actions set assignee_id = h.to_id where id = h.obj_id and assignee_id = h.from_id and status = 'acik';
    elsif h.obj_type = 'wbs' then update public.wbs_items set owner_id = h.to_id where id = h.obj_id and owner_id = h.from_id and coalesce(progress, 0) < 100;
    else update public.work_items set owner_id = h.to_id where id = h.obj_id and owner_id = h.from_id and not is_deleted and status not in ('tamamlandi', 'iptal'); end if;
    if found then update public.leave_handovers set applied_at = now() where id = h.id; n := n + 1;
    else update public.leave_handovers set returned_at = now() where id = h.id; end if;  -- iş kapanmış / başkasına geçmiş: devre gerek kalmadı
  end loop;
  if n > 0 then
    select full_name into who from public.profiles where id = l.user_id;
    for r in select x.to_id, count(*) c, string_agg('• ' || x.title, E'\n' order by x.title) b from public.leave_handovers x
             where x.leave_id = p_leave and x.returned_at is null and x.applied_at > now() - interval '5 minutes' group by 1 loop
      perform app.notify(r.to_id, 'atama', coalesce(who, 'Ekip arkadaşınız') || ' bugün izne çıktı: ' || r.c || ' iş size devredildi',
        left(r.b || case when l.return_back then E'\n\nİzin bitince (' || to_char(l.end_date, 'DD.MM.YYYY') || ') işler otomatik geri döner.' else '' end, 1000), '#/izinler', 'leave-app:' || p_leave || ':' || r.to_id);
    end loop;
  end if;
  return n;
end $$;

create or replace function app.leave_return_do(p_leave uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare l public.leaves; h record; n int := 0;
begin
  select * into l from public.leaves where id = p_leave;
  for h in select * from public.leave_handovers where leave_id = p_leave and returned_at is null loop
    if h.applied_at is not null then
      if h.obj_type = 'action' then update public.actions set assignee_id = h.from_id where id = h.obj_id and assignee_id = h.to_id and status = 'acik';
      elsif h.obj_type = 'wbs' then update public.wbs_items set owner_id = h.from_id where id = h.obj_id and owner_id = h.to_id;
      else update public.work_items set owner_id = h.from_id where id = h.obj_id and owner_id = h.to_id; end if;
      if found then n := n + 1; end if;
    end if;
    update public.leave_handovers set returned_at = now() where id = h.id;
  end loop;
  update public.leaves set returned_at = now() where id = p_leave;
  if n > 0 then
    perform app.notify(l.user_id, 'atama', 'İzin dönüşü: ' || n || ' iş size geri döndü', 'İzniniz süresince devredilen işler tekrar sizin üzerinizde.', '#/izinler', 'leave-ret:' || p_leave);
  end if;
  return n;
end $$;

create or replace function app.leave_daily()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare t date := (now() at time zone 'Europe/Istanbul')::date; l record; n int; ret int := 0; rem int := 0; ap int := 0; who text; m uuid;
begin
  -- izin başladı: planlı devirleri uygula
  for l in select * from public.leaves v where v.status = 'aktif' and v.start_date <= t and v.end_date >= t
             and exists (select 1 from public.leave_handovers h where h.leave_id = v.id and h.applied_at is null and h.returned_at is null) loop
    ap := ap + app.leave_apply(l.id);
  end loop;
  for l in select * from public.leaves where status = 'aktif' and return_back and returned_at is null and end_date < t loop
    perform app.leave_return_do(l.id); ret := ret + 1;
  end loop;
  for l in select * from public.leaves where status = 'aktif' and start_date between t and t + 3 loop
    select count(*) into n from public.actions a where a.assignee_id = l.user_id and a.status = 'acik' and a.due_date between l.start_date and l.end_date + 3
      and not exists (select 1 from public.leave_handovers h where h.leave_id = l.id and h.obj_id = a.id and h.returned_at is null);
    select n + count(*) into n from public.wbs_items b join public.work_items w on w.id = b.work_item_id and not w.is_deleted and w.status not in ('tamamlandi', 'iptal')
      where b.owner_id = l.user_id and coalesce(b.progress, 0) < 100 and b.actual_end is null and b.start_date <= l.end_date + 3 and b.end_date >= l.start_date
        and not exists (select 1 from public.wbs_items k where k.parent_id = b.id)
        and not exists (select 1 from public.leave_handovers h where h.leave_id = l.id and h.obj_id = b.id and h.returned_at is null);
    if n = 0 then continue; end if;
    select full_name into who from public.profiles where id = l.user_id;
    perform app.notify(l.user_id, 'hatirlatma', 'İzninizden önce ' || n || ' iş devredilmedi', 'İzin: ' || to_char(l.start_date, 'DD.MM.YYYY') || '–' || to_char(l.end_date, 'DD.MM.YYYY') || '. İzinler ekranından “İşleri Devret” ile devralacak kişiyi seçin.', '#/izinler', 'leave-rem:' || l.id || ':' || t);
    for m in select id from public.profiles where is_active and role = 'admin' and id <> l.user_id loop
      perform app.notify(m, 'hatirlatma', coalesce(who, 'Ekip üyesi') || ' izne çıkıyor: ' || n || ' iş devredilmedi', 'İzin: ' || to_char(l.start_date, 'DD.MM.YYYY') || '–' || to_char(l.end_date, 'DD.MM.YYYY'), '#/izinler', 'leave-rem:' || l.id || ':' || m || ':' || t);
    end loop;
    rem := rem + 1;
  end loop;
  return jsonb_build_object('devir', ap, 'iade', ret, 'hatirlatma', rem);
end $$;
