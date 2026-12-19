alter table public.actions
  add column if not exists close_type text check (close_type in ('tam','kismi')),
  add column if not exists close_note text,
  add column if not exists completion_pct int check (completion_pct between 0 and 100),
  add column if not exists remaining_note text,
  add column if not exists close_status text check (close_status in ('onay_bekliyor','onaylandi','reddedildi')),
  add column if not exists close_requested_by uuid references public.profiles(id),
  add column if not exists close_requested_at timestamptz,
  add column if not exists close_approver_id uuid references public.profiles(id),
  add column if not exists close_decided_by uuid references public.profiles(id),
  add column if not exists close_decided_at timestamptz,
  add column if not exists close_decision_note text,
  add column if not exists followup_id uuid references public.actions(id) on delete set null;

-- kapatma yalnızca kapatma penceresi (close_action / decide_action_close) üzerinden yapılır
create or replace function app.action_rules() returns trigger language plpgsql security definer set search_path to 'public', 'app' as $function$
declare cur uuid; n int := 0; via boolean := coalesce(current_setting('ssy.close', true), '') = '1';
begin
  if tg_op = 'UPDATE' and auth.uid() is not null and not app.is_admin() then
    if new.created_by is distinct from old.created_by
       or new.work_item_id is distinct from old.work_item_id then
      raise exception 'Aksiyonu açan kişi ve bağlı kayıt yalnızca yönetici tarafından değiştirilebilir';
    end if;
    if new.approval_result is distinct from old.approval_result
       and auth.uid() <> old.assignee_id and not app.is_manager() then
      raise exception 'Onay kararını yalnızca onaylayıcı verebilir';
    end if;
  end if;
  if tg_op = 'UPDATE' and not via and auth.uid() is not null then
    if (new.close_type, new.close_note, new.completion_pct, new.remaining_note, new.close_status, new.close_approver_id, new.close_decided_by, new.close_decision_note, new.followup_id)
       is distinct from (old.close_type, old.close_note, old.completion_pct, old.remaining_note, old.close_status, old.close_approver_id, old.close_decided_by, old.close_decision_note, old.followup_id)
       and new.status = old.status then
      raise exception 'Kapanış bilgileri yalnızca kapatma penceresinden değiştirilebilir';
    end if;
    if new.status = 'tamamlandi' and old.status <> 'tamamlandi' and new.action_type <> 'onay' and new.approval_result is null then
      raise exception 'Aksiyonu kapatmak için kutucuğa tıklayıp kapanış notu girin';
    end if;
    if old.close_status = 'onay_bekliyor' and new.status = 'iptal' then
      new.close_status := null; new.close_type := null;
    end if;
  end if;
  -- yeniden açılınca kapanış bilgileri temizlenir (geçmişte iz kalır)
  if tg_op = 'UPDATE' and old.status = 'tamamlandi' and new.status = 'acik' then
    new.close_type := null; new.close_note := null; new.completion_pct := null; new.remaining_note := null; new.close_status := null;
    new.close_requested_by := null; new.close_requested_at := null; new.close_approver_id := null; new.close_decided_by := null; new.close_decided_at := null; new.close_decision_note := null;
  end if;
  if new.depends_on is not null then
    if new.depends_on = new.id then raise exception 'Aksiyon kendisine bağlanamaz'; end if;
    if not exists (select 1 from public.actions d where d.id = new.depends_on) then
      raise exception 'Bağlanan aksiyon bulunamadı';
    end if;
    cur := new.depends_on;
    while cur is not null and n < 200 loop
      select d.depends_on into cur from public.actions d where d.id = cur;
      if cur = new.id then raise exception 'Döngüsel bağımlılık: seçilen aksiyon zaten bu aksiyonun bitmesini bekliyor'; end if;
      n := n + 1;
    end loop;
  end if;
  if new.approval_result is not null then
    new.status := 'tamamlandi';
  end if;
  if new.status = 'tamamlandi' then
    new.completed_at := coalesce(new.completed_at, now());
  else
    new.completed_at := null;
  end if;
  return new;
end $function$;

create or replace function app.can_manage_action(a public.actions) returns boolean language sql stable security definer set search_path = '' as $$
  select app.is_manager() or (app.is_active() and (a.assignee_id = auth.uid() or a.created_by = auth.uid()
    or (a.work_item_id is not null and app.can_edit_item(a.work_item_id)) or (a.risk_id is not null and app.can_edit_risk(a.risk_id))))
$$;

create or replace function public.close_action(p_id uuid, p_type text, p_note text, p_pct int default null, p_remaining text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare a public.actions; apr uuid; lnk text; it text;
begin
  select * into a from public.actions where id = p_id for update;
  if not found then raise exception 'Aksiyon bulunamadı'; end if;
  if not app.can_manage_action(a) then raise exception 'Bu aksiyonu kapatma yetkiniz yok'; end if;
  if a.status <> 'acik' then raise exception 'Aksiyon zaten kapalı'; end if;
  if a.action_type = 'onay' then raise exception 'Onay aksiyonları Onayla / Reddet ile kapanır'; end if;
  if a.close_status = 'onay_bekliyor' then raise exception 'Bu aksiyonun kısmi kapanışı zaten onay bekliyor'; end if;
  if length(trim(coalesce(p_note, ''))) < 3 then raise exception 'Kapanış notu zorunlu: ne yapıldığını ve sonucu yazın'; end if;
  perform set_config('ssy.close', '1', true);
  lnk := app.item_link(a.work_item_id);
  select title into it from public.work_items where id = a.work_item_id;
  if p_type = 'tam' then
    update public.actions set status = 'tamamlandi', close_type = 'tam', close_note = trim(p_note), completion_pct = 100, remaining_note = null,
      close_status = null, close_requested_by = auth.uid(), close_requested_at = now() where id = p_id;
    return jsonb_build_object('status', 'tamamlandi');
  elsif p_type = 'kismi' then
    if p_pct is null or p_pct < 1 or p_pct > 99 then raise exception 'Kısmi kapanışta tamamlanma yüzdesi 1–99 arasında olmalı'; end if;
    if length(trim(coalesce(p_remaining, ''))) < 3 then raise exception 'Kısmi kapanışta kalan işi yazın'; end if;
    -- onaylayan: aksiyonu atayan → bağlı kaydın sorumlusu → riskin sorumlusu (talep edenden farklı ilk kişi); yoksa yöneticiler
    apr := case when a.created_by is distinct from auth.uid() then a.created_by end;
    if apr is null then select owner_id into apr from public.work_items where id = a.work_item_id and owner_id is distinct from auth.uid(); end if;
    if apr is null then select owner_id into apr from public.risks where id = a.risk_id and owner_id is distinct from auth.uid(); end if;
    if apr is not null and not exists (select 1 from public.profiles where id = apr and is_active) then apr := null; end if;
    update public.actions set close_type = 'kismi', close_note = trim(p_note), completion_pct = p_pct, remaining_note = trim(p_remaining),
      close_status = 'onay_bekliyor', close_requested_by = auth.uid(), close_requested_at = now(), close_approver_id = apr,
      close_decided_by = null, close_decided_at = null, close_decision_note = null where id = p_id;
    if apr is not null then
      perform app.notify(apr, 'onay', 'Kısmi kapanış onayınızı bekliyor: ' || a.title,
        app.who() || ' · %' || p_pct || ' tamamlandı' || coalesce(' · ' || it, '') || ' · Kalan: ' || left(trim(p_remaining), 200), lnk, 'kclose_' || a.id || '_' || extract(epoch from now())::bigint);
    else
      perform app.notify(p.id, 'onay', 'Kısmi kapanış onayı bekleniyor: ' || a.title,
        app.who() || ' · %' || p_pct || ' tamamlandı' || coalesce(' · ' || it, ''), lnk, 'kclose_' || a.id || '_' || extract(epoch from now())::bigint)
        from public.profiles p where p.role in ('admin','manager') and p.is_active;
    end if;
    return jsonb_build_object('status', 'onay_bekliyor', 'approver', apr);
  else
    raise exception 'Geçersiz kapanış türü';
  end if;
end $$;

create or replace function public.decide_action_close(p_id uuid, p_ok boolean, p_note text default null, p_followup boolean default false, p_followup_due date default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare a public.actions; fid uuid; lnk text;
begin
  select * into a from public.actions where id = p_id for update;
  if not found then raise exception 'Aksiyon bulunamadı'; end if;
  if a.close_status is distinct from 'onay_bekliyor' then raise exception 'Bu aksiyon için bekleyen bir kısmi kapanış yok'; end if;
  if not (a.close_approver_id = auth.uid() or app.is_manager()) then raise exception 'Bu kapanışı yalnızca onaylayıcı ya da yönetici onaylayabilir'; end if;
  if auth.uid() = a.close_requested_by and not (app.is_admin() and (a.close_approver_id is null or a.close_approver_id = auth.uid())) then
    raise exception 'Kendi kısmi kapanış talebinizi onaylayamazsınız';
  end if;
  if not p_ok and length(trim(coalesce(p_note, ''))) < 3 then raise exception 'Reddederken gerekçe yazın'; end if;
  perform set_config('ssy.close', '1', true);
  lnk := app.item_link(a.work_item_id);
  if p_ok then
    if p_followup then
      insert into public.actions (work_item_id, risk_id, action_type, title, description, assignee_id, due_date, status, created_by)
        values (a.work_item_id, a.risk_id, a.action_type, left('Kalan iş: ' || a.title, 300), a.remaining_note, a.assignee_id, p_followup_due, 'acik', auth.uid())
        returning id into fid;
    end if;
    update public.actions set status = 'tamamlandi', close_status = 'onaylandi', close_decided_by = auth.uid(), close_decided_at = now(),
      close_decision_note = nullif(trim(coalesce(p_note, '')), ''), followup_id = fid where id = p_id;
    perform app.notify(a.close_requested_by, 'tamamlandi', 'Kısmi kapanış onaylandı: ' || a.title,
      app.who() || coalesce(' · ' || nullif(trim(coalesce(p_note, '')), ''), '') || case when fid is not null then ' · Kalan iş için yeni aksiyon açıldı' else '' end, lnk);
  else
    update public.actions set close_status = 'reddedildi', close_decided_by = auth.uid(), close_decided_at = now(), close_decision_note = trim(p_note) where id = p_id;
    perform app.notify(a.close_requested_by, 'tamamlandi', 'Kısmi kapanış reddedildi: ' || a.title, app.who() || ' · ' || left(trim(p_note), 300), lnk);
  end if;
  return jsonb_build_object('ok', p_ok, 'followup', fid);
end $$;

revoke all on function public.close_action(uuid, text, text, int, text) from public, anon;
revoke all on function public.decide_action_close(uuid, boolean, text, boolean, date) from public, anon;
revoke all on function app.can_manage_action(public.actions) from public, anon;
grant execute on function public.close_action(uuid, text, text, int, text) to authenticated;
grant execute on function public.decide_action_close(uuid, boolean, text, boolean, date) to authenticated;
grant execute on function app.can_manage_action(public.actions) to authenticated;

-- tamamlanma bildiriminde kapanış notu
do $do$
declare d text := pg_get_functiondef('app.trg_notify_action()'::regprocedure);
begin
  d := replace(d, $s$coalesce(' · ' || left(new.result_note, 200), '')$s$, $s$coalesce(' · ' || left(coalesce(new.close_note, new.result_note), 200), '')$s$);
  -- kısmi kapanış onayı ayrıca bildiriliyor
  d := replace(d, $s$if tg_op = 'UPDATE' and new.status is distinct from old.status and new.status in ('tamamlandi', 'iptal') then$s$,
                  $s$if tg_op = 'UPDATE' and new.status is distinct from old.status and new.status in ('tamamlandi', 'iptal') and new.close_status is distinct from 'onaylandi' then$s$);
  execute d;
end $do$;

-- günlük özet: kısmi kapanış onayları
do $do$
declare d text := pg_get_functiondef('app.digest_items(uuid)'::regprocedure);
begin
  if position('-- kısmi kapanış' in d) = 0 then
    d := replace(d, '  -- aksiyonlar: gecikmiş, bugün, yarın', $s$  -- kısmi kapanış onayları
  select coalesce(jsonb_agg(jsonb_build_object('t', a.title, 's', concat_ws(' · ', '%' || a.completion_pct || ' tamamlandı', (select coalesce(full_name, email) from public.profiles where id = a.close_requested_by), w.ref_code), 'link', case when w.item_no is not null then '#/kayit/' || w.item_no else '#/gorevlerim' end, 'late', a.close_requested_at < now() - interval '3 days') order by a.close_requested_at), '[]')
    into rows from public.actions a left join public.work_items w on w.id = a.work_item_id
    where a.close_status = 'onay_bekliyor' and (a.close_approver_id = p_user or (a.close_approver_id is null and mgr and a.close_requested_by <> p_user));
  if jsonb_array_length(rows) > 0 then sec := sec || jsonb_build_array(jsonb_build_object('k','kclose','title','Kısmi kapanış onayınızı bekleyenler','rows',rows)); end if;

  -- aksiyonlar: gecikmiş, bugün, yarın$s$);
    execute d;
  end if;
end $do$;
