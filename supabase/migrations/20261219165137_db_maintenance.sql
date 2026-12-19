-- Veritabanı bakımı: yabancı anahtarlara dizin, RLS politikalarında auth.*() çağrısının satır başına değil bir kez hesaplanması
do $$
declare r record; cols text; nm text;
begin
  -- 1) dizini olmayan yabancı anahtarlar
  for r in
    select c.conrelid::regclass tbl, c.conname, c.conkey, c.conrelid
    from pg_constraint c join pg_namespace n on n.oid = c.connamespace
    where c.contype = 'f' and n.nspname = 'public'
      and not exists (select 1 from pg_index i where i.indrelid = c.conrelid
                      and (i.indkey::int2[])[0:cardinality(c.conkey) - 1] = c.conkey)
  loop
    select string_agg(quote_ident(a.attname), ', ' order by k.ord) into cols
    from unnest(r.conkey) with ordinality k(attnum, ord) join pg_attribute a on a.attrelid = r.conrelid and a.attnum = k.attnum;
    nm := left('ix_' || replace(r.conname, '_fkey', ''), 63);
    execute format('create index if not exists %I on %s (%s)', nm, r.tbl, cols);
  end loop;

  -- 2) auth.uid()/auth.role()/auth.jwt() -> (select auth.x()) (initplan)
  for r in
    select schemaname, tablename, policyname, qual, with_check from pg_policies
    where schemaname = 'public'
      and (qual ~ '(?<!SELECT )auth\.(uid|role|jwt)\(\)' or with_check ~ '(?<!SELECT )auth\.(uid|role|jwt)\(\)')
  loop
    execute format('alter policy %I on %I.%I %s %s', r.policyname, r.schemaname, r.tablename,
      case when r.qual is not null then 'using (' || regexp_replace(r.qual, '(?<!SELECT )auth\.(uid|role|jwt)\(\)', '(select auth.\1())', 'g') || ')' else '' end,
      case when r.with_check is not null then 'with check (' || regexp_replace(r.with_check, '(?<!SELECT )auth\.(uid|role|jwt)\(\)', '(select auth.\1())', 'g') || ')' else '' end);
  end loop;
end $$;
