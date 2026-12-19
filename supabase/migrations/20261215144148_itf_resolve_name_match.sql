-- itf_resolve_name_match (Supabase migration 20261215144148)
create or replace function public.itf_resolve(p_period uuid) returns json
language plpgsql security definer set search_path = '' as $$
declare a int; b int;
begin
  if not app.is_manager() then raise exception 'yetki yok' using errcode = '42501'; end if;
  update public.itf_people p set cost_center_id = c.id
    from public.cost_centers c
    where p.period_id = p_period and nullif(trim(p.cost_center_code), '') is not null
      and (c.code = trim(p.cost_center_code) or upper(c.name) = upper(trim(p.cost_center_code)))
      and p.cost_center_id is distinct from c.id;
  update public.itf_people p set cost_project_id = c.id
    from public.cost_projects c
    where p.period_id = p_period and nullif(trim(p.project_code), '') is not null and c.code = trim(p.project_code)
      and p.cost_project_id is distinct from c.id;
  update public.itf_usage u set sicil = p.sicil
    from public.itf_people p
    where u.period_id = p_period and p.period_id = p_period and u.sicil is null
      and lower(coalesce(u.email, u.raw_key)) = lower(p.email) and p.email like '%@%';
  update public.itf_usage u set sicil = m.sicil
    from (select lower(translate(trim(name), 'İIı', 'iii')) nm, min(sicil) sicil from public.itf_people
          where period_id = p_period and name is not null group by 1 having count(*) = 1) m
    where u.period_id = p_period and u.sicil is null and u.name is not null
      and lower(translate(trim(u.name), 'İIı', 'iii')) = m.nm;
  select count(*) into a from public.itf_people where period_id = p_period and cost_center_id is null;
  select count(*) into b from public.itf_usage u where period_id = p_period
    and not exists (select 1 from public.itf_people p where p.period_id = p_period and p.sicil = u.sicil);
  return json_build_object('people_no_cc', a, 'usage_unmatched', b);
end $$;
