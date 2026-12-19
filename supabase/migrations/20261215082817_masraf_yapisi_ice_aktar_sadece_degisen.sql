-- masraf_yapisi_ice_aktar_sadece_degisen (Supabase migration 20261215082817)
do $$ declare d text; begin
  d := pg_get_functiondef('public.import_cost_structure(jsonb)'::regprocedure);
  d := replace(d, '      where id = v_cc;
      n_cc_upd := n_cc_upd + 1; seen_my := seen_my || v_my;',
'      where id = v_cc and (name, fin_center_code, fin_center_name, profit_center_code, profit_center_name, umbrella_code, umbrella_name, gl_account)
        is distinct from (coalesce(nullif(trim(r->>''my_name''), ''''), name), coalesce(nullif(trim(r->>''fc''), ''''), fin_center_code), coalesce(nullif(trim(r->>''fc_name''), ''''), fin_center_name), coalesce(nullif(trim(r->>''pc''), ''''), profit_center_code), coalesce(nullif(trim(r->>''pc_name''), ''''), profit_center_name), coalesce(nullif(trim(r->>''uc''), ''''), umbrella_code), coalesce(nullif(trim(r->>''uc_name''), ''''), umbrella_name), coalesce(nullif(trim(r->>''gl''), ''''), gl_account));
      if found then n_cc_upd := n_cc_upd + 1; end if;
      seen_my := seen_my || v_my;');
  if position('if found then n_cc_upd' in d) = 0 then raise exception 'patch failed'; end if;
  execute d;
end $$;
-- içe aktarmayı yapan geçici test kullanıcısının izini temizle (veri kalsın)
update public.cost_centers set created_by = null where created_by in (select id from public.profiles where email like '%@ssy-test.local');
update public.cost_projects set created_by = null where created_by in (select id from public.profiles where email like '%@ssy-test.local');
