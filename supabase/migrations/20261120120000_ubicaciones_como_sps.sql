-- Configuración del ERP como SPS (20 nov 2026, ADR-041).
--   · Ubicaciones (Locations de SPS) = las sucursales de MAYA (MSI León, MSI - Sureste Cancún), con los datos de la
--     tarjeta de SPS: razón social, nombre corto, tipo, dirección, teléfono y condición de pago por defecto.
--     Cada ubicación tiene su almacén (si maneja inventario) y sus racks/zonas.
--   · Las administra quien tiene «erp.config.manage» (además de «admin.config.manage»).
--   · Último acceso de cada usuario para la pantalla de Usuarios (como «Logins» en SPS).
-- Solo agrega; no borra nada. Se corre a mano en el SQL Editor.

alter table public.branches
  add column if not exists legal_name text check (char_length(legal_name) <= 200),
  add column if not exists kind text not null default 'showroom' check (kind in ('centro_distribucion', 'showroom', 'bodega', 'consignacion')),
  add column if not exists address_line1 text check (char_length(address_line1) <= 200),
  add column if not exists address_line2 text check (char_length(address_line2) <= 200),
  add column if not exists postal_code text check (postal_code ~ '^[0-9]{5}$'),
  add column if not exists country text not null default 'México' check (char_length(country) <= 60),
  add column if not exists phone text check (char_length(phone) <= 30),
  add column if not exists payment_terms_code text references public.payment_terms (code),
  add column if not exists notes text check (char_length(notes) <= 1000),
  add column if not exists email text check (char_length(email) <= 120),
  add column if not exists website text check (char_length(website) <= 120),
  add column if not exists latitude numeric(9, 6) check (latitude between -90 and 90),
  add column if not exists longitude numeric(9, 6) check (longitude between -180 and 180),
  add column if not exists billing_address_line1 text check (char_length(billing_address_line1) <= 200),
  add column if not exists billing_address_line2 text check (char_length(billing_address_line2) <= 200),
  add column if not exists billing_city_line text check (char_length(billing_city_line) <= 200),
  add column if not exists is_profit_center boolean not null default true;
create index if not exists branches_payment_terms_idx on public.branches (payment_terms_code);

-- Datos de las tarjetas de SPS (Setup → Locations), tal como están capturados ahí.
update public.branches set
  legal_name = 'MAYA STONE IMPORTS SA DE CV', kind = 'centro_distribucion',
  address_line1 = 'BLVD FCO VILLA 4602 BODA4', address_line2 = 'COL. SAN CAYETANO DE MEDINA',
  city = 'León', state = 'Guanajuato', postal_code = '37235', phone = '4778544048',
  email = 'admin@gpomaya.com', website = 'gpomaya.com', latitude = 21.1455128, longitude = -101.634853,
  billing_address_line1 = 'Farallon 413-A INT 1', billing_address_line2 = 'Col. Jardines del Moral', billing_city_line = 'León GTO 37160',
  payment_terms_code = (select code from public.payment_terms where code = 'contado')
where code = 'MSI' and legal_name is null;
update public.branches set
  legal_name = 'Maya - Cancun', kind = 'showroom',
  address_line1 = 'EDIFICIO PORT MARINA 24-1-1, UC24-1, AVENIDA BONAMPAK', address_line2 = 'MANZANA 27 LOTE 1-02 SECCION E',
  city = 'Cancún', state = 'Quintana Roo', postal_code = '77500',
  payment_terms_code = (select code from public.payment_terms where code = 'contado')
where code = 'MSI-SURESTE' and legal_name is null;

-- Configuración del ERP: ubicaciones, almacenes y racks también los administra «erp.config.manage».
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'branches' and policyname = 'branches_write_erp') then
    create policy branches_write_erp on public.branches for all to authenticated
      using ((select private.has_permission('erp.config.manage'))) with check ((select private.has_permission('erp.config.manage')));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'warehouses' and policyname = 'warehouses_write_erp') then
    create policy warehouses_write_erp on public.warehouses for all to authenticated
      using ((select private.has_permission('erp.config.manage'))) with check ((select private.has_permission('erp.config.manage')));
  end if;
end $$;

-- Último acceso de cada usuario (de Supabase Auth), solo para quien ve usuarios.
create or replace function public.admin_user_last_sign_in()
returns table (id uuid, last_sign_in_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select u.id, u.last_sign_in_at from auth.users u
  where (select private.has_permission('admin.users.read'));
$$;
revoke all on function public.admin_user_last_sign_in() from public, anon;
grant execute on function public.admin_user_last_sign_in() to authenticated;
