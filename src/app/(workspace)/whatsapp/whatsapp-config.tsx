import Link from "next/link";
import { redirect } from "next/navigation";
import { PageHeader, cn } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { MessageEditor, type EditableMessage } from "@/app/(workspace)/admin/bot-mensajes/message-editor";
import { SettingsForm } from "@/app/(workspace)/admin/bot-mensajes/settings-form";
import { RoutingTable, type RoutingRow } from "@/app/(workspace)/admin/ruteo/routing-table";
import { AddResponsable } from "@/app/(workspace)/admin/whatsapp/add-responsable";
import { AssistantTab } from "@/app/(workspace)/admin/whatsapp/asistente/assistant-tab";
import { ConnectionView, type ChannelRow } from "@/app/(workspace)/admin/whatsapp/conexion/connection-view";
import { FlowEditor, type FlowContact, type FlowOption } from "@/app/(workspace)/admin/whatsapp/flow-editor";
import { RequestsInbox, type RequestRow } from "@/app/(workspace)/admin/whatsapp/requests-inbox";
import { TemplatesView } from "@/app/(workspace)/admin/whatsapp/plantillas/templates-view";
import { TEMPLATE_SELECT, type TemplateRow } from "@/app/(workspace)/admin/whatsapp/plantillas/shared";
import { getTr, getTrLoose } from "@/lib/i18n/server";
import { WHATSAPP } from "@/lib/i18n/phrases/whatsapp";


/** Secciones de WhatsApp (menú lateral del espacio WhatsApp, ADR-078). */
export const WHATSAPP_SECTIONS = [
  { key: "solicitudes", label: "Solicitudes", description: "Prospectos que registró el bot. Revisa la sugerencia y asigna cada uno a su vendedor." },
  { key: "asistente", label: "Asistente IA", description: "Cómo conversa el asistente, qué sabe, sus límites y pruebas de comportamiento." },
  { key: "flujo", label: "Menú del bot", description: "La bienvenida y lo que hace cada opción del menú cuando el asistente está apagado." },
  { key: "responsables", label: "Responsables", description: "A quién le llega cada región y cada área cuando el bot registra una solicitud." },
  { key: "plantillas", label: "Plantillas", description: "Mensajes aprobados por Meta para escribir cuando pasaron más de 24 horas sin respuesta." },
  { key: "mensajes", label: "Mensajes y horario", description: "Textos fijos del bot, horario de atención y días de pausa." },
  { key: "conexion", label: "Conexión", description: "Números de WhatsApp conectados al sistema y su estado." },
] as const;
const TABS = WHATSAPP_SECTIONS;
type Tab = (typeof TABS)[number]["key"];

/** Mensajes generales que no dependen de una opción del menú. */
const GENERAL_KEYS = ["menu_repetir", "pedir_region", "registro_prospecto", "atencion_en_chat", "fuera_de_horario", "despedida"];

type RawContact = {
  id: string;
  kind: "region" | "compras" | "general" | "persona";
  label: string;
  contact_name: string;
  whatsapp_e164: string | null;
  profile_id: string | null;
  is_active: boolean;
  region: { name: string; region_states: { state_name: string; kind: string }[] } | null;
};

const KIND_ORDER = { region: 0, compras: 1, persona: 2, general: 3 } as const;

export async function WhatsAppSection({ tab: rawTab, estado }: { tab: string; estado?: string }) {
  const tr = await getTr(WHATSAPP);
  const tl = await getTrLoose(WHATSAPP);
  const [supabase, user] = await Promise.all([createClient(), getCurrentUser()]);
  const params = { tab: rawTab, estado };
  if (!user.permissions.has("crm.whatsapp.manage")) redirect("/");
  const tab: Tab = TABS.some((t) => t.key === params.tab) ? (params.tab as Tab) : "solicitudes";
  const section = TABS.find((t) => t.key === tab)!;

  const { data: contactRows } = await supabase
    .from("routing_contacts")
    .select("id, kind, label, contact_name, whatsapp_e164, profile_id, is_active, region:sales_regions (name, region_states (state_name, kind))")
    .in("kind", ["region", "compras", "persona"]);

  const contacts = ((contactRows ?? []) as unknown as RawContact[]).sort(
    (a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || (a.region?.name ?? a.label).localeCompare(b.region?.name ?? b.label, "es"),
  );
  const areaOf = (c: RawContact) => (c.kind === "region" ? tr("Región {name}", { name: c.region?.name ?? "" }) : c.kind === "compras" ? tr("Compras") : c.label);

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="WhatsApp" title={tl(section.label)} description={tl(section.description)} />

      {tab === "solicitudes" &&
        (user.permissions.has("crm.whatsapp.manage") ? (
          <RequestsTab
            estado={params.estado}
            contacts={contacts.filter((c) => c.is_active).map((c) => ({ id: c.id, label: areaOf(c) === c.contact_name ? c.contact_name : `${areaOf(c)} · ${c.contact_name}` }))}
          />
        ) : (
          <p className="text-sm text-ink-muted">{tr("Tu rol no tiene acceso a las solicitudes de WhatsApp.")}</p>
        ))}

      {tab === "flujo" && <FlowTab contacts={contacts.filter((c) => c.is_active).map((c) => ({ id: c.id, area: areaOf(c), contact_name: c.contact_name, has_whatsapp: !!c.whatsapp_e164 }))} />}

      {tab === "responsables" && (
        <div className="space-y-6">
          <RoutingTable
            rows={contacts.map<RoutingRow>((c) => ({
              id: c.id,
              area: areaOf(c),
              detail:
                c.kind === "region"
                  ? (c.region?.region_states ?? []).filter((s) => s.kind === "estado").map((s) => s.state_name).join(", ")
                  : c.kind === "compras"
                    ? "Proveedores"
                    : "Responsable adicional",
              contact_name: c.contact_name,
              whatsapp_e164: c.whatsapp_e164,
              profile_id: c.profile_id,
              is_active: c.is_active,
              deletable: c.kind === "persona",
            }))}
          />
          <AddResponsable />
        </div>
      )}

      {tab === "mensajes" && <MessagesTab />}

      {tab === "plantillas" && <TemplatesTab />}

      {tab === "asistente" && <AssistantTab />}

      {tab === "conexion" && <ConexionTab />}
    </div>
  );
}

async function FlowTab({ contacts }: { contacts: FlowContact[] }) {
  const tr = await getTr(WHATSAPP);
  const supabase = await createClient();
  const [{ data: welcome }, { data: options }, { data: closing }] = await Promise.all([
    supabase.from("bot_messages").select("body, list_button").eq("key", "bienvenida").maybeSingle(),
    supabase.from("bot_menu_options").select("id, title, description, action, reply, routing_contact_id, keywords, questions, is_active").order("position"),
    supabase.from("bot_messages").select("body").eq("key", "registro_prospecto").maybeSingle(),
  ]);
  return (
    <FlowEditor
      welcome={{ body: welcome?.body ?? "", list_button: welcome?.list_button ?? tr("Ver opciones") }}
      closing={closing?.body ?? ""}
      options={((options ?? []) as FlowOption[]).map((o) => ({ ...o, questions: Array.isArray(o.questions) ? o.questions : [] }))}
      contacts={contacts}
    />
  );
}

async function TemplatesTab() {
  const supabase = await createClient();
  const { data } = await supabase.from("whatsapp_templates").select(TEMPLATE_SELECT).order("created_at", { ascending: false });
  return <TemplatesView initialRows={(data ?? []) as unknown as TemplateRow[]} />;
}

async function MessagesTab() {
  const supabase = await createClient();
  const [{ data: messages }, { data: settings }] = await Promise.all([
    supabase
      .from("bot_messages")
      .select("key, label, description, body, buttons, list_button, placeholders, is_optional, is_active")
      .in("key", GENERAL_KEYS)
      .order("sort"),
    supabase.from("bot_settings").select("hours_enabled, hours, pause_days").eq("id", 1).maybeSingle(),
  ]);
  const rows = (messages ?? []) as EditableMessage[];
  return (
    <div className="space-y-4">
      {rows.map((m) => (
        <MessageEditor key={m.key} message={m} />
      ))}
      <SettingsForm
        value={{
          hours_enabled: settings?.hours_enabled ?? false,
          hours: (settings?.hours ?? {}) as Record<string, [string, string]>,
          pause_days: settings?.pause_days ?? 7,
        }}
      />
    </div>
  );
}

const STATUS_FILTERS = [
  { key: "nuevo", label: "Nuevas" },
  { key: "asignado", label: "Asignadas" },
  { key: "descartado", label: "Descartadas" },
] as const;

type RawRequest = {
  id: string;
  created_at: string;
  kind: RequestRow["kind"];
  status: RequestRow["status"];
  phone_e164: string;
  display_name: string | null;
  profile: string | null;
  location_text: string | null;
  summary: string | null;
  details: { data?: Record<string, unknown> } | null;
  suggested_contact_id: string | null;
  region: { name: string } | null;
  assigned: { contact_name: string; label: string; kind: string } | null;
};

async function RequestsTab({ estado, contacts }: { estado?: string; contacts: { id: string; label: string }[] }) {
  const tr = await getTr(WHATSAPP);
  const status = STATUS_FILTERS.some((f) => f.key === estado) ? (estado as RequestRow["status"]) : "nuevo";
  const supabase = await createClient();
  const [{ data }, { count: nuevos }] = await Promise.all([
    supabase
      .from("whatsapp_requests")
      .select(
        "id, created_at, kind, status, phone_e164, display_name, profile, location_text, summary, details, suggested_contact_id, region:sales_regions (name), assigned:routing_contacts!whatsapp_requests_assigned_contact_id_fkey (contact_name, label, kind)",
      )
      .eq("status", status)
      .order("created_at", { ascending: false })
      .limit(200),
    supabase.from("whatsapp_requests").select("id", { count: "exact", head: true }).eq("status", "nuevo"),
  ]);

  // ¿El número ya es lead? (detector de duplicados): se marca en la solicitud para no crear otro.
  const raw = (data ?? []) as unknown as RawRequest[];
  const phones = [...new Set(raw.map((r) => r.phone_e164).filter(Boolean))];
  const { data: known } = phones.length
    ? await supabase.from("leads").select("id, name, whatsapp_e164, owner_id").in("whatsapp_e164", phones).limit(500)
    : { data: [] as { id: string; name: string; whatsapp_e164: string; owner_id: string | null }[] };
  const ownerIds = [...new Set((known ?? []).map((l) => l.owner_id).filter((x): x is string => !!x))];
  const { data: owners } = ownerIds.length ? await supabase.from("profiles").select("id, full_name").in("id", ownerIds) : { data: [] as { id: string; full_name: string }[] };
  const ownerName = new Map((owners ?? []).map((o) => [o.id, o.full_name]));
  const leadByPhone = new Map((known ?? []).map((l) => [l.whatsapp_e164, { id: l.id, name: l.name, owner: l.owner_id ? (ownerName.get(l.owner_id) ?? null) : null }]));

  const rows: RequestRow[] = raw.map((r) => ({
    id: r.id,
    created_at: r.created_at,
    kind: r.kind,
    status: r.status,
    phone_e164: r.phone_e164,
    display_name: r.display_name,
    profile: r.profile,
    location: [r.location_text, r.region ? tr("Región {name}", { name: r.region.name }) : null].filter(Boolean).join(" · "),
    summary: r.summary,
    data: Object.fromEntries(
      Object.entries(r.details?.data ?? {}).filter((e): e is [string, string] => typeof e[1] === "string" && e[1].trim() !== ""),
    ),
    suggested_contact_id: r.suggested_contact_id,
    existing_lead: leadByPhone.get(r.phone_e164) ?? null,
    assigned_label: r.assigned
      ? r.assigned.kind === "region" || r.assigned.label === r.assigned.contact_name
        ? r.assigned.contact_name
        : `${r.assigned.label} · ${r.assigned.contact_name}`
      : null,
  }));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav className="flex gap-2" aria-label={tr("Filtrar solicitudes")}>
          {STATUS_FILTERS.map((f) => (
            <Link
              key={f.key}
              href={`/whatsapp/solicitudes?estado=${f.key}`}
              className={cn(
                "inline-flex h-8 items-center rounded-full px-3.5 text-xs font-medium",
                status === f.key ? "bg-surface-inverse text-ink-on-inverse" : "bg-surface text-ink-muted border border-card-border hover:text-ink",
              )}
            >
              {f.label}
              {f.key === "nuevo" && (nuevos ?? 0) > 0 ? ` · ${nuevos}` : ""}
            </Link>
          ))}
        </nav>
        <p className="text-xs text-ink-muted">{tr("Al asignar a un vendedor se crea el lead con todos los datos y se le avisa. Las áreas (como Compras) reciben un aviso.")}</p>
      </div>
      <RequestsInbox rows={rows} contacts={contacts} />
    </div>
  );
}

const CHANNEL_FIELDS =
  "id, name, external_id, is_test, is_active, coexistence, connection_status, display_phone, connected_at, disconnect_reason, contacts_sync_status, contacts_synced_count, history_sync_status, history_progress, history_imported_count, last_error";

async function ConexionTab() {
  const supabase = await createClient();
  const { data } = await supabase.from("channels").select(CHANNEL_FIELDS).eq("kind", "whatsapp").order("created_at");
  return (
    <ConnectionView
      initial={(data ?? []) as ChannelRow[]}
      appId={process.env.NEXT_PUBLIC_META_APP_ID ?? ""}
      configId={process.env.NEXT_PUBLIC_META_ES_CONFIG_ID ?? ""}
      graphVersion={process.env.NEXT_PUBLIC_META_GRAPH_VERSION ?? "v25.0"}
    />
  );
}
