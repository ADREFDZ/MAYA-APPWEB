-- Contabilidad · ajustes (16 dic 2026).
-- 1) Guardar el mes de arranque y el modo estricto fallaba: Supabase no deja hacer UPDATE sin WHERE desde la app.
-- 2) Control de Marco: ninguna póliza con cuenta de cliente o proveedor se guarda sin su cliente o proveedor.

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
  update public.acc_settings set start_period = v_p, updated_at = now(), updated_by = auth.uid() where id;
end $$;

create or replace function public.acc_set_strict(p_on boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.acc_need('finance.accounting.manage');
  if p_on and exists (select 1 from public.acc_rules where status <> 'validada') then
    raise exception 'Primero valida todas las reglas' using errcode = '22023';
  end if;
  update public.acc_settings set strict_mode = coalesce(p_on, false), updated_at = now(), updated_by = auth.uid() where id;
end $$;

create or replace function private.acc_lines_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_link text;
begin
  if tg_op <> 'INSERT' then
    raise exception 'Los renglones de una póliza no se cambian: haz su póliza inversa' using errcode = '42501';
  end if;
  select link_kind into v_link from public.acc_accounts a where a.code = new.account_code and a.accepts_entries and a.is_active;
  if not found then
    raise exception 'La cuenta % no acepta movimientos', new.account_code using errcode = '22023';
  end if;
  if v_link in ('cliente', 'proveedor') and new.aux_id is null then
    raise exception 'La cuenta % necesita su %', new.account_code, v_link using errcode = '22023';
  end if;
  return new;
end $$;

-- Comprobación (debe dar «ok»):
select case when position('where id' in pg_get_functiondef('public.acc_set_start(date)'::regprocedure)) > 0 then 'ok' end as estado;
