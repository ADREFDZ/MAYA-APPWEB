-- CRM: columnas de Leads y Deals iguales a los tableros de Monday (1. Leads y 2. Deals).
-- Solo agrega columnas y listas; no toca datos existentes ni tablas del ERP.

-- Leads: Proyecto, Empresa, Contacto, Comentarios AA, Fecha de asignación y Comentarios pasados.
alter table public.leads
  add column if not exists project text check (char_length(project) <= 200),
  add column if not exists company text check (char_length(company) <= 200),
  add column if not exists contact_name text check (char_length(contact_name) <= 200),
  add column if not exists comments_aa text,
  add column if not exists assigned_at timestamptz,
  add column if not exists past_comments text;

-- Deals: Ubicación, SPS (MXN S/IVA), Fecha de cierre real, Negocio, Tipo de proyecto y % Anticipo.
alter table public.deals
  add column if not exists location text check (char_length(location) <= 120),
  add column if not exists sps_mxn numeric(14,2) check (sps_mxn is null or sps_mxn >= 0),
  add column if not exists closed_at date,
  add column if not exists negocio text,
  add column if not exists project_type text,
  add column if not exists advance_pct text;

-- Fechas automáticas (como en Monday):
--  * Lead: «Fecha de asignación» = cuando se asigna o cambia el vendedor.
--  * Deal: «Fecha de cierre real» = hoy cuando pasa a Ganada o Perdida; se limpia si se reabre.
create or replace function private.crm_monday_dates()
returns trigger
language plpgsql
set search_path to ''
as $$
begin
  if tg_table_name = 'leads' then
    if new.owner_id is not null and (tg_op = 'INSERT' or new.owner_id is distinct from old.owner_id) then
      new.assigned_at := now();
    end if;
  else
    if new.stage in ('ganada', 'perdida') then
      if tg_op = 'INSERT' or old.stage is distinct from new.stage then
        new.closed_at := current_date;
      end if;
    elsif tg_op = 'UPDATE' and old.stage in ('ganada', 'perdida') then
      new.closed_at := null;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists leads_monday_dates on public.leads;
create trigger leads_monday_dates before insert or update on public.leads
  for each row execute function private.crm_monday_dates();
drop trigger if exists deals_monday_dates on public.deals;
create trigger deals_monday_dates before insert or update on public.deals
  for each row execute function private.crm_monday_dates();

-- Listas nuevas editables en Administración → Listas del CRM.
alter table public.crm_options drop constraint if exists crm_options_list_check;
alter table public.crm_options add constraint crm_options_list_check check (list = any (array[
  'origen', 'tipo_cliente', 'motivo_no_calificado', 'linea_negocio', 'pronostico', 'motivo_perdida',
  'negocio', 'tipo_proyecto', 'anticipo'
]));

insert into public.crm_options (list, code, label, position) values
  ('negocio', 'proyectos', 'Proyectos', 1),
  ('negocio', 'retail', 'Retail', 2),
  ('tipo_proyecto', 'stock', 'Stock', 1),
  ('tipo_proyecto', 'origen', 'Origen', 2),
  ('tipo_proyecto', 'por_definir', 'Por definir', 3),
  ('tipo_proyecto', 'revisar', 'Revisar', 4),
  ('anticipo', 'p50', '50%', 1),
  ('anticipo', 'p60', '60%', 2),
  ('anticipo', 'p70', '70%', 3),
  ('anticipo', 'p100', '100%', 4),
  ('anticipo', 'revisar', 'Revisar', 5)
on conflict do nothing;

-- El orden de columnas guardado se reinicia para que aparezca el orden de Monday
-- (los grupos y las columnas propias se conservan).
update public.crm_board_settings set layout = jsonb_set(coalesce(layout, '{}'::jsonb), '{columns}', '[]'::jsonb);
