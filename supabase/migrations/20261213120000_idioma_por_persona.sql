-- Idioma de la interfaz por persona (ADR-079). 13 dic 2026.
-- Cada quien elige español o inglés en «Mi cuenta»; se guarda en su perfil para que le siga en cualquier
-- computadora. Solo cambia lo que ve esa persona: no toca datos ni lo que ven los demás.
-- Solo agrega una columna y una función; no borra nada.

alter table public.profiles
  add column if not exists language text check (language in ('es', 'en'));

comment on column public.profiles.language is 'Idioma de la interfaz que eligió la persona (es/en). Vacío = español.';

-- Cada quien cambia solo su propio idioma (no hay política de UPDATE propia en profiles).
create or replace function public.set_my_language(p_language text)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'No autenticado' using errcode = '42501';
  end if;
  if p_language not in ('es', 'en') then
    raise exception 'Idioma inválido' using errcode = '22023';
  end if;
  update public.profiles set language = p_language where id = v_uid;
end;
$function$;

revoke all on function public.set_my_language(text) from public, anon;
grant execute on function public.set_my_language(text) to authenticated;

-- Para deshacer:
-- drop function if exists public.set_my_language(text);
-- alter table public.profiles drop column if exists language;
