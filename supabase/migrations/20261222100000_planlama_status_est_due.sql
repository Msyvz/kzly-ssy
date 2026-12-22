-- Planlamada durumu + tahmini bitiş (est_due_date)
-- Uygulandı: Supabase migration "planlama_status_est_due"
alter table public.work_items add column if not exists est_due_date date;
comment on column public.work_items.est_due_date is 'Tahmini bitiş (planlama aşamasındaki kayıtlar için)';
alter table public.work_items drop constraint work_items_status_check;
alter table public.work_items add constraint work_items_status_check check (status = any (array['planlama','bekliyor','yapilacak','devam','test','tamamlandi','iptal']));
-- missing_info: 'due' grubundan planlamadakiler çıkarıldı; yeni grup 'plan' (Planlamada: tahmini bitiş eksik / geçmiş)
-- weekly_report: projelere 'est_due' eklendi; planlamada ve tahmini bitişi geçmiş proje sarı nedeni:
--   'Planlamada, tahmini bitiş geçti (dd.mm.yyyy) · plan netleştirilmeli'
-- (fonksiyonlar mevcut tanım üzerinde replace() ile güncellendi; tam tanım veritabanında)
