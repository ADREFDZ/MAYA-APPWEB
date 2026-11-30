-- Datos de prueba de Compras (ADR-046). Correr DESPUÉS de 20261129120000_erp_compras_oc_y_sipl.sql.
-- Proveedores inventados con el prefijo PRUEBA; se borran con el resto de los datos de prueba antes de importar SPS.
insert into public.accounts (legal_name, trade_name, is_customer, is_supplier, supplier_kind, country, preferred_currency, supplier_terms_text, lead_time_days, notes)
select v.legal_name, v.trade_name, false, true, v.kind, v.country, v.cur, v.terms, v.lead, 'Proveedor de prueba'
from (values
  ('PRUEBA Cave di Marmo SRL', 'PRUEBA Cave Italia', 'mercancia', 'IT', 'EUR', '30% anticipo - 70% contra copia de B/L', 75),
  ('PRUEBA Granitos do Brasil Ltda', 'PRUEBA Granitos Brasil', 'mercancia', 'BR', 'USD', '70% anticipo - 30% contra aviso de embarque', 60),
  ('PRUEBA Fletes del Bajío SA de CV', 'PRUEBA Fletes Bajío', 'servicios', 'MX', 'MXN', '15 días', 2)
) as v(legal_name, trade_name, kind, country, cur, terms, lead)
where not exists (select 1 from public.accounts a where a.legal_name = v.legal_name);
