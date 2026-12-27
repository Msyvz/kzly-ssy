-- Tarihçe raporunda gösterilecek kilometre taşları (WBS'teki ◆ işaretinden bağımsız; plan ve uyarıları etkilemez)
alter table public.wbs_items add column if not exists report_key boolean not null default false;
update public.wbs_items set report_key = true where is_milestone and not report_key;
