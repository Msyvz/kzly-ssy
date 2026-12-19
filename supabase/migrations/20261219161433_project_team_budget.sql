-- Proje kartı: ekip rolleri + proje bütçesi; faturalanmış 3. parti kalemler gerçekleşen sayılır
alter table public.work_items add column if not exists budget_try numeric(16,2) check (budget_try is null or budget_try >= 0);
comment on column public.work_items.budget_try is 'Proje bütçesi (TL). Alt kayıtların maliyetleri dahil karşılaştırılır.';

create table if not exists public.project_team (
  id uuid primary key default gen_random_uuid(),
  work_item_id uuid not null references public.work_items(id) on delete cascade,
  role text not null check (role in ('sponsor','sahip','yonetici','teknik','is_birimi','uye','tedarikci','paydas')),
  user_id uuid references public.profiles(id) on delete cascade,
  ext_name text,
  ext_org text,
  ext_contact text,
  responsibility text,
  sort int not null default 0,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint team_person check (user_id is not null or length(trim(coalesce(ext_name, ''))) > 0),
  constraint team_one_kind check (user_id is null or ext_name is null)
);
create unique index if not exists project_team_user_role on public.project_team(work_item_id, user_id, role) where user_id is not null;
create index if not exists project_team_item on public.project_team(work_item_id);
create index if not exists project_team_user on public.project_team(user_id);

alter table public.project_team enable row level security;
create policy project_team_read on public.project_team for select to authenticated using ((select app.is_active()));
create policy project_team_ins on public.project_team for insert to authenticated
  with check ((select app.is_active()) and (app.can_edit_item(work_item_id) or (select app.is_manager())));
create policy project_team_upd on public.project_team for update to authenticated
  using ((select app.is_active()) and (app.can_edit_item(work_item_id) or (select app.is_manager())))
  with check ((select app.is_active()) and (app.can_edit_item(work_item_id) or (select app.is_manager())));
create policy project_team_del on public.project_team for delete to authenticated
  using ((select app.is_active()) and (app.can_edit_item(work_item_id) or (select app.is_manager())));
grant select, insert, update, delete on public.project_team to authenticated;

create trigger touch before update on public.project_team for each row execute function app.touch();
create trigger audit after insert or update or delete on public.project_team for each row execute function app.audit();

-- Proje yöneticisi, proje sahibi, teknik lider ve ekip üyeleri kaydı düzenleyebilir
create or replace function app.can_edit_item(item uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.is_admin() or (app.is_active() and (
    exists (select 1 from public.work_items where id = item and owner_id = auth.uid())
    or exists (select 1 from public.work_assignees where work_item_id = item and user_id = auth.uid())
    or exists (select 1 from public.project_team where work_item_id = item and user_id = auth.uid()
               and role in ('sahip','yonetici','teknik','uye'))))
$$;

-- Ekibe eklenen kişiye bildirim
create or replace function app.trg_notify_team() returns trigger language plpgsql security definer set search_path = '' as $$
declare it record; rl text;
begin
  if new.user_id is null then return new; end if;
  if tg_op = 'UPDATE' and new.user_id is not distinct from old.user_id and new.role = old.role then return new; end if;
  select ref_code, title into it from public.work_items where id = new.work_item_id;
  rl := case new.role when 'sponsor' then 'Sponsor' when 'sahip' then 'Proje Sahibi' when 'yonetici' then 'Proje Yöneticisi'
    when 'teknik' then 'Teknik Lider' when 'is_birimi' then 'İş Birimi Temsilcisi' when 'uye' then 'Ekip Üyesi'
    when 'tedarikci' then 'Tedarikçi / Danışman' else 'Paydaş' end;
  perform app.notify(new.user_id, 'atama', 'Proje ekibine eklendiniz: ' || it.title,
    app.who() || ' sizi ' || it.ref_code || ' projesine ' || rl || ' olarak ekledi.', app.item_link(new.work_item_id));
  return new;
end $$;
create trigger notify after insert or update on public.project_team for each row execute function app.trg_notify_team();

-- Kayıt IT faturasında 3. parti kalem olarak faturalandıysa son fatura dönemi (fatura tablosunu görme yetkisi gerekmez)
create or replace function app.billed_period(item uuid) returns date
language sql stable security definer set search_path = '' as $$
  select max(ip.period) from public.itf_tickets it join public.itf_periods ip on ip.id = it.period_id
  where it.work_item_id = item and it.kind = 'ucuncu'
$$;
grant execute on function app.billed_period(uuid) to authenticated;

-- Faturalanmış (IT faturasında 3. parti olarak gelen) talep kalemleri gerçekleşen sayılır; tarih = fatura dönemi
do $$ declare d text := pg_get_viewdef('public.cost_report'::regclass); n int;
begin
  if position('tk.period' in d) > 0 then return; end if;
  n := (length(d) - length(replace(d, '''planlanan''::text AS phase,', ''))) / length('''planlanan''::text AS phase,');
  if n <> 1 then raise exception 'beklenmeyen görünüm yapısı (phase %)', n; end if;
  d := replace(d, '''planlanan''::text AS phase,', 'CASE WHEN (tk.period IS NOT NULL) THEN ''gerceklesen''::text ELSE ''planlanan''::text END AS phase,');
  d := replace(d, 'COALESCE(cr.approval_date, (w.created_at)::date) AS cost_date', 'COALESCE(tk.period, cr.approval_date, (w.created_at)::date) AS cost_date');
  d := replace(d, 'LEFT JOIN catalog_items ci ON ((ci.id = rl.catalog_item_id)))',
    'LEFT JOIN catalog_items ci ON ((ci.id = rl.catalog_item_id))) LEFT JOIN LATERAL (SELECT app.billed_period(rl.work_item_id) AS period) tk ON (true)');
  if position('tk.period IS NOT NULL' in d) = 0 or position('app.billed_period(rl.work_item_id)' in d) = 0 or position('COALESCE(tk.period' in d) = 0 then
    raise exception 'görünüm güncellenemedi';
  end if;
  execute 'create or replace view public.cost_report with (security_invoker = true) as ' || d;
end $$;
