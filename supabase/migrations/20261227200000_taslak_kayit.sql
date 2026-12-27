-- Taslak kayıt: raporlarda, panoda, maillerde görünmeyen; yalnızca açan kişi, sorumlu ve yöneticilere açık kayıt.
-- Bağlı tablolar (aksiyon, risk, doküman, WBS) taslak bilgisini üst kayıttan alır.

alter table public.work_items add column if not exists is_draft boolean not null default false;
alter table public.actions    add column if not exists is_draft boolean not null default false;
alter table public.risks      add column if not exists is_draft boolean not null default false;
alter table public.documents  add column if not exists is_draft boolean not null default false;
alter table public.wbs_items  add column if not exists is_draft boolean not null default false;
create index if not exists work_items_draft_idx on public.work_items (id) where is_draft;

-- görünürlük
create or replace function app.draft_visible(p_created uuid, p_owner uuid) returns boolean
language sql stable security definer set search_path to '' as $$
  select auth.uid() is not null and (auth.uid() = p_created or auth.uid() = p_owner
    or exists (select 1 from public.profiles where id = auth.uid() and is_active and role in ('admin','manager')))
$$;
create or replace function app.draft_item_visible(p_item uuid) returns boolean
language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.work_items w where w.id = p_item and app.draft_visible(w.created_by, w.owner_id))
$$;
create or replace function app.item_is_draft(p_item uuid) returns boolean
language sql stable security definer set search_path to '' as $$
  select coalesce((select is_draft from public.work_items where id = p_item), false)
$$;

drop policy if exists draft_sel on public.work_items;
create policy draft_sel on public.work_items as restrictive for select to authenticated
  using (not is_draft or app.draft_visible(created_by, owner_id));
do $$ declare t text; begin
  foreach t in array array['actions','risks','documents','wbs_items'] loop
    execute format('drop policy if exists draft_sel on public.%I', t);
    execute format('create policy draft_sel on public.%I as restrictive for select to authenticated using (not is_draft or app.draft_item_visible(work_item_id))', t);
  end loop;
end $$;

-- bağlı kayıtlar taslak bilgisini üst kayıttan alır
create or replace function app.draft_inherit() returns trigger
language plpgsql security definer set search_path to '' as $$
begin
  new.is_draft := new.work_item_id is not null and app.item_is_draft(new.work_item_id);
  return new;
end $$;
do $$ declare t text; begin
  foreach t in array array['actions','risks','documents','wbs_items'] loop
    execute format('drop trigger if exists draft_inherit on public.%I', t);
    execute format('create trigger draft_inherit before insert or update of work_item_id, is_draft on public.%I for each row execute function app.draft_inherit()', t);
  end loop;
end $$;

-- iş kaydı kuralları: alt kayıt üst taslaksa taslaktır; yayına alma yalnızca publish_item ile; geri taslağa çevrilmez
create or replace function app.draft_rules() returns trigger
language plpgsql security definer set search_path to '' as $$
begin
  if tg_op = 'INSERT' then
    if new.parent_id is not null and app.item_is_draft(new.parent_id) then new.is_draft := true; end if;
    return new;
  end if;
  if new.is_draft and not old.is_draft then raise exception 'Yayına alınmış kayıt taslağa çevrilemez.'; end if;
  if old.is_draft and not new.is_draft and coalesce(current_setting('app.publishing', true), '') <> '1' then
    raise exception 'Taslak kayıt yalnızca "Yayına al" ile yayına alınır.';
  end if;
  return new;
end $$;
drop trigger if exists draft_rules on public.work_items;
create trigger draft_rules before insert or update of is_draft on public.work_items for each row execute function app.draft_rules();

create or replace function app.draft_cascade() returns trigger
language plpgsql security definer set search_path to '' as $$
begin
  update public.actions   set is_draft = new.is_draft where work_item_id = new.id and is_draft <> new.is_draft;
  update public.risks     set is_draft = new.is_draft where work_item_id = new.id and is_draft <> new.is_draft;
  update public.documents set is_draft = new.is_draft where work_item_id = new.id and is_draft <> new.is_draft;
  update public.wbs_items set is_draft = new.is_draft where work_item_id = new.id and is_draft <> new.is_draft;
  update public.work_items set is_draft = new.is_draft where parent_id = new.id and is_draft <> new.is_draft;
  return null;
end $$;
drop trigger if exists draft_cascade on public.work_items;
create trigger draft_cascade after update of is_draft on public.work_items for each row
  when (old.is_draft is distinct from new.is_draft) execute function app.draft_cascade();

-- yayına alma
create or replace function public.publish_item(p_id uuid) returns integer
language plpgsql security definer set search_path to '' as $$
declare w record; u uuid;
begin
  select * into w from public.work_items where id = p_id and not is_deleted;
  if w.id is null then raise exception 'Kayıt bulunamadı.'; end if;
  if not w.is_draft then raise exception 'Bu kayıt zaten yayında.'; end if;
  if not (app.draft_visible(w.created_by, w.owner_id) and app.can_edit_item(p_id)) then raise exception 'Bu taslağı yayına alma yetkiniz yok.'; end if;
  if w.parent_id is not null and app.item_is_draft(w.parent_id) then raise exception 'Önce üst kayıt yayına alınmalı.'; end if;
  perform set_config('app.publishing', '1', true);
  update public.work_items set is_draft = false where id = p_id;
  perform set_config('app.publishing', '', true);
  insert into public.work_notes (work_item_id, author_id, note_type, body) values (p_id, auth.uid(), 'guncelleme', 'Kayıt taslaktan yayına alındı.');
  for u in select w.owner_id union select user_id from public.work_assignees where work_item_id = p_id
           union select user_id from public.project_team where work_item_id = p_id and user_id is not null loop
    if u is distinct from auth.uid() then
      perform app.notify(u, 'atama', 'Kayıt yayına alındı: ' || w.title, app.who() || ' tarafından · ' || w.ref_code, '#/kayit/' || w.item_no, null);
    end if;
  end loop;
  return w.item_no;
end $$;
revoke all on function public.publish_item(uuid) from public, anon;
grant execute on function public.publish_item(uuid) to authenticated;

-- mevcut fonksiyonlara taslak kuralı: metin değiştirme, her değişiklik doğrulanır
create or replace function app._patch(p_fn regprocedure, p_from text, p_to text) returns void
language plpgsql set search_path to '' as $$
declare d text := pg_get_functiondef(p_fn); n text;
begin
  if position(p_to in d) > 0 then return; end if; -- zaten uygulanmış
  n := replace(d, p_from, p_to);
  if n = d then raise exception 'yama bulunamadı: % → %', p_fn, left(p_from, 80); end if;
  execute n;
end $$;

-- bildirimler: taslak kayıtlar için gönderilmez
select app._patch('app.trg_notify_owner()', E'begin\n  if tg_op', E'begin\n  if new.is_draft then return null; end if;\n  if tg_op');
select app._patch('app.trg_notify_action()', E'begin\n  select title into it', E'begin\n  if new.is_draft then return null; end if;\n  select title into it');
select app._patch('app.trg_notify_assignee()', E'begin\n  select id, title, item_no into w', E'begin\n  if app.item_is_draft(new.work_item_id) then return null; end if;\n  select id, title, item_no into w');
select app._patch('app.trg_notify_risk()', E'begin\n  select ref_code, title, owner_id into it', E'begin\n  if new.is_draft then return null; end if;\n  select ref_code, title, owner_id into it');
select app._patch('app.trg_notify_team()', E'  if new.user_id is null then return new; end if;', E'  if new.user_id is null or app.item_is_draft(new.work_item_id) then return new; end if;');
select app._patch('app.notify_item_people(uuid,text,text,text)', 'where id = p_item and not is_deleted;', 'where id = p_item and not is_deleted and not is_draft;');

-- günlük özet
select app._patch('app.digest_items(uuid)', E'where a.assignee_id = p_user and a.status = \'acik\' and a.action_type = \'onay\';', E'where a.assignee_id = p_user and a.status = \'acik\' and a.action_type = \'onay\' and not a.is_draft;');
select app._patch('app.digest_items(uuid)', E'where a.close_status = \'onay_bekliyor\' and', E'where a.close_status = \'onay_bekliyor\' and not a.is_draft and');
select app._patch('app.digest_items(uuid)', E'and a.action_type <> \'onay\' and a.due_date <= t + 1;', E'and a.action_type <> \'onay\' and a.due_date <= t + 1 and not a.is_draft;');
select app._patch('app.digest_items(uuid)', E'where w.owner_id = p_user and not w.is_deleted and', E'where w.owner_id = p_user and not w.is_deleted and not w.is_draft and');
select app._patch('app.digest_items(uuid)', E'and x.review_date <= t;', E'and x.review_date <= t and not x.is_draft;');
select app._patch('app.digest_wbs(uuid)', 'and not i.is_deleted and', 'and not i.is_deleted and not i.is_draft and');
select app._patch('app.wbs_alert_rows(date)', 'where not i.is_deleted and', 'where not i.is_deleted and not i.is_draft and');
select app._patch('app.wbs_alert_rows(date)', 'and not pi.is_deleted', 'and not pi.is_deleted and not pi.is_draft');

-- haftalık paydaş raporu ve eksik bilgiler
select app._patch('public.weekly_report(date,uuid)', 'and w.parent_id is null and not w.is_deleted and', 'and w.parent_id is null and not w.is_deleted and not w.is_draft and');
select app._patch('public.weekly_report(date,uuid)', 'on not c.is_deleted and c.status', 'on not c.is_deleted and not c.is_draft and c.status');
select app._patch('public.missing_info(integer,uuid)', 'with w as (select * from public.work_items where not is_deleted and', 'with w as (select * from public.work_items where not is_deleted and not is_draft and');

drop function app._patch(regprocedure, text, text);
