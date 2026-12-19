insert into public.app_settings(key, value) values ('kpi_targets', '{"cycle":30,"approve":7,"build":21,"ontime":90,"age":30,"act_ontime":85,"act_late":10,"proj_late":10,"blocked":5}'::jsonb) on conflict (key) do nothing;
drop policy if exists app_settings_kpi_read on public.app_settings;
create policy app_settings_kpi_read on public.app_settings for select to authenticated using (key = 'kpi_targets' and (select app.is_active()));

create or replace function public.set_kpi_targets(p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v jsonb := '{}'::jsonb; k text; n numeric;
begin
  if not app.is_manager() then raise exception 'KPI hedeflerini yalnızca yönetici değiştirebilir.'; end if;
  foreach k in array array['cycle','approve','build','ontime','age','act_ontime','act_late','proj_late','blocked'] loop
    if p ? k and jsonb_typeof(p->k) = 'number' then
      n := (p->>k)::numeric;
      if n < 0 or n > 1000 then raise exception 'Geçersiz hedef: %', k; end if;
      if k in ('ontime','act_ontime','act_late','proj_late','blocked') and n > 100 then raise exception 'Yüzde hedefi 0–100 arasında olmalı: %', k; end if;
      v := v || jsonb_build_object(k, n);
    end if;
  end loop;
  insert into public.app_settings(key, value, updated_at, updated_by) values ('kpi_targets', v, now(), auth.uid())
    on conflict (key) do update set value = public.app_settings.value || excluded.value, updated_at = now(), updated_by = auth.uid();
  return (select value from public.app_settings where key = 'kpi_targets');
end $$;
revoke all on function public.set_kpi_targets(jsonb) from public, anon;
grant execute on function public.set_kpi_targets(jsonb) to authenticated;
