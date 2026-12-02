-- =============================================================================
-- Pruebas de escenarios críticos en la base (ADR-051)
-- Se corren en Supabase → SQL Editor. TODO va dentro de una transacción que termina en ROLLBACK:
-- no deja ningún dato. Si un escenario falla, se detiene con «FALLÓ: …»; si todo pasa, muestra «OK» por escenario.
-- Usa los usuarios de prueba que ya existen por rol (Vendedor, Gerencia de ventas, Finanzas) y el pedido de prueba.
-- =============================================================================
begin;

create or replace function pg_temp.ok(p_cond boolean, p_msg text) returns void language plpgsql as $$
begin
  if p_cond is distinct from true then raise exception 'FALLÓ: %', p_msg; end if;
  raise notice 'OK · %', p_msg;
end $$;

-- Actuar como una persona con un rol (auth.uid() lee el «sub» de la sesión simulada).
create or replace function pg_temp.como(p_role text) returns uuid language plpgsql as $$
declare v uuid;
begin
  select ur.user_id into v from public.user_roles ur join public.roles r on r.id = ur.role_id join public.profiles p on p.id = ur.user_id
   where r.name = p_role and p.is_active order by p.created_at limit 1;
  if v is null then raise exception 'No hay un usuario activo con el rol «%» para la prueba.', p_role; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v::text, true);
  return v;
end $$;

-- ---------------------------------------------------------------------------
-- 1) Una placa dañada no pasa a un pedido (salvo Gerencia, y queda registrado)
-- ---------------------------------------------------------------------------
do $$
declare v_line public.sales_order_lines; v_unit uuid; v_failed boolean := false;
begin
  select l.* into v_line from public.sales_order_lines l join public.sales_orders o on o.id = l.order_id
   where o.status in ('por_confirmar', 'confirmado') and l.product_id is not null
     and exists (select 1 from public.stock_units su where su.product_id = l.product_id and su.status = 'disponible' and su.logistics_status = 'recibida')
   limit 1;
  if v_line.id is null then raise notice 'SALTADA · 1) no hay pedido abierto con placas disponibles de su material'; return; end if;
  select su.id into v_unit from public.stock_units su
   where su.product_id = v_line.product_id and su.status = 'disponible' and su.logistics_status = 'recibida'
     and (select coalesce(sum(qty), 0) from public.inventory_movements m where m.stock_unit_id = su.id) > 0 limit 1;
  update public.stock_units set condition_status = 'danada' where id = v_unit;

  perform pg_temp.como('Vendedor');
  begin
    perform private.erp_order_allocate_unit(v_line, null, 'PRUEBA', v_unit);
  exception when others then v_failed := sqlerrm like '%dañada%';
  end;
  perform pg_temp.ok(v_failed, '1a) un vendedor no puede asignar una placa dañada');

  perform pg_temp.como('Gerencia de ventas');
  perform private.erp_order_allocate_unit(v_line, null, 'PRUEBA', v_unit);
  perform pg_temp.ok((select condition_override = 'danada' from public.sales_order_allocations where stock_unit_id = v_unit order by allocated_at desc limit 1),
                     '1b) Gerencia sí puede y la asignación registra que estaba dañada');
end $$;

-- ---------------------------------------------------------------------------
-- 2) El mismo anticipo enviado dos veces se registra una sola vez
-- 3) Anular un anticipo: con material entregado el pedido sigue confirmado; sin entrega vuelve a «por confirmar»
-- ---------------------------------------------------------------------------
do $$
declare v_order public.sales_orders; v_key uuid := gen_random_uuid(); v_a uuid; v_b uuid; v_n int; v_delivered boolean;
begin
  select * into v_order from public.sales_orders where status in ('por_confirmar', 'confirmado') order by created_at limit 1;
  if v_order.id is null then raise notice 'SALTADA · 2) y 3) no hay pedido abierto'; return; end if;
  perform pg_temp.como('Finanzas');
  v_a := public.erp_order_add_payment(v_order.id, jsonb_build_object('amount', 1, 'method', 'transferencia', 'request_key', v_key));
  v_b := public.erp_order_add_payment(v_order.id, jsonb_build_object('amount', 1, 'method', 'transferencia', 'request_key', v_key));
  select count(*) into v_n from public.sales_order_payments where order_id = v_order.id and request_key = v_key;
  perform pg_temp.ok(v_a = v_b and v_n = 1, '2) un doble envío con la misma llave deja un solo anticipo');

  -- Anular todos los anticipos vigentes del pedido.
  perform public.erp_order_void_payment(p.id, 'Prueba automática') from public.sales_order_payments p where p.order_id = v_order.id and p.status = 'registrado';
  select exists (select 1 from public.sales_deliveries d where d.order_id = v_order.id and d.status = 'entregada') into v_delivered;
  if v_delivered then
    perform pg_temp.ok((select status = 'confirmado' from public.sales_orders where id = v_order.id), '3a) con material entregado, el pedido sigue confirmado al anular');
  elsif v_order.status = 'confirmado' then
    perform pg_temp.ok((select status = 'por_confirmar' from public.sales_orders where id = v_order.id), '3b) sin entregas y sin anticipo, el pedido vuelve a «por confirmar»');
  else
    raise notice 'SALTADA · 3) el pedido de prueba no estaba confirmado';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 4) Un vendedor no ve costos de compra ni costos de placas
-- ---------------------------------------------------------------------------
do $$
declare v_n int; v_denied boolean := false;
begin
  perform pg_temp.como('Vendedor');
  set local role authenticated;
  select count(*) into v_n from public.stock_unit_costs;
  begin
    perform unit_cost from public.purchase_order_lines limit 1;
  exception when insufficient_privilege then v_denied := true;
  end;
  reset role;
  perform pg_temp.ok(v_n = 0, '4a) el vendedor no lee costos de placas');
  perform pg_temp.ok(v_denied, '4b) el vendedor no puede leer el costo de las OC');
end $$;

-- ---------------------------------------------------------------------------
-- 5) CRM: la actividad y el cambio de etapa del lead van juntos
-- ---------------------------------------------------------------------------
do $$
declare v_lead uuid; v_user uuid;
begin
  select l.id, l.owner_id into v_lead, v_user from public.leads l
    join public.user_roles ur on ur.user_id = l.owner_id join public.roles r on r.id = ur.role_id and r.name = 'Vendedor'
   where l.stage = 'por_contactar' limit 1;
  if v_lead is null then raise notice 'SALTADA · 5) no hay leads por contactar de un vendedor'; return; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_user, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_user::text, true);
  set local role authenticated;
  perform public.crm_add_activity('lead', v_lead, 'intento', 'whatsapp', 'Prueba automática');
  reset role;
  perform pg_temp.ok((select stage = 'contactado_sin_respuesta' from public.leads where id = v_lead), '5) el intento registra la actividad y mueve el lead');
end $$;

rollback;  -- nada de lo anterior se guarda
