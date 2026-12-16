-- Búsqueda global (Ctrl K, ADR-083): clientes y contactos, leads y deals, cotizaciones, pedidos, OC, SIPL,
-- materiales y placas en una sola llamada.
--
-- Permisos: la función es SECURITY INVOKER, así que cada tabla aplica su propia RLS. Nadie encuentra algo que no
-- podría abrir (si su rol no ve compras, no aparecen OC ni SIPL; un vendedor con «solo míos» ve solo sus deals).
-- Sin acentos ni mayúsculas: private.search_fold. Índices de trigramas para que siga rápida con miles de registros.

create or replace function private.search_fold(p text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select lower(translate(coalesce(p, ''),
    'ÁÀÄÂÃÉÈËÊÍÌÏÎÓÒÖÔÕÚÙÜÛÑÇáàäâãéèëêíìïîóòöôõúùüûñç',
    'AAAAAEEEEIIIIOOOOOUUUUNCaaaaaeeeeiiiiooooouuuunc'));
$$;

grant execute on function private.search_fold(text) to authenticated;

-- Índices (expresiones idénticas a las de la búsqueda).
create index if not exists accounts_search_trgm on public.accounts using gin (private.search_fold(
  coalesce(legal_name, '') || ' ' || coalesce(trade_name, '') || ' ' || coalesce(rfc, '') || ' ' || coalesce(code, '') || ' ' || coalesce(email, '') || ' ' || coalesce(phone_e164, '')
) extensions.gin_trgm_ops);
create index if not exists contacts_search_trgm on public.contacts using gin (private.search_fold(
  coalesce(first_name, '') || ' ' || coalesce(last_name, '') || ' ' || coalesce(email, '') || ' ' || coalesce(phone_e164, '') || ' ' || coalesce(whatsapp_e164, '')
) extensions.gin_trgm_ops);
create index if not exists leads_search_trgm on public.leads using gin (private.search_fold(
  coalesce(name, '') || ' ' || coalesce(code, '') || ' ' || coalesce(company, '') || ' ' || coalesce(contact_name, '') || ' ' || coalesce(email, '') || ' ' || coalesce(whatsapp_e164, '') || ' ' || coalesce(project, '')
) extensions.gin_trgm_ops);
create index if not exists products_search_trgm on public.products using gin (private.search_fold(
  coalesce(name, '') || ' ' || coalesce(sku, '') || ' ' || coalesce(legacy_sku, '') || ' ' || coalesce(material, '') || ' ' || coalesce(collection, '')
) extensions.gin_trgm_ops);

-- kind: account | contact | lead | deal | quote | order | po | sipl | product | slab
-- title / sub: lo que se muestra; status: código del estado (la app pone el nombre y el color);
-- target: id que abre (la cuenta para un contacto); image: foto del material (placas y materiales).
create or replace function public.app_search(p_q text, p_kind text default null, p_limit int default 5)
returns table (kind text, id uuid, title text, sub text, status text, target uuid, image text, rank int)
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  q text := btrim(coalesce(p_q, ''));
  f text;
  pat text;
  pats text[];
  pre text;
  lim int := least(greatest(coalesce(p_limit, 5), 1), 25);
begin
  if char_length(q) < 2 then
    return;
  end if;
  f := private.search_fold(left(q, 80));
  -- Los comodines que escribe la persona se buscan como texto.
  f := replace(replace(replace(f, '\', '\\'), '%', '\%'), '_', '\_');
  -- Varias palabras: todas deben aparecer, en cualquier orden («lomas cocina»). La más larga usa el índice.
  select array_agg('%' || w || '%' order by char_length(w) desc) into pats
  from regexp_split_to_table(btrim(f), '\s+') w where w <> '';
  pat := pats[1];
  pre := f || '%';

  if p_kind is null or p_kind = 'clientes' then
    return query
      select 'account'::text, a.id, coalesce(nullif(a.trade_name, ''), a.legal_name),
             concat_ws(' · ', case when nullif(a.trade_name, '') is not null and a.trade_name <> a.legal_name then a.legal_name end,
                       nullif(a.rfc, ''), nullif(a.code, '')),
             case when a.is_customer then 'cliente' when a.is_supplier then 'proveedor' when a.is_specifier then 'especificador' else 'cuenta' end,
             a.id, null::text,
             case when private.search_fold(coalesce(nullif(a.trade_name, ''), a.legal_name)) like pre then 0 else 1 end
      from public.accounts a
      where private.search_fold(coalesce(a.legal_name, '') || ' ' || coalesce(a.trade_name, '') || ' ' || coalesce(a.rfc, '') || ' ' || coalesce(a.code, '') || ' ' || coalesce(a.email, '') || ' ' || coalesce(a.phone_e164, '')) like pat and private.search_fold(coalesce(a.legal_name, '') || ' ' || coalesce(a.trade_name, '') || ' ' || coalesce(a.rfc, '') || ' ' || coalesce(a.code, '') || ' ' || coalesce(a.email, '') || ' ' || coalesce(a.phone_e164, '')) like all (pats)
      order by 8, (not a.is_active), a.updated_at desc nulls last
      limit lim;

    return query
      select 'contact'::text, c.id, btrim(coalesce(c.first_name, '') || ' ' || coalesce(c.last_name, '')),
             concat_ws(' · ', nullif(c.job_title, ''), coalesce(nullif(ac.trade_name, ''), ac.legal_name)),
             'contacto'::text, c.account_id, null::text,
             case when private.search_fold(coalesce(c.first_name, '') || ' ' || coalesce(c.last_name, '')) like pre then 0 else 1 end
      from public.contacts c
      left join public.accounts ac on ac.id = c.account_id
      where c.account_id is not null
        and private.search_fold(coalesce(c.first_name, '') || ' ' || coalesce(c.last_name, '') || ' ' || coalesce(c.email, '') || ' ' || coalesce(c.phone_e164, '') || ' ' || coalesce(c.whatsapp_e164, '')) like pat and private.search_fold(coalesce(c.first_name, '') || ' ' || coalesce(c.last_name, '') || ' ' || coalesce(c.email, '') || ' ' || coalesce(c.phone_e164, '') || ' ' || coalesce(c.whatsapp_e164, '')) like all (pats)
      order by 8, (not c.is_active), c.updated_at desc nulls last
      limit lim;
  end if;

  if p_kind is null or p_kind = 'deals' then
    return query
      select 'deal'::text, d.id, coalesce(nullif(d.name, ''), d.code),
             concat_ws(' · ', coalesce(nullif(ad.trade_name, ''), ad.legal_name, nullif(d.contact_name, '')), nullif(d.location, ''), nullif(d.code, '')),
             d.stage, d.id, null::text,
             case when private.search_fold(coalesce(d.name, '')) like pre then 0 else 1 end
      from public.deals d
      left join public.accounts ad on ad.id = d.account_id
      where private.search_fold(coalesce(d.name, '') || ' ' || coalesce(d.code, '') || ' ' || coalesce(d.contact_name, '') || ' ' || coalesce(d.quote_sps, '') || ' ' || coalesce(d.so_sps, '') || ' ' || coalesce(d.location, '') || ' ' || coalesce(ad.legal_name, '') || ' ' || coalesce(ad.trade_name, '')) like all (pats)
      order by 8, d.updated_at desc nulls last
      limit lim;

    return query
      select 'lead'::text, l.id, coalesce(nullif(l.name, ''), nullif(l.company, ''), l.code),
             concat_ws(' · ', nullif(l.company, ''), nullif(l.contact_name, ''), nullif(l.location, ''), nullif(l.code, '')),
             l.stage, l.id, null::text,
             case when private.search_fold(coalesce(l.name, '')) like pre then 0 else 1 end
      from public.leads l
      where private.search_fold(coalesce(l.name, '') || ' ' || coalesce(l.code, '') || ' ' || coalesce(l.company, '') || ' ' || coalesce(l.contact_name, '') || ' ' || coalesce(l.email, '') || ' ' || coalesce(l.whatsapp_e164, '') || ' ' || coalesce(l.project, '')) like pat and private.search_fold(coalesce(l.name, '') || ' ' || coalesce(l.code, '') || ' ' || coalesce(l.company, '') || ' ' || coalesce(l.contact_name, '') || ' ' || coalesce(l.email, '') || ' ' || coalesce(l.whatsapp_e164, '') || ' ' || coalesce(l.project, '')) like all (pats)
      order by 8, (l.stage = 'deal'), l.updated_at desc nulls last
      limit lim;
  end if;

  if p_kind is null or p_kind = 'documentos' then
    return query
      select 'quote'::text, x.id, x.folio,
             concat_ws(' · ', coalesce(nullif(aq.trade_name, ''), aq.legal_name), nullif(x.project_name, ''), nullif(x.customer_po, '')),
             x.status, x.id, null::text,
             case when private.search_fold(x.folio) like pre then 0 else 1 end
      from public.quotes x
      left join public.accounts aq on aq.id = x.account_id
      where private.search_fold(coalesce(x.folio, '') || ' ' || coalesce(x.project_name, '') || ' ' || coalesce(x.customer_po, '') || ' ' || coalesce(aq.legal_name, '') || ' ' || coalesce(aq.trade_name, '')) like all (pats)
      order by 8, x.created_at desc
      limit lim;

    return query
      select 'order'::text, o.id, o.folio,
             concat_ws(' · ', coalesce(nullif(ao.trade_name, ''), ao.legal_name), nullif(o.project_name, ''), nullif(o.customer_po, '')),
             o.status, o.id, null::text,
             case when private.search_fold(o.folio) like pre then 0 else 1 end
      from public.sales_orders o
      left join public.accounts ao on ao.id = o.account_id
      where private.search_fold(coalesce(o.folio, '') || ' ' || coalesce(o.project_name, '') || ' ' || coalesce(o.customer_po, '') || ' ' || coalesce(ao.legal_name, '') || ' ' || coalesce(ao.trade_name, '')) like all (pats)
      order by 8, o.created_at desc
      limit lim;

    return query
      select 'po'::text, p.id, p.folio,
             concat_ws(' · ', coalesce(nullif(ap.trade_name, ''), ap.legal_name), nullif(p.supplier_so, '')),
             p.status, p.id, null::text,
             case when private.search_fold(p.folio) like pre then 0 else 1 end
      from public.purchase_orders p
      left join public.accounts ap on ap.id = p.supplier_id
      where private.search_fold(coalesce(p.folio, '') || ' ' || coalesce(p.supplier_so, '') || ' ' || coalesce(ap.legal_name, '') || ' ' || coalesce(ap.trade_name, '')) like all (pats)
      order by 8, p.created_at desc
      limit lim;

    return query
      select 'sipl'::text, s.id, s.folio,
             concat_ws(' · ', coalesce(nullif(asu.trade_name, ''), asu.legal_name), nullif(s.invoice_number, ''), nullif(s.container_number, '')),
             s.status, s.id, null::text,
             case when private.search_fold(s.folio) like pre then 0 else 1 end
      from public.supplier_invoices s
      left join public.accounts asu on asu.id = s.supplier_id
      where private.search_fold(coalesce(s.folio, '') || ' ' || coalesce(s.invoice_number, '') || ' ' || coalesce(s.container_number, '') || ' ' || coalesce(s.bl_number, '') || ' ' || coalesce(s.pedimento_number, '') || ' ' || coalesce(asu.legal_name, '') || ' ' || coalesce(asu.trade_name, '')) like all (pats)
      order by 8, s.created_at desc
      limit lim;
  end if;

  if p_kind is null or p_kind = 'inventario' then
    return query
      select 'product'::text, pr.id, pr.name,
             concat_ws(' · ', nullif(pr.sku, ''), nullif(pr.collection, ''), nullif(pr.finish, '')),
             case when pr.is_active then 'activo' else 'inactivo' end,
             pr.id, pr.image_path,
             case when private.search_fold(pr.name) like pre or private.search_fold(coalesce(pr.sku, '')) like pre then 0 else 1 end
      from public.products pr
      where private.search_fold(coalesce(pr.name, '') || ' ' || coalesce(pr.sku, '') || ' ' || coalesce(pr.legacy_sku, '') || ' ' || coalesce(pr.material, '') || ' ' || coalesce(pr.collection, '')) like pat and private.search_fold(coalesce(pr.name, '') || ' ' || coalesce(pr.sku, '') || ' ' || coalesce(pr.legacy_sku, '') || ' ' || coalesce(pr.material, '') || ' ' || coalesce(pr.collection, '')) like all (pats)
      order by 8, (not pr.is_active), pr.name
      limit lim;

    return query
      select 'slab'::text, u.id, concat_ws(' · ', pu.name, u.serial),
             concat_ws(' · ', nullif(pu.sku, ''), wu.name),
             u.status, u.id, pu.image_path,
             case when private.search_fold(coalesce(u.serial, '')) like pre then 0 else 1 end
      from public.stock_units u
      left join public.products pu on pu.id = u.product_id
      left join public.warehouses wu on wu.id = u.warehouse_id
      where private.search_fold(coalesce(u.serial, '') || ' ' || coalesce(u.barcode, '') || ' ' || coalesce(u.supplier_barcode, '') || ' ' || coalesce(u.block, '') || ' ' || coalesce(u.bundle, '') || ' ' || coalesce(pu.name, '') || ' ' || coalesce(pu.sku, '')) like all (pats)
      order by 8, (u.status in ('vendida', 'entregada')), u.serial
      limit lim;
  end if;
end;
$$;

revoke all on function public.app_search(text, text, int) from public, anon;
grant execute on function public.app_search(text, text, int) to authenticated;
