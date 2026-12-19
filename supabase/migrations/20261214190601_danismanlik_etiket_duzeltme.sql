-- danismanlik_etiket_duzeltme (Supabase migration 20261214190601)
do $$
declare d text;
begin
  d := pg_get_viewdef('public.cost_report'::regclass);
  d := replace(d, $q$TRIM(BOTH FROM to_char(cl.quantity, 'FM999999990.##'::text))$q$, $q$replace(rtrim(rtrim((cl.quantity)::text, '0'::text), '.'::text), '.'::text, ','::text)$q$);
  if position('rtrim(rtrim' in d) = 0 then raise exception 'ifade bulunamadı: %', substring(d from position('danışmanlık' in d) - 20 for 200); end if;
  execute 'create or replace view public.cost_report with (security_invoker = on) as ' || d;
end $$;
