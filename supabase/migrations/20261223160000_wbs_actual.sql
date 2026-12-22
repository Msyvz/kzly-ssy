-- WBS 3. aşama: fiili tarihler elle girilebilir; %0'a dönünce fiili başlangıç temizlenir
create or replace function app.wbs_rules() returns trigger
language plpgsql security definer set search_path = '' as $$
declare lvl int := 0; p uuid; st text; has_kids boolean;
begin
  if new.parent_id is not null then
    if new.parent_id = new.id then raise exception 'WBS satırı kendisinin altına konamaz'; end if;
    p := new.parent_id;
    while p is not null loop
      lvl := lvl + 1;
      if lvl > 2 then raise exception 'WBS en fazla 3 seviye olabilir (Aşama › İş paketi › Görev)'; end if;
      select parent_id into p from public.wbs_items where id = p;
    end loop;
    if (select work_item_id from public.wbs_items where id = new.parent_id) <> new.work_item_id then
      raise exception 'Üst satır başka projeye ait';
    end if;
  end if;
  select company_id, status into new.company_id, st from public.work_items where id = new.work_item_id;
  new.updated_at := now();
  -- fiili başlangıç: ilk ilerlemede bugün (elle de girilebilir); ilerleme %0'a dönerse (elle değiştirilmediyse) silinir
  if new.progress > 0 and new.actual_start is null then new.actual_start := (now() at time zone 'Europe/Istanbul')::date;
  elsif new.progress = 0 and tg_op = 'UPDATE' and new.actual_start is not distinct from old.actual_start then new.actual_start := null; end if;
  if new.progress >= 100 then new.actual_end := coalesce(new.actual_end, (now() at time zone 'Europe/Istanbul')::date);
  else new.actual_end := null; end if;
  if tg_op = 'INSERT' then
    if st not in ('planlama') and new.base_start is null then
      new.base_start := new.start_date; new.base_end := new.end_date;
    end if;
  elsif (new.start_date, new.end_date) is distinct from (old.start_date, old.end_date) then
    select exists(select 1 from public.wbs_items c where c.parent_id = new.id) into has_kids;
    if not has_kids then
      insert into public.wbs_history(wbs_id, work_item_id, old_start, new_start, old_end, new_end, reason)
      values (new.id, new.work_item_id, old.start_date, new.start_date, old.end_date, new.end_date, nullif(trim(new.change_reason), ''));
    end if;
  end if;
  new.change_reason := null;
  return new;
end $$;
