-- WhatsApp → Bandeja: respuestas rápidas (ADR-125).
-- Textos guardados que se insertan en la caja del chat con un clic. Los ve y edita quien tiene
-- crm.inbox.manage (Administrador de sistema y Marketing). Las plantillas de Meta ya existen
-- (whatsapp_templates); la Bandeja las envía por la Edge Function whatsapp-enviar (send_template).

create table if not exists public.whatsapp_quick_replies (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 60),
  body text not null check (char_length(body) between 1 and 4096),
  position int not null default 0,
  is_active boolean not null default true,
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.whatsapp_quick_replies enable row level security;

drop policy if exists whatsapp_quick_replies_manage on public.whatsapp_quick_replies;
create policy whatsapp_quick_replies_manage on public.whatsapp_quick_replies
  for all to authenticated
  using ((select private.has_permission('crm.inbox.manage')))
  with check ((select private.has_permission('crm.inbox.manage')));

grant select, insert, update, delete on public.whatsapp_quick_replies to authenticated;

drop trigger if exists whatsapp_quick_replies_audit on public.whatsapp_quick_replies;
create trigger whatsapp_quick_replies_audit after insert or update or delete on public.whatsapp_quick_replies
  for each row execute function private.audit_row();

-- Para empezar (se pueden editar o borrar en WhatsApp → Configuración → Respuestas rápidas).
insert into public.whatsapp_quick_replies (title, body, position)
select * from (values
  ('Dirección del showroom', 'Nuestro showroom está en Blvrd Francisco Villa 4602-Bodega A4, San Cayetano de Medina, 37235 León, Gto. Abrimos de lunes a viernes de 9:00 a 18:00.', 1),
  ('Colecciones y catálogos', 'Puede ver nuestras colecciones y descargar los catálogos aquí: https://www.gpomaya.com/coleccion', 2),
  ('Seguimiento del asesor', 'Gracias. Su asesor de MAYA se pondrá en contacto con usted para darle seguimiento.', 3)
) as v(title, body, position)
where not exists (select 1 from public.whatsapp_quick_replies);
