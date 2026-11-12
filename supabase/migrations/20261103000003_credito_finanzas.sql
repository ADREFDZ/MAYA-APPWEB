-- 0003 · Finanzas puede definir condiciones de crédito sin poder editar el resto de la cuenta.
-- Hallazgo de la prueba de RLS del 3 nov 2026: el rol finanzas veía la cuenta pero no podía actualizar el crédito.

create policy accounts_update_credit on public.accounts for update to authenticated
  using ((select private.has_permission('finance.credit.manage')))
  with check ((select private.has_permission('finance.credit.manage')));

create or replace function private.guard_accounts()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_ignore text[] := array['credit_limit', 'credit_currency', 'credit_days', 'credit_blocked',
                           'updated_at', 'updated_by', 'created_at', 'created_by'];
begin
  new.rfc := nullif(upper(regexp_replace(coalesce(new.rfc, ''), '[\s-]', '', 'g')), '');
  new.email := nullif(lower(trim(coalesce(new.email, ''))), '');

  -- Procesos sin usuario (migraciones, importaciones con service role) no pasan por estas reglas
  if v_uid is null then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.owner_id := coalesce(new.owner_id, v_uid);
    if new.owner_id <> v_uid and not private.has_permission('crm.accounts.reassign') then
      raise exception 'Sin permiso para asignar la cuenta a otro vendedor' using errcode = '42501';
    end if;
    if (new.credit_limit <> 0 or new.credit_days <> 0 or new.credit_blocked)
       and not private.has_permission('finance.credit.manage') then
      raise exception 'Sin permiso para definir condiciones de crédito' using errcode = '42501';
    end if;
    return new;
  end if;

  new.code := old.code; -- el código comercial no se reutiliza ni se cambia

  if new.owner_id is distinct from old.owner_id and not private.has_permission('crm.accounts.reassign') then
    raise exception 'Sin permiso para reasignar la cuenta' using errcode = '42501';
  end if;

  if (new.credit_limit, new.credit_currency, new.credit_days, new.credit_blocked)
     is distinct from (old.credit_limit, old.credit_currency, old.credit_days, old.credit_blocked)
     and not private.has_permission('finance.credit.manage') then
    raise exception 'Sin permiso para cambiar condiciones de crédito' using errcode = '42501';
  end if;

  -- Quien solo tiene permiso de crédito no puede tocar los demás campos
  if not (private.has_permission('crm.accounts.update_all')
          or private.has_permission('crm.accounts.reassign')
          or (old.owner_id = v_uid and private.has_permission('crm.accounts.update_own')))
     and (to_jsonb(new) - v_ignore) is distinct from (to_jsonb(old) - v_ignore) then
    raise exception 'Solo puede modificar las condiciones de crédito' using errcode = '42501';
  end if;

  return new;
end;
$$;
revoke all on function private.guard_accounts() from public, anon, authenticated;
