-- Ventas: hoja de selección firmada por el cliente (plan de Marco). Se factura solo sobre placas firmadas.
--  · La hoja guarda una copia de las placas asignadas al crearla (serie, material, bloque, medidas, cantidad) y su huella.
--  · Se firma en persona (dentro de la app) o a distancia con un enlace: clave larga, vence en 3 días, sirve una vez
--    y se puede revocar. La página del enlace no pide cuenta y muestra solo esa hoja, sin precios.
--    Excepción aprobada por Adrian (16 dic 2026) a «no habilitar acceso público a documentos comerciales».
--  · Al firmar: aviso al vendedor en la campanita.
--  · La factura de una entrega exige que todas sus placas estén en una hoja firmada del pedido.

insert into public.document_series (doc_type, name, prefix, next_number, padding, is_active)
values ('hoja_seleccion', 'Hoja de selección', 'HS', 1, 4, true)
on conflict (doc_type) do nothing;

create table if not exists public.sales_selection_sheets (
  id uuid primary key default gen_random_uuid(),
  folio text not null unique,
  order_id uuid not null references public.sales_orders (id),
  status text not null default 'pendiente' check (status in ('pendiente', 'enviada', 'firmada', 'reemplazada')),
  units jsonb not null,               -- copia de las placas al crear la hoja
  total_qty numeric(14, 4) not null default 0,
  doc_hash text not null,             -- huella (sha-256) de la copia: prueba que lo firmado no cambió
  terms_text text not null,
  link_token_hash text,               -- solo la huella de la clave; la clave se entrega una vez
  link_expires_at timestamptz,
  link_sent_to text check (char_length(link_sent_to) <= 200),
  link_revoked_at timestamptz,
  signed_name text check (char_length(signed_name) between 3 and 120),
  signed_at timestamptz,
  signed_via text check (signed_via in ('persona', 'enlace')),
  signed_ip text,
  signed_user_agent text,
  signed_by uuid references auth.users (id) on delete set null,  -- quién capturó la firma en persona
  replaced_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  constraint sales_selection_signed check (status <> 'firmada' or (signed_at is not null and signed_name is not null))
);
comment on table public.sales_selection_sheets is 'Hoja de selección: el cliente firma las placas apartadas antes de facturar (plan de Marco).';
create index if not exists sales_selection_order_idx on public.sales_selection_sheets (order_id, created_at desc);
create unique index if not exists sales_selection_token_uq on public.sales_selection_sheets (link_token_hash) where link_token_hash is not null;

-- La imagen de la firma, aparte para no cargarla en cada lista
create table if not exists public.sales_selection_signatures (
  sheet_id uuid primary key references public.sales_selection_sheets (id),
  png text not null check (png like 'data:image/png;base64,%' and char_length(png) <= 300000),
  created_at timestamptz not null default now()
);

alter table public.sales_selection_sheets enable row level security;
alter table public.sales_selection_signatures enable row level security;
drop policy if exists sales_selection_sheets_select on public.sales_selection_sheets;
create policy sales_selection_sheets_select on public.sales_selection_sheets for select to authenticated
  using ((select private.can_read_delivery_order(order_id)));
drop policy if exists sales_selection_signatures_select on public.sales_selection_signatures;
create policy sales_selection_signatures_select on public.sales_selection_signatures for select to authenticated
  using (exists (select 1 from public.sales_selection_sheets s where s.id = sheet_id and (select private.can_read_delivery_order(s.order_id))));
revoke insert, update, delete on public.sales_selection_sheets, public.sales_selection_signatures from anon, authenticated;
revoke select on public.sales_selection_sheets, public.sales_selection_signatures from anon;
drop trigger if exists sales_selection_sheets_audit on public.sales_selection_sheets;
create trigger sales_selection_sheets_audit after insert or update or delete on public.sales_selection_sheets
  for each row execute function private.audit_row();

create or replace function private.erp_selection_terms() returns text language sql immutable as $$
  select 'Revisé estas placas. Acepto que la piedra natural tiene variaciones de tono, veta y medidas, y que estas son las placas que se me entregarán.'::text;
$$;

-- Crear la hoja con las placas asignadas hoy (reemplaza la anterior sin firmar)
create or replace function public.erp_selection_create(p_order uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare o public.sales_orders; v_units jsonb; v_qty numeric; v_id uuid;
begin
  select * into o from public.sales_orders where id = p_order for update;
  if not found then raise exception 'El pedido no existe.' using errcode = '23503'; end if;
  if not (private.can_edit_order(p_order) or (select private.has_permission('finance.receivables.manage'))) then
    raise exception 'No puedes preparar la hoja de selección de este pedido.' using errcode = '42501';
  end if;
  if o.status not in ('por_confirmar', 'confirmado') then raise exception 'El pedido está %.', o.status using errcode = '23514'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'stock_unit_id', v.id, 'serial', v.serial, 'product', v.product_name, 'sku', v.sku, 'block', v.block, 'bundle', v.bundle,
           'length_cm', v.length_cm, 'width_cm', v.width_cm, 'qty', v.qty_on_hand, 'unit_code', v.unit_code, 'image_path', p.image_path)
           order by v.product_name, v.serial), '[]'::jsonb),
         coalesce(sum(v.qty_on_hand), 0)
    into v_units, v_qty
    from public.sales_order_allocations a
    join public.v_stock_units v on v.id = a.stock_unit_id
    left join public.products p on p.id = v.product_id
   where a.order_id = p_order and a.status = 'activa'
     -- Solo las que aún no están en una hoja firmada: el cliente no vuelve a firmar lo que ya firmó.
     and not exists (select 1 from public.sales_selection_sheets f, jsonb_array_elements(f.units) u
                      where f.order_id = p_order and f.status = 'firmada' and (u ->> 'stock_unit_id')::uuid = a.stock_unit_id);
  if jsonb_array_length(v_units) = 0 then raise exception 'El pedido no tiene placas asignadas por firmar.' using errcode = '23514'; end if;
  update public.sales_selection_sheets set status = 'reemplazada', replaced_at = now(), link_revoked_at = coalesce(link_revoked_at, now())
   where order_id = p_order and status in ('pendiente', 'enviada');
  insert into public.sales_selection_sheets (folio, order_id, units, total_qty, doc_hash, terms_text)
  values (private.next_folio('hoja_seleccion'), p_order, v_units, v_qty,
          encode(extensions.digest(convert_to(v_units::text || private.erp_selection_terms(), 'UTF8'), 'sha256'), 'hex'),
          private.erp_selection_terms())
  returning id into v_id;
  update public.sales_orders set updated_at = now() where id = p_order;
  return v_id;
end $$;

-- Enlace para firmar a distancia: regresa la clave UNA vez (en la base solo queda su huella)
create or replace function public.erp_selection_link(p_sheet uuid, p_sent_to text)
returns text language plpgsql security definer set search_path = '' as $$
declare s public.sales_selection_sheets; v_token text;
begin
  select * into s from public.sales_selection_sheets where id = p_sheet for update;
  if not found then raise exception 'La hoja no existe.' using errcode = '23503'; end if;
  if not (private.can_edit_order(s.order_id) or (select private.has_permission('finance.receivables.manage'))) then
    raise exception 'No puedes enviar esta hoja.' using errcode = '42501';
  end if;
  if s.status not in ('pendiente', 'enviada') then raise exception 'La hoja está %.', s.status using errcode = '23514'; end if;
  v_token := translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/=', '-_');
  update public.sales_selection_sheets set status = 'enviada',
         link_token_hash = encode(extensions.digest(convert_to(v_token, 'UTF8'), 'sha256'), 'hex'),
         link_expires_at = now() + interval '3 days', link_revoked_at = null,
         link_sent_to = left(nullif(trim(p_sent_to), ''), 200)
   where id = p_sheet;
  update public.sales_orders set updated_at = now() where id = s.order_id;
  return v_token;
end $$;

create or replace function public.erp_selection_revoke(p_sheet uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare s public.sales_selection_sheets;
begin
  select * into s from public.sales_selection_sheets where id = p_sheet for update;
  if not found then raise exception 'La hoja no existe.' using errcode = '23503'; end if;
  if not (private.can_edit_order(s.order_id) or (select private.has_permission('finance.receivables.manage'))) then
    raise exception 'No puedes revocar este enlace.' using errcode = '42501';
  end if;
  if s.status <> 'enviada' then raise exception 'La hoja no tiene un enlace activo.' using errcode = '23514'; end if;
  update public.sales_selection_sheets set status = 'pendiente', link_revoked_at = now(), link_token_hash = null where id = p_sheet;
  update public.sales_orders set updated_at = now() where id = s.order_id;
end $$;

-- Registrar la firma (común a en persona y enlace)
create or replace function private.erp_selection_record_signature(p_sheet uuid, p jsonb, p_via text)
returns void language plpgsql security definer set search_path = '' as $$
declare s public.sales_selection_sheets; o public.sales_orders; v_name text := btrim(coalesce(p ->> 'name', '')); v_png text := p ->> 'signature';
        v_headers json := nullif(current_setting('request.headers', true), '')::json;
begin
  select * into s from public.sales_selection_sheets where id = p_sheet for update;
  if (p ->> 'accept') is distinct from 'true' then raise exception 'Hay que aceptar el texto de la hoja.' using errcode = '23514'; end if;
  if char_length(v_name) < 3 then raise exception 'Escribe el nombre de quien firma.' using errcode = '23514'; end if;
  if v_png is null or v_png not like 'data:image/png;base64,%' or char_length(v_png) < 200 or char_length(v_png) > 300000 then
    raise exception 'Falta la firma.' using errcode = '23514';
  end if;
  -- Si cambiaron las placas asignadas desde que se creó la hoja, ya no se puede firmar: se hace una nueva.
  if exists (select 1 from public.sales_order_allocations a where a.order_id = s.order_id and a.status = 'activa'
              and not exists (select 1 from jsonb_array_elements(s.units) u where (u ->> 'stock_unit_id')::uuid = a.stock_unit_id)
              and not exists (select 1 from public.sales_selection_sheets f, jsonb_array_elements(f.units) u
                               where f.order_id = s.order_id and f.status = 'firmada' and (u ->> 'stock_unit_id')::uuid = a.stock_unit_id))
     or exists (select 1 from jsonb_array_elements(s.units) u where not exists (
              select 1 from public.sales_order_allocations a where a.order_id = s.order_id and a.status in ('activa', 'entregada')
                 and a.stock_unit_id = (u ->> 'stock_unit_id')::uuid)) then
    raise exception 'Las placas del pedido cambiaron: hay que preparar una hoja nueva.' using errcode = '23514';
  end if;
  insert into public.sales_selection_signatures (sheet_id, png) values (p_sheet, v_png)
  on conflict (sheet_id) do update set png = excluded.png, created_at = now();
  update public.sales_selection_sheets set status = 'firmada', signed_name = left(v_name, 120), signed_at = now(), signed_via = p_via,
         signed_by = case when p_via = 'persona' then auth.uid() end,
         -- La app envía la IP y el navegador de quien firma (la llamada a la base sale del servidor de la app).
         signed_ip = left(coalesce(nullif(p ->> 'ip', ''), v_headers ->> 'x-forwarded-for', v_headers ->> 'x-real-ip'), 120),
         signed_user_agent = left(coalesce(nullif(p ->> 'ua', ''), v_headers ->> 'user-agent'), 300),
         link_token_hash = null
   where id = p_sheet;
  select * into o from public.sales_orders where id = s.order_id;
  update public.sales_orders set updated_at = now() where id = o.id;
  insert into public.notifications (user_id, kind, title, body, link, entity, entity_id)
  select distinct u, 'sistema', 'Hoja de selección firmada', s.folio || ' · pedido ' || o.folio || ' · firmó ' || left(v_name, 120),
         '/erp/sales/pedidos/' || o.id, 'sales_order', o.id
    from (select o.owner_id as u union select o.secondary_owner_id) t where u is not null;
end $$;

create or replace function public.erp_selection_sign(p_sheet uuid, p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare s public.sales_selection_sheets;
begin
  select * into s from public.sales_selection_sheets where id = p_sheet;
  if not found then raise exception 'La hoja no existe.' using errcode = '23503'; end if;
  if not (private.can_edit_order(s.order_id) or (select private.has_permission('finance.receivables.manage'))) then
    raise exception 'No puedes capturar la firma de esta hoja.' using errcode = '42501';
  end if;
  if s.status not in ('pendiente', 'enviada') then raise exception 'La hoja está %.', s.status using errcode = '23514'; end if;
  perform private.erp_selection_record_signature(p_sheet, p, 'persona');
end $$;

-- Página pública del enlace (sin cuenta): solo esa hoja, sin precios
create or replace function private.erp_selection_by_token(p_token text)
returns public.sales_selection_sheets language sql stable security definer set search_path = '' as $$
  select * from public.sales_selection_sheets
   where link_token_hash = encode(extensions.digest(convert_to(coalesce(p_token, ''), 'UTF8'), 'sha256'), 'hex')
     and char_length(coalesce(p_token, '')) >= 40;
$$;

create or replace function public.erp_selection_public_get(p_token text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s public.sales_selection_sheets; o public.sales_orders; v_cust text;
begin
  s := private.erp_selection_by_token(p_token);
  if s.id is null then return jsonb_build_object('state', 'invalido'); end if;
  if s.status <> 'enviada' or s.link_revoked_at is not null then return jsonb_build_object('state', 'invalido'); end if;
  if s.link_expires_at < now() then return jsonb_build_object('state', 'vencido'); end if;
  select * into o from public.sales_orders where id = s.order_id;
  select coalesce(a.trade_name, a.legal_name) into v_cust from public.accounts a where a.id = o.account_id;
  return jsonb_build_object('state', 'vigente', 'folio', s.folio, 'order_folio', o.folio, 'project', o.project_name, 'customer', v_cust,
    'units', s.units, 'total_qty', s.total_qty, 'terms', s.terms_text, 'expires_at', s.link_expires_at, 'doc_hash', s.doc_hash);
end $$;

create or replace function public.erp_selection_public_sign(p_token text, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s public.sales_selection_sheets;
begin
  s := private.erp_selection_by_token(p_token);
  if s.id is null or s.status <> 'enviada' or s.link_revoked_at is not null then raise exception 'El enlace ya no es válido.' using errcode = '23514'; end if;
  if s.link_expires_at < now() then raise exception 'El enlace venció: pide uno nuevo a tu asesor.' using errcode = '23514'; end if;
  perform private.erp_selection_record_signature(s.id, p, 'enlace');
  select * into s from public.sales_selection_sheets where id = s.id;
  return jsonb_build_object('folio', s.folio, 'signed_at', s.signed_at, 'signed_name', s.signed_name, 'doc_hash', s.doc_hash);
end $$;

revoke all on function public.erp_selection_public_get(text), public.erp_selection_public_sign(text, jsonb) from public;
grant execute on function public.erp_selection_public_get(text), public.erp_selection_public_sign(text, jsonb) to anon, authenticated;
revoke all on function public.erp_selection_create(uuid), public.erp_selection_link(uuid, text), public.erp_selection_revoke(uuid),
                       public.erp_selection_sign(uuid, jsonb) from public, anon;
grant execute on function public.erp_selection_create(uuid), public.erp_selection_link(uuid, text), public.erp_selection_revoke(uuid),
                       public.erp_selection_sign(uuid, jsonb) to authenticated;
revoke all on function private.erp_selection_record_signature(uuid, jsonb, text), private.erp_selection_by_token(text) from public, anon, authenticated;

-- Factura de la entrega: solo sobre placas firmadas
create or replace function private.erp_delivery_unsigned_units(p_delivery uuid)
returns text language sql stable security definer set search_path = '' as $$
  select string_agg(su.serial, ', ' order by su.serial)
    from public.sales_delivery_lines dl
    join public.sales_deliveries d on d.id = dl.delivery_id
    join public.stock_units su on su.id = dl.stock_unit_id
   where dl.delivery_id = p_delivery and dl.stock_unit_id is not null
     and not exists (select 1 from public.sales_selection_sheets s, jsonb_array_elements(s.units) u
                      where s.order_id = d.order_id and s.status = 'firmada' and (u ->> 'stock_unit_id')::uuid = dl.stock_unit_id);
$$;

create or replace function private.erp_invoice_require_signed()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_missing text;
begin
  v_missing := private.erp_delivery_unsigned_units(new.delivery_id);
  if v_missing is not null then
    raise exception 'Faltan placas en una hoja de selección firmada: %. Primero el cliente firma la hoja.', v_missing using errcode = '23514';
  end if;
  return new;
end $$;
drop trigger if exists sales_invoices_require_signed on public.sales_invoices;
create trigger sales_invoices_require_signed before insert on public.sales_invoices
  for each row execute function private.erp_invoice_require_signed();

-- Reversa (si hiciera falta): borrar el disparador sales_invoices_require_signed, las funciones erp_selection_*,
-- las tablas sales_selection_signatures y sales_selection_sheets, y la serie 'hoja_seleccion'.
