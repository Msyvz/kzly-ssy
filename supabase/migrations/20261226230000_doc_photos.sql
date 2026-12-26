-- Doküman arşivi: "Fotoğraf" türü ve küçük resim (galeri) dosyası
alter table public.documents drop constraint documents_cat_chk;
alter table public.documents add constraint documents_cat_chk check (category = any (array['eposta','teknik_sartname','kapsam','onay','liste','teklif','sozlesme','toplanti','rapor','diger','test','fotograf']));
alter table public.documents add column if not exists thumb_path text;
alter table public.documents add constraint documents_thumb_chk check (thumb_path is null or thumb_path like (work_item_id::text || '/%'));
