-- ERP · Fase 1 — Apartados (Holds) y ajustes de inventario con aprobación (13 nov 2026, ADR-035).
-- Decisiones de Adrian:
--   · Apartados SIN vencimiento: se liberan a mano.
--   · Los vendedores apartan y liberan los suyos; Gerencia de ventas, Dirección y Operaciones liberan cualquiera.
--   · Ajustes: Almacén propone con motivo; Dirección u Operaciones aprueba. La existencia solo cambia al aprobar
--     (movimiento «ajuste» en la bitácora). Si quien propone ya puede aprobar, queda aprobado al momento.
-- Solo crea y agrega; no borra nada. Se corre a mano en el SQL Editor.

-- ---------------------------------------------------------------------------
-- 1) Permiso nuevo: liberar apartados de otros
-- ---------------------------------------------------------------------------
insert into public.permissions (code, description) values
  ('erp.holds.release_any', 'Inventario: liberar apartados de cualquier vendedor')
on conflict (code) do update set description = excluded.description;

insert into public.role_permissions (role_id, permission_code)
select r.id, 'erp.holds.release_any' from public.roles r where r.code in ('gerencia_ventas', 'direccion', 'operaciones')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- 2) Apartados
-- ---------------------------------------------------------------------------
create table if not exists public.stock_holds (
  id uuid primary key default gen_random_uuid(),
  stock_unit_id uuid not null references public.stock_units (id),
  product_id uuid not null references public.products (id),
  held_by uuid not null default auth.uid() references public.profiles (id),
  account_id uuid references public.accounts (id),
  customer_name text not null check (char_length(customer_name) between 1 and 200),
  project text check (char_length(project) <= 200),
  notes text check (char_length(notes) <= 1000),
  status text not null default 'activo' check (status in ('activo', 'liberado')),
  created_at timestamptz not null default now(),
  released_at timestamptz,
  released_by uuid references public.profiles (id),
  release_reason text check (char_length(release_reason) <= 500),
  updated_at timestamptz not null default now()
);
create unique index if not exists stock_holds_one_active on public.stock_holds (stock_unit_id) where status = 'activo';
create index if not exists stock_holds_unit_idx on public.stock_holds (stock_unit_id, created_at desc);
create index if not exists stock_holds_product_idx on public.stock_holds (product_id);
create index if not exists stock_holds_held_by_idx on public.stock_holds (held_by);
create index if not exists stock_holds_account_idx on public.stock_holds (account_id);
create index if not exists stock_holds_released_by_idx on public.stock_holds (released_by);

alter table public.stock_holds enable row level security;
create policy stock_holds_select on public.stock_holds for select to authenticated using (
  (select private.has_permission('erp.inventory.read')) or (select private.has_permission('erp.inventory.manage'))
  or (select private.has_permission('erp.holds.manage'))
);
-- Sin políticas de escritura: solo por las funciones de abajo.

-- Apartar: placa disponible y no dada de baja (recibida o en tránsito).
-- p: customer_name, account_id?, project?, notes?
create or replace function public.erp_hold_stock_unit(p_id uuid, p jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_unit public.stock_units;
  v_id uuid;
  v_customer text := nullif(trim(p ->> 'customer_name'), '');
  v_account uuid := nullif(p ->> 'account_id', '')::uuid;
begin
  if not (select private.has_permission('erp.holds.manage')) then
    raise exception 'No tienes permiso para apartar placas.' using errcode = '42501';
  end if;
  select * into v_unit from public.stock_units where id = p_id for update;
  if not found then
    raise exception 'La placa no existe.' using errcode = '23503';
  end if;
  if v_unit.condition_status = 'baja' then
    raise exception 'La placa está dada de baja.' using errcode = '23514';
  end if;
  if v_unit.status <> 'disponible' then
    raise exception 'La placa no está disponible (ya está apartada, asignada o vendida).' using errcode = '23514';
  end if;
  if v_account is not null and v_customer is null then
    select coalesce(trade_name, legal_name) into v_customer from public.accounts where id = v_account;
  end if;
  if v_customer is null then
    raise exception 'Indica para quién es el apartado.' using errcode = '23514';
  end if;

  insert into public.stock_holds (stock_unit_id, product_id, account_id, customer_name, project, notes)
  values (p_id, v_unit.product_id, v_account, left(v_customer, 200),
          left(nullif(trim(p ->> 'project'), ''), 200), left(nullif(trim(p ->> 'notes'), ''), 1000))
  returning id into v_id;
  update public.stock_units set status = 'apartada' where id = p_id;
  return v_id;
end;
$$;

-- Liberar: quien apartó, o quien tenga «liberar apartados de cualquier vendedor».
create or replace function public.erp_release_hold(p_hold_id uuid, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hold public.stock_holds;
begin
  select * into v_hold from public.stock_holds where id = p_hold_id for update;
  if not found then
    raise exception 'El apartado no existe.' using errcode = '23503';
  end if;
  if v_hold.status <> 'activo' then
    raise exception 'El apartado ya estaba liberado.' using errcode = '23514';
  end if;
  if not ((select private.has_permission('erp.holds.release_any'))
          or (v_hold.held_by = (select auth.uid()) and (select private.has_permission('erp.holds.manage')))) then
    raise exception 'Solo quien apartó o Gerencia pueden liberar este apartado.' using errcode = '42501';
  end if;
  update public.stock_holds
     set status = 'liberado', released_at = now(), released_by = (select auth.uid()),
         release_reason = left(nullif(trim(p_reason), ''), 500), updated_at = now()
   where id = p_hold_id;
  update public.stock_units set status = 'disponible' where id = v_hold.stock_unit_id and status = 'apartada';
end;
$$;

revoke all on function public.erp_hold_stock_unit(uuid, jsonb) from public, anon;
revoke all on function public.erp_release_hold(uuid, text) from public, anon;
grant execute on function public.erp_hold_stock_unit(uuid, jsonb) to authenticated;
grant execute on function public.erp_release_hold(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 3) Ajustes de inventario con aprobación
-- ---------------------------------------------------------------------------
create table if not exists public.inventory_adjustments (
  id uuid primary key default gen_random_uuid(),
  folio text not null unique,
  stock_unit_id uuid not null references public.stock_units (id),
  product_id uuid not null references public.products (id),
  -- Con signo, en la unidad del producto. En una baja se recalcula al aprobar (todo lo que quede).
  qty_delta numeric(14, 4) not null check (qty_delta <> 0),
  unit_code text not null references public.units_of_measure (code),
  qty_before numeric(14, 4) not null,
  write_off boolean not null default false,
  reason_code text not null references public.inventory_adjust_reasons (code),
  notes text check (char_length(notes) <= 1000),
  status text not null default 'pendiente' check (status in ('pendiente', 'aprobado', 'rechazado', 'cancelado')),
  requested_by uuid not null default auth.uid() references public.profiles (id),
  requested_at timestamptz not null default now(),
  decided_by uuid references public.profiles (id),
  decided_at timestamptz,
  decision_notes text check (char_length(decision_notes) <= 1000),
  movement_id uuid references public.inventory_movements (id),
  updated_at timestamptz not null default now()
);
create index if not exists inventory_adjustments_status_idx on public.inventory_adjustments (status, requested_at desc);
create index if not exists inventory_adjustments_unit_idx on public.inventory_adjustments (stock_unit_id);
create index if not exists inventory_adjustments_product_idx on public.inventory_adjustments (product_id);
create index if not exists inventory_adjustments_reason_idx on public.inventory_adjustments (reason_code);
create index if not exists inventory_adjustments_unit_code_idx on public.inventory_adjustments (unit_code);
create index if not exists inventory_adjustments_requested_by_idx on public.inventory_adjustments (requested_by);
create index if not exists inventory_adjustments_decided_by_idx on public.inventory_adjustments (decided_by);
create index if not exists inventory_adjustments_movement_idx on public.inventory_adjustments (movement_id);

alter table public.inventory_adjustments enable row level security;
create policy inventory_adjustments_select on public.inventory_adjustments for select to authenticated using (
  (select private.has_permission('erp.inventory.read')) or (select private.has_permission('erp.inventory.manage'))
  or (select private.has_permission('erp.inventory.adjust')) or (select private.has_permission('erp.inventory.approve'))
);

-- Aplica un ajuste aprobado: movimiento «ajuste» y, si es baja, condición «baja». Uso interno.
create or replace function private.erp_apply_adjustment(p_id uuid, p_notes text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_adj public.inventory_adjustments;
  v_unit public.stock_units;
  v_qty numeric;
  v_delta numeric;
  v_mov uuid;
begin
  select * into v_adj from public.inventory_adjustments where id = p_id for update;
  select * into v_unit from public.stock_units where id = v_adj.stock_unit_id for update;
  if v_unit.logistics_status <> 'recibida' then
    raise exception 'La placa está en tránsito: primero recíbela.' using errcode = '23514';
  end if;
  if v_unit.condition_status = 'baja' then
    raise exception 'La placa ya está dada de baja.' using errcode = '23514';
  end if;
  select coalesce(sum(qty), 0) into v_qty from public.inventory_movements where stock_unit_id = v_unit.id;
  v_delta := case when v_adj.write_off then -v_qty else v_adj.qty_delta end;
  if v_adj.write_off and v_unit.status <> 'disponible' then
    raise exception 'La placa está apartada o asignada: libérala antes de darla de baja.' using errcode = '23514';
  end if;
  if v_qty + v_delta < 0 then
    raise exception 'El ajuste dejaría la existencia en negativo (hay %).', v_qty using errcode = '23514';
  end if;
  if v_delta <> 0 then
    insert into public.inventory_movements (kind, stock_unit_id, product_id, warehouse_id, location_id, qty, unit_code, reason_code, reference, notes)
    values ('ajuste', v_unit.id, v_unit.product_id, v_unit.warehouse_id, v_unit.location_id, v_delta, v_adj.unit_code,
            v_adj.reason_code, v_adj.folio, coalesce(nullif(trim(p_notes), ''), v_adj.notes))
    returning id into v_mov;
  end if;
  if v_adj.write_off then
    update public.stock_units set condition_status = 'baja' where id = v_unit.id;
  end if;
  update public.inventory_adjustments
     set status = 'aprobado', qty_delta = case when v_delta <> 0 then v_delta else qty_delta end,
         decided_by = (select auth.uid()), decided_at = now(),
         decision_notes = left(nullif(trim(p_notes), ''), 1000), movement_id = v_mov, updated_at = now()
   where id = p_id;
end;
$$;
revoke all on function private.erp_apply_adjustment(uuid, text) from public, anon, authenticated;

-- Proponer un ajuste. p: reason_code, qty_delta (con signo) o write_off = true, notes?
-- Devuelve el id; si quien propone puede aprobar, queda aprobado y aplicado al momento.
create or replace function public.erp_request_adjustment(p_id uuid, p jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_unit public.stock_units;
  v_reason public.inventory_adjust_reasons;
  v_unit_code text;
  v_qty numeric;
  v_write_off boolean := coalesce(nullif(p ->> 'write_off', '')::boolean, false);
  v_delta numeric := nullif(p ->> 'qty_delta', '')::numeric;
  v_new uuid;
begin
  if not ((select private.has_permission('erp.inventory.adjust')) or (select private.has_permission('erp.inventory.approve'))) then
    raise exception 'No tienes permiso para proponer ajustes.' using errcode = '42501';
  end if;
  select * into v_unit from public.stock_units where id = p_id for update;
  if not found then
    raise exception 'La placa no existe.' using errcode = '23503';
  end if;
  if v_unit.logistics_status <> 'recibida' then
    raise exception 'La placa está en tránsito: primero recíbela.' using errcode = '23514';
  end if;
  if v_unit.condition_status = 'baja' then
    raise exception 'La placa ya está dada de baja.' using errcode = '23514';
  end if;
  if exists (select 1 from public.inventory_adjustments where stock_unit_id = p_id and status = 'pendiente') then
    raise exception 'Esta placa ya tiene un ajuste pendiente de aprobar.' using errcode = '23514';
  end if;
  select * into v_reason from public.inventory_adjust_reasons where code = p ->> 'reason_code' and is_active;
  if not found then
    raise exception 'Elige un motivo.' using errcode = '23514';
  end if;
  select coalesce(sum(qty), 0) into v_qty from public.inventory_movements where stock_unit_id = p_id;
  if v_write_off and v_unit.status <> 'disponible' then
    raise exception 'La placa está apartada o asignada: libérala antes de darla de baja.' using errcode = '23514';
  end if;
  if v_write_off then
    v_delta := -v_qty;
    if v_qty <= 0 then
      v_delta := -0.0001; -- sin existencia: solo cambia la condición; al aplicar no genera movimiento
    end if;
  end if;
  if v_delta is null or v_delta = 0 then
    raise exception 'Indica la cantidad a ajustar.' using errcode = '23514';
  end if;
  if (v_delta > 0 and v_reason.direction = 'salida') or (v_delta < 0 and v_reason.direction = 'entrada') then
    raise exception 'El motivo «%» no corresponde a una %.', v_reason.name, case when v_delta > 0 then 'entrada' else 'salida' end using errcode = '23514';
  end if;
  if v_qty + v_delta < 0 and not v_write_off then
    raise exception 'El ajuste dejaría la existencia en negativo (hay %).', v_qty using errcode = '23514';
  end if;
  select unit_code into v_unit_code from public.products where id = v_unit.product_id;

  insert into public.inventory_adjustments (folio, stock_unit_id, product_id, qty_delta, unit_code, qty_before, write_off, reason_code, notes)
  values (private.next_folio('ajuste'), p_id, v_unit.product_id, v_delta, v_unit_code, v_qty, v_write_off, v_reason.code,
          left(nullif(trim(p ->> 'notes'), ''), 1000))
  returning id into v_new;

  if (select private.has_permission('erp.inventory.approve')) then
    perform private.erp_apply_adjustment(v_new, null);
  end if;
  return v_new;
end;
$$;

-- Aprobar o rechazar (Dirección / Operaciones).
create or replace function public.erp_decide_adjustment(p_id uuid, p_approve boolean, p_notes text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text;
begin
  if not (select private.has_permission('erp.inventory.approve')) then
    raise exception 'No tienes permiso para aprobar ajustes.' using errcode = '42501';
  end if;
  select status into v_status from public.inventory_adjustments where id = p_id for update;
  if not found then
    raise exception 'El ajuste no existe.' using errcode = '23503';
  end if;
  if v_status <> 'pendiente' then
    raise exception 'Este ajuste ya fue %.', v_status using errcode = '23514';
  end if;
  if p_approve then
    perform private.erp_apply_adjustment(p_id, p_notes);
  else
    if nullif(trim(p_notes), '') is null then
      raise exception 'Escribe por qué se rechaza.' using errcode = '23514';
    end if;
    update public.inventory_adjustments
       set status = 'rechazado', decided_by = (select auth.uid()), decided_at = now(),
           decision_notes = left(trim(p_notes), 1000), updated_at = now()
     where id = p_id;
  end if;
end;
$$;

-- Cancelar mi propio ajuste pendiente.
create or replace function public.erp_cancel_adjustment(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.inventory_adjustments
     set status = 'cancelado', decided_by = (select auth.uid()), decided_at = now(), updated_at = now()
   where id = p_id and status = 'pendiente' and requested_by = (select auth.uid());
  if not found then
    raise exception 'Solo puedes cancelar tus ajustes pendientes.' using errcode = '42501';
  end if;
end;
$$;

revoke all on function public.erp_request_adjustment(uuid, jsonb) from public, anon;
revoke all on function public.erp_decide_adjustment(uuid, boolean, text) from public, anon;
revoke all on function public.erp_cancel_adjustment(uuid) from public, anon;
grant execute on function public.erp_request_adjustment(uuid, jsonb) to authenticated;
grant execute on function public.erp_decide_adjustment(uuid, boolean, text) to authenticated;
grant execute on function public.erp_cancel_adjustment(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 4) Vista de placas: apartado activo
-- ---------------------------------------------------------------------------
create or replace view public.v_stock_units with (security_invoker = true) as
select su.id, su.serial, su.barcode, su.product_id, su.warehouse_id, su.location_id, su.block, su.bundle, su.length_cm, su.width_cm,
       su.area_m2, su.status, su.supplier_id, su.received_on, su.notes, su.created_at, su.updated_at,
       p.sku, p.name as product_name, p.product_type, p.material, p.finish, p.thickness_mm, p.unit_code,
       w.code as warehouse_code, w.name as warehouse_name, l.code as location_code,
       (coalesce((select sum(m.qty) from public.inventory_movements m where m.stock_unit_id = su.id), 0))::numeric(14, 4) as qty_on_hand,
       su.supplier_ref,
       su.logistics_status, su.condition_status, su.is_remnant, su.supplier_barcode, su.parent_unit_id,
       pl.length_cm as pl_length_cm, pl.width_cm as pl_width_cm, coalesce(pl.qty, pl.area_m2) as pl_qty,
       rc.length_cm as rec_length_cm, rc.width_cm as rec_width_cm, coalesce(rc.qty, rc.area_m2) as rec_qty,
       h.id as hold_id, h.customer_name as hold_customer, h.held_by as hold_by, h.created_at as held_at
from public.stock_units su
join public.products p on p.id = su.product_id
left join public.warehouses w on w.id = su.warehouse_id
left join public.warehouse_locations l on l.id = su.location_id
left join public.stock_unit_measures pl on pl.stock_unit_id = su.id and pl.stage = 'packing_list'
left join public.stock_unit_measures rc on rc.stock_unit_id = su.id and rc.stage = 'recibida'
left join public.stock_holds h on h.stock_unit_id = su.id and h.status = 'activo';
grant select on public.v_stock_units to authenticated;

-- ---------------------------------------------------------------------------
-- 5) Tiempo real: mismo canal y mismos permisos que el inventario
-- ---------------------------------------------------------------------------
create or replace trigger stock_holds_realtime after insert or update on public.stock_holds
  for each row execute function private.erp_broadcast_inventory();
create or replace trigger inventory_adjustments_realtime after insert or update on public.inventory_adjustments
  for each row execute function private.erp_broadcast_inventory();

-- ---------------------------------------------------------------------------
-- 6) Avance del ERP
-- ---------------------------------------------------------------------------
update public.erp_modules set status = 'pruebas', updated_at = now() where code in ('apartados', 'ajustes') and status in ('pendiente', 'construccion');
update public.erp_module_items set done = true, updated_at = now()
 where (module_code = 'ajustes' and label in ('Ajuste con motivo', 'Aprobación'));
update public.erp_module_items set label = 'Apartar y liberar placa (sin vencimiento)', done = true, updated_at = now()
 where module_code = 'apartados' and label = 'Apartar desde cotización o pedido';
update public.erp_module_items set label = 'Liberar apartados de otros (Gerencia)', done = true, updated_at = now()
 where module_code = 'apartados' and label = 'Vencimiento automático';
update public.erp_module_items set label = 'Apartar desde cotización o pedido (Fase 2)', updated_at = now()
 where module_code = 'apartados' and label = 'Aviso antes de vencer';