-- ADR-116 · Arreglo: el costo final promedio se pondera por la existencia de cada placa (v_stock_units.qty_on_hand).
-- Las placas importadas de SPS no traen medidas; con el arreglo anterior cada placa pesaba 1 y la cantidad salía en placas.

create or replace function private.erp_product_pricing(p_ids uuid[])
returns table(product_id uuid, cost numeric, basis text, slabs int, qty numeric, is_national boolean,
              min_margin numeric, min_price numeric, suggested_price numeric)
language sql
stable security definer
set search_path = ''
as $$
  with cfg as (
    select coalesce(min_margin_imported, 0.30) mi, coalesce(min_margin_national, 0.20) mn, coalesce(list_margin, 0.50) ml
      from public.sales_settings limit 1
  ), cfg1 as (
    select coalesce((select mi from cfg), 0.30) mi, coalesce((select mn from cfg), 0.20) mn, coalesce((select ml from cfg), 0.50) ml
  ), stock as (
    -- Ponderado por la existencia de cada placa (bitácora), como se ve en Inventario.
    select v.product_id,
           sum(c.landed_cost * v.qty_on_hand) / nullif(sum(v.qty_on_hand), 0) as cost, count(*)::int as slabs, sum(v.qty_on_hand) as qty
      from public.v_stock_units v
      join public.stock_unit_costs c on c.stock_unit_id = v.id and c.currency_code = 'MXN' and c.landed_cost > 0
     where v.status in ('disponible', 'apartada', 'asignada') and v.logistics_status = 'recibida' and v.qty_on_hand > 0
       and (p_ids is null or v.product_id = any(p_ids))
     group by v.product_id
  ), last_cost as (
    select distinct on (su.product_id) su.product_id, c.landed_cost as cost
      from public.stock_units su
      join public.stock_unit_costs c on c.stock_unit_id = su.id and c.currency_code = 'MXN' and c.landed_cost > 0
     where (p_ids is null or su.product_id = any(p_ids))
     order by su.product_id, c.updated_at desc
  )
  select p.id,
         round(coalesce(s.cost, l.cost), 4),
         case when s.cost is not null then 'existencia' when l.cost is not null then 'ultimo' end,
         coalesce(s.slabs, 0), coalesce(s.qty, 0),
         coalesce(p.origin, '') in ('México', 'Mexico'),
         case when coalesce(p.origin, '') in ('México', 'Mexico') then cfg1.mn else cfg1.mi end,
         round(coalesce(s.cost, l.cost) / (1 - case when coalesce(p.origin, '') in ('México', 'Mexico') then cfg1.mn else cfg1.mi end), 2),
         round(coalesce(s.cost, l.cost) / (1 - cfg1.ml), 2)
    from public.products p
    cross join cfg1
    left join stock s on s.product_id = p.id
    left join last_cost l on l.product_id = p.id
   where (p_ids is null or p.id = any(p_ids)) and coalesce(s.cost, l.cost) is not null;
$$;
revoke all on function private.erp_product_pricing(uuid[]) from public, anon, authenticated;
