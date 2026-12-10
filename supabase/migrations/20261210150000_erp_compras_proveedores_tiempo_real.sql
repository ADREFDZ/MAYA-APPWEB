-- Compras: la lista de proveedores no se actualizaba sola. La pantalla escucha `erp:purchasing:all`, pero las
-- cuentas solo avisaban en los canales del CRM (`crm:accounts:*`), que Compras puede no tener.
-- Este disparador avisa en el canal de Compras cuando cambia una cuenta que es proveedor; solo manda el id
-- y la pantalla trae la fila con los permisos de quien la ve. Nunca bloquea un guardado.
create or replace function private.erp_broadcast_supplier()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(new.is_supplier, false) or coalesce(old.is_supplier, false) then
    begin
      perform realtime.send(jsonb_build_object('operation', tg_op, 'table', 'accounts',
        'record', jsonb_build_object('id', coalesce(new.id, old.id))), tg_op, 'erp:purchasing:all', true);
    exception when others then null;
    end;
  end if;
  return null;
end $$;
revoke all on function private.erp_broadcast_supplier() from public, anon, authenticated;
drop trigger if exists accounts_erp_supplier_realtime on public.accounts;
create trigger accounts_erp_supplier_realtime after insert or update on public.accounts
  for each row execute function private.erp_broadcast_supplier();
