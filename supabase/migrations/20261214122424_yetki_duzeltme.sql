-- yetki_duzeltme (Supabase migration 20261214122424)
revoke truncate, references, trigger on public.vendor_products, public.fx_rates from anon, authenticated;
revoke all on public.vendor_products, public.fx_rates from anon;
grant delete on public.assets to authenticated;
