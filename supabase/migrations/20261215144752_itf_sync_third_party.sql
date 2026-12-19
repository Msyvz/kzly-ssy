-- itf_sync_third_party (Supabase migration 20261215144752)
create or replace function public.itf_sync_labor(p_period uuid) returns json
language plpgsql security definer set search_path = '' as $$
declare t record; wid uuid; comp uuid; vend uuid; per date; linked int := 0; created int := 0; me uuid := auth.uid();
  knd text; q numeric; up numeric;
begin
  if not app.is_manager() then raise exception 'yetki yok' using errcode = '42501'; end if;
  select period into per from public.itf_periods where id = p_period;
  select id into comp from public.companies limit 1;
  select id into vend from public.vendors where name ilike '%kızılay teknoloji%' or name ilike '%kizilay teknoloji%' limit 1;
  for t in select * from public.itf_tickets where period_id = p_period
             and work_item_id is null and nullif(trim(ticket_no), '') is not null order by kind, ticket_no loop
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
      continue;
    end if;
    if t.kind = 'isgucu' then knd := 'gelistirme';
    elsif coalesce(t.title, '') ~* '(lisans|licen[cs]e|subscription|\msub\M|abonelik|\mcal\M|remote desktop|office ?365|m365|microsoft 365|power (automate|bi|apps)|windows server|antivir|\msaas\M|yenileme|renewal)' then knd := 'lisans';
    else knd := 'donanim'; end if;
    insert into public.work_items (company_id, item_type, title, description, status, priority, owner_id, created_by)
      values (comp, 'cr', left(coalesce(nullif(trim(t.title), ''), t.ticket_no), 300),
        'ITaaS faturasından otomatik açıldı (' || to_char(per, 'MM.YYYY') || ' dönemi, ' || t.ticket_no
        || case when t.supplier is not null then ', tedarikçi: ' || t.supplier else '' end || '). '
        || 'Talep eden, departman, iş ihtiyacı ve masraf dağılımı bilgilerini tamamlayın.',
        'devam', 'orta', me, me)
      returning id into wid;
    if knd = 'gelistirme' then
      insert into public.change_requests (work_item_id, ticket_no, request_kind, stage, vendor_id, effort_unit,
          effort_unit_price, actual_effort_days, actual_cost, currency, fx_rate, business_need)
        values (wid, trim(t.ticket_no), 'gelistirme', 'gelistirme', vend, 'gun', t.unit_price, t.qty, t.amount, 'TRY', 1, t.title);
    else
      q := coalesce(nullif(t.qty, 0), 1);
      up := coalesce(t.unit_price, round(t.amount / q, 2));
      insert into public.change_requests (work_item_id, ticket_no, request_kind, stage, vendor_id, currency, fx_rate,
          business_need, approval_result, approval_date, live_date)
        values (wid, trim(t.ticket_no), knd, 'canli', vend, 'TRY', 1,
          coalesce(t.title, '') || case when t.supplier is not null then ' (3. parti tedarikçi: ' || t.supplier || ')' else '' end,
          'onaylandi', per, per);
      insert into public.request_lines (work_item_id, description, quantity, unit_price, currency, fx_rate, acquisition, vendor_id)
        values (wid, left(coalesce(nullif(trim(t.title), ''), t.ticket_no), 500), q, up, 'TRY', 1, 'satin', vend);
    end if;
    insert into public.actions (work_item_id, action_type, title, description, assignee_id, due_date, created_by)
      values (wid, 'gorev', 'Eksik bilgileri tamamla: ' || trim(t.ticket_no),
        case when knd = 'gelistirme'
          then 'Faturadan otomatik açılan talebin talep eden, departman, ERP modülü, iş ihtiyacı ve masraf yeri dağılımını girin.'
          else 'Faturadan otomatik açılan ' || case knd when 'lisans' then 'lisans' else 'donanım' end
               || ' talebinin talep eden, departman, iş ihtiyacı ve masraf yeri dağılımını girin; talep türünü (donanım / lisans) kontrol edin.' end,
        me, current_date + 7, me);
    update public.itf_tickets set work_item_id = wid, auto_created = true where id = t.id;
    created := created + 1;
  end loop;
  update public.change_requests cr set actual_effort_days = s.q, actual_cost = s.a
    from (select work_item_id, sum(qty) q, sum(amount) a from public.itf_tickets
          where kind = 'isgucu' and work_item_id is not null group by 1) s
    where cr.work_item_id = s.work_item_id
      and exists (select 1 from public.itf_tickets x where x.work_item_id = cr.work_item_id and x.auto_created)
      and (cr.actual_effort_days is distinct from s.q or cr.actual_cost is distinct from s.a);
  return json_build_object('linked', linked, 'created', created);
end $$;
