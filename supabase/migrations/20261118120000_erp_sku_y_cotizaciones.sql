-- ERP · Generador de SKU (ADR-037) y Fase 2 · Clientes en el deal y cotizaciones (ADR-038). 18 nov 2026.
-- Decisiones de Adrian:
--   SKU: regla oficial del «Generador de SKU» (material 2 + origen 3 + proveedor 3 + acabado 2 + formato 2 +
--   consecutivo 3). Los productos que ya existen conservan su SKU de SPS; el generador solo asigna a productos
--   nuevos. El consecutivo lo asigna la base de datos (mayor existente del código base + 1) y el SKU queda congelado.
--   Cotizaciones: nacen del deal (oportunidad); folio como SPS = número de oportunidad-versión (1822-1, 1822-2);
--   varias por deal, nuevas o duplicadas, en MXN o USD; sin vigencia; descuento mayor al tope configurable
--   (arranca en 0%) lo aprueban Gerencia de ventas o Dirección (`erp.discounts.approve`).
-- Solo crea y agrega; no borra nada. Se corre a mano en el SQL Editor.

-- ===========================================================================
-- A) GENERADOR DE SKU
-- ===========================================================================
insert into public.permissions (code, description) values
  ('erp.catalog.sku_change', 'Catálogo: cambiar el SKU de un producto ya creado (queda el anterior)')
on conflict (code) do update set description = excluded.description;
insert into public.role_permissions (role_id, permission_code)
select r.id, 'erp.catalog.sku_change' from public.roles r where r.code in ('direccion', 'operaciones')
on conflict do nothing;

create table if not exists public.sku_codes (
  kind text not null check (kind in ('material', 'origen', 'proveedor', 'acabado', 'formato')),
  code text not null,
  name text not null check (char_length(trim(name)) between 1 and 120),
  position int not null default 0,
  is_active boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  primary key (kind, code),
  constraint sku_codes_len_ck check (
    (kind in ('material', 'acabado', 'formato') and code ~ '^[0-9]{2}$') or (kind in ('origen', 'proveedor') and code ~ '^[0-9]{3}$')
  )
);
create unique index if not exists sku_codes_name_uq on public.sku_codes (kind, lower(trim(name)));

alter table public.sku_codes enable row level security;
create policy sku_codes_select on public.sku_codes for select to authenticated using (true);
create policy sku_codes_insert on public.sku_codes for insert to authenticated
  with check ((select private.has_permission('erp.catalog.manage')) or (select private.has_permission('erp.config.manage')));
create policy sku_codes_update on public.sku_codes for update to authenticated
  using ((select private.has_permission('erp.catalog.manage')) or (select private.has_permission('erp.config.manage')))
  with check ((select private.has_permission('erp.catalog.manage')) or (select private.has_permission('erp.config.manage')));
grant select, insert, update on public.sku_codes to authenticated;

-- Un código nunca se cambia ni se reutiliza (regla del generador): solo se renombra o se desactiva.
create or replace function private.sku_codes_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.kind <> old.kind or new.code <> old.code then
    raise exception 'Un código del generador no se cambia: agrega una opción nueva al final.' using errcode = '23514';
  end if;
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;
drop trigger if exists sku_codes_guard on public.sku_codes;
create trigger sku_codes_guard before update on public.sku_codes for each row execute function private.sku_codes_guard();

insert into public.sku_codes (kind, code, name, position) values
  ('material','01','Mármol',1),
  ('material','02','Granito',2),
  ('material','03','Travertino',3),
  ('material','04','Cuarcita',4),
  ('material','05','Teja',5),
  ('material','06','Cantera',6),
  ('material','07','Porcelanato',7),
  ('material','08','Caliza',8),
  ('material','09','Otro',9),
  ('material','10','Recinto',10),
  ('material','11','Pegamento para piso',11),
  ('material','12','Sellador Laticrete',12),
  ('material','13','Piso vinílico',13),
  ('material','14','Accesorios',14),
  ('material','15','Piedra Maya',15),
  ('material','16','Duela de ingeniería madera',16),
  ('material','17','Plastilina',17),
  ('material','18','Adhesivo',18),
  ('material','19','Sellador',19),
  ('origen','101','Italia',1),
  ('origen','102','España',2),
  ('origen','103','Brasil',3),
  ('origen','104','México',4),
  ('origen','105','Turquía',5),
  ('origen','106','China',6),
  ('origen','107','Grecia',7),
  ('origen','108','India',8),
  ('origen','109','Omán',9),
  ('origen','110','Portugal',10),
  ('origen','111','Otro',11),
  ('proveedor','001','Excellent Stone Co. Ldt',1),
  ('proveedor','002','Petromar',2),
  ('proveedor','003','Bramagran',3),
  ('proveedor','004','KRISHNASAI GRANITES (INDI) PVT.LTD',4),
  ('proveedor','005','Stonia Medencilik Sanayi',5),
  ('proveedor','006','Noble Earth Moschou',6),
  ('proveedor','007','Cesantoni',7),
  ('proveedor','008','Ernesto Gaytan',8),
  ('proveedor','009','Comercializadora de Materiales',9),
  ('proveedor','010','Quality for Omani Marble & Cont',10),
  ('proveedor','011','Payanini',11),
  ('proveedor','012','Arar Piedras Mineracao',12),
  ('proveedor','013','Ibero Stone',13),
  ('proveedor','014','Marmoles Robles',14),
  ('proveedor','015','Marmoles Arca',15),
  ('proveedor','016','Canteras Finas del Bajio',16),
  ('proveedor','017','Marble Stone and Travertine',17),
  ('proveedor','018','Otro',18),
  ('proveedor','019','Eduardo Lopez',19),
  ('proveedor','020','SUKABUMI',20),
  ('proveedor','021','MAPEI de México',21),
  ('proveedor','022','LIMSA',22),
  ('proveedor','023','Stonefi Group Limited',23),
  ('proveedor','024','ADK MARBLE',24),
  ('proveedor','025','ramonsoler',25),
  ('proveedor','026','Grupo 90',26),
  ('proveedor','027','Petravia',27),
  ('proveedor','028','Pieral',28),
  ('proveedor','029','Scandinavian flooring',29),
  ('proveedor','030','ALLY STONE',30),
  ('acabado','01','Polished',1),
  ('acabado','02','Natural',2),
  ('acabado','03','Brushed',3),
  ('acabado','04','Brushed and Flamed',4),
  ('acabado','05','Honed',5),
  ('acabado','06','Spazzolato',6),
  ('acabado','07','Bushhammered',7),
  ('acabado','08','Sandblasted',8),
  ('acabado','09','Opcion',9),
  ('acabado','10','Flamed',10),
  ('acabado','11','Acidado',11),
  ('acabado','12','Materinado',12),
  ('acabado','13','Pulido Brillado',13),
  ('acabado','14','Leather',14),
  ('acabado','15','NA',15),
  ('acabado','16','Honed and fluted',16),
  ('acabado','17','Tostadi',17),
  ('acabado','18','Cromo',18),
  ('acabado','19','Niquel Cepillado',19),
  ('acabado','20','Irregular',20),
  ('acabado','21','Oro Cepillado',21),
  ('acabado','22','Bamboo',22),
  ('acabado','23','Sandblasted+Brushed',23),
  ('acabado','24','Grip',24),
  ('formato','01','Slab',1),
  ('formato','02','Format',2),
  ('formato','03','Brick',3),
  ('formato','04','NA',4),
  ('formato','05','Sink',5),
  ('formato','06','PIEZAS',6)
on conflict (kind, code) do nothing;

alter table public.products
  add column if not exists sku_material text,
  add column if not exists sku_origin text,
  add column if not exists sku_supplier text,
  add column if not exists sku_finish text,
  add column if not exists sku_format text,
  add column if not exists sku_generated boolean not null default false,
  add column if not exists legacy_sku text check (char_length(legacy_sku) <= 60);
create index if not exists products_legacy_sku_idx on public.products (legacy_sku);

-- Asigna el SKU a un producto nuevo sin SKU con las 5 partes del generador; impide cambiar un SKU sin permiso.
create or replace function private.products_sku()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_base text;
  v_next int;
  v_missing text;
begin
  if tg_op = 'INSERT' and coalesce(trim(new.sku), '') = '' then
    select string_agg(k, ', ') into v_missing from (
      select 'material' k where not exists (select 1 from public.sku_codes where kind = 'material' and code = new.sku_material and is_active)
      union all select 'origen' where not exists (select 1 from public.sku_codes where kind = 'origen' and code = new.sku_origin and is_active)
      union all select 'proveedor' where not exists (select 1 from public.sku_codes where kind = 'proveedor' and code = new.sku_supplier and is_active)
      union all select 'acabado' where not exists (select 1 from public.sku_codes where kind = 'acabado' and code = new.sku_finish and is_active)
      union all select 'formato' where not exists (select 1 from public.sku_codes where kind = 'formato' and code = new.sku_format and is_active)
    ) x;
    if v_missing is not null then
      raise exception 'Para generar el SKU elige: %.', v_missing using errcode = '23514';
    end if;
    v_base := new.sku_material || new.sku_origin || new.sku_supplier || new.sku_finish || new.sku_format;
    -- Candado por código base: dos personas creando a la vez no sacan el mismo consecutivo.
    perform pg_advisory_xact_lock(hashtext('maya_sku:' || v_base));
    select coalesce(max(substr(sku, 13, 3)::int), 0) + 1 into v_next
      from public.products where sku ~ ('^' || v_base || '[0-9]{3}$');
    if v_next > 999 then
      raise exception 'El código base % ya llegó a 999 productos.', v_base using errcode = '23514';
    end if;
    new.sku := v_base || lpad(v_next::text, 3, '0');
    new.sku_generated := true;
  elsif tg_op = 'UPDATE' and new.sku is distinct from old.sku then
    if not (select private.has_permission('erp.catalog.sku_change')) and coalesce(current_setting('maya.erp_bulk', true), '') <> 'on' then
      raise exception 'El SKU no se cambia una vez creado.' using errcode = '42501';
    end if;
    new.legacy_sku := coalesce(new.legacy_sku, old.sku);
  end if;
  return new;
end $$;
revoke all on function private.products_sku() from public, anon, authenticated;
drop trigger if exists products_sku on public.products;
create trigger products_sku before insert or update of sku on public.products for each row execute function private.products_sku();

-- Productos existentes: conservan su SKU de SPS. Se rellenan las 5 partes solo donde el SKU ya sigue la regla
-- (15 dígitos y cada parte existe en las tablas), como referencia; no se cambia ningún SKU.
update public.products p set
  sku_material = substr(p.sku, 1, 2), sku_origin = substr(p.sku, 3, 3), sku_supplier = substr(p.sku, 6, 3),
  sku_finish = substr(p.sku, 9, 2), sku_format = substr(p.sku, 11, 2)
where p.sku ~ '^[0-9]{15}$' and p.sku_material is null
  and exists (select 1 from public.sku_codes where kind = 'material' and code = substr(p.sku, 1, 2))
  and exists (select 1 from public.sku_codes where kind = 'origen' and code = substr(p.sku, 3, 3))
  and exists (select 1 from public.sku_codes where kind = 'proveedor' and code = substr(p.sku, 6, 3))
  and exists (select 1 from public.sku_codes where kind = 'acabado' and code = substr(p.sku, 9, 2))
  and exists (select 1 from public.sku_codes where kind = 'formato' and code = substr(p.sku, 11, 2));

-- ===========================================================================
-- B) FASE 2 · CLIENTE EN EL DEAL Y COTIZACIONES
-- ===========================================================================

-- Número de oportunidad (como SPS) y series numéricas sin prefijo.
insert into public.document_series (doc_type, name, prefix, next_number, padding)
values ('oportunidad', 'Oportunidad (número de deal, como SPS)', 'OPP', 1, 1)
on conflict (doc_type) do nothing;

create or replace function private.next_number(p_doc_type text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare v bigint;
begin
  update public.document_series set next_number = next_number + 1, updated_at = now()
   where doc_type = p_doc_type and is_active
  returning next_number - 1 into v;
  if v is null then raise exception 'No hay serie activa para %', p_doc_type; end if;
  return v;
end $$;
revoke all on function private.next_number(text) from public, anon, authenticated;

alter table public.deals
  add column if not exists account_id uuid references public.accounts (id),
  add column if not exists contact_id uuid references public.contacts (id),
  add column if not exists opportunity_number bigint unique;
create index if not exists deals_account_idx on public.deals (account_id);
create index if not exists deals_contact_idx on public.deals (contact_id);

-- Puede editar el deal (las mismas reglas que la política deals_update).
create or replace function private.can_update_deal(p_deal uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.deals d where d.id = p_deal and (
      (select private.has_permission('crm.deals.update_all'))
      or (d.owner_id = (select auth.uid()) and (select private.has_permission('crm.deals.update_own')))
    )
  );
$$;
revoke all on function private.can_update_deal(uuid) from public, anon;
grant execute on function private.can_update_deal(uuid) to authenticated;

-- Ajustes de ventas (un solo renglón).
create table if not exists public.sales_settings (
  id boolean primary key default true check (id),
  discount_max_pct numeric(5, 2) not null default 0 check (discount_max_pct between 0 and 100),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);
insert into public.sales_settings (id) values (true) on conflict do nothing;
alter table public.sales_settings enable row level security;
create policy sales_settings_select on public.sales_settings for select to authenticated using (true);
create policy sales_settings_update on public.sales_settings for update to authenticated
  using ((select private.has_permission('erp.config.manage'))) with check ((select private.has_permission('erp.config.manage')));
grant select, update on public.sales_settings to authenticated;

create table if not exists public.quotes (
  id uuid primary key default gen_random_uuid(),
  deal_id uuid not null references public.deals (id),
  version int not null check (version > 0),
  folio text not null unique,
  account_id uuid not null references public.accounts (id),
  contact_id uuid references public.contacts (id),
  owner_id uuid not null default auth.uid() references public.profiles (id),
  currency_code char(3) not null references public.currencies (code),
  tax_code text not null default 'IVA16' references public.tax_rates (code),
  payment_terms_code text references public.payment_terms (code),
  status text not null default 'borrador' check (status in ('borrador', 'por_aprobar', 'aprobada', 'enviada', 'aceptada', 'rechazada', 'cancelada')),
  needs_approval boolean not null default false,
  subtotal numeric(18, 2) not null default 0,
  discount_total numeric(18, 2) not null default 0,
  tax_total numeric(18, 2) not null default 0,
  total numeric(18, 2) not null default 0,
  notes text check (char_length(notes) <= 2000),
  internal_notes text check (char_length(internal_notes) <= 2000),
  copied_from uuid references public.quotes (id),
  approved_by uuid references public.profiles (id),
  approved_at timestamptz,
  approval_notes text check (char_length(approval_notes) <= 1000),
  sent_at timestamptz,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  updated_at timestamptz not null default now(),
  unique (deal_id, version)
);
create index if not exists quotes_deal_idx on public.quotes (deal_id, version desc);
create index if not exists quotes_account_idx on public.quotes (account_id);
create index if not exists quotes_contact_idx on public.quotes (contact_id);
create index if not exists quotes_owner_idx on public.quotes (owner_id);
create index if not exists quotes_status_idx on public.quotes (status, updated_at desc);
create index if not exists quotes_currency_idx on public.quotes (currency_code);
create index if not exists quotes_tax_idx on public.quotes (tax_code);
create index if not exists quotes_terms_idx on public.quotes (payment_terms_code);
create index if not exists quotes_copied_idx on public.quotes (copied_from);
create index if not exists quotes_approved_by_idx on public.quotes (approved_by);

create table if not exists public.quote_lines (
  id uuid primary key default gen_random_uuid(),
  quote_id uuid not null references public.quotes (id) on delete cascade,
  position int not null default 0,
  line_kind text not null check (line_kind in ('piedra', 'sobre_pedido', 'accesorio', 'otro')),
  product_id uuid references public.products (id),
  description text not null check (char_length(trim(description)) between 1 and 300),
  unit_code text not null references public.units_of_measure (code),
  qty numeric(14, 4) not null check (qty > 0),
  unit_price numeric(18, 4) not null check (unit_price >= 0),
  discount_pct numeric(5, 2) not null default 0 check (discount_pct between 0 and 100),
  line_subtotal numeric(18, 2) not null default 0,
  line_discount numeric(18, 2) not null default 0,
  line_total numeric(18, 2) not null default 0,
  notes text check (char_length(notes) <= 500)
);
create index if not exists quote_lines_quote_idx on public.quote_lines (quote_id, position);
create index if not exists quote_lines_product_idx on public.quote_lines (product_id);
create index if not exists quote_lines_unit_idx on public.quote_lines (unit_code);

-- Placas exactas que el cliente eligió (opcional; se apartan al aceptar la cotización).
create table if not exists public.quote_line_units (
  quote_line_id uuid not null references public.quote_lines (id) on delete cascade,
  stock_unit_id uuid not null references public.stock_units (id),
  primary key (quote_line_id, stock_unit_id)
);
create index if not exists quote_line_units_unit_idx on public.quote_line_units (stock_unit_id);

-- Quien ve el deal ve sus cotizaciones (la subconsulta respeta los permisos de deals); también quien ve pedidos.
alter table public.quotes enable row level security;
alter table public.quote_lines enable row level security;
alter table public.quote_line_units enable row level security;
create policy quotes_select on public.quotes for select to authenticated using (
  (select private.has_permission('erp.orders.read')) or exists (select 1 from public.deals d where d.id = deal_id)
);
create policy quote_lines_select on public.quote_lines for select to authenticated using (
  exists (select 1 from public.quotes q where q.id = quote_id)
);
create policy quote_line_units_select on public.quote_line_units for select to authenticated using (
  exists (select 1 from public.quote_lines l where l.id = quote_line_id)
);
grant select on public.quotes, public.quote_lines, public.quote_line_units to authenticated;
-- Sin políticas de escritura: todo por las funciones de abajo.

-- Recalcula importes de líneas y totales; marca si necesita aprobación por descuento.
create or replace function private.erp_quote_recalc(p_quote uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_rate numeric;
  v_max numeric;
begin
  update public.quote_lines set
    line_subtotal = round(qty * unit_price, 2),
    line_discount = round(round(qty * unit_price, 2) * discount_pct / 100, 2),
    line_total = round(qty * unit_price, 2) - round(round(qty * unit_price, 2) * discount_pct / 100, 2)
  where quote_id = p_quote;
  select t.rate into v_rate from public.quotes q join public.tax_rates t on t.code = q.tax_code where q.id = p_quote;
  select discount_max_pct into v_max from public.sales_settings where id;
  update public.quotes q set
    subtotal = s.sub, discount_total = s.dis,
    tax_total = round((s.sub - s.dis) * coalesce(v_rate, 0), 2),
    total = (s.sub - s.dis) + round((s.sub - s.dis) * coalesce(v_rate, 0), 2),
    needs_approval = s.maxpct > coalesce(v_max, 0),
    updated_at = now()
  from (
    select coalesce(sum(line_subtotal), 0) sub, coalesce(sum(line_discount), 0) dis, coalesce(max(discount_pct), 0) maxpct
    from public.quote_lines where quote_id = p_quote
  ) s
  where q.id = p_quote;
end $$;
revoke all on function private.erp_quote_recalc(uuid) from public, anon, authenticated;

-- Crear cotización desde el deal. p: currency_code, payment_terms_code?, tax_code?, notes?, copy_from? (duplicar).
-- Al duplicar en otra moneda, cada línea toma el precio de lista en esa moneda si existe; si no, convierte con
-- el último tipo de cambio registrado; si tampoco hay, conserva el número y lo deja anotado en la línea.
create or replace function public.erp_quote_create(p_deal uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_deal public.deals;
  v_src public.quotes;
  v_cur text := upper(coalesce(nullif(p ->> 'currency_code', ''), 'MXN'));
  v_ver int;
  v_id uuid;
  v_rate numeric;
begin
  if not (select private.has_permission('erp.orders.manage')) then
    raise exception 'No tienes permiso para cotizar.' using errcode = '42501';
  end if;
  if not private.can_update_deal(p_deal) then
    raise exception 'No puedes cotizar en este deal.' using errcode = '42501';
  end if;
  select * into v_deal from public.deals where id = p_deal for update;
  if v_deal.account_id is null then
    raise exception 'Primero liga el deal a la cuenta del cliente.' using errcode = '23514';
  end if;
  if v_deal.stage in ('ganada', 'perdida') then
    raise exception 'El deal está cerrado.' using errcode = '23514';
  end if;
  if not exists (select 1 from public.currencies where code = v_cur and is_active) then
    raise exception 'Moneda inválida.' using errcode = '23514';
  end if;
  if v_deal.opportunity_number is null then
    update public.deals set opportunity_number = private.next_number('oportunidad') where id = p_deal
    returning * into v_deal;
  end if;
  select coalesce(max(version), 0) + 1 into v_ver from public.quotes where deal_id = p_deal;

  if nullif(p ->> 'copy_from', '') is not null then
    select * into v_src from public.quotes where id = (p ->> 'copy_from')::uuid and deal_id = p_deal;
    if not found then raise exception 'La cotización a duplicar no es de este deal.' using errcode = '23503'; end if;
  end if;

  insert into public.quotes (deal_id, version, folio, account_id, contact_id, currency_code, tax_code, payment_terms_code, notes, internal_notes, copied_from)
  values (p_deal, v_ver, v_deal.opportunity_number || '-' || v_ver, v_deal.account_id, v_deal.contact_id, v_cur,
          coalesce(nullif(p ->> 'tax_code', ''), v_src.tax_code, 'IVA16'),
          coalesce(nullif(p ->> 'payment_terms_code', ''), v_src.payment_terms_code),
          coalesce(nullif(trim(p ->> 'notes'), ''), v_src.notes), v_src.internal_notes, v_src.id)
  returning id into v_id;

  if v_src.id is not null then
    if v_src.currency_code <> v_cur then
      select rate into v_rate from public.exchange_rates
       where currency_code = case when v_cur = 'MXN' then v_src.currency_code else v_cur end and base_currency_code = 'MXN'
       order by rate_date desc limit 1;
    end if;
    insert into public.quote_lines (quote_id, position, line_kind, product_id, description, unit_code, qty, unit_price, discount_pct, notes)
    select v_id, l.position, l.line_kind, l.product_id, l.description, l.unit_code, l.qty,
      case
        when v_src.currency_code = v_cur then l.unit_price
        when pp.price is not null then pp.price
        when v_rate is not null and v_cur = 'MXN' then round(l.unit_price * v_rate, 4)
        when v_rate is not null then round(l.unit_price / v_rate, 4)
        else l.unit_price
      end,
      l.discount_pct,
      case when v_src.currency_code <> v_cur and pp.price is null and v_rate is null
           then left(concat_ws(' · ', l.notes, 'Revisar precio: sin lista ni tipo de cambio en ' || v_cur), 500) else l.notes end
    from public.quote_lines l
    left join public.product_prices pp on pp.product_id = l.product_id and pp.price_list = 'lista' and pp.currency_code = v_cur and pp.is_active
    where l.quote_id = v_src.id;
    insert into public.quote_line_units (quote_line_id, stock_unit_id)
    select nl.id, u.stock_unit_id
    from public.quote_lines ol
    join public.quote_line_units u on u.quote_line_id = ol.id
    join public.quote_lines nl on nl.quote_id = v_id and nl.position = ol.position
    where ol.quote_id = v_src.id;
  end if;
  perform private.erp_quote_recalc(v_id);
  return v_id;
end $$;

-- Guardar encabezado y líneas (solo en borrador). Reemplaza las líneas completas.
-- p: currency_code?, tax_code?, payment_terms_code?, contact_id?, notes?, internal_notes?,
--    lines: [{line_kind, product_id?, description, unit_code, qty, unit_price, discount_pct?, notes?, stock_unit_ids?[]}]
create or replace function public.erp_quote_save(p_quote uuid, p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_q public.quotes;
  l jsonb;
  v_line uuid;
  v_pos int := 0;
  v_unit uuid;
begin
  select * into v_q from public.quotes where id = p_quote for update;
  if not found then raise exception 'La cotización no existe.' using errcode = '23503'; end if;
  if not ((select private.has_permission('erp.orders.manage')) and private.can_update_deal(v_q.deal_id)) then
    raise exception 'No puedes editar esta cotización.' using errcode = '42501';
  end if;
  if v_q.status not in ('borrador', 'por_aprobar', 'aprobada') then
    raise exception 'Una cotización enviada no se edita: duplícala para hacer otra versión.' using errcode = '23514';
  end if;

  update public.quotes set
    currency_code = coalesce(nullif(upper(p ->> 'currency_code'), ''), currency_code),
    tax_code = coalesce(nullif(p ->> 'tax_code', ''), tax_code),
    payment_terms_code = case when p ? 'payment_terms_code' then nullif(p ->> 'payment_terms_code', '') else payment_terms_code end,
    contact_id = case when p ? 'contact_id' then nullif(p ->> 'contact_id', '')::uuid else contact_id end,
    notes = case when p ? 'notes' then left(nullif(trim(p ->> 'notes'), ''), 2000) else notes end,
    internal_notes = case when p ? 'internal_notes' then left(nullif(trim(p ->> 'internal_notes'), ''), 2000) else internal_notes end,
    -- Cualquier cambio regresa a borrador (si estaba aprobada, se vuelve a pedir aprobación si hace falta).
    status = 'borrador', approved_by = null, approved_at = null, approval_notes = null
  where id = p_quote;

  if p ? 'lines' then
    delete from public.quote_lines where quote_id = p_quote;
    for l in select * from jsonb_array_elements(p -> 'lines') loop
      v_pos := v_pos + 1;
      insert into public.quote_lines (quote_id, position, line_kind, product_id, description, unit_code, qty, unit_price, discount_pct, notes)
      values (p_quote, v_pos, l ->> 'line_kind', nullif(l ->> 'product_id', '')::uuid, trim(l ->> 'description'),
              l ->> 'unit_code', (l ->> 'qty')::numeric, (l ->> 'unit_price')::numeric,
              coalesce(nullif(l ->> 'discount_pct', '')::numeric, 0), left(nullif(trim(l ->> 'notes'), ''), 500))
      returning id into v_line;
      if jsonb_typeof(l -> 'stock_unit_ids') = 'array' then
        for v_unit in select (x #>> '{}')::uuid from jsonb_array_elements(l -> 'stock_unit_ids') x loop
          if not exists (select 1 from public.stock_units su where su.id = v_unit and su.product_id = nullif(l ->> 'product_id', '')::uuid) then
            raise exception 'Una placa elegida no es del material de su línea.' using errcode = '23514';
          end if;
          insert into public.quote_line_units (quote_line_id, stock_unit_id) values (v_line, v_unit) on conflict do nothing;
        end loop;
      end if;
    end loop;
  end if;
  perform private.erp_quote_recalc(p_quote);
end $$;

-- Pasar a «lista para enviar»: si algún descuento rebasa el tope, queda «por aprobar».
create or replace function public.erp_quote_submit(p_quote uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare v_q public.quotes;
begin
  select * into v_q from public.quotes where id = p_quote for update;
  if not found then raise exception 'La cotización no existe.' using errcode = '23503'; end if;
  if not ((select private.has_permission('erp.orders.manage')) and private.can_update_deal(v_q.deal_id)) then
    raise exception 'No puedes editar esta cotización.' using errcode = '42501';
  end if;
  if v_q.status <> 'borrador' then raise exception 'Solo un borrador se manda a revisión.' using errcode = '23514'; end if;
  if not exists (select 1 from public.quote_lines where quote_id = p_quote) then
    raise exception 'Agrega al menos una línea.' using errcode = '23514';
  end if;
  update public.quotes set status = case when needs_approval then 'por_aprobar' else 'aprobada' end, updated_at = now()
   where id = p_quote returning status into v_q.status;
  return v_q.status;
end $$;

-- Aprobar o rechazar descuentos (Gerencia de ventas y Dirección).
create or replace function public.erp_quote_approve(p_quote uuid, p_approve boolean, p_notes text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_status text;
begin
  if not (select private.has_permission('erp.discounts.approve')) then
    raise exception 'No tienes permiso para aprobar descuentos.' using errcode = '42501';
  end if;
  select status into v_status from public.quotes where id = p_quote for update;
  if v_status is distinct from 'por_aprobar' then raise exception 'La cotización no está por aprobar.' using errcode = '23514'; end if;
  if not p_approve and nullif(trim(p_notes), '') is null then
    raise exception 'Escribe por qué se rechaza el descuento.' using errcode = '23514';
  end if;
  update public.quotes set
    status = case when p_approve then 'aprobada' else 'borrador' end,
    approved_by = case when p_approve then auth.uid() end,
    approved_at = case when p_approve then now() end,
    approval_notes = left(nullif(trim(p_notes), ''), 1000), updated_at = now()
  where id = p_quote;
end $$;

-- Marcar como enviada al cliente: el deal pasa a «Cotización enviada» y toma el valor (sin IVA) de esta cotización.
create or replace function public.erp_quote_mark_sent(p_quote uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_q public.quotes;
begin
  select * into v_q from public.quotes where id = p_quote for update;
  if not found then raise exception 'La cotización no existe.' using errcode = '23503'; end if;
  if not ((select private.has_permission('erp.orders.manage')) and private.can_update_deal(v_q.deal_id)) then
    raise exception 'No puedes editar esta cotización.' using errcode = '42501';
  end if;
  if v_q.status <> 'aprobada' then
    raise exception 'Primero manda la cotización a revisión (y que se apruebe el descuento si hace falta).' using errcode = '23514';
  end if;
  update public.quotes set status = 'enviada', sent_at = now(), updated_at = now() where id = p_quote;
  update public.deals set
    stage = case when stage = 'cotizacion_solicitada' then 'cotizacion_enviada' else stage end,
    quote_sent_at = coalesce(quote_sent_at, now()),
    value_mxn = case when v_q.currency_code = 'MXN' then v_q.subtotal - v_q.discount_total else value_mxn end,
    value_usd = case when v_q.currency_code = 'USD' then v_q.subtotal - v_q.discount_total else value_usd end
  where id = v_q.deal_id;
end $$;

-- Cancelar (solo antes de enviar) o marcar rechazada por el cliente (después de enviar).
create or replace function public.erp_quote_close(p_quote uuid, p_status text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_q public.quotes;
begin
  select * into v_q from public.quotes where id = p_quote for update;
  if not found then raise exception 'La cotización no existe.' using errcode = '23503'; end if;
  if not ((select private.has_permission('erp.orders.manage')) and private.can_update_deal(v_q.deal_id)) then
    raise exception 'No puedes editar esta cotización.' using errcode = '42501';
  end if;
  if p_status = 'cancelada' and v_q.status in ('borrador', 'por_aprobar', 'aprobada') then
    update public.quotes set status = 'cancelada', decided_at = now(), updated_at = now() where id = p_quote;
  elsif p_status = 'rechazada' and v_q.status = 'enviada' then
    update public.quotes set status = 'rechazada', decided_at = now(), updated_at = now() where id = p_quote;
  else
    raise exception 'No se puede pasar de % a %.', v_q.status, p_status using errcode = '23514';
  end if;
end $$;

-- Ligar el deal a su cuenta y contacto.
create or replace function public.crm_set_deal_customer(p_deal uuid, p_account uuid, p_contact uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_update_deal(p_deal) then
    raise exception 'No puedes editar este deal.' using errcode = '42501';
  end if;
  if p_account is not null and not private.can_read_account(p_account) then
    raise exception 'No tienes acceso a esa cuenta.' using errcode = '42501';
  end if;
  if p_contact is not null and not exists (select 1 from public.contacts where id = p_contact and account_id = p_account) then
    raise exception 'El contacto no es de esa cuenta.' using errcode = '23514';
  end if;
  update public.deals set account_id = p_account, contact_id = p_contact where id = p_deal;
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.erp_quote_create(uuid, jsonb)', 'public.erp_quote_save(uuid, jsonb)', 'public.erp_quote_submit(uuid)',
    'public.erp_quote_approve(uuid, boolean, text)', 'public.erp_quote_mark_sent(uuid)', 'public.erp_quote_close(uuid, text)',
    'public.crm_set_deal_customer(uuid, uuid, uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

-- Tiempo real (regla del proyecto): «erp:quotes:all» para quien ve todos los deals o los pedidos, y
-- «erp:quotes:owner:<uid>» para el dueño del deal. Nadie recibe cotizaciones que no podría leer.
create or replace function private.erp_broadcast_quotes()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_owner uuid;
begin
  begin
    select owner_id into v_owner from public.deals where id = new.deal_id;
    perform realtime.broadcast_changes('erp:quotes:all', tg_op, tg_op, tg_table_name, tg_table_schema, new, old);
    if v_owner is not null then
      perform realtime.broadcast_changes('erp:quotes:owner:' || v_owner, tg_op, tg_op, tg_table_name, tg_table_schema, new, old);
    end if;
  exception when others then null;
  end;
  return null;
end $$;
revoke all on function private.erp_broadcast_quotes() from public, anon, authenticated;
drop trigger if exists quotes_realtime on public.quotes;
create trigger quotes_realtime after insert or update on public.quotes for each row execute function private.erp_broadcast_quotes();

do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'realtime' and tablename = 'messages' and policyname = 'maya_realtime_erp_quotes_read') then
    create policy maya_realtime_erp_quotes_read on realtime.messages for select to authenticated using (
      realtime.messages.extension = 'broadcast' and (
        ((select realtime.topic()) = 'erp:quotes:all'
          and ((select private.has_permission('erp.orders.read')) or (select private.has_permission('crm.deals.read'))))
        or ((select realtime.topic()) = 'erp:quotes:owner:' || (select auth.uid())::text
          and (select private.has_permission('crm.deals.read_own')))
      )
    );
  end if;
end $$;

-- Avance del ERP
update public.erp_modules set status = 'construccion', updated_at = now() where code = 'cotizaciones' and status = 'pendiente';
update public.erp_module_items set done = true, updated_at = now()
 where module_code = 'cotizaciones' and label in ('Desde el deal', 'Versiones', 'Líneas de placa, sobre pedido y accesorio', 'Descuentos con aprobación');
