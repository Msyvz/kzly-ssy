-- Eksik bilgiler: sözleşme (bitiş / ihbar süresi) ve sözleşmeye bağlı olmayan ürün kontrolleri; bağlantı (href) alanı
create or replace function public.missing_info(p_limit int default 6) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare res jsonb;
begin
  if not (coalesce(auth.role(), '') = 'service_role' or app.is_active()) then raise exception 'yetkisiz'; end if;
  with w as (select * from public.work_items where not is_deleted),
  op as (select * from w where status not in ('tamamlandi', 'iptal')),
  rt as (select * from op where item_type = 'proje' and parent_id is null),
  g as (
    select 1 o, 'due' k, 'Bitiş tarihi girilmemiş' t, x.item_no ino, x.ref_code code, x.title, null::text extra, x.created_at s, null::text href
      from op x where x.due_date is null
    union all
    select 2, 'pm', 'Proje ekibi eksik (sponsor / proje sahibi / proje yöneticisi)', x.item_no, x.ref_code, x.title,
      'Eksik: ' || array_to_string(array_remove(array[
        case when not exists (select 1 from public.project_team t where t.work_item_id = x.id and t.role = 'sponsor') then 'Sponsor' end,
        case when not exists (select 1 from public.project_team t where t.work_item_id = x.id and t.role = 'sahip') then 'Proje Sahibi' end,
        case when not exists (select 1 from public.project_team t where t.work_item_id = x.id and t.role = 'yonetici') then 'Proje Yöneticisi' end], null), ', '), x.created_at, null
      from rt x where (select count(distinct t.role) from public.project_team t where t.work_item_id = x.id and t.role in ('sponsor', 'sahip', 'yonetici')) < 3
    union all
    select 3, 'bud', 'Proje bütçesi girilmemiş', x.item_no, x.ref_code, x.title, null, x.created_at, null
      from rt x where coalesce(x.budget_try, 0) = 0
    union all
    select 4, 'kid', 'Tamamlandı ama alt kaydı açık', x.item_no, x.ref_code, x.title,
      (select count(*) from op c where c.parent_id = x.id) || ' açık alt kayıt', x.created_at, null
      from w x where x.status = 'tamamlandi' and exists (select 1 from op c where c.parent_id = x.id)
    union all
    select 5, 'empty', 'İçi boş proje (alt kaydı ve aksiyonu yok)', x.item_no, x.ref_code, x.title, null, x.created_at, null
      from rt x where not exists (select 1 from w c where c.parent_id = x.id)
        and not exists (select 1 from public.actions a where a.work_item_id = x.id and a.status <> 'iptal')
    union all
    select 6, 'act', 'Son tarihi olmayan açık aksiyon', x.item_no, x.ref_code, a.title,
      (select full_name from public.profiles p where p.id = a.assignee_id), a.created_at, null
      from public.actions a join w x on x.id = a.work_item_id where a.status = 'acik' and a.due_date is null
    union all
    select 7, 'cc', 'Masraf yeri tanımsız maliyet', x.item_no, x.ref_code, x.title,
      round(sum(cr.allocated_try))::text, min(x.created_at), null
      from public.cost_report cr join w x on x.id = cr.item_id
      where cr.cost_center_id is null and cr.allocated_try > 0 group by x.item_no, x.ref_code, x.title
    union all
    select 8, 'ctr', 'Sözleşmede bitiş tarihi / ihbar süresi eksik', null, coalesce(nullif(c.contract_no, ''), 'Sözleşme'), c.title,
      'Eksik: ' || array_to_string(array_remove(array[case when c.end_date is null then 'Bitiş tarihi' end,
        case when c.notice_days is null then 'İhbar süresi' end], null), ', ') || ' · yenileme / fesih uyarısı verilemez', c.created_at, '#/sozlesmeler'
      from public.contracts c where c.status = 'aktif' and (c.end_date is null or c.notice_days is null)
    union all
    select 9, 'prod', 'Sözleşmeye bağlı olmayan ürün / lisans', x.item_no, coalesce(x.ref_code, 'Ürün'), v.name,
      coalesce((select name from public.vendors where id = v.vendor_id), ''), v.created_at,
      case when x.id is null then '#/tedarikci/' || v.vendor_id end
      from public.vendor_products v left join w x on x.id = v.work_item_id where v.is_active and v.contract_id is null
  ),
  gr as (select g.*, row_number() over (partition by o order by s desc) rn from g),
  gg as (
    select o, k, t, count(*) n,
      jsonb_agg(jsonb_strip_nulls(jsonb_build_object('no', ino, 'code', code, 'title', title, 'extra', extra, 'href', href)) order by rn) filter (where rn <= greatest(p_limit, 1)) items
    from gr group by o, k, t
  )
  select coalesce(jsonb_agg(jsonb_build_object('k', k, 't', t, 'n', n, 'items', items) order by o), '[]'::jsonb) into res from gg;
  return res;
end $$;
revoke all on function public.missing_info(int) from public, anon;
grant execute on function public.missing_info(int) to authenticated, service_role;
