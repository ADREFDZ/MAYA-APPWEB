-- Ejecuta las automatizaciones del CRM todos los días a la 1:15 a. m. (hora de Ciudad de México = 07:15 UTC)
create extension if not exists pg_cron;
select cron.schedule('crm-automatizaciones', '15 7 * * *', $$select private.crm_run_automations()$$);
