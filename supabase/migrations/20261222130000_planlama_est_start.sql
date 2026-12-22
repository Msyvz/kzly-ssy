-- Planlamada: tahmini başlangıç tarihi eklendi; tahmini başlangıç ve bitiş zorunlu
alter table public.work_items add column if not exists est_start_date date;
create or replace function app.planning_rules()
returns trigger language plpgsql set search_path to '' as $$
begin
  if new.status = 'planlama' and (tg_op = 'INSERT' or old.status is distinct from 'planlama'
      or old.est_start_date is distinct from new.est_start_date or old.est_due_date is distinct from new.est_due_date) then
    if new.est_start_date is null or new.est_due_date is null then
      raise exception 'Planlamada durumunda tahmini başlangıç ve tahmini bitiş tarihleri zorunludur.' using errcode = '23514';
    end if;
  end if;
  if new.est_start_date is not null and new.est_due_date is not null and new.est_due_date < new.est_start_date then
    raise exception 'Tahmini bitiş, tahmini başlangıçtan önce olamaz.' using errcode = '23514';
  end if;
  return new;
end $$;
drop trigger if exists planning_rules on public.work_items;
create trigger planning_rules before insert or update of status, est_start_date, est_due_date on public.work_items
  for each row execute function app.planning_rules();
-- missing_info 'plan' grubu: tahmini başlangıç / bitiş eksikliği (metin değişikliği, uygulama sırasında replace ile yapıldı)
-- weekly_report: projelere 'est_start' alanı eklendi
