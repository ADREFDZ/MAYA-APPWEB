-- =============================================================================
-- Paso 4 (ADR-061): tipo de cambio DOF automático.
-- Cada día hábil a las 7:10 a. m. (México, UTC-6) pg_cron llama a la Edge Function
-- tipo-cambio-dof, que guarda el DOF del día en exchange_rates (source = 'dof').
-- La clave del encabezado x-cron-key se lee de Vault (secreto «tipo_cambio_key»), nunca del código.
-- Antes de correr esto: desplegar la función y crear el secreto en Vault (ver reporte del Paso 4).
-- =============================================================================

create extension if not exists pg_net;

create or replace function private.erp_fetch_dof_rate()
returns bigint language plpgsql security definer set search_path = '' as $$
declare v_key text;
begin
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'tipo_cambio_key';
  if v_key is null then
    raise warning 'Falta el secreto tipo_cambio_key en Vault; no se pidió el tipo de cambio.';
    return null;
  end if;
  return net.http_post(
    url := 'https://uneytrpriolciztgrznx.supabase.co/functions/v1/tipo-cambio-dof',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-key', v_key),
    body := '{}'::jsonb
  );
end $$;

revoke all on function private.erp_fetch_dof_rate() from public, anon, authenticated;

select cron.unschedule('erp-tipo-cambio-dof') where exists (select 1 from cron.job where jobname = 'erp-tipo-cambio-dof');
select cron.schedule('erp-tipo-cambio-dof', '10 13 * * 1-5', $$select private.erp_fetch_dof_rate()$$);
