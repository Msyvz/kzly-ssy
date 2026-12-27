-- Yazışma (e-posta) analizi ve öneri kuyruğu
-- documents: yazışma türleri, kısa özet, kaynak (kullanıcı / SSGY Asistan), tekrar ayıklama anahtarı
alter table public.documents add column if not exists mail_kinds text[] not null default '{}';
alter table public.documents add column if not exists summary text;
alter table public.documents add column if not exists source text not null default 'kullanici';
alter table public.documents add column if not exists message_key text;
alter table public.documents drop constraint if exists documents_kinds_chk;
alter table public.documents add constraint documents_kinds_chk check (mail_kinds <@ array['bilgi','talep','karar','onay','teslim','gecikme','sorun']::text[]);
alter table public.documents drop constraint if exists documents_summary_chk;
alter table public.documents add constraint documents_summary_chk check (summary is null or length(summary) <= 2000);
alter table public.documents drop constraint if exists documents_source_chk;
alter table public.documents add constraint documents_source_chk check (source in ('kullanici','asistan'));
create unique index if not exists documents_msgkey_uq on public.documents (work_item_id, message_key) where message_key is not null;

-- öneri kuyruğu: SSGY Asistan yazışmalardan değişiklik önerir, kullanıcı onaylar
create table if not exists public.ai_suggestions (
  id uuid primary key default gen_random_uuid(),
  work_item_id uuid references public.work_items(id) on delete cascade,
  document_id uuid references public.documents(id) on delete set null,
  kind text not null check (kind in ('wbs_ilerleme','aksiyon_kapat','aksiyon_yeni','risk_yeni','bitis_tarihi','durum','eslestir')),
  title text not null check (length(btrim(title)) between 1 and 300),
  payload jsonb not null default '{}',
  evidence text check (evidence is null or length(evidence) <= 2000),
  evidence_src text check (evidence_src is null or length(evidence_src) <= 300),
  confidence text not null default 'kontrol' check (confidence in ('kesin','kontrol')),
  status text not null default 'bekliyor' check (status in ('bekliyor','uygulandi','reddedildi')),
  result_note text,
  created_at timestamptz not null default now(),
  decided_by uuid references public.profiles(id) on delete set null,
  decided_at timestamptz
);
create index if not exists ai_suggestions_item_idx on public.ai_suggestions (work_item_id) where status = 'bekliyor';
create index if not exists ai_suggestions_doc_idx on public.ai_suggestions (document_id);
create index if not exists ai_suggestions_decided_idx on public.ai_suggestions (decided_by);
alter table public.ai_suggestions enable row level security;
-- görme: yöneticiler hepsini; diğerleri düzenleyebildikleri kayıtlara ait önerileri
create policy sel on public.ai_suggestions for select to authenticated
  using ((select app.is_manager()) or (work_item_id is not null and app.can_edit_item(work_item_id)));
create policy upd on public.ai_suggestions for update to authenticated
  using ((select app.is_manager()) or (work_item_id is not null and app.can_edit_item(work_item_id)))
  with check ((select app.is_active()));
grant select, update on public.ai_suggestions to authenticated;

-- öneriyi uygula: kullanıcının kendi yetkileriyle çalışır (security invoker); p_over ile kullanıcı değerleri değiştirebilir
create or replace function public.suggestion_apply(p_id uuid, p_over jsonb default '{}')
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare s public.ai_suggestions; p jsonb; wi uuid; d uuid; n int;
begin
  select * into s from public.ai_suggestions where id = p_id for update;
  if not found then raise exception 'Öneri bulunamadı'; end if;
  if s.status <> 'bekliyor' then raise exception 'Bu öneri zaten sonuçlandırılmış'; end if;
  p := s.payload || coalesce(p_over, '{}');
  wi := coalesce(nullif(p->>'work_item_id','')::uuid, s.work_item_id);
  if s.kind = 'wbs_ilerleme' then
    update public.wbs_items set progress = least(100, greatest(0, (p->>'progress')::numeric)),
      actual_start = coalesce(actual_start, nullif(p->>'actual_start','')::date, case when (p->>'progress')::numeric > 0 then nullif(p->>'actual_end','')::date end),
      actual_end = case when (p->>'progress')::numeric >= 100 then coalesce(nullif(p->>'actual_end','')::date, actual_end, current_date) else actual_end end
      where id = (p->>'wbs_id')::uuid and work_item_id = wi;
    get diagnostics n = row_count; if n = 0 then raise exception 'WBS görevi bulunamadı veya yetkiniz yok'; end if;
  elsif s.kind = 'aksiyon_kapat' then
    perform public.close_action((p->>'action_id')::uuid, 'tam', p->>'note');
  elsif s.kind = 'aksiyon_yeni' then
    insert into public.actions (work_item_id, action_type, title, description, assignee_id, due_date, created_by)
      values (wi, 'aksiyon', p->>'title', nullif(p->>'description',''), coalesce(nullif(p->>'assignee_id','')::uuid, auth.uid()), nullif(p->>'due_date','')::date, auth.uid());
  elsif s.kind = 'risk_yeni' then
    insert into public.risks (work_item_id, title, description, category, probability, impact, owner_id, response, status, created_by)
      values (wi, p->>'title', nullif(p->>'description',''), coalesce(nullif(p->>'category',''), 'diger'),
        coalesce((p->>'probability')::int, 3), coalesce((p->>'impact')::int, 3), coalesce(nullif(p->>'owner_id','')::uuid, auth.uid()), 'azalt', 'acik', auth.uid());
  elsif s.kind = 'bitis_tarihi' then
    update public.work_items set due_date = (p->>'due_date')::date where id = wi;
    get diagnostics n = row_count; if n = 0 then raise exception 'Kayıt bulunamadı veya yetkiniz yok'; end if;
  elsif s.kind = 'durum' then
    update public.work_items set status = coalesce(nullif(p->>'status',''), status),
      is_blocked = coalesce((p->>'is_blocked')::boolean, is_blocked),
      blocker_note = case when p ? 'blocker_note' then nullif(p->>'blocker_note','') else blocker_note end,
      waiting_on = coalesce(nullif(p->>'waiting_on',''), waiting_on)
      where id = wi;
    get diagnostics n = row_count; if n = 0 then raise exception 'Kayıt bulunamadı veya yetkiniz yok'; end if;
  elsif s.kind = 'eslestir' then
    if wi is null then raise exception 'Önce bir kayıt seçin'; end if;
    insert into public.documents (work_item_id, category, title, doc_date, mail_from, mail_to, mail_cc, body, summary, mail_kinds, source, message_key, created_by)
      values (wi, 'eposta', left(coalesce(nullif(p->>'subject',''), '(konusuz e-posta)'), 300), coalesce(nullif(p->>'date','')::timestamptz, now()),
        nullif(p->>'from',''), nullif(p->>'to',''), nullif(p->>'cc',''), nullif(p->>'body',''), nullif(p->>'summary',''),
        coalesce(array(select jsonb_array_elements_text(p->'kinds')), '{}'), 'asistan', nullif(p->>'message_key',''), auth.uid())
      on conflict (work_item_id, message_key) where message_key is not null do nothing
      returning id into d;
  end if;
  update public.ai_suggestions set status = 'uygulandi', decided_by = auth.uid(), decided_at = now(),
    work_item_id = coalesce(work_item_id, wi), document_id = coalesce(document_id, d), result_note = nullif(p_over->>'note','')
    where id = p_id;
  return jsonb_build_object('ok', true, 'document_id', d);
end $$;
revoke all on function public.suggestion_apply(uuid, jsonb) from public, anon;
grant execute on function public.suggestion_apply(uuid, jsonb) to authenticated;
