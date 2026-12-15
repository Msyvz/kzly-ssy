-- Aksiyon silme (14.12.2026'da Kzly_SSY'ye uygulandı)
alter table public.actions drop constraint actions_depends_on_fkey;
alter table public.actions add constraint actions_depends_on_fkey foreign key (depends_on) references public.actions(id) on delete set null;
grant delete on public.actions to authenticated;
create policy del on public.actions for delete to authenticated using (
  (select app.is_manager()) or ((select app.is_active()) and (created_by = auth.uid() or (work_item_id is not null and app.can_edit_item(work_item_id))))
);
