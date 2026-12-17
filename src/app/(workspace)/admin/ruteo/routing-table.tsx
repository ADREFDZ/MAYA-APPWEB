"use client";

import { useActionState, useEffect, useMemo, useState } from "react";
import { Alert, Badge, Button, Checkbox, DataTable, Dialog, EmptyState, Field, HoldButton, Input, MenuItem, MoreMenu, SearchInput, ViewTabs, cn, useListView, type DataColumn, type ListView } from "@/components/ui";
import { Icon } from "@/components/layout/icons";
import { updateRoutingContact, type RoutingFormState } from "./actions";
import { addResponsable, deleteResponsable, type FlowFormState } from "../whatsapp/actions";
import { useTr } from "@/lib/i18n/client";
import { WHATSAPP } from "@/lib/i18n/phrases/whatsapp";

export type RoutingRow = {
  id: string;
  area: string;
  detail: string;
  contact_name: string;
  whatsapp_e164: string | null;
  profile_id: string | null;
  is_active: boolean;
  deletable: boolean;
};
type View = "activos" | "sin_whatsapp" | "inactivos" | "todos";

function formatPhone(e164: string | null) {
  if (!e164) return "—";
  const m = e164.match(/^\+52(\d{2,3})(\d{3,4})(\d{4})$/);
  return m ? `+52 ${m[1]} ${m[2]} ${m[3]}` : e164;
}

/**
 * Responsables de WhatsApp con el molde «Lista» (ADR-113): a quién le llega cada región y cada área. Pestañas
 * Activos, Sin WhatsApp, Inactivos y Todos; buscador; «Editar» y «Agregar responsable» en un diálogo.
 */
export function RoutingTable({ rows }: { rows: RoutingRow[] }) {
  const tr = useTr(WHATSAPP);
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState<RoutingRow | null>(null);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<RoutingRow | null>(null);

  const views: ListView<View, RoutingRow>[] = [
    { value: "activos", label: tr("Activos"), test: (r) => r.is_active },
    { value: "sin_whatsapp", label: tr("Sin WhatsApp"), test: (r) => r.is_active && !r.whatsapp_e164 },
    { value: "inactivos", label: tr("Inactivos"), test: (r) => !r.is_active },
    { value: "todos", label: tr("Todos") },
  ];
  const { view, setView, counts, inView } = useListView(views, "activos", rows);
  const visible = useMemo(() => {
    const t = q.trim().toLowerCase();
    const d = t.replace(/\D/g, "");
    return rows.filter((r) => inView(r) && (!t || [r.area, r.detail, r.contact_name].some((v) => v.toLowerCase().includes(t)) || (d.length >= 3 && (r.whatsapp_e164 ?? "").includes(d))));
  }, [rows, inView, q]);

  const columns: DataColumn<RoutingRow>[] = [
    {
      key: "area",
      header: tr("Área"),
      card: "title",
      className: "min-w-52",
      cell: (r) => (
        <span className="block min-w-0">
          <span className="block font-medium text-(--ink)">{r.area}</span>
          <span className="block max-w-sm truncate text-xs text-(--ink-muted)" title={r.detail}>{r.detail}</span>
        </span>
      ),
    },
    { key: "responsable", header: tr("Responsable"), card: "sub", cell: (r) => r.contact_name },
    { key: "whatsapp", header: "WhatsApp", card: "meta", className: "whitespace-nowrap tabular-nums", cell: (r) => (r.whatsapp_e164 ? formatPhone(r.whatsapp_e164) : <span className="text-(--ink-muted)">—</span>) },
    {
      key: "estado",
      header: tr("Estado"),
      card: "status",
      cell: (r) => (!r.is_active ? <Badge tone="neutral">{tr("Inactivo")}</Badge> : r.whatsapp_e164 ? <Badge tone="ok">{tr("Activo")}</Badge> : <Badge tone="warning">{tr("Sin WhatsApp")}</Badge>),
    },
    {
      key: "acciones",
      header: <span className="sr-only">{tr("Acciones")}</span>,
      align: "right",
      className: "w-12",
      cell: (r) => (
        <MoreMenu quiet label={tr("Acciones de {area}", { area: r.area })}>
          {(close) => (
            <>
              <MenuItem onClick={() => { close(); setEditing(r); }}>{tr("Editar")}</MenuItem>
              {r.deletable && <MenuItem tone="danger" onClick={() => { close(); setRemoving(r); }}>{tr("Eliminar")}</MenuItem>}
            </>
          )}
        </MoreMenu>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <ViewTabs views={views} value={view} onChange={setView} counts={counts} label={tr("Vista de responsables")} />
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1 sm:w-80 sm:flex-none">
          <SearchInput value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("Área, estado, nombre o teléfono…")} aria-label={tr("Buscar responsables")} />
        </div>
        <Button className="ml-auto" onClick={() => setAdding(true)}><Icon name="plus" className="size-4" />{tr("Agregar responsable")}</Button>
      </div>
      <DataTable
        rows={visible}
        columns={columns}
        rowKey={(r) => r.id}
        onRowClick={(r) => setEditing(r)}
        rowClassName={(r) => cn(!r.is_active && "opacity-60")}
        empty={<EmptyState variant={rows.length ? "search" : "empty"} compact title={rows.length ? tr("Nadie coincide con la búsqueda.") : tr("Aún no hay responsables.")} />}
      />
      {editing && <EditDialog key={editing.id} row={editing} onClose={() => setEditing(null)} />}
      {adding && <AddDialog onClose={() => setAdding(false)} />}
      <Dialog
        open={!!removing}
        onClose={() => setRemoving(null)}
        title={tr("Eliminar responsable")}
        description={removing ? tr("{area} · {name}. Las opciones del menú que lo usen dejarán de compartir su contacto.", { area: removing.area, name: removing.contact_name }) : undefined}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setRemoving(null)}>{tr("Cancelar")}</Button>
            {removing && <HoldButton onConfirm={() => { void deleteResponsable(removing.id); setRemoving(null); }} doneLabel={tr("Eliminado")}>{tr("Mantén para eliminar")}</HoldButton>}
          </div>
        }
      />
    </div>
  );
}

function EditDialog({ row, onClose }: { row: RoutingRow; onClose: () => void }) {
  const tr = useTr(WHATSAPP);
  const [state, action, pending] = useActionState<RoutingFormState, FormData>(updateRoutingContact, {});
  const err = (k: string) => state.fieldErrors?.[k]?.[0];
  useEffect(() => {
    if (state.ok) onClose();
  }, [state.ok, onClose]);
  return (
    <Dialog
      open
      onClose={onClose}
      title={row.area}
      description={row.detail}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{tr("Cancelar")}</Button>
          <Button type="submit" form="routing-edit" disabled={pending}>{pending ? tr("Guardando…") : tr("Guardar")}</Button>
        </div>
      }
    >
      <form id="routing-edit" action={action} className="space-y-4">
        <input type="hidden" name="id" value={row.id} />
        <input type="hidden" name="profile_id" value={row.profile_id ?? ""} />
        <Field label={tr("Nombre del responsable")} htmlFor="re-name" error={err("contact_name")}>
          <Input id="re-name" name="contact_name" defaultValue={row.contact_name} required autoFocus aria-invalid={!!err("contact_name")} />
        </Field>
        <Field label="WhatsApp" htmlFor="re-wa" error={err("whatsapp_e164")} hint={tr("10 dígitos o +código.")}>
          <Input id="re-wa" name="whatsapp" inputMode="tel" placeholder="477 123 4567" defaultValue={row.whatsapp_e164 ?? ""} className="tabular-nums" aria-invalid={!!err("whatsapp_e164")} />
        </Field>
        <Checkbox name="is_active" defaultChecked={row.is_active} label={tr("Activo: recibe las solicitudes de esta área")} />
        {state.error && <Alert tone="danger">{state.error}</Alert>}
      </form>
    </Dialog>
  );
}

function AddDialog({ onClose }: { onClose: () => void }) {
  const tr = useTr(WHATSAPP);
  const [state, action, pending] = useActionState<FlowFormState, FormData>(addResponsable, {});
  const err = (k: string) => state.fieldErrors?.[k]?.[0];
  useEffect(() => {
    if (state.ok) onClose();
  }, [state.ok, onClose]);
  return (
    <Dialog
      open
      onClose={onClose}
      title={tr("Agregar responsable")}
      description={tr("Para opciones del menú como «Showroom Cancún» o «Logística». Se elige en Flujo → «Compartir el contacto de un responsable».")}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{tr("Cancelar")}</Button>
          <Button type="submit" form="routing-add" disabled={pending}>{pending ? tr("Agregando…") : tr("Agregar")}</Button>
        </div>
      }
    >
      <form id="routing-add" action={action} className="space-y-4">
        <Field label={tr("Área")} htmlFor="ra-label" error={err("label")}>
          <Input id="ra-label" name="label" placeholder="Showroom Cancún" required autoFocus />
        </Field>
        <Field label={tr("Nombre")} htmlFor="ra-name" error={err("contact_name")}>
          <Input id="ra-name" name="contact_name" required />
        </Field>
        <Field label="WhatsApp" htmlFor="ra-wa" error={err("whatsapp_e164")} hint={tr("10 dígitos o +código.")}>
          <Input id="ra-wa" name="whatsapp" inputMode="tel" placeholder="477 123 4567" required className="tabular-nums" />
        </Field>
        {state.error && <Alert tone="danger">{state.error}</Alert>}
      </form>
    </Dialog>
  );
}
