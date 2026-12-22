-- WBS 2. aşama: görevler arası bağımlılıklar
-- FS: öncül bitmeden ardıl başlamaz · SS: öncül başlamadan ardıl başlamaz · FF: öncül bitmeden ardıl bitemez
alter table public.wbs_items add column if not exists fixed boolean not null default false;

create table if not exists public.wbs_deps (
  id uuid primary key default gen_random_uuid(),
  work_item_id uuid not null references public.work_items(id) on delete cascade,
  pred_id uuid not null references public.wbs_items(id) on delete cascade,
  succ_id uuid not null references public.wbs_items(id) on delete cascade,
  dep_type text not null default 'FS' check (dep_type in ('FS', 'SS', 'FF')),
  lag_days integer not null default 0 check (lag_days between -365 and 365),
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint wbs_deps_self check (pred_id <> succ_id),
  constraint wbs_deps_uniq unique (pred_id, succ_id)
);
create index if not exists wbs_deps_wi on public.wbs_deps(work_item_id);
create index if not exists wbs_deps_succ on public.wbs_deps(succ_id);
create index if not exists wbs_deps_by on public.wbs_deps(created_by);

alter table public.wbs_deps enable row level security;
drop policy if exists sel on public.wbs_deps;
drop policy if exists ins on public.wbs_deps;
drop policy if exists upd on public.wbs_deps;
drop policy if exists del on public.wbs_deps;
create policy sel on public.wbs_deps for select to authenticated using ((select app.is_full()) or app.can_see_item(work_item_id));
create policy ins on public.wbs_deps for insert to authenticated with check (app.can_edit_item(work_item_id));
create policy upd on public.wbs_deps for update to authenticated using (app.can_edit_item(work_item_id)) with check (app.can_edit_item(work_item_id));
create policy del on public.wbs_deps for delete to authenticated using (app.can_edit_item(work_item_id));
grant select, insert, update, delete on public.wbs_deps to authenticated;

-- aynı proje, üst/alt satır arasında bağımlılık yok, döngü yok
create or replace function app.wbs_dep_rules() returns trigger
language plpgsql security definer set search_path = '' as $$
declare wp uuid; ws uuid;
begin
  select work_item_id into wp from public.wbs_items where id = new.pred_id;
  select work_item_id into ws from public.wbs_items where id = new.succ_id;
  if wp is distinct from ws then raise exception 'Bağımlılık yalnızca aynı projenin WBS satırları arasında kurulabilir'; end if;
  new.work_item_id := wp;
  if exists (with recursive up(id) as (select parent_id from public.wbs_items where id = new.succ_id
                                       union all select w.parent_id from public.wbs_items w join up on w.id = up.id where up.id is not null)
             select 1 from up where id = new.pred_id)
     or exists (with recursive up(id) as (select parent_id from public.wbs_items where id = new.pred_id
                                          union all select w.parent_id from public.wbs_items w join up on w.id = up.id where up.id is not null)
                select 1 from up where id = new.succ_id) then
    raise exception 'Bir satır kendi üst veya alt satırına bağlanamaz';
  end if;
  if exists (with recursive r(id) as (select succ_id from public.wbs_deps where pred_id = new.succ_id and id <> new.id
                                      union select d.succ_id from public.wbs_deps d join r on d.pred_id = r.id where d.id <> new.id)
             select 1 from r where id = new.pred_id) then
    raise exception 'Bu bağımlılık döngü oluşturur (A → B → A)';
  end if;
  return new;
end $$;
drop trigger if exists wbs_dep_rules on public.wbs_deps;
create trigger wbs_dep_rules before insert or update on public.wbs_deps for each row execute function app.wbs_dep_rules();
revoke execute on function app.wbs_dep_rules() from public, anon;
