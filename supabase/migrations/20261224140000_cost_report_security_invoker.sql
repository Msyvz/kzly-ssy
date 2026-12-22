-- Güvenlik: cost_report görünümü sahibinin yetkisiyle çalışıyor ve satır güvenliğini (RLS) atlıyordu;
-- "kişi" ve "şirket" kullanıcıları tüm şirketlerin maliyet satırlarını okuyabiliyordu.
-- Artık sorgulayan kullanıcının yetkisiyle çalışır (cost_report_dist, itf_alloc vb. ile aynı).
-- Etki (deneme ile ölçüldü): admin ve ssgy aynı 69 satırı görür; kişi ve şirket 0 satır.
-- Sunucu tarafı (weekly_report, missing_info, haftalık rapor fonksiyonu) etkilenmez.
alter view public.cost_report set (security_invoker = true);
revoke truncate, references, trigger on public.cost_report from authenticated;
revoke all on public.cost_report from anon;
