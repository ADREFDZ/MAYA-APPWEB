-- =============================================================================
-- Paso 2 de la integración CRM ↔ ERP: Deal → Cotización (3 dic 2026, ADR-058)
-- Migración del ERP: solo agrega disparadores y funciones sobre tablas del ERP (quotes, sales_orders,
-- sales_settings). De las tablas del CRM (deals, leads, accounts) solo LEE.
--
-- 1. Vencimiento por omisión: 15 días (sales_settings.quote_valid_days; editable en cada cotización).
-- 2. La cotización nueva toma del deal el tipo de proyecto y, si la cuenta no tiene segmento,
--    el tipo de cliente del lead.
-- 3. Cliente provisional («Público en general», accounts.is_generic): se puede cotizar,
--    pero no se puede crear un pedido a su nombre.
-- 4. Al aceptar una versión, las demás versiones abiertas del deal quedan «reemplazada».
-- 5. erp_deal_quotes_sync_account: al cambiar la cuenta del deal, sus cotizaciones abiertas la toman.
-- Seguro de correr dos veces.
-- =============================================================================

-- 1. Estado «reemplazada» y vencimiento por omisión
alter table public.quotes drop constraint if exists quotes_status_check;
alter table public.quotes add constraint quotes_status_check
  check (status = any (array['borrador', 'por_aprobar', 'aprobada', 'enviada', 'aceptada', 'rechazada', 'cancelada', 'reemplazada']));

update public.sales_settings set quote_valid_days = 15 where quote_valid_days is null;

-- 2. Datos que la cotización toma del deal (corre después de quotes_customer_defaults: orden alfabético)
create or replace function private.erp_quote_deal_defaults()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deal_type text;
  v_client_type text;
begin
  select d.project_type, l.client_type into v_deal_type, v_client_type
  from public.deals d left join public.leads l on l.id = d.lead_id
  where d.id = new.deal_id;

  -- Una copia conserva lo que eligió el vendedor; una cotización nueva toma el tipo del deal.
  if new.copied_from is null and v_deal_type in ('stock', 'origen') then
    new.project_type := v_deal_type;
  end if;

  -- Segmento: primero el de la cuenta (lo pone quotes_customer_defaults); si no hay, el tipo de cliente del lead.
  if new.end_use_segment is null then
    new.end_use_segment := case v_client_type
      when 'arquitecto' then 'arquitecto'
      when 'interiorista' then 'interiorista'
      when 'desarrollador' then 'desarrollador'
      when 'cliente_final' then 'particular'
      when 'marmolero' then 'distribuidor'
      when 'comercializadora' then 'distribuidor'
      when 'otro' then 'otro'
      else null
    end;
  end if;
  return new;
end $$;

drop trigger if exists quotes_deal_defaults on public.quotes;
create trigger quotes_deal_defaults
  before insert on public.quotes
  for each row execute function private.erp_quote_deal_defaults();

-- 3. Sin pedidos a nombre del cliente provisional
create or replace function private.erp_order_requires_real_customer()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.accounts where id = new.account_id and is_generic) then
    raise exception 'El cliente es provisional (Público en general). Cambia al cliente real con sus datos fiscales antes de crear el pedido.'
      using errcode = '23514';
  end if;
  return new;
end $$;

drop trigger if exists sales_orders_real_customer on public.sales_orders;
create trigger sales_orders_real_customer
  before insert or update of account_id on public.sales_orders
  for each row execute function private.erp_order_requires_real_customer();

-- 4. Al aceptar una versión, las demás abiertas quedan «reemplazada»
create or replace function private.erp_quote_replace_siblings()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.quotes
     set status = 'reemplazada', decided_at = now(), updated_at = now()
   where deal_id = new.deal_id
     and id <> new.id
     and status in ('borrador', 'por_aprobar', 'aprobada', 'enviada');
  return null;
end $$;

drop trigger if exists quotes_replace_siblings on public.quotes;
create trigger quotes_replace_siblings
  after update of status on public.quotes
  for each row
  when (new.status = 'aceptada' and old.status is distinct from 'aceptada')
  execute function private.erp_quote_replace_siblings();

-- 5. Las cotizaciones abiertas toman la cuenta actual del deal
create or replace function public.erp_deal_quotes_sync_account(p_deal uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_account uuid;
begin
  if not private.can_update_deal(p_deal) then
    raise exception 'No puedes editar este deal.' using errcode = '42501';
  end if;
  select account_id into v_account from public.deals where id = p_deal;
  if v_account is null then return; end if;
  update public.quotes
     set account_id = v_account, updated_at = now()
   where deal_id = p_deal
     and status in ('borrador', 'por_aprobar', 'aprobada', 'enviada')
     and account_id is distinct from v_account;
end $$;

revoke all on function public.erp_deal_quotes_sync_account(uuid) from public, anon;
grant execute on function public.erp_deal_quotes_sync_account(uuid) to authenticated;
