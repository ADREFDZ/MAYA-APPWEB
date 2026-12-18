-- Bancos (ADR-133): saldo en libros por cuenta, movimientos propios del banco (comisiones, intereses, traspasos y
-- otros) y conciliación mensual contra el estado de cuenta en PDF (BanBajío, MONEX, ACTINVER), como «Bank
-- Reconciliation» de SPS pero con empate automático.
--
-- * Libros de una cuenta = saldo inicial de la cuenta + cobros (customer_receipts) + pagos a proveedor
--   (supplier_payments) + movimientos bancarios propios (bank_movements), todos vigentes.
-- * El estado de cuenta lo lee la app del PDF; aquí se guarda con su resumen y se vuelve a revisar que los
--   movimientos cuadren con él. Cada renglón se empata con un documento de libros:
--     - automático solo si hay UN candidato del mismo importe y lado a ±3 días (o uno solo que coincide en
--       referencia, rastreo o nombre); si hay duda queda «por revisar» con la sugerencia más cercana;
--     - lo que solo está en el banco (comisiones, intereses, IVA) se registra desde el renglón y queda empatado;
--     - lo que solo está en libros es tránsito y pasa al mes siguiente.
-- * El mes se cierra cuando todo renglón del banco está empatado y la diferencia es 0 (Finanzas).
-- * Pólizas: B2 comisión (ya existía), B1 traspaso, B4 intereses, B5 otro cargo y B6 otro abono (por validar).

-- ---------------------------------------------------------------------------
-- 1) Cuentas
-- ---------------------------------------------------------------------------
alter table public.bank_accounts add column if not exists kind text not null default 'banco';
alter table public.bank_accounts add column if not exists statement_format text;
alter table public.bank_accounts add column if not exists opening_balance numeric(14, 2);
alter table public.bank_accounts add column if not exists opening_date date;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'bank_accounts_kind_check') then
    alter table public.bank_accounts add constraint bank_accounts_kind_check check (kind in ('banco', 'inversion', 'caja'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'bank_accounts_statement_format_check') then
    alter table public.bank_accounts add constraint bank_accounts_statement_format_check check (statement_format is null or statement_format in ('banbajio', 'monex', 'actinver'));
  end if;
end $$;
comment on column public.bank_accounts.kind is 'banco: se concilia renglón por renglón; inversion: solo saldo de cierre; caja: efectivo.';
comment on column public.bank_accounts.opening_balance is 'Saldo en libros al arranque (opening_date). Lo pone la primera conciliación con el saldo inicial del banco.';

create or replace function private.bank_can_read()
returns boolean language sql stable security definer set search_path = '' as $$
  select (select private.has_permission('finance.read')) or (select private.has_permission('finance.payables.manage'))
      or (select private.has_permission('finance.receivables.manage'));
$$;
create or replace function private.bank_can_manage()
returns boolean language sql stable security definer set search_path = '' as $$
  select (select private.has_permission('finance.payables.manage')) or (select private.has_permission('finance.receivables.manage'));
$$;
revoke all on function private.bank_can_read(), private.bank_can_manage() from public, anon;
grant execute on function private.bank_can_read(), private.bank_can_manage() to authenticated;

-- ---------------------------------------------------------------------------
-- 2) Movimientos propios del banco
-- ---------------------------------------------------------------------------
insert into public.document_series (doc_type, name, prefix, next_number, padding, is_active)
values ('movimiento_banco', 'Movimiento bancario', 'BAN', 1, 6, true)
on conflict (doc_type) do nothing;

create table if not exists public.bank_movements (
  id uuid primary key default gen_random_uuid(),
  folio text not null unique,
  bank_account_id uuid not null references public.bank_accounts (id),
  moved_on date not null,
  kind text not null check (kind in ('comision', 'iva_comision', 'interes', 'traspaso', 'otro')),
  direction text not null check (direction in ('abono', 'cargo')),
  amount numeric(14, 2) not null check (amount > 0),
  description text not null check (char_length(description) between 2 and 300),
  reference text check (char_length(reference) <= 120),
  -- Contrapartida de «otro» (cuenta del catálogo)
  ledger_account text references public.acc_accounts (code) on update cascade,
  -- Traspaso: el renglón del otro lado
  transfer_id uuid,
  exchange_rate numeric(18, 6) check (exchange_rate > 0),
  status text not null default 'registrado' check (status in ('registrado', 'anulado')),
  voided_on date,
  voided_at timestamptz,
  voided_by uuid references public.profiles (id),
  void_reason text check (char_length(void_reason) <= 500),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid() references public.profiles (id),
  check (kind <> 'otro' or ledger_account is not null)
);
create index if not exists bank_movements_account_idx on public.bank_movements (bank_account_id, moved_on);
create index if not exists bank_movements_transfer_idx on public.bank_movements (transfer_id) where transfer_id is not null;
create index if not exists bank_movements_created_by_idx on public.bank_movements (created_by);
create index if not exists bank_movements_voided_by_idx on public.bank_movements (voided_by);

-- ---------------------------------------------------------------------------
-- 3) Estados de cuenta y su conciliación
-- ---------------------------------------------------------------------------
create table if not exists public.bank_statements (
  id uuid primary key default gen_random_uuid(),
  bank_account_id uuid not null references public.bank_accounts (id),
  period_start date not null,
  period_end date not null,
  file_name text check (char_length(file_name) <= 200),
  opening numeric(14, 2) not null,
  deposits numeric(14, 2) not null,
  charges numeric(14, 2) not null,
  closing numeric(14, 2) not null,
  status text not null default 'en_revision' check (status in ('en_revision', 'cerrado')),
  closed_at timestamptz,
  closed_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid() references public.profiles (id),
  check (period_end >= period_start)
);
create unique index if not exists bank_statements_period_uq on public.bank_statements (bank_account_id, period_start);
create index if not exists bank_statements_created_by_idx on public.bank_statements (created_by);
create index if not exists bank_statements_closed_by_idx on public.bank_statements (closed_by);

create table if not exists public.bank_statement_lines (
  id uuid primary key default gen_random_uuid(),
  statement_id uuid not null references public.bank_statements (id) on delete cascade,
  n integer not null,
  line_date date not null,
  description text not null,
  detail text,
  direction text not null check (direction in ('abono', 'cargo')),
  amount numeric(14, 2) not null check (amount > 0),
  balance numeric(14, 2),
  reference text,
  tracking text,
  counterparty text,
  -- Empate con libros: cobro (customer_receipts), pago (supplier_payments) o movimiento (bank_movements)
  match_kind text check (match_kind in ('cobro', 'pago', 'movimiento')),
  match_id uuid,
  match_mode text check (match_mode in ('auto', 'manual')),
  matched_by uuid references public.profiles (id),
  suggest_kind text check (suggest_kind in ('cobro', 'pago', 'movimiento')),
  suggest_id uuid,
  check ((match_kind is null) = (match_id is null)),
  check ((suggest_kind is null) = (suggest_id is null))
);
create index if not exists bank_statement_lines_statement_idx on public.bank_statement_lines (statement_id, n);
create unique index if not exists bank_statement_lines_match_uq on public.bank_statement_lines (match_kind, match_id) where match_id is not null;
create index if not exists bank_statement_lines_matched_by_idx on public.bank_statement_lines (matched_by);

alter table public.bank_movements enable row level security;
alter table public.bank_statements enable row level security;
alter table public.bank_statement_lines enable row level security;
drop policy if exists bank_movements_select on public.bank_movements;
create policy bank_movements_select on public.bank_movements for select to authenticated using ((select private.bank_can_read()));
drop policy if exists bank_statements_select on public.bank_statements;
create policy bank_statements_select on public.bank_statements for select to authenticated using ((select private.bank_can_read()));
drop policy if exists bank_statement_lines_select on public.bank_statement_lines;
create policy bank_statement_lines_select on public.bank_statement_lines for select to authenticated using ((select private.bank_can_read()));
revoke insert, update, delete on public.bank_movements, public.bank_statements, public.bank_statement_lines from anon, authenticated;

drop trigger if exists bank_movements_audit on public.bank_movements;
create trigger bank_movements_audit after insert or update or delete on public.bank_movements for each row execute function private.audit_row();
drop trigger if exists bank_statements_audit on public.bank_statements;
create trigger bank_statements_audit after insert or update or delete on public.bank_statements for each row execute function private.audit_row();

-- ---------------------------------------------------------------------------
-- 4) Libros de una cuenta (documentos vigentes)
-- ---------------------------------------------------------------------------
create or replace function private.bank_book(p_account uuid)
returns table (kind text, id uuid, moved_on date, direction text, amount numeric, folio text, label text, reference text)
language sql stable security definer set search_path = '' as $$
  select 'cobro'::text, r.id, r.received_on, 'abono'::text, r.amount, r.folio, r.account_name, r.reference
    from public.customer_receipts r where r.bank_account_id = p_account and r.status = 'registrado'
  union all
  select 'pago'::text, p.id, p.paid_on, 'cargo'::text, p.amount, p.folio, coalesce(nullif(a.trade_name, ''), a.legal_name), p.reference
    from public.supplier_payments p left join public.accounts a on a.id = p.supplier_id
   where p.bank_account_id = p_account and p.status = 'registrado'
  union all
  select 'movimiento'::text, m.id, m.moved_on, m.direction, m.amount, m.folio, m.description, m.reference
    from public.bank_movements m where m.bank_account_id = p_account and m.status = 'registrado';
$$;
revoke all on function private.bank_book(uuid) from public, anon, authenticated;

-- Saldo en libros a una fecha (desde el saldo inicial de la cuenta)
create or replace function private.bank_book_balance(p_account uuid, p_date date)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(a.opening_balance, 0)
       + coalesce((select sum(case when b.direction = 'abono' then b.amount else -b.amount end)
                     from private.bank_book(p_account) b
                    where b.moved_on <= p_date and (a.opening_date is null or b.moved_on >= a.opening_date)), 0)
    from public.bank_accounts a where a.id = p_account;
$$;
revoke all on function private.bank_book_balance(uuid, date) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5) Empate automático
-- ---------------------------------------------------------------------------
create or replace function private.bank_norm(p text)
returns text language sql immutable set search_path = '' as $$
  select nullif(regexp_replace(upper(coalesce(p, '')), '[^A-Z0-9]', '', 'g'), '');
$$;

create or replace function private.bank_automatch(p_statement uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare s public.bank_statements; l record; v_n integer; v_kind text; v_id uuid; v_diff integer; v_hint integer;
begin
  select * into s from public.bank_statements where id = p_statement;
  for l in select * from public.bank_statement_lines where statement_id = p_statement and match_id is null order by n loop
    -- Candidatos: mismo lado e importe, a ±10 días, sin empatar en ningún estado de cuenta
    with c as (
      select b.kind, b.id, abs(b.moved_on - l.line_date) as days,
             (private.bank_norm(b.reference) is not null and (private.bank_norm(b.reference) = private.bank_norm(l.reference)
                or private.bank_norm(b.reference) = private.bank_norm(l.tracking)
                or position(private.bank_norm(b.reference) in coalesce(private.bank_norm(l.description || ' ' || coalesce(l.detail, '')), '')) > 0))
             or (private.bank_norm(b.label) is not null and length(private.bank_norm(b.label)) >= 6
                 and position(left(private.bank_norm(b.label), 12) in coalesce(private.bank_norm(coalesce(l.counterparty, '') || ' ' || l.description || ' ' || coalesce(l.detail, '')), '')) > 0) as hint
        from private.bank_book(s.bank_account_id) b
       where b.direction = l.direction and b.amount = l.amount and abs(b.moved_on - l.line_date) <= 10
         and not exists (select 1 from public.bank_statement_lines x where x.match_kind = b.kind and x.match_id = b.id)
    )
    select count(*), count(*) filter (where hint) into v_n, v_hint from c;
    if v_n = 0 then
      update public.bank_statement_lines set suggest_kind = null, suggest_id = null where id = l.id;
      continue;
    end if;
    -- El mejor: con pista primero, luego el de fecha más cercana
    with c as (
      select b.kind, b.id, abs(b.moved_on - l.line_date) as days,
             (private.bank_norm(b.reference) is not null and (private.bank_norm(b.reference) = private.bank_norm(l.reference)
                or private.bank_norm(b.reference) = private.bank_norm(l.tracking)
                or position(private.bank_norm(b.reference) in coalesce(private.bank_norm(l.description || ' ' || coalesce(l.detail, '')), '')) > 0))
             or (private.bank_norm(b.label) is not null and length(private.bank_norm(b.label)) >= 6
                 and position(left(private.bank_norm(b.label), 12) in coalesce(private.bank_norm(coalesce(l.counterparty, '') || ' ' || l.description || ' ' || coalesce(l.detail, '')), '')) > 0) as hint
        from private.bank_book(s.bank_account_id) b
       where b.direction = l.direction and b.amount = l.amount and abs(b.moved_on - l.line_date) <= 10
         and not exists (select 1 from public.bank_statement_lines x where x.match_kind = b.kind and x.match_id = b.id)
    )
    select c.kind, c.id, c.days into v_kind, v_id, v_diff from c order by c.hint desc, c.days, c.id limit 1;
    if (v_n = 1 and v_diff <= 3) or (v_hint = 1 and v_diff <= 10) then
      update public.bank_statement_lines set match_kind = v_kind, match_id = v_id, match_mode = 'auto', suggest_kind = null, suggest_id = null where id = l.id;
    else
      update public.bank_statement_lines set suggest_kind = v_kind, suggest_id = v_id where id = l.id;
    end if;
  end loop;
end $$;
revoke all on function private.bank_automatch(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6) Cargar el estado de cuenta
-- ---------------------------------------------------------------------------
create or replace function public.erp_bank_statement_import(p_account uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare a public.bank_accounts; v_id uuid; v_start date := (p ->> 'period_start')::date; v_end date := (p ->> 'period_end')::date;
        v_lines jsonb := coalesce(p -> 'lines', '[]'::jsonb); v_dep numeric; v_chg numeric; v_old public.bank_statements; v_prev public.bank_statements;
begin
  if not (select private.bank_can_manage()) then raise exception 'La conciliación la hace Finanzas.' using errcode = '42501'; end if;
  select * into a from public.bank_accounts where id = p_account for update;
  if not found then raise exception 'La cuenta no existe.' using errcode = '23503'; end if;
  if a.kind <> 'banco' then raise exception 'Esta cuenta es de inversión o caja: no se concilia renglón por renglón.' using errcode = '23514'; end if;
  if v_start is null or v_end is null or v_end < v_start then raise exception 'El periodo del estado de cuenta no es válido.' using errcode = '23514'; end if;
  if jsonb_typeof(v_lines) <> 'array' or jsonb_array_length(v_lines) > 5000 then raise exception 'Revisa los movimientos del estado de cuenta.' using errcode = '22023'; end if;
  -- Los movimientos deben cuadrar con el resumen del banco
  select coalesce(sum((x ->> 'amount')::numeric) filter (where x ->> 'direction' = 'abono'), 0),
         coalesce(sum((x ->> 'amount')::numeric) filter (where x ->> 'direction' = 'cargo'), 0)
    into v_dep, v_chg from jsonb_array_elements(v_lines) x;
  if round(v_dep, 2) <> round((p ->> 'deposits')::numeric, 2) or round(v_chg, 2) <> round((p ->> 'charges')::numeric, 2)
     or round((p ->> 'opening')::numeric + (p ->> 'deposits')::numeric - (p ->> 'charges')::numeric, 2) <> round((p ->> 'closing')::numeric, 2) then
    raise exception 'Los movimientos no cuadran con el resumen del estado de cuenta: no se cargó.' using errcode = '23514';
  end if;
  if a.opening_date is not null and v_start < a.opening_date then
    raise exception 'La cuenta arranca el %: no se concilian meses anteriores.', to_char(a.opening_date, 'DD/MM/YYYY') using errcode = '23514';
  end if;
  -- El saldo inicial debe ser el final del mes anterior conciliado
  select * into v_prev from public.bank_statements where bank_account_id = p_account and period_start < v_start order by period_start desc limit 1;
  if found and round(v_prev.closing, 2) <> round((p ->> 'opening')::numeric, 2) then
    raise exception 'El saldo inicial (%) no es el saldo final del estado anterior (%).',
      to_char((p ->> 'opening')::numeric, 'FM999,999,999,990.00'), to_char(v_prev.closing, 'FM999,999,999,990.00') using errcode = '23514';
  end if;
  -- Se puede volver a cargar mientras esté en revisión
  select * into v_old from public.bank_statements where bank_account_id = p_account and period_start = v_start;
  if found then
    if v_old.status = 'cerrado' then raise exception 'Ese mes ya está cerrado.' using errcode = '23514'; end if;
    delete from public.bank_statements where id = v_old.id;
  end if;
  -- Primera conciliación de la cuenta: su saldo inicial en libros es el del banco
  if a.opening_date is null then
    update public.bank_accounts set opening_balance = round((p ->> 'opening')::numeric, 2), opening_date = v_start where id = p_account;
  end if;
  insert into public.bank_statements (bank_account_id, period_start, period_end, file_name, opening, deposits, charges, closing)
  values (p_account, v_start, v_end, left(p ->> 'file_name', 200), round((p ->> 'opening')::numeric, 2), round((p ->> 'deposits')::numeric, 2),
          round((p ->> 'charges')::numeric, 2), round((p ->> 'closing')::numeric, 2))
  returning id into v_id;
  insert into public.bank_statement_lines (statement_id, n, line_date, description, detail, direction, amount, balance, reference, tracking, counterparty)
  select v_id, (x ->> 'n')::int, (x ->> 'date')::date, left(coalesce(nullif(x ->> 'description', ''), 'Movimiento'), 300), left(x ->> 'detail', 2000),
         x ->> 'direction', round((x ->> 'amount')::numeric, 2), round(nullif(x ->> 'balance', '')::numeric, 2),
         left(x ->> 'reference', 120), left(x ->> 'tracking', 120), left(x ->> 'counterparty', 200)
    from jsonb_array_elements(v_lines) x;
  perform private.bank_automatch(v_id);
  return v_id;
end $$;

-- ---------------------------------------------------------------------------
-- 7) Empatar, deshacer y registrar lo que solo está en el banco
-- ---------------------------------------------------------------------------
create or replace function private.bank_line_open(p_line uuid)
returns public.bank_statement_lines language plpgsql security definer set search_path = '' as $$
declare l public.bank_statement_lines; s public.bank_statements;
begin
  if not (select private.bank_can_manage()) then raise exception 'La conciliación la hace Finanzas.' using errcode = '42501'; end if;
  select * into l from public.bank_statement_lines where id = p_line for update;
  if not found then raise exception 'El renglón no existe.' using errcode = '23503'; end if;
  select * into s from public.bank_statements where id = l.statement_id;
  if s.status = 'cerrado' then raise exception 'El mes ya está cerrado.' using errcode = '23514'; end if;
  return l;
end $$;
revoke all on function private.bank_line_open(uuid) from public, anon, authenticated;

create or replace function public.erp_bank_line_match(p_line uuid, p_kind text, p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare l public.bank_statement_lines; s public.bank_statements; b record;
begin
  l := private.bank_line_open(p_line);
  select * into s from public.bank_statements where id = l.statement_id;
  select * into b from private.bank_book(s.bank_account_id) x where x.kind = p_kind and x.id = p_id;
  if not found then raise exception 'Ese documento no es de esta cuenta o ya no está vigente.' using errcode = '23514'; end if;
  if b.direction <> l.direction or round(b.amount, 2) <> round(l.amount, 2) then
    raise exception 'El documento no es del mismo importe y lado que el movimiento del banco.' using errcode = '23514';
  end if;
  if exists (select 1 from public.bank_statement_lines x where x.match_kind = p_kind and x.match_id = p_id and x.id <> p_line) then
    raise exception 'Ese documento ya está empatado con otro movimiento del banco.' using errcode = '23514';
  end if;
  update public.bank_statement_lines set match_kind = p_kind, match_id = p_id, match_mode = 'manual', matched_by = auth.uid(), suggest_kind = null, suggest_id = null
   where id = p_line;
end $$;

create or replace function public.erp_bank_line_unmatch(p_line uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare l public.bank_statement_lines;
begin
  l := private.bank_line_open(p_line);
  if l.match_kind = 'movimiento' and exists (select 1 from public.bank_movements m where m.id = l.match_id and m.status = 'registrado' and m.kind in ('comision', 'iva_comision', 'interes', 'otro')) then
    raise exception 'Este cargo se registró desde el estado de cuenta: anúlalo para deshacerlo.' using errcode = '23514';
  end if;
  update public.bank_statement_lines set match_kind = null, match_id = null, match_mode = null, matched_by = null where id = p_line;
end $$;

-- Registra un movimiento propio del banco (comisión, IVA de comisión, intereses u otro) y, si viene de un renglón
-- del estado de cuenta, lo deja empatado con él.
create or replace function public.erp_bank_movement_create(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare a public.bank_accounts; l public.bank_statement_lines; s public.bank_statements; v_id uuid; v_kind text := p ->> 'kind';
        v_dir text := p ->> 'direction'; v_amt numeric := round(nullif(p ->> 'amount', '')::numeric, 2); v_date date := nullif(p ->> 'moved_on', '')::date;
begin
  if not (select private.bank_can_manage()) then raise exception 'Los movimientos del banco los registra Finanzas.' using errcode = '42501'; end if;
  if nullif(p ->> 'line_id', '') is not null then
    l := private.bank_line_open((p ->> 'line_id')::uuid);
    if l.match_id is not null then raise exception 'Ese movimiento del banco ya está empatado.' using errcode = '23514'; end if;
    select * into s from public.bank_statements where id = l.statement_id;
    select * into a from public.bank_accounts where id = s.bank_account_id;
    v_dir := l.direction; v_amt := l.amount; v_date := l.line_date;
  else
    select * into a from public.bank_accounts where id = nullif(p ->> 'bank_account_id', '')::uuid and is_active;
    if not found then raise exception 'Elige la cuenta.' using errcode = '23514'; end if;
  end if;
  if v_kind not in ('comision', 'iva_comision', 'interes', 'otro') then raise exception 'Elige qué es el movimiento.' using errcode = '23514'; end if;
  if v_kind in ('comision', 'iva_comision') and v_dir <> 'cargo' then raise exception 'Una comisión es un cargo del banco.' using errcode = '23514'; end if;
  if v_kind = 'interes' and v_dir <> 'abono' then raise exception 'Los intereses son un abono del banco.' using errcode = '23514'; end if;
  if v_dir not in ('abono', 'cargo') or v_amt is null or v_amt <= 0 or v_date is null then raise exception 'Revisa fecha, lado e importe.' using errcode = '23514'; end if;
  if v_date > current_date then raise exception 'La fecha no puede ser futura.' using errcode = '23514'; end if;
  if v_kind = 'otro' and not exists (select 1 from public.acc_accounts c where c.code = p ->> 'ledger_account') then
    raise exception 'Elige la cuenta contable de la contrapartida.' using errcode = '23514';
  end if;
  insert into public.bank_movements (folio, bank_account_id, moved_on, kind, direction, amount, description, reference, ledger_account, exchange_rate)
  values (private.next_folio('movimiento_banco'), a.id, v_date, v_kind, v_dir, v_amt,
          left(coalesce(nullif(trim(p ->> 'description'), ''), case when l.id is not null then l.description end,
                        case v_kind when 'comision' then 'Comisión bancaria' when 'iva_comision' then 'IVA de comisión bancaria' when 'interes' then 'Intereses' else 'Movimiento bancario' end), 300),
          left(coalesce(nullif(trim(p ->> 'reference'), ''), l.reference), 120),
          case when v_kind = 'otro' then p ->> 'ledger_account' end,
          case when a.currency_code <> 'MXN' then coalesce(nullif(p ->> 'exchange_rate', '')::numeric, private.acc_fx(a.currency_code, v_date)) end)
  returning id into v_id;
  if l.id is not null then
    update public.bank_statement_lines set match_kind = 'movimiento', match_id = v_id, match_mode = 'manual', matched_by = auth.uid(), suggest_kind = null, suggest_id = null
     where id = l.id;
  end if;
  return v_id;
end $$;

create or replace function public.erp_bank_transfer_create(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare f public.bank_accounts; t public.bank_accounts; v_amt numeric := round(nullif(p ->> 'amount', '')::numeric, 2); v_date date := nullif(p ->> 'moved_on', '')::date;
        v_out uuid; v_in uuid; v_ref text := left(nullif(trim(p ->> 'reference'), ''), 120);
begin
  if not (select private.bank_can_manage()) then raise exception 'Los traspasos los registra Finanzas.' using errcode = '42501'; end if;
  select * into f from public.bank_accounts where id = nullif(p ->> 'from_account', '')::uuid and is_active;
  select * into t from public.bank_accounts where id = nullif(p ->> 'to_account', '')::uuid and is_active;
  if f.id is null or t.id is null then raise exception 'Elige las dos cuentas.' using errcode = '23514'; end if;
  if f.id = t.id then raise exception 'Elige dos cuentas distintas.' using errcode = '23514'; end if;
  if f.currency_code <> t.currency_code then
    raise exception 'Las cuentas son de distinta moneda: eso es una compra o venta de divisas, todavía no se registra aquí.' using errcode = '23514';
  end if;
  if v_amt is null or v_amt <= 0 then raise exception 'Escribe el importe.' using errcode = '23514'; end if;
  if v_date is null or v_date > current_date then raise exception 'Revisa la fecha.' using errcode = '23514'; end if;
  insert into public.bank_movements (folio, bank_account_id, moved_on, kind, direction, amount, description, reference, exchange_rate)
  values (private.next_folio('movimiento_banco'), f.id, v_date, 'traspaso', 'cargo', v_amt,
          left('Traspaso a ' || t.bank_name || ' ' || t.currency_code || coalesce(' ···' || right(t.account_number, 4), ''), 300), v_ref,
          case when f.currency_code <> 'MXN' then private.acc_fx(f.currency_code, v_date) end)
  returning id into v_out;
  insert into public.bank_movements (folio, bank_account_id, moved_on, kind, direction, amount, description, reference, transfer_id, exchange_rate)
  values (private.next_folio('movimiento_banco'), t.id, v_date, 'traspaso', 'abono', v_amt,
          left('Traspaso de ' || f.bank_name || ' ' || f.currency_code || coalesce(' ···' || right(f.account_number, 4), ''), 300), v_ref, v_out,
          case when t.currency_code <> 'MXN' then private.acc_fx(t.currency_code, v_date) end)
  returning id into v_in;
  update public.bank_movements set transfer_id = v_in where id = v_out;
  return v_out;
end $$;

create or replace function public.erp_bank_movement_void(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare m public.bank_movements; v_ids uuid[];
begin
  if not (select private.bank_can_manage()) then raise exception 'Los movimientos del banco los anula Finanzas.' using errcode = '42501'; end if;
  select * into m from public.bank_movements where id = p_id for update;
  if not found then raise exception 'El movimiento no existe.' using errcode = '23503'; end if;
  if m.status = 'anulado' then raise exception 'Ya estaba anulado.' using errcode = '23514'; end if;
  if nullif(trim(p_reason), '') is null then raise exception 'Escribe por qué se anula.' using errcode = '23514'; end if;
  v_ids := array_remove(array[m.id, m.transfer_id], null);
  if exists (select 1 from public.bank_statement_lines x join public.bank_statements s on s.id = x.statement_id
              where x.match_kind = 'movimiento' and x.match_id = any (v_ids) and s.status = 'cerrado') then
    raise exception 'Está en un mes conciliado y cerrado: no se anula.' using errcode = '23514';
  end if;
  update public.bank_statement_lines set match_kind = null, match_id = null, match_mode = null, matched_by = null
   where match_kind = 'movimiento' and match_id = any (v_ids);
  update public.bank_movements set status = 'anulado', voided_on = current_date, voided_at = now(), voided_by = auth.uid(), void_reason = left(trim(p_reason), 500)
   where id = any (v_ids);
end $$;

-- ---------------------------------------------------------------------------
-- 8) Cuadre y cierre
-- ---------------------------------------------------------------------------
create or replace function private.bank_statement_totals(p_statement uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s public.bank_statements; v_book numeric; v_transit_in numeric; v_transit_out numeric; v_open integer; v_sug integer;
begin
  select * into s from public.bank_statements where id = p_statement;
  v_book := round(private.bank_book_balance(s.bank_account_id, s.period_end), 2);
  -- Tránsito: en libros hasta el fin del periodo, sin empatar en ningún estado de cuenta
  select coalesce(sum(b.amount) filter (where b.direction = 'abono'), 0), coalesce(sum(b.amount) filter (where b.direction = 'cargo'), 0)
    into v_transit_in, v_transit_out
    from private.bank_book(s.bank_account_id) b join public.bank_accounts a on a.id = s.bank_account_id
   where b.moved_on <= s.period_end and (a.opening_date is null or b.moved_on >= a.opening_date)
     and not exists (select 1 from public.bank_statement_lines x where x.match_kind = b.kind and x.match_id = b.id);
  select count(*) filter (where match_id is null), count(*) filter (where match_id is null and suggest_id is not null)
    into v_open, v_sug from public.bank_statement_lines where statement_id = p_statement;
  return jsonb_build_object('book', v_book, 'transit_in', v_transit_in, 'transit_out', v_transit_out,
    'adjusted', round(s.closing + v_transit_in - v_transit_out, 2),
    'difference', round(v_book - (s.closing + v_transit_in - v_transit_out), 2),
    'unmatched', v_open, 'suggested', v_sug);
end $$;
revoke all on function private.bank_statement_totals(uuid) from public, anon, authenticated;

create or replace function public.erp_bank_statement_close(p_statement uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare s public.bank_statements; t jsonb;
begin
  if not (select private.bank_can_manage()) then raise exception 'El cierre lo hace Finanzas.' using errcode = '42501'; end if;
  select * into s from public.bank_statements where id = p_statement for update;
  if not found then raise exception 'El estado de cuenta no existe.' using errcode = '23503'; end if;
  if s.status = 'cerrado' then raise exception 'Ya estaba cerrado.' using errcode = '23514'; end if;
  if exists (select 1 from public.bank_statements x where x.bank_account_id = s.bank_account_id and x.period_start < s.period_start and x.status <> 'cerrado') then
    raise exception 'Cierra primero el mes anterior.' using errcode = '23514';
  end if;
  t := private.bank_statement_totals(p_statement);
  if (t ->> 'unmatched')::int > 0 then
    raise exception 'Faltan % movimientos del banco por empatar o registrar.', t ->> 'unmatched' using errcode = '23514';
  end if;
  if (t ->> 'difference')::numeric <> 0 then
    raise exception 'La diferencia es % : revisa antes de cerrar.', to_char((t ->> 'difference')::numeric, 'FM999,999,999,990.00') using errcode = '23514';
  end if;
  update public.bank_statements set status = 'cerrado', closed_at = now(), closed_by = auth.uid() where id = p_statement;
end $$;

create or replace function public.erp_bank_statement_reopen(p_statement uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare s public.bank_statements;
begin
  if not (select private.has_permission('finance.accounting.reopen')) then raise exception 'Reabrir un mes conciliado lo autoriza Dirección.' using errcode = '42501'; end if;
  select * into s from public.bank_statements where id = p_statement for update;
  if s.status <> 'cerrado' then raise exception 'No está cerrado.' using errcode = '23514'; end if;
  if exists (select 1 from public.bank_statements x where x.bank_account_id = s.bank_account_id and x.period_start > s.period_start and x.status = 'cerrado') then
    raise exception 'Reabre primero los meses posteriores.' using errcode = '23514';
  end if;
  update public.bank_statements set status = 'en_revision', closed_at = null, closed_by = null where id = p_statement;
end $$;

-- ---------------------------------------------------------------------------
-- 9) Lectura para las pantallas
-- ---------------------------------------------------------------------------
create or replace function public.erp_banks_overview()
returns setof jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not (select private.bank_can_read()) then raise exception 'Bancos lo ven Finanzas y Dirección.' using errcode = '42501'; end if;
  return query
  select jsonb_build_object(
    'id', a.id, 'bank_name', a.bank_name, 'currency_code', a.currency_code, 'last4', right(a.account_number, 4), 'ledger_account', a.ledger_account,
    'kind', a.kind, 'statement_format', a.statement_format, 'opening_date', a.opening_date,
    'book', round(private.bank_book_balance(a.id, current_date), 2),
    'last_closed', (select max(s.period_end) from public.bank_statements s where s.bank_account_id = a.id and s.status = 'cerrado'),
    'open_statement', (select jsonb_build_object('id', s.id, 'period_start', s.period_start) from public.bank_statements s
                        where s.bank_account_id = a.id and s.status = 'en_revision' order by s.period_start limit 1),
    'pending_lines', (select count(*) from public.bank_statement_lines x join public.bank_statements s on s.id = x.statement_id
                       where s.bank_account_id = a.id and s.status = 'en_revision' and x.match_id is null))
    from public.bank_accounts a
   where a.is_active
   order by a.position, a.bank_name, a.currency_code;
end $$;

create or replace function public.erp_bank_statement(p_statement uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s public.bank_statements; a public.bank_accounts;
begin
  if not (select private.bank_can_read()) then raise exception 'Bancos lo ven Finanzas y Dirección.' using errcode = '42501'; end if;
  select * into s from public.bank_statements where id = p_statement;
  if not found then return null; end if;
  select * into a from public.bank_accounts where id = s.bank_account_id;
  return jsonb_build_object(
    'id', s.id, 'bank_account_id', a.id, 'bank_name', a.bank_name, 'currency_code', a.currency_code, 'last4', right(a.account_number, 4),
    'period_start', s.period_start, 'period_end', s.period_end, 'file_name', s.file_name, 'status', s.status, 'closed_at', s.closed_at, 'closed_by', s.closed_by,
    'opening', s.opening, 'deposits', s.deposits, 'charges', s.charges, 'closing', s.closing,
    'totals', private.bank_statement_totals(s.id),
    'lines', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', x.id, 'n', x.n, 'date', x.line_date, 'description', x.description, 'detail', x.detail, 'direction', x.direction,
               'amount', x.amount, 'reference', x.reference, 'tracking', x.tracking, 'counterparty', x.counterparty,
               'match_kind', x.match_kind, 'match_id', x.match_id, 'match_mode', x.match_mode,
               'match', (select jsonb_build_object('folio', b.folio, 'label', b.label, 'date', b.moved_on) from private.bank_book(a.id) b where b.kind = x.match_kind and b.id = x.match_id),
               'suggest_kind', x.suggest_kind, 'suggest_id', x.suggest_id,
               'suggest', (select jsonb_build_object('folio', b.folio, 'label', b.label, 'date', b.moved_on) from private.bank_book(a.id) b where b.kind = x.suggest_kind and b.id = x.suggest_id))
             order by x.n)
        from public.bank_statement_lines x where x.statement_id = s.id), '[]'::jsonb),
    -- En libros hasta el fin del periodo y sin empatar (tránsito)
    'book_only', coalesce((
      select jsonb_agg(jsonb_build_object('kind', b.kind, 'id', b.id, 'date', b.moved_on, 'direction', b.direction, 'amount', b.amount,
                                          'folio', b.folio, 'label', b.label, 'reference', b.reference) order by b.moved_on, b.folio)
        from private.bank_book(a.id) b
       where b.moved_on <= s.period_end and (a.opening_date is null or b.moved_on >= a.opening_date)
         and not exists (select 1 from public.bank_statement_lines x where x.match_kind = b.kind and x.match_id = b.id)), '[]'::jsonb));
end $$;

create or replace function public.erp_bank_statements(p_account uuid)
returns setof jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not (select private.bank_can_read()) then raise exception 'Bancos lo ven Finanzas y Dirección.' using errcode = '42501'; end if;
  return query
  select jsonb_build_object('id', s.id, 'period_start', s.period_start, 'period_end', s.period_end, 'status', s.status, 'opening', s.opening,
           'deposits', s.deposits, 'charges', s.charges, 'closing', s.closing, 'closed_at', s.closed_at,
           'lines', (select count(*) from public.bank_statement_lines x where x.statement_id = s.id),
           'unmatched', (select count(*) from public.bank_statement_lines x where x.statement_id = s.id and x.match_id is null))
    from public.bank_statements s where s.bank_account_id = p_account order by s.period_start desc;
end $$;

-- Documentos de libros sin empatar de una cuenta (para «Otro» al empatar a mano)
create or replace function public.erp_bank_book_open(p_account uuid, p_direction text, p_amount numeric)
returns setof jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not (select private.bank_can_manage()) then raise exception 'La conciliación la hace Finanzas.' using errcode = '42501'; end if;
  return query
  select jsonb_build_object('kind', b.kind, 'id', b.id, 'date', b.moved_on, 'amount', b.amount, 'folio', b.folio, 'label', b.label, 'reference', b.reference)
    from private.bank_book(p_account) b
   where b.direction = p_direction and (p_amount is null or b.amount = p_amount)
     and not exists (select 1 from public.bank_statement_lines x where x.match_kind = b.kind and x.match_id = b.id)
   order by b.moved_on desc limit 200;
end $$;

do $$ declare f text; begin
  foreach f in array array['erp_bank_statement_import(uuid, jsonb)', 'erp_bank_line_match(uuid, text, uuid)', 'erp_bank_line_unmatch(uuid)',
    'erp_bank_movement_create(jsonb)', 'erp_bank_transfer_create(jsonb)', 'erp_bank_movement_void(uuid, text)', 'erp_bank_statement_close(uuid)',
    'erp_bank_statement_reopen(uuid)', 'erp_banks_overview()', 'erp_bank_statement(uuid)', 'erp_bank_statements(uuid)', 'erp_bank_book_open(uuid, text, numeric)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 10) Pólizas de los movimientos propios del banco (por validar con el contador)
-- ---------------------------------------------------------------------------
insert into public.acc_rules (code, grp, name, trigger_text, date_basis, status, notes, position) values
  ('B4', 'bancos', 'Intereses bancarios', 'Al registrar intereses que pagó el banco.', 'evento', 'por_validar', '', 24),
  ('B5', 'bancos', 'Otro cargo bancario', 'Al registrar un cargo del banco que no es comisión (la cuenta se elige en el movimiento).', 'evento', 'por_validar', '', 25),
  ('B6', 'bancos', 'Otro abono bancario', 'Al registrar un abono del banco que no es cobro ni interés (la cuenta se elige en el movimiento).', 'evento', 'por_validar', '', 26)
on conflict (code) do nothing;
update public.acc_rules set status = 'por_validar', trigger_text = 'Al registrar un traspaso entre dos cuentas de la misma moneda.' where code = 'B1' and status = 'sin_regla';
insert into public.acc_rule_lines (rule_code, position, side, account_code, account_code_usd, amount_key, aux_kind, fx_basis)
select * from (values
  ('B1', 1, 'cargo', '1102-000-000', null::text, 'total', 'banco', 'documento'),
  ('B1', 2, 'abono', '1102-000-000', null::text, 'total', 'motivo', 'documento'),
  ('B4', 1, 'cargo', '1102-001-000', '1102-004-000', 'total', 'banco', 'documento'),
  ('B4', 2, 'abono', '4003-000-000', null::text, 'total', 'ninguno', 'documento'),
  ('B5', 1, 'cargo', '5003-012-000', null::text, 'total', 'motivo', 'documento'),
  ('B5', 2, 'abono', '1102-001-000', '1102-004-000', 'total', 'banco', 'documento'),
  ('B6', 1, 'cargo', '1102-001-000', '1102-004-000', 'total', 'banco', 'documento'),
  ('B6', 2, 'abono', '4005-000-000', null::text, 'total', 'motivo', 'documento')
) v(rule_code, position, side, account_code, account_code_usd, amount_key, aux_kind, fx_basis)
where not exists (select 1 from public.acc_rule_lines x where x.rule_code = v.rule_code);

create or replace function private.acc_sync_bank_movement(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare m public.bank_movements; a public.bank_accounts; o public.bank_accounts; v_rule text; v_amounts jsonb; v_aux jsonb; v_fx numeric; v_on boolean;
begin
  select * into m from public.bank_movements where id = p_id;
  if not found then return; end if;
  select * into a from public.bank_accounts where id = m.bank_account_id;
  v_on := m.status = 'registrado';
  v_fx := case when a.currency_code = 'MXN' then 1 else coalesce(m.exchange_rate, private.acc_fx(a.currency_code, m.moved_on)) end;
  v_aux := jsonb_build_object('banco', jsonb_build_object('id', a.id, 'label', a.bank_name || ' ' || a.currency_code, 'account', a.ledger_account));
  if m.kind = 'traspaso' then
    -- Una póliza por traspaso, en el lado que recibe; la contrapartida es la cuenta de origen.
    if m.direction <> 'abono' then return; end if;
    select * into o from public.bank_accounts where id = (select x.bank_account_id from public.bank_movements x where x.id = m.transfer_id);
    v_rule := 'B1';
    v_amounts := jsonb_build_object('total', m.amount);
    v_aux := v_aux || jsonb_build_object('motivo', jsonb_build_object('id', o.id, 'label', o.bank_name || ' ' || o.currency_code, 'account', o.ledger_account));
  elsif m.kind in ('comision', 'iva_comision') then
    v_rule := 'B2';
    v_amounts := case when m.kind = 'comision' then jsonb_build_object('base', m.amount, 'total', m.amount) else jsonb_build_object('iva', m.amount, 'total', m.amount) end;
  elsif m.kind = 'interes' then
    v_rule := 'B4';
    v_amounts := jsonb_build_object('total', m.amount);
  else
    v_rule := case when m.direction = 'cargo' then 'B5' else 'B6' end;
    v_amounts := jsonb_build_object('total', m.amount);
    v_aux := v_aux || jsonb_build_object('motivo', jsonb_build_object('id', null, 'label', m.description, 'account', m.ledger_account));
  end if;
  perform private.acc_sync(v_rule, m.moved_on, 'movimiento_banco', m.id, left(m.folio || ' · ' || m.description, 200),
    case when v_on then v_amounts end, v_aux, a.currency_code, v_fx, null, null, null, null, m.voided_on,
    case when a.ledger_account is null then 'Cuenta bancaria sin cuenta contable' end);
end $$;
revoke all on function private.acc_sync_bank_movement(uuid) from public, anon, authenticated;
create or replace function private.acc_on_bank_movement() returns trigger language plpgsql security definer set search_path = '' as $$
begin perform private.acc_sync_bank_movement(new.id); return null; end $$;
revoke all on function private.acc_on_bank_movement() from public, anon, authenticated;
drop trigger if exists acc_sync_bank_movement on public.bank_movements;
create constraint trigger acc_sync_bank_movement after insert or update on public.bank_movements
  deferrable initially deferred for each row execute function private.acc_on_bank_movement();

-- ---------------------------------------------------------------------------
-- 11) Tiempo real: canal «erp:banks:all» (solo ids, sin datos)
-- ---------------------------------------------------------------------------
create or replace function private.erp_broadcast_banks()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v jsonb := to_jsonb(coalesce(new, old));
begin
  begin
    perform realtime.send(jsonb_build_object('operation', tg_op, 'table', tg_table_name, 'record', jsonb_build_object(
      'id', v ->> 'id', 'statement_id', coalesce(v ->> 'statement_id', case when tg_table_name = 'bank_statements' then v ->> 'id' end),
      'bank_account_id', v ->> 'bank_account_id')), tg_op, 'erp:banks:all', true);
  exception when others then null;
  end;
  return null;
end $$;
revoke all on function private.erp_broadcast_banks() from public, anon, authenticated;
drop trigger if exists bank_movements_rt on public.bank_movements;
create trigger bank_movements_rt after insert or update on public.bank_movements for each row execute function private.erp_broadcast_banks();
drop trigger if exists bank_statements_rt on public.bank_statements;
create trigger bank_statements_rt after insert or update or delete on public.bank_statements for each row execute function private.erp_broadcast_banks();
drop trigger if exists bank_statement_lines_rt on public.bank_statement_lines;
create trigger bank_statement_lines_rt after update on public.bank_statement_lines for each row execute function private.erp_broadcast_banks();
drop trigger if exists customer_receipts_banks_rt on public.customer_receipts;
create trigger customer_receipts_banks_rt after insert or update on public.customer_receipts for each row execute function private.erp_broadcast_banks();
drop trigger if exists supplier_payments_banks_rt on public.supplier_payments;
create trigger supplier_payments_banks_rt after insert or update on public.supplier_payments for each row execute function private.erp_broadcast_banks();

do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'realtime' and tablename = 'messages' and policyname = 'maya_realtime_erp_banks_read') then
    create policy maya_realtime_erp_banks_read on realtime.messages for select to authenticated using (
      realtime.messages.extension = 'broadcast' and (select realtime.topic()) = 'erp:banks:all' and (select private.bank_can_read())
    );
  end if;
end $$;

-- Avance del ERP: Bancos queda «En pruebas» (Adrian decide «Listo»).
insert into public.erp_module_items (module_code, label, done, position)
select 'bancos', v.label, true, v.pos from (values ('Lectura de estados de cuenta (BanBajío, MONEX, ACTINVER)', 2), ('Conciliación con empate automático', 3),
  ('Comisiones, intereses y traspasos con su póliza', 4), ('Cierre del mes con diferencia cero', 5)) v(label, pos)
where not exists (select 1 from public.erp_module_items x where x.module_code = 'bancos' and x.label = v.label);
update public.erp_module_items set done = true where module_code = 'bancos' and label = 'Depósitos y retiros';
update public.erp_modules set status = 'pruebas', updated_at = now() where code = 'bancos' and status in ('pendiente', 'construccion');
