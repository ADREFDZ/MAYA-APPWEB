-- =============================================================================
-- Arreglo: «Nuevo proveedor» fallaba («No se pudo guardar el proveedor») porque la pantalla llama a
-- public.erp_supplier_save y esa función nunca se creó en la base. Los proveedores son cuentas
-- (accounts) con is_supplier = true; el código CTA-###### lo pone la base como en clientes.
-- Solo Compras (erp.purchasing.manage). No toca cuentas de clientes: al editar, solo cambia los
-- campos de proveedor y únicamente si la cuenta ya es proveedor.
-- =============================================================================
create or replace function public.erp_supplier_save(p_id uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := p_id;
begin
  if not (select private.has_permission('erp.purchasing.manage')) then
    raise exception 'Los proveedores los da de alta Compras.' using errcode = '42501';
  end if;
  if length(trim(coalesce(p ->> 'legal_name', ''))) < 2 then
    raise exception 'Escribe el nombre del proveedor.' using errcode = '23514';
  end if;
  if coalesce(p ->> 'supplier_kind', '') not in ('mercancia', 'servicios') then
    raise exception 'Elige el tipo de proveedor.' using errcode = '23514';
  end if;
  if coalesce(p ->> 'preferred_currency', '') not in (select code from public.currencies where is_active) then
    raise exception 'Moneda inválida.' using errcode = '23514';
  end if;

  if v_id is null then
    insert into public.accounts (kind, legal_name, trade_name, is_customer, is_supplier, rfc, country, preferred_currency, email, phone_e164,
                                 website, supplier_kind, supplier_terms_text, lead_time_days, notes, is_active)
    values (coalesce(p ->> 'kind', 'empresa'), trim(p ->> 'legal_name'), nullif(trim(p ->> 'trade_name'), ''), false, true,
            nullif(p ->> 'rfc', ''), upper(coalesce(nullif(p ->> 'country', ''), 'MX')), p ->> 'preferred_currency',
            nullif(p ->> 'email', ''), nullif(p ->> 'phone_e164', ''), nullif(p ->> 'website', ''), p ->> 'supplier_kind',
            nullif(p ->> 'supplier_terms_text', ''), nullif(p ->> 'lead_time_days', '')::int, coalesce(p ->> 'notes', ''),
            coalesce((p ->> 'is_active')::boolean, true))
    returning id into v_id;
    return v_id;
  end if;

  if not exists (select 1 from public.accounts where id = v_id and is_supplier) then
    raise exception 'El proveedor no existe.' using errcode = '23503';
  end if;
  update public.accounts
     set kind = coalesce(p ->> 'kind', kind), legal_name = trim(p ->> 'legal_name'), trade_name = nullif(trim(p ->> 'trade_name'), ''),
         rfc = nullif(p ->> 'rfc', ''), country = upper(coalesce(nullif(p ->> 'country', ''), country)), preferred_currency = p ->> 'preferred_currency',
         email = nullif(p ->> 'email', ''), phone_e164 = nullif(p ->> 'phone_e164', ''), website = nullif(p ->> 'website', ''),
         supplier_kind = p ->> 'supplier_kind', supplier_terms_text = nullif(p ->> 'supplier_terms_text', ''),
         lead_time_days = nullif(p ->> 'lead_time_days', '')::int, notes = coalesce(p ->> 'notes', notes),
         is_active = coalesce((p ->> 'is_active')::boolean, is_active)
   where id = v_id;
  return v_id;
end $$;
revoke all on function public.erp_supplier_save(uuid, jsonb) from public, anon;
grant execute on function public.erp_supplier_save(uuid, jsonb) to authenticated;
