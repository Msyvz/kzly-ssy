-- bildirimler (Supabase migration 20261215160943)
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('atama','onay','tamamlandi','not','dokuman','sorumlu','hatirlatma','sozlesme','gecikme')),
  title text not null check (char_length(title) between 1 and 300),
  body text check (char_length(body) <= 1000),
  link text check (link is null or link ~ '^#/'),
  ref_key text check (char_length(ref_key) <= 200),
  actor_id uuid references public.profiles(id) on delete set null,
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index notifications_user_key on public.notifications (user_id, ref_key) where ref_key is not null;
create index notifications_user_created on public.notifications (user_id, created_at desc);

alter table public.notifications enable row level security;
create policy notif_sel on public.notifications for select to authenticated using (user_id = auth.uid());
create policy notif_ins on public.notifications for insert to authenticated
  with check (user_id = auth.uid() and app.is_active() and kind in ('hatirlatma','sozlesme','gecikme') and actor_id is null);
create policy notif_upd on public.notifications for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy notif_del on public.notifications for delete to authenticated using (user_id = auth.uid());
revoke all on public.notifications from anon;
grant select, insert, delete on public.notifications to authenticated;
grant update (is_read) on public.notifications to authenticated;

alter publication supabase_realtime add table public.notifications;

-- bildirim üretici (başkasının yaptığı işlemler için)
create or replace function app.notify(p_user uuid, p_kind text, p_title text, p_body text, p_link text, p_key text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_user is null or p_user = auth.uid() then return; end if;
  if not exists (select 1 from public.profiles where id = p_user and is_active) then return; end if;
  insert into public.notifications (user_id, kind, title, body, link, ref_key, actor_id)
    values (p_user, p_kind, left(p_title, 300), left(p_body, 1000), p_link, p_key, auth.uid())
    on conflict (user_id, ref_key) where ref_key is not null do nothing;
end $$;

create or replace function app.who() returns text language sql stable security definer set search_path = '' as $$
  select coalesce((select coalesce(full_name, email) from public.profiles where id = auth.uid()), 'Sistem')
$$;

create or replace function app.item_link(p_item uuid) returns text language sql stable security definer set search_path = '' as $$
  select case when p_item is null then '#/aksiyonlar' else coalesce((select '#/kayit/' || item_no from public.work_items where id = p_item), '#/aksiyonlar') end
$$;

create or replace function app.trg_notify_action() returns trigger language plpgsql security definer set search_path = '' as $$
declare t text; lnk text := app.item_link(new.work_item_id); it text;
begin
  select title into it from public.work_items where id = new.work_item_id;
  t := case new.action_type when 'onay' then 'Onayınız bekleniyor' when 'gorev' then 'Size yeni görev atandı' when 'takip' then 'Size takip atandı' else 'Size yeni aksiyon atandı' end;
  if tg_op = 'INSERT' or new.assignee_id is distinct from old.assignee_id then
    perform app.notify(new.assignee_id, case when new.action_type = 'onay' then 'onay' else 'atama' end,
      t || ': ' || new.title,
      app.who() || ' tarafından' || coalesce(' · ' || it, '') || coalesce(' · son tarih ' || to_char(new.due_date, 'DD.MM.YYYY'), ''), lnk);
  end if;
  if tg_op = 'UPDATE' and new.status is distinct from old.status and new.status in ('tamamlandi', 'iptal') then
    perform app.notify(new.created_by, 'tamamlandi',
      case when new.approval_result = 'onaylandi' then 'Onaylandı: ' when new.approval_result = 'reddedildi' then 'Reddedildi: '
           when new.status = 'iptal' then 'İptal edildi: ' else 'Tamamlandı: ' end || new.title,
      app.who() || coalesce(' · ' || it, '') || coalesce(' · ' || left(new.result_note, 200), ''), lnk);
  end if;
  return null;
end $$;
create trigger notify after insert or update of assignee_id, status on public.actions for each row execute function app.trg_notify_action();

create or replace function app.trg_notify_assignee() returns trigger language plpgsql security definer set search_path = '' as $$
declare w record;
begin
  select id, title, item_no into w from public.work_items where id = new.work_item_id;
  perform app.notify(new.user_id, 'atama', 'Bir kayda atandınız: ' || w.title, app.who() || ' sizi ekledi', '#/kayit/' || w.item_no);
  return null;
end $$;
create trigger notify after insert on public.work_assignees for each row execute function app.trg_notify_assignee();

create or replace function app.trg_notify_owner() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' or new.owner_id is distinct from old.owner_id then
    perform app.notify(new.owner_id, 'sorumlu', 'Bir kaydın sorumlusu oldunuz: ' || new.title, app.who() || ' tarafından', '#/kayit/' || new.item_no);
  end if;
  return null;
end $$;
create trigger notify after insert or update of owner_id on public.work_items for each row execute function app.trg_notify_owner();

-- kayda not / doküman eklenince sorumlu + atananlara
create or replace function app.notify_item_people(p_item uuid, p_kind text, p_title text, p_body text) returns void
language plpgsql security definer set search_path = '' as $$
declare w record; u uuid;
begin
  select id, title, item_no, owner_id into w from public.work_items where id = p_item and not is_deleted;
  if w.id is null then return; end if;
  for u in select w.owner_id union select user_id from public.work_assignees where work_item_id = p_item loop
    perform app.notify(u, p_kind, p_title || ': ' || w.title, p_body, '#/kayit/' || w.item_no);
  end loop;
end $$;
create or replace function app.trg_notify_note() returns trigger language plpgsql security definer set search_path = '' as $$
begin perform app.notify_item_people(new.work_item_id, 'not', 'Yeni not', app.who() || ': ' || left(new.body, 300)); return null; end $$;
create trigger notify after insert on public.work_notes for each row execute function app.trg_notify_note();
create or replace function app.trg_notify_doc() returns trigger language plpgsql security definer set search_path = '' as $$
begin perform app.notify_item_people(new.work_item_id, 'dokuman', 'Yeni doküman', app.who() || ': ' || new.title); return null; end $$;
create trigger notify after insert on public.documents for each row execute function app.trg_notify_doc();

revoke all on function app.notify(uuid, text, text, text, text, text), app.notify_item_people(uuid, text, text, text) from public, anon, authenticated;
