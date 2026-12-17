-- Precios por cliente en tiempo real (ADR-104). Antes no avisaban porque el canal del catálogo lo escuchan
-- todos los vendedores y estos precios son por cuenta. Ahora el aviso lleva SOLO el id: la pantalla trae la
-- fila con los permisos de quien la ve (RLS de customer_prices + can_read_account), así nadie recibe un
-- precio de un cliente que no puede ver. Nunca bloquea un guardado.
create or replace function private.erp_broadcast_customer_price()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  begin
    perform realtime.send(jsonb_build_object('operation', tg_op, 'table', 'customer_prices',
      'record', jsonb_build_object('id', coalesce(new.id, old.id))), tg_op, 'erp:catalog', true);
  exception when others then null;
  end;
  return null;
end $$;
revoke all on function private.erp_broadcast_customer_price() from public, anon, authenticated;
drop trigger if exists customer_prices_realtime on public.customer_prices;
create trigger customer_prices_realtime after insert or update on public.customer_prices
  for each row execute function private.erp_broadcast_customer_price();
