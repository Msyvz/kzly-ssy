-- Haftalık rapor: proje bütçesi ve maliyeti; bütçe aşımı kırmızı, %80 üzeri sarı
CREATE OR REPLACE FUNCTION public.weekly_report(p_week date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  ws date := date_trunc('week', coalesce(p_week, (now() at time zone 'Europe/Istanbul')::date))::date;
  we date := ws + 6;
  td date := (now() at time zone 'Europe/Istanbul')::date;
  rd date;
  res jsonb;
begin
  if not (coalesce(auth.role(), '') = 'service_role' or app.is_active()) then raise exception 'yetkisiz'; end if;
  rd := least(we, td);
  with pr as (
    select w.* from public.work_items w
    where w.item_type = 'proje' and w.parent_id is null and not w.is_deleted and w.status <> 'iptal'
      and coalesce(w.start_date, (w.created_at at time zone 'Europe/Istanbul')::date) <= we
      and (w.status <> 'tamamlandi' or (w.completed_at at time zone 'Europe/Istanbul')::date >= ws)
  ),
  ch as (
    select pr.id pid, c.* from pr join public.work_items c on not c.is_deleted and c.status <> 'iptal'
      and (c.parent_id = pr.id or c.parent_id in (select id from public.work_items where parent_id = pr.id))
  ),
  ac as (
    select pr.id pid, a.* from pr join public.actions a on a.status <> 'iptal'
      and (a.work_item_id = pr.id or a.work_item_id in (select id from ch where ch.pid = pr.id))
  ),
  rk as (
    select pr.id pid, r.* from pr join public.risks r on r.status in ('acik','izleniyor','gerceklesti')
      and (r.work_item_id = pr.id or r.work_item_id in (select id from ch where ch.pid = pr.id))
  ),
  m as (
    select pr.id,
      (select count(*) from ch where ch.pid = pr.id) ch_n,
      (select count(*) from ch where ch.pid = pr.id and ch.status = 'tamamlandi') ch_done,
      (select count(*) from ac where ac.pid = pr.id) a_n,
      (select count(*) from ac where ac.pid = pr.id and ac.status = 'tamamlandi') a_done,
      (select count(*) from ac where ac.pid = pr.id and ac.status = 'acik') a_open,
      (select count(*) from ac where ac.pid = pr.id and ac.status = 'acik' and ac.due_date < rd) a_late,
      (select count(*) from ac where ac.pid = pr.id and ac.status = 'tamamlandi'
         and (ac.completed_at at time zone 'Europe/Istanbul')::date between ws and we) a_closed_w,
      (select count(*) from ac where ac.pid = pr.id and ac.close_status = 'onay_bekliyor') a_wait,
      (select count(*) from rk where rk.pid = pr.id) r_open,
      (select count(*) from rk where rk.pid = pr.id and rk.score >= 15) r_crit,
      (select count(*) from rk where rk.pid = pr.id and rk.score between 10 and 14) r_high,
      (select count(*) from ch where ch.pid = pr.id and ch.is_blocked and ch.status <> 'tamamlandi') ch_blocked,
      (select count(*) from ch where ch.pid = pr.id and ch.status <> 'tamamlandi' and ch.due_date < rd) ch_late,
      (select coalesce(sum(cr.allocated_try), 0) from public.cost_report cr where cr.phase = 'gerceklesen'
         and (cr.item_id = pr.id or cr.item_id in (select ch.id from ch where ch.pid = pr.id))) cost_real
    from pr
  ),
  calc as (
    select pr.*, m.ch_n, m.ch_done, m.a_n, m.a_done, m.a_open, m.a_late, m.a_closed_w, m.a_wait, m.r_open, m.r_crit, m.r_high, m.ch_blocked, m.ch_late, m.cost_real,
      case when pr.status = 'tamamlandi' then 100
           when m.ch_n > 0 then round(100.0 * m.ch_done / m.ch_n)::int
           when m.a_n > 0 then round(100.0 * m.a_done / m.a_n)::int end prog
    from pr join m on m.id = pr.id
  ),
  rs as (
    select c.*, array_remove(array[
        case when c.status <> 'tamamlandi' and c.is_blocked then 'Proje blokajda' || coalesce(': ' || nullif(c.blocker_note, ''), '') end,
        case when c.status <> 'tamamlandi' and c.due_date < rd then 'Bitiş tarihi geçti (' || to_char(c.due_date, 'DD.MM.YYYY') || ')' end,
        case when c.r_crit > 0 then c.r_crit || ' kritik risk' end,
        case when c.status <> 'tamamlandi' and c.budget_try > 0 and c.cost_real > c.budget_try
          then 'Bütçe aşıldı (%' || round(100 * c.cost_real / c.budget_try) || ')' end,
        case when c.a_late >= 3 then c.a_late || ' geciken aksiyon' end
      ], null) red,
      array_remove(array[
        case when c.status <> 'tamamlandi' and c.due_date between rd and rd + 14 and coalesce(c.prog, 0) < 80
          then 'Bitişe ' || (c.due_date - rd) || ' gün var, ilerleme %' || coalesce(c.prog, 0) end,
        case when c.a_late between 1 and 2 then c.a_late || ' geciken aksiyon' end,
        case when c.r_high > 0 then c.r_high || ' yüksek risk' end,
        case when c.status <> 'tamamlandi' and c.budget_try > 0 and c.cost_real between 0.8 * c.budget_try and c.budget_try
          then 'Bütçe kullanımı %' || round(100 * c.cost_real / c.budget_try) end,
        case when c.ch_blocked > 0 then c.ch_blocked || ' alt iş blokajda' end,
        case when c.ch_late > 0 then c.ch_late || ' alt işin bitiş tarihi geçti' end,
        case when c.status <> 'tamamlandi' and c.waiting_on <> 'yok' then 'Bekleniyor: ' ||
          case c.waiting_on when 'biz' then 'ekibimiz' when 'tedarikci' then 'tedarikçi' when 'musteri' then 'iş birimi' when 'onay' then 'onay' else c.waiting_on end
          || coalesce(' (' || nullif(c.waiting_party, '') || ')', '') end
      ], null) yel
    from calc c
  )
  select jsonb_build_object(
    'week_start', ws, 'week_end', we, 'ref_date', rd, 'generated_at', now(),
    'projects', coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'no', r.item_no, 'code', r.ref_code, 'title', r.title, 'status', r.status, 'priority', r.priority,
      'owner_id', r.owner_id, 'owner', (select full_name from public.profiles where id = r.owner_id),
      'start', coalesce(r.start_date, (r.created_at at time zone 'Europe/Istanbul')::date), 'due', r.due_date,
      'completed_at', r.completed_at, 'next_action', r.next_action, 'next_action_date', r.next_action_date,
      'progress', r.prog, 'budget', r.budget_try,
      'cost', (select jsonb_build_object('real', round(coalesce(sum(cr.allocated_try) filter (where cr.phase = 'gerceklesen'), 0)),
                  'plan', round(coalesce(sum(cr.allocated_try) filter (where cr.phase = 'planlanan'), 0)),
                  'yearly', round(coalesce(sum(cr.allocated_try) filter (where cr.phase = 'yillik'), 0)))
                from public.cost_report cr where cr.item_id = r.id or cr.item_id in (select ch.id from ch where ch.pid = r.id)),
      'auto_rag', case when r.status = 'tamamlandi' then 'yesil' when cardinality(r.red) > 0 then 'kirmizi' when cardinality(r.yel) > 0 then 'sari' else 'yesil' end,
      'reasons', to_jsonb(r.red || r.yel),
      'n', jsonb_build_object('children', r.ch_n, 'children_done', r.ch_done, 'acts', r.a_n, 'acts_open', r.a_open,
            'acts_late', r.a_late, 'acts_closed_week', r.a_closed_w, 'acts_wait', r.a_wait,
            'children_late', r.ch_late, 'risks_open', r.r_open, 'risks_crit', r.r_crit, 'risks_high', r.r_high),
      'closed_week', coalesce((select jsonb_agg(x.t order by x.d) from (
          select ac.title t, ac.completed_at d from ac where ac.pid = r.id and ac.status = 'tamamlandi'
            and (ac.completed_at at time zone 'Europe/Istanbul')::date between ws and we
          union all
          select ch.title, ch.completed_at from ch where ch.pid = r.id and ch.status = 'tamamlandi'
            and (ch.completed_at at time zone 'Europe/Istanbul')::date between ws and we
          order by 2 limit 8) x), '[]'::jsonb),
      'upcoming', coalesce((select jsonb_agg(jsonb_build_object('t', x.title, 'd', x.due_date) order by x.due_date) from (
          select ac.title, ac.due_date from ac where ac.pid = r.id and ac.status = 'acik' and ac.due_date between rd and we + 7
          order by ac.due_date limit 6) x), '[]'::jsonb),
      'manual', (select to_jsonb(s) - 'created_by' - 'created_at' from public.weekly_status s where s.work_item_id = r.id and s.week_start = ws),
      'manual_by', (select p.full_name from public.weekly_status s join public.profiles p on p.id = s.updated_by where s.work_item_id = r.id and s.week_start = ws),
      'prev_rag', (select s.rag from public.weekly_status s where s.work_item_id = r.id and s.week_start = ws - 7)
    ) order by case r.status when 'tamamlandi' then 2 else 1 end, r.ref_code), '[]'::jsonb)
  ) into res from rs r;
  return res;
end $function$;
