-- =============================================================================
-- Cotización y pedido impresos como SPS (ADR-075).
--   · branches.rfc: el RFC de la razón social sale arriba de cada documento.
--   · bank_accounts: catálogo único de cuentas bancarias (Bancos). Cada cuenta lleva su cuenta contable
--     (texto, p. ej. 102.010) para el futuro motor de pólizas, y si sale en documentos impresos.
--   · sales_settings.quote_terms / order_terms: términos y condiciones editables en Configuración.
--   · quotes.print_snapshot / sales_orders.print_snapshot: al enviar o aceptar la cotización y al confirmar
--     el pedido se guarda copia de datos de MAYA, cuentas y términos de ese momento; reimprimir sale igual.
-- Los datos (RFC, cuentas y términos de SPS) se cargan aparte con el SQL que corre Adrian.
-- =============================================================================

alter table public.branches add column if not exists rfc text check (rfc is null or rfc ~ '^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}$');
comment on column public.branches.rfc is 'RFC de la razón social; sale en documentos impresos.';

create table if not exists public.bank_accounts (
  id uuid primary key default gen_random_uuid(),
  bank_name text not null check (char_length(trim(bank_name)) between 2 and 80),
  currency_code char(3) not null references public.currencies(code),
  account_number text check (char_length(account_number) <= 30),
  clabe text check (clabe is null or clabe ~ '^[0-9]{18}$'),
  ledger_account text check (char_length(ledger_account) <= 30),
  show_on_documents boolean not null default true,
  position integer not null default 0,
  notes text check (char_length(notes) <= 500),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) default auth.uid(),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);
comment on table public.bank_accounts is 'Cuentas bancarias de MAYA (Bancos). Fuente única para documentos impresos, cobros, pagos y pólizas (ADR-075).';
alter table public.bank_accounts enable row level security;
-- Lectura: cualquiera con sesión (los datos ya se imprimen en documentos al cliente). Escritura: configuración o finanzas.
drop policy if exists bank_accounts_select on public.bank_accounts;
create policy bank_accounts_select on public.bank_accounts for select to authenticated using (true);
drop policy if exists bank_accounts_write on public.bank_accounts;
create policy bank_accounts_write on public.bank_accounts for all to authenticated
  using ((select private.has_permission('erp.config.manage')) or (select private.has_permission('admin.config.manage')) or (select private.has_permission('finance.payables.manage')))
  with check ((select private.has_permission('erp.config.manage')) or (select private.has_permission('admin.config.manage')) or (select private.has_permission('finance.payables.manage')));
drop trigger if exists bank_accounts_audit on public.bank_accounts;
create trigger bank_accounts_audit after insert or update or delete on public.bank_accounts for each row execute function private.audit_row();
drop trigger if exists bank_accounts_audit_fields on public.bank_accounts;
create trigger bank_accounts_audit_fields before insert or update on public.bank_accounts for each row execute function private.set_audit_fields();
drop trigger if exists bank_accounts_realtime on public.bank_accounts;
create trigger bank_accounts_realtime after insert or update or delete on public.bank_accounts for each row execute function private.erp_broadcast_config();

alter table public.sales_settings
  add column if not exists quote_terms text check (char_length(quote_terms) <= 8000),
  add column if not exists order_terms text check (char_length(order_terms) <= 8000);

alter table public.quotes add column if not exists print_snapshot jsonb;
alter table public.sales_orders add column if not exists print_snapshot jsonb;

-- Copia de lo que sale impreso (datos de MAYA, cuentas en la moneda del documento y términos).
create or replace function private.erp_print_snapshot(p_currency text, p_terms_kind text, p_warehouse uuid default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'taken_at', now(),
    'company', (select to_jsonb(x) from (
        select b.legal_name, b.address_line1, b.address_line2, b.city, b.state, b.postal_code, b.phone, b.email, b.website, b.rfc
          from public.branches b
         where b.is_active and (p_warehouse is null or b.id = (select w.branch_id from public.warehouses w where w.id = p_warehouse))
         order by (b.kind = 'centro_distribucion') desc, b.code limit 1) x),
    'banks', coalesce((select jsonb_agg(jsonb_build_object('bank_name', a.bank_name, 'currency_code', a.currency_code,
                                         'account_number', a.account_number, 'clabe', a.clabe) order by a.position, a.bank_name)
                         from public.bank_accounts a where a.is_active and a.show_on_documents and a.currency_code = p_currency), '[]'::jsonb),
    'terms', (select case when p_terms_kind = 'pedido' then coalesce(s.order_terms, s.quote_terms) else s.quote_terms end
                from public.sales_settings s limit 1));
$$;
revoke all on function private.erp_print_snapshot(text, text, uuid) from public, anon, authenticated;

create or replace function private.quotes_print_snapshot()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.print_snapshot is null and new.status in ('enviada', 'aceptada') then
    new.print_snapshot := private.erp_print_snapshot(new.currency_code, 'cotizacion');
  end if;
  return new;
end $$;
drop trigger if exists quotes_print_snapshot on public.quotes;
create trigger quotes_print_snapshot before update of status on public.quotes for each row execute function private.quotes_print_snapshot();

create or replace function private.sales_orders_print_snapshot()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.print_snapshot is null and new.status = 'confirmado' then
    new.print_snapshot := private.erp_print_snapshot(new.currency_code, 'pedido', new.warehouse_id);
  end if;
  return new;
end $$;
drop trigger if exists sales_orders_print_snapshot on public.sales_orders;
create trigger sales_orders_print_snapshot before insert or update of status on public.sales_orders for each row execute function private.sales_orders_print_snapshot();
