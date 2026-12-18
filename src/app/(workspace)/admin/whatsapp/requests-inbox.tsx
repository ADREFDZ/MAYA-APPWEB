"use client";

import { useActionState, useMemo, useState } from "react";
import { Alert, Badge, Button, DataTable, EmptyState, FilterSelect, PagerFooter, SearchInput, Select, ViewTabs, useListView, usePager, type DataColumn, type FacetOption, type ListView } from "@/components/ui";
import { assignRequest, setRequestStatus, type FlowFormState } from "./actions";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { WHATSAPP } from "@/lib/i18n/phrases/whatsapp";
import { dateFormat } from "@/lib/i18n/format";

export type RequestRow = {
  id: string;
  created_at: string;
  kind: "prospecto" | "area" | "chat";
  status: "nuevo" | "asignado" | "descartado";
  phone_e164: string;
  display_name: string | null;
  profile: string | null;
  location: string;
  summary: string | null;
  /** Datos que reunió el asistente (nombre, empresa, necesidad…). */
  data: Record<string, string>;
  suggested_contact_id: string | null;
  /** El número ya es lead (para no crear otro). */
  existing_lead: { id: string; name: string; owner: string | null } | null;
  assigned_label: string | null;
};

export type ContactOption = { id: string; label: string };

/** Nombres de los datos que reúne el asistente; los demás se muestran con su clave. */
const DATA_LABEL: Record<string, string> = {
  nombre: "Nombre", perfil: "Perfil", ubicacion: "Ubicación", necesidad: "Necesidad", material: "Material", empresa: "Empresa",
  correo: "Correo", ofrece: "Qué ofrece", origen: "De dónde son", sitio_web: "Sitio web o catálogo",
};

const KEY_ORDER = Object.keys(DATA_LABEL);
const order = (k: string) => (KEY_ORDER.includes(k) ? KEY_ORDER.indexOf(k) : 99);

const KIND_LABEL = { prospecto: "Prospecto", area: "Área", chat: "Chat" } as const;
const STATUS_TONE = { nuevo: "info", asignado: "ok", descartado: "neutral" } as const;
const STATUS_LABEL = { nuevo: "Nuevo", asignado: "Asignado", descartado: "Descartado" } as const;

function fmtDate(iso: string) {
  return dateFormat({ timeZone: "America/Mexico_City", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
}
function fmtPhone(e164: string) {
  const m = e164.match(/^\+52(\d{2,3})(\d{3,4})(\d{4})$/);
  return m ? `+52 ${m[1]} ${m[2]} ${m[3]}` : e164;
}

type View = RequestRow["status"] | "todas";

/**
 * Solicitudes del bot con el molde «Lista» (ADR-113): pestañas Nuevas, Asignadas, Descartadas y Todas (?estado=
 * abre una directo); buscador y filtros de perfil y tipo; cada solicitud con sus datos, la sugerencia y el
 * formulario para asignarla o descartarla. Al asignar a un vendedor se crea el lead y se le avisa.
 */
export function RequestsInbox({ rows, contacts, initialStatus = "nuevo" }: { rows: RequestRow[]; contacts: ContactOption[]; initialStatus?: RequestRow["status"] | "todas" }) {
  const tr = useTr(WHATSAPP);
  const tl = useTrLoose(WHATSAPP);
  const [q, setQ] = useState("");
  const [profile, setProfile] = useState("");
  const [kind, setKind] = useState("");
  const views: ListView<View, RequestRow>[] = [
    { value: "nuevo", label: tr("Nuevas"), test: (r) => r.status === "nuevo" },
    { value: "asignado", label: tr("Asignadas"), params: { estado: "asignado" }, test: (r) => r.status === "asignado" },
    { value: "descartado", label: tr("Descartadas"), params: { estado: "descartado" }, test: (r) => r.status === "descartado" },
    { value: "todas", label: tr("Todas"), params: { estado: "todas" } },
  ];
  const { view, setView, counts, inView } = useListView(views, initialStatus, rows);
  const visible = useMemo(() => {
    const t = q.trim().toLowerCase();
    const d = t.replace(/\D/g, "");
    return rows.filter((r) => {
      if (!inView(r)) return false;
      if (profile && (r.profile || "—") !== profile) return false;
      if (kind && r.kind !== kind) return false;
      if (!t) return true;
      return [r.display_name, r.location, r.summary, ...Object.values(r.data)].some((v) => v?.toLowerCase().includes(t)) || (d.length >= 3 && r.phone_e164.includes(d));
    });
  }, [rows, inView, q, profile, kind]);
  const { top, shown, footer } = usePager(visible, `${view}|${q}|${profile}|${kind}`);
  const facet = (get: (r: RequestRow) => string, label: (v: string) => string = (v) => v): FacetOption[] => {
    const m = new Map<string, number>();
    for (const r of rows) if (inView(r)) m.set(get(r), (m.get(get(r)) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], "es")).map(([v, n]) => ({ value: v, label: label(v), count: n }));
  };
  const anyFilter = !!(q.trim() || profile || kind);
  const clearAll = () => { setQ(""); setProfile(""); setKind(""); };

  const columns: DataColumn<RequestRow>[] = [
    {
      key: "persona",
      header: tr("Persona"),
      card: "title",
      className: "min-w-60",
      cell: (r) => (
        <span className="block min-w-0">
          <span className="block font-medium text-(--ink)">{r.display_name || tr("Sin nombre")}</span>
          <a href={`https://wa.me/${r.phone_e164.replace("+", "")}`} target="_blank" rel="noreferrer" className="relative z-10 text-xs text-(--ink-muted) tabular-nums underline-offset-2 hover:underline">
            {fmtPhone(r.phone_e164)}
          </a>
          {r.existing_lead && (
            <a href={`/crm/leads?lead=${r.existing_lead.id}`} target="_blank" rel="noreferrer" className="relative z-10 mt-1 block text-xs text-warning underline-offset-2 hover:underline">
              {r.existing_lead.owner ? tr("Ya es lead: {name} · lo lleva {owner}", { name: r.existing_lead.name, owner: r.existing_lead.owner }) : tr("Ya es lead: {name}", { name: r.existing_lead.name })}
            </a>
          )}
          {(r.summary || Object.keys(r.data).length > 0) && <RequestData row={r} />}
        </span>
      ),
    },
    {
      key: "perfil",
      header: tr("Perfil"),
      card: "sub",
      className: "min-w-40",
      cell: (r) => (
        <span className="block min-w-0">
          <span className="block">{[r.profile || "—", tl(KIND_LABEL[r.kind])].join(" · ")}</span>
          <span className="block max-w-56 truncate text-xs text-(--ink-muted)" title={r.location}>{r.location || "—"}</span>
        </span>
      ),
    },
    { key: "fecha", header: tr("Fecha"), card: "meta", className: "whitespace-nowrap text-xs text-(--ink-muted) tabular-nums", cell: (r) => fmtDate(r.created_at) },
    { key: "estado", header: tr("Estado"), card: "status", cell: (r) => <Badge tone={STATUS_TONE[r.status]}>{tl(STATUS_LABEL[r.status])}</Badge> },
    {
      key: "asignacion",
      header: tr("Asignación"),
      card: "foot",
      className: "min-w-72",
      cell: (r) =>
        r.status === "nuevo" ? (
          <AssignForm row={r} contacts={contacts} />
        ) : (
          <span className="flex items-center justify-between gap-2">
            <span className="text-table">{r.status === "asignado" ? (r.assigned_label ?? "—") : "—"}</span>
            <form action={setRequestStatus.bind(null, r.id, "nuevo")}>
              <Button type="submit" size="sm" variant="ghost">{tr("Reabrir")}</Button>
            </form>
          </span>
        ),
    },
  ];

  return (
    <div ref={top} className="scroll-mt-6 space-y-4">
      <ViewTabs views={views} value={view} onChange={setView} counts={counts} label={tr("Filtrar solicitudes")} />
      {rows.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="w-full sm:w-80">
            <SearchInput value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("Nombre, teléfono o necesidad…")} aria-label={tr("Buscar solicitudes")} />
          </div>
          <FilterSelect label={tr("Perfil")} value={profile} options={facet((r) => r.profile || "—")} onChange={setProfile} />
          <FilterSelect label={tr("Tipo")} value={kind} options={facet((r) => r.kind, (v) => tl(KIND_LABEL[v as RequestRow["kind"]]))} onChange={setKind} />
          {anyFilter && <Button variant="ghost" size="sm" onClick={clearAll}>{tr("Limpiar filtros")}</Button>}
        </div>
      )}
      <DataTable
        rows={shown}
        columns={columns}
        rowKey={(r) => r.id}
        empty={
          rows.length ? (
            <EmptyState variant="search" compact title={anyFilter ? tr("Ninguna solicitud coincide con la búsqueda.") : tr("No hay solicitudes en esta vista.")} action={anyFilter ? <Button variant="secondary" size="sm" onClick={clearAll}>{tr("Limpiar filtros")}</Button> : undefined} />
          ) : (
            <EmptyState title={tr("Aún no hay solicitudes")} description={tr("Cuando el bot registre a alguien aparecerá aquí. Al asignar a un vendedor se crea el lead con todos los datos y se le avisa.")} />
          )
        }
        footer={<PagerFooter {...footer} />}
      />
    </div>
  );
}

function RequestData({ row }: { row: RequestRow }) {
  const tr = useTr(WHATSAPP);
  const tl = useTrLoose(WHATSAPP);
  return (
    <details className="relative z-10 mt-1.5 w-[250px] max-w-full text-xs">
      <summary className="cursor-pointer text-ink-muted hover:text-ink">{tr("Ver datos")}</summary>
      <dl className="mt-2 space-y-1">
        {Object.entries(row.data)
          .sort(([a], [b]) => order(a) - order(b))
          .map(([k, v]) => (
          <div key={k} className="grid grid-cols-[88px_1fr] gap-2">
            <dt className="text-ink-muted">{DATA_LABEL[k] ? tl(DATA_LABEL[k]) : k}</dt>
            {/* Ligas y correos se muestran como texto, nunca como enlace. */}
            <dd className="min-w-0 break-words text-ink">{v}</dd>
          </div>
        ))}
      </dl>
      {row.summary && <p className="mt-2 whitespace-pre-line text-ink">{row.summary}</p>}
    </details>
  );
}

function AssignForm({ row, contacts }: { row: RequestRow; contacts: ContactOption[] }) {
  const tr = useTr(WHATSAPP);
  const [state, action, pending] = useActionState<FlowFormState, FormData>(assignRequest, {});
  const [value, setValue] = useState(row.suggested_contact_id ?? "");
  return (
    <form action={action} className="space-y-1.5">
      <input type="hidden" name="id" value={row.id} />
      <div className="flex items-center gap-2">
        <Select name="assigned_contact_id" aria-label={tr("Asignar a")} value={value} onChange={(e) => setValue(e.target.value)} className="h-9 min-w-[150px] flex-1 text-xs">
          <option value="">{tr("Asignar a…")}</option>
          {contacts.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
              {c.id === row.suggested_contact_id ? " (sugerido)" : ""}
            </option>
          ))}
        </Select>
        <Button type="submit" size="sm" disabled={pending || !value}>
          {pending ? "…" : "Asignar"}
        </Button>
        <Button type="submit" size="sm" variant="ghost" formAction={setRequestStatus.bind(null, row.id, "descartado")}>
          {tr("Descartar")}
        </Button>
      </div>
      {state.error && <Alert tone="danger" className="p-2 text-xs">{state.error}</Alert>}
      {state.warning && <Alert tone="warning" className="p-2 text-xs">{state.warning}</Alert>}
    </form>
  );
}
