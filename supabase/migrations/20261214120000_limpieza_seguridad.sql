-- Limpieza de seguridad antes de publicar (14 dic 2026). Revisado con el asesor de seguridad de Supabase.
-- No cambia datos del CRM ni del ERP. Se corre completo en el SQL Editor de Supabase (maya-erp).

-- 1) La extensión pg_net (la usa el tipo de cambio del DOF) estaba en el esquema público.
--    pg_net no se puede mover con SET SCHEMA: se quita y se vuelve a instalar en «extensions».
--    Sus funciones siguen en el esquema «net», así que private.erp_fetch_dof_rate() no cambia.
drop extension if exists pg_net;
create extension if not exists pg_net with schema extensions;

-- 2) Respaldos temporales del 12 nov 2026 (datos de prueba de inventario, ya no se usan).
drop table if exists respaldo.stock_units_20261112;
drop table if exists respaldo.stock_unit_costs_20261112;
drop table if exists respaldo.inventory_movements_20261112;
drop schema if exists respaldo;

-- 3) Tablas internas sin políticas a propósito: nadie las lee desde la app; solo las funciones del servidor.
comment on table private.integration_keys is 'Claves de integración (solo hash). Sin políticas a propósito: solo las usa crm_web_lead_intake.';
comment on table public.crm_automation_hits is 'Bitácora interna de automatizaciones. Sin políticas a propósito: solo la escriben funciones del servidor.';
comment on table public.crm_rule_hits is 'Bitácora interna de reglas de seguimiento. Sin políticas a propósito: solo la escriben funciones del servidor.';

-- Comprobación (debe dar: pg_net | extensions, y 0 tablas en «respaldo»):
select e.extname, n.nspname from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname = 'pg_net'
union all
select 'respaldo', count(*)::text from information_schema.tables where table_schema = 'respaldo';
