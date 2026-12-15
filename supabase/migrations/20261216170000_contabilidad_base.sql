-- Contabilidad · base (16 dic 2026, plan de Marco): catálogo de cuentas, reglas de póliza, pólizas, periodos y cierre.
-- Cada movimiento de la operación generará su póliza con una regla fija (el motor se conecta a cada movimiento en
-- el siguiente bloque). Las pólizas no se editan ni se borran: se corrigen con su póliza inversa. Un mes cerrado no
-- acepta movimientos. CONTPAQi sigue como contabilidad oficial; MAYA Systems exporta y se compara cada mes.
-- El catálogo real (de SPS) y el borrador de reglas se cargan aparte con un SQL que no va al repositorio.

-- 1) Permisos
insert into public.permissions (code, description) values
  ('finance.accounting.read', 'Ver pólizas, catálogo de cuentas, reglas y periodos'),
  ('finance.accounting.manage', 'Cambiar catálogo y reglas de póliza, pólizas manuales y reversas'),
  ('finance.accounting.close', 'Cerrar un mes contable'),
  ('finance.accounting.reopen', 'Reabrir un mes contable cerrado')
on conflict (code) do nothing;

insert into public.role_permissions (role_id, permission_code)
select r.id, p.code
  from public.roles r
  join (values
    ('direccion', 'finance.accounting.read'), ('direccion', 'finance.accounting.reopen'),
    ('finanzas', 'finance.accounting.read'), ('finanzas', 'finance.accounting.manage'),
    ('contador', 'finance.accounting.read'), ('contador', 'finance.accounting.manage'), ('contador', 'finance.accounting.close'),
    ('admin_sistema', 'finance.accounting.read'), ('admin_sistema', 'finance.accounting.manage'),
    ('admin_sistema', 'finance.accounting.close'), ('admin_sistema', 'finance.accounting.reopen')
  ) as p(role, code) on p.role = r.code
on conflict do nothing;

-- Serie de folios de póliza
insert into public.document_series (doc_type, name, prefix, next_number, padding, is_active)
values ('poliza', 'Póliza contable', 'D', 1, 6, true)
on conflict (doc_type) do nothing;

-- 2) Catálogo de cuentas
create table if not exists public.acc_accounts (
  code text primary key check (code ~ '^[0-9][0-9A-Za-z. -]{1,24}$'),
  name text not null check (char_length(name) between 2 and 160),
  parent_code text references public.acc_accounts (code) on update cascade on delete restrict,
  class text not null check (class in ('activo', 'pasivo', 'capital', 'ingreso', 'costo', 'gasto')),
  nature text not null check (nature in ('deudora', 'acreedora')),
  currency_code text not null default 'MXN' check (currency_code in ('MXN', 'USD', 'EUR')),
  sat_code text check (sat_code is null or sat_code ~ '^[0-9]{3}(\.[0-9]{2})?$'),
  link_kind text not null default 'ninguno' check (link_kind in ('ninguno', 'banco', 'cliente', 'proveedor', 'placa', 'pedido', 'sipl')),
  accepts_entries boolean not null default true,
  is_active boolean not null default true,
  source text not null default 'app' check (source in ('app', 'sps')),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid() references auth.users (id) on delete set null,
  constraint acc_accounts_not_own_parent check (parent_code is distinct from code)
);
comment on table public.acc_accounts is 'Catálogo de cuentas (arranca con el de SPS). Solo las cuentas que aceptan movimientos van en pólizas.';
create index if not exists acc_accounts_parent_idx on public.acc_accounts (parent_code);

-- 3) Ajustes (modo estricto: un movimiento sin regla se detiene en lugar de quedar pendiente)
create table if not exists public.acc_settings (
  id boolean primary key default true check (id),
  strict_mode boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid() references auth.users (id) on delete set null
);
insert into public.acc_settings (id) values (true) on conflict do nothing;

-- 4) Reglas de póliza
create table if not exists public.acc_rules (
  code text primary key check (code ~ '^[A-Z][0-9]{1,2}$'),
  grp text not null check (grp in ('ventas', 'compras', 'inventario', 'bancos')),
  name text not null,
  trigger_text text not null default '',
  date_basis text not null default 'evento' check (date_basis in ('evento', 'cfdi', 'deposito')),
  status text not null default 'sin_regla' check (status in ('sin_regla', 'por_validar', 'validada')),
  notes text not null default '' check (char_length(notes) <= 2000),
  position integer not null default 0,
  validated_at timestamptz,
  validated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid() references auth.users (id) on delete set null
);
comment on table public.acc_rules is 'Qué cuentas se cargan y abonan en cada movimiento. Las configura y valida el contador.';

create table if not exists public.acc_rule_lines (
  id uuid primary key default gen_random_uuid(),
  rule_code text not null references public.acc_rules (code) on delete cascade,
  position integer not null default 0,
  side text not null check (side in ('cargo', 'abono')),
  account_code text not null references public.acc_accounts (code) on update cascade,
  account_code_usd text references public.acc_accounts (code) on update cascade,
  amount_key text not null check (amount_key in ('total', 'base', 'iva', 'descuento', 'costo', 'gastos', 'base_aplicada', 'iva_aplicado',
                                                 'total_aplicado', 'utilidad_cambiaria', 'perdida_cambiaria')),
  aux_kind text not null default 'ninguno' check (aux_kind in ('ninguno', 'cliente', 'proveedor', 'pedido', 'placa', 'banco', 'sipl'))
);
create index if not exists acc_rule_lines_rule_idx on public.acc_rule_lines (rule_code, position);

insert into public.acc_rules (code, grp, name, trigger_text, date_basis, position) values
  ('V1', 'ventas', 'Cobro del anticipo', 'Al registrar el anticipo del pedido (CFDI de anticipo).', 'deposito', 1),
  ('V2', 'ventas', 'Factura de entrega', 'Al registrar el CFDI de una entrega parcial.', 'cfdi', 2),
  ('V3', 'ventas', 'Aplicación del anticipo', 'Con la factura de cada entrega: % cobrado ÷ valor del pedido, sin pasar del disponible.', 'cfdi', 3),
  ('V4', 'ventas', 'Cobro del saldo de la entrega', 'Al registrar el pago del saldo antes de cargar.', 'deposito', 4),
  ('V5', 'ventas', 'Carga liberada', 'Al confirmar la salida física de las placas.', 'evento', 5),
  ('V7', 'ventas', 'Anticipo sobrante', 'Al cerrar el pedido con anticipo sin aplicar (devolución o traspaso).', 'evento', 7),
  ('C1', 'compras', 'Anticipo a proveedor', 'Al pagar un anticipo ligado a una OC.', 'deposito', 11),
  ('C2', 'compras', 'Factura del proveedor (SIPL)', 'Al capturar la SIPL antes de recibir.', 'cfdi', 12),
  ('C3', 'compras', 'Aplicación del anticipo a proveedor', 'Al registrar la factura del proveedor con anticipo.', 'cfdi', 13),
  ('C4', 'compras', 'Gasto de importación', 'Al capturar una factura de flete, aduana o seguro ligada a la SIPL.', 'cfdi', 14),
  ('C5', 'compras', 'Recepción del contenedor', 'Al terminar la recepción guiada.', 'evento', 15),
  ('C6', 'compras', 'Faltantes y dañadas', 'Al registrar faltantes o placas dañadas en la recepción.', 'evento', 16),
  ('C7', 'compras', 'Pago a proveedor', 'Al registrar el pago de una factura del proveedor.', 'deposito', 17),
  ('I1', 'inventario', 'Baja de inventario', 'Al aprobar un ajuste de baja.', 'evento', 21),
  ('I2', 'inventario', 'Alta por conteo', 'Al aprobar un sobrante del conteo físico.', 'evento', 22),
  ('B1', 'bancos', 'Traspaso entre cuentas', 'Al registrar un traspaso.', 'deposito', 31),
  ('B2', 'bancos', 'Comisión bancaria', 'Al conciliar el estado de cuenta.', 'deposito', 32),
  ('B3', 'bancos', 'Valuación cambiaria', 'Al cierre de mes, por cada cuenta en moneda extranjera.', 'evento', 33)
on conflict (code) do nothing;

-- 5) Periodos
create table if not exists public.acc_periods (
  period date primary key check (extract(day from period) = 1),
  status text not null default 'abierto' check (status in ('abierto', 'cerrado')),
  closed_at timestamptz,
  closed_by uuid references auth.users (id) on delete set null,
  reopened_at timestamptz,
  reopened_by uuid references auth.users (id) on delete set null,
  reopen_reason text
);

-- 6) Pólizas
create table if not exists public.acc_entries (
  id uuid primary key default gen_random_uuid(),
  folio text not null unique,
  entry_date date not null,
  period date not null,
  origin text not null check (origin in ('regla', 'manual', 'reversa')),
  rule_code text references public.acc_rules (code),
  source_type text check (source_type ~ '^[a-z_]{2,40}$'),
  source_id uuid,
  source_label text,
  memo text not null default '' check (char_length(memo) <= 1000),
  cfdi_uuid text check (cfdi_uuid is null or cfdi_uuid ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  reverses_id uuid references public.acc_entries (id),
  reversed_by_id uuid references public.acc_entries (id),
  total numeric(18, 2) not null default 0,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid() references auth.users (id) on delete set null
);
create index if not exists acc_entries_period_idx on public.acc_entries (period, entry_date desc);
create index if not exists acc_entries_source_idx on public.acc_entries (source_type, source_id);
comment on table public.acc_entries is 'Pólizas. No se editan ni se borran: una corrección es su póliza inversa (reverses_id).';

create table if not exists public.acc_entry_lines (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null references public.acc_entries (id) on delete restrict,
  position integer not null default 0,
  account_code text not null references public.acc_accounts (code) on update cascade,
  aux_kind text not null default 'ninguno',
  aux_id uuid,
  aux_label text,
  debit numeric(18, 2) not null default 0 check (debit >= 0),
  credit numeric(18, 2) not null default 0 check (credit >= 0),
  currency_code text not null default 'MXN' check (currency_code in ('MXN', 'USD', 'EUR')),
  fx_rate numeric(14, 6) not null default 1 check (fx_rate > 0),
  amount_fx numeric(18, 2),
  memo text,
  constraint acc_entry_lines_one_side check ((debit > 0) <> (credit > 0))
);
create index if not exists acc_entry_lines_entry_idx on public.acc_entry_lines (entry_id, position);
create index if not exists acc_entry_lines_account_idx on public.acc_entry_lines (account_code);

-- Movimientos que no pudieron generar póliza (regla sin validar o sin cuentas): se resuelven antes de cerrar el mes.
create table if not exists public.acc_pending (
  id uuid primary key default gen_random_uuid(),
  rule_code text references public.acc_rules (code),
  source_type text,
  source_id uuid,
  source_label text,
  event_date date not null,
  reason text not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_entry_id uuid references public.acc_entries (id)
);
create index if not exists acc_pending_open_idx on public.acc_pending (event_date) where resolved_at is null;

-- 7) Reglas que no se rompen
-- Partida doble: al terminar la transacción cada póliza cuadra y no está vacía.
create or replace function private.acc_check_balance()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_d numeric; v_c numeric; v_n integer;
begin
  select coalesce(sum(debit), 0), coalesce(sum(credit), 0), count(*) into v_d, v_c, v_n
    from public.acc_entry_lines where entry_id = new.id;
  if v_n < 2 or v_d <> v_c or v_d = 0 then
    raise exception 'La póliza % no cuadra (cargos %, abonos %)', new.folio, v_d, v_c using errcode = '23514';
  end if;
  return null;
end $$;
drop trigger if exists acc_entries_balance on public.acc_entries;
create constraint trigger acc_entries_balance after insert on public.acc_entries
  deferrable initially deferred for each row execute function private.acc_check_balance();

-- Periodo cerrado: no acepta pólizas con su fecha.
create or replace function private.acc_entries_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Las pólizas no se borran: haz su póliza inversa' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' then
    -- Solo se permite ligar la póliza que la revierte.
    if (to_jsonb(new) - 'reversed_by_id') <> (to_jsonb(old) - 'reversed_by_id') or old.reversed_by_id is not null then
      raise exception 'Las pólizas no se editan: haz su póliza inversa' using errcode = '42501';
    end if;
    return new;
  end if;
  new.period := date_trunc('month', new.entry_date)::date;
  if exists (select 1 from public.acc_periods p where p.period = new.period and p.status = 'cerrado') then
    raise exception 'El mes % está cerrado', to_char(new.period, 'MM/YYYY') using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists acc_entries_guard on public.acc_entries;
create trigger acc_entries_guard before insert or update or delete on public.acc_entries
  for each row execute function private.acc_entries_guard();

create or replace function private.acc_lines_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op <> 'INSERT' then
    raise exception 'Los renglones de una póliza no se cambian: haz su póliza inversa' using errcode = '42501';
  end if;
  if not exists (select 1 from public.acc_accounts a where a.code = new.account_code and a.accepts_entries and a.is_active) then
    raise exception 'La cuenta % no acepta movimientos', new.account_code using errcode = '22023';
  end if;
  return new;
end $$;
drop trigger if exists acc_lines_guard on public.acc_entry_lines;
create trigger acc_lines_guard before insert or update or delete on public.acc_entry_lines
  for each row execute function private.acc_lines_guard();

-- 8) Seguridad: solo lectura directa; todo cambio pasa por funciones con permiso.
do $$ declare t text; begin
  foreach t in array array['acc_accounts', 'acc_settings', 'acc_rules', 'acc_rule_lines', 'acc_periods', 'acc_entries', 'acc_entry_lines', 'acc_pending'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_read', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select private.has_permission(''finance.accounting.read'')))', t || '_read', t);
    execute format('revoke insert, update, delete on public.%I from anon, authenticated', t);
  end loop;
end $$;

do $$ declare t text; begin
  foreach t in array array['acc_accounts', 'acc_settings', 'acc_rules', 'acc_rule_lines', 'acc_periods'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_audit', t);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function private.audit_row()', t || '_audit', t);
  end loop;
end $$;

-- Tiempo real (§11)
create or replace function private.acc_broadcast()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  begin
    perform realtime.broadcast_changes('erp:accounting:all', tg_op, tg_op, tg_table_name, tg_table_schema, new, old);
  exception when others then null;
  end;
  return null;
end $$;
do $$ declare t text; begin
  foreach t in array array['acc_accounts', 'acc_settings', 'acc_rules', 'acc_rule_lines', 'acc_periods', 'acc_entries', 'acc_pending'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_realtime', t);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function private.acc_broadcast()', t || '_realtime', t);
  end loop;
end $$;
drop policy if exists maya_realtime_accounting_read on realtime.messages;
create policy maya_realtime_accounting_read on realtime.messages for select to authenticated
  using (extension = 'broadcast' and (select realtime.topic()) = 'erp:accounting:all' and (select private.has_permission('finance.accounting.read')));

-- 9) Funciones
create or replace function private.acc_need(p_perm text)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.has_permission(p_perm) then
    raise exception 'Sin permiso de contabilidad' using errcode = '42501';
  end if;
end $$;

-- Alta o cambio de una cuenta
create or replace function public.acc_account_save(p jsonb, p_is_new boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_code text := btrim(p ->> 'code');
begin
  perform private.acc_need('finance.accounting.manage');
  if p_is_new then
    insert into public.acc_accounts (code, name, parent_code, class, nature, currency_code, sat_code, link_kind, accepts_entries, is_active)
    values (v_code, btrim(p ->> 'name'), nullif(p ->> 'parent_code', ''), p ->> 'class', p ->> 'nature', coalesce(p ->> 'currency_code', 'MXN'),
            nullif(btrim(coalesce(p ->> 'sat_code', '')), ''), coalesce(p ->> 'link_kind', 'ninguno'),
            coalesce((p ->> 'accepts_entries')::boolean, true), coalesce((p ->> 'is_active')::boolean, true));
  else
    update public.acc_accounts set
      name = btrim(p ->> 'name'), parent_code = nullif(p ->> 'parent_code', ''), class = p ->> 'class', nature = p ->> 'nature',
      currency_code = coalesce(p ->> 'currency_code', 'MXN'), sat_code = nullif(btrim(coalesce(p ->> 'sat_code', '')), ''),
      link_kind = coalesce(p ->> 'link_kind', 'ninguno'), accepts_entries = coalesce((p ->> 'accepts_entries')::boolean, true),
      is_active = coalesce((p ->> 'is_active')::boolean, true), updated_at = now(), updated_by = auth.uid()
    where code = v_code;
    if not found then raise exception 'Cuenta no encontrada' using errcode = 'P0002'; end if;
  end if;
  if (p ->> 'parent_code') is not null and exists (
      with recursive up as (
        select a.parent_code from public.acc_accounts a where a.code = v_code
        union all select a.parent_code from public.acc_accounts a join up on a.code = up.parent_code)
      select 1 from up where parent_code = v_code) then
    raise exception 'Una cuenta no puede quedar debajo de sí misma' using errcode = '22023';
  end if;
end $$;

-- Guardar los renglones de una regla (queda «Por validar»)
create or replace function public.acc_rule_save(p_code text, p_lines jsonb, p_notes text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_n integer;
begin
  perform private.acc_need('finance.accounting.manage');
  if not exists (select 1 from public.acc_rules where code = p_code) then raise exception 'Regla no encontrada' using errcode = 'P0002'; end if;
  if jsonb_typeof(coalesce(p_lines, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_lines, '[]'::jsonb)) > 20 then
    raise exception 'Renglones no válidos' using errcode = '22023';
  end if;
  delete from public.acc_rule_lines where rule_code = p_code;
  insert into public.acc_rule_lines (rule_code, position, side, account_code, account_code_usd, amount_key, aux_kind)
  select p_code, (x.o)::int, x.l ->> 'side', x.l ->> 'account_code', nullif(x.l ->> 'account_code_usd', ''), x.l ->> 'amount_key',
         coalesce(x.l ->> 'aux_kind', 'ninguno')
    from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) with ordinality as x(l, o);
  get diagnostics v_n = row_count;
  if exists (select 1 from public.acc_rule_lines rl join public.acc_accounts a on a.code in (rl.account_code, rl.account_code_usd)
              where rl.rule_code = p_code and not (a.accepts_entries and a.is_active)) then
    raise exception 'Hay una cuenta que no acepta movimientos' using errcode = '22023';
  end if;
  if v_n > 0 and (not exists (select 1 from public.acc_rule_lines where rule_code = p_code and side = 'cargo')
              or not exists (select 1 from public.acc_rule_lines where rule_code = p_code and side = 'abono')) then
    raise exception 'La regla necesita al menos un cargo y un abono' using errcode = '22023';
  end if;
  update public.acc_rules set
    status = case when v_n = 0 then 'sin_regla' else 'por_validar' end,
    notes = left(coalesce(p_notes, notes), 2000), validated_at = null, validated_by = null,
    updated_at = now(), updated_by = auth.uid()
  where code = p_code;
end $$;

-- El contador marca una regla como validada (o la regresa a «Por validar»)
create or replace function public.acc_rule_validate(p_code text, p_ok boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.acc_need('finance.accounting.manage');
  update public.acc_rules set
    status = case when p_ok then 'validada' else 'por_validar' end,
    validated_at = case when p_ok then now() end, validated_by = case when p_ok then auth.uid() end,
    updated_at = now(), updated_by = auth.uid()
  where code = p_code and status <> 'sin_regla';
  if not found then raise exception 'La regla no tiene renglones' using errcode = '22023'; end if;
end $$;

create or replace function public.acc_set_strict(p_on boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.acc_need('finance.accounting.manage');
  if p_on and exists (select 1 from public.acc_rules where status <> 'validada') then
    raise exception 'Primero valida todas las reglas' using errcode = '22023';
  end if;
  update public.acc_settings set strict_mode = coalesce(p_on, false), updated_at = now(), updated_by = auth.uid();
end $$;

-- Inserta una póliza con sus renglones (uso interno). p_lines: [{account_code, debit, credit, aux_kind, aux_id, aux_label, currency_code, fx_rate, amount_fx, memo}]
create or replace function private.acc_insert_entry(p_date date, p_origin text, p_rule text, p_source_type text, p_source_id uuid,
                                                    p_source_label text, p_memo text, p_cfdi text, p_reverses uuid, p_lines jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_folio text := private.next_folio('poliza');
begin
  insert into public.acc_entries (folio, entry_date, period, origin, rule_code, source_type, source_id, source_label, memo, cfdi_uuid, reverses_id, total)
  values (v_folio, p_date, date_trunc('month', p_date)::date, p_origin, p_rule, p_source_type, p_source_id, p_source_label,
          coalesce(p_memo, ''), p_cfdi, p_reverses,
          (select coalesce(sum(round(coalesce((l ->> 'debit')::numeric, 0), 2)), 0) from jsonb_array_elements(p_lines) l))
  returning id into v_id;
  insert into public.acc_entry_lines (entry_id, position, account_code, aux_kind, aux_id, aux_label, debit, credit, currency_code, fx_rate, amount_fx, memo)
  select v_id, x.o::int, x.l ->> 'account_code', coalesce(x.l ->> 'aux_kind', 'ninguno'), nullif(x.l ->> 'aux_id', '')::uuid, x.l ->> 'aux_label',
         round(coalesce((x.l ->> 'debit')::numeric, 0), 2), round(coalesce((x.l ->> 'credit')::numeric, 0), 2),
         coalesce(x.l ->> 'currency_code', 'MXN'), coalesce((x.l ->> 'fx_rate')::numeric, 1), (x.l ->> 'amount_fx')::numeric, x.l ->> 'memo'
    from jsonb_array_elements(p_lines) with ordinality as x(l, o);
  return v_id;
end $$;
revoke all on function private.acc_insert_entry(date, text, text, text, uuid, text, text, text, uuid, jsonb) from public, anon, authenticated;

-- Motor: arma la póliza de una regla con los importes del movimiento (en la moneda del documento).
-- p_amounts: {total, base, iva, ...}; p_aux: {cliente: {id, label, account?}, pedido: {...}, banco: {...}, ...}.
-- Sin regla validada: en modo estricto detiene el movimiento; si no, lo deja en «pendientes de póliza».
create or replace function private.acc_post(p_rule text, p_date date, p_source_type text, p_source_id uuid, p_source_label text,
                                            p_amounts jsonb, p_aux jsonb, p_currency text default 'MXN', p_fx numeric default 1,
                                            p_cfdi text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare r public.acc_rules; v_lines jsonb; v_strict boolean; v_fx numeric := case when coalesce(p_currency, 'MXN') = 'MXN' then 1 else coalesce(p_fx, 0) end;
begin
  select * into r from public.acc_rules where code = p_rule;
  select strict_mode into v_strict from public.acc_settings;
  if r.code is null or r.status <> 'validada' or v_fx <= 0 then
    if coalesce(v_strict, false) then
      raise exception 'Falta la regla de póliza % (o el tipo de cambio)', p_rule using errcode = '22023';
    end if;
    insert into public.acc_pending (rule_code, source_type, source_id, source_label, event_date, reason, payload)
    values (r.code, p_source_type, p_source_id, p_source_label, p_date,
            case when r.code is null then 'Regla inexistente' when v_fx <= 0 then 'Sin tipo de cambio' when r.status = 'sin_regla' then 'Regla sin cuentas' else 'Regla por validar' end,
            jsonb_build_object('amounts', p_amounts, 'aux', p_aux, 'currency', p_currency, 'fx', p_fx, 'cfdi', p_cfdi));
    return null;
  end if;
  select jsonb_agg(jsonb_build_object(
           -- La cuenta del auxiliar manda si viene (p. ej. la cuenta contable del banco o la subcuenta del proveedor).
           'account_code', coalesce(nullif(p_aux -> rl.aux_kind ->> 'account', ''),
                                    case when coalesce(p_currency, 'MXN') <> 'MXN' and rl.account_code_usd is not null then rl.account_code_usd else rl.account_code end),
           'debit', case when rl.side = 'cargo' then round(amt * v_fx, 2) else 0 end,
           'credit', case when rl.side = 'abono' then round(amt * v_fx, 2) else 0 end,
           'aux_kind', rl.aux_kind, 'aux_id', p_aux -> rl.aux_kind ->> 'id', 'aux_label', p_aux -> rl.aux_kind ->> 'label',
           'currency_code', coalesce(p_currency, 'MXN'), 'fx_rate', v_fx, 'amount_fx', case when coalesce(p_currency, 'MXN') <> 'MXN' then amt end)
         order by rl.position)
    into v_lines
    from public.acc_rule_lines rl
    cross join lateral (select coalesce((p_amounts ->> rl.amount_key)::numeric, 0) as amt) a
   where rl.rule_code = p_rule and a.amt > 0;
  if v_lines is null then return null; end if; -- nada que registrar (importes en cero)
  return private.acc_insert_entry(p_date, 'regla', p_rule, p_source_type, p_source_id, p_source_label, r.name, p_cfdi, null, v_lines);
end $$;
revoke all on function private.acc_post(text, date, text, uuid, text, jsonb, jsonb, text, numeric, text) from public, anon, authenticated;

-- Póliza manual: solo para lo que no viene de la operación, con comentario.
create or replace function public.acc_entry_manual(p_date date, p_memo text, p_lines jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
begin
  perform private.acc_need('finance.accounting.manage');
  if char_length(btrim(coalesce(p_memo, ''))) < 10 then
    raise exception 'Escribe por qué se hace la póliza (mínimo 10 caracteres)' using errcode = '22023';
  end if;
  if p_date is null or p_date > current_date + 31 then raise exception 'Fecha no válida' using errcode = '22023'; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) not between 2 and 40 then
    raise exception 'La póliza necesita entre 2 y 40 renglones' using errcode = '22023';
  end if;
  return private.acc_insert_entry(p_date, 'manual', null, null, null, null, btrim(p_memo), null, null, p_lines);
end $$;

-- Póliza inversa: mismos renglones con cargo y abono cambiados, ligada a la original.
create or replace function public.acc_entry_reverse(p_id uuid, p_reason text, p_date date default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare e public.acc_entries; v_new uuid; v_lines jsonb;
begin
  perform private.acc_need('finance.accounting.manage');
  if char_length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'Escribe el motivo de la reversa' using errcode = '22023'; end if;
  select * into e from public.acc_entries where id = p_id for update;
  if not found then raise exception 'Póliza no encontrada' using errcode = 'P0002'; end if;
  if e.reversed_by_id is not null then raise exception 'Esta póliza ya tiene su reversa' using errcode = '22023'; end if;
  if e.origin = 'reversa' then raise exception 'Una reversa no se revierte: haz una póliza nueva' using errcode = '22023'; end if;
  select jsonb_agg(jsonb_build_object('account_code', account_code, 'debit', credit, 'credit', debit, 'aux_kind', aux_kind, 'aux_id', aux_id,
                   'aux_label', aux_label, 'currency_code', currency_code, 'fx_rate', fx_rate, 'amount_fx', amount_fx, 'memo', memo) order by position)
    into v_lines from public.acc_entry_lines where entry_id = p_id;
  v_new := private.acc_insert_entry(coalesce(p_date, current_date), 'reversa', e.rule_code, e.source_type, e.source_id, e.source_label,
                                    'Reversa de ' || e.folio || ': ' || btrim(p_reason), e.cfdi_uuid, e.id, v_lines);
  update public.acc_entries set reversed_by_id = v_new where id = e.id;
  return v_new;
end $$;

-- Cerrar y reabrir un mes
create or replace function public.acc_period_close(p_period date)
returns void language plpgsql security definer set search_path = '' as $$
declare v_p date := date_trunc('month', p_period)::date; v_n integer;
begin
  perform private.acc_need('finance.accounting.close');
  if v_p >= date_trunc('month', current_date)::date then raise exception 'Solo se cierran meses que ya terminaron' using errcode = '22023'; end if;
  select count(*) into v_n from public.acc_pending where resolved_at is null and date_trunc('month', event_date)::date = v_p;
  if v_n > 0 then raise exception 'Hay % movimientos sin póliza en ese mes', v_n using errcode = '22023'; end if;
  insert into public.acc_periods (period, status, closed_at, closed_by) values (v_p, 'cerrado', now(), auth.uid())
  on conflict (period) do update set status = 'cerrado', closed_at = now(), closed_by = auth.uid();
end $$;

create or replace function public.acc_period_reopen(p_period date, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.acc_need('finance.accounting.reopen');
  if char_length(btrim(coalesce(p_reason, ''))) < 10 then raise exception 'Escribe el motivo (mínimo 10 caracteres)' using errcode = '22023'; end if;
  update public.acc_periods set status = 'abierto', reopened_at = now(), reopened_by = auth.uid(), reopen_reason = btrim(p_reason)
   where period = date_trunc('month', p_period)::date and status = 'cerrado';
  if not found then raise exception 'Ese mes no está cerrado' using errcode = '22023'; end if;
end $$;

do $$ declare f text; begin
  foreach f in array array['acc_account_save(jsonb, boolean)', 'acc_rule_save(text, jsonb, text)', 'acc_rule_validate(text, boolean)',
                           'acc_set_strict(boolean)', 'acc_entry_manual(date, text, jsonb)', 'acc_entry_reverse(uuid, text, date)',
                           'acc_period_close(date)', 'acc_period_reopen(date, text)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- Comprobación (debe dar 4 renglones con «ok»):
select 'permisos' as que, case when (select count(*) from public.permissions where code like 'finance.accounting.%') = 4 then 'ok' end as estado
union all select 'reglas', case when (select count(*) from public.acc_rules) = 18 then 'ok' end
union all select 'folios', case when exists (select 1 from public.document_series where doc_type = 'poliza') then 'ok' end
union all select 'cuadre', case when exists (select 1 from pg_trigger where tgname = 'acc_entries_balance') then 'ok' end;

-- Reversa (solo si no hay pólizas reales):
-- drop table if exists public.acc_pending, public.acc_entry_lines, public.acc_entries, public.acc_periods, public.acc_rule_lines,
--   public.acc_rules, public.acc_settings, public.acc_accounts cascade;
-- drop policy if exists maya_realtime_accounting_read on realtime.messages;
-- delete from public.role_permissions where permission_code like 'finance.accounting.%'; delete from public.permissions where code like 'finance.accounting.%';
-- delete from public.document_series where doc_type = 'poliza';
