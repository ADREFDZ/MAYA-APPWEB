-- Anticipo estándar del 70 % (16 dic 2026, plan de Marco): en cada entrega se aplica el % cobrado y el resto se cobra antes de cargar.
-- Solo datos: el mínimo para confirmar un pedido nuevo y una condición de pago «Anticipo 70 %». La de 50 % queda para excepciones.

update public.sales_settings set min_deposit_pct = 70, updated_at = now();

insert into public.payment_terms (code, name, days, advance_pct, applies_to, position, is_active)
select 'anticipo_70', 'Anticipo 70% y resto en cada entrega', 0, 70, 'clientes',
       coalesce((select position from public.payment_terms where code = 'anticipo_50'), 0), true
on conflict (code) do update set name = excluded.name, advance_pct = excluded.advance_pct, is_active = true;

-- Comprobación (debe dar 70 y 1):
select (select min_deposit_pct from public.sales_settings limit 1) as anticipo_minimo,
       (select count(*) from public.payment_terms where code = 'anticipo_70') as condicion_70;

-- Reversa:
-- update public.sales_settings set min_deposit_pct = 50; update public.payment_terms set is_active = false where code = 'anticipo_70';
