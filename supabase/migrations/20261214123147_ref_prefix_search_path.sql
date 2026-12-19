-- ref_prefix_search_path (Supabase migration 20261214123147)
alter function app.ref_prefix(text) set search_path = '';
