-- Compras con control (parte 1): requisiciones, autorización de OC por monto y cierre.
--
-- * Requisición: lo que hay que comprar. Se crea sola al confirmar un pedido con renglones «sobre pedido»;
--   Gerencia de ventas y Compras crean las de reposición. Compras arma la OC con una o varias.
--   Estado calculado: por comprar (falta cantidad) · en OC · cerrada (todo recibido) · cancelada.
-- * Autorización: al emitir, la OC pasa a «por autorizar» según su total en pesos y los rangos de
--   Configuración → Compras. Sin rangos, la autoriza Gerencia de ventas. Dirección puede autorizar cualquiera.
-- * Cierre: la OC se cierra sola cuando se recibió todo; si Compras la cierra antes (o la cancela), lo que
--   faltó vuelve a su requisición como «por comprar».

-- ------------------------------------------------------------------ permisos y serie
insert into public.role_permissions (role_id, permission_code)
select r.id, 'erp.purchasing.approve' from public.roles r where r.code = 'gerencia_ventas'
on conflict do nothing;

insert into public.document_series (doc_type, name, prefix, next_number, padding, is_active)
values ('requisicion', 'Requisición de compra', 'REQ', 1, 4, true)
on conflict (doc_type) do nothing;

create or replace function private.user_has_role(p_code text)
returns boolean language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id join public.profiles p on p.id = ur.user_id
                  where ur.user_id = (select auth.uid()) and p.is_active and r.code = p_code);
$$;

-- Usuarios activos con un permiso (para avisos).
create or replace function private.users_with_permission(p_code text)
returns setof uuid language sql stable security definer set search_path to '' as $$
  select distinct ur.user_id from public.user_roles ur
    join public.role_permissions rp on rp.role_id = ur.role_id and rp.permission_code = p_code
    join public.profiles p on p.id = ur.user_id and p.is_active;
$$;

-- ------------------------------------------------------------------ requisiciones
create table if not exists public.purchase_requisitions (
  id uuid primary key default gen_random_uuid(),
  folio text not null unique,
  source text not null check (source in ('pedido', 'reposicion')),
  sales_order_id uuid references public.sales_orders(id),
  sales_order_line_id uuid unique references public.sales_order_lines(id),
  product_id uuid references public.products(id),
  description text not null check (char_length(trim(description)) between 1 and 300),
  unit_code text not null references public.units_of_measure(code),
  qty numeric not null check (qty > 0),
  qty_covered numeric not null default 0,
  supplier_id uuid references public.accounts(id),
  needed_by date,
  notes text check (char_length(notes) <= 1000),
  status text not null default 'por_comprar' check (status in ('por_comprar', 'en_oc', 'cerrada', 'cancelada')),
  cancel_reason text check (char_length(cancel_reason) <= 500),
  cancelled_at timestamptz,
  cancelled_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) default auth.uid(),
  updated_at timestamptz not null default now(),
  check ((source = 'pedido') = (sales_order_line_id is not null))
);
create index if not exists purchase_requisitions_status_idx on public.purchase_requisitions (status, created_at desc);
create index if not exists purchase_requisitions_order_idx on public.purchase_requisitions (sales_order_id);

alter table public.purchase_requisitions enable row level security;
drop policy if exists purchase_requisitions_select on public.purchase_requisitions;
create policy purchase_requisitions_select on public.purchase_requisitions for select to authenticated
  using ((select private.can_read_purchasing()) or (select private.has_permission('erp.orders.read')));
grant select on public.purchase_requisitions to authenticated;

alter table public.purchase_order_lines add column if not exists requisition_id uuid references public.purchase_requisitions(id);
create index if not exists purchase_order_lines_requisition_idx on public.purchase_order_lines (requisition_id) where requisition_id is not null;
grant select (requisition_id) on public.purchase_order_lines to authenticated;

-- ------------------------------------------------------------------ autorización por monto
create table if not exists public.purchase_approval_rules (
  id uuid primary key default gen_random_uuid(),
  min_mxn numeric not null unique check (min_mxn >= 0),
  approver_role text references public.roles(code),  -- null = no necesita autorización
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) default auth.uid()
);
alter table public.purchase_approval_rules enable row level security;
drop policy if exists purchase_approval_rules_select on public.purchase_approval_rules;
create policy purchase_approval_rules_select on public.purchase_approval_rules for select to authenticated
  using ((select private.can_read_purchasing()) or (select private.has_permission('erp.config.manage')) or (select private.has_permission('admin.config.manage')));
grant select on public.purchase_approval_rules to authenticated;

alter table public.purchase_orders drop constraint if exists purchase_orders_status_check;
alter table public.purchase_orders add constraint purchase_orders_status_check
  check (status in ('borrador', 'por_autorizar', 'emitida', 'parcial', 'recibida', 'cerrada', 'cancelada'));
alter table public.purchase_orders
  add column if not exists approval_role text,
  add column if not exists approval_total_mxn numeric,
  add column if not exists approval_requested_at timestamptz,
  add column if not exists approval_requested_by uuid references auth.users(id),
  add column if not exists approved_at timestamptz,
  add column if not exists approved_by uuid references auth.users(id),
  add column if not exists approval_comment text check (char_length(approval_comment) <= 500),
  add column if not exists rejected_at timestamptz,
  add column if not exists rejected_by uuid references auth.users(id),
  add column if not exists reject_reason text check (char_length(reject_reason) <= 500);
-- El total en pesos no se da con SELECT (es un importe de compra): solo quien ve costos lo calcula en pantalla.
grant select (approval_role, approval_requested_at, approval_requested_by, approved_at, approved_by, approval_comment,
              rejected_at, rejected_by, reject_reason) on public.purchase_orders to authenticated;

-- Qué rol autoriza un total en pesos. Sin rangos: Gerencia de ventas. Devuelve null si no necesita autorización.
create or replace function private.erp_po_approver(p_total_mxn numeric)
returns text language plpgsql stable security definer set search_path to '' as $$
declare v_role text; v_found boolean;
begin
  select approver_role, true into v_role, v_found from public.purchase_approval_rules
   where min_mxn <= p_total_mxn order by min_mxn desc limit 1;
  if not coalesce(v_found, false) then return 'gerencia_ventas'; end if;
  return v_role;
end $$;

create or replace function private.erp_po_can_approve(p_role text)
returns boolean language sql stable security definer set search_path to '' as $$
  select (select private.has_permission('erp.purchasing.approve'))
     and ((select private.user_has_role(p_role)) or (select private.user_has_role('direccion')));
$$;

-- ------------------------------------------------------------------ cantidades y estado de requisiciones
create or replace function private.erp_po_line_received(p_line uuid)
returns numeric language sql stable security definer set search_path to '' as $$
  select coalesce(sum(coalesce(m.qty, sl.billed_qty)), 0)
    from public.supplier_invoice_lines sl
    join public.supplier_invoices si on si.id = sl.sipl_id and si.status = 'recibida'
    left join lateral (
      select sum(coalesce(rc.qty, rc.area_m2)) qty from public.stock_units su
        join public.stock_unit_measures rc on rc.stock_unit_id = su.id and rc.stage = 'recibida'
       where su.supplier_invoice_line_id = sl.id) m on true
   where sl.po_line_id = p_line;
$$;

-- Cubierto = lo pedido en OC vigentes + lo recibido en OC cerradas. Devuelve el estado nuevo.
create or replace function private.erp_req_recalc(p_req uuid)
returns text language plpgsql security definer set search_path to '' as $$
declare v_r public.purchase_requisitions; v_cov numeric; v_open boolean; v_status text;
begin
  select * into v_r from public.purchase_requisitions where id = p_req for update;
  if not found or v_r.cancelled_at is not null then return v_r.status; end if;  -- cancelada o cerrada a mano
  select coalesce(sum(case when o.status in ('borrador', 'por_autorizar', 'emitida', 'parcial', 'recibida') then l.qty
                           when o.status = 'cerrada' then least(l.qty, private.erp_po_line_received(l.id))
                           else 0 end), 0),
         coalesce(bool_or(o.status in ('borrador', 'por_autorizar', 'emitida', 'parcial', 'recibida')), false)
    into v_cov, v_open
    from public.purchase_order_lines l join public.purchase_orders o on o.id = l.po_id
   where l.requisition_id = p_req;
  v_status := case when v_cov >= v_r.qty * 0.9999 then case when v_open then 'en_oc' else 'cerrada' end else 'por_comprar' end;
  if v_cov is distinct from v_r.qty_covered or v_status <> v_r.status then
    update public.purchase_requisitions set qty_covered = v_cov, status = v_status, updated_at = now() where id = p_req;
  end if;
  return v_status;
end $$;

create or replace function private.erp_po_lines_req_sync()
returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if tg_op in ('UPDATE', 'DELETE') and old.requisition_id is not null then perform private.erp_req_recalc(old.requisition_id); end if;
  if tg_op in ('INSERT', 'UPDATE') and new.requisition_id is not null and new.requisition_id is distinct from (case when tg_op = 'UPDATE' then old.requisition_id end) then
    perform private.erp_req_recalc(new.requisition_id);
  elsif tg_op = 'UPDATE' and new.requisition_id is not null and new.qty is distinct from old.qty then
    perform private.erp_req_recalc(new.requisition_id);
  end if;
  return null;
end $$;
drop trigger if exists purchase_order_lines_req_sync on public.purchase_order_lines;
create trigger purchase_order_lines_req_sync after insert or update of requisition_id, qty or delete on public.purchase_order_lines
  for each row execute function private.erp_po_lines_req_sync();

-- La OC se cierra sola cuando se recibió todo.
create or replace function private.erp_po_autoclose()
returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if new.status = 'recibida' and old.status is distinct from 'recibida' then
    new.status := 'cerrada';
    new.closed_at := now();
    new.closed_by := auth.uid();
    new.close_reason := 'Se recibió todo.';
  end if;
  return new;
end $$;
drop trigger if exists purchase_orders_autoclose on public.purchase_orders;
create trigger purchase_orders_autoclose before update of status on public.purchase_orders
  for each row execute function private.erp_po_autoclose();

-- Al cambiar de estado una OC, sus requisiciones se recalculan; si quedó cantidad pendiente al cerrar o
-- cancelar, se avisa a Compras y al vendedor del pedido.
create or replace function private.erp_po_status_reqs()
returns trigger language plpgsql security definer set search_path to '' as $$
declare r record; v_status text;
begin
  if new.status is not distinct from old.status then return null; end if;
  for r in select distinct q.id, q.folio, q.qty, q.description, q.unit_code, q.sales_order_id
             from public.purchase_order_lines l join public.purchase_requisitions q on q.id = l.requisition_id
            where l.po_id = new.id loop
    v_status := private.erp_req_recalc(r.id);
    if new.status in ('cerrada', 'cancelada') and v_status = 'por_comprar' then
      insert into public.notifications (user_id, kind, title, body, link, entity, entity_id)
      select distinct u, 'sistema', 'Requisición otra vez por comprar',
             r.folio || ' · ' || r.description || ' · la OC ' || new.folio || ' se ' || case when new.status = 'cancelada' then 'canceló' else 'cerró' end || ' sin cubrirla',
             '/erp/purchases/requisiciones', 'purchase_requisition', r.id
        from (select private.users_with_permission('erp.purchasing.manage') u
              union select o.owner_id from public.sales_orders o where o.id = r.sales_order_id) t
       where u is not null;
    end if;
  end loop;
  return null;
end $$;
drop trigger if exists purchase_orders_status_reqs on public.purchase_orders;
create trigger purchase_orders_status_reqs after update of status on public.purchase_orders
  for each row execute function private.erp_po_status_reqs();

-- ------------------------------------------------------------------ requisiciones desde pedidos
create or replace function private.erp_req_from_order()
returns trigger language plpgsql security definer set search_path to '' as $$
declare l record; v_n int := 0; v_busy int;
begin
  if new.status = 'confirmado' and (tg_op = 'INSERT' or old.status is distinct from 'confirmado') then
    for l in select sol.id, sol.product_id, sol.description, sol.unit_code, sol.qty, sol.purchasing_note, p.preferred_supplier_id
               from public.sales_order_lines sol left join public.products p on p.id = sol.product_id
              where sol.order_id = new.id and sol.line_kind = 'sobre_pedido'
                and not exists (select 1 from public.purchase_requisitions q where q.sales_order_line_id = sol.id)
              order by sol.position loop
      insert into public.purchase_requisitions (folio, source, sales_order_id, sales_order_line_id, product_id, description, unit_code, qty, supplier_id, needed_by, notes)
      values (private.next_folio('requisicion'), 'pedido', new.id, l.id, l.product_id, l.description, l.unit_code, l.qty, l.preferred_supplier_id,
              new.requested_date, l.purchasing_note);
      v_n := v_n + 1;
    end loop;
    if v_n > 0 then
      insert into public.notifications (user_id, kind, title, body, link, entity, entity_id)
      select u, 'sistema', 'Material por comprar',
             'Pedido ' || new.folio || ' · ' || v_n || case when v_n = 1 then ' requisición nueva' else ' requisiciones nuevas' end,
             '/erp/purchases/requisiciones', 'sales_order', new.id
        from private.users_with_permission('erp.purchasing.manage') u;
    end if;
  elsif tg_op = 'UPDATE' and new.status = 'cancelado' and old.status is distinct from 'cancelado' then
    update public.purchase_requisitions set status = 'cancelada', cancel_reason = 'Se canceló el pedido.', cancelled_at = now(), cancelled_by = auth.uid(), updated_at = now()
     where sales_order_id = new.id and status = 'por_comprar' and qty_covered = 0;
    select count(*) into v_busy from public.purchase_requisitions where sales_order_id = new.id and status in ('por_comprar', 'en_oc');
    if v_busy > 0 then
      insert into public.notifications (user_id, kind, title, body, link, entity, entity_id)
      select u, 'sistema', 'Pedido cancelado con material en OC',
             'Pedido ' || new.folio || ' · revisa ' || v_busy || case when v_busy = 1 then ' requisición que ya está' else ' requisiciones que ya están' end || ' en una OC',
             '/erp/purchases/requisiciones', 'sales_order', new.id
        from private.users_with_permission('erp.purchasing.manage') u;
    end if;
  end if;
  return null;
end $$;
drop trigger if exists sales_orders_requisitions on public.sales_orders;
create trigger sales_orders_requisitions after insert or update of status on public.sales_orders
  for each row execute function private.erp_req_from_order();

-- ------------------------------------------------------------------ RPC de requisiciones
create or replace function public.erp_req_create(p jsonb)
returns uuid language plpgsql security definer set search_path to '' as $$
declare v_id uuid; v_p public.products;
begin
  if not ((select private.has_permission('erp.purchasing.manage')) or (select private.has_permission('erp.purchasing.approve'))) then
    raise exception 'Las requisiciones de reposición las crean Compras y Gerencia de ventas.' using errcode = '42501';
  end if;
  select * into v_p from public.products where id = nullif(p ->> 'product_id', '')::uuid;
  if not found then raise exception 'Elige el producto.' using errcode = '23514'; end if;
  if coalesce((p ->> 'qty')::numeric, 0) <= 0 then raise exception 'Escribe la cantidad.' using errcode = '23514'; end if;
  insert into public.purchase_requisitions (folio, source, product_id, description, unit_code, qty, supplier_id, needed_by, notes)
  values (private.next_folio('requisicion'), 'reposicion', v_p.id, left(coalesce(nullif(trim(p ->> 'description'), ''), v_p.name), 300), v_p.unit_code,
          (p ->> 'qty')::numeric, coalesce(nullif(p ->> 'supplier_id', '')::uuid, v_p.preferred_supplier_id),
          nullif(p ->> 'needed_by', '')::date, left(nullif(trim(p ->> 'notes'), ''), 1000))
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.erp_req_cancel(p_req uuid, p_reason text)
returns void language plpgsql security definer set search_path to '' as $$
declare v_r public.purchase_requisitions;
begin
  if not ((select private.has_permission('erp.purchasing.manage')) or (select private.has_permission('erp.purchasing.approve'))) then
    raise exception 'Las requisiciones las manejan Compras y Gerencia de ventas.' using errcode = '42501';
  end if;
  if nullif(trim(p_reason), '') is null then raise exception 'Escribe el motivo.' using errcode = '23514'; end if;
  select * into v_r from public.purchase_requisitions where id = p_req for update;
  if not found then raise exception 'La requisición no existe.' using errcode = '23503'; end if;
  if v_r.status <> 'por_comprar' then raise exception 'Solo se cancela una requisición por comprar.' using errcode = '23514'; end if;
  if exists (select 1 from public.purchase_order_lines l join public.purchase_orders o on o.id = l.po_id
              where l.requisition_id = p_req and o.status not in ('cerrada', 'cancelada')) then
    raise exception 'La requisición está en una OC abierta: quítala de la OC primero.' using errcode = '23514';
  end if;
  -- Si ya se recibió una parte, queda cerrada con lo recibido; si no, cancelada.
  update public.purchase_requisitions set status = case when qty_covered > 0 then 'cerrada' else 'cancelada' end,
         cancel_reason = left(trim(p_reason), 500), cancelled_at = now(), cancelled_by = auth.uid(), updated_at = now()
   where id = p_req;
end $$;

-- ------------------------------------------------------------------ OC: guardar con requisiciones
create or replace function public.erp_po_save(p_po uuid, p jsonb)
 returns uuid language plpgsql security definer set search_path to '' as $function$
declare
  v_id uuid := p_po;
  v_status text;
  v_supplier uuid := nullif(p ->> 'supplier_id', '')::uuid;
  v_l jsonb;
  v_pos int := 0;
  v_wh uuid;
  v_req public.purchase_requisitions;
begin
  if not (select private.has_permission('erp.purchasing.manage')) then
    raise exception 'Las órdenes de compra las maneja Compras.' using errcode = '42501';
  end if;
  if v_supplier is null or not exists (select 1 from public.accounts where id = v_supplier and is_supplier and is_active) then
    raise exception 'Elige un proveedor activo.' using errcode = '23514';
  end if;
  if coalesce(p ->> 'currency_code', '') not in (select code from public.currencies where is_active) then
    raise exception 'Moneda inválida.' using errcode = '23514';
  end if;
  if jsonb_array_length(coalesce(p -> 'lines', '[]'::jsonb)) = 0 then
    raise exception 'Agrega al menos un renglón.' using errcode = '23514';
  end if;
  select id into v_wh from public.warehouses where is_active and holds_stock order by code limit 1;

  if v_id is null then
    insert into public.purchase_orders (folio, supplier_id, currency_code, created_by, updated_by)
    values (private.next_number('orden_compra')::text, v_supplier, p ->> 'currency_code', auth.uid(), auth.uid())
    returning id into v_id;
  else
    select status into v_status from public.purchase_orders where id = v_id for update;
    if not found then raise exception 'La OC no existe.' using errcode = '23503'; end if;
    if v_status <> 'borrador' then raise exception 'La OC ya se emitió: no se editan sus renglones.' using errcode = '23514'; end if;
  end if;

  update public.purchase_orders set
    supplier_id = v_supplier,
    currency_code = p ->> 'currency_code',
    exchange_rate = case when p ->> 'currency_code' = 'MXN' then null else nullif(p ->> 'exchange_rate', '')::numeric end,
    tax_code = coalesce(nullif(p ->> 'tax_code', ''), 'IVA16'),
    payment_terms_text = left(nullif(trim(p ->> 'payment_terms_text'), ''), 200),
    purchase_warehouse_id = coalesce(nullif(p ->> 'purchase_warehouse_id', '')::uuid, v_wh),
    ship_to_warehouse_id = coalesce(nullif(p ->> 'ship_to_warehouse_id', '')::uuid, v_wh),
    sales_order_id = nullif(p ->> 'sales_order_id', '')::uuid,
    supplier_so = left(nullif(trim(p ->> 'supplier_so'), ''), 80),
    requested_ship_date = nullif(p ->> 'requested_ship_date', '')::date,
    notes = left(nullif(trim(p ->> 'notes'), ''), 2000),
    internal_notes = left(nullif(trim(p ->> 'internal_notes'), ''), 2000)
  where id = v_id;

  delete from public.purchase_order_lines where po_id = v_id; -- solo en borrador: aún no hay nada ligado
  for v_l in select * from jsonb_array_elements(p -> 'lines') loop
    v_pos := v_pos + 10;
    if coalesce((v_l ->> 'qty')::numeric, 0) <= 0 then raise exception 'Cada renglón necesita cantidad mayor a 0.' using errcode = '23514'; end if;
    if coalesce((v_l ->> 'unit_cost')::numeric, -1) < 0 then raise exception 'El costo no puede ser negativo.' using errcode = '23514'; end if;
    v_req := null;
    if nullif(v_l ->> 'requisition_id', '') is not null then
      select * into v_req from public.purchase_requisitions where id = (v_l ->> 'requisition_id')::uuid;
      if not found or v_req.status = 'cancelada' then raise exception 'Una requisición del renglón ya no está vigente.' using errcode = '23514'; end if;
      if v_req.product_id is not null and v_req.product_id is distinct from nullif(v_l ->> 'product_id', '')::uuid then
        raise exception 'El renglón de % debe ser el mismo producto de la requisición.', v_req.folio using errcode = '23514';
      end if;
    end if;
    insert into public.purchase_order_lines (po_id, position, line_kind, product_id, description, unit_code, qty, unit_cost, sales_order_line_id, eta, notes, requisition_id)
    values (v_id, v_pos, coalesce(nullif(v_l ->> 'line_kind', ''), case when nullif(v_l ->> 'product_id', '') is null then 'cargo' else 'producto' end),
            nullif(v_l ->> 'product_id', '')::uuid, left(trim(v_l ->> 'description'), 300), v_l ->> 'unit_code',
            (v_l ->> 'qty')::numeric, (v_l ->> 'unit_cost')::numeric,
            coalesce(v_req.sales_order_line_id, nullif(v_l ->> 'sales_order_line_id', '')::uuid),
            nullif(v_l ->> 'eta', '')::date, left(nullif(trim(v_l ->> 'notes'), ''), 500), v_req.id);
  end loop;
  perform private.erp_po_recalc(v_id);
  return v_id;
end $function$;

-- ------------------------------------------------------------------ OC: emitir, autorizar, rechazar
drop function if exists public.erp_po_issue(uuid);
create function public.erp_po_issue(p_po uuid)
returns text language plpgsql security definer set search_path to '' as $$
declare v_po public.purchase_orders; v_mxn numeric; v_role text; v_role_name text;
begin
  if not (select private.has_permission('erp.purchasing.manage')) then raise exception 'Las órdenes de compra las maneja Compras.' using errcode = '42501'; end if;
  select * into v_po from public.purchase_orders where id = p_po for update;
  if not found or v_po.status <> 'borrador' then raise exception 'Solo se emite una OC en borrador.' using errcode = '23514'; end if;
  perform private.erp_po_recalc(p_po);
  select * into v_po from public.purchase_orders where id = p_po;
  if v_po.currency_code <> 'MXN' and coalesce(v_po.exchange_rate, 0) <= 0 then
    raise exception 'Falta el tipo de cambio de la OC.' using errcode = '23514';
  end if;
  v_mxn := round(v_po.total * case when v_po.currency_code = 'MXN' then 1 else v_po.exchange_rate end, 2);
  v_role := private.erp_po_approver(v_mxn);

  if v_role is null then
    update public.purchase_orders set status = 'emitida', issued_at = now(), issued_by = auth.uid(), approval_total_mxn = v_mxn, updated_at = now() where id = p_po;
    return 'emitida';
  end if;

  update public.purchase_orders set status = 'por_autorizar', approval_role = v_role, approval_total_mxn = v_mxn,
         approval_requested_at = now(), approval_requested_by = auth.uid(), approved_at = null, approved_by = null, approval_comment = null,
         updated_at = now()
   where id = p_po;
  select name into v_role_name from public.roles where code = v_role;
  insert into public.notifications (user_id, kind, title, body, link, entity, entity_id, actor_id)
  select distinct ur.user_id, 'sistema', 'OC por autorizar',
         'OC ' || v_po.folio || ' · ' || coalesce((select coalesce(a.trade_name, a.legal_name) from public.accounts a where a.id = v_po.supplier_id), '') || ' · la autoriza ' || coalesce(v_role_name, v_role),
         '/erp/purchases/ordenes/' || p_po, 'purchase_order', p_po, auth.uid()
    from public.user_roles ur join public.roles r on r.id = ur.role_id join public.profiles pr on pr.id = ur.user_id and pr.is_active
   where r.code = v_role and ur.user_id is distinct from auth.uid();
  return 'por_autorizar';
end $$;

create or replace function public.erp_po_approve(p_po uuid, p_comment text)
returns void language plpgsql security definer set search_path to '' as $$
declare v_po public.purchase_orders;
begin
  select * into v_po from public.purchase_orders where id = p_po for update;
  if not found then raise exception 'La OC no existe.' using errcode = '23503'; end if;
  if v_po.status <> 'por_autorizar' then raise exception 'La OC no está por autorizar.' using errcode = '23514'; end if;
  if not private.erp_po_can_approve(v_po.approval_role) then
    raise exception 'Esta OC la autoriza %.', coalesce((select name from public.roles where code = v_po.approval_role), v_po.approval_role) using errcode = '42501';
  end if;
  update public.purchase_orders set status = 'emitida', issued_at = now(), issued_by = coalesce(approval_requested_by, auth.uid()),
         approved_at = now(), approved_by = auth.uid(), approval_comment = left(nullif(trim(p_comment), ''), 500), updated_at = now()
   where id = p_po;
  insert into public.notifications (user_id, kind, title, body, link, entity, entity_id, actor_id)
  select v_po.approval_requested_by, 'sistema', 'OC autorizada', 'OC ' || v_po.folio || ' ya está emitida' || coalesce(' · ' || nullif(trim(p_comment), ''), ''),
         '/erp/purchases/ordenes/' || p_po, 'purchase_order', p_po, auth.uid()
   where v_po.approval_requested_by is not null and v_po.approval_requested_by is distinct from auth.uid();
end $$;

create or replace function public.erp_po_reject(p_po uuid, p_reason text)
returns void language plpgsql security definer set search_path to '' as $$
declare v_po public.purchase_orders;
begin
  if nullif(trim(p_reason), '') is null then raise exception 'Escribe por qué se rechaza.' using errcode = '23514'; end if;
  select * into v_po from public.purchase_orders where id = p_po for update;
  if not found then raise exception 'La OC no existe.' using errcode = '23503'; end if;
  if v_po.status <> 'por_autorizar' then raise exception 'La OC no está por autorizar.' using errcode = '23514'; end if;
  if not private.erp_po_can_approve(v_po.approval_role) then
    raise exception 'Esta OC la autoriza %.', coalesce((select name from public.roles where code = v_po.approval_role), v_po.approval_role) using errcode = '42501';
  end if;
  update public.purchase_orders set status = 'borrador', rejected_at = now(), rejected_by = auth.uid(), reject_reason = left(trim(p_reason), 500), updated_at = now()
   where id = p_po;
  insert into public.notifications (user_id, kind, title, body, link, entity, entity_id, actor_id)
  select v_po.approval_requested_by, 'sistema', 'OC rechazada', 'OC ' || v_po.folio || ' regresó a borrador · ' || left(trim(p_reason), 200),
         '/erp/purchases/ordenes/' || p_po, 'purchase_order', p_po, auth.uid()
   where v_po.approval_requested_by is not null and v_po.approval_requested_by is distinct from auth.uid();
end $$;

-- Compras la regresa a borrador para corregirla antes de que la autoricen.
create or replace function public.erp_po_withdraw(p_po uuid)
returns void language plpgsql security definer set search_path to '' as $$
declare v_status text;
begin
  if not (select private.has_permission('erp.purchasing.manage')) then raise exception 'Las órdenes de compra las maneja Compras.' using errcode = '42501'; end if;
  select status into v_status from public.purchase_orders where id = p_po for update;
  if v_status is distinct from 'por_autorizar' then raise exception 'La OC no está por autorizar.' using errcode = '23514'; end if;
  update public.purchase_orders set status = 'borrador', approval_requested_at = null, approval_requested_by = null, approval_role = null, updated_at = now() where id = p_po;
end $$;

-- ------------------------------------------------------------------ rangos de autorización
create or replace function public.erp_po_approval_rules_save(p jsonb)
returns void language plpgsql security definer set search_path to '' as $$
declare v jsonb;
begin
  if not ((select private.has_permission('erp.config.manage')) or (select private.has_permission('admin.config.manage'))) then
    raise exception 'Los rangos de autorización los cambia Configuración.' using errcode = '42501';
  end if;
  if jsonb_typeof(p) <> 'array' or jsonb_array_length(p) > 10 then raise exception 'Rangos inválidos.' using errcode = '23514'; end if;
  delete from public.purchase_approval_rules where true;
  for v in select * from jsonb_array_elements(p) loop
    if coalesce((v ->> 'min_mxn')::numeric, -1) < 0 then raise exception 'Cada rango necesita un monto desde (0 o más).' using errcode = '23514'; end if;
    if nullif(v ->> 'approver_role', '') is not null and not exists (select 1 from public.roles where code = v ->> 'approver_role') then
      raise exception 'Rol inválido.' using errcode = '23514';
    end if;
    insert into public.purchase_approval_rules (min_mxn, approver_role) values ((v ->> 'min_mxn')::numeric, nullif(v ->> 'approver_role', ''));
  end loop;
exception when unique_violation then
  raise exception 'Dos rangos empiezan en el mismo monto.' using errcode = '23514';
end $$;

-- ------------------------------------------------------------------ tiempo real
create or replace function private.erp_broadcast_purchasing()
returns trigger language plpgsql security definer set search_path to '' as $function$
declare v_j jsonb; v_rec jsonb;
begin
  begin
    v_j := to_jsonb(new);
    v_rec := jsonb_strip_nulls(jsonb_build_object('id', v_j -> 'id', 'po_id', v_j -> 'po_id', 'sipl_id', v_j -> 'sipl_id',
                                                  'status', v_j -> 'status', 'transit_status', v_j -> 'transit_status'));
    perform realtime.send(jsonb_build_object('operation', tg_op, 'table', tg_table_name, 'record', v_rec), tg_op, 'erp:purchasing:all', true);
  exception when others then null;
  end;
  return null;
end $function$;
drop trigger if exists purchase_requisitions_realtime on public.purchase_requisitions;
create trigger purchase_requisitions_realtime after insert or update on public.purchase_requisitions
  for each row execute function private.erp_broadcast_purchasing();
drop trigger if exists purchase_requisitions_audit on public.purchase_requisitions;
create trigger purchase_requisitions_audit after insert or update or delete on public.purchase_requisitions
  for each row execute function private.audit_row();

revoke all on function public.erp_req_create(jsonb), public.erp_req_cancel(uuid, text), public.erp_po_issue(uuid), public.erp_po_approve(uuid, text),
  public.erp_po_reject(uuid, text), public.erp_po_withdraw(uuid), public.erp_po_approval_rules_save(jsonb) from public, anon;
grant execute on function public.erp_req_create(jsonb), public.erp_req_cancel(uuid, text), public.erp_po_issue(uuid), public.erp_po_approve(uuid, text),
  public.erp_po_reject(uuid, text), public.erp_po_withdraw(uuid), public.erp_po_approval_rules_save(jsonb) to authenticated;
revoke all on function private.erp_req_recalc(uuid), private.erp_po_line_received(uuid), private.erp_po_approver(numeric),
  private.erp_po_can_approve(text), private.user_has_role(text), private.users_with_permission(text) from public, anon, authenticated;
