-- talep_ticket_ve_kisi_telefon (Supabase migration 20261214092320)
alter table public.change_requests
  add column ticket_no text,
  add column ticket_url text,
  add constraint ticket_url_http check (ticket_url is null or ticket_url ~* '^https?://');
create index on public.change_requests (ticket_no);
alter table public.profiles add column phone text;
