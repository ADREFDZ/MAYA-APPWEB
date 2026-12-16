-- Acta de entrega (plan de Marco, segunda firma) · 17 dic 2026
-- 1) Fotos de la carga: Almacén toma al menos una antes de confirmar la salida.
-- 2) Acta: quien recibe revisa cada renglón (bien / con detalle), firma y acepta el texto. Se firma en persona
--    (celular del chofer o pantalla de Almacén) o con un enlace que vence en 3 días y sirve una vez (sin fotos).
-- 3) Avisos: al firmar, al vendedor; si algo llegó con detalle, también a Gerencia de ventas. Si a los 2 días
--    la remisión sigue sin acta firmada, al vendedor y a Almacén (una sola vez).
-- El acta es evidencia: no cambia inventario, montos ni pólizas.

-- ---------------------------------------------------------------------------
-- 1) Fotos (bucket privado «remisiones»: <remisión>/<carga|acta>/<archivo>)
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('remisiones', 'remisiones', false, 8388608, array['image/webp', 'image/jpeg', 'image/png'])
on conflict (id) do nothing;

drop policy if exists remisiones_select on storage.objects;
create policy remisiones_select on storage.objects for select to authenticated using (
  bucket_id = 'remisiones'
  and exists (select 1 from public.sales_deliveries d where d.id::text = (storage.foldername(name))[1]));
drop policy if exists remisiones_insert on storage.objects;
create policy remisiones_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'remisiones'
  and (storage.foldername(name))[2] in ('carga', 'acta')
  and ((select private.has_permission('erp.deliveries.manage')) or (select private.has_permission('erp.orders.manage')))
  and exists (select 1 from public.sales_deliveries d where d.id::text = (storage.foldername(name))[1] and d.status <> 'cancelada'));
create table if not exists public.sales_delivery_photos (
  id uuid primary key default gen_random_uuid(),
  delivery_id uuid not null references public.sales_deliveries (id),
  kind text not null check (kind in ('carga', 'acta')),
  path text not null unique check (char_length(path) <= 300),
  line_id uuid references public.sales_delivery_lines (id),
  caption text check (char_length(caption) <= 200),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid() references auth.users (id) on delete set null
);
create index if not exists sales_delivery_photos_delivery_idx on public.sales_delivery_photos (delivery_id, created_at);
comment on table public.sales_delivery_photos is 'Fotos de la carga (Almacén) y de las observaciones del acta de entrega. El archivo vive en el bucket privado «remisiones».';

alter table public.sales_delivery_photos enable row level security;
drop policy if exists sales_delivery_photos_select on public.sales_delivery_photos;
create policy sales_delivery_photos_select on public.sales_delivery_photos for select to authenticated
  using (exists (select 1 from public.sales_deliveries d where d.id = delivery_id and private.can_read_delivery_order(d.order_id)));
revoke insert, update, delete on public.sales_delivery_photos from anon, authenticated;
drop trigger if exists sales_delivery_photos_audit on public.sales_delivery_photos;
create trigger sales_delivery_photos_audit after insert or update or delete on public.sales_delivery_photos
  for each row execute function private.audit_row();

-- Quitar solo fotos que no quedaron registradas (una subida que no se terminó o una foto de carga quitada antes de la salida).
drop policy if exists remisiones_delete on storage.objects;
create policy remisiones_delete on storage.objects for delete to authenticated using (
  bucket_id = 'remisiones'
  and (select private.has_permission('erp.deliveries.manage'))
  and not exists (select 1 from public.sales_delivery_photos p where p.path = name));


-- ---------------------------------------------------------------------------
-- 2) Acta de entrega
-- ---------------------------------------------------------------------------
alter table public.sales_deliveries add column if not exists act_reminded_at timestamptz;
-- Las remisiones que ya salieron antes del acta no generan recordatorio.
update public.sales_deliveries set act_reminded_at = now() where status = 'entregada' and act_reminded_at is null;

create table if not exists public.sales_delivery_acts (
  id uuid primary key default gen_random_uuid(),
  delivery_id uuid not null unique references public.sales_deliveries (id),
  status text not null default 'pendiente' check (status in ('pendiente', 'enviada', 'firmada')),
  lines jsonb not null default '[]'::jsonb,        -- renglones con «bien» o «detalle» y su nota
  terms_text text not null,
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
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid() references auth.users (id) on delete set null
);
create unique index if not exists sales_delivery_acts_token_uq on public.sales_delivery_acts (link_token_hash) where link_token_hash is not null;
comment on table public.sales_delivery_acts is 'Acta de entrega: quien recibe revisa cada renglón, anota detalles y firma. Evidencia; no mueve inventario ni montos.';

create table if not exists public.sales_delivery_act_signatures (
  act_id uuid primary key references public.sales_delivery_acts (id),
  png text not null check (char_length(png) <= 300000),
  created_at timestamptz not null default now()
);

alter table public.sales_delivery_acts enable row level security;
alter table public.sales_delivery_act_signatures enable row level security;
drop policy if exists sales_delivery_acts_select on public.sales_delivery_acts;
create policy sales_delivery_acts_select on public.sales_delivery_acts for select to authenticated
  using (exists (select 1 from public.sales_deliveries d where d.id = delivery_id and private.can_read_delivery_order(d.order_id)));
drop policy if exists sales_delivery_act_signatures_select on public.sales_delivery_act_signatures;
create policy sales_delivery_act_signatures_select on public.sales_delivery_act_signatures for select to authenticated
  using (exists (select 1 from public.sales_delivery_acts a join public.sales_deliveries d on d.id = a.delivery_id
                  where a.id = act_id and private.can_read_delivery_order(d.order_id)));
revoke insert, update, delete on public.sales_delivery_acts, public.sales_delivery_act_signatures from anon, authenticated;
drop trigger if exists sales_delivery_acts_audit on public.sales_delivery_acts;
create trigger sales_delivery_acts_audit after insert or update or delete on public.sales_delivery_acts
  for each row execute function private.audit_row();

create or replace function private.erp_act_terms() returns text language sql immutable as $$
  select 'Recibí el material de esta remisión completo y en buen estado, salvo lo anotado.'::text;
$$;

-- Quién puede trabajar el acta en la app: Almacén, el vendedor del pedido o Cobranza.
create or replace function private.erp_act_can_manage(p_delivery uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select (select private.has_permission('erp.deliveries.manage'))
      or (select private.has_permission('finance.receivables.manage'))
      or exists (select 1 from public.sales_deliveries d where d.id = p_delivery and private.can_edit_order(d.order_id));
$$;

-- Renglones de la remisión (placas y accesorios), sin precios
create or replace function private.erp_act_snapshot(p_delivery uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'line_id', dl.id, 'stock_unit_id', dl.stock_unit_id, 'serial', su.serial,
           'product', coalesce(ol.description, p.name), 'block', su.block, 'qty', dl.qty, 'unit_code', dl.unit_code,
           'image_path', coalesce(p.image_path, p2.image_path), 'condition', null, 'note', null)
           order by ol.position, su.serial), '[]'::jsonb)
    from public.sales_delivery_lines dl
    left join public.sales_order_lines ol on ol.id = dl.order_line_id
    left join public.stock_units su on su.id = dl.stock_unit_id
    left join public.products p on p.id = su.product_id
    left join public.products p2 on p2.id = ol.product_id
   where dl.delivery_id = p_delivery;
$$;

-- Fotos de la carga: obligatorias antes de confirmar la salida
create or replace function private.erp_delivery_require_photo()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'entregada' and old.status <> 'entregada'
     and not exists (select 1 from public.sales_delivery_photos where delivery_id = new.id and kind = 'carga') then
    raise exception 'Falta la foto de la carga: toma al menos una antes de confirmar la salida.' using errcode = '23514';
  end if;
  return new;
end $$;
drop trigger if exists sales_deliveries_require_photo on public.sales_deliveries;
create trigger sales_deliveries_require_photo before update of status on public.sales_deliveries
  for each row execute function private.erp_delivery_require_photo();

-- Registrar una foto ya subida al bucket
create or replace function public.erp_delivery_photo_add(p_delivery uuid, p_kind text, p_path text, p_line uuid, p_caption text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare d public.sales_deliveries; v_id uuid;
begin
  select * into d from public.sales_deliveries where id = p_delivery for update;
  if not found then raise exception 'La remisión no existe.' using errcode = '23503'; end if;
  if p_kind = 'carga' and not (select private.has_permission('erp.deliveries.manage')) then
    raise exception 'Las fotos de la carga las toma Almacén.' using errcode = '42501';
  end if;
  if p_kind = 'acta' and not private.erp_act_can_manage(p_delivery) then
    raise exception 'No puedes agregar fotos a esta acta.' using errcode = '42501';
  end if;
  if p_kind not in ('carga', 'acta') or p_path not like p_delivery::text || '/' || p_kind || '/%' then
    raise exception 'Foto inválida.' using errcode = '23514';
  end if;
  if d.status = 'cancelada' then raise exception 'La hoja está cancelada.' using errcode = '23514'; end if;
  if p_kind = 'acta' and d.status <> 'entregada' then raise exception 'El acta se llena cuando el material ya salió.' using errcode = '23514'; end if;
  if exists (select 1 from public.sales_delivery_acts where delivery_id = p_delivery and status = 'firmada') then
    raise exception 'El acta ya está firmada.' using errcode = '23514';
  end if;
  if not exists (select 1 from storage.objects where bucket_id = 'remisiones' and name = p_path) then
    raise exception 'La foto no se subió completa. Intenta de nuevo.' using errcode = '23514';
  end if;
  if (select count(*) from public.sales_delivery_photos where delivery_id = p_delivery) >= 40 then
    raise exception 'Ya hay 40 fotos en esta remisión.' using errcode = '23514';
  end if;
  if p_line is not null and not exists (select 1 from public.sales_delivery_lines where id = p_line and delivery_id = p_delivery) then
    raise exception 'El renglón no es de esta remisión.' using errcode = '23514';
  end if;
  insert into public.sales_delivery_photos (delivery_id, kind, path, line_id, caption)
  values (p_delivery, p_kind, p_path, p_line, left(nullif(trim(p_caption), ''), 200))
  returning id into v_id;
  update public.sales_deliveries set updated_at = now() where id = p_delivery;
  return v_id;
end $$;

-- Quitar una foto (solo antes de que la evidencia quede cerrada)
create or replace function public.erp_delivery_photo_remove(p_photo uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare ph public.sales_delivery_photos; d public.sales_deliveries;
begin
  select * into ph from public.sales_delivery_photos where id = p_photo for update;
  if not found then raise exception 'La foto no existe.' using errcode = '23503'; end if;
  select * into d from public.sales_deliveries where id = ph.delivery_id for update;
  if not ((ph.kind = 'carga' and (select private.has_permission('erp.deliveries.manage')))
          or (ph.kind = 'acta' and private.erp_act_can_manage(ph.delivery_id))) then
    raise exception 'No puedes quitar esta foto.' using errcode = '42501';
  end if;
  if ph.kind = 'carga' and d.status = 'entregada' then
    raise exception 'El material ya salió: las fotos de la carga quedan como evidencia.' using errcode = '23514';
  end if;
  if exists (select 1 from public.sales_delivery_acts where delivery_id = ph.delivery_id and status = 'firmada') then
    raise exception 'El acta ya está firmada.' using errcode = '23514';
  end if;
  delete from public.sales_delivery_photos where id = p_photo;
  update public.sales_deliveries set updated_at = now() where id = ph.delivery_id;
  return ph.path; -- la app borra el archivo
end $$;

-- Acta: crear o tomar la de la remisión
create or replace function private.erp_act_get_or_create(p_delivery uuid)
returns public.sales_delivery_acts language plpgsql security definer set search_path = '' as $$
declare d public.sales_deliveries; a public.sales_delivery_acts;
begin
  select * into d from public.sales_deliveries where id = p_delivery for update;
  if not found then raise exception 'La remisión no existe.' using errcode = '23503'; end if;
  if d.status <> 'entregada' then raise exception 'El acta se firma cuando el material ya salió.' using errcode = '23514'; end if;
  select * into a from public.sales_delivery_acts where delivery_id = p_delivery for update;
  if not found then
    insert into public.sales_delivery_acts (delivery_id, lines, terms_text)
    values (p_delivery, private.erp_act_snapshot(p_delivery), private.erp_act_terms())
    returning * into a;
  end if;
  if a.status = 'firmada' then raise exception 'El acta ya está firmada.' using errcode = '23514'; end if;
  return a;
end $$;

create or replace function public.erp_act_link(p_delivery uuid, p_sent_to text)
returns text language plpgsql security definer set search_path = '' as $$
declare a public.sales_delivery_acts; v_token text;
begin
  if not private.erp_act_can_manage(p_delivery) then raise exception 'No puedes enviar esta acta.' using errcode = '42501'; end if;
  a := private.erp_act_get_or_create(p_delivery);
  v_token := translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/=', '-_');
  update public.sales_delivery_acts set status = 'enviada',
         link_token_hash = encode(extensions.digest(convert_to(v_token, 'UTF8'), 'sha256'), 'hex'),
         link_expires_at = now() + interval '3 days', link_revoked_at = null,
         link_sent_to = left(nullif(trim(p_sent_to), ''), 200)
   where id = a.id;
  update public.sales_deliveries set updated_at = now() where id = p_delivery;
  return v_token;
end $$;

create or replace function public.erp_act_revoke(p_delivery uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare a public.sales_delivery_acts;
begin
  if not private.erp_act_can_manage(p_delivery) then raise exception 'No puedes revocar este enlace.' using errcode = '42501'; end if;
  select * into a from public.sales_delivery_acts where delivery_id = p_delivery for update;
  if not found or a.status <> 'enviada' then raise exception 'El acta no tiene un enlace activo.' using errcode = '23514'; end if;
  update public.sales_delivery_acts set status = 'pendiente', link_revoked_at = now(), link_token_hash = null where id = a.id;
  update public.sales_deliveries set updated_at = now() where id = p_delivery;
end $$;

-- Registrar la firma (común a en persona y enlace)
-- p = { name, accept, signature, lines: [{ line_id, condition: 'bien'|'detalle', note }], ip, ua }
create or replace function private.erp_act_record(p_delivery uuid, p jsonb, p_via text)
returns void language plpgsql security definer set search_path = '' as $$
declare a public.sales_delivery_acts; d public.sales_deliveries; o public.sales_orders;
        v_name text := btrim(coalesce(p ->> 'name', '')); v_png text := p ->> 'signature';
        v_headers json := nullif(current_setting('request.headers', true), '')::json;
        v_lines jsonb; v_given jsonb := coalesce(p -> 'lines', '[]'::jsonb); v_detail int; v_photos text;
begin
  a := private.erp_act_get_or_create(p_delivery);
  if (p ->> 'accept') is distinct from 'true' then raise exception 'Hay que aceptar el texto del acta.' using errcode = '23514'; end if;
  if char_length(v_name) < 3 then raise exception 'Escribe el nombre de quien recibe.' using errcode = '23514'; end if;
  if v_png is null or v_png not like 'data:image/png;base64,%' or char_length(v_png) < 200 or char_length(v_png) > 300000 then
    raise exception 'Falta la firma.' using errcode = '23514';
  end if;
  if jsonb_typeof(v_given) <> 'array' then raise exception 'Revisa cómo llegó cada renglón.' using errcode = '23514'; end if;
  -- Cada renglón con «bien» o «detalle»; el detalle lleva nota.
  select jsonb_agg(l || jsonb_build_object('condition', g ->> 'condition', 'note', left(nullif(btrim(g ->> 'note'), ''), 300))
                   order by ord)
    into v_lines
    from jsonb_array_elements(a.lines) with ordinality as x(l, ord)
    left join lateral (select e from jsonb_array_elements(v_given) e where e ->> 'line_id' = l ->> 'line_id' limit 1) y(g) on true;
  if exists (select 1 from jsonb_array_elements(v_lines) l where coalesce(l ->> 'condition', '') not in ('bien', 'detalle')) then
    raise exception 'Marca cómo llegó cada renglón: bien o con detalle.' using errcode = '23514';
  end if;
  if exists (select 1 from jsonb_array_elements(v_lines) l where l ->> 'condition' = 'detalle' and char_length(coalesce(l ->> 'note', '')) < 3) then
    raise exception 'Escribe qué detalle tiene cada renglón marcado «con detalle».' using errcode = '23514';
  end if;
  select count(*) into v_detail from jsonb_array_elements(v_lines) l where l ->> 'condition' = 'detalle';
  select string_agg(path, ',' order by path) into v_photos from public.sales_delivery_photos where delivery_id = p_delivery;

  insert into public.sales_delivery_act_signatures (act_id, png) values (a.id, v_png)
  on conflict (act_id) do update set png = excluded.png, created_at = now();
  update public.sales_delivery_acts set status = 'firmada', lines = v_lines,
         doc_hash = encode(extensions.digest(convert_to(v_lines::text || terms_text || coalesce(v_photos, '') || left(v_name, 120), 'UTF8'), 'sha256'), 'hex'),
         signed_name = left(v_name, 120), signed_at = now(), signed_via = p_via,
         signed_by = case when p_via = 'persona' then auth.uid() end,
         signed_ip = left(coalesce(nullif(p ->> 'ip', ''), v_headers ->> 'x-forwarded-for', v_headers ->> 'x-real-ip'), 120),
         signed_user_agent = left(coalesce(nullif(p ->> 'ua', ''), v_headers ->> 'user-agent'), 300),
         link_token_hash = null
   where id = a.id;

  select * into d from public.sales_deliveries where id = p_delivery;
  select * into o from public.sales_orders where id = d.order_id;
  update public.sales_deliveries set updated_at = now() where id = d.id;
  -- Aviso al vendedor; con detalle, también a Gerencia de ventas para decidir si hay reclamo o descuento.
  insert into public.notifications (user_id, kind, title, body, link, entity, entity_id)
  select distinct u, 'sistema',
         case when v_detail > 0 then 'Acta firmada con observaciones' else 'Acta de entrega firmada' end,
         d.folio || ' · pedido ' || o.folio || ' · recibió ' || left(v_name, 120)
           || case when v_detail > 0 then ' · ' || v_detail || ' renglón(es) con detalle' else '' end,
         '/erp/sales/remisiones/' || d.id, 'sales_delivery', d.id
    from (select o.owner_id as u
          union select o.secondary_owner_id
          union select ur.user_id from public.user_roles ur join public.roles r on r.id = ur.role_id join public.profiles pr on pr.id = ur.user_id
                 where v_detail > 0 and r.code = 'gerencia_ventas' and pr.is_active) t
   where u is not null;
end $$;

create or replace function public.erp_act_sign(p_delivery uuid, p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.erp_act_can_manage(p_delivery) then raise exception 'No puedes capturar la firma de esta acta.' using errcode = '42501'; end if;
  perform private.erp_act_record(p_delivery, p, 'persona');
end $$;

-- Página pública del enlace (sin cuenta): solo esa remisión, sin precios ni fotos
create or replace function private.erp_act_by_token(p_token text)
returns public.sales_delivery_acts language sql stable security definer set search_path = '' as $$
  select * from public.sales_delivery_acts
   where link_token_hash = encode(extensions.digest(convert_to(coalesce(p_token, ''), 'UTF8'), 'sha256'), 'hex')
     and char_length(coalesce(p_token, '')) >= 40;
$$;

create or replace function public.erp_act_public_get(p_token text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare a public.sales_delivery_acts; d public.sales_deliveries; o public.sales_orders; v_cust text;
begin
  a := private.erp_act_by_token(p_token);
  if a.id is null or a.status <> 'enviada' or a.link_revoked_at is not null then return jsonb_build_object('state', 'invalido'); end if;
  if a.link_expires_at < now() then return jsonb_build_object('state', 'vencido'); end if;
  select * into d from public.sales_deliveries where id = a.delivery_id;
  select * into o from public.sales_orders where id = d.order_id;
  select coalesce(ac.trade_name, ac.legal_name) into v_cust from public.accounts ac where ac.id = o.account_id;
  return jsonb_build_object('state', 'vigente', 'folio', d.folio, 'order_folio', o.folio, 'project', o.project_name, 'customer', v_cust,
    'delivered_on', d.delivered_on, 'lines', a.lines, 'terms', a.terms_text, 'expires_at', a.link_expires_at);
end $$;

create or replace function public.erp_act_public_sign(p_token text, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare a public.sales_delivery_acts;
begin
  a := private.erp_act_by_token(p_token);
  if a.id is null or a.status <> 'enviada' or a.link_revoked_at is not null then raise exception 'El enlace ya no es válido.' using errcode = '23514'; end if;
  if a.link_expires_at < now() then raise exception 'El enlace venció: pide uno nuevo a tu asesor.' using errcode = '23514'; end if;
  perform private.erp_act_record(a.delivery_id, p, 'enlace');
  select * into a from public.sales_delivery_acts where id = a.id;
  return jsonb_build_object('signed_at', a.signed_at, 'signed_name', a.signed_name, 'doc_hash', a.doc_hash);
end $$;

-- ---------------------------------------------------------------------------
-- 3) Recordatorio: remisión entregada hace 2 días sin acta firmada (una vez)
-- ---------------------------------------------------------------------------
create or replace function private.erp_act_reminders()
returns void language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  for r in
    select d.id, d.folio, o.folio as order_folio, o.owner_id, o.secondary_owner_id
      from public.sales_deliveries d join public.sales_orders o on o.id = d.order_id
     where d.status = 'entregada' and d.act_reminded_at is null
       and d.delivered_at < now() - interval '2 days'
       and not exists (select 1 from public.sales_delivery_acts a where a.delivery_id = d.id and a.status = 'firmada')
     for update of d skip locked
  loop
    insert into public.notifications (user_id, kind, title, body, link, entity, entity_id)
    select distinct u, 'sistema', 'Acta de entrega sin firmar', r.folio || ' · pedido ' || r.order_folio || ' · salió hace más de 2 días',
           '/erp/sales/remisiones/' || r.id, 'sales_delivery', r.id
      from (select r.owner_id as u union select r.secondary_owner_id
            union select ur.user_id from public.user_roles ur join public.roles ro on ro.id = ur.role_id join public.profiles pr on pr.id = ur.user_id
                   where ro.code = 'almacen' and pr.is_active) t
     where u is not null;
    update public.sales_deliveries set act_reminded_at = now() where id = r.id;
  end loop;
end $$;
revoke all on function private.erp_act_reminders() from public, anon, authenticated;
select cron.unschedule('erp-actas-sin-firma') where exists (select 1 from cron.job where jobname = 'erp-actas-sin-firma');
select cron.schedule('erp-actas-sin-firma', '35 15 * * *', 'select private.erp_act_reminders()'); -- 9:35 a.m. en León

-- Permisos de las funciones
revoke all on function public.erp_act_public_get(text), public.erp_act_public_sign(text, jsonb) from public;
grant execute on function public.erp_act_public_get(text), public.erp_act_public_sign(text, jsonb) to anon, authenticated;
revoke all on function public.erp_delivery_photo_add(uuid, text, text, uuid, text), public.erp_delivery_photo_remove(uuid),
                       public.erp_act_link(uuid, text), public.erp_act_revoke(uuid), public.erp_act_sign(uuid, jsonb) from public, anon;
grant execute on function public.erp_delivery_photo_add(uuid, text, text, uuid, text), public.erp_delivery_photo_remove(uuid),
                          public.erp_act_link(uuid, text), public.erp_act_revoke(uuid), public.erp_act_sign(uuid, jsonb) to authenticated;
revoke all on function private.erp_act_record(uuid, jsonb, text), private.erp_act_by_token(text), private.erp_act_get_or_create(uuid),
                       private.erp_act_snapshot(uuid), private.erp_act_can_manage(uuid) from public, anon, authenticated;

-- Reversa (si hiciera falta): select cron.unschedule('erp-actas-sin-firma'); borrar el disparador sales_deliveries_require_photo,
-- las funciones erp_act_* y erp_delivery_photo_*, las tablas sales_delivery_act_signatures, sales_delivery_acts y
-- sales_delivery_photos, la columna sales_deliveries.act_reminded_at, las políticas remisiones_* y el bucket «remisiones».
