-- =============================================================================
-- Paso 1b: eliminar una cotización en borrador nunca enviada (3 dic 2026, ADR-059)
-- Migración del ERP: solo agrega una función sobre quotes.
-- Pueden quien la hizo y gerencia/dirección/admin (crm.deals.update_all).
-- Enviada o aprobada: no se elimina (se cancela o se marca rechazada). Aceptada: no se toca.
-- =============================================================================

create or replace function public.erp_quote_delete_draft(p_quote uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_q public.quotes;
begin
  select * into v_q from public.quotes where id = p_quote for update;
  if not found then raise exception 'La cotización no existe.' using errcode = '23514'; end if;
  if not (v_q.created_by = auth.uid() or v_q.owner_id = auth.uid() or private.has_permission('crm.deals.update_all')) then
    raise exception 'Solo quien hizo la cotización o gerencia pueden eliminarla.' using errcode = '42501';
  end if;
  if v_q.status <> 'borrador' or v_q.sent_at is not null or v_q.approved_at is not null then
    raise exception 'Solo se elimina un borrador que nunca se envió. Esta se cancela o se marca rechazada.' using errcode = '23514';
  end if;
  if exists (select 1 from public.sales_orders where quote_id = p_quote) then
    raise exception 'La cotización ya tiene pedido.' using errcode = '23514';
  end if;
  -- Las versiones que se duplicaron de esta conservan sus datos; solo se quita la referencia.
  update public.quotes set copied_from = null where copied_from = p_quote;
  delete from public.quotes where id = p_quote;
end $$;

revoke all on function public.erp_quote_delete_draft(uuid) from public, anon;
grant execute on function public.erp_quote_delete_draft(uuid) to authenticated;
