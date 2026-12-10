-- =============================================================================
-- Inventario I-3 (ADR-072): recepción guiada de contenedores.
--   · Almacén revisa la SIPL placa por placa: llegó bien, dañada o falta, con medida real si la midió
--     y una nota. El avance se guarda (se puede recibir en varios días) y se ve en tiempo real.
--   · Reglas en `inventory_settings` (valores iniciales mientras el equipo confirma):
--       sample_per_block = 2      placas a medir por bloque (sugerencia)
--       measure_wins     = real   la medida real manda sobre la del packing list
--       damaged_to       = danada condición de las dañadas (no se venden sin Gerencia)
--   · Al terminar: las buenas y dañadas entran a existencia (dañadas con su condición); las
--     faltantes NO entran: se quedan en tránsito marcadas como faltantes para el reclamo, y se
--     avisa a Compras/COMEX (erp.purchasing.manage) con el resumen.
--   · erp_sipl_receive acepta `skip` (placas que no llegaron); la SIPL queda recibida.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Reglas de recepción
-- ---------------------------------------------------------------------------
create table if not exists public.inventory_settings (
  id boolean primary key default true check (id),
  sample_per_block integer not null default 2 check (sample_per_block between 0 and 50),
  measure_wins text not null default 'real' check (measure_wins in ('real', 'packing_list')),
  damaged_to text not null default 'danada' check (damaged_to in ('danada', 'pendiente_inspeccion')),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);
insert into public.inventory_settings (id) values (true) on conflict do nothing;
alter table public.inventory_settings enable row level security;
drop policy if exists inventory_settings_select on public.inventory_settings;
create policy inventory_settings_select on public.inventory_settings for select to authenticated
  using ((select private.can_read_purchasing()) or (select private.has_permission('erp.inventory.read')));
comment on table public.inventory_settings is 'Reglas del inventario (recepción guiada, ADR-072). Una sola fila.';

create or replace function public.erp_inventory_settings_save(p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not ((select private.has_permission('erp.config.manage')) or (select private.has_permission('admin.config.manage'))) then
    raise exception 'Solo quien administra la configuración del ERP cambia estas reglas.' using errcode = '42501';
  end if;
  update public.inventory_settings
     set sample_per_block = coalesce((p ->> 'sample_per_block')::int, sample_per_block),
         measure_wins = coalesce(nullif(p ->> 'measure_wins', ''), measure_wins),
         damaged_to = coalesce(nullif(p ->> 'damaged_to', ''), damaged_to),
         updated_at = now(), updated_by = (select auth.uid())
   where id;
end $$;
revoke all on function public.erp_inventory_settings_save(jsonb) from public, anon;
grant execute on function public.erp_inventory_settings_save(jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- Revisión placa por placa
-- ---------------------------------------------------------------------------
create table if not exists public.sipl_receipt_checks (
  stock_unit_id uuid primary key references public.stock_units(id) on delete cascade,
  sipl_id uuid not null references public.supplier_invoices(id) on delete cascade,
  result text not null check (result in ('bien', 'danada', 'falta')),
  length_cm numeric(8,2) check (length_cm is null or length_cm > 0),
  width_cm numeric(8,2) check (width_cm is null or width_cm > 0),
  qty numeric(14,4) check (qty is null or qty > 0),
  notes text check (char_length(notes) <= 500),
  checked_by uuid references auth.users(id),
  checked_at timestamptz not null default now(),
  -- Copia de la llave con el nombre que esperan auditoría y tiempo real.
  id uuid generated always as (stock_unit_id) stored
);
create index if not exists sipl_receipt_checks_sipl_idx on public.sipl_receipt_checks (sipl_id);
alter table public.sipl_receipt_checks enable row level security;
drop policy if exists sipl_receipt_checks_select on public.sipl_receipt_checks;
create policy sipl_receipt_checks_select on public.sipl_receipt_checks for select to authenticated
  using ((select private.can_read_purchasing()));
comment on table public.sipl_receipt_checks is 'Revisión de cada placa al recibir la SIPL (ADR-072). Se escribe solo por erp_sipl_check.';

drop trigger if exists sipl_receipt_checks_audit on public.sipl_receipt_checks;
create trigger sipl_receipt_checks_audit after insert or update or delete on public.sipl_receipt_checks
  for each row execute function private.audit_row();

-- Tiempo real propio (el disparador general de Compras lee columnas que esta tabla no tiene).
-- Solo manda la placa y la SIPL; la pantalla trae la fila con los permisos de quien la ve.
create or replace function private.erp_sipl_check_broadcast()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v record;
begin
  if tg_op = 'DELETE' then v := old; else v := new; end if;
  begin
    perform realtime.send(jsonb_build_object('operation', tg_op, 'table', 'sipl_receipt_checks',
      'record', jsonb_build_object('id', v.stock_unit_id, 'sipl_id', v.sipl_id)), tg_op, 'erp:purchasing:all', true);
  exception when others then null;
  end;
  return null;
end $$;
drop trigger if exists sipl_receipt_checks_realtime on public.sipl_receipt_checks;
drop trigger if exists sipl_receipt_checks_realtime_del on public.sipl_receipt_checks;
create trigger sipl_receipt_checks_realtime after insert or update or delete on public.sipl_receipt_checks
  for each row execute function private.erp_sipl_check_broadcast();

/**
 * Marca una o varias placas de la SIPL. p_result null = quitar la revisión (volver a «sin revisar»).
 * Medidas y nota solo aplican cuando se marca una sola placa.
 */
create or replace function public.erp_sipl_check(p_sipl uuid, p_units uuid[], p_result text, p jsonb default '{}'::jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_s public.supplier_invoices;
  n int;
  v_one boolean := coalesce(array_length(p_units, 1), 0) = 1;
begin
  if not (select private.has_permission('erp.inventory.manage')) then raise exception 'La recepción la registra Almacén.' using errcode = '42501'; end if;
  select * into v_s from public.supplier_invoices where id = p_sipl;
  if not found then raise exception 'La SIPL no existe.' using errcode = '23503'; end if;
  if v_s.status <> 'capturada' then raise exception 'La SIPL ya está %.', v_s.status using errcode = '23514'; end if;
  if coalesce(array_length(p_units, 1), 0) = 0 then raise exception 'Elige al menos una placa.' using errcode = '23514'; end if;
  if exists (select 1 from unnest(p_units) u
              where not exists (select 1 from public.stock_units su join public.supplier_invoice_lines l on l.id = su.supplier_invoice_line_id
                                 where su.id = u and l.sipl_id = p_sipl and su.logistics_status = 'en_transito')) then
    raise exception 'Una de las placas no es de esta SIPL o ya se recibió.' using errcode = '23514';
  end if;

  if p_result is null then
    delete from public.sipl_receipt_checks where stock_unit_id = any(p_units);
    get diagnostics n = row_count;
    return n;
  end if;
  if p_result not in ('bien', 'danada', 'falta') then raise exception 'Resultado inválido.' using errcode = '23514'; end if;

  insert into public.sipl_receipt_checks (stock_unit_id, sipl_id, result, length_cm, width_cm, qty, notes, checked_by, checked_at)
  select u, p_sipl, p_result,
         case when v_one and p_result <> 'falta' then nullif(p ->> 'length_cm', '')::numeric end,
         case when v_one and p_result <> 'falta' then nullif(p ->> 'width_cm', '')::numeric end,
         case when v_one and p_result <> 'falta' then nullif(p ->> 'qty', '')::numeric end,
         case when v_one then left(nullif(trim(p ->> 'notes'), ''), 500) end,
         (select auth.uid()), now()
    from unnest(p_units) u
  on conflict (stock_unit_id) do update
     set result = excluded.result,
         -- Al marcar varias de golpe no se borran medidas ni notas que ya tenían.
         length_cm = case when v_one then excluded.length_cm when excluded.result = 'falta' then null else sipl_receipt_checks.length_cm end,
         width_cm = case when v_one then excluded.width_cm when excluded.result = 'falta' then null else sipl_receipt_checks.width_cm end,
         qty = case when v_one then excluded.qty when excluded.result = 'falta' then null else sipl_receipt_checks.qty end,
         notes = case when v_one then excluded.notes else sipl_receipt_checks.notes end,
         checked_by = excluded.checked_by, checked_at = excluded.checked_at;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.erp_sipl_check(uuid, uuid[], text, jsonb) from public, anon;
grant execute on function public.erp_sipl_check(uuid, uuid[], text, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- erp_sipl_receive: + `skip` (placas que no llegaron: siguen en tránsito)
-- ---------------------------------------------------------------------------
create or replace function public.erp_sipl_receive(p_sipl uuid, p jsonb)
returns integer language plpgsql security definer set search_path = '' as $function$
declare
  v_s public.supplier_invoices;
  v_u record;
  v_over jsonb;
  v_wh uuid;
  v_count int := 0;
  v_po uuid;
  v_pending boolean;
  v_skip uuid[] := coalesce((select array_agg((x #>> '{}')::uuid) from jsonb_array_elements(coalesce(p -> 'skip', '[]'::jsonb)) x), '{}');
begin
  if not (select private.has_permission('erp.inventory.manage')) then raise exception 'La recepción la registra Almacén.' using errcode = '42501'; end if;
  select * into v_s from public.supplier_invoices where id = p_sipl for update;
  if not found then raise exception 'La SIPL no existe.' using errcode = '23503'; end if;
  if v_s.status <> 'capturada' then raise exception 'La SIPL ya está %.', v_s.status using errcode = '23514'; end if;
  if v_s.currency_code <> 'MXN' and coalesce(v_s.exchange_rate, 0) <= 0 then
    raise exception 'Falta el tipo de cambio de la SIPL: Compras debe capturarlo antes de recibir.' using errcode = '23514';
  end if;
  v_wh := coalesce(nullif(p ->> 'warehouse_id', '')::uuid, v_s.warehouse_id);
  if v_wh is null then raise exception 'Elige el almacén que recibe.' using errcode = '23514'; end if;

  for v_u in select su.id from public.stock_units su join public.supplier_invoice_lines l on l.id = su.supplier_invoice_line_id
              where l.sipl_id = p_sipl and su.logistics_status = 'en_transito' and not (su.id = any(v_skip)) order by su.serial loop
    select e into v_over from jsonb_array_elements(coalesce(p -> 'slabs', '[]'::jsonb)) e where e ->> 'id' = v_u.id::text limit 1;
    perform public.erp_receive_stock_unit(v_u.id, jsonb_build_object(
      'warehouse_id', v_wh,
      'location_id', coalesce(v_over ->> 'location_id', p ->> 'location_id'),
      'received_on', coalesce(nullif(p ->> 'received_on', ''), current_date::text),
      'length_cm', v_over ->> 'length_cm', 'width_cm', v_over ->> 'width_cm', 'qty', v_over ->> 'qty',
      'condition', coalesce(v_over ->> 'condition', p ->> 'condition', 'buena'),
      'reference', 'SIPL ' || v_s.folio));
    v_count := v_count + 1;
  end loop;

  update public.supplier_invoices set status = 'recibida', received_on = coalesce(nullif(p ->> 'received_on', '')::date, current_date),
         received_at = now(), received_by = auth.uid(), warehouse_id = v_wh, updated_at = now()
   where id = p_sipl;

  perform private.erp_sipl_apply_landed(p_sipl);

  v_po := v_s.po_id;
  select exists (
    select 1 from public.purchase_order_lines pl
     where pl.po_id = v_po and pl.line_kind = 'producto'
       and pl.qty > coalesce((
         select sum(coalesce(m.qty, sl.billed_qty))
           from public.supplier_invoice_lines sl
           join public.supplier_invoices si on si.id = sl.sipl_id and si.status = 'recibida'
           left join lateral (
             select sum(coalesce(rc.qty, rc.area_m2)) qty from public.stock_units su
               join public.stock_unit_measures rc on rc.stock_unit_id = su.id and rc.stage = 'recibida'
              where su.supplier_invoice_line_id = sl.id) m on true
          where sl.po_line_id = pl.id), 0) * 1.0001
  ) into v_pending;
  update public.purchase_orders set status = case when v_pending then 'parcial' else 'recibida' end, updated_at = now()
   where id = v_po and status in ('emitida', 'parcial');
  return v_count;
end $function$;

-- ---------------------------------------------------------------------------
-- Terminar la recepción guiada
-- ---------------------------------------------------------------------------
create or replace function public.erp_sipl_receive_checked(p_sipl uuid, p jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_s public.supplier_invoices;
  v_set public.inventory_settings;
  v_total int;
  v_checked int;
  v_slabs jsonb;
  v_skip jsonb;
  v_ok int; v_bad int; v_miss int;
  v_count int;
  u uuid;
  v_body text;
begin
  if not (select private.has_permission('erp.inventory.manage')) then raise exception 'La recepción la registra Almacén.' using errcode = '42501'; end if;
  select * into v_s from public.supplier_invoices where id = p_sipl for update;
  if not found then raise exception 'La SIPL no existe.' using errcode = '23503'; end if;
  select * into v_set from public.inventory_settings where id;

  select count(*), count(c.stock_unit_id) into v_total, v_checked
    from public.stock_units su join public.supplier_invoice_lines l on l.id = su.supplier_invoice_line_id
    left join public.sipl_receipt_checks c on c.stock_unit_id = su.id
   where l.sipl_id = p_sipl and su.logistics_status = 'en_transito';
  if v_total = 0 then raise exception 'Esta SIPL no tiene placas por recibir.' using errcode = '23514'; end if;
  if v_checked < v_total then
    raise exception 'Faltan % placas por revisar.', v_total - v_checked using errcode = '23514';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', c.stock_unit_id,
           'length_cm', case when v_set.measure_wins = 'real' then c.length_cm end,
           'width_cm', case when v_set.measure_wins = 'real' then c.width_cm end,
           'qty', case when v_set.measure_wins = 'real' then c.qty end,
           'condition', case when c.result = 'danada' then v_set.damaged_to else 'buena' end)) filter (where c.result <> 'falta'), '[]'::jsonb),
         coalesce(jsonb_agg(to_jsonb(c.stock_unit_id)) filter (where c.result = 'falta'), '[]'::jsonb),
         count(*) filter (where c.result = 'bien'), count(*) filter (where c.result = 'danada'), count(*) filter (where c.result = 'falta')
    into v_slabs, v_skip, v_ok, v_bad, v_miss
    from public.sipl_receipt_checks c
    join public.stock_units su on su.id = c.stock_unit_id and su.logistics_status = 'en_transito'
   where c.sipl_id = p_sipl;

  v_count := public.erp_sipl_receive(p_sipl, jsonb_build_object(
    'warehouse_id', p ->> 'warehouse_id', 'received_on', p ->> 'received_on', 'condition', 'buena',
    'slabs', v_slabs, 'skip', v_skip));

  -- Las notas de las dañadas quedan en la placa.
  update public.stock_units su set notes = left(concat_ws(E'\n', nullif(su.notes, ''), 'Recepción SIPL ' || v_s.folio || ': ' || c.notes), 2000)
    from public.sipl_receipt_checks c
   where c.sipl_id = p_sipl and c.stock_unit_id = su.id and c.result = 'danada' and c.notes is not null;

  -- Informe a Compras/COMEX si hubo dañadas o faltantes.
  if v_bad > 0 or v_miss > 0 then
    v_body := concat_ws(' · ', v_ok || ' bien', case when v_bad > 0 then v_bad || ' dañadas' end, case when v_miss > 0 then v_miss || ' faltantes' end)
              || '. Revisa el detalle en la SIPL para reclamar al proveedor.';
    for u in
      select distinct ur.user_id from public.user_roles ur
        join public.role_permissions rp on rp.role_id = ur.role_id
        join public.profiles pr on pr.id = ur.user_id
       where pr.is_active and rp.permission_code = 'erp.purchasing.manage'
    loop
      insert into public.notifications (user_id, kind, title, body, link, entity, entity_id, actor_id, email_status)
      values (u, 'sistema', left('Recepción con diferencias · SIPL ' || v_s.folio, 200), left(v_body, 500),
              '/erp/purchases/sipl/' || p_sipl, 'supplier_invoice', p_sipl, (select auth.uid()), 'omitido');
    end loop;
  end if;

  return jsonb_build_object('received', v_count, 'ok', v_ok, 'damaged', v_bad, 'missing', v_miss);
end $$;
revoke all on function public.erp_sipl_receive_checked(uuid, jsonb) from public, anon;
grant execute on function public.erp_sipl_receive_checked(uuid, jsonb) to authenticated;
