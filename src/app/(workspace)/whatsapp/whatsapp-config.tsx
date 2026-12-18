import Link from "next/link";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { MessageEditor, type EditableMessage } from "@/app/(workspace)/admin/bot-mensajes/message-editor";
import { SettingsForm } from "@/app/(workspace)/admin/bot-mensajes/settings-form";
import { RoutingTable, type RoutingRow } from "@/app/(workspace)/admin/ruteo/routing-table";
import { AssistantTab } from "@/app/(workspace)/admin/whatsapp/asistente/assistant-tab";
import { NumberView, type NumberChannel } from "@/app/(workspace)/admin/whatsapp/conexion/number-view";
import { QuickRepliesEditor, type QuickReplyRow } from "@/components/whatsapp/quick-replies-editor";
import { FlowEditor, type FlowContact, type FlowOption } from "@/app/(workspace)/admin/whatsapp/flow-editor";
import { RequestsInbox, type RequestRow } from "@/app/(workspace)/admin/whatsapp/requests-inbox";
import { TemplatesView } from "@/app/(workspace)/admin/whatsapp/plantillas/templates-view";
import { TEMPLATE_SELECT, type TemplateRow } from "@/app/(workspace)/admin/whatsapp/plantillas/shared";
import { getTr, getTrLoose } from "@/lib/i18n/server";
import { WHATSAPP } from "@/lib/i18n/phrases/whatsapp";


/** Secciones de WhatsApp (menú lateral del espacio WhatsApp, ADR-078). */
export const WHATSAPP_SECTIONS = [
  { key: "solicitudes", label: "Solicitudes", description: "Prospectos que registró el bot. Revisa la sugerencia y asigna cada uno a su vendedor." },
  { key: "asistente", label: "Asistente", description: "Cómo conversa el asistente, qué sabe, sus límites y pruebas de comportamiento." },
  { key: "flujo", label: "Menú del bot", description: "La bienvenida y lo que hace cada opción del menú cuando el asistente está apagado." },
  { key: "responsables", label: "Responsables", description: "A quién le llega cada región y cada área cuando el bot registra una solicitud." },
  { key: "plantillas", label: "Plantillas", description: "Mensajes aprobados por Meta para escribir cuando pasaron más de 24 horas sin respuesta. Meta cobra cada envío; las de marketing cuestan más." },
  { key: "mensajes", label: "Mensajes y horario", description: "Textos fijos del bot, horario de atención y días de pausa." },
  { key: "conexion", label: "Conexión", description: "El número de MAYA en la API de WhatsApp y si está funcionando." },
  { key: "rapidas", label: "Respuestas rápidas", description: "Textos guardados que se ponen en el chat de la Bandeja con un clic." },
  { key: "configuracion", label: "Configuración", description: "El número conectado, a quién llega cada solicitud, el menú del bot, horario y plantillas." },
] as const;

/** Pestañas de WhatsApp → Configuración (ADR-123). El menú lateral queda en 4 secciones. */
export const CONFIG_TABS = [
  { key: "conexion", label: "Número y conexión" },
  { key: "responsables", label: "Responsables" },
  { key: "rapidas", label: "Respuestas rápidas" },
  { key: "flujo", label: "Menú del bot" },
  { key: "mensajes", label: "Mensajes y horario" },
  { key: "plantillas", label: "Plantillas" },
] as const;
export type ConfigTab = (typeof CONFIG_TABS)[number]["key"];
export const isConfigTab = (k: string | undefined): k is ConfigTab => CONFIG_TABS.some((t) => t.key === k);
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

export async function WhatsAppSection({ tab: rawTab, estado, sub }: { tab: string; estado?: string; sub?: string }) {
  const tr = await getTr(WHATSAPP);
  const tl = await getTrLoose(WHATSAPP);
  const [supabase, user] = await Promise.all([createClient(), getCurrentUser()]);
  const params = { tab: rawTab, estado };
  if (!user.permissions.has("crm.whatsapp.manage")) redirect("/");
  const picked: Tab = TABS.some((t) => t.key === params.tab) ? (params.tab as Tab) : "solicitudes";
  const inConfig = picked === "configuracion";
  // Dentro de Configuración se muestra la pestaña elegida (por omisión, Número y conexión).
  const tab: Tab = inConfig ? (isConfigTab(sub) ? sub : "conexion") : picked;
  const section = TABS.find((t) => t.key === picked)!;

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
      <PageHeader title={tl(section.label)} description={tl(section.description)} />
      {inConfig && (
        <nav className="-mt-2 flex flex-wrap gap-1.5" aria-label={tl("Configuración")}>
          {CONFIG_TABS.map((t) => (
            <Link
              key={t.key}
              href={`/whatsapp/configuracion?tab=${t.key}`}
              aria-current={tab === t.key ? "page" : undefined}
              className={
                tab === t.key
                  ? "rounded-full bg-(--maya-neutral-black) px-3.5 py-1.5 text-sm !text-white"
                  : "rounded-full border border-(--border-card) bg-white px-3.5 py-1.5 text-sm text-ink hover:bg-(--surface-subtle)"
              }
            >
              {tl(t.label)}
            </Link>
          ))}
        </nav>
      )}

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
        <RoutingTable
          rows={contacts.map<RoutingRow>((c) => ({
            id: c.id,
            area: areaOf(c),
            detail:
              c.kind === "region"
                ? (c.region?.region_states ?? []).filter((s) => s.kind === "estado").map((s) => s.state_name).join(", ")
                : c.kind === "compras"
                  ? tr("Proveedores")
                  : tr("Responsable adicional"),
            contact_name: c.contact_name,
            whatsapp_e164: c.whatsapp_e164,
            profile_id: c.profile_id,
            is_active: c.is_active,
            deletable: c.kind === "persona",
          }))}
        />
      )}

      {tab === "mensajes" && <MessagesTab />}

      {tab === "plantillas" && <TemplatesTab />}

      {tab === "asistente" && <AssistantTab />}

      {tab === "conexion" && <ConexionTab />}

      {tab === "rapidas" && <QuickRepliesTab />}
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

const STATUSES = ["nuevo", "asignado", "descartado"] as const;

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
  const status = estado === "todas" || STATUSES.includes(estado as RequestRow["status"]) ? (estado as RequestRow["status"] | "todas") : "nuevo";
  const supabase = await createClient();
  const { data } = await supabase
    .from("whatsapp_requests")
    .select(
      "id, created_at, kind, status, phone_e164, display_name, profile, location_text, summary, details, suggested_contact_id, region:sales_regions (name), assigned:routing_contacts!whatsapp_requests_assigned_contact_id_fkey (contact_name, label, kind)",
    )
    .order("created_at", { ascending: false })
    .limit(500);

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

  return <RequestsInbox rows={rows} contacts={contacts} initialStatus={status} />;
}

const CHANNEL_FIELDS = "id, name, external_id, is_test, is_active, connection_status, display_phone, verified_name, last_error";

async function ConexionTab() {
  const supabase = await createClient();
  const { data } = await supabase.from("channels").select(CHANNEL_FIELDS).eq("kind", "whatsapp").order("created_at");
  const channels = (data ?? []) as Omit<NumberChannel, "last_in" | "last_out">[];
  // Último mensaje que llegó y último que salió bien por cada número.
  const last = await Promise.all(
    channels.map(async (c) => {
      const base = () => supabase.from("messages").select("created_at, conversation:conversations!inner(channel_id)").eq("conversation.channel_id", c.id).order("created_at", { ascending: false }).limit(1);
      const [{ data: inn }, { data: out }] = await Promise.all([base().eq("direction", "in"), base().eq("direction", "out").neq("status", "failed")]);
      return { last_in: (inn?.[0]?.created_at as string | undefined) ?? null, last_out: (out?.[0]?.created_at as string | undefined) ?? null };
    }),
  );
  return <NumberView initial={channels.map((c, i) => ({ ...c, ...last[i] }))} />;
}

async function QuickRepliesTab() {
  const supabase = await createClient();
  const { data, error } = await supabase.from("whatsapp_quick_replies").select("id, title, body, position, is_active").order("position").order("title");
  return <QuickRepliesEditor initial={(data ?? []) as QuickReplyRow[]} ready={!error} />;
}
