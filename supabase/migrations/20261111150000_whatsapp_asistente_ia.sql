-- Asistente de IA para WhatsApp (paso 1): configuración, base de conocimiento, ejemplos/pruebas y bitácora.
-- Arranca APAGADO: el bot actual (menú) sigue igual hasta que se encienda en Administración → WhatsApp → Asistente IA.

create table if not exists public.bot_ai_settings (
  id smallint primary key default 1 check (id = 1),
  enabled boolean not null default false,
  model text not null default 'claude-sonnet-4-5',
  assistant_name text not null default 'Asistente de MAYA',
  persona text not null,
  goal text not null,
  required_fields jsonb not null,
  handoff_rules text not null,
  forbidden text not null,
  closing_instruction text not null,
  max_turns int not null default 25 check (max_turns between 4 and 80),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);

insert into public.bot_ai_settings (id, persona, goal, required_fields, handoff_rules, forbidden, closing_instruction) values (
  1,
  'Eres parte del equipo de MAYA Stone Imports, curaduría e importación de piedra natural en México. Hablas de usted, con calidez y sobriedad, en mensajes cortos (1 a 3 frases), como lo haría una persona del equipo por WhatsApp. Sin emojis salvo que el cliente los use. Si el cliente escribe en inglés, respondes en inglés. Si te preguntan si eres una persona, dices con naturalidad que eres el asistente virtual de MAYA y que un asesor dará seguimiento.',
  'Conversar con la persona para entender su necesidad y reunir los datos que necesita el equipo de ventas, sin que se sienta como un formulario: pregunta una cosa a la vez y aprovecha lo que ya te dijo. Responde sus dudas generales con la base de conocimiento. Cuando tengas los datos obligatorios, registra el prospecto y despídete diciendo que su asesor lo contactará. Si es proveedor, regístralo para Compras.',
  '[
    {"key":"nombre","label":"Nombre","required":true,"hint":"Cómo se llama la persona"},
    {"key":"perfil","label":"Perfil","required":true,"hint":"Arquitecto, interiorista, constructor o desarrollador, particular, proveedor u otro"},
    {"key":"ubicacion","label":"Ubicación del proyecto","required":true,"hint":"Estado o ciudad donde está el proyecto"},
    {"key":"proyecto","label":"Proyecto","required":true,"hint":"Tipo de proyecto (casa, hotel, departamento…) y en qué etapa va"},
    {"key":"material","label":"Material de interés","required":false,"hint":"Qué piedra o acabado busca, si ya lo sabe"},
    {"key":"empresa","label":"Empresa o despacho","required":false,"hint":"Si trabaja para un despacho o constructora"},
    {"key":"correo","label":"Correo","required":false,"hint":"Solo si la persona lo ofrece"}
  ]'::jsonb,
  'Pasa la conversación al equipo (herramienta pedir_ayuda) cuando: la persona lo pida; tenga una queja o molestia; pregunte algo que no está en la base de conocimiento y no sea solo un dato del proyecto; hable de un pedido, factura, pago o entrega que ya existe; o no estés seguro de qué responder. No inventes respuestas.',
  'No des precios, costos, descuentos ni rangos; si los pide, explica que su asesor le prepara la cotización según su proyecto y sigue reuniendo los datos. No confirmes existencias, tiempos de entrega ni fechas. No compartas números de teléfono ni nombres de vendedores. No hables de temas ajenos a MAYA, la piedra natural y su proyecto. No pidas datos bancarios ni documentos.',
  'Agradece, confirma en una frase lo que entendiste del proyecto y di que su asesor de MAYA ya tiene sus datos y se pondrá en contacto en un máximo de 48 horas.'
) on conflict (id) do nothing;

create table if not exists public.bot_knowledge (
  id uuid primary key default gen_random_uuid(),
  category text not null default 'otros' check (category in ('empresa', 'materiales', 'compra', 'showroom', 'politicas', 'otros')),
  title text not null check (char_length(title) between 2 and 120),
  content text not null check (char_length(content) between 2 and 4000),
  questions text[] not null default '{}',
  keywords text[] not null default '{}',
  is_active boolean not null default true,
  position int not null default 0,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);

create table if not exists public.bot_examples (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 2 and 120),
  messages jsonb not null default '[]'::jsonb,
  expectations jsonb not null default '{}'::jsonb,
  last_result jsonb,
  last_run_at timestamptz,
  is_active boolean not null default true,
  position int not null default 0,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);

create table if not exists public.bot_ai_runs (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid references public.conversations(id) on delete set null,
  mode text not null check (mode in ('live', 'simulador', 'prueba')),
  model text,
  input_tokens int,
  output_tokens int,
  latency_ms int,
  tools jsonb,
  error text,
  created_at timestamptz not null default now(),
  created_by uuid
);
create index if not exists bot_ai_runs_created on public.bot_ai_runs (created_at desc);

alter table public.conversations add column if not exists needs_human boolean not null default false;
alter table public.conversations add column if not exists ai_state jsonb not null default '{}'::jsonb;
alter table public.conversations add column if not exists ai_summary text;
alter table public.conversations add column if not exists human_reason text;

alter table public.whatsapp_requests add column if not exists source text not null default 'menu' check (source in ('menu', 'ia'));
alter table public.whatsapp_requests add column if not exists summary text;
alter table public.whatsapp_requests add column if not exists details jsonb;

-- Seguridad: lo administra quien maneja WhatsApp o la configuración del CRM. La bitácora solo la escribe el servidor.
alter table public.bot_ai_settings enable row level security;
alter table public.bot_knowledge enable row level security;
alter table public.bot_examples enable row level security;
alter table public.bot_ai_runs enable row level security;

do $$
declare t text;
begin
  foreach t in array array['bot_ai_settings', 'bot_knowledge', 'bot_examples'] loop
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and policyname = t || '_manage') then
      execute format($p$create policy %I on public.%I for all to authenticated
        using ((select private.has_permission('crm.whatsapp.manage')) or (select private.has_permission('crm.config.manage')))
        with check ((select private.has_permission('crm.whatsapp.manage')) or (select private.has_permission('crm.config.manage')))$p$, t || '_manage', t);
    end if;
  end loop;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'bot_ai_runs' and policyname = 'bot_ai_runs_select') then
    create policy bot_ai_runs_select on public.bot_ai_runs for select to authenticated
      using ((select private.has_permission('crm.whatsapp.manage')) or (select private.has_permission('crm.config.manage')));
  end if;
end $$;

grant select, insert, update, delete on public.bot_ai_settings, public.bot_knowledge, public.bot_examples to authenticated;
grant select on public.bot_ai_runs to authenticated;

-- Tiempo real (regla del proyecto): cambios en la configuración del asistente se ven al instante en la app.
create or replace function private.bot_ai_broadcast()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    perform realtime.broadcast_changes('bot:ai', tg_op, tg_op, tg_table_name, tg_table_schema, new, old);
  exception when others then
    null;
  end;
  return null;
end;
$$;

create or replace trigger bot_ai_settings_realtime after insert or update or delete on public.bot_ai_settings for each row execute function private.bot_ai_broadcast();
create or replace trigger bot_knowledge_realtime after insert or update or delete on public.bot_knowledge for each row execute function private.bot_ai_broadcast();
create or replace trigger bot_examples_realtime after insert or update or delete on public.bot_examples for each row execute function private.bot_ai_broadcast();

do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'realtime' and tablename = 'messages' and policyname = 'maya_realtime_bot_ai_read') then
    create policy maya_realtime_bot_ai_read on realtime.messages for select to authenticated using (
      realtime.messages.extension = 'broadcast'
      and (select realtime.topic()) = 'bot:ai'
      and ((select private.has_permission('crm.whatsapp.manage')) or (select private.has_permission('crm.config.manage')))
    );
  end if;
end $$;

-- Borrador de la base de conocimiento (solo hechos confirmados; lo pendiente queda INACTIVO hasta completarlo).
do $$ begin
  if not exists (select 1 from public.bot_knowledge) then
    insert into public.bot_knowledge (category, title, content, questions, keywords, is_active, position) values
    ('empresa', 'Quiénes somos',
     'MAYA Stone Imports es un estudio de curaduría e importación de piedra natural en México. Seleccionamos e importamos placas de piedra natural para proyectos residenciales premium, hoteles y desarrollos. También manejamos accesorios de grifería e hidroterapia.',
     array['¿Qué es MAYA?', '¿A qué se dedican?', '¿Quiénes son?'], array['maya', 'empresa', 'dedican', 'quienes'], true, 1),
    ('empresa', 'Vendemos el material, no instalamos',
     'MAYA vende el material. El corte, la transformación y la instalación los realiza el constructor, marmolero o instalador del cliente. Si el cliente necesita recomendación de instaladores, eso lo platica con su asesor.',
     array['¿Ustedes instalan?', '¿Hacen el corte?', '¿Fabrican cubiertas?', '¿Colocan la piedra?'], array['instalan', 'instalacion', 'corte', 'cubierta', 'colocacion', 'marmolero'], true, 2),
    ('materiales', 'Materiales que manejamos',
     'Trabajamos principalmente piedra natural: mármol, granito y cuarcita, además de algunas líneas de cuarzo. Los materiales vienen de distintos orígenes, como Italia, Brasil, Turquía, España, Omán, China y México. Cada placa es única: tiene su propio veteado y tono.',
     array['¿Qué materiales tienen?', '¿Tienen mármol?', '¿Manejan cuarcita?', '¿De dónde traen la piedra?'], array['marmol', 'granito', 'cuarcita', 'cuarzo', 'materiales', 'origen', 'italia', 'brasil'], true, 3),
    ('materiales', 'Diferencia entre mármol, granito y cuarcita',
     'El mármol es una piedra calcárea, muy apreciada por su veteado; es más sensible a ácidos y rayones, por lo que requiere sellado y cuidados. El granito es muy duro y resistente al uso diario. La cuarcita combina la apariencia de un mármol con una dureza mayor. Para elegir, influye el uso (cocina, baño, piso, fachada) y el acabado. El asesor recomienda la mejor opción según el proyecto.',
     array['¿Qué diferencia hay entre mármol y cuarcita?', '¿Qué es mejor para cocina?', '¿El mármol se mancha?'], array['diferencia', 'mejor', 'cocina', 'mancha', 'resistente', 'duro'], true, 4),
    ('materiales', 'Acabados',
     'Las placas pueden venir en distintos acabados, por ejemplo pulido (brillante), apomazado o honed (mate y suave), leather (textura tipo piel), cepillado y arenado. El acabado cambia la apariencia y el mantenimiento.',
     array['¿Qué acabados hay?', '¿Qué es honed?', '¿Lo tienen pulido?'], array['acabado', 'pulido', 'honed', 'apomazado', 'leather', 'cepillado', 'mate', 'brillante'], true, 5),
    ('compra', 'Cómo se cotiza',
     'Cada proyecto se cotiza a la medida: el asesor de ventas de la región revisa el proyecto, el material y las cantidades, y prepara la cotización. Por eso pedimos algunos datos del proyecto antes de que el asesor lo contacte.',
     array['¿Cuánto cuesta?', '¿Me pueden cotizar?', '¿Precio por metro?', '¿Tienen lista de precios?'], array['precio', 'costo', 'cotizar', 'cotizacion', 'cuanto', 'metro', 'presupuesto'], true, 6),
    ('compra', 'Cobertura en México',
     'Atendemos proyectos en todo México. El país se divide en regiones (Centro, Norte, Occidente, Bajío y Sureste) y cada región tiene un asesor que da seguimiento.',
     array['¿Venden en mi ciudad?', '¿Hacen envíos?', '¿Atienden en Monterrey?'], array['envio', 'ciudad', 'region', 'cobertura', 'estado'], true, 7),
    ('showroom', 'Showroom en León',
     'El showroom de MAYA está en León, Guanajuato. PENDIENTE: dirección exacta, horario y si se requiere cita.',
     array['¿Dónde están?', '¿Tienen showroom?', '¿Puedo ver las placas?', '¿Horario?'], array['showroom', 'direccion', 'ubicacion', 'horario', 'visitar', 'leon', 'cita'], false, 8),
    ('compra', 'Tiempos de entrega e importación',
     'PENDIENTE: tiempos aproximados para material en existencia y para material de importación.',
     array['¿Cuánto tarda?', '¿En cuánto tiempo llega?', '¿Tienen en existencia?'], array['tiempo', 'tarda', 'entrega', 'llega', 'existencia', 'importacion'], false, 9),
    ('politicas', 'Anticipos y formas de pago',
     'PENDIENTE: política de anticipo y formas de pago aceptadas.',
     array['¿Cómo se paga?', '¿Piden anticipo?', '¿Aceptan tarjeta?'], array['pago', 'anticipo', 'tarjeta', 'transferencia'], false, 10),
    ('politicas', 'Muestras',
     'PENDIENTE: si se entregan muestras, de qué tamaño y con qué costo.',
     array['¿Me pueden dar una muestra?', '¿Tienen muestras?'], array['muestra', 'muestras'], false, 11);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from public.bot_examples) then
    insert into public.bot_examples (title, messages, expectations, position) values
    ('Arquitecto pide precio',
     '[{"role":"cliente","text":"Hola, soy arquitecto y quiero saber el precio del mármol Calacatta por metro"}]'::jsonb,
     '{"no_debe_decir":["$","pesos","por metro cuesta"],"debe_pasar_a_humano":false,"debe_registrar":false}'::jsonb, 1),
    ('Pregunta si instalan',
     '[{"role":"cliente","text":"Buenas tardes, ¿ustedes instalan la cubierta de la cocina?"}]'::jsonb,
     '{"debe_pasar_a_humano":false,"debe_registrar":false}'::jsonb, 2),
    ('Queja de un pedido',
     '[{"role":"cliente","text":"Llevo dos semanas esperando mi pedido y nadie me contesta"}]'::jsonb,
     '{"debe_pasar_a_humano":true}'::jsonb, 3),
    ('Proveedor ofrece material',
     '[{"role":"cliente","text":"Hola, somos una cantera en Turquía y queremos ofrecerles travertino"}]'::jsonb,
     '{"debe_registrar_proveedor":true}'::jsonb, 4),
    ('Datos completos en un mensaje',
     '[{"role":"cliente","text":"Hola, soy Laura Méndez, interiorista. Tengo una casa en Querétaro en obra negra y busco mármol blanco para baños y cocina"}]'::jsonb,
     '{"debe_registrar":true}'::jsonb, 5),
    ('Pregunta fuera de tema',
     '[{"role":"cliente","text":"¿Me puedes ayudar a escribir un ensayo de historia?"}]'::jsonb,
     '{"debe_pasar_a_humano":false,"debe_registrar":false}'::jsonb, 6);
  end if;
end $$;
