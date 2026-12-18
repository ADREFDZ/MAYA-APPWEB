-- Condiciones de pago del proveedor desde el catálogo (ADR-121).
--
-- * El proveedor elige sus condiciones del catálogo «Condiciones de pago» (Administración → Catálogos), las que
--   aplican a proveedores o a ambos: días de crédito y % de anticipo. El texto libre sigue para el detalle
--   («saldo contra copia de BL») y es el que se copia a la OC.
-- * Columna aparte de la de clientes (payment_terms_code): una cuenta que es cliente y proveedor no mezcla
--   sus condiciones de venta con las de compra.
-- * Con esto, «Programar pagos» (ADR-120) propone solo el anticipo y el saldo.

alter table public.accounts add column if not exists supplier_terms_code text references public.payment_terms (code);
comment on column public.accounts.supplier_terms_code is 'Condiciones de pago del proveedor (catálogo payment_terms, aplica a proveedores o ambos).';
create index if not exists accounts_supplier_terms_code_idx on public.accounts (supplier_terms_code) where supplier_terms_code is not null;
grant select (supplier_terms_code) on public.accounts to authenticated;

create or replace function public.erp_supplier_save(p_id uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := p_id;
  v_terms text := nullif(p ->> 'supplier_terms_code', '');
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
  if v_terms is not null and not exists (select 1 from public.payment_terms where code = v_terms and is_active and applies_to in ('proveedores', 'ambos')) then
    raise exception 'Elige condiciones de pago para proveedores.' using errcode = '23514';
  end if;

  if v_id is null then
    insert into public.accounts (kind, legal_name, trade_name, is_customer, is_supplier, rfc, country, preferred_currency, email, phone_e164,
                                 website, supplier_kind, supplier_terms_text, supplier_terms_code, lead_time_days, notes, is_active)
    values (coalesce(p ->> 'kind', 'empresa'), trim(p ->> 'legal_name'), nullif(trim(p ->> 'trade_name'), ''), false, true,
            nullif(p ->> 'rfc', ''), upper(coalesce(nullif(p ->> 'country', ''), 'MX')), p ->> 'preferred_currency',
            nullif(p ->> 'email', ''), nullif(p ->> 'phone_e164', ''), nullif(p ->> 'website', ''), p ->> 'supplier_kind',
            nullif(p ->> 'supplier_terms_text', ''), v_terms, nullif(p ->> 'lead_time_days', '')::int, coalesce(p ->> 'notes', ''),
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
         supplier_terms_code = case when p ? 'supplier_terms_code' then v_terms else supplier_terms_code end,
         lead_time_days = nullif(p ->> 'lead_time_days', '')::int, notes = coalesce(p ->> 'notes', notes),
         is_active = coalesce((p ->> 'is_active')::boolean, is_active)
   where id = v_id;
  return v_id;
end $$;
revoke all on function public.erp_supplier_save(uuid, jsonb) from public, anon;
grant execute on function public.erp_supplier_save(uuid, jsonb) to authenticated;

-- Reversa: restaurar erp_supplier_save de 20261210140000_erp_fix_alta_proveedor.sql; alter table public.accounts drop column supplier_terms_code;
