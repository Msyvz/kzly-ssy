-- sozlesmeler (Supabase migration 20261215104805)
alter table public.contracts
  add column if not exists title text,
  add column if not exists contract_type text not null default 'diger',
  add column if not exists notice_days integer,
  add column if not exists auto_renew boolean not null default false,
  add column if not exists renewal_months integer,
  add column if not exists payment_period text not null default 'yillik',
  add column if not exists fx_rate numeric,
  add column if not exists owner_id uuid references public.profiles(id) on delete set null,
  add column if not exists status text not null default 'aktif',
  add column if not exists terminated_at date,
  add column if not exists document_url text,
  add column if not exists notes text,
  add column if not exists work_item_id uuid references public.work_items(id) on delete set null,
  add column if not exists created_by uuid default auth.uid() references public.profiles(id) on delete set null;
alter table public.contracts
  add constraint contracts_title_chk check (length(trim(coalesce(title, ''))) > 0),
  add constraint contracts_type_chk check (contract_type in ('lisans','bakim','hizmet','danismanlik','kiralama','gelistirme','diger')),
  add constraint contracts_status_chk check (status in ('taslak','aktif','feshedildi')),
  add constraint contracts_pay_chk check (payment_period in ('aylik','3aylik','6aylik','yillik','tek')),
  add constraint contracts_cur_chk check (currency in ('TRY','USD','EUR','GBP')),
  add constraint contracts_dates_chk check (end_date is null or start_date is null or end_date >= start_date),
  add constraint contracts_notice_chk check (notice_days is null or notice_days between 0 and 730),
  add constraint contracts_renew_chk check (renewal_months is null or renewal_months between 1 and 120),
  add constraint contracts_amount_chk check (annual_amount is null or annual_amount >= 0);
create index if not exists contracts_vendor on public.contracts (vendor_id);
create index if not exists contracts_wi on public.contracts (work_item_id);
create index if not exists contracts_end on public.contracts (end_date);

alter table public.vendor_products add column if not exists contract_id uuid references public.contracts(id) on delete set null;
create index if not exists vp_contract on public.vendor_products (contract_id);
create index if not exists assets_contract on public.assets (maintenance_contract_id);

create or replace function app.contract_rules() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.company_id is null then select id into new.company_id from public.companies order by created_at limit 1; end if;
  new.title := trim(new.title);
  new.notice_date := case when new.end_date is not null and new.notice_days is not null then new.end_date - new.notice_days else null end;
  if new.currency = 'TRY' then new.fx_rate := 1; end if;
  if not new.auto_renew then new.renewal_months := null; elsif new.renewal_months is null then new.renewal_months := 12; end if;
  if new.status = 'feshedildi' and new.terminated_at is null then new.terminated_at := current_date; end if;
  if new.status <> 'feshedildi' then new.terminated_at := null; end if;
  return new;
end $$;
create trigger contract_rules before insert or update on public.contracts for each row execute function app.contract_rules();

drop policy if exists adm on public.contracts;
create policy sel on public.contracts for select to authenticated using ((select app.is_active()));
create policy ins on public.contracts for insert to authenticated with check ((select app.is_manager()) or (work_item_id is not null and app.can_edit_item(work_item_id)));
create policy upd on public.contracts for update to authenticated
  using ((select app.is_manager()) or owner_id = (select auth.uid()) or created_by = (select auth.uid()) or (work_item_id is not null and app.can_edit_item(work_item_id)))
  with check ((select app.is_manager()) or owner_id = (select auth.uid()) or created_by = (select auth.uid()) or (work_item_id is not null and app.can_edit_item(work_item_id)));
create policy del on public.contracts for delete to authenticated using ((select app.is_manager()) or created_by = (select auth.uid()));
revoke all on public.contracts from anon;
revoke truncate, references, trigger on public.contracts from authenticated;
grant select, insert, update, delete on public.contracts to authenticated;

alter policy team_history on public.audit_logs using (( SELECT app.is_active() AS is_active) AND (table_name = ANY (ARRAY['work_items','work_assignees','work_notes','change_requests','procurement_requests','vendor_products','assets','vendors','request_lines','catalog_items','catalog_prices','cost_centers','cost_allocations','consultancy_logs','cost_projects','contracts'])));
