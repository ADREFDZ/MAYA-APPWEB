-- =============================================================================
-- Historial del deal/lead (ADR-071): la línea de cambio de etapa usa la hora exacta (clock_timestamp)
-- igual que las líneas de documentos del ERP (crm_log_doc). Antes usaba la hora de inicio de la
-- transacción y, cuando un movimiento del ERP cambiaba la etapa en el mismo instante, la etapa podía
-- salir en el orden equivocado respecto al movimiento que la causó.
-- =============================================================================
create or replace function private.crm_after_write()
returns trigger language plpgsql security definer set search_path = '' as $function$
begin
  if tg_op = 'UPDATE' and new.stage is distinct from old.stage then
    if tg_table_name = 'leads' then
      insert into public.crm_activities (lead_id, kind, content, created_by, created_at)
      values (new.id, 'etapa', old.stage || ' → ' || new.stage, auth.uid(), clock_timestamp());
    else
      insert into public.crm_activities (deal_id, kind, content, created_by, created_at)
      values (new.id, 'etapa', old.stage || ' → ' || new.stage, auth.uid(), clock_timestamp());
    end if;
  end if;
  return null;
end $function$;
