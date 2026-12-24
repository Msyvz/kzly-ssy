-- Tatil ve izin takvimi + iş günü planlama ayarları
create table if not exists public.holidays (
  id uuid primary key default gen_random_uuid(),
  day date not null,
  label text not null,
  kind text not null default 'resmi' check (kind in ('resmi', 'kopru', 'kurum')),
  half boolean not null default false,          -- yarım gün: planlamada çalışma günü sayılır, takvimde gösterilir
  company_id uuid references public.companies(id) on delete cascade, -- boş = tüm şirketler
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create unique index if not exists holidays_day_co_uq on public.holidays (day, coalesce(company_id, '00000000-0000-0000-0000-000000000000'::uuid));
create index if not exists holidays_company_idx on public.holidays (company_id);
alter table public.holidays enable row level security;
create policy holidays_read on public.holidays for select to authenticated using ((select app.is_active()));
create policy holidays_write on public.holidays for all to authenticated using ((select app.is_manager())) with check ((select app.is_manager()));
grant select, insert, update, delete on public.holidays to authenticated;

-- proje: iş günü takvimi (hafta sonu + tatiller atlanır). Yeni projelerde açık, mevcutlarda kapalı.
alter table public.work_items add column if not exists wbs_workdays boolean not null default true;
alter table public.work_items add column if not exists wbs_cal_off date[] not null default '{}'; -- bu projede çalışılan tatil günleri
update public.work_items set wbs_workdays = false where wbs_workdays;
-- WBS satırı: tatil / hafta sonu dahil takvim günüyle ilerler
alter table public.wbs_items add column if not exists allow_holiday boolean not null default false;

-- 2027 resmi tatiller ve köprü izinleri (İK duyurusu)
insert into public.holidays (day, label, kind, half) values
  ('2027-01-01', 'Yılbaşı', 'resmi', false),
  ('2027-03-08', 'Ramazan Bayramı arifesi (öğleden sonra) + köprü izni (öğleden önce)', 'kopru', false),
  ('2027-03-09', 'Ramazan Bayramı 1. gün', 'resmi', false),
  ('2027-03-10', 'Ramazan Bayramı 2. gün', 'resmi', false),
  ('2027-03-11', 'Ramazan Bayramı 3. gün', 'resmi', false),
  ('2027-03-12', 'Köprü izni (Ramazan Bayramı)', 'kopru', false),
  ('2027-04-23', 'Ulusal Egemenlik ve Çocuk Bayramı', 'resmi', false),
  ('2027-05-01', 'Emek ve Dayanışma Günü', 'resmi', false),
  ('2027-05-15', 'Kurban Bayramı arifesi (öğleden sonra)', 'resmi', true),
  ('2027-05-16', 'Kurban Bayramı 1. gün', 'resmi', false),
  ('2027-05-17', 'Kurban Bayramı 2. gün', 'resmi', false),
  ('2027-05-18', 'Kurban Bayramı 3. gün', 'resmi', false),
  ('2027-05-19', 'Kurban Bayramı 4. gün · Atatürk''ü Anma, Gençlik ve Spor Bayramı', 'resmi', false),
  ('2027-07-15', 'Demokrasi ve Millî Birlik Günü', 'resmi', false),
  ('2027-07-16', 'Köprü izni (15 Temmuz)', 'kopru', false),
  ('2027-08-30', 'Zafer Bayramı', 'resmi', false),
  ('2027-10-28', 'Cumhuriyet Bayramı arifesi (öğleden sonra) + köprü izni (öğleden önce)', 'kopru', false),
  ('2027-10-29', 'Cumhuriyet Bayramı', 'resmi', false)
on conflict do nothing;
