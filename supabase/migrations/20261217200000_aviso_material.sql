-- Aviso de material disponible · 17 dic 2026
-- Cuando las placas de un pedido confirmado ya están en León, la app prepara el aviso y le avisa al vendedor.
-- El vendedor lo manda por enlace (o el cliente firma en persona). Al mandarlo o firmarlo empiezan a correr los días
-- sin costo de almacenaje (15 por omisión). Después: almacenaje según tarifa (si está definida) y deslinde.
-- El cliente firma «Enterado». Recordatorios: sin firma a los 2 días (vendedor) y al vencer (vendedor y Gerencia).

-- 1) Ajustes de ventas
alter table public.sales_settings
  add column if not exists storage_free_days int not null default 15 check (storage_free_days between 0 and 365),
  add column if not exists storage_fee numeric(12, 2) check (storage_fee is null or storage_fee >= 0),
  add column if not exists storage_notice_text text not null default
    'Tu material está listo en nuestra bodega de León desde el {fecha}. Puedes recogerlo o programar la entrega sin costo hasta el {vence}. Después se cobra almacenaje según la tarifa vigente y MAYA no se hace responsable por daños ajenos a su manejo mientras el material siga en bodega.'
    check (char_length(storage_notice_text) between 20 and 2000);
comment on column public.sales_settings.storage_fee is 'Almacenaje por m² al día después de los días sin costo. Vacío = aún no definida por Dirección.';

insert into public.document_series (doc_type, name, prefix, next_number, padding, is_active)
values ('aviso_material', 'Aviso de material disponible', 'AV', 1, 4, true)
on conflict (doc_type) do nothing;

-- 2) Avisos
create table if not exists public.sales_ready_notices (
  id uuid primary key default gen_random_uuid(),
  folio text not null unique,
  order_id uuid not null references public.sales_orders (id),
  status text not null default 'pendiente' check (status in ('pendiente', 'enviada', 'firmada', 'reemplazada')),
  units jsonb not null default '[]'::jsonb,
  total_qty numeric not null default 0,
  free_days int not null,
  sent_at timestamptz,                  -- desde aquí corren los días sin costo
  ready_since date,
  free_until date,
  notice_text text,                     -- texto con fechas, tal como lo vio el cliente
  doc_hash text,
  link_token_hash text,
  link_expires_at timestamptz,
  link_sent_to text check (char_length(link_sent_to) <= 200),
  link_revoked_at timestamptz,
  signed_name text check (char_length(signed_name) <= 120),
  signed_at timestamptz,
  signed_via text check (signed_via in ('persona', 'enlace')),
  signed_ip text,
  signed_user_agent text,
  signed_by uuid references auth.users (id) on delete set null,
  unsigned_reminded_at timestamptz,
  expired_reminded_at timestamptz,
  replaced_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid() references auth.users (id) on delete set null
);
create index if not exists sales_ready_notices_order_idx on public.sales_ready_notices (order_id, created_at desc);
create unique index if not exists sales_ready_notices_token_uq on public.sales_ready_notices (link_token_hash) where link_token_hash is not null;
comment on table public.sales_ready_notices is 'Aviso de material disponible: el cliente firma «Enterado» y desde el envío corren los días sin costo de almacenaje.';

create table if not exists public.sales_ready_notice_signatures (
  notice_id uuid primary key references public.sales_ready_notices (id),
  png text not null check (char_length(png) <= 300000),
  created_at timestamptz not null default now()
);

alter table public.sales_ready_notices enable row level security;
alter table public.sales_ready_notice_signatures enable row level security;
drop policy if exists sales_ready_notices_select on public.sales_ready_notices;
create policy sales_ready_notices_select on public.sales_ready_notices for select to authenticated
  using (private.can_read_delivery_order(order_id));
drop policy if exists sales_ready_notice_signatures_select on public.sales_ready_notice_signatures;
create policy sales_ready_notice_signatures_select on public.sales_ready_notice_signatures for select to authenticated
  using (exists (select 1 from public.sales_ready_notices n where n.id = notice_id and private.can_read_delivery_order(n.order_id)));
revoke insert, update, delete on public.sales_ready_notices, public.sales_ready_notice_signatures from anon, authenticated;
drop trigger if exists sales_ready_notices_audit on public.sales_ready_notices;
create trigger sales_ready_notices_audit after insert or update or delete on public.sales_ready_notices
  for each row execute function private.audit_row();

-- Placas del pedido que ya están en bodega, asignadas y sin aviso enviado o firmado
create or replace function private.erp_notice_units(p_order uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'stock_unit_id', v.id, 'serial', v.serial, 'product', v.product_name, 'sku', v.sku, 'block', v.block, 'bundle', v.bundle,
           'length_cm', v.length_cm, 'width_cm', v.width_cm, 'qty', v.qty_on_hand, 'unit_code', v.unit_code, 'image_path', p.image_path)
           order by v.product_name, v.serial), '[]'::jsonb)
    from public.sales_order_allocations a
    join public.v_stock_units v on v.id = a.stock_unit_id
    left join public.products p on p.id = v.product_id
   where a.order_id = p_order and a.status = 'activa' and v.logistics_status = 'recibida'
     and not exists (select 1 from public.sales_ready_notices n, jsonb_array_elements(n.units) u
                      where n.order_id = p_order and n.status in ('enviada', 'firmada') and (u ->> 'stock_unit_id')::uuid = a.stock_unit_id);
$$;

-- Preparar (o actualizar) el aviso pendiente del pedido. Regresa el id del aviso o null si no hay placas listas.
create or replace function private.erp_notice_prepare(p_order uuid, p_notify boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare o public.sales_orders; v_units jsonb; v_pend public.sales_ready_notices; v_id uuid; v_days int;
begin
  select * into o from public.sales_orders where id = p_order;
  if not found or o.status <> 'confirmado' then return null; end if;
  v_units := private.erp_notice_units(p_order);
  select * into v_pend from public.sales_ready_notices where order_id = p_order and status = 'pendiente' order by created_at desc limit 1 for update;
  if jsonb_array_length(v_units) = 0 then
    if v_pend.id is not null then update public.sales_ready_notices set status = 'reemplazada', replaced_at = now() where id = v_pend.id; end if;
    return null;
  end if;
  -- Mismas placas: no cambia nada
  if v_pend.id is not null and (select array_agg(x ->> 'stock_unit_id' order by x ->> 'stock_unit_id') from jsonb_array_elements(v_pend.units) x)
                             = (select array_agg(x ->> 'stock_unit_id' order by x ->> 'stock_unit_id') from jsonb_array_elements(v_units) x) then
    return v_pend.id;
  end if;
  if v_pend.id is not null then update public.sales_ready_notices set status = 'reemplazada', replaced_at = now() where id = v_pend.id; end if;
  select coalesce(storage_free_days, 15) into v_days from public.sales_settings limit 1;
  insert into public.sales_ready_notices (folio, order_id, units, total_qty, free_days)
  values (private.next_folio('aviso_material'), p_order, v_units,
          (select coalesce(sum((x ->> 'qty')::numeric), 0) from jsonb_array_elements(v_units) x), coalesce(v_days, 15))
  returning id into v_id;
  update public.sales_orders set updated_at = now() where id = p_order;
  if p_notify and v_pend.id is null then
    insert into public.notifications (user_id, kind, title, body, link, entity, entity_id)
    select distinct u, 'sistema', 'Material listo: manda el aviso al cliente',
           'Pedido ' || o.folio || ' · ' || jsonb_array_length(v_units) || ' placa(s) en bodega',
           '/erp/sales/pedidos/' || o.id, 'sales_order', o.id
      from (select o.owner_id as u union select o.secondary_owner_id) t where u is not null;
  end if;
  return v_id;
end $$;

-- Revisión cada hora: pedidos confirmados con material en bodega sin aviso
create or replace function private.erp_notice_check()
returns void language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  for r in
    select distinct a.order_id from public.sales_order_allocations a
      join public.sales_orders o on o.id = a.order_id and o.status = 'confirmado'
      join public.stock_units su on su.id = a.stock_unit_id and su.logistics_status = 'recibida'
     where a.status = 'activa'
  loop
    begin
      perform private.erp_notice_prepare(r.order_id, true);
    exception when others then null; -- un pedido con problema no frena a los demás
    end;
  end loop;
end $$;

create or replace function private.erp_notice_can_manage(p_order uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.can_edit_order(p_order) or (select private.has_permission('finance.receivables.manage'))
      or (select private.has_permission('erp.deliveries.manage'));
$$;

-- Preparar a mano (botón en el pedido)
create or replace function public.erp_notice_create(p_order uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare o public.sales_orders; v_id uuid;
begin
  select * into o from public.sales_orders where id = p_order;
  if not found then raise exception 'El pedido no existe.' using errcode = '23503'; end if;
  if not private.erp_notice_can_manage(p_order) then raise exception 'No puedes preparar el aviso de este pedido.' using errcode = '42501'; end if;
  if o.status <> 'confirmado' then raise exception 'El aviso se manda cuando el pedido está confirmado (anticipo cobrado).' using errcode = '23514'; end if;
  v_id := private.erp_notice_prepare(p_order, false);
  if v_id is null then raise exception 'No hay placas del pedido en bodega sin aviso.' using errcode = '23514'; end if;
  return v_id;
end $$;

-- Empieza a correr el plazo (primer envío o firma en persona): fija las fechas y el texto
create or replace function private.erp_notice_start(p_notice uuid)
returns public.sales_ready_notices language plpgsql security definer set search_path = '' as $$
declare n public.sales_ready_notices; v_text text; v_today date := (now() at time zone 'America/Mexico_City')::date; v_until date;
        v_meses text[] := array['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
begin
  select * into n from public.sales_ready_notices where id = p_notice for update;
  if n.sent_at is not null then return n; end if;
  v_until := v_today + n.free_days;
  select storage_notice_text into v_text from public.sales_settings limit 1;
  v_text := replace(replace(coalesce(v_text, ''),
              '{fecha}', extract(day from v_today)::int || ' de ' || v_meses[extract(month from v_today)::int] || ' de ' || extract(year from v_today)::int),
              '{vence}', extract(day from v_until)::int || ' de ' || v_meses[extract(month from v_until)::int] || ' de ' || extract(year from v_until)::int);
  update public.sales_ready_notices set sent_at = now(), ready_since = v_today, free_until = v_until, notice_text = v_text
   where id = p_notice returning * into n;
  return n;
end $$;

create or replace function public.erp_notice_link(p_notice uuid, p_sent_to text)
returns text language plpgsql security definer set search_path = '' as $$
declare n public.sales_ready_notices; v_token text;
begin
  select * into n from public.sales_ready_notices where id = p_notice for update;
  if not found then raise exception 'El aviso no existe.' using errcode = '23503'; end if;
  if not private.erp_notice_can_manage(n.order_id) then raise exception 'No puedes enviar este aviso.' using errcode = '42501'; end if;
  if n.status not in ('pendiente', 'enviada') then raise exception 'El aviso está %.', n.status using errcode = '23514'; end if;
  perform private.erp_notice_start(p_notice);
  v_token := translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/=', '-_');
  update public.sales_ready_notices set status = 'enviada',
         link_token_hash = encode(extensions.digest(convert_to(v_token, 'UTF8'), 'sha256'), 'hex'),
         link_expires_at = now() + interval '7 days', link_revoked_at = null,
         link_sent_to = left(nullif(trim(p_sent_to), ''), 200)
   where id = p_notice;
  update public.sales_orders set updated_at = now() where id = n.order_id;
  return v_token;
end $$;

create or replace function public.erp_notice_revoke(p_notice uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare n public.sales_ready_notices;
begin
  select * into n from public.sales_ready_notices where id = p_notice for update;
  if not found then raise exception 'El aviso no existe.' using errcode = '23503'; end if;
  if not private.erp_notice_can_manage(n.order_id) then raise exception 'No puedes revocar este enlace.' using errcode = '42501'; end if;
  if n.status <> 'enviada' or n.link_token_hash is null then raise exception 'El aviso no tiene un enlace activo.' using errcode = '23514'; end if;
  -- El plazo sigue corriendo: el cliente ya fue avisado.
  update public.sales_ready_notices set link_revoked_at = now(), link_token_hash = null where id = p_notice;
  update public.sales_orders set updated_at = now() where id = n.order_id;
end $$;

-- Firma «Enterado» (en persona o por enlace)
create or replace function private.erp_notice_record(p_notice uuid, p jsonb, p_via text)
returns void language plpgsql security definer set search_path = '' as $$
declare n public.sales_ready_notices; o public.sales_orders; v_name text := btrim(coalesce(p ->> 'name', '')); v_png text := p ->> 'signature';
        v_headers json := nullif(current_setting('request.headers', true), '')::json;
begin
  select * into n from public.sales_ready_notices where id = p_notice for update;
  if n.status not in ('pendiente', 'enviada') then raise exception 'El aviso está %.', n.status using errcode = '23514'; end if;
  if (p ->> 'accept') is distinct from 'true' then raise exception 'Hay que marcar «Enterado».' using errcode = '23514'; end if;
  if char_length(v_name) < 3 then raise exception 'Escribe tu nombre.' using errcode = '23514'; end if;
  if v_png is null or v_png not like 'data:image/png;base64,%' or char_length(v_png) < 200 or char_length(v_png) > 300000 then
    raise exception 'Falta la firma.' using errcode = '23514';
  end if;
  n := private.erp_notice_start(p_notice);
  insert into public.sales_ready_notice_signatures (notice_id, png) values (p_notice, v_png)
  on conflict (notice_id) do update set png = excluded.png, created_at = now();
  update public.sales_ready_notices set status = 'firmada', signed_name = left(v_name, 120), signed_at = now(), signed_via = p_via,
         signed_by = case when p_via = 'persona' then auth.uid() end,
         signed_ip = left(coalesce(nullif(p ->> 'ip', ''), v_headers ->> 'x-forwarded-for', v_headers ->> 'x-real-ip'), 120),
         signed_user_agent = left(coalesce(nullif(p ->> 'ua', ''), v_headers ->> 'user-agent'), 300),
         doc_hash = encode(extensions.digest(convert_to(n.units::text || coalesce(n.notice_text, '') || left(v_name, 120), 'UTF8'), 'sha256'), 'hex'),
         link_token_hash = null
   where id = p_notice;
  select * into o from public.sales_orders where id = n.order_id;
  update public.sales_orders set updated_at = now() where id = o.id;
  insert into public.notifications (user_id, kind, title, body, link, entity, entity_id)
  select distinct u, 'sistema', 'Cliente enterado: material disponible', n.folio || ' · pedido ' || o.folio || ' · firmó ' || left(v_name, 120),
         '/erp/sales/pedidos/' || o.id, 'sales_order', o.id
    from (select o.owner_id as u union select o.secondary_owner_id) t where u is not null;
end $$;

create or replace function public.erp_notice_sign(p_notice uuid, p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare n public.sales_ready_notices;
begin
  select * into n from public.sales_ready_notices where id = p_notice;
  if not found then raise exception 'El aviso no existe.' using errcode = '23503'; end if;
  if not private.erp_notice_can_manage(n.order_id) then raise exception 'No puedes capturar la firma de este aviso.' using errcode = '42501'; end if;
  perform private.erp_notice_record(p_notice, p, 'persona');
end $$;

-- Página pública (sin cuenta): solo ese aviso, sin precios
create or replace function private.erp_notice_by_token(p_token text)
returns public.sales_ready_notices language sql stable security definer set search_path = '' as $$
  select * from public.sales_ready_notices
   where link_token_hash = encode(extensions.digest(convert_to(coalesce(p_token, ''), 'UTF8'), 'sha256'), 'hex')
     and char_length(coalesce(p_token, '')) >= 40;
$$;

create or replace function public.erp_notice_public_get(p_token text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare n public.sales_ready_notices; o public.sales_orders; v_cust text;
begin
  n := private.erp_notice_by_token(p_token);
  if n.id is null or n.status <> 'enviada' or n.link_revoked_at is not null then return jsonb_build_object('state', 'invalido'); end if;
  if n.link_expires_at < now() then return jsonb_build_object('state', 'vencido'); end if;
  select * into o from public.sales_orders where id = n.order_id;
  select coalesce(a.trade_name, a.legal_name) into v_cust from public.accounts a where a.id = o.account_id;
  return jsonb_build_object('state', 'vigente', 'folio', n.folio, 'order_folio', o.folio, 'project', o.project_name, 'customer', v_cust,
    'units', n.units, 'total_qty', n.total_qty, 'text', n.notice_text, 'ready_since', n.ready_since, 'free_until', n.free_until,
    'expires_at', n.link_expires_at);
end $$;

create or replace function public.erp_notice_public_sign(p_token text, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare n public.sales_ready_notices;
begin
  n := private.erp_notice_by_token(p_token);
  if n.id is null or n.status <> 'enviada' or n.link_revoked_at is not null then raise exception 'El enlace ya no es válido.' using errcode = '23514'; end if;
  if n.link_expires_at < now() then raise exception 'El enlace venció: pide uno nuevo a tu asesor.' using errcode = '23514'; end if;
  perform private.erp_notice_record(n.id, p, 'enlace');
  select * into n from public.sales_ready_notices where id = n.id;
  return jsonb_build_object('folio', n.folio, 'signed_at', n.signed_at, 'signed_name', n.signed_name, 'doc_hash', n.doc_hash, 'free_until', n.free_until);
end $$;

-- 3) Recordatorios (una vez cada uno)
create or replace function private.erp_notice_reminders()
returns void language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  -- Enviado y sin firma a los 2 días: al vendedor
  for r in
    select n.id, n.folio, o.id as order_id, o.folio as order_folio, o.owner_id, o.secondary_owner_id
      from public.sales_ready_notices n join public.sales_orders o on o.id = n.order_id
     where n.status = 'enviada' and n.unsigned_reminded_at is null and n.sent_at < now() - interval '2 days'
     for update of n skip locked
  loop
    insert into public.notifications (user_id, kind, title, body, link, entity, entity_id)
    select distinct u, 'sistema', 'Aviso de material sin firmar', r.folio || ' · pedido ' || r.order_folio || ' · el cliente no ha firmado de enterado',
           '/erp/sales/pedidos/' || r.order_id, 'sales_order', r.order_id
      from (select r.owner_id as u union select r.secondary_owner_id) t where u is not null;
    update public.sales_ready_notices set unsigned_reminded_at = now() where id = r.id;
  end loop;
  -- Vencieron los días sin costo y sigue material en bodega: al vendedor y a Gerencia de ventas
  for r in
    select n.id, n.folio, o.id as order_id, o.folio as order_folio, o.owner_id, o.secondary_owner_id
      from public.sales_ready_notices n join public.sales_orders o on o.id = n.order_id
     where n.status in ('enviada', 'firmada') and n.expired_reminded_at is null
       and n.free_until < (now() at time zone 'America/Mexico_City')::date
       and exists (select 1 from jsonb_array_elements(n.units) u join public.sales_order_allocations a
                     on a.order_id = n.order_id and a.stock_unit_id = (u ->> 'stock_unit_id')::uuid and a.status = 'activa')
     for update of n skip locked
  loop
    insert into public.notifications (user_id, kind, title, body, link, entity, entity_id)
    select distinct u, 'sistema', 'Material en bodega: ya corre almacenaje', r.folio || ' · pedido ' || r.order_folio || ' · vencieron los días sin costo',
           '/erp/sales/pedidos/' || r.order_id, 'sales_order', r.order_id
      from (select r.owner_id as u union select r.secondary_owner_id
            union select ur.user_id from public.user_roles ur join public.roles ro on ro.id = ur.role_id join public.profiles pr on pr.id = ur.user_id
                   where ro.code = 'gerencia_ventas' and pr.is_active) t
     where u is not null;
    update public.sales_ready_notices set expired_reminded_at = now() where id = r.id;
  end loop;
end $$;

select cron.unschedule('erp-avisos-material') where exists (select 1 from cron.job where jobname = 'erp-avisos-material');
select cron.schedule('erp-avisos-material', '10 * * * *', 'select private.erp_notice_check()');
select cron.unschedule('erp-avisos-material-recordatorios') where exists (select 1 from cron.job where jobname = 'erp-avisos-material-recordatorios');
select cron.schedule('erp-avisos-material-recordatorios', '40 15 * * *', 'select private.erp_notice_reminders()'); -- 9:40 a.m. en León

-- Permisos de las funciones
revoke all on function public.erp_notice_public_get(text), public.erp_notice_public_sign(text, jsonb) from public;
grant execute on function public.erp_notice_public_get(text), public.erp_notice_public_sign(text, jsonb) to anon, authenticated;
revoke all on function public.erp_notice_create(uuid), public.erp_notice_link(uuid, text), public.erp_notice_revoke(uuid),
                       public.erp_notice_sign(uuid, jsonb) from public, anon;
grant execute on function public.erp_notice_create(uuid), public.erp_notice_link(uuid, text), public.erp_notice_revoke(uuid),
                          public.erp_notice_sign(uuid, jsonb) to authenticated;
revoke all on function private.erp_notice_units(uuid), private.erp_notice_prepare(uuid, boolean), private.erp_notice_check(),
                       private.erp_notice_can_manage(uuid), private.erp_notice_start(uuid), private.erp_notice_record(uuid, jsonb, text),
                       private.erp_notice_by_token(text), private.erp_notice_reminders() from public, anon, authenticated;

-- Primera revisión al aplicar
select private.erp_notice_check();

-- Reversa (si hiciera falta): select cron.unschedule('erp-avisos-material'); select cron.unschedule('erp-avisos-material-recordatorios');
-- borrar las funciones erp_notice_*, las tablas sales_ready_notice_signatures y sales_ready_notices, la serie 'aviso_material'
-- y las columnas storage_free_days, storage_fee y storage_notice_text de sales_settings.
