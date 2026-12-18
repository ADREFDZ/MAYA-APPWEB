-- Leads de WhatsApp → Monday «1. Leads» (ADR-126).
-- Mientras MAYA siga usando Monday, al asignar una solicitud de prospecto la Edge Function `monday-leads`
-- crea el lead en Monday con el vendedor asignado. Aquí se guarda el id del elemento para no duplicarlo.
alter table public.whatsapp_requests
  add column if not exists monday_item_id text,
  add column if not exists monday_synced_at timestamptz,
  add column if not exists monday_error text;
