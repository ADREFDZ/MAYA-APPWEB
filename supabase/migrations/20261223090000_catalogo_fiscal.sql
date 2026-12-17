-- ADR-117 · Datos fiscales del catálogo.
--
-- 1. Clave SAT del producto (c_ClaveProdServ, 8 dígitos), como «Series Name (SAT ClaveProdServ)» de SPS.
-- 2. Clave de unidad SAT (c_ClaveUnidad) en cada unidad de medida.
-- 3. Datos fiscales por material: clave SAT y fracción arancelaria que se proponen al dar de alta un producto y
--    con los que se llenan los que no los tienen. «Confirmado» = revisado (SPS, Marco o COMEX).
-- 4. Fracciones de la partida 68.02 con la tasa de la hoja de rentabilidad del equipo (por confirmar con el
--    pedimento: la tasa cambia por origen y tratado).

-- ---------------------------------------------------------------- 1 y 2
alter table public.products add column if not exists sat_product_key text check (sat_product_key is null or sat_product_key ~ '^[0-9]{8}$');
alter table public.units_of_measure add column if not exists sat_unit_key text check (sat_unit_key is null or sat_unit_key ~ '^[A-Z0-9]{2,3}$');
update public.units_of_measure u set sat_unit_key = v.k
  from (values ('M2', 'MTK'), ('PZA', 'H87'), ('ML', 'MTR'), ('KG', 'KGM'), ('JGO', 'SET')) as v(code, k)
 where u.code = v.code and u.sat_unit_key is null;

create or replace function public.erp_unit_sat_save(p jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v jsonb;
begin
  if not ((select private.has_permission('erp.config.manage')) or (select private.has_permission('admin.config.manage'))
          or (select private.has_permission('erp.catalog.manage'))) then
    raise exception 'Las claves de unidad las cambia Configuración o Catálogo.' using errcode = '42501';
  end if;
  if jsonb_typeof(p) <> 'array' or jsonb_array_length(p) > 50 then raise exception 'Lista inválida.' using errcode = '23514'; end if;
  for v in select * from jsonb_array_elements(p) loop
    if nullif(v ->> 'sat_unit_key', '') is not null and (v ->> 'sat_unit_key') !~ '^[A-Z0-9]{2,3}$' then
      raise exception 'La clave de unidad «%» no es válida (p. ej. MTK, H87).', v ->> 'sat_unit_key' using errcode = '23514';
    end if;
    update public.units_of_measure set sat_unit_key = nullif(v ->> 'sat_unit_key', '') where code = v ->> 'code';
  end loop;
end $$;
revoke all on function public.erp_unit_sat_save(jsonb) from public, anon;
grant execute on function public.erp_unit_sat_save(jsonb) to authenticated;

-- ---------------------------------------------------------------- 3. fracciones de la partida 68.02
insert into public.tariff_fractions (code, description, igi_rate, position) values
  ('6802.91.01', 'Mármol, travertinos y alabastro (trabajados)', 0.15, 10),
  ('6802.92.91', 'Las demás piedras calizas (trabajadas)', 0.15, 20),
  ('6802.93.01', 'Granito (trabajado)', 0, 30),
  ('6802.99.99', 'Las demás piedras (trabajadas): cuarcita, cantera, basalto', 0.15, 40)
on conflict (code) do nothing;

-- ---------------------------------------------------------------- 4. datos fiscales por material
create table if not exists public.material_tax_defaults (
  material text primary key check (char_length(material) between 2 and 80),
  sat_product_key text check (sat_product_key is null or sat_product_key ~ '^[0-9]{8}$'),
  sat_description text check (sat_description is null or char_length(sat_description) <= 120),
  tariff_code text references public.tariff_fractions(code) on update cascade,
  confirmed boolean not null default false,
  position int not null default 0,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);
alter table public.material_tax_defaults enable row level security;
drop policy if exists material_tax_defaults_select on public.material_tax_defaults;
create policy material_tax_defaults_select on public.material_tax_defaults for select to authenticated using (true);
drop trigger if exists material_tax_defaults_audit on public.material_tax_defaults;
create trigger material_tax_defaults_audit after insert or update or delete on public.material_tax_defaults for each row execute function private.audit_row();

insert into public.material_tax_defaults (material, sat_product_key, sat_description, tariff_code, confirmed, position) values
  ('Mármol', '11111605', 'Mármol', '6802.91.01', true, 10),
  ('Travertino', '11111602', 'Travertino', '6802.91.01', false, 20),
  ('Ónix', '11111603', 'Alabastro', '6802.91.01', false, 30),
  ('Granito', '11111604', 'Granito', '6802.93.01', true, 40),
  ('Caliza', '11111608', 'Caliza', '6802.92.91', false, 50),
  ('Piedra caliza', '11111608', 'Caliza', '6802.92.91', false, 60),
  ('Piedra Maya', '11111608', 'Caliza', '6802.92.91', false, 70),
  ('Cuarcita', '11111600', 'Piedra', '6802.99.99', false, 80),
  ('Cantera', '11111600', 'Piedra', '6802.99.99', false, 90),
  ('Recinto', '11111609', 'Basalto', '6802.99.99', false, 100)
on conflict (material) do nothing;

create or replace function public.erp_material_tax_save(p jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v jsonb; v_pos int := 0;
begin
  if not ((select private.has_permission('erp.config.manage')) or (select private.has_permission('admin.config.manage'))
          or (select private.has_permission('erp.catalog.manage'))) then
    raise exception 'Los datos fiscales los cambia Configuración o Catálogo.' using errcode = '42501';
  end if;
  if jsonb_typeof(p) <> 'array' or jsonb_array_length(p) > 80 then raise exception 'Lista inválida.' using errcode = '23514'; end if;
  for v in select * from jsonb_array_elements(p) loop
    v_pos := v_pos + 10;
    if char_length(trim(coalesce(v ->> 'material', ''))) < 2 then raise exception 'Cada renglón necesita su material.' using errcode = '23514'; end if;
    if nullif(v ->> 'sat_product_key', '') is not null and (v ->> 'sat_product_key') !~ '^[0-9]{8}$' then
      raise exception 'La clave SAT de «%» lleva 8 dígitos.', trim(v ->> 'material') using errcode = '23514';
    end if;
    if nullif(v ->> 'tariff_code', '') is not null and not exists (select 1 from public.tariff_fractions where code = v ->> 'tariff_code') then
      raise exception 'Elige una fracción del catálogo para «%».', trim(v ->> 'material') using errcode = '23514';
    end if;
    insert into public.material_tax_defaults (material, sat_product_key, sat_description, tariff_code, confirmed, position, updated_at, updated_by)
    values (trim(v ->> 'material'), nullif(v ->> 'sat_product_key', ''), left(nullif(trim(v ->> 'sat_description'), ''), 120),
            nullif(v ->> 'tariff_code', ''), coalesce((v ->> 'confirmed')::boolean, false), v_pos, now(), auth.uid())
    on conflict (material) do update set sat_product_key = excluded.sat_product_key, sat_description = excluded.sat_description,
      tariff_code = excluded.tariff_code, confirmed = excluded.confirmed, position = excluded.position, updated_at = now(), updated_by = auth.uid();
  end loop;
  delete from public.material_tax_defaults where material not in (select trim(x ->> 'material') from jsonb_array_elements(p) x);
end $$;
revoke all on function public.erp_material_tax_save(jsonb) from public, anon;
grant execute on function public.erp_material_tax_save(jsonb) to authenticated;

-- Material de un producto: el capturado o, si no tiene, el de los 2 primeros dígitos de su SKU (generador de MAYA;
-- los SKU de 11 o 14 dígitos perdieron el 0 inicial).
create or replace function private.erp_product_material(p_material text, p_sku text)
returns text
language sql
stable security definer
set search_path = ''
as $$
  select coalesce(nullif(trim(p_material), ''), (
    select c.name from public.sku_codes c
     where c.kind = 'material'
       and c.code = case
         when regexp_replace(coalesce(p_sku, ''), '-.*$', '') ~ '^[0-9]+$' and length(regexp_replace(p_sku, '-.*$', '')) in (11, 14)
           then lpad(left(p_sku, 1), 2, '0')
         when regexp_replace(coalesce(p_sku, ''), '-.*$', '') ~ '^[0-9]+$' and length(regexp_replace(p_sku, '-.*$', '')) in (12, 15, 16)
           then left(p_sku, 2)
       end));
$$;
revoke all on function private.erp_product_material(text, text) from public, anon, authenticated;

-- Cuántos productos activos llenaría cada material (para el botón «Llenar»).
create or replace function public.erp_material_tax_preview()
returns table(material text, products int, missing_sat int, missing_fraction int, fillable int)
language sql
stable security definer
set search_path = ''
as $$
  with p as (
    select private.erp_product_material(pr.material, pr.sku) as m, pr.sat_product_key, pr.tariff_code
      from public.products pr where pr.is_active
  )
  select coalesce(p.m, ''), count(*)::int,
         count(*) filter (where p.sat_product_key is null)::int,
         count(*) filter (where p.tariff_code is null)::int,
         count(*) filter (where (p.sat_product_key is null and d.sat_product_key is not null) or (p.tariff_code is null and d.tariff_code is not null))::int
    from p left join public.material_tax_defaults d on lower(d.material) = lower(p.m)
   where (select private.has_permission('erp.catalog.read')) or (select private.has_permission('erp.catalog.manage'))
   group by 1;
$$;
revoke all on function public.erp_material_tax_preview() from public, anon;
grant execute on function public.erp_material_tax_preview() to authenticated;

-- Llena lo que falta (nunca cambia lo capturado): material desde el SKU, clave SAT y fracción desde su material.
create or replace function public.erp_material_tax_fill()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_mat int; v_sat int; v_fr int;
begin
  if not (select private.has_permission('erp.catalog.manage')) then
    raise exception 'Solo quien administra el catálogo llena los datos fiscales.' using errcode = '42501';
  end if;
  perform set_config('maya.erp_bulk', 'on', true);
  update public.products p set material = private.erp_product_material(null, p.sku)
   where p.is_active and nullif(trim(p.material), '') is null and private.erp_product_material(null, p.sku) is not null;
  get diagnostics v_mat = row_count;
  update public.products p set sat_product_key = d.sat_product_key
    from public.material_tax_defaults d
   where p.is_active and p.sat_product_key is null and d.sat_product_key is not null and lower(d.material) = lower(p.material);
  get diagnostics v_sat = row_count;
  update public.products p set tariff_code = d.tariff_code
    from public.material_tax_defaults d
   where p.is_active and p.tariff_code is null and d.tariff_code is not null and lower(d.material) = lower(p.material);
  get diagnostics v_fr = row_count;
  perform set_config('maya.erp_bulk', 'off', true);
  return jsonb_build_object('material', v_mat, 'sat', v_sat, 'fraction', v_fr);
end $$;
revoke all on function public.erp_material_tax_fill() from public, anon;
grant execute on function public.erp_material_tax_fill() to authenticated;
