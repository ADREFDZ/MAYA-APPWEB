-- =============================================================================
-- Paso 4 (ADR-061): el valor del deal sale de un solo lugar.
--   · Sin cotización enviada → la estimación de la vendedora (se edita a mano).
--   · Con cotización enviada o pedido → el documento (sin IVA, con descuento) y queda bloqueado:
--     para cambiarlo se modifica la cotización (nueva versión) o el pedido.
-- Aquí solo van las columnas del deal y el candado. El cálculo vive en el ERP
-- (20261203130500_erp_paso4_valor_desde_documentos.sql) y escribe con maya.crm_auto = 'on'.
-- Solo agrega; lo único que toca es copiar SPS ↔ valor en pesos donde una de las dos está vacía.
-- =============================================================================

alter table public.deals
  add column if not exists value_source text not null default 'manual',
  add column if not exists value_ref text,
  add column if not exists value_quote_id uuid,
  add column if not exists value_order_id uuid,
  add column if not exists value_currency char(3),
  add column if not exists value_fx_rate numeric(18, 6),
  add column if not exists value_fx_date date,
  add column if not exists value_estimate_mxn numeric(14, 2),
  add column if not exists value_estimate_usd numeric(14, 2);

-- Sin llave foránea a propósito: una segunda relación deals↔quotes/sales_orders vuelve ambigua la lectura
-- «cotización con su deal» en las pantallas del ERP. Si el documento se borra, el valor se recalcula.
alter table public.deals drop constraint if exists deals_value_quote_id_fkey;
alter table public.deals drop constraint if exists deals_value_order_id_fkey;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'deals_value_source_check') then
    alter table public.deals add constraint deals_value_source_check
      check (value_source in ('manual', 'cotizacion', 'pedido'));
  end if;
end $$;

comment on column public.deals.value_source is 'De dónde sale el valor: manual (estimación), cotizacion (última enviada) o pedido.';
comment on column public.deals.value_ref is 'Documento del que sale el valor, para mostrar (p. ej. «Cotización 9004-2», «Pedido 9004»).';
comment on column public.deals.value_currency is 'Moneda del documento. En USD, value_usd es el monto y value_mxn su conversión.';
comment on column public.deals.value_fx_rate is 'Tipo de cambio usado para value_mxn cuando el documento es en USD (DOF; congelado al confirmar el pedido).';
comment on column public.deals.value_fx_date is 'Fecha del tipo de cambio usado.';
comment on column public.deals.value_estimate_mxn is 'Estimación de la vendedora (MXN). Se recupera si se caen las cotizaciones y pedidos.';
comment on column public.deals.value_estimate_usd is 'Estimación de la vendedora (USD).';

-- «SPS (MXN S/IVA)» (sps_mxn) es la columna de valor que usa el equipo en el tablero; value_mxn es la que
-- suman Inicio y el Tablero. Se mantienen iguales siempre: si se escribe una, se copia a la otra.
-- Candado: con valor de un documento, nadie lo cambia a mano (lo valida la base, no solo la pantalla).
-- Los campos de origen solo los escribe el sistema. Mientras es estimación, se guarda una copia.
create or replace function private.crm_deal_value_guard()
returns trigger language plpgsql set search_path = '' as $$
declare v_auto boolean := coalesce(current_setting('maya.crm_auto', true), '') = 'on';
begin
  if v_auto then return new; end if;   -- el cálculo del ERP escribe ambas columnas
  -- Espejo SPS ↔ valor en pesos.
  if tg_op = 'INSERT' then
    if new.value_mxn is null and new.sps_mxn is not null then new.value_mxn := new.sps_mxn;
    elsif new.sps_mxn is null and new.value_mxn is not null then new.sps_mxn := new.value_mxn;
    end if;
  elsif new.sps_mxn is distinct from old.sps_mxn and new.value_mxn is not distinct from old.value_mxn then
    new.value_mxn := new.sps_mxn;
  elsif new.value_mxn is distinct from old.value_mxn and new.sps_mxn is not distinct from old.sps_mxn then
    new.sps_mxn := new.value_mxn;
  end if;
  if auth.uid() is null then return new; end if;
  if tg_op = 'INSERT' then
    new.value_source := 'manual';
    new.value_ref := null; new.value_quote_id := null; new.value_order_id := null;
    new.value_currency := null; new.value_fx_rate := null; new.value_fx_date := null;
    new.value_estimate_mxn := new.value_mxn;
    new.value_estimate_usd := new.value_usd;
    return new;
  end if;
  new.value_source := old.value_source;
  new.value_ref := old.value_ref;
  new.value_currency := old.value_currency;
  new.value_fx_rate := old.value_fx_rate;
  new.value_fx_date := old.value_fx_date;
  if old.value_source <> 'manual' then
    if new.value_mxn is distinct from old.value_mxn or new.value_usd is distinct from old.value_usd
       or new.sps_mxn is distinct from old.sps_mxn then
      raise exception 'El valor viene de %: para cambiarlo, modifica ese documento.',
        coalesce(old.value_ref, 'una cotización o pedido') using errcode = '42501';
    end if;
    new.value_estimate_mxn := old.value_estimate_mxn;
    new.value_estimate_usd := old.value_estimate_usd;
  else
    new.value_estimate_mxn := new.value_mxn;
    new.value_estimate_usd := new.value_usd;
  end if;
  return new;
end $$;

drop trigger if exists deals_value_guard on public.deals;
create trigger deals_value_guard
  before insert or update on public.deals
  for each row execute function private.crm_deal_value_guard();

-- Una sola vez: deals con estimación en una sola de las dos columnas quedan iguales.
update public.deals set value_mxn = sps_mxn
where value_source = 'manual' and sps_mxn is not null and value_mxn is null;
update public.deals set sps_mxn = value_mxn
where value_source = 'manual' and value_mxn is not null and sps_mxn is null;
