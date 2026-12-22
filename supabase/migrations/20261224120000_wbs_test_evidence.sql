-- WBS 4. aşama: test kanıtı
-- Test görevi (is_test) %100 yapılabilmesi için: sonuç "geçti" + en az bir kanıt dosyası (documents.wbs_id).
alter table public.wbs_items add column if not exists is_test boolean not null default false;
alter table public.wbs_items add column if not exists test_result text;
alter table public.wbs_items add column if not exists test_note text;
alter table public.wbs_items add column if not exists test_at timestamptz;
alter table public.wbs_items add column if not exists test_by uuid references public.profiles(id) on delete set null;
alter table public.wbs_items drop constraint if exists wbs_items_test_result_chk;
alter table public.wbs_items add constraint wbs_items_test_result_chk check (test_result is null or test_result in ('gecti', 'kaldi'));
alter table public.wbs_items drop constraint if exists wbs_items_test_note_chk;
alter table public.wbs_items add constraint wbs_items_test_note_chk check (test_note is null or length(test_note) <= 2000);
create index if not exists wbs_items_test_by on public.wbs_items(test_by);

alter table public.documents add column if not exists wbs_id uuid references public.wbs_items(id) on delete set null;
create index if not exists documents_wbs on public.documents(wbs_id);
alter table public.documents drop constraint if exists documents_cat_chk;
alter table public.documents add constraint documents_cat_chk check (category = any (array['eposta','teknik_sartname','kapsam','onay','liste','teklif','sozlesme','toplanti','rapor','diger','test']));

-- app.wbs_rules'a test kuralı eklenir (mevcut gövde korunur, "new.updated_at := now();" satırından sonra)
do $do$ declare d text; begin
  select pg_get_functiondef('app.wbs_rules()'::regprocedure) into d;
  if position('test kanıtı' in d) = 0 then
    d := replace(d, '  new.updated_at := now();', '  new.updated_at := now();
  -- test kanıtı: sonuç girilince kim/ne zaman; test görevi ancak "geçti" + kanıt dosyasıyla %100 olur
  if tg_op = ''INSERT'' or new.test_result is distinct from old.test_result then
    if new.test_result is not null then new.test_at := now(); new.test_by := auth.uid(); else new.test_at := null; new.test_by := null; end if;
  end if;
  if new.is_test and new.progress >= 100 and (tg_op = ''INSERT'' or old.progress < 100)
     and not exists (select 1 from public.wbs_items c where c.parent_id = new.id) then
    if new.test_result is distinct from ''gecti'' then raise exception ''Test görevi %%100 yapılamaz: önce test sonucunu “Geçti” olarak girin''; end if;
    if tg_op = ''INSERT'' or not exists (select 1 from public.documents x where x.wbs_id = new.id) then raise exception ''Test görevi %%100 yapılamaz: en az bir test kanıtı dosyası ekleyin''; end if;
  end if;');
    if position('test kanıtı' in d) = 0 then raise exception 'işaret bulunamadı'; end if;
    execute d;
  end if;
end $do$;

-- kopyalamada "test görevi" işareti de taşınır (sonuç ve kanıt taşınmaz)
create or replace function public.wbs_copy(p_src uuid, p_dst uuid, p_start date, p_keep_owner boolean default true)
returns int language plpgsql security invoker set search_path = '' as $$
declare off int; r record; m jsonb := '{}'::jsonb; nid uuid; n int := 0;
begin
  if p_src = p_dst then raise exception 'Kaynak ve hedef proje aynı olamaz'; end if;
  if exists (select 1 from public.wbs_items where work_item_id = p_dst) then raise exception 'Hedef projede zaten WBS var'; end if;
  select p_start - min(start_date) into off from public.wbs_items where work_item_id = p_src;
  if off is null then raise exception 'Kaynak projede WBS yok'; end if;
  for r in
    with recursive t as (
      select w.*, 0 as d from public.wbs_items w where w.work_item_id = p_src and w.parent_id is null
      union all
      select w.*, t.d + 1 from public.wbs_items w join t on w.parent_id = t.id
    ) select * from t order by d, sort
  loop
    insert into public.wbs_items(work_item_id, parent_id, sort, title, owner_id, owner_text, start_date, end_date, progress, is_milestone, note, fixed, is_test)
    values (p_dst, case when r.parent_id is null then null else (m->>r.parent_id::text)::uuid end, r.sort, r.title,
            case when p_keep_owner then r.owner_id end, case when p_keep_owner then r.owner_text end,
            r.start_date + off, r.end_date + off, 0, r.is_milestone, r.note, false, r.is_test)
    returning id into nid;
    m := m || jsonb_build_object(r.id::text, nid);
    n := n + 1;
  end loop;
  insert into public.wbs_deps(work_item_id, pred_id, succ_id, dep_type, lag_days)
    select p_dst, (m->>d.pred_id::text)::uuid, (m->>d.succ_id::text)::uuid, d.dep_type, d.lag_days
    from public.wbs_deps d where d.work_item_id = p_src and m ? d.pred_id::text and m ? d.succ_id::text;
  return n;
end $$;
