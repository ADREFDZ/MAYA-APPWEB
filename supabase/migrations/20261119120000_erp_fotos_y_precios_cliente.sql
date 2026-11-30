-- ERP · Fase 1 — Fotos de producto y precios por cliente (Customer Price List de SPS). 19 nov 2026, ADR-039.
-- Correr DESPUÉS de 20261118120000_erp_sku_y_cotizaciones.sql. Solo crea y agrega; no borra nada.

-- ---------------------------------------------------------------------------
-- 1) Foto del producto (como «Picture» en SPS). Las fotos de materiales no son documentos comerciales:
--    bucket de lectura pública; solo quien administra el catálogo sube o cambia.
-- ---------------------------------------------------------------------------
alter table public.products add column if not exists image_path text check (char_length(image_path) <= 300);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('product-images', 'product-images', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'maya_product_images_write') then
    create policy maya_product_images_write on storage.objects for insert to authenticated
      with check (bucket_id = 'product-images' and (select private.has_permission('erp.catalog.manage')));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'maya_product_images_update') then
    create policy maya_product_images_update on storage.objects for update to authenticated
      using (bucket_id = 'product-images' and (select private.has_permission('erp.catalog.manage')))
      with check (bucket_id = 'product-images' and (select private.has_permission('erp.catalog.manage')));
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2) Precios por cliente (Customer Price List / Special Prices de SPS): precio especial de un producto para
--    una cuenta, con fecha de inicio y de vencimiento opcional. La cotización lo usa antes que la lista.
-- ---------------------------------------------------------------------------
create table if not exists public.customer_prices (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts (id),
  product_id uuid not null references public.products (id),
  currency_code char(3) not null references public.currencies (code),
  unit_code text not null references public.units_of_measure (code),
  price numeric(18, 4) not null check (price >= 0),
  valid_from date not null default current_date,
  valid_to date check (valid_to is null or valid_to >= valid_from),
  notes text check (char_length(notes) <= 500),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);
create index if not exists customer_prices_account_idx on public.customer_prices (account_id, product_id);
create index if not exists customer_prices_product_idx on public.customer_prices (product_id);
create index if not exists customer_prices_currency_idx on public.customer_prices (currency_code);
create index if not exists customer_prices_unit_idx on public.customer_prices (unit_code);

alter table public.customer_prices enable row level security;
-- Ve los precios quien ve el catálogo y además puede ver la cuenta (un vendedor, solo los de sus clientes).
create policy customer_prices_select on public.customer_prices for select to authenticated using (
  ((select private.has_permission('erp.catalog.read')) or (select private.has_permission('erp.catalog.manage')))
  and private.can_read_account(account_id)
);
create policy customer_prices_insert on public.customer_prices for insert to authenticated
  with check ((select private.has_permission('erp.catalog.manage')) or (select private.has_permission('erp.discounts.approve')));
create policy customer_prices_update on public.customer_prices for update to authenticated
  using ((select private.has_permission('erp.catalog.manage')) or (select private.has_permission('erp.discounts.approve')))
  with check ((select private.has_permission('erp.catalog.manage')) or (select private.has_permission('erp.discounts.approve')));
grant select, insert, update on public.customer_prices to authenticated;

create or replace function private.customer_prices_touch()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;
drop trigger if exists customer_prices_touch on public.customer_prices;
create trigger customer_prices_touch before update on public.customer_prices for each row execute function private.customer_prices_touch();

-- Sin aviso de tiempo real: el canal del catálogo lo escuchan todos los vendedores y estos precios son por
-- cliente (un vendedor solo debe ver los de sus cuentas). La pantalla recarga después de cada cambio propio.

-- ---------------------------------------------------------------------------
-- 3) Avance del ERP
-- ---------------------------------------------------------------------------
update public.erp_module_items set done = true, updated_at = now()
 where module_code = 'productos' and label = 'Atributos y fotos';
