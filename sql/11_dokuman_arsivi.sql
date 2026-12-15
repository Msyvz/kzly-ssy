-- Doküman arşivi: projelere, taleplere ve isteklere e-posta, belge, şartname, onay vb. ekleme
-- Dosyalar özel (public olmayan) "belgeler" deposunda, <kayıt id>/<rastgele>/<dosya adı> yolunda tutulur.

create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  work_item_id uuid not null references public.work_items(id) on delete cascade,
  category text not null default 'diger',
  title text not null,
  doc_date timestamptz not null default now(),
  mail_from text, mail_to text, mail_cc text,
  body text,
  approval_status text,
  file_path text unique, file_name text, file_size bigint, mime_type text,
  link_url text,
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint documents_cat_chk check (category in ('eposta','teknik_sartname','kapsam','onay','liste','teklif','sozlesme','toplanti','rapor','diger')),
  constraint documents_title_chk check (length(btrim(title)) between 1 and 300),
  constraint documents_appr_chk check (approval_status is null or approval_status in ('onaylandi','reddedildi','bekliyor')),
  constraint documents_link_chk check (link_url is null or link_url ~* '^https?://'),
  constraint documents_body_chk check (body is null or length(body) <= 200000),
  constraint documents_size_chk check (file_size is null or file_size between 0 and 26214400),
  constraint documents_path_chk check (file_path is null or file_path like work_item_id::text || '/%'),
  constraint documents_content_chk check (file_path is not null or link_url is not null or nullif(btrim(body), '') is not null)
);
create index if not exists documents_item_idx on public.documents(work_item_id, doc_date desc);
create index if not exists documents_date_idx on public.documents(doc_date desc);

alter table public.documents enable row level security;
create policy sel on public.documents for select to authenticated using ((select app.is_active()));
create policy ins on public.documents for insert to authenticated with check (
  (select app.is_active()) and created_by = auth.uid() and ((select app.is_manager()) or app.can_edit_item(work_item_id)));
create policy upd on public.documents for update to authenticated
  using ((select app.is_manager()) or created_by = auth.uid())
  with check ((select app.is_active()) and ((select app.is_manager()) or app.can_edit_item(work_item_id) or created_by = auth.uid()));
create policy del on public.documents for delete to authenticated using ((select app.is_manager()) or created_by = auth.uid());

revoke all on public.documents from anon;
grant select, insert, update, delete on public.documents to authenticated;
revoke truncate, references, trigger on public.documents from authenticated;

create trigger audit after insert or delete or update on public.documents for each row execute function app.audit();
create trigger touch before update on public.documents for each row execute function app.touch();

-- dosya bilgisi sonradan değiştirilemez; oluşturan sabit kalır
create or replace function app.document_rules() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    new.created_by := old.created_by; new.created_at := old.created_at;
    new.file_path := old.file_path; new.file_name := old.file_name; new.file_size := old.file_size; new.mime_type := old.mime_type;
    new.work_item_id := old.work_item_id;
  end if;
  if new.category <> 'onay' then new.approval_status := null; end if;
  return new;
end $$;
create trigger document_rules before insert or update on public.documents for each row execute function app.document_rules();

-- işlem geçmişinde görünsün
alter policy team_history on public.audit_logs using ((select app.is_active()) and table_name = any (array['work_items','work_assignees','work_notes','change_requests','procurement_requests','vendor_products','assets','vendors','request_lines','catalog_items','catalog_prices','cost_centers','cost_allocations','consultancy_logs','cost_projects','contracts','documents']));

-- depo
insert into storage.buckets (id, name, public, file_size_limit) values ('belgeler', 'belgeler', false, 26214400)
on conflict (id) do update set public = false, file_size_limit = 26214400;

create or replace function app.can_upload_doc(p_name text) returns boolean language sql stable security definer set search_path = '' as $$
  select case when split_part(p_name, '/', 1) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then app.is_active() and (app.is_manager() or app.can_edit_item(split_part(p_name, '/', 1)::uuid)) else false end
$$;
revoke all on function app.can_upload_doc(text) from public, anon;
grant execute on function app.can_upload_doc(text) to authenticated;

create policy belgeler_sel on storage.objects for select to authenticated using (bucket_id = 'belgeler' and (select app.is_active()));
create policy belgeler_ins on storage.objects for insert to authenticated with check (bucket_id = 'belgeler' and app.can_upload_doc(name));
create policy belgeler_del on storage.objects for delete to authenticated using (bucket_id = 'belgeler' and ((select app.is_manager()) or owner_id = auth.uid()::text));
