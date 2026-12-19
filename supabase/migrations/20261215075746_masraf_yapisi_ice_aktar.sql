-- masraf_yapisi_ice_aktar (Supabase migration 20261215075746)
create or replace function public.import_cost_structure(p jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare r jsonb; n_cc_new int := 0; n_cc_upd int := 0; n_pr_new int := 0; n_pr_upd int := 0; n_map int := 0;
  v_cc uuid; v_pr uuid; v_my text; v_pyi text; seen_my text[] := '{}';
begin
  if not (select app.is_manager()) then raise exception 'Masraf yapısını yalnızca yönetici yükleyebilir.' using errcode = '42501'; end if;
  for r in select * from jsonb_array_elements(coalesce(p, '[]'::jsonb)) loop
    v_my := nullif(trim(r->>'my'), '');
    if v_my is null then continue; end if;
    select id into v_cc from public.cost_centers where lower(trim(code)) = lower(v_my);
    if v_cc is null then
      insert into public.cost_centers (code, name, fin_center_code, fin_center_name, profit_center_code, profit_center_name, umbrella_code, umbrella_name, gl_account, is_active)
      values (v_my, coalesce(nullif(trim(r->>'my_name'), ''), v_my), nullif(trim(r->>'fc'), ''), nullif(trim(r->>'fc_name'), ''), nullif(trim(r->>'pc'), ''), nullif(trim(r->>'pc_name'), ''), nullif(trim(r->>'uc'), ''), nullif(trim(r->>'uc_name'), ''), nullif(trim(r->>'gl'), ''), true)
      returning id into v_cc;
      n_cc_new := n_cc_new + 1; seen_my := seen_my || v_my;
    elsif not (v_my = any(seen_my)) then
      update public.cost_centers set
        name = coalesce(nullif(trim(r->>'my_name'), ''), name),
        fin_center_code = coalesce(nullif(trim(r->>'fc'), ''), fin_center_code),
        fin_center_name = coalesce(nullif(trim(r->>'fc_name'), ''), fin_center_name),
        profit_center_code = coalesce(nullif(trim(r->>'pc'), ''), profit_center_code),
        profit_center_name = coalesce(nullif(trim(r->>'pc_name'), ''), profit_center_name),
        umbrella_code = coalesce(nullif(trim(r->>'uc'), ''), umbrella_code),
        umbrella_name = coalesce(nullif(trim(r->>'uc_name'), ''), umbrella_name),
        gl_account = coalesce(nullif(trim(r->>'gl'), ''), gl_account)
      where id = v_cc;
      n_cc_upd := n_cc_upd + 1; seen_my := seen_my || v_my;
    end if;
    v_pyi := nullif(trim(r->>'pyi'), '');
    if v_pyi is not null and lower(v_pyi) <> '(boş)' then
      select id into v_pr from public.cost_projects where lower(trim(code)) = lower(v_pyi);
      if v_pr is null then
        insert into public.cost_projects (code, name, umbrella_code, umbrella_name)
        values (v_pyi, coalesce(nullif(trim(r->>'pyi_name'), ''), v_pyi), nullif(trim(r->>'uc'), ''), nullif(trim(r->>'uc_name'), ''))
        returning id into v_pr;
        n_pr_new := n_pr_new + 1;
      else
        update public.cost_projects set name = coalesce(nullif(trim(r->>'pyi_name'), ''), name),
          umbrella_code = coalesce(nullif(trim(r->>'uc'), ''), umbrella_code), umbrella_name = coalesce(nullif(trim(r->>'uc_name'), ''), umbrella_name)
        where id = v_pr and (name, umbrella_code, umbrella_name) is distinct from (coalesce(nullif(trim(r->>'pyi_name'), ''), name), coalesce(nullif(trim(r->>'uc'), ''), umbrella_code), coalesce(nullif(trim(r->>'uc_name'), ''), umbrella_name));
        if found then n_pr_upd := n_pr_upd + 1; end if;
      end if;
      insert into public.cost_center_projects (cost_center_id, project_id) values (v_cc, v_pr) on conflict do nothing;
      if found then n_map := n_map + 1; end if;
    end if;
  end loop;
  return jsonb_build_object('cc_new', n_cc_new, 'cc_upd', n_cc_upd, 'pr_new', n_pr_new, 'pr_upd', n_pr_upd, 'map_new', n_map);
end $$;
revoke all on function public.import_cost_structure(jsonb) from public, anon;
grant execute on function public.import_cost_structure(jsonb) to authenticated;
