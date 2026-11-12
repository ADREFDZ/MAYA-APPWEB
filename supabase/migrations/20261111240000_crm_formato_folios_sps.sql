-- Folios reales de SPS (análisis del 11 nov 2026): QUOTE = oportunidad-versión («1822-1»), SO = número («1383»).
-- Reemplaza la regla ####-## que rechazaba los folios reales.
alter table public.deals drop constraint if exists deals_quote_sps_format;
alter table public.deals drop constraint if exists deals_so_sps_format;
alter table public.deals add constraint deals_quote_sps_format check (quote_sps is null or quote_sps ~ '^[0-9]{3,6}-[0-9]{1,2}$');
alter table public.deals add constraint deals_so_sps_format check (so_sps is null or so_sps ~ '^[0-9]{3,6}$');

create or replace function private.crm_convert(p_lead_id uuid, p_business_line text, p_quote_sps text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare v_lead public.leads%rowtype; v_deal uuid;
begin
  select * into v_lead from public.leads where id = p_lead_id for update;
  if not found then raise exception 'Lead no encontrado' using errcode = 'P0002'; end if;
  if v_lead.deal_id is not null then return v_lead.deal_id; end if;
  if v_lead.stage <> 'calificado' then raise exception 'Solo un lead calificado se convierte en Deal' using errcode = '22023'; end if;
  insert into public.deals (lead_id, name, owner_id, business_line, quote_sps, contact_name, comments)
  values (v_lead.id, v_lead.name, v_lead.owner_id, nullif(p_business_line, ''),
          coalesce(nullif(trim(p_quote_sps), ''), case when trim(v_lead.quote_sps) ~ '^[0-9]{3,6}-[0-9]{1,2}$' then trim(v_lead.quote_sps) end),
          v_lead.name, '')
  returning id into v_deal;
  update public.leads set deal_id = v_deal, next_follow_up = null where id = v_lead.id;
  insert into public.crm_activities (lead_id, kind, content, created_by) values (v_lead.id, 'sistema', 'Convertido en Deal', auth.uid());
  insert into public.crm_activities (deal_id, kind, content, created_by) values (v_deal, 'sistema', 'Creado desde el lead ' || v_lead.code, auth.uid());
  return v_deal;
end $$;

create or replace function public.crm_convert_lead(p_lead_id uuid, p_business_line text, p_quote_sps text default null)
returns uuid
language plpgsql
set search_path = ''
as $$
declare v_stage text; v_deal uuid;
begin
  select stage, deal_id into v_stage, v_deal from public.leads where id = p_lead_id;
  if not found then raise exception 'Lead no encontrado o sin permiso' using errcode = '42501'; end if;
  if v_deal is not null then return v_deal; end if;
  if v_stage <> 'calificado' then raise exception 'Solo un lead calificado se convierte en Deal' using errcode = '22023'; end if;
  if not (private.has_permission('crm.deals.update_all') or private.has_permission('crm.deals.create')) then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  if nullif(trim(p_quote_sps), '') is not null and trim(p_quote_sps) !~ '^[0-9]{3,6}-[0-9]{1,2}$' then
    raise exception 'El QUOTE SPS debe tener el formato de SPS, por ejemplo 1822-1' using errcode = '22023';
  end if;
  return private.crm_convert(p_lead_id, p_business_line, trim(p_quote_sps));
end $$;
