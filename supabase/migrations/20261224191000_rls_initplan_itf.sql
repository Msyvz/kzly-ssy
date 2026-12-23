-- RLS hızlandırma: yetki fonksiyonu her satır için değil, sorgu başına bir kez çalışsın ((select ...) sarmalı).
alter policy app_settings_read on public.app_settings using ((select app.is_admin()));
alter policy backup_log_admin on public.backup_log using ((select app.is_admin()));
alter policy email_log_read on public.email_log using ((user_id = (select auth.uid())) or (select app.is_admin()));
alter policy itf_hr_mgr on public.itf_hr using ((select app.is_manager())) with check ((select app.is_manager()));
alter policy itf_lines_mgr on public.itf_lines using ((select app.is_manager())) with check ((select app.is_manager()));
alter policy itf_people_mgr on public.itf_people using ((select app.is_manager())) with check ((select app.is_manager()));
alter policy itf_periods_mgr on public.itf_periods using ((select app.is_manager())) with check ((select app.is_manager()));
alter policy itf_route_mgr on public.itf_route using ((select app.is_manager())) with check ((select app.is_manager()));
alter policy itf_services_mgr on public.itf_services using ((select app.is_manager())) with check ((select app.is_manager()));
alter policy itf_tickets_mgr on public.itf_tickets using ((select app.is_manager())) with check ((select app.is_manager()));
alter policy itf_usage_mgr on public.itf_usage using ((select app.is_manager())) with check ((select app.is_manager()));
alter policy notif_ins on public.notifications with check ((user_id = (select auth.uid())) and (select app.is_active()) and (kind = any (array['hatirlatma','sozlesme','gecikme'])) and (actor_id is null));
