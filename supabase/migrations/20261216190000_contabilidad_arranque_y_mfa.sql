-- Contabilidad: mes de arranque y cierre en orden (16 dic 2026). Verificación en dos pasos sin leer la cookie.
-- 1) El contador define desde qué mes se lleva la contabilidad en MAYA Systems (antes, sigue en CONTPAQi).
--    Los meses se cierran uno a la vez y en orden; solo se reabre el último mes cerrado.
-- 2) La app sabía si alguien tiene dispositivo de verificación leyendo la sesión guardada en la cookie, y Supabase
--    avisaba en la terminal. Ahora lo pregunta a la base (my_mfa_next_level), que lo sabe con certeza.

alter table public.acc_settings add column if not exists start_period date check (start_period is null or extract(day from start_period) = 1);

create or replace function public.acc_set_start(p_period date)
returns void language plpgsql security definer set search_path = '' as $$
declare v_p date := date_trunc('month', p_period)::date;
begin
  perform private.acc_need('finance.accounting.manage');
  if p_period is null then raise exception 'Elige el mes de arranque' using errcode = '22023'; end if;
  if exists (select 1 from public.acc_entries where entry_date < v_p) then
    raise exception 'Ya hay pólizas antes de ese mes' using errcode = '22023';
  end if;
  if exists (select 1 from public.acc_periods where status = 'cerrado') then
    raise exception 'Ya hay meses cerrados: el arranque no se cambia' using errcode = '22023';
  end if;
  update public.acc_settings set start_period = v_p, updated_at = now(), updated_by = auth.uid();
end $$;
revoke all on function public.acc_set_start(date) from public, anon;
grant execute on function public.acc_set_start(date) to authenticated;

create or replace function public.acc_period_close(p_period date)
returns void language plpgsql security definer set search_path = '' as $$
declare v_p date := date_trunc('month', p_period)::date; v_start date; v_n integer;
begin
  perform private.acc_need('finance.accounting.close');
  select start_period into v_start from public.acc_settings;
  if v_start is null then raise exception 'Primero define el mes de arranque de la contabilidad' using errcode = '22023'; end if;
  if v_p < v_start then raise exception 'Ese mes es anterior al arranque' using errcode = '22023'; end if;
  if v_p >= date_trunc('month', current_date)::date then raise exception 'Solo se cierran meses que ya terminaron' using errcode = '22023'; end if;
  if v_p > v_start and not exists (select 1 from public.acc_periods where period = (v_p - interval '1 month')::date and status = 'cerrado') then
    raise exception 'Primero cierra el mes anterior' using errcode = '22023';
  end if;
  select count(*) into v_n from public.acc_pending where resolved_at is null and date_trunc('month', event_date)::date = v_p;
  if v_n > 0 then raise exception 'Hay % movimientos sin póliza en ese mes', v_n using errcode = '22023'; end if;
  insert into public.acc_periods (period, status, closed_at, closed_by) values (v_p, 'cerrado', now(), auth.uid())
  on conflict (period) do update set status = 'cerrado', closed_at = now(), closed_by = auth.uid();
end $$;

create or replace function public.acc_period_reopen(p_period date, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_p date := date_trunc('month', p_period)::date;
begin
  perform private.acc_need('finance.accounting.reopen');
  if char_length(btrim(coalesce(p_reason, ''))) < 10 then raise exception 'Escribe el motivo (mínimo 10 caracteres)' using errcode = '22023'; end if;
  if exists (select 1 from public.acc_periods where status = 'cerrado' and period > v_p) then
    raise exception 'Solo se reabre el último mes cerrado' using errcode = '22023';
  end if;
  update public.acc_periods set status = 'abierto', reopened_at = now(), reopened_by = auth.uid(), reopen_reason = btrim(p_reason)
   where period = v_p and status = 'cerrado';
  if not found then raise exception 'Ese mes no está cerrado' using errcode = '22023'; end if;
end $$;

-- Verificación en dos pasos: ¿esta persona ya tiene un dispositivo verificado?
create or replace function public.my_mfa_next_level()
returns text language sql stable security definer set search_path = '' as $$
  select case when exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status = 'verified') then 'aal2' else 'aal1' end;
$$;
revoke all on function public.my_mfa_next_level() from public, anon;
grant execute on function public.my_mfa_next_level() to authenticated;

-- Comprobación (debe dar 2 renglones con «ok»):
select 'arranque' as que, case when exists (select 1 from information_schema.columns where table_name = 'acc_settings' and column_name = 'start_period') then 'ok' end as estado
union all select 'verificacion', case when exists (select 1 from pg_proc where proname = 'my_mfa_next_level') then 'ok' end;

-- Reversa:
-- drop function if exists public.my_mfa_next_level(); drop function if exists public.acc_set_start(date);
-- alter table public.acc_settings drop column if exists start_period;
-- (acc_period_close y acc_period_reopen: volver a la versión de 20261216170000)
