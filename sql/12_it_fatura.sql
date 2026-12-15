-- 12 · IT (ITaaS) fatura kontrolü
-- Dönem bazlı fatura satırları, birim fiyat takibi, referans personel listesi (masraf yeri eşlemesi),
-- modül/cihaz kullanım listeleri, iş gücü / 3. parti biletleri, İK listesi ve masraf yeri dağılımı.

create table public.itf_periods (
  id uuid primary key default gen_random_uuid(),
  period date not null unique check (extract(day from period) = 1),
  status text not null default 'taslak' check (status in ('taslak', 'kontrol', 'onaylandi')),
  invoice_total numeric,
  notes text check (char_length(notes) <= 4000),
  files jsonb not null default '{}'::jsonb,
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.itf_services (
  id uuid primary key default gen_random_uuid(),
  sno int unique,
  name text not null check (char_length(name) between 1 and 300),
  unit text,
  service_group text,
  metric_owner text,
  basis text not null default 'diger' check (basis in ('kisi', 'calisan', 'cihaz', 'kira', 'isgucu', 'ucuncu', 'dogrudan', 'diger')),
  list_code text,
  cost_center_id uuid references public.cost_centers(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index itf_services_name_nosno on public.itf_services (lower(name)) where sno is null;

create table public.itf_lines (
  id uuid primary key default gen_random_uuid(),
  period_id uuid not null references public.itf_periods(id) on delete cascade,
  service_id uuid not null references public.itf_services(id) on delete restrict,
  unit_price numeric,
  discount numeric not null default 0,
  net_price numeric,
  qty numeric not null default 0,
  amount numeric not null default 0,
  outage_min numeric,
  sla numeric,
  cost_center_id uuid references public.cost_centers(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (period_id, service_id)
);
create index on public.itf_lines (service_id);

create table public.itf_people (
  id uuid primary key default gen_random_uuid(),
  period_id uuid not null references public.itf_periods(id) on delete cascade,
  sicil text not null,
  name text, email text, department text, office text, company text,
  fin_center text, cost_center_code text, profit_center text, project_code text, directorate text,
  cost_center_id uuid references public.cost_centers(id) on delete set null,
  cost_project_id uuid references public.cost_projects(id) on delete set null,
  flags text[] not null default '{}',
  unique (period_id, sicil)
);
create index on public.itf_people (period_id, lower(email));

create table public.itf_usage (
  id uuid primary key default gen_random_uuid(),
  period_id uuid not null references public.itf_periods(id) on delete cascade,
  list_code text not null,
  service_id uuid references public.itf_services(id) on delete set null,
  raw_key text not null,
  sicil text,
  name text, email text, department text,
  info jsonb
);
create index on public.itf_usage (period_id, list_code);
create index on public.itf_usage (period_id, sicil);

create table public.itf_tickets (
  id uuid primary key default gen_random_uuid(),
  period_id uuid not null references public.itf_periods(id) on delete cascade,
  kind text not null check (kind in ('isgucu', 'ucuncu')),
  ticket_no text, title text, supplier text, unit text,
  qty_remote numeric, qty_onsite numeric, qty numeric, unit_price numeric,
  amount numeric not null default 0,
  work_item_id uuid references public.work_items(id) on delete set null,
  cost_center_id uuid references public.cost_centers(id) on delete set null,
  auto_created boolean not null default false,
  note text check (char_length(note) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.itf_tickets (period_id);
create index on public.itf_tickets (work_item_id);

create table public.itf_hr (
  id uuid primary key default gen_random_uuid(),
  period_id uuid not null references public.itf_periods(id) on delete cascade,
  sicil text not null,
  name text, department text, title text, status text, exit_date date,
  unique (period_id, sicil)
);

-- RLS: yalnız yönetici / admin
do $$ declare t text; begin
  foreach t in array array['itf_periods','itf_services','itf_lines','itf_people','itf_usage','itf_tickets','itf_hr'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for all to authenticated using (app.is_manager()) with check (app.is_manager())', t || '_mgr', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;

create trigger touch before update on public.itf_periods for each row execute function app.touch();
create trigger touch before update on public.itf_services for each row execute function app.touch();
create trigger touch before update on public.itf_lines for each row execute function app.touch();
create trigger touch before update on public.itf_tickets for each row execute function app.touch();
create trigger audit after insert or update or delete on public.itf_periods for each row execute function app.audit();
create trigger audit after insert or update or delete on public.itf_tickets for each row execute function app.audit();

-- Dağılım görünümü: her fatura satırı → masraf yeri
create view public.itf_alloc with (security_invoker = on) as
with lu as (
  select l.id line_id, l.period_id, l.service_id, l.amount, coalesce(l.cost_center_id, s.cost_center_id) line_cc,
         u.id usage_id, u.sicil, count(u.id) over (partition by l.id) n
  from public.itf_lines l
  join public.itf_services s on s.id = l.service_id
  left join public.itf_usage u on u.period_id = l.period_id and s.list_code is not null and u.list_code = s.list_code
       and (u.service_id is null or u.service_id = l.service_id)
  where s.basis not in ('isgucu', 'ucuncu')
), rows as (
  select lu.period_id, lu.service_id, null::uuid ticket_id, false linked,
         case when lu.usage_id is null then lu.line_cc else p.cost_center_id end cost_center_id,
         case when lu.usage_id is null then null else p.cost_project_id end cost_project_id,
         case when lu.usage_id is null then 0 else 1 end users,
         case when lu.usage_id is null then lu.amount else lu.amount / lu.n end amount
  from lu
  left join public.itf_people p on p.period_id = lu.period_id and p.sicil = lu.sicil
  union all
  select t.period_id, s.id, t.id, t.work_item_id is not null,
         coalesce(t.cost_center_id, al.cost_center_id), al.cost_project_id, 0,
         t.amount * coalesce(al.percent, 100) / 100
  from public.itf_tickets t
  join public.itf_services s on s.basis = t.kind
  left join lateral (
    select c.cost_center_id, c.cost_project_id, c.percent from public.cost_allocations c
    where t.cost_center_id is null and t.work_item_id is not null and c.target = 'kayit' and c.target_id = app.alloc_item(t.work_item_id)
  ) al on true
  where s.id = (select s2.id from public.itf_services s2 where s2.basis = t.kind order by s2.sno nulls last limit 1)
)
select r.period_id, pr.period, r.service_id, r.cost_center_id, r.cost_project_id, r.linked,
       sum(r.users)::int users, round(sum(r.amount), 2) amount
from rows r join public.itf_periods pr on pr.id = r.period_id
group by 1, 2, 3, 4, 5, 6;
grant select on public.itf_alloc to authenticated;
revoke all on public.itf_alloc from anon;

-- Eşleştirme: e-postadan sicil, masraf yeri / proje kodlarından id
create or replace function public.itf_resolve(p_period uuid) returns json
language plpgsql security definer set search_path = '' as $$
declare a int; b int;
begin
  if not app.is_manager() then raise exception 'yetki yok' using errcode = '42501'; end if;
  update public.itf_people p set cost_center_id = c.id
    from public.cost_centers c
    where p.period_id = p_period and nullif(trim(p.cost_center_code), '') is not null
      and (c.code = trim(p.cost_center_code) or upper(c.name) = upper(trim(p.cost_center_code)))
      and p.cost_center_id is distinct from c.id;
  update public.itf_people p set cost_project_id = c.id
    from public.cost_projects c
    where p.period_id = p_period and nullif(trim(p.project_code), '') is not null and c.code = trim(p.project_code)
      and p.cost_project_id is distinct from c.id;
  update public.itf_usage u set sicil = p.sicil
    from public.itf_people p
    where u.period_id = p_period and p.period_id = p_period and u.sicil is null
      and lower(coalesce(u.email, u.raw_key)) = lower(p.email) and p.email like '%@%';
  -- sicil/e-posta yoksa (ör. GIS anahtarları) tekil ad-soyad eşleşmesi
  update public.itf_usage u set sicil = m.sicil
    from (select lower(translate(trim(name), 'İIı', 'iii')) nm, min(sicil) sicil from public.itf_people
          where period_id = p_period and name is not null group by 1 having count(*) = 1) m
    where u.period_id = p_period and u.sicil is null and u.name is not null
      and lower(translate(trim(u.name), 'İIı', 'iii')) = m.nm;
  select count(*) into a from public.itf_people where period_id = p_period and cost_center_id is null;
  select count(*) into b from public.itf_usage u where period_id = p_period
    and not exists (select 1 from public.itf_people p where p.period_id = p_period and p.sicil = u.sicil);
  return json_build_object('people_no_cc', a, 'usage_unmatched', b);
end $$;

create or replace function public.itf_copy_people(p_from uuid, p_to uuid) returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if not app.is_manager() then raise exception 'yetki yok' using errcode = '42501'; end if;
  delete from public.itf_people where period_id = p_to;
  insert into public.itf_people (period_id, sicil, name, email, department, office, company, fin_center, cost_center_code,
      profit_center, project_code, directorate, cost_center_id, cost_project_id, flags)
    select p_to, sicil, name, email, department, office, company, fin_center, cost_center_code,
      profit_center, project_code, directorate, cost_center_id, cost_project_id, flags
    from public.itf_people where period_id = p_from;
  get diagnostics n = row_count;
  perform public.itf_resolve(p_to);
  return n;
end $$;

-- İş gücü biletleri → Talep ve İstekler eşleştirme / otomatik kayıt + görev
create or replace function public.itf_sync_labor(p_period uuid) returns json
language plpgsql security definer set search_path = '' as $$
declare t record; wid uuid; comp uuid; vend uuid; per date; linked int := 0; created int := 0; me uuid := auth.uid();
begin
  if not app.is_manager() then raise exception 'yetki yok' using errcode = '42501'; end if;
  select period into per from public.itf_periods where id = p_period;
  select id into comp from public.companies limit 1;
  select id into vend from public.vendors where name ilike '%kızılay teknoloji%' or name ilike '%kizilay teknoloji%' limit 1;
  for t in select * from public.itf_tickets where period_id = p_period and kind = 'isgucu'
             and work_item_id is null and nullif(trim(ticket_no), '') is not null loop
    wid := null;
    select cr.work_item_id into wid from public.change_requests cr join public.work_items w on w.id = cr.work_item_id
      where upper(trim(cr.ticket_no)) = upper(trim(t.ticket_no)) and not w.is_deleted limit 1;
    if wid is null then
      select x.work_item_id into wid from public.itf_tickets x join public.work_items w on w.id = x.work_item_id
        where upper(trim(x.ticket_no)) = upper(trim(t.ticket_no)) and not w.is_deleted limit 1;
    end if;
    if wid is not null then
      update public.itf_tickets set work_item_id = wid where id = t.id;
      linked := linked + 1;
    else
      insert into public.work_items (company_id, item_type, title, description, status, priority, owner_id, created_by)
        values (comp, 'cr', left(coalesce(nullif(trim(t.title), ''), t.ticket_no), 300),
          'ITaaS faturasından otomatik açıldı (' || to_char(per, 'MM.YYYY') || ' dönemi, ' || t.ticket_no || '). '
          || 'Talep eden, departman, iş ihtiyacı ve masraf dağılımı bilgilerini tamamlayın.',
          'devam', 'orta', me, me)
        returning id into wid;
      insert into public.change_requests (work_item_id, ticket_no, request_kind, stage, vendor_id, effort_unit,
          effort_unit_price, actual_effort_days, actual_cost, currency, fx_rate, business_need)
        values (wid, trim(t.ticket_no), 'gelistirme', 'gelistirme', vend, 'gun', t.unit_price, t.qty, t.amount, 'TRY', 1, t.title);
      insert into public.actions (work_item_id, action_type, title, description, assignee_id, due_date, created_by)
        values (wid, 'gorev', 'Eksik bilgileri tamamla: ' || trim(t.ticket_no),
          'Faturadan otomatik açılan talebin talep eden, departman, ERP modülü, iş ihtiyacı ve masraf yeri dağılımını girin.',
          me, current_date + 7, me);
      update public.itf_tickets set work_item_id = wid, auto_created = true where id = t.id;
      created := created + 1;
    end if;
  end loop;
  -- Otomatik açılan taleplerde gerçekleşen efor/bedel = faturalanan toplam
  update public.change_requests cr set actual_effort_days = s.q, actual_cost = s.a
    from (select work_item_id, sum(qty) q, sum(amount) a from public.itf_tickets
          where kind = 'isgucu' and work_item_id is not null group by 1) s
    where cr.work_item_id = s.work_item_id
      and exists (select 1 from public.itf_tickets x where x.work_item_id = cr.work_item_id and x.auto_created)
      and (cr.actual_effort_days is distinct from s.q or cr.actual_cost is distinct from s.a);
  return json_build_object('linked', linked, 'created', created);
end $$;

revoke all on function public.itf_resolve(uuid), public.itf_copy_people(uuid, uuid), public.itf_sync_labor(uuid) from public, anon;
grant execute on function public.itf_resolve(uuid), public.itf_copy_people(uuid, uuid), public.itf_sync_labor(uuid) to authenticated;

-- 12b · itf_sync_labor 3. parti (DMSP) biletlerini de kapsar:
--   karşılığı yoksa talep açılır; başlığa göre lisans (lisans/license/subscription/CAL/abonelik/Office 365/Power …) ya da donanım,
--   aşama "canlı", onay ve canlı tarihi = fatura dönemi, bilet tutarıyla tek talep kalemi + "eksik bilgileri tamamla" görevi.
--   (Uygulanan tam fonksiyon: Supabase migration "itf_sync_third_party".)
