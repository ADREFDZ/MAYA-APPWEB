-- Registra en Supabase las migraciones que ya se corrieron a mano en el SQL Editor (ADR-051).
-- Así el registro de la base coincide con la carpeta supabase/migrations. Correr DESPUÉS de 20261201150000.
insert into supabase_migrations.schema_migrations (version, name) values
  ('20261130120000', 'whatsapp_agente_automatico'),
  ('20261201120000', 'erp_decisiones_y_cotizacion_sps'),
  ('20261201130000', 'erp_conteo_fisico_y_devoluciones'),
  ('20261201140000', 'erp_costo_aterrizado_como_sps'),
  ('20261201150000', 'erp_estabilizacion')
on conflict (version) do nothing;

-- Revisión: qué archivos de la carpeta no están registrados (compáralo con la lista de supabase/migrations).
select version, name from supabase_migrations.schema_migrations order by version desc limit 10;
