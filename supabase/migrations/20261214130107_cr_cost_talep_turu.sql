-- cr_cost_talep_turu (Supabase migration 20261214130107)
create or replace function app.cr_cost() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.request_kind in ('donanim', 'lisans') then
    new.currency := 'TRY'; new.fx_rate := 1; new.effort_unit_price := null;
    new.estimated_cost := (select sum(line_total_try) from public.request_lines where work_item_id = new.work_item_id);
    return new;
  end if;
  if new.currency = 'TRY' then new.fx_rate := 1; end if;
  if new.effort_unit_price is not null then
    new.estimated_cost := case when new.estimated_effort_days is null then null else round(new.estimated_effort_days * new.effort_unit_price, 2) end;
    new.actual_cost    := case when new.actual_effort_days    is null then null else round(new.actual_effort_days    * new.effort_unit_price, 2) end;
  end if;
  return new;
end $$;
create or replace function app.request_lines_total() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.change_requests set updated_at = now() where work_item_id = coalesce(new.work_item_id, old.work_item_id) and request_kind in ('donanim', 'lisans');
  return null;
end $$;
