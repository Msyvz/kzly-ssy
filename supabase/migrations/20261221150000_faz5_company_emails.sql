-- Faz 5: şirket bazlı haftalık rapor e-postaları + Denge Grubu özeti
-- (Supabase'e faz5_company_emails, faz5_service_role_cost_report, faz5_service_role_read_grants adlarıyla uygulandı)

alter table public.email_log add column if not exists company_id uuid references public.companies(id) on delete set null;
create index if not exists email_log_company_idx on public.email_log(company_id);

-- ayarlar: { enabled, day, hour, companies: { <şirket id>: {enabled, recipients, extra_emails} }, group: {enabled, recipients, extra_emails} }
update public.app_settings s set value = (s.value - 'recipients' - 'extra_emails') || jsonb_build_object(
  'companies', (select jsonb_object_agg(c.id::text, jsonb_build_object('enabled', true,
      'recipients', case when c.ref_prefix = 'SSY' then coalesce(s.value->'recipients','[]') else '[]'::jsonb end,
      'extra_emails', case when c.ref_prefix = 'SSY' then coalesce(s.value->'extra_emails','[]') else '[]'::jsonb end)) from public.companies c),
  'group', jsonb_build_object('enabled', true, 'recipients', '[]'::jsonb, 'extra_emails', '[]'::jsonb))
where s.key = 'weekly_report' and not (s.value ? 'companies');

-- weekly_recipients(p_company): şirket raporu alıcıları; null = Denge Grubu özeti alıcıları
-- set_weekly_settings(p): genel ayarlar (enabled/day/hour) + p.scope ('grup' ya da şirket id) için scope_enabled/recipients/extra_emails
-- Tam tanımlar veritabanındadır: select pg_get_functiondef('public.weekly_recipients(uuid)'::regprocedure);

grant select on public.cost_report, public.itf_periods, public.cost_allocations, public.cost_centers, public.cost_projects, public.cost_center_projects,
  public.catalog_items, public.catalog_prices, public.consultancy_logs, public.itf_services, public.itf_lines, public.itf_usage,
  public.itf_hr, public.itf_people, public.itf_tickets, public.request_lines, public.weekly_status, public.project_team, public.documents,
  public.cost_report_dist, public.itf_alloc, public.itf_alloc_dist, public.itf_alloc_routed to service_role;
