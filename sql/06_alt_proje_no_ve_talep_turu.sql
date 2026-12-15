-- 06: Alt proje numarası üst projeden türer (SSY-P-0001-1), talep türü (donanım/geliştirme/lisans), ürün kataloğu ve talep kalemleri

-- ===== 1) NUMARALAMA
create or replace function app.item_code_for(p_parent uuid, p_type text, out seq int, out code text)
language plpgsql security definer set search_path = '' as $$
declare p text := app.ref_prefix(p_type); pc text;
begin
  if p_parent is not null then
    perform pg_advisory_xact_lock(hashtext('ssy_sub_' || p_parent::text));
    select ref_code into pc from public.work_items where id = p_parent;
    select coalesce(max(ref_seq), 0) + 1 into seq from public.work_items where parent_id = p_parent;
    code := pc || '-' || seq;
  else
    perform pg_advisory_xact_lock(hashtext('ssy_ref_' || p));
    select coalesce(max(ref_seq), 0) + 1 into seq from public.work_items where parent_id is null and app.ref_prefix(item_type) = p;
    code := 'SSY-' || p || '-' || lpad(seq::text, case when p = 'P' then 4 else 3 end, '0');
  end if;
end $$;
revoke all on function app.item_code_for(uuid, text) from public, anon, authenticated;

create or replace function app.work_item_code() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.ref_code is null then
    select c.seq, c.code into new.ref_seq, new.ref_code from app.item_code_for(new.parent_id, new.item_type) c;
  end if;
  return new;
end $$;

-- güncellemede numara kilitli; yalnız üst kayıt değişirse yeni numara alır
create or replace function app.work_item_relock() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(current_setting('ssy.recode', true), '') = 'on' then return new; end if;
  if new.parent_id is distinct from old.parent_id then
    if new.parent_id = new.id or exists (
      with recursive t as (select id from public.work_items where parent_id = new.id
                           union all select w.id from public.work_items w join t on w.parent_id = t.id)
      select 1 from t where id = new.parent_id) then
      raise exception 'Bir kayıt kendi alt kaydının altına taşınamaz';
    end if;
    select c.seq, c.code into new.ref_seq, new.ref_code from app.item_code_for(new.parent_id, new.item_type) c;
  else
    new.ref_seq := old.ref_seq; new.ref_code := old.ref_code;
  end if;
  return new;
end $$;
drop trigger if exists lock_ref on public.work_items;
create trigger lock_ref before update on public.work_items for each row execute function app.work_item_relock();

-- numara değişince alt kayıtlar ve aksiyonlar da yeni numarayı alır
create or replace function app.recode_tree() returns trigger
language plpgsql security definer set search_path = '' as $$
declare n int := length(old.ref_code);
begin
  if new.ref_code is not distinct from old.ref_code or coalesce(current_setting('ssy.recode', true), '') = 'on' then return null; end if;
  perform set_config('ssy.recode', 'on', true);
  with recursive t as (select id from public.work_items where parent_id = new.id
                       union all select w.id from public.work_items w join t on w.parent_id = t.id)
  update public.work_items set ref_code = new.ref_code || substr(ref_code, n + 1)
   where id in (select id from t) and left(ref_code, n) = old.ref_code;
  with recursive t as (select new.id as id union all select w.id from public.work_items w join t on w.parent_id = t.id)
  update public.actions set ref_code = new.ref_code || substr(ref_code, n + 1)
   where work_item_id in (select id from t) and left(ref_code, n) = old.ref_code;
  perform set_config('ssy.recode', 'off', true);
  return null;
end $$;
create trigger recode_tree after update of ref_code on public.work_items for each row execute function app.recode_tree();

create or replace function app.lock_ref() returns trigger language plpgsql set search_path = '' as $$
begin
  if coalesce(current_setting('ssy.recode', true), '') = 'on' then return new; end if;
  new.ref_seq := old.ref_seq; new.ref_code := old.ref_code;
  return new;
end $$;

-- mevcut alt kayıtları yeni düzene göre numarala (üstten alta, açılış sırasına göre)
do $$
declare r record; d int := 1; got boolean := true; pc text; s int;
begin
  perform set_config('ssy.recode', 'on', true);
  while got loop
    got := false;
    for r in
      with recursive t as (select id, parent_id, 0 as depth from public.work_items where parent_id is null
                           union all select w.id, w.parent_id, t.depth + 1 from public.work_items w join t on w.parent_id = t.id)
      select w.id, w.parent_id, w.ref_code as old_code,
             row_number() over (partition by w.parent_id order by w.created_at, w.item_no) as rn
        from t join public.work_items w on w.id = t.id where t.depth = d
    loop
      got := true;
      select ref_code into pc from public.work_items where id = r.parent_id;
      update public.work_items set ref_seq = r.rn, ref_code = pc || '-' || r.rn where id = r.id;
      update public.actions set ref_code = pc || '-' || r.rn || substr(ref_code, length(r.old_code) + 1)
       where work_item_id = r.id and left(ref_code, length(r.old_code)) = r.old_code;
    end loop;
    d := d + 1;
  end loop;
  perform set_config('ssy.recode', 'off', true);
end $$;

-- ===== 2) TALEP TÜRÜ
alter table public.change_requests
  add column if not exists request_kind text not null default 'gelistirme' check (request_kind in ('donanim', 'gelistirme', 'lisans'));

-- ===== 3) ÜRÜN KATALOĞU (donanım ve lisans; son fiyat burada tutulur)
create table if not exists public.catalog_items (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('donanim', 'lisans')),
  name text not null check (length(trim(name)) > 0),
  brand text, model text,
  unit text not null default 'adet',
  vendor_id uuid references public.vendors(id) on delete set null,
  unit_price numeric(14,2) check (unit_price is null or unit_price >= 0),
  currency text not null default 'TRY' check (currency in ('TRY','USD','EUR','GBP')),
  price_date date,
  is_active boolean not null default true,
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists catalog_items_uq on public.catalog_items (kind, lower(name), coalesce(lower(brand), ''), coalesce(lower(model), ''));
create trigger touch before update on public.catalog_items for each row execute function app.touch();
create trigger audit after insert or update or delete on public.catalog_items for each row execute function app.audit();
alter table public.catalog_items enable row level security;
create policy sel on public.catalog_items for select to authenticated using ((select app.is_active()));
create policy ins on public.catalog_items for insert to authenticated with check ((select app.is_active()));
create policy upd on public.catalog_items for update to authenticated using ((select app.is_active())) with check ((select app.is_active()));
create policy del on public.catalog_items for delete to authenticated using ((select app.is_admin()) or (select app.is_manager()));
grant select, insert, update, delete on public.catalog_items to authenticated;

-- ===== 4) TALEP KALEMLERİ
create table if not exists public.request_lines (
  id uuid primary key default gen_random_uuid(),
  work_item_id uuid not null references public.work_items(id) on delete cascade,
  catalog_item_id uuid references public.catalog_items(id) on delete set null,
  description text not null,
  quantity numeric(12,2) not null default 1 check (quantity > 0),
  unit_price numeric(14,2) not null default 0 check (unit_price >= 0),
  currency text not null default 'TRY' check (currency in ('TRY','USD','EUR','GBP')),
  fx_rate numeric(14,6) not null default 1 check (fx_rate > 0),
  line_total numeric(16,2) generated always as (round(quantity * unit_price, 2)) stored,
  line_total_try numeric(16,2) generated always as (round(quantity * unit_price * fx_rate, 2)) stored,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists request_lines_item on public.request_lines(work_item_id);

-- kalem fiyatı katalogdakinden farklıysa katalog güncellenir; talebin tahmini maliyeti kalemlerin TL toplamıdır
create or replace function app.request_line_rules() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.currency = 'TRY' then new.fx_rate := 1; end if;
  if new.catalog_item_id is not null then
    update public.catalog_items c set unit_price = new.unit_price, currency = new.currency, price_date = current_date
     where c.id = new.catalog_item_id and (c.unit_price is distinct from new.unit_price or c.currency is distinct from new.currency);
  end if;
  return new;
end $$;
create trigger rules before insert or update on public.request_lines for each row execute function app.request_line_rules();
create or replace function app.request_lines_total() returns trigger
language plpgsql security definer set search_path = '' as $$
declare wid uuid := coalesce(new.work_item_id, old.work_item_id);
begin
  update public.change_requests set estimated_cost = (select sum(line_total_try) from public.request_lines where work_item_id = wid),
         currency = 'TRY', fx_rate = 1, effort_unit_price = null
   where work_item_id = wid and request_kind in ('donanim', 'lisans');
  return null;
end $$;
create trigger total after insert or update or delete on public.request_lines for each row execute function app.request_lines_total();
create trigger touch before update on public.request_lines for each row execute function app.touch();
create trigger audit after insert or update or delete on public.request_lines for each row execute function app.audit();
alter table public.request_lines enable row level security;
create policy sel on public.request_lines for select to authenticated using ((select app.is_active()));
create policy ins on public.request_lines for insert to authenticated with check (app.can_edit_item(work_item_id));
create policy upd on public.request_lines for update to authenticated using (app.can_edit_item(work_item_id)) with check (app.can_edit_item(work_item_id));
create policy del on public.request_lines for delete to authenticated using (app.can_edit_item(work_item_id));
grant select, insert, update, delete on public.request_lines to authenticated;
revoke all on public.catalog_items, public.request_lines from anon;

drop policy if exists team_history on public.audit_logs;
create policy team_history on public.audit_logs for select to authenticated using (
  (select app.is_active()) and table_name in ('work_items','work_assignees','work_notes','change_requests','procurement_requests','vendor_products','assets','vendors','request_lines','catalog_items'));

-- (uygulandı) düzeltmeler
drop trigger if exists recode_tree on public.work_items;
create trigger recode_tree after update on public.work_items for each row when (new.ref_code is distinct from old.ref_code) execute function app.recode_tree();
-- cr_cost: donanım/lisans talebinde maliyet = kalemlerin TL toplamı (bkz. migration cr_cost_talep_turu)
