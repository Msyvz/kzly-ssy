-- Maliyet raporuna taslak bilgisi: taslak kayıtların maliyeti raporlarda gösterilmez
do $$ declare d text := pg_get_viewdef('public.cost_report'::regclass); n text;
begin
  if position('is_draft' in d) > 0 then return; end if;
  n := replace(d, E' AS company_id\n   FROM ((src s', E' AS company_id,\n    app.item_is_draft(s.item_id) AS is_draft\n   FROM ((src s');
  if n = d then raise exception 'cost_report yaması bulunamadı'; end if;
  execute 'create or replace view public.cost_report with (security_invoker = true) as ' || rtrim(n, E'; \n');
end $$;
