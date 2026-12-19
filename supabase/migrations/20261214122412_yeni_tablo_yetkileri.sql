-- yeni_tablo_yetkileri (Supabase migration 20261214122412)
grant select, insert, update, delete on public.vendor_products to authenticated;
grant select on public.fx_rates to authenticated;
grant select, insert, update, delete on public.fx_rates to service_role;
grant select, insert, update, delete on public.vendor_products to service_role;
