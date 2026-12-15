-- Kzly_SSY : Talep ve İsteklere ticket numarası ve linki
alter table public.change_requests
  add column ticket_no text,
  add column ticket_url text,
  -- yalnızca http/https adreslere izin ver (zararlı link türlerini engeller)
  add constraint ticket_url_http check (ticket_url is null or ticket_url ~* '^https?://');
create index on public.change_requests (ticket_no);
