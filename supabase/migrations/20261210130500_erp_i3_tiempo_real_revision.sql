-- I-3 (ADR-072): tiempo real de la revisión placa por placa.
-- El disparador general de Compras (private.erp_broadcast_purchasing) arma su mensaje leyendo columnas de
-- supplier_invoices y falla en silencio con otras tablas, así que sipl_receipt_checks no avisaba a las demás
-- pantallas. Se le da su propio disparador (alta, cambio y borrado). Idempotente: ya va incluido en la
-- migración 20261210130000 para bases nuevas.
create or replace function private.erp_sipl_check_broadcast()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v record;
begin
  if tg_op = 'DELETE' then v := old; else v := new; end if;
  begin
    perform realtime.send(jsonb_build_object('operation', tg_op, 'table', 'sipl_receipt_checks',
      'record', jsonb_build_object('id', v.stock_unit_id, 'sipl_id', v.sipl_id)), tg_op, 'erp:purchasing:all', true);
  exception when others then null;
  end;
  return null;
end $$;
drop trigger if exists sipl_receipt_checks_realtime on public.sipl_receipt_checks;
drop trigger if exists sipl_receipt_checks_realtime_del on public.sipl_receipt_checks;
create trigger sipl_receipt_checks_realtime after insert or update or delete on public.sipl_receipt_checks
  for each row execute function private.erp_sipl_check_broadcast();
drop function if exists private.erp_sipl_check_deleted();
