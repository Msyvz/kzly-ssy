-- WBS (İş Kırılım Yapısı) – 1. aşama
-- Aşama → İş paketi → Görev (en fazla 3 seviye). Üst satırların tarih ve
-- ilerlemesi alttakilerden; projenin tarihleri ve ilerlemesi WBS'ten hesaplanır.

alter table public.work_items add column if not exists progress_pct numeric(5,2);

create table if not exists public.wbs_items (
  id uuid primary key default gen_random_uuid(),
  work_item_id uuid not null references public.work_items(id) on delete cascade,
  company_id uuid references public.companies(id),
  parent_id uuid references public.wbs_items(id) on delete cascade,
  sort integer not null default 0,
  title text not null,
  owner_id uuid references public.profiles(id) on delete set null,
  owner_text text,
  start_date date not null,
  end_date date not null,
  duration_days integer generated always as (end_date - start_date) stored,
  progress numeric(5,2) not null default 0 check (progress between 0 and 100),
  is_milestone boolean not null default false,
  note text,
  actual_start date,
  actual_end date,
  base_start date,
  base_end date,
  change_reason text,
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint wbs_dates check (end_date >= start_date)
);
create index if not exists wbs_items_wi on public.wbs_items(work_item_id, sort);
create index if not exists wbs_items_parent on public.wbs_items(parent_id);
create index if not exists wbs_items_owner on public.wbs_items(owner_id);
create index if not exists wbs_items_company on public.wbs_items(company_id);
create index if not exists wbs_items_cb on public.wbs_items(created_by);

create table if not exists public.wbs_history (
  id bigint generated always as identity primary key,
  wbs_id uuid not null references public.wbs_items(id) on delete cascade,
  work_item_id uuid not null references public.work_items(id) on delete cascade,
  old_start date, new_start date, old_end date, new_end date,
  reason text,
  changed_by uuid default auth.uid() references public.profiles(id) on delete set null,
  changed_at timestamptz not null default now()
);
create index if not exists wbs_history_wbs on public.wbs_history(wbs_id);
create index if not exists wbs_history_wi on public.wbs_history(work_item_id);
create index if not exists wbs_history_by on public.wbs_history(changed_by);

alter table public.wbs_items enable row level security;
alter table public.wbs_history enable row level security;
drop policy if exists sel on public.wbs_items;
drop policy if exists ins on public.wbs_items;
drop policy if exists upd on public.wbs_items;
drop policy if exists del on public.wbs_items;
create policy sel on public.wbs_items for select to authenticated using ((select app.is_full()) or app.can_see_item(work_item_id));
create policy ins on public.wbs_items for insert to authenticated with check (app.can_edit_item(work_item_id));
create policy upd on public.wbs_items for update to authenticated using (app.can_edit_item(work_item_id)) with check (app.can_edit_item(work_item_id));
create policy del on public.wbs_items for delete to authenticated using (app.can_edit_item(work_item_id));
drop policy if exists sel on public.wbs_history;
create policy sel on public.wbs_history for select to authenticated using ((select app.is_full()) or app.can_see_item(work_item_id));
grant select, insert, update, delete on public.wbs_items to authenticated;
grant select on public.wbs_history to authenticated;

-- satır kuralları: şirket, seviye, gerçekleşen tarihler, ilk plan, tarih izi
create or replace function app.wbs_rules() returns trigger
language plpgsql security definer set search_path = '' as $$
declare lvl int := 0; p uuid; st text; has_kids boolean;
begin
  if new.parent_id is not null then
    if new.parent_id = new.id then raise exception 'WBS satırı kendisinin altına konamaz'; end if;
    p := new.parent_id;
    while p is not null loop
      lvl := lvl + 1;
      if lvl > 2 then raise exception 'WBS en fazla 3 seviye olabilir (Aşama › İş paketi › Görev)'; end if;
      select parent_id into p from public.wbs_items where id = p;
    end loop;
    if (select work_item_id from public.wbs_items where id = new.parent_id) <> new.work_item_id then
      raise exception 'Üst satır başka projeye ait';
    end if;
  end if;
  select company_id, status into new.company_id, st from public.work_items where id = new.work_item_id;
  new.updated_at := now();
  if new.progress > 0 and new.actual_start is null then new.actual_start := (now() at time zone 'Europe/Istanbul')::date; end if;
  if new.progress >= 100 then new.actual_end := coalesce(new.actual_end, (now() at time zone 'Europe/Istanbul')::date);
  else new.actual_end := null; end if;
  if tg_op = 'INSERT' then
    if st not in ('planlama') and new.base_start is null then
      new.base_start := new.start_date; new.base_end := new.end_date;
    end if;
  elsif (new.start_date, new.end_date) is distinct from (old.start_date, old.end_date) then
    select exists(select 1 from public.wbs_items c where c.parent_id = new.id) into has_kids;
    if not has_kids then
      insert into public.wbs_history(wbs_id, work_item_id, old_start, new_start, old_end, new_end, reason)
      values (new.id, new.work_item_id, old.start_date, new.start_date, old.end_date, new.end_date, nullif(trim(new.change_reason), ''));
    end if;
  end if;
  new.change_reason := null;
  return new;
end $$;
drop trigger if exists wbs_rules on public.wbs_items;
create trigger wbs_rules before insert or update on public.wbs_items for each row execute function app.wbs_rules();

-- proje (work_item) tarih ve ilerlemesini WBS'ten hesapla; üst projeye yansıt
create or replace function app.wbs_project_roll(p_wi uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare s date; e date; pr numeric; st text; par uuid;
begin
  select min(start_date), max(end_date),
         sum(greatest(end_date - start_date, 1) * progress) / nullif(sum(greatest(end_date - start_date, 1)), 0)
    into s, e, pr
    from public.wbs_items where work_item_id = p_wi and parent_id is null;
  select status, parent_id into st, par from public.work_items where id = p_wi;
  if s is null then
    update public.work_items set progress_pct = null where id = p_wi and progress_pct is not null;
  elsif st = 'planlama' then
    update public.work_items set est_start_date = s, est_due_date = e, progress_pct = round(pr, 2)
     where id = p_wi and (est_start_date, est_due_date, progress_pct) is distinct from (s, e, round(pr, 2));
  elsif st in ('tamamlandi', 'iptal') then
    update public.work_items set progress_pct = round(pr, 2) where id = p_wi and progress_pct is distinct from round(pr, 2);
  else
    update public.work_items set start_date = s, due_date = e, progress_pct = round(pr, 2)
     where id = p_wi and (start_date, due_date, progress_pct) is distinct from (s, e, round(pr, 2));
  end if;
  if par is not null then perform app.parent_progress_roll(par); end if;
end $$;

-- üst proje ilerlemesi: kendi WBS'i yoksa alt projelerden (süreye göre ağırlıklı)
create or replace function app.parent_progress_roll(p_wi uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare pr numeric; par uuid;
begin
  if exists (select 1 from public.wbs_items where work_item_id = p_wi) then return; end if;
  if not exists (select 1 from public.work_items c where c.parent_id = p_wi and c.progress_pct is not null and not c.is_deleted) then
    update public.work_items set progress_pct = null where id = p_wi and progress_pct is not null;
  else
    select sum(w * v) / nullif(sum(w), 0) into pr from (
      select greatest(coalesce(c.due_date, c.est_due_date) - coalesce(c.est_start_date, c.start_date), 1) as w,
             coalesce(c.progress_pct, case when c.status = 'tamamlandi' then 100 else 0 end) as v
        from public.work_items c
       where c.parent_id = p_wi and not c.is_deleted and c.status <> 'iptal') x;
    update public.work_items set progress_pct = round(pr, 2) where id = p_wi and progress_pct is distinct from round(pr, 2);
  end if;
  select parent_id into par from public.work_items where id = p_wi;
  if par is not null then perform app.parent_progress_roll(par); end if;
end $$;

-- alt satırlardan üst satırı hesapla (yukarı doğru), en üstte projeyi güncelle
create or replace function app.wbs_roll(p_parent uuid, p_wi uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare s date; e date; pr numeric;
begin
  if p_parent is null then perform app.wbs_project_roll(p_wi); return; end if;
  select min(start_date), max(end_date),
         sum(greatest(end_date - start_date, 1) * progress) / nullif(sum(greatest(end_date - start_date, 1)), 0)
    into s, e, pr from public.wbs_items where parent_id = p_parent;
  if s is null then
    perform app.wbs_project_roll(p_wi); -- alt satırı kalmayan üst satır kendi değerleriyle kalır
    return;
  end if;
  update public.wbs_items set start_date = s, end_date = e, progress = round(pr, 2)
   where id = p_parent and (start_date, end_date, progress) is distinct from (s, e, round(pr, 2));
  if not found then
    -- üst satır değişmediyse zincir burada durur; yine de proje güncel kalsın
    perform app.wbs_project_roll(p_wi);
  end if;
end $$;

create or replace function app.wbs_after() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    perform app.wbs_roll(old.parent_id, old.work_item_id);
    return old;
  end if;
  if tg_op = 'UPDATE' and old.parent_id is distinct from new.parent_id then
    perform app.wbs_roll(old.parent_id, old.work_item_id);
  end if;
  if tg_op = 'INSERT' or (new.start_date, new.end_date, new.progress, new.parent_id) is distinct from (old.start_date, old.end_date, old.progress, old.parent_id) then
    perform app.wbs_roll(new.parent_id, new.work_item_id);
  end if;
  return new;
end $$;
drop trigger if exists wbs_after on public.wbs_items;
create trigger wbs_after after insert or update or delete on public.wbs_items for each row execute function app.wbs_after();

-- proje planlamadan çıkınca ilk planı dondur; durum değişince tarihleri yeniden hesapla
create or replace function app.wbs_on_status() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.status = 'planlama' and new.status <> 'planlama' then
    update public.wbs_items set base_start = start_date, base_end = end_date
     where work_item_id = new.id and base_start is null;
  end if;
  if exists (select 1 from public.wbs_items where work_item_id = new.id) then
    perform app.wbs_project_roll(new.id);
  end if;
  return null;
end $$;
drop trigger if exists wbs_on_status on public.work_items;
create trigger wbs_on_status after update of status on public.work_items for each row
  when (old.status is distinct from new.status) execute function app.wbs_on_status();

revoke execute on function app.wbs_rules(), app.wbs_after(), app.wbs_on_status(), app.wbs_roll(uuid, uuid), app.wbs_project_roll(uuid), app.parent_progress_roll(uuid) from public, anon;
