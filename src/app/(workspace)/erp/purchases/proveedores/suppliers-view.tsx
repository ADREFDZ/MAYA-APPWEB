"use client";

import { useMemo, useState, useTransition } from "react";
import { Badge, Button, Checkbox, Drawer, EmptyRow, Field, Input, SearchInput, Select, Table, TD, TH, THead, TR, Textarea, ViewTabs, cn, useListView, useToast, viewFromParams, type ListView } from "@/components/ui";
import { realtimeClient, useRealtime } from "@/lib/realtime";
import { saveSupplier } from "../actions";
import { SUPPLIER_KIND_LABEL, SUPPLIER_SELECT, type SupplierRow } from "../shared";
import { useTrLoose } from "@/lib/i18n/client";
import { ERP_LABELS } from "@/lib/i18n/phrases/erp-labels";
import { useTr } from "@/lib/i18n/client";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";

type Form = {
  legal_name: string; trade_name: string; kind: "empresa" | "persona"; rfc: string; country: string; preferred_currency: string;
  email: string; phone_e164: string; website: string; supplier_kind: string; supplier_terms_text: string; lead_time_days: string; notes: string; is_active: boolean;
};
const EMPTY: Form = { legal_name: "", trade_name: "", kind: "empresa", rfc: "", country: "MX", preferred_currency: "USD", email: "", phone_e164: "", website: "", supplier_kind: "mercancia", supplier_terms_text: "", lead_time_days: "", notes: "", is_active: true };
const toForm = (r: SupplierRow): Form => ({
  legal_name: r.legal_name, trade_name: r.trade_name ?? "", kind: r.kind, rfc: r.rfc ?? "", country: r.country, preferred_currency: r.preferred_currency,
  email: r.email ?? "", phone_e164: r.phone_e164 ?? "", website: r.website ?? "", supplier_kind: r.supplier_kind ?? "", supplier_terms_text: r.supplier_terms_text ?? "",
  lead_time_days: r.lead_time_days?.toString() ?? "", notes: r.notes ?? "", is_active: r.is_active,
});

/** Lista de proveedores (Inventory Suppliers / Vendors). Compras los da de alta y edita en un panel lateral. */
export function SuppliersView({ initialRows, params, canEdit }: { initialRows: SupplierRow[]; params: { tipo?: string }; canEdit: boolean }) {
  const tr = useTr(ERP_PURCHASES);
  const tl = useTrLoose(ERP_LABELS);
  const toast = useToast();
  const [rows, setRows] = useState(initialRows);
  const [q, setQ] = useState("");
  const [inactive, setInactive] = useState(false);
  const [editing, setEditing] = useState<SupplierRow | "new" | null>(null);
  const [flash, setFlash] = useState<Set<string>>(new Set());

  const upsert = (row: SupplierRow) => {
    setRows((list) => {
      const i = list.findIndex((r) => r.id === row.id);
      const next = i < 0 ? [...list, row] : list.map((r) => (r.id === row.id ? row : r));
      return next.sort((a, b) => a.legal_name.localeCompare(b.legal_name, "es"));
    });
    setFlash((s) => new Set([...s, row.id]));
  };

  // Tiempo real: solo la cuenta-proveedor que cambió.
  useRealtime<Record<string, unknown>>(
    ["erp:purchasing:all"],
    async ({ table, record }) => {
      if (table !== "accounts" || !record?.id) return;
      const { data } = await realtimeClient().from("accounts").select(SUPPLIER_SELECT).eq("id", record.id as string).maybeSingle();
      if (data) upsert(data as unknown as SupplierRow);
    },
    {
      onResync: async () => {
        const { data } = await realtimeClient().from("accounts").select(SUPPLIER_SELECT).eq("is_supplier", true).order("legal_name").limit(2000);
        if (data) setRows(data as unknown as SupplierRow[]);
      },
    },
  );

  const views: ListView<"todos" | "mercancia" | "servicios", SupplierRow>[] = [
    { value: "todos", label: tr("Todos") },
    { value: "mercancia", label: tr("De inventario"), params: { tipo: "mercancia" }, test: (r) => r.supplier_kind === "mercancia" },
    { value: "servicios", label: tr("De gastos"), params: { tipo: "servicios" }, test: (r) => r.supplier_kind === "servicios" },
  ];
  const { view, setView, counts, inView } = useListView(views, viewFromParams(views, params), rows);

  const visible = useMemo(() => {
    const t = q.trim().toLowerCase();
    return rows.filter((r) => {
      if (!inView(r)) return false;
      if (!inactive && !r.is_active) return false;
      return !t || [r.legal_name, r.trade_name, r.code, r.rfc, r.email, r.country].some((v) => v?.toLowerCase().includes(t));
    });
  }, [rows, q, inView, inactive]);

  return (
    <div className="space-y-4">
      <ViewTabs views={views} value={view} onChange={setView} counts={counts} label={tr("Vista de proveedores")} />
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-64 flex-1"><SearchInput value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("Buscar por nombre, código, RFC o país…")} aria-label={tr("Buscar proveedores")} /></div>
        <Checkbox label={tr("Ver inactivos")} checked={inactive} onChange={(e) => setInactive(e.target.checked)} />
        {canEdit && <Button size="sm" onClick={() => setEditing("new")}>{tr("Nuevo proveedor")}</Button>}
      </div>
      <Table>
        <THead>
          <tr>
            <TH>{tr("Proveedor")}</TH>
            <TH>{tr("Tipo")}</TH>
            <TH>{tr("País")}</TH>
            <TH>{tr("Moneda")}</TH>
            <TH>{tr("Condiciones de pago")}</TH>
            <TH className="text-right">{tr("Tiempo de entrega")}</TH>
            <TH>{tr("Contacto")}</TH>
            <TH>{tr("Estado")}</TH>
          </tr>
        </THead>
        <tbody>
          {visible.map((r) => (
            <TR key={r.id} className={cn("align-top", flash.has(r.id) && "maya-row-flash", canEdit && "cursor-pointer")} onClick={canEdit ? () => setEditing(r) : undefined} onAnimationEnd={() => setFlash((s) => { const n = new Set(s); n.delete(r.id); return n; })}>
              <TD className="max-w-72 text-xs">
                <span className="font-medium text-(--ink)">{r.trade_name || r.legal_name}</span>
                <span className="block text-(--ink-muted)">{r.trade_name ? `${r.legal_name} · ` : ""}{r.code}</span>
              </TD>
              <TD className="text-xs">{r.supplier_kind ? tl(SUPPLIER_KIND_LABEL[r.supplier_kind]) : "—"}{r.is_customer && <span className="block text-(--ink-muted)">{tr("También es cliente")}</span>}</TD>
              <TD className="text-xs">{r.country}</TD>
              <TD className="text-xs">{r.preferred_currency}</TD>
              <TD className="max-w-56 text-xs">{r.supplier_terms_text ?? "—"}</TD>
              <TD className="text-right text-xs tabular-nums">{r.lead_time_days != null ? tr("{lead_time_days} días", { lead_time_days: r.lead_time_days }) : "—"}</TD>
              <TD className="text-xs">{r.email ?? ""}{r.phone_e164 && <span className="block text-(--ink-muted)">{r.phone_e164}</span>}</TD>
              <TD>{r.is_active ? <Badge tone="ok">{tr("Activo")}</Badge> : <Badge>{tr("Inactivo")}</Badge>}</TD>
            </TR>
          ))}
          {!visible.length && <EmptyRow colSpan={8}>{rows.length ? tr("Nada coincide con el filtro.") : tr("Aún no hay proveedores.")}</EmptyRow>}
        </tbody>
      </Table>

      {editing && (
        <SupplierDrawer
          row={editing === "new" ? null : editing}
          defaultKind={view === "servicios" ? "servicios" : "mercancia"}
          onClose={() => setEditing(null)}
          onSaved={async (id) => {
            toast.ok(editing === "new" ? tr("Proveedor dado de alta") : "Proveedor guardado");
            setEditing(null);
            // Se ve al momento en la lista (además del aviso en tiempo real para las demás personas).
            const { data } = await realtimeClient().from("accounts").select(SUPPLIER_SELECT).eq("id", id).maybeSingle();
            if (data) upsert(data as unknown as SupplierRow);
          }}
        />
      )}
    </div>
  );
}

function SupplierDrawer({ row, defaultKind, onClose, onSaved }: { row: SupplierRow | null; defaultKind: string; onClose: () => void; onSaved: (id: string) => void }) {
  const tr = useTr(ERP_PURCHASES);
  const toast = useToast();
  const [pending, start] = useTransition();
  const [v, setV] = useState<Form>(row ? toForm(row) : { ...EMPTY, supplier_kind: defaultKind });
  const f = (k: keyof Form) => ({ value: v[k] as string, onChange: (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value })) });
  const save = () =>
    start(async () => {
      const r = await saveSupplier(row?.id ?? null, { ...v, country: v.country.toUpperCase() });
      if (!r.ok) return void toast.error(r.error);
      onSaved(r.data!.id);
    });
  return (
    <Drawer flush
      open
      onClose={onClose}
      title={row ? row.trade_name || row.legal_name : "Nuevo proveedor"}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{tr("Regresar")}</Button>
          <Button disabled={pending || v.legal_name.trim().length < 2} onClick={save}>{tr("Guardar")}</Button>
        </div>
      }
    >
      <div className="grid gap-3 px-6 py-5 sm:grid-cols-2">
        <Field label={tr("Nombre o razón social *")} htmlFor="sp-name" className="sm:col-span-2"><Input id="sp-name" maxLength={200} {...f("legal_name")} /></Field>
        <Field label={tr("Nombre comercial")} htmlFor="sp-trade" className="sm:col-span-2"><Input id="sp-trade" maxLength={200} {...f("trade_name")} /></Field>
        <Field label={tr("Tipo de proveedor *")} htmlFor="sp-kind" hint={tr("Mercancía: sus compras entran al inventario. Servicios: fletes, aduana y gastos.")}>
          <Select id="sp-kind" {...f("supplier_kind")}>
            <option value="mercancia">{SUPPLIER_KIND_LABEL.mercancia}</option>
            <option value="servicios">{SUPPLIER_KIND_LABEL.servicios}</option>
          </Select>
        </Field>
        <Field label={tr("Persona")} htmlFor="sp-person">
          <Select id="sp-person" {...f("kind")}><option value="empresa">{tr("Empresa")}</option><option value="persona">{tr("Persona física")}</option></Select>
        </Field>
        <Field label={tr("País (clave)")} htmlFor="sp-country" hint={tr("MX, IT, BR, ES, TR…")}><Input id="sp-country" maxLength={2} onFocus={(e) => e.currentTarget.select()} {...f("country")} /></Field>
        <Field label={tr("Moneda habitual")} htmlFor="sp-cur">
          <Select id="sp-cur" {...f("preferred_currency")}><option>{tr("USD")}</option><option>{tr("EUR")}</option><option>{tr("MXN")}</option></Select>
        </Field>
        <Field label={tr("RFC (si es mexicano)")} htmlFor="sp-rfc"><Input id="sp-rfc" maxLength={20} {...f("rfc")} /></Field>
        <Field label={tr("Tiempo de entrega (días)")} htmlFor="sp-lead"><Input id="sp-lead" inputMode="numeric" {...f("lead_time_days")} /></Field>
        <Field label={tr("Condiciones de pago")} htmlFor="sp-terms" className="sm:col-span-2" hint={tr("Como las da el proveedor, p. ej. «70% anticipo - 30% contra aviso de embarque». Se copian a cada OC.")}>
          <Input id="sp-terms" maxLength={200} {...f("supplier_terms_text")} />
        </Field>
        <Field label={tr("Correo")} htmlFor="sp-email"><Input id="sp-email" type="email" {...f("email")} /></Field>
        <Field label={tr("Teléfono")} htmlFor="sp-phone" hint={tr("Formato internacional, p. ej. +39…")}><Input id="sp-phone" {...f("phone_e164")} /></Field>
        <Field label={tr("Sitio web")} htmlFor="sp-web" className="sm:col-span-2"><Input id="sp-web" maxLength={200} {...f("website")} /></Field>
        <Field label={tr("Notas")} htmlFor="sp-notes" className="sm:col-span-2"><Textarea id="sp-notes" rows={3} maxLength={4000} {...f("notes")} /></Field>
        <div className="sm:col-span-2"><Checkbox label={tr("Activo")} checked={v.is_active} onChange={(e) => setV((x) => ({ ...x, is_active: e.target.checked }))} /></div>
      </div>
    </Drawer>
  );
}
