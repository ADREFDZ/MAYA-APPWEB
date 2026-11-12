-- Fase 0 construida: tareas hechas y módulos «En pruebas» hasta que el product owner los revise.
-- (Las tareas de cada módulo se crean en 20261110200000_erp_fase0_base.sql.)
update public.erp_module_items set done = true, updated_at = now()
 where module_code in ('avance','catalogos','folios','roles','motivos','plantillas','navegacion');
update public.erp_modules set status = 'pruebas', updated_at = now()
 where code in ('avance','catalogos','folios','roles','motivos','plantillas','navegacion');
