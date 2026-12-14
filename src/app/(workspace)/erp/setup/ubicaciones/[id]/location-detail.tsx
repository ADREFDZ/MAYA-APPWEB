"use client";

import { useState } from "react";
import { Badge, Button, EmptyRow, MayaLogo, SegmentedControl, Table, TD, TH, THead, TR } from "@/components/ui";
import { BackLink } from "@/components/layout/back-link";
import { ScopedLink } from "@/components/layout/scoped-link";
import { KIND_LABEL, LocationDialog, RacksEditor, type Location, type Rack, type Warehouse } from "../locations-view";
import { useTr } from "@/lib/i18n/client";
import { ERP_SALES } from "@/lib/i18n/phrases/erp-sales";

type U = { id: string; name: string; email: string; active: boolean; roles: string[] };
type Tab = "racks" | "usuarios" | "traspasos" | "archivos";

/** Como «Company Location» de SPS: logo y nombre, contacto principal, contacto de contabilidad, valores por defecto y pestañas. */
export function LocationDetail({ location: l, warehouse, racks, terms, users, canEdit }: { location: Location; warehouse?: Warehouse; racks: Rack[]; terms: { code: string; name: string }[]; users: U[]; canEdit: boolean }) {
  const tr = useTr(ERP_SALES);
  const [editing, setEditing] = useState(false);
  const [tab, setTab] = useState<Tab>(warehouse?.holds_stock ? "racks" : "usuarios");
  const term = terms.find((t) => t.code === l.payment_terms_code)?.name ?? "—";
  const lines = (...xs: (string | null | undefined)[]) => xs.filter(Boolean).map((x) => <span key={x} className="block">{x}</span>);

  return (
    <div className="space-y-6">
      <BackLink fallback="/erp/setup/ubicaciones" fallbackLabel="Ubicaciones" />
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-center gap-6">
          <span className="flex h-24 w-44 items-center justify-center rounded-2xl bg-(--surface-subtle)"><MayaLogo tone="dark" className="w-32" /></span>
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-(--ink)">{l.legal_name || l.name} <span className="font-normal text-(--ink-muted)">({l.code})</span></h1>
            <dl className="mt-2 flex gap-8 text-sm">
              <div><dt className="text-xs text-(--ink-muted)">{tr("Tipo")}</dt><dd>{KIND_LABEL[l.kind]}</dd></div>
              <div><dt className="text-xs text-(--ink-muted)">{tr("Nombre corto")}</dt><dd>{l.name}</dd></div>
              {!l.is_active && <div><dt className="text-xs text-(--ink-muted)">{tr("Estado")}</dt><dd><Badge>{tr("Inactiva")}</Badge></dd></div>}
            </dl>
          </div>
        </div>
        {canEdit && <Button variant="secondary" onClick={() => setEditing(true)}>{tr("Actualizar")}</Button>}
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <section className="rounded-2xl border border-(--border-card) p-4 text-sm">
          <h2 className="mb-2 text-xs font-medium uppercase tracking-wider text-(--ink-muted)">{tr("Contacto principal")}</h2>
          {lines(l.address_line1, l.address_line2, [l.city, l.state, l.postal_code].filter(Boolean).join(" "), l.country)}
          {l.phone && <span className="mt-2 block">{tr("Tel.")} <a href={`tel:${l.phone}`} className="hover:underline">{l.phone}</a></span>}
          {l.email && <span className="block">{l.email}</span>}
          {l.website && <span className="block">{l.website}</span>}
          {l.latitude != null && l.longitude != null && (
            <a className="mt-1 block text-xs text-(--ink-muted) hover:underline" href={`https://www.openstreetmap.org/?mlat=${l.latitude}&mlon=${l.longitude}#map=17/${l.latitude}/${l.longitude}`} target="_blank" rel="noreferrer">
              Ver en el mapa ({Number(l.latitude).toFixed(5)}, {Number(l.longitude).toFixed(5)})
            </a>
          )}
        </section>
        <section className="rounded-2xl border border-(--border-card) p-4 text-sm">
          <h2 className="mb-2 text-xs font-medium uppercase tracking-wider text-(--ink-muted)">{tr("Contacto de contabilidad")}</h2>
          {l.billing_address_line1 ? lines(l.billing_address_line1, l.billing_address_line2, l.billing_city_line) : <span className="text-(--ink-muted)">—</span>}
        </section>
        <section className="rounded-2xl border border-(--border-card) p-4 text-sm">
          <h2 className="mb-2 text-xs font-medium uppercase tracking-wider text-(--ink-muted)">{tr("Valores por defecto para ventas")}</h2>
          <p>{tr("Condición de pago:")} <strong className="font-medium">{term}</strong></p>
          <p className="mt-2 text-(--ink-muted)">{l.is_profit_center ? tr("Es centro de utilidad") : tr("No es centro de utilidad")}</p>
          <p className="text-(--ink-muted)">{warehouse?.holds_stock ? "Es bodega (maneja inventario)" : "No maneja inventario"}</p>
        </section>
      </div>

      <section className="space-y-3">
        <SegmentedControl
          label={tr("Sección")}
          size="sm"
          value={tab}
          onChange={setTab}
          options={[
            ...(warehouse?.holds_stock ? [{ value: "racks" as Tab, label: `Racks y zonas (${racks.length})` }] : []),
            { value: "usuarios" as Tab, label: `Usuarios (${users.length})` },
            { value: "traspasos" as Tab, label: "Traspasos" },
            { value: "archivos" as Tab, label: "Archivos" },
          ]}
        />
        {tab === "racks" && warehouse && <RacksEditor warehouse={warehouse} racks={racks} canEdit={canEdit} />}
        {tab === "usuarios" && (
          <Table>
            <THead><tr><TH>{tr("Nombre")}</TH><TH>{tr("Correo")}</TH><TH>{tr("Rol")}</TH><TH>{tr("Estado")}</TH></tr></THead>
            <tbody>
              {users.map((u) => (
                <TR key={u.id}>
                  <TD><ScopedLink href={`/erp/setup/usuarios/${u.id}`} className="font-medium hover:underline">{u.name}</ScopedLink></TD>
                  <TD className="text-sm">{u.email}</TD>
                  <TD className="text-sm">{u.roles.join(", ") || "—"}</TD>
                  <TD>{u.active ? <Badge tone="ok">{tr("Activo")}</Badge> : <Badge>{tr("Inactivo")}</Badge>}</TD>
                </TR>
              ))}
              {!users.length && <EmptyRow colSpan={4}>{tr("Nadie tiene asignada esta ubicación. Se asigna en Usuarios.")}</EmptyRow>}
            </tbody>
          </Table>
        )}
        {tab === "traspasos" && <p className="rounded-2xl border border-dashed border-(--border-card) p-6 text-center text-sm text-(--ink-muted)">{tr("Traspasos entre ubicaciones (salientes, entrantes, por traspasar y completados) llegan con el módulo de traspasos.")}</p>}
        {tab === "archivos" && <p className="rounded-2xl border border-dashed border-(--border-card) p-6 text-center text-sm text-(--ink-muted)">{tr("Archivos de la ubicación (contratos, planos, fotos): próximamente.")}</p>}
      </section>

      {editing && <LocationDialog location={l} warehouse={warehouse} terms={terms} canEdit={canEdit} onClose={() => setEditing(false)} />}
    </div>
  );
}
