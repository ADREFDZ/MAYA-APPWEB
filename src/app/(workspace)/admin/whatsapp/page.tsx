import Link from "next/link";
import { redirect } from "next/navigation";
import { PageHeader, cn } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { MessageEditor, type EditableMessage } from "../bot-mensajes/message-editor";
import { SettingsForm } from "../bot-mensajes/settings-form";
import { RoutingTable, type RoutingRow } from "../ruteo/routing-table";
import { AddResponsable } from "./add-responsable";
import { AssistantTab } from "./asistente/assistant-tab";
import { ConnectionView, type ChannelRow } from "./conexion/connection-view";
import { FlowEditor, type FlowContact, type FlowOption } from "./flow-editor";
import { RequestsInbox, type RequestRow } from "./requests-inbox";
import type { Metadata } from "next";
import { getTr } from "@/lib/i18n/server";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("WhatsApp") };
}

const TABS = [
  { key: "asistente", label: "Asistente IA" },
  { key: "flujo", label: "Flujo" },
  { key: "solicitudes", label: "Solicitudes" },
  { key: "responsables", label: "Responsables" },
  { key: "mensajes", label: "Mensajes y horario" },
  { key: "conexion", label: "Conexión" },
] as const;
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

export default async function WhatsAppPage({ searchParams }: { searchParams: Promise<{ tab?: string; estado?: string }> }) {
  const [supabase, user, params] = await Promise.all([createClient(), getCurrentUser(), searchParams]);
  if (!user.permissions.has("crm.config.manage")) redirect("/");
  const tab: Tab = TABS.some((t) => t.key === params.tab) ? (params.tab as Tab) : "flujo";

  const { data: contactRows } = await supabase
    .from("routing_contacts")
    .select("id, kind, label, contact_name, whatsapp_e164, profile_id, is_active, region:sales_regions (name, region_states (state_name, kind))")
    .in("kind", ["region", "compras", "persona"]);

  const contacts = ((contactRows ?? []) as unknown as RawContact[]).sort(
    (a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || (a.region?.name ?? a.label).localeCompare(b.region?.name ?? b.label, "es"),
  );
  const areaOf = (c: RawContact) => (c.kind === "region" ? `Región ${c.region?.name ?? ""}` : c.kind === "compras" ? "Compras" : c.label);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Canales"
        title="WhatsApp"
        description="Qué contesta el bot, el asistente de IA, qué hace cada opción del menú y a quién comparte."
      />

      <nav className="flex flex-wrap gap-2" aria-label="Secciones de WhatsApp">
        {TABS.map((t) => (
          <Link
            key={t.key}
            href={`/admin/whatsapp?tab=${t.key}`}
            aria-current={tab === t.key ? "page" : undefined}
            className={cn(
              "inline-flex h-9 items-center rounded-full px-4 text-sm font-medium transition-colors",
              tab === t.key ? "bg-(--maya-neutral-black) !text-white shadow-sm" : "bg-(--surface-subtle) text-ink-muted hover:text-ink",
            )}
          >
            {t.label}
          </Link>
        ))}
      </nav>

      {tab === "solicitudes" &&
        (user.permissions.has("crm.whatsapp.manage") ? (
          <RequestsTab
            estado={params.estado}
            contacts={contacts.filter((c) => c.is_active).map((c) => ({ id: c.id, label: `${areaOf(c)} · ${c.contact_name}` }))}
          />
        ) : (
          <p className="text-sm text-ink-muted">Tu rol no tiene acceso a las solicitudes de WhatsApp.</p>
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

      {tab === "asistente" && <AssistantTab />}

      {tab === "conexion" && <ConexionTab />}
    </div>
  );
}

async function FlowTab({ contacts }: { contacts: FlowContact[] }) {
  const supabase = await createClient();
  const [{ data: welcome }, { data: options }, { data: closing }] = await Promise.all([
    supabase.from("bot_messages").select("body, list_button").eq("key", "bienvenida").maybeSingle(),
    supabase.from("bot_menu_options").select("id, title, description, action, reply, routing_contact_id, keywords, is_active").order("position"),
    supabase.from("bot_messages").select("body").eq("key", "registro_prospecto").maybeSingle(),
  ]);
  return (
    <FlowEditor
      welcome={{ body: welcome?.body ?? "", list_button: welcome?.list_button ?? "Ver opciones" }}
      closing={closing?.body ?? ""}
      options={(options ?? []) as FlowOption[]}
      contacts={contacts}
    />
  );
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
  suggested_contact_id: string | null;
  region: { name: string } | null;
  assigned: { contact_name: string; label: string; kind: string } | null;
};

async function RequestsTab({ estado, contacts }: { estado?: string; contacts: { id: string; label: string }[] }) {
  const status = STATUS_FILTERS.some((f) => f.key === estado) ? (estado as RequestRow["status"]) : "nuevo";
  const supabase = await createClient();
  const [{ data }, { count: nuevos }] = await Promise.all([
    supabase
      .from("whatsapp_requests")
      .select(
        "id, created_at, kind, status, phone_e164, display_name, profile, location_text, suggested_contact_id, region:sales_regions (name), assigned:routing_contacts!whatsapp_requests_assigned_contact_id_fkey (contact_name, label, kind)",
      )
      .eq("status", status)
      .order("created_at", { ascending: false })
      .limit(200),
    supabase.from("whatsapp_requests").select("id", { count: "exact", head: true }).eq("status", "nuevo"),
  ]);

  const rows: RequestRow[] = ((data ?? []) as unknown as RawRequest[]).map((r) => ({
    id: r.id,
    created_at: r.created_at,
    kind: r.kind,
    status: r.status,
    phone_e164: r.phone_e164,
    display_name: r.display_name,
    profile: r.profile,
    location: [r.location_text, r.region ? `Región ${r.region.name}` : null].filter(Boolean).join(" · "),
    suggested_contact_id: r.suggested_contact_id,
    assigned_label: r.assigned ? `${r.assigned.kind === "region" ? "" : `${r.assigned.label} · `}${r.assigned.contact_name}` : null,
  }));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav className="flex gap-2" aria-label="Filtrar solicitudes">
          {STATUS_FILTERS.map((f) => (
            <Link
              key={f.key}
              href={`/admin/whatsapp?tab=solicitudes&estado=${f.key}`}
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
        <p className="text-xs text-ink-muted">Al asignar, en la siguiente fase se creará el lead y se avisará al vendedor.</p>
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
