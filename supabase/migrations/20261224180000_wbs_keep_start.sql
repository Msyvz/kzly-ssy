-- Devam eden projede WBS, projenin başlangıç tarihini ileri taşımaz (gerçekleşmiş başlangıç korunur).
-- WBS'te daha erken başlayan satır varsa başlangıç geri çekilir. Bitiş ve tamamlanma oranı WBS'ten gelmeye devam eder.
create or replace function app.wbs_project_roll(p_wi uuid)
 returns void language plpgsql security definer set search_path to '' as $function$
declare s date; e date; pr numeric; st text; par uuid; s0 date;
begin
  select min(start_date), max(end_date),
         sum(greatest(end_date - start_date, 1) * progress) / nullif(sum(greatest(end_date - start_date, 1)), 0)
    into s, e, pr
    from public.wbs_items where work_item_id = p_wi and parent_id is null;
  select status, parent_id, start_date into st, par, s0 from public.work_items where id = p_wi;
  if s is null then
    update public.work_items set progress_pct = null where id = p_wi and progress_pct is not null;
  elsif st = 'planlama' then
    update public.work_items set est_start_date = s, est_due_date = e, progress_pct = round(pr, 2)
     where id = p_wi and (est_start_date, est_due_date, progress_pct) is distinct from (s, e, round(pr, 2));
  elsif st in ('tamamlandi', 'iptal') then
    update public.work_items set progress_pct = round(pr, 2) where id = p_wi and progress_pct is distinct from round(pr, 2);
  else
    s := least(coalesce(s0, s), s);
    update public.work_items set start_date = s, due_date = e, progress_pct = round(pr, 2)
     where id = p_wi and (start_date, due_date, progress_pct) is distinct from (s, e, round(pr, 2));
  end if;
  if par is not null then perform app.parent_progress_roll(par); end if;
end $function$;
