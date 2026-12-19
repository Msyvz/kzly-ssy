-- Risk kaydı: proje / talep riskleri, olasılık × etki, sorumlu, önlem aksiyonları
create table if not exists public.risks (
  id uuid primary key default gen_random_uuid(),
  ref_seq int,
  ref_code text unique,
  work_item_id uuid references public.work_items(id) on delete set null,
  title text not null check (length(trim(title)) > 0),
  description text,
  category text not null default 'operasyonel' check (category in ('teknik','takvim','maliyet','tedarikci','kaynak','guvenlik','uyum','operasyonel','diger')),
  probability int not null check (probability between 1 and 5),
  impact int not null check (impact between 1 and 5),
  score int generated always as (probability * impact) stored,
  target_probability int check (target_probability between 1 and 5),
  target_impact int check (target_impact between 1 and 5),
  owner_id uuid references public.profiles(id),
  response text not null default 'azalt' check (response in ('azalt','kacin','aktar','kabul')),
  mitigation text,
  contingency text,
  trigger_note text,
  status text not null default 'acik' check (status in ('acik','izleniyor','gerceklesti','kapandi')),
  review_date date,
  last_review_at timestamptz,
  closed_at timestamptz,
  created_by uuid default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists risks_item_idx on public.risks(work_item_id);
create index if not exists risks_owner_idx on public.risks(owner_id);

alter table public.actions add column if not exists risk_id uuid references public.risks(id) on delete set null;
create index if not exists actions_risk_idx on public.actions(risk_id);

create or replace function app.can_edit_risk(r uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select app.is_manager() or (app.is_active() and exists (
    select 1 from public.risks x where x.id = r and (x.owner_id = auth.uid() or x.created_by = auth.uid()
      or (x.work_item_id is not null and app.can_edit_item(x.work_item_id)))))
$$;
revoke all on function app.can_edit_risk(uuid) from public, anon;
grant execute on function app.can_edit_risk(uuid) to authenticated;

create or replace function app.risk_rules() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform pg_advisory_xact_lock(hashtext('ssy_risk'));
    select coalesce(max(ref_seq), 0) + 1 into new.ref_seq from public.risks;
    new.ref_code := 'SSY-R-' || lpad(new.ref_seq::text, 4, '0');
  else
    new.ref_seq := old.ref_seq; new.ref_code := old.ref_code; new.created_by := old.created_by; new.created_at := old.created_at;
  end if;
  if new.status = 'kapandi' and (tg_op = 'INSERT' or old.status <> 'kapandi') then new.closed_at := now();
  elsif new.status <> 'kapandi' then new.closed_at := null; end if;
  return new;
end $$;

create or replace function app.trg_notify_risk() returns trigger language plpgsql security definer set search_path = '' as $$
declare it record; lnk text := '#/riskler?r=' || new.ref_code; lvl text;
begin
  select ref_code, title, owner_id into it from public.work_items where id = new.work_item_id;
  lvl := case when new.score >= 15 then 'Kritik' when new.score >= 10 then 'Yüksek' when new.score >= 5 then 'Orta' else 'Düşük' end;
  if tg_op = 'INSERT' or new.owner_id is distinct from old.owner_id then
    perform app.notify(new.owner_id, 'atama', 'Size risk atandı: ' || new.title,
      app.who() || ' tarafından · ' || new.ref_code || ' · ' || lvl || ' (' || new.score || ')' || coalesce(' · ' || it.ref_code, ''), lnk);
  end if;
  -- kritik seviyeye çıkan risk: bağlı kaydın sorumlusuna haber ver
  if new.score >= 15 and new.status in ('acik','izleniyor') and (tg_op = 'INSERT' or old.score < 15) and it.owner_id is distinct from new.owner_id then
    perform app.notify(it.owner_id, 'risk', 'Kritik risk: ' || new.title,
      coalesce(it.ref_code || ' · ' || it.title || ' · ', '') || 'skor ' || new.score || ' · ' || app.who(), lnk, 'risk_krit_' || new.id || '_' || to_char(now(), 'YYYYMMDD'));
  end if;
  if tg_op = 'UPDATE' and new.status is distinct from old.status and new.status = 'gerceklesti' then
    perform app.notify(it.owner_id, 'risk', 'Risk gerçekleşti: ' || new.title,
      coalesce(it.ref_code || ' · ', '') || new.ref_code || ' · ' || app.who(), lnk);
    perform app.notify(new.created_by, 'risk', 'Risk gerçekleşti: ' || new.title, new.ref_code || ' · ' || app.who(), lnk);
  end if;
  return null;
end $$;

drop trigger if exists risk_rules on public.risks;
create trigger risk_rules before insert or update on public.risks for each row execute function app.risk_rules();
drop trigger if exists touch on public.risks;
create trigger touch before update on public.risks for each row execute function app.touch();
drop trigger if exists audit on public.risks;
create trigger audit after insert or update or delete on public.risks for each row execute function app.audit();
drop trigger if exists notify on public.risks;
create trigger notify after insert or update on public.risks for each row execute function app.trg_notify_risk();

alter table public.risks enable row level security;
drop policy if exists sel on public.risks;
drop policy if exists ins on public.risks;
drop policy if exists upd on public.risks;
drop policy if exists del on public.risks;
create policy sel on public.risks for select to authenticated using ((select app.is_active()));
create policy ins on public.risks for insert to authenticated with check ((select app.is_active()) and created_by = auth.uid());
create policy upd on public.risks for update to authenticated using (app.can_edit_risk(id)) with check ((select app.is_active()));
create policy del on public.risks for delete to authenticated using ((select app.is_manager()) or created_by = auth.uid());
revoke all on public.risks from anon;
grant select, insert, update, delete on public.risks to authenticated, service_role;

-- önlem aksiyonları: riskin sorumlusu aksiyon atayabilsin ve görebilsin
create or replace function app.can_see_action(act uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select app.is_manager() or (app.is_active() and exists (
    select 1 from public.actions a where a.id = act and (
         a.assignee_id = auth.uid()
      or a.created_by = auth.uid()
      or exists (select 1 from public.work_items w where w.id = a.work_item_id and w.owner_id = auth.uid())
      or exists (select 1 from public.actions d where d.id = a.depends_on and d.assignee_id = auth.uid())
      or exists (select 1 from public.actions d where d.depends_on = a.id and d.assignee_id = auth.uid())
      or exists (select 1 from public.risks r where r.id = a.risk_id and (r.owner_id = auth.uid() or r.created_by = auth.uid()))
  )))
$$;
drop policy if exists ins on public.actions;
drop policy if exists upd on public.actions;
drop policy if exists del on public.actions;
create policy ins on public.actions for insert to authenticated with check ((select app.is_manager()) or ((select app.is_active()) and created_by = auth.uid() and (assignee_id = auth.uid() or (work_item_id is not null and app.can_edit_item(work_item_id)) or (risk_id is not null and app.can_edit_risk(risk_id)))));
create policy upd on public.actions for update to authenticated using ((select app.is_manager()) or ((select app.is_active()) and (assignee_id = auth.uid() or created_by = auth.uid() or (work_item_id is not null and app.can_edit_item(work_item_id)) or (risk_id is not null and app.can_edit_risk(risk_id)))))
  with check ((select app.is_manager()) or ((select app.is_active()) and (assignee_id = auth.uid() or (work_item_id is not null and app.can_edit_item(work_item_id)) or (risk_id is not null and app.can_edit_risk(risk_id)))));
create policy del on public.actions for delete to authenticated using ((select app.is_manager()) or ((select app.is_active()) and (created_by = auth.uid() or (work_item_id is not null and app.can_edit_item(work_item_id)) or (risk_id is not null and app.can_edit_risk(risk_id)))));

-- günlük özet: gözden geçirme tarihi gelen riskler
do $do$
declare d text := pg_get_functiondef('app.digest_items(uuid)'::regprocedure);
begin
  if position('-- riskler' in d) = 0 then
    d := replace(d, '  -- sözleşmeler (uygulamadaki', $s$  -- riskler: sorumlu olduğu, gözden geçirme tarihi gelmiş açık riskler
  select coalesce(jsonb_agg(jsonb_build_object('t', x.ref_code || ' · ' || x.title, 's', concat_ws(' · ',
      case when x.score >= 15 then 'Kritik' when x.score >= 10 then 'Yüksek' when x.score >= 5 then 'Orta' else 'Düşük' end || ' (' || x.score || ')',
      case when x.review_date < t then 'gözden geçirme ' || (t - x.review_date) || ' gün gecikti' else 'bugün gözden geçirilmeli' end),
      'link', '#/riskler?r=' || x.ref_code, 'late', x.review_date < t) order by x.score desc, x.review_date), '[]')
    into rows from public.risks x
    where x.owner_id = p_user and x.status in ('acik','izleniyor') and x.review_date <= t;
  if jsonb_array_length(rows) > 0 then sec := sec || jsonb_build_array(jsonb_build_object('k','risk','title','Gözden geçirilmesi gereken riskleriniz','rows',rows)); end if;

  -- sözleşmeler (uygulamadaki$s$);
    execute d;
  end if;
end $do$;

-- bildirim türü ve risk geçmişinin ekipçe görülmesi
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind = any (array['atama','onay','tamamlandi','not','dokuman','sorumlu','hatirlatma','sozlesme','gecikme','risk']));
alter policy team_history on public.audit_logs using ((select app.is_active()) and table_name = any (array['work_items','work_assignees','work_notes','change_requests','procurement_requests','vendor_products','assets','vendors','request_lines','catalog_items','catalog_prices','cost_centers','cost_allocations','consultancy_logs','cost_projects','contracts','documents','risks']));
