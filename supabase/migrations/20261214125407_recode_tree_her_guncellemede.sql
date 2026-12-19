-- recode_tree_her_guncellemede (Supabase migration 20261214125407)
drop trigger if exists recode_tree on public.work_items;
create trigger recode_tree after update on public.work_items for each row when (new.ref_code is distinct from old.ref_code) execute function app.recode_tree();
