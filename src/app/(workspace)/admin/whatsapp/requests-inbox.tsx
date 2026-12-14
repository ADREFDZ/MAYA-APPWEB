"use client";

import { useActionState, useState } from "react";
import { Alert, Badge, Button, Select, Table, TD, TH, THead, TR } from "@/components/ui";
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

export function RequestsInbox({ rows, contacts }: { rows: RequestRow[]; contacts: ContactOption[] }) {
  const tr = useTr(WHATSAPP);
  return (
    <Table>
      <THead>
        <tr>
          <TH>{tr("Fecha")}</TH>
          <TH>{tr("Persona")}</TH>
          <TH>{tr("Perfil")}</TH>
          <TH>{tr("Ubicación")}</TH>
          <TH>{tr("Estado")}</TH>
          <TH className="min-w-[280px]">{tr("Asignación")}</TH>
        </tr>
      </THead>
      <tbody>
        {rows.map((r) => (
          <TR key={r.id}>
            <TD className="whitespace-nowrap text-xs text-ink-muted tabular">{fmtDate(r.created_at)}</TD>
            <TD>
              <div className="font-medium">{r.display_name || "Sin nombre"}</div>
              <a
                href={`https://wa.me/${r.phone_e164.replace("+", "")}`}
                target="_blank"
                rel="noreferrer"
                className="text-xs text-ink-muted underline-offset-2 hover:underline tabular"
              >
                {fmtPhone(r.phone_e164)}
              </a>
              {r.existing_lead && (
                <a href={`/crm/leads?lead=${r.existing_lead.id}`} target="_blank" rel="noreferrer" className="mt-1 block text-xs text-(--maya-status-warning) underline-offset-2 hover:underline">
                  {r.existing_lead.owner
                    ? tr("Ya es lead: {name} · lo lleva {owner}", { name: r.existing_lead.name, owner: r.existing_lead.owner })
                    : tr("Ya es lead: {name}", { name: r.existing_lead.name })}
                </a>
              )}
              {(r.summary || Object.keys(r.data).length > 0) && <RequestData row={r} />}
            </TD>
            <TD>
              <div>{r.profile || "—"}</div>
              <div className="text-xs text-ink-muted">{KIND_LABEL[r.kind]}</div>
            </TD>
            <TD className="max-w-[180px] truncate" title={r.location}>
              {r.location || "—"}
            </TD>
            <TD>
              <Badge tone={STATUS_TONE[r.status]}>{tr(STATUS_LABEL[r.status])}</Badge>
            </TD>
            <TD>
              {r.status === "nuevo" ? (
                <AssignForm row={r} contacts={contacts} />
              ) : (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm">{r.status === "asignado" ? r.assigned_label ?? "—" : "—"}</span>
                  <form action={setRequestStatus.bind(null, r.id, "nuevo")}>
                    <Button type="submit" size="sm" variant="ghost">
                      {tr("Reabrir")}
                    </Button>
                  </form>
                </div>
              )}
            </TD>
          </TR>
        ))}
        {rows.length === 0 && (
          <tr>
            <td colSpan={6} className="px-5 py-10 text-center text-sm text-ink-muted">
              {tr("No hay solicitudes en esta vista.")}
            </td>
          </tr>
        )}
      </tbody>
    </Table>
  );
}

function RequestData({ row }: { row: RequestRow }) {
  const tr = useTr(WHATSAPP);
  const tl = useTrLoose(WHATSAPP);
  return (
    <details className="mt-1.5 w-[250px] text-xs">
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
    </form>
  );
}
