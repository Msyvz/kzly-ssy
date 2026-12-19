-- team_history_access (Supabase migration 20261214083800)
create policy team_history on public.audit_logs for select to authenticated
  using ((select app.is_active()) and table_name in
    ('work_items','work_assignees','work_notes','change_requests','procurement_requests'));
create index on public.audit_logs (record_id);
create index on public.audit_logs ((new_data->>'work_item_id'));
create index on public.audit_logs ((old_data->>'work_item_id'));
