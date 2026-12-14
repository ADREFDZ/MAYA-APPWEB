"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Badge, Button, Checkbox, Dialog, Field, Input, MayaLogo, Select, Textarea, cn, useToast } from "@/components/ui";
import { setUrlParam } from "@/config/erp-screens";
import { addRack, saveLocation, setRackActive } from "./actions";
import { useTr } from "@/lib/i18n/client";
import { ERP_SALES } from "@/lib/i18n/phrases/erp-sales";

export type Location = {
  id: string;
  code: string;
  name: string;
  legal_name: string | null;
  kind: "centro_distribucion" | "showroom" | "bodega" | "consignacion";
  address_line1: string | null;
  address_line2: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
  country: string;
  phone: string | null;
  payment_terms_code: string | null;
  notes: string | null;
  email: string | null;
  website: string | null;
  latitude: number | null;
  longitude: number | null;
  billing_address_line1: string | null;
  billing_address_line2: string | null;
  billing_city_line: string | null;
  is_profit_center: boolean;
  is_active: boolean;
};
export type Warehouse = { id: string; branch_id: string | null; code: string; name: string; holds_stock: boolean; is_active: boolean };
export type Rack = { id: string; warehouse_id: string; code: string; name: string | null; kind: string; position: number; is_active: boolean };

export const KIND_LABEL: Record<Location["kind"], string> = {
  centro_distribucion: "Centro de distribución",
  showroom: "Showroom",
  bodega: "Bodega",
  consignacion: "Consignación",
};
export const RACK_KIND: Record<string, string> = { rack: "Rack", zona: "Zona", patio: "Patio", exhibicion: "Exhibición", cuarentena: "Cuarentena" };

/** Tarjetas como las de SPS (Setup → Locations): logo, razón social, nombre corto, tipo, dirección, teléfono y condición por defecto. */
export function LocationsView({
  locations,
  warehouses,
  racks,
  terms,
  unitsByWarehouse,
  canEdit,
  startNew,
}: {
  locations: Location[];
  warehouses: Warehouse[];
  racks: Rack[];
  terms: { code: string; name: string }[];
  unitsByWarehouse: Record<string, number>;
  canEdit: boolean;
  startNew: boolean;
}) {
  const tr = useTr(ERP_SALES);
  const [open, setOpen] = useState<"new" | null>(startNew ? "new" : null);
  const whOf = (l: Location) => warehouses.find((w) => w.branch_id === l.id);
  const termName = (c: string | null) => terms.find((t) => t.code === c)?.name ?? "—";

  return (
    <>
      <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
        {locations.map((l) => {
          const wh = whOf(l);
          return (
            <Link
              key={l.id}
              href={`/erp/setup/ubicaciones/${l.id}`}
              className={cn(
                "flex flex-col overflow-hidden rounded-2xl border border-(--border-card) bg-white text-left shadow-(--shadow-card) transition-transform hover:-translate-y-0.5",
                !l.is_active && "opacity-60",
              )}
            >
              <span className="flex h-32 items-center justify-center bg-(--surface-subtle)">
                <MayaLogo tone="dark" className="w-36" />
              </span>
              <span className="flex flex-1 flex-col gap-3 p-4 text-sm">
                <span>
                  <span className="block font-medium text-(--ink)">{l.legal_name || l.name} <span className="font-normal text-(--ink-muted)">({l.code})</span></span>
                  <span className="mt-1 grid grid-cols-[96px_1fr] gap-x-2 text-xs">
                    <span className="text-(--ink-muted)">{tr("Nombre corto")}</span><span>{l.name}</span>
                    <span className="text-(--ink-muted)">{tr("Tipo")}</span><span>{KIND_LABEL[l.kind]}</span>
                  </span>
                </span>
                <span className="text-xs leading-relaxed text-(--ink)">
                  {[l.address_line1, l.address_line2, [l.city, l.state, l.postal_code].filter(Boolean).join(" "), l.country].filter(Boolean).map((x) => <span key={x} className="block">{x}</span>)}
                  {l.phone && <span className="block"><span className="text-(--ink-muted)">{tr("Tel.")}</span> {l.phone}</span>}
                </span>
                <span className="mt-auto grid grid-cols-[96px_1fr] gap-x-2 border-t border-(--border-card) pt-3 text-xs">
                  <span className="text-(--ink-muted)">{tr("Condición")}</span><span>{termName(l.payment_terms_code)}</span>
                  <span className="text-(--ink-muted)">{tr("Inventario")}</span>
                  <span>{wh?.holds_stock ? `${unitsByWarehouse[wh.id] ?? 0} placas · ${racks.filter((r) => r.warehouse_id === wh.id && r.is_active).length} racks/zonas` : "Solo exhibe"}</span>
                </span>
                {!l.is_active && <Badge className="self-start">{tr("Inactiva")}</Badge>}
              </span>
            </Link>
          );
        })}
        {!locations.length && <p className="text-sm text-(--ink-muted)">{tr("Aún no hay ubicaciones.")}</p>}
      </div>
      {open === "new" && (
        <LocationDialog
          location={null}
          terms={terms}
          canEdit={canEdit}
          onClose={() => { setOpen(null); setUrlParam("nueva", null); }}
        />
      )}
    </>
  );
}

export function LocationDialog({ location, warehouse, terms, canEdit, onClose }: { location: Location | null; warehouse?: Warehouse; terms: { code: string; name: string }[]; canEdit: boolean; onClose: () => void }) {
  const tr = useTr(ERP_SALES);
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = useTransition();
  const [f, setF] = useState({
    code: location?.code ?? "",
    name: location?.name ?? "",
    legal_name: location?.legal_name ?? "",
    kind: location?.kind ?? "showroom",
    address_line1: location?.address_line1 ?? "",
    address_line2: location?.address_line2 ?? "",
    city: location?.city ?? "",
    state: location?.state ?? "",
    postal_code: location?.postal_code ?? "",
    country: location?.country ?? "México",
    phone: location?.phone ?? "",
    payment_terms_code: location?.payment_terms_code ?? "",
    notes: location?.notes ?? "",
    email: location?.email ?? "",
    website: location?.website ?? "",
    latitude: location?.latitude != null ? String(location.latitude) : "",
    longitude: location?.longitude != null ? String(location.longitude) : "",
    billing_address_line1: location?.billing_address_line1 ?? "",
    billing_address_line2: location?.billing_address_line2 ?? "",
    billing_city_line: location?.billing_city_line ?? "",
    is_profit_center: location?.is_profit_center ?? true,
    is_active: location?.is_active ?? true,
    holds_stock: warehouse?.holds_stock ?? true,
  });
  const set = (k: keyof typeof f, v: string | boolean) => setF((x) => ({ ...x, [k]: v }));
  const text = (k: keyof typeof f, label: string, cls?: string) => (
    <Field label={label} htmlFor={`l-${k}`} className={cls}>
      <Input id={`l-${k}`} value={String(f[k])} disabled={!canEdit} onChange={(e) => set(k, e.target.value)} />
    </Field>
  );

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      dismissible={false}
      title={location ? location.legal_name || location.name : tr("Nueva ubicación")}
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{canEdit ? tr("Cancelar") : tr("Cerrar")}</Button>
          {canEdit && (
            <Button
              disabled={pending}
              onClick={() =>
                start(async () => {
                  const r = await saveLocation(location?.id ?? null, f);
                  if (!r.ok) return void toast.error(r.error);
                  toast.ok(location ? tr("Ubicación guardada") : tr("Ubicación creada"));
                  onClose();
                  router.refresh();
                })
              }
            >
              {tr("Guardar")}
            </Button>
          )}
        </div>
      }
    >
      <div className="space-y-5">
        <div className="grid gap-3 sm:grid-cols-2">
          {text("legal_name", tr("Razón social"), "sm:col-span-2")}
          {text("name", "Nombre *")}
          <Field label={tr("Nombre corto (código) *")} htmlFor="l-code" hint={tr("Como en SPS: MSI, MSI-SURESTE")}>
            <Input id="l-code" value={f.code} disabled={!canEdit || !!location} onChange={(e) => set("code", e.target.value.toUpperCase())} />
          </Field>
          <Field label={tr("Tipo")} htmlFor="l-kind">
            <Select id="l-kind" value={f.kind} disabled={!canEdit} onChange={(e) => set("kind", e.target.value)}>
              {Object.entries(KIND_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Select>
          </Field>
          <Field label={tr("Condición de pago por defecto")} htmlFor="l-terms">
            <Select id="l-terms" value={f.payment_terms_code} disabled={!canEdit} onChange={(e) => set("payment_terms_code", e.target.value)}>
              <option value="">—</option>
              {terms.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}
            </Select>
          </Field>
          {text("address_line1", tr("Calle y número"), "sm:col-span-2")}
          {text("address_line2", "Colonia / referencia", "sm:col-span-2")}
          {text("city", "Ciudad")}
          {text("state", "Estado")}
          {text("postal_code", tr("Código postal"))}
          {text("country", tr("País"))}
          {text("phone", tr("Teléfono"))}
          {text("email", "Correo")}
          {text("website", "Sitio web")}
          {text("latitude", "Latitud")}
          {text("longitude", "Longitud")}
          <p className="pt-2 text-xs font-medium uppercase tracking-wider text-(--ink-muted) sm:col-span-2">{tr("Contacto de contabilidad")}</p>
          {text("billing_address_line1", tr("Calle y número"), "sm:col-span-2")}
          {text("billing_address_line2", "Colonia", "sm:col-span-2")}
          {text("billing_city_line", "Ciudad, estado y CP", "sm:col-span-2")}
          <Field label={tr("Notas")} htmlFor="l-notes" className="sm:col-span-2">
            <Textarea id="l-notes" value={f.notes} disabled={!canEdit} onChange={(e) => set("notes", e.target.value)} />
          </Field>
        </div>
        <div className="flex flex-wrap gap-6">
          <Checkbox label={tr("Es centro de utilidad")} checked={f.is_profit_center} disabled={!canEdit} onChange={(e) => set("is_profit_center", e.target.checked)} />
          <Checkbox label={tr("Es bodega (maneja inventario)")} checked={f.holds_stock} disabled={!canEdit} onChange={(e) => set("holds_stock", e.target.checked)} />
          <Checkbox label={tr("Activa")} checked={f.is_active} disabled={!canEdit} onChange={(e) => set("is_active", e.target.checked)} />
        </div>
      </div>
    </Dialog>
  );
}

/** Racks, zonas y patio de la bodega (Bins en SPS): dónde se acomoda cada placa. */
export function RacksEditor({ warehouse, racks, canEdit }: { warehouse: Warehouse; racks: Rack[]; canEdit: boolean }) {
  const tr = useTr(ERP_SALES);
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = useTransition();
  const [r, setR] = useState({ code: "", name: "", kind: "rack" });
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-medium text-(--ink)">{tr("Racks y zonas de la bodega")}</h3>
      <ul className="divide-y divide-(--border-card) rounded-2xl border border-(--border-card)">
        {racks.map((x) => (
          <li key={x.id} className={cn("flex items-center justify-between gap-2 px-3 py-2 text-sm", !x.is_active && "opacity-50")}>
            <span><span className="font-mono text-xs">{x.code}</span> · {RACK_KIND[x.kind] ?? x.kind}{x.name ? ` · ${x.name}` : ""}</span>
            {canEdit && (
              <Button size="sm" variant="ghost" disabled={pending} onClick={() => start(async () => { const res = await setRackActive(x.id, !x.is_active); if (!res.ok) return void toast.error(res.error); router.refresh(); })}>
                {x.is_active ? "Desactivar" : "Activar"}
              </Button>
            )}
          </li>
        ))}
        {!racks.length && <li className="px-3 py-2 text-xs text-(--ink-muted)">{tr("Sin racks ni zonas. Agrega el primero para acomodar placas.")}</li>}
      </ul>
      {canEdit && (
        <div className="flex flex-wrap items-end gap-2">
          <Field label={tr("Código")} htmlFor="r-code"><Input id="r-code" value={r.code} placeholder="R-01" onChange={(e) => setR({ ...r, code: e.target.value.toUpperCase() })} className="w-28" /></Field>
          <Field label={tr("Tipo")} htmlFor="r-kind">
            <Select id="r-kind" value={r.kind} onChange={(e) => setR({ ...r, kind: e.target.value })} className="w-36">
              {Object.entries(RACK_KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Select>
          </Field>
          <Field label={tr("Descripción")} htmlFor="r-name" className="min-w-0 flex-1"><Input id="r-name" value={r.name} onChange={(e) => setR({ ...r, name: e.target.value })} /></Field>
          <Button
            size="sm"
            disabled={pending || !r.code}
            onClick={() => start(async () => { const res = await addRack(warehouse.id, r); if (!res.ok) return void toast.error(res.error); setR({ code: "", name: "", kind: "rack" }); router.refresh(); })}
          >
            {tr("Agregar")}
          </Button>
        </div>
      )}
    </section>
  );
}
