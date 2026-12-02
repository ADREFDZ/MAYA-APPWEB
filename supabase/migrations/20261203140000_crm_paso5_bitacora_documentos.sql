-- =============================================================================
-- Paso 5 (ADR-062): bitácora unificada. Los movimientos de los documentos del ERP
-- (cotizaciones, pedidos, anticipos, entregas, devoluciones y valor del deal) se escriben
-- en el historial del deal como kind = 'documento', con enlace al documento.
-- Aquí solo va lo del CRM: el tipo nuevo, las columnas del enlace y la función que escribe.
-- Las vendedoras no pueden crear, editar ni borrar estas líneas (la política de inserción
-- solo permite intento/respuesta/nota y no hay políticas de edición ni borrado).
-- Solo agrega: no cambia ninguna línea existente.
-- =============================================================================

alter table public.crm_activities drop constraint if exists crm_activities_kind_check;
alter table public.crm_activities add constraint crm_activities_kind_check
  check (kind in ('intento', 'respuesta', 'nota', 'etapa', 'sistema', 'documento'));

alter table public.crm_activities
  add column if not exists ref_type text,
  add column if not exists ref_id uuid;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'crm_activities_ref_type_check') then
    alter table public.crm_activities add constraint crm_activities_ref_type_check
      check (ref_type is null or ref_type in ('cotizacion', 'pedido', 'remision'));
  end if;
end $$;

comment on column public.crm_activities.ref_type is 'Documento enlazado (líneas «documento»): cotizacion, pedido o remision.';
comment on column public.crm_activities.ref_id is 'Id del documento enlazado.';

-- Escribe una línea «documento» en el historial del deal. La usan los disparadores del ERP.
create or replace function private.crm_log_doc(p_deal uuid, p_content text, p_ref_type text, p_ref_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_deal is null or nullif(trim(p_content), '') is null then return; end if;
  -- clock_timestamp: varias líneas de una misma operación quedan en el orden en que pasaron.
  insert into public.crm_activities (deal_id, kind, content, created_by, ref_type, ref_id, created_at)
  values (p_deal, 'documento', left(p_content, 1000), auth.uid(), p_ref_type, p_ref_id, clock_timestamp());
end $$;

revoke all on function private.crm_log_doc(uuid, text, text, uuid) from public, anon, authenticated;
