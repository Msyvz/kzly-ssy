-- tur_bazli_numaralar (Supabase migration 20261214092846)
-- Türe göre kayıt numarası: SSY-P-0001 (proje/görev/süreç), SSY-T-001 (talep/istek), SSY-S-001 (satın alma)
alter table public.work_items add column ref_seq integer, add column ref_code text unique;
alter table public.actions add column ref_seq integer, add column ref_code text unique;

create function app.ref_prefix(t text) returns text language sql immutable as $$
  select case when t = 'cr' then 'T' when t = 'talep' then 'S' else 'P' end
$$;

create function app.work_item_code() returns trigger
language plpgsql security definer set search_path = '' as $$
declare p text := app.ref_prefix(new.item_type);
begin
  if new.ref_code is null then
    perform pg_advisory_xact_lock(hashtext('ssy_ref_' || p));
    select coalesce(max(ref_seq), 0) + 1 into new.ref_seq
      from public.work_items where app.ref_prefix(item_type) = p;
    new.ref_code := 'SSY-' || p || '-' || lpad(new.ref_seq::text, case when p = 'P' then 4 else 3 end, '0');
  end if;
  return new;
end $$;
create trigger work_item_code before insert on public.work_items
  for each row execute function app.work_item_code();

create function app.action_code() returns trigger
language plpgsql security definer set search_path = '' as $$
declare parent text;
begin
  if new.ref_code is null then
    if new.work_item_id is not null then
      perform pg_advisory_xact_lock(hashtext('ssy_act_' || new.work_item_id::text));
      select ref_code into parent from public.work_items where id = new.work_item_id;
      select coalesce(max(ref_seq), 0) + 1 into new.ref_seq from public.actions where work_item_id = new.work_item_id;
      new.ref_code := parent || '[A' || lpad(new.ref_seq::text, 3, '0') || ']';
    else
      perform pg_advisory_xact_lock(hashtext('ssy_act_personal'));
      select coalesce(max(ref_seq), 0) + 1 into new.ref_seq from public.actions where work_item_id is null;
      new.ref_code := 'SSY-A-' || lpad(new.ref_seq::text, 4, '0');
    end if;
  end if;
  return new;
end $$;
create trigger action_code before insert on public.actions
  for each row execute function app.action_code();

-- numara değiştirilemez
create function app.lock_ref() returns trigger language plpgsql set search_path = '' as $$
begin
  new.ref_seq := old.ref_seq; new.ref_code := old.ref_code;
  return new;
end $$;
create trigger lock_ref before update on public.work_items for each row execute function app.lock_ref();
create trigger lock_ref before update on public.actions for each row execute function app.lock_ref();

-- mevcut kayıtları açılış sırasına göre numarala
alter table public.work_items disable trigger lock_ref;
alter table public.work_items disable trigger audit;
alter table public.work_items disable trigger work_item_rules;
alter table public.work_items disable trigger touch;
with n as (
  select id, app.ref_prefix(item_type) p,
         row_number() over (partition by app.ref_prefix(item_type) order by item_no) rn
  from public.work_items)
update public.work_items w
   set ref_seq = n.rn,
       ref_code = 'SSY-' || n.p || '-' || lpad(n.rn::text, case when n.p = 'P' then 4 else 3 end, '0')
  from n where n.id = w.id;
alter table public.work_items enable trigger lock_ref;
alter table public.work_items enable trigger audit;
alter table public.work_items enable trigger work_item_rules;
alter table public.work_items enable trigger touch;

alter table public.actions disable trigger lock_ref;
alter table public.actions disable trigger audit;
alter table public.actions disable trigger action_rules;
alter table public.actions disable trigger touch;
with n as (
  select a.id, a.work_item_id, w.ref_code parent,
         row_number() over (partition by a.work_item_id order by a.action_no) rn
  from public.actions a left join public.work_items w on w.id = a.work_item_id)
update public.actions a
   set ref_seq = n.rn,
       ref_code = case when n.work_item_id is null then 'SSY-A-' || lpad(n.rn::text, 4, '0')
                       else n.parent || '[A' || lpad(n.rn::text, 3, '0') || ']' end
  from n where n.id = a.id;
alter table public.actions enable trigger lock_ref;
alter table public.actions enable trigger audit;
alter table public.actions enable trigger action_rules;
alter table public.actions enable trigger touch;

alter table public.work_items alter column ref_code set not null;
alter table public.actions alter column ref_code set not null;
