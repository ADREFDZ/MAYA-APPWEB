-- Contabilidad: ajustes al motor de pólizas según las respuestas de Marco (16 dic 2026).
--  1) Tipo de cambio por renglón: 'documento' (el del movimiento) u 'origen' (el del documento que se aplica o
--     cobra: anticipo, factura). La diferencia la calcula el motor y va a la utilidad o pérdida cambiaria de la regla.
--  2) Auxiliar «motivo»: la cuenta la pone el motivo del ajuste (bajas: merma, muestras, uso interno, no encontrada).
--  3) CFDI relacionado: una regla puede exigir un CFDI relacionado con su tipo de relación (V3: 07, aplicación de anticipo).
--  4) Motivos de ajuste con su cuenta contable y si generan póliza.
--  5) Regla nueva C8 «Reclamación resuelta».
-- Los renglones de las reglas van en un SQL aparte (dependen del catálogo de CONTPAQi, que no está en el repositorio).

-- 1) Renglones de regla: tipo de cambio y auxiliar «motivo»
alter table public.acc_rule_lines add column if not exists fx_basis text not null default 'documento';
alter table public.acc_rule_lines drop constraint if exists acc_rule_lines_fx_basis_check;
alter table public.acc_rule_lines add constraint acc_rule_lines_fx_basis_check check (fx_basis in ('documento', 'origen'));
alter table public.acc_rule_lines drop constraint if exists acc_rule_lines_aux_kind_check;
alter table public.acc_rule_lines add constraint acc_rule_lines_aux_kind_check
  check (aux_kind in ('ninguno', 'cliente', 'proveedor', 'pedido', 'placa', 'banco', 'sipl', 'motivo'));
alter table public.acc_rule_lines drop constraint if exists acc_rule_lines_fx_side_check;
alter table public.acc_rule_lines add constraint acc_rule_lines_fx_side_check
  check ((amount_key <> 'utilidad_cambiaria' or side = 'abono') and (amount_key <> 'perdida_cambiaria' or side = 'cargo'));
comment on column public.acc_rule_lines.fx_basis is 'documento = tipo de cambio del movimiento; origen = el del documento que se aplica (anticipo, factura). La diferencia va a utilidad/pérdida cambiaria.';

-- 3) CFDI relacionado
alter table public.acc_rules add column if not exists cfdi_relation text;
alter table public.acc_rules drop constraint if exists acc_rules_cfdi_relation_check;
alter table public.acc_rules add constraint acc_rules_cfdi_relation_check check (cfdi_relation is null or cfdi_relation ~ '^[0-9]{2}$');
comment on column public.acc_rules.cfdi_relation is 'Si trae valor, la póliza exige un CFDI relacionado con ese tipo de relación del SAT (07 = aplicación de anticipo).';

alter table public.acc_entries add column if not exists cfdi_related_uuid text;
alter table public.acc_entries add column if not exists cfdi_relation text;
alter table public.acc_entries drop constraint if exists acc_entries_cfdi_related_uuid_check;
alter table public.acc_entries add constraint acc_entries_cfdi_related_uuid_check
  check (cfdi_related_uuid is null or cfdi_related_uuid ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$');
alter table public.acc_entries drop constraint if exists acc_entries_cfdi_relation_check;
alter table public.acc_entries add constraint acc_entries_cfdi_relation_check check (cfdi_relation is null or cfdi_relation ~ '^[0-9]{2}$');

update public.acc_rules set cfdi_relation = '07' where code = 'V3';
update public.acc_rules set trigger_text = 'Al registrar el CFDI de una entrega: ingreso, costo de las placas y cuentas de orden de lo facturado por entregar.' where code = 'V2';
update public.acc_rules set trigger_text = 'Al confirmar la salida física de las placas: cancela las cuentas de orden (el costo se reconoció al facturar).' where code = 'V5';
update public.acc_rules set trigger_text = 'Con la factura de cada entrega y su CFDI de egreso (relación 07): % cobrado ÷ valor del pedido, sin pasar del disponible.' where code = 'V3';

-- 5) Regla nueva
insert into public.acc_rules (code, grp, name, trigger_text, date_basis, status, notes, position)
values ('C8', 'compras', 'Reclamación resuelta', 'Al cerrar una reclamación: nota de crédito del proveedor, o baja si no hubo respuesta.', 'evento', 'sin_regla', '', 18)
on conflict (code) do nothing;

-- 4) Motivos de ajuste
alter table public.inventory_adjust_reasons add column if not exists account_code text references public.acc_accounts (code) on update cascade;
alter table public.inventory_adjust_reasons add column if not exists posts_entry boolean not null default true;
comment on column public.inventory_adjust_reasons.account_code is 'Cuenta contable de la baja (I1) o la resolución (C8). Sin cuenta, la póliza queda pendiente.';
comment on column public.inventory_adjust_reasons.posts_entry is 'Falso para movimientos internos que no cambian el valor del inventario (reclasificación, transformación, carga inicial).';
update public.inventory_adjust_reasons set posts_entry = false where code in ('reclasificacion', 'transformacion', 'carga_inicial');

-- Motor
create or replace function public.acc_rule_save(p_code text, p_lines jsonb, p_notes text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_n integer;
begin
  perform private.acc_need('finance.accounting.manage');
  if not exists (select 1 from public.acc_rules where code = p_code) then raise exception 'Regla no encontrada' using errcode = 'P0002'; end if;
  if jsonb_typeof(coalesce(p_lines, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_lines, '[]'::jsonb)) > 20 then
    raise exception 'Renglones no válidos' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) l
              where (l ->> 'amount_key' = 'utilidad_cambiaria' and l ->> 'side' <> 'abono')
                 or (l ->> 'amount_key' = 'perdida_cambiaria' and l ->> 'side' <> 'cargo')) then
    raise exception 'La utilidad cambiaria va en abonos y la pérdida cambiaria en cargos' using errcode = '22023';
  end if;
  delete from public.acc_rule_lines where rule_code = p_code;
  insert into public.acc_rule_lines (rule_code, position, side, account_code, account_code_usd, amount_key, aux_kind, fx_basis)
  select p_code, (x.o)::int, x.l ->> 'side', x.l ->> 'account_code', nullif(x.l ->> 'account_code_usd', ''), x.l ->> 'amount_key',
         coalesce(x.l ->> 'aux_kind', 'ninguno'), coalesce(nullif(x.l ->> 'fx_basis', ''), 'documento')
    from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) with ordinality as x(l, o);
  get diagnostics v_n = row_count;
  if exists (select 1 from public.acc_rule_lines rl join public.acc_accounts a on a.code in (rl.account_code, rl.account_code_usd)
              where rl.rule_code = p_code and not (a.accepts_entries and a.is_active)) then
    raise exception 'Hay una cuenta que no acepta movimientos' using errcode = '22023';
  end if;
  if v_n > 0 and (not exists (select 1 from public.acc_rule_lines where rule_code = p_code and side = 'cargo')
              or not exists (select 1 from public.acc_rule_lines where rule_code = p_code and side = 'abono')) then
    raise exception 'La regla necesita al menos un cargo y un abono' using errcode = '22023';
  end if;
  update public.acc_rules set
    status = case when v_n = 0 then 'sin_regla' else 'por_validar' end,
    notes = left(coalesce(p_notes, notes), 2000), validated_at = null, validated_by = null,
    updated_at = now(), updated_by = auth.uid()
  where code = p_code;
end $$;

drop function if exists private.acc_insert_entry(date, text, text, text, uuid, text, text, text, uuid, jsonb);
drop function if exists private.acc_insert_entry(date, text, text, text, uuid, text, text, text, uuid, jsonb, text, text);
create function private.acc_insert_entry(p_date date, p_origin text, p_rule text, p_source_type text, p_source_id uuid,
  p_source_label text, p_memo text, p_cfdi text, p_reverses uuid, p_lines jsonb,
  p_cfdi_related text default null, p_cfdi_relation text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_folio text := private.next_folio('poliza');
begin
  insert into public.acc_entries (folio, entry_date, period, origin, rule_code, source_type, source_id, source_label, memo, cfdi_uuid,
                                  cfdi_related_uuid, cfdi_relation, reverses_id, total)
  values (v_folio, p_date, date_trunc('month', p_date)::date, p_origin, p_rule, p_source_type, p_source_id, p_source_label,
          coalesce(p_memo, ''), p_cfdi, nullif(btrim(coalesce(p_cfdi_related, '')), ''), p_cfdi_relation, p_reverses,
          (select coalesce(sum(round(coalesce((l ->> 'debit')::numeric, 0), 2)), 0) from jsonb_array_elements(p_lines) l))
  returning id into v_id;
  insert into public.acc_entry_lines (entry_id, position, account_code, aux_kind, aux_id, aux_label, debit, credit, currency_code, fx_rate, amount_fx, memo)
  select v_id, x.o::int, x.l ->> 'account_code', coalesce(x.l ->> 'aux_kind', 'ninguno'), nullif(x.l ->> 'aux_id', '')::uuid, x.l ->> 'aux_label',
         round(coalesce((x.l ->> 'debit')::numeric, 0), 2), round(coalesce((x.l ->> 'credit')::numeric, 0), 2),
         coalesce(x.l ->> 'currency_code', 'MXN'), coalesce((x.l ->> 'fx_rate')::numeric, 1), (x.l ->> 'amount_fx')::numeric, x.l ->> 'memo'
    from jsonb_array_elements(p_lines) with ordinality as x(l, o);
  return v_id;
end $$;
revoke all on function private.acc_insert_entry(date, text, text, text, uuid, text, text, text, uuid, jsonb, text, text) from public, anon, authenticated;

drop function if exists private.acc_post(text, date, text, uuid, text, jsonb, jsonb, text, numeric, text);
drop function if exists private.acc_post(text, date, text, uuid, text, jsonb, jsonb, text, numeric, text, numeric, text, text);
create function private.acc_post(p_rule text, p_date date, p_source_type text, p_source_id uuid, p_source_label text,
  p_amounts jsonb, p_aux jsonb, p_currency text default 'MXN', p_fx numeric default 1, p_cfdi text default null,
  p_fx_origen numeric default null, p_cfdi_related text default null, p_cfdi_relation text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  r public.acc_rules; v_lines jsonb; v_strict boolean; v_reason text; v_diff numeric; v_acc text; v_pos int;
  v_mxn boolean := coalesce(p_currency, 'MXN') = 'MXN';
  v_fx numeric := case when coalesce(p_currency, 'MXN') = 'MXN' then 1 else coalesce(p_fx, 0) end;
  v_fxo numeric := case when coalesce(p_currency, 'MXN') = 'MXN' then 1 else coalesce(p_fx_origen, 0) end;
begin
  select * into r from public.acc_rules where code = p_rule;
  select strict_mode into v_strict from public.acc_settings;
  v_reason := case
    when r.code is null then 'Regla inexistente'
    when r.status = 'sin_regla' then 'Regla sin cuentas'
    when r.status <> 'validada' then 'Regla por validar'
    when v_fx <= 0 then 'Sin tipo de cambio'
    when v_fxo <= 0 and exists (select 1 from public.acc_rule_lines rl where rl.rule_code = p_rule and rl.fx_basis = 'origen'
                                  and coalesce((p_amounts ->> rl.amount_key)::numeric, 0) > 0) then 'Sin tipo de cambio de origen'
    when r.cfdi_relation is not null and (nullif(btrim(coalesce(p_cfdi_related, '')), '') is null or p_cfdi_relation is distinct from r.cfdi_relation)
      then 'Falta el CFDI relacionado (' || r.cfdi_relation || ')'
    when exists (select 1 from public.acc_rule_lines rl where rl.rule_code = p_rule and rl.aux_kind = 'motivo'
                   and coalesce((p_amounts ->> rl.amount_key)::numeric, 0) > 0 and nullif(p_aux -> 'motivo' ->> 'account', '') is null)
      then 'Motivo sin cuenta contable'
  end;

  if v_reason is null then
    -- Renglones normales; la utilidad/pérdida cambiaria la calcula el motor.
    select jsonb_agg(jsonb_build_object(
             -- La cuenta del auxiliar manda si viene (la del banco, la subcuenta del proveedor o la del motivo).
             'account_code', coalesce(nullif(p_aux -> rl.aux_kind ->> 'account', ''),
                                      case when not v_mxn and rl.account_code_usd is not null then rl.account_code_usd else rl.account_code end),
             'debit', case when rl.side = 'cargo' then round(a.amt * f.fx, 2) else 0 end,
             'credit', case when rl.side = 'abono' then round(a.amt * f.fx, 2) else 0 end,
             'aux_kind', rl.aux_kind, 'aux_id', p_aux -> rl.aux_kind ->> 'id', 'aux_label', p_aux -> rl.aux_kind ->> 'label',
             'currency_code', coalesce(p_currency, 'MXN'), 'fx_rate', f.fx, 'amount_fx', case when not v_mxn then a.amt end)
           order by rl.position)
      into v_lines
      from public.acc_rule_lines rl
      cross join lateral (select coalesce((p_amounts ->> rl.amount_key)::numeric, 0) as amt) a
      cross join lateral (select case when rl.fx_basis = 'origen' then v_fxo else v_fx end as fx) f
     where rl.rule_code = p_rule and a.amt > 0 and rl.amount_key not in ('utilidad_cambiaria', 'perdida_cambiaria');
    if v_lines is null then return null; end if; -- nada que registrar (importes en cero)

    select sum((l ->> 'debit')::numeric - (l ->> 'credit')::numeric) into v_diff from jsonb_array_elements(v_lines) l;
    if v_diff <> 0 then
      select rl.account_code into v_acc from public.acc_rule_lines rl
       where rl.rule_code = p_rule and rl.amount_key = case when v_diff > 0 then 'utilidad_cambiaria' else 'perdida_cambiaria' end
       order by rl.position limit 1;
      if v_acc is not null then
        v_lines := v_lines || jsonb_build_array(jsonb_build_object(
          'account_code', v_acc, 'debit', greatest(-v_diff, 0), 'credit', greatest(v_diff, 0),
          'aux_kind', 'ninguno', 'currency_code', 'MXN', 'fx_rate', 1, 'memo', 'Diferencia cambiaria'));
      elsif not v_mxn and abs(v_diff) <= 0.05 then
        -- Centavos de redondeo al convertir: se ajustan en el renglón más grande del lado que falta.
        select (x.o - 1)::int into v_pos from jsonb_array_elements(v_lines) with ordinality as x(l, o)
         order by case when v_diff > 0 then (x.l ->> 'credit')::numeric else (x.l ->> 'debit')::numeric end desc limit 1;
        v_lines := jsonb_set(v_lines, array[v_pos::text, case when v_diff > 0 then 'credit' else 'debit' end],
                             to_jsonb(((v_lines -> v_pos ->> case when v_diff > 0 then 'credit' else 'debit' end)::numeric + abs(v_diff))));
      else
        v_reason := 'La regla no cuadra con estos importes';
      end if;
    end if;
  end if;

  if v_reason is not null then
    if coalesce(v_strict, false) then
      raise exception 'No se registró la póliza de la regla %: %', p_rule, v_reason using errcode = '22023';
    end if;
    insert into public.acc_pending (rule_code, source_type, source_id, source_label, event_date, reason, payload)
    values (r.code, p_source_type, p_source_id, p_source_label, p_date, v_reason,
            jsonb_build_object('amounts', p_amounts, 'aux', p_aux, 'currency', p_currency, 'fx', p_fx, 'fx_origen', p_fx_origen,
                               'cfdi', p_cfdi, 'cfdi_related', p_cfdi_related, 'cfdi_relation', p_cfdi_relation));
    return null;
  end if;

  return private.acc_insert_entry(p_date, 'regla', p_rule, p_source_type, p_source_id, p_source_label, r.name, p_cfdi, null, v_lines,
                                  p_cfdi_related, case when p_cfdi_related is not null then p_cfdi_relation end);
end $$;
revoke all on function private.acc_post(text, date, text, uuid, text, jsonb, jsonb, text, numeric, text, numeric, text, text) from public, anon, authenticated;

-- Reversa (si hiciera falta): volver a crear acc_post y acc_insert_entry de 20261216170000, quitar las columnas
-- fx_basis, cfdi_relation, cfdi_related_uuid, account_code y posts_entry, y borrar la regla C8 si no tiene renglones.
