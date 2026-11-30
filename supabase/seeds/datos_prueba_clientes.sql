-- DATOS DE PRUEBA (no es migración). Clientes inventados para probar cotización → pedido → anticipo.
-- Todos empiezan con «PRUEBA» para que no se confundan con clientes reales y se borren fácil en la limpieza final.
-- Se corre a mano en el SQL Editor, después de 20261127120000_erp_clientes_como_sps.sql. Se puede correr dos veces:
-- no duplica (busca por nombre).

do $$
declare
  v_owner uuid;
  v_owner2 uuid;
  v_msi uuid := (select id from public.branches where code = 'MSI');
  r record;
  v_id uuid;
begin
  select user_id into v_owner from public.crm_sales_team where is_active order by position limit 1;
  select user_id into v_owner2 from public.crm_sales_team where is_active and user_id <> v_owner order by position limit 1;

  for r in select * from (values
    ('PRUEBA Despacho Arquitectura Norte', 'PRUEBA Arq Norte', 'arquitecto', 'arquitecto', 'neto_30', 'MXN', 'entrega', 'stock', 'Blvd. Prueba', '100', 'León', 'Guanajuato', '37000', 'Ana', 'Prueba'),
    ('PRUEBA Interiores Bajío', 'PRUEBA Interiores', 'interiorista', 'interiorista', 'anticipo_50', 'MXN', 'recoge', 'stock', 'Calle Ficticia', '22', 'Querétaro', 'Querétaro', '76000', 'Luis', 'Prueba'),
    ('PRUEBA Constructora Costa', 'PRUEBA Costa', 'constructor', 'constructor', 'anticipo_50', 'USD', 'entrega', 'origen', 'Av. Demo', '8', 'Cancún', 'Quintana Roo', '77500', 'Marta', 'Prueba'),
    ('PRUEBA Desarrollos Residenciales', 'PRUEBA Desarrollos', 'desarrollador', 'desarrollador', 'neto_15', 'MXN', 'dropship', 'origen', 'Paseo Ejemplo', '450', 'Monterrey', 'Nuevo León', '64000', 'Jorge', 'Prueba'),
    ('PRUEBA Cliente Particular', null, 'particular', 'particular', 'contado', 'MXN', 'recoge', 'stock', 'Privada Prueba', '3', 'León', 'Guanajuato', '37100', 'Sofía', 'Prueba'),
    ('PRUEBA Venta al Público en General', null, 'particular', 'particular', 'contado', 'MXN', 'recoge', 'stock', null, null, 'León', 'Guanajuato', '37000', null, null)
  ) as t(legal, trade, type_code, segment, terms, cur, fulfill, ptype, street, num, city, state, cp, fname, lname)
  loop
    select id into v_id from public.accounts where legal_name = r.legal;
    if v_id is null then
      insert into public.accounts (legal_name, trade_name, kind, is_customer, account_type_id, preferred_currency, owner_id,
                                   secondary_owner_id, branch_id, price_level, tax_code, payment_terms_code, end_use_segment,
                                   default_fulfillment, default_project_type, customer_since, lead_source, is_generic, notes)
      values (r.legal, r.trade, 'empresa', true, (select id from public.account_types where code = r.type_code), r.cur, v_owner,
              case when r.type_code in ('constructor', 'desarrollador') then v_owner2 end, v_msi, 'lista', 'IVA16', r.terms,
              r.segment, r.fulfill, r.ptype, current_date, 'Datos de prueba', r.legal like '%Público%', 'Cliente de prueba (borrar en la limpieza final).')
      returning id into v_id;
      if r.street is not null then
        insert into public.addresses (account_id, kind, label, street, ext_number, city, state, postal_code, country, is_default)
        values (v_id, 'fiscal', 'Facturación', r.street, r.num, r.city, r.state, r.cp, 'MX', true),
               (v_id, 'entrega', 'Obra principal', r.street, r.num, r.city, r.state, r.cp, 'MX', true);
      end if;
      if r.fname is not null then
        insert into public.contacts (account_id, first_name, last_name, job_title, owner_id, is_primary)
        values (v_id, r.fname, r.lname, 'Compras', v_owner, true);
      end if;
    end if;
  end loop;

  -- Tipo de cambio de prueba para cotizar y pedir en USD (cámbialo por el del día en Catálogos generales).
  if not exists (select 1 from public.exchange_rates where currency_code = 'USD' and base_currency_code = 'MXN') then
    insert into public.exchange_rates (currency_code, base_currency_code, rate_date, rate, source)
    values ('USD', 'MXN', current_date, 18.50, 'manual');
  end if;
end $$;

select customer_number, legal_name, payment_terms_code, preferred_currency from public.accounts where legal_name like 'PRUEBA%' order by customer_number;
