"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import {
  Avatar,
  Button,
  Checkbox,
  DataTable,
  Drawer,
  EmptyState,
  Field,
  FilterSelect,
  Input,
  MenuItem,
  MoreMenu,
  PageHeader,
  SearchInput,
  Select,
  Textarea,
  ViewTabs,
  cn,
  useListView,
  useToast,
  viewFromParams,
  type DataColumn,
  type FacetOption,
  type ListView,
} from "@/components/ui";
import { Icon } from "@/components/layout/icons";
import { realtimeClient, useRealtime } from "@/lib/realtime";
import { listSupplierTerms, saveSupplier } from "../actions";
import { SUPPLIER_KIND_LABEL, SUPPLIER_SELECT, type SupplierRow } from "../shared";
import { useTr } from "@/lib/i18n/client";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";

type Form = {
  legal_name: string; trade_name: string; kind: "empresa" | "persona"; rfc: string; country: string; preferred_currency: string;
  email: string; phone_e164: string; website: string; supplier_kind: string; supplier_terms_text: string; supplier_terms_code: string; lead_time_days: string; notes: string; is_active: boolean;
};
const EMPTY: Form = { legal_name: "", trade_name: "", kind: "empresa", rfc: "", country: "MX", preferred_currency: "USD", email: "", phone_e164: "", website: "", supplier_kind: "mercancia", supplier_terms_text: "", supplier_terms_code: "", lead_time_days: "", notes: "", is_active: true };
const toForm = (r: SupplierRow): Form => ({
  legal_name: r.legal_name, trade_name: r.trade_name ?? "", kind: r.kind, rfc: r.rfc ?? "", country: r.country, preferred_currency: r.preferred_currency,
  email: r.email ?? "", phone_e164: r.phone_e164 ?? "", website: r.website ?? "", supplier_kind: r.supplier_kind ?? "", supplier_terms_text: r.supplier_terms_text ?? "", supplier_terms_code: r.supplier_terms_code ?? "",
  lead_time_days: r.lead_time_days?.toString() ?? "", notes: r.notes ?? "", is_active: r.is_active,
});

/** 50 por página, como Clientes y Productos. */
const PAGE = 50;
type View = "todos" | "mercancia" | "servicios" | "inactivos";
/** Lo que tiene abierto cada proveedor: OC sin cerrar y embarques sin recibir. */
export type SupplierOpen = Record<string, { pos: number; transit: number }>;
const supplierName = (r: Pick<SupplierRow, "legal_name" | "trade_name">) => r.trade_name || r.legal_name;

/**
 * Proveedores con el molde «Lista» (ADR-106): pestañas por tipo e inactivos, buscador, filtros de país y moneda y
 * 6 columnas (proveedor, tipo, país, condiciones con su moneda, tiempo de entrega y compras abiertas). Cada renglón
 * abre la ficha; el alta es en un panel lateral. Tiempo real fila por fila (canal de Compras).
 */
export function SuppliersView({ initialRows, open, params, canEdit }: { initialRows: SupplierRow[]; open: SupplierOpen; params: { tipo?: string }; canEdit: boolean }) {
  const tr = useTr(ERP_PURCHASES);
  const toast = useToast();
  const [rows, setRows] = useState(initialRows);
  const [q, setQ] = useState("");
  const [country, setCountry] = useState("");
  const [currency, setCurrency] = useState("");
  const [page, setPage] = useState(0);
  const [creating, setCreating] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  const top = useRef<HTMLDivElement>(null);

  const upsert = (row: SupplierRow) => {
    setRows((list) => {
      const i = list.findIndex((r) => r.id === row.id);
      const next = i < 0 ? [...list, row] : list.map((r) => (r.id === row.id ? row : r));
      return next.sort((a, b) => a.legal_name.localeCompare(b.legal_name, "es"));
    });
    setFlash(row.id);
  };

  // Tiempo real: solo la cuenta-proveedor que cambió.
  useRealtime<Record<string, unknown>>(
    ["erp:purchasing:all"],
    async ({ table, record }) => {
      if (table !== "accounts" || !record?.id) return;
      const { data } = await realtimeClient().from("accounts").select(SUPPLIER_SELECT).eq("id", record.id as string).eq("is_supplier", true).maybeSingle();
      if (data) upsert(data as unknown as SupplierRow);
      else setRows((l) => l.filter((r) => r.id !== record.id));
    },
    {
      onResync: async () => {
        const { data } = await realtimeClient().from("accounts").select(SUPPLIER_SELECT).eq("is_supplier", true).order("legal_name").limit(2000);
        if (data) setRows(data as unknown as SupplierRow[]);
      },
    },
  );

  const views: ListView<View, SupplierRow>[] = [
    { value: "todos", label: tr("Todos"), test: (r) => r.is_active },
    { value: "mercancia", label: tr("De inventario"), params: { tipo: "mercancia" }, test: (r) => r.is_active && r.supplier_kind === "mercancia" },
    { value: "servicios", label: tr("De gastos"), params: { tipo: "servicios" }, test: (r) => r.is_active && r.supplier_kind === "servicios" },
    { value: "inactivos", label: tr("Inactivos"), params: { tipo: "inactivos" }, test: (r) => !r.is_active },
  ];
  const { view, setView, counts, inView } = useListView(views, viewFromParams(views, params), rows);

  const visible = useMemo(() => {
    const t = q.trim().toLowerCase();
    return rows.filter((r) => {
      if (!inView(r)) return false;
      if (country && r.country !== country) return false;
      if (currency && r.preferred_currency !== currency) return false;
      return !t || [r.legal_name, r.trade_name, r.code, r.rfc, r.email].some((v) => v?.toLowerCase().includes(t));
    });
  }, [rows, q, inView, country, currency]);
  useEffect(() => setPage(0), [q, country, currency, view]);
  const pages = Math.max(1, Math.ceil(visible.length / PAGE));
  const current = Math.min(page, pages - 1);
  const shown = visible.slice(current * PAGE, current * PAGE + PAGE);
  const goPage = (n: number) => { setPage(n); top.current?.scrollIntoView({ block: "start", behavior: "smooth" }); };

  const options = (get: (r: SupplierRow) => string | null): FacetOption[] => {
    const m = new Map<string, number>();
    for (const r of rows) {
      const v = get(r);
      if (inView(r) && v) m.set(v, (m.get(v) ?? 0) + 1);
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([v, n]) => ({ value: v, label: v, count: n }));
  };
  const anyFilter = !!(q.trim() || country || currency);
  const clearAll = () => { setQ(""); setCountry(""); setCurrency(""); };

  const kindText = (r: SupplierRow) => (r.supplier_kind === "mercancia" ? tr("De inventario") : r.supplier_kind === "servicios" ? tr("De gastos") : tr("Sin tipo"));
  const openText = (r: SupplierRow) => {
    const o = open[r.id];
    if (!o || (!o.pos && !o.transit)) return null;
    return [o.pos ? (o.pos === 1 ? tr("1 OC") : tr("{n} OC", { n: o.pos })) : null, o.transit ? tr("{n} en camino", { n: o.transit }) : null].filter(Boolean).join(" · ");
  };
  const leadText = (r: SupplierRow) => (r.lead_time_days != null ? tr("{lead_time_days} días", { lead_time_days: r.lead_time_days }) : null);

  const columns: DataColumn<SupplierRow>[] = [
    {
      key: "proveedor",
      header: tr("Proveedor"),
      card: "title",
      className: "min-w-64",
      cell: (r) => (
        <span className="flex min-w-0 items-center gap-3">
          <Avatar name={supplierName(r)} size={36} className="max-md:hidden" />
          <span className="block min-w-0">
            <span className="block font-medium text-(--ink)">{supplierName(r)}</span>
            <span className="block font-mono text-xs text-(--ink-muted) max-md:hidden">{r.code}</span>
          </span>
        </span>
      ),
    },
    { key: "m-sub", header: "", className: "hidden", card: "sub", cell: (r) => [kindText(r), r.country, r.preferred_currency].join(" · ") },
    { key: "m-terms", header: "", className: "hidden", card: "sub", cell: (r) => r.supplier_terms_text ?? tr("Sin condiciones") },
    { key: "tipo", header: tr("Tipo"), className: "whitespace-nowrap text-(--ink-muted)", cell: kindText },
    { key: "pais", header: tr("País"), cell: (r) => <span className="rounded-md bg-(--surface-subtle) px-1.5 py-0.5 font-mono text-xs">{r.country}</span> },
    {
      key: "condiciones",
      header: tr("Condiciones de pago"),
      className: "min-w-48",
      cell: (r) => (
        <span className="block">
          {r.supplier_terms_text ?? <span className="text-(--ink-muted)">—</span>}
          <span className="block text-xs text-(--ink-muted)">{r.preferred_currency}</span>
        </span>
      ),
    },
    { key: "entrega", header: tr("Entrega"), className: "whitespace-nowrap text-(--ink-muted)", cell: (r) => leadText(r) ?? "—" },
    { key: "abiertas", header: tr("Compras abiertas"), card: "status", className: "whitespace-nowrap", cell: (r) => openText(r) ?? <span className="text-(--ink-muted) max-md:hidden">—</span> },
  ];

  const exportCsv = () => {
    const head = [tr("Código"), tr("Proveedor"), tr("Razón social"), tr("Tipo"), tr("País"), tr("Moneda"), "RFC", tr("Condiciones de pago"), tr("Tiempo de entrega"), tr("Correo"), tr("Teléfono"), tr("Estado")];
    const body = visible.map((r) => [r.code, supplierName(r), r.legal_name, kindText(r), r.country, r.preferred_currency, r.rfc ?? "", r.supplier_terms_text ?? "", leadText(r) ?? "", r.email ?? "", r.phone_e164 ?? "", r.is_active ? tr("Activo") : tr("Inactivo")]);
    const csv = [head, ...body].map((x) => x.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `proveedores-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div ref={top} className="scroll-mt-6 space-y-4">
      <PageHeader
        title={tr("Proveedores")}
        count={counts[view]}
        lead={tr("Quién nos vende material y servicios, con sus condiciones y lo que viene en camino.")}
        actions={
          <>
            <MoreMenu label={tr("Más acciones de proveedores")}>
              {(close) => (
                <>
                  <div className="sm:hidden"><MenuItem onClick={() => { close(); exportCsv(); }} disabled={!visible.length}>{tr("Exportar a Excel")}</MenuItem></div>
                  <MenuItem onClick={() => { close(); window.print(); }}>{tr("Imprimir la lista")}</MenuItem>
                </>
              )}
            </MoreMenu>
            <Button variant="secondary" className="max-sm:hidden" onClick={exportCsv} disabled={!visible.length}>{tr("Exportar a Excel")}</Button>
            {canEdit && <Button onClick={() => setCreating(true)}><Icon name="plus" className="size-4" />{tr("Nuevo proveedor")}</Button>}
          </>
        }
      />

      <ViewTabs views={views} value={view} onChange={setView} counts={counts} label={tr("Vista de proveedores")} className="print:hidden" />

      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <div className="w-full sm:w-80">
          <SearchInput value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("Nombre, código, RFC o correo…")} aria-label={tr("Buscar proveedores")} />
        </div>
        <FilterSelect label={tr("País")} value={country} options={options((r) => r.country)} onChange={setCountry} />
        <FilterSelect label={tr("Moneda")} value={currency} options={options((r) => r.preferred_currency)} onChange={setCurrency} />
        {anyFilter && <Button variant="ghost" size="sm" onClick={clearAll}>{tr("Limpiar filtros")}</Button>}
      </div>

      <DataTable
        rows={shown}
        columns={columns}
        rowKey={(r) => r.id}
        href={(r) => `/erp/purchases/proveedores/${r.id}`}
        rowClassName={(r) => cn(flash === r.id && "maya-row-flash", !r.is_active && "opacity-60")}
        empty={
          rows.length ? (
            <EmptyState variant="search" compact title={tr("Ningún proveedor coincide con la búsqueda")} action={anyFilter ? <Button variant="secondary" size="sm" onClick={clearAll}>{tr("Limpiar filtros")}</Button> : undefined} />
          ) : (
            <EmptyState title={tr("Aún no hay proveedores")} description={canEdit ? tr("Da de alta el primero con «Nuevo proveedor».") : undefined} />
          )
        }
        footer={
          <span className="flex flex-wrap items-center gap-3 print:hidden">
            <span className="tabular-nums">{tr("{from} – {to} de {n}", { from: current * PAGE + 1, to: Math.min((current + 1) * PAGE, visible.length), n: visible.length })}</span>
            {pages > 1 && (
              <span className="ml-auto flex items-center gap-2">
                <Button variant="secondary" size="sm" disabled={current === 0} onClick={() => goPage(current - 1)}>{tr("Anterior")}</Button>
                <Button variant="secondary" size="sm" disabled={current >= pages - 1} onClick={() => goPage(current + 1)}>{tr("Siguiente")}</Button>
              </span>
            )}
          </span>
        }
      />

      {creating && (
        <SupplierDrawer
          row={null}
          defaultKind={view === "servicios" ? "servicios" : "mercancia"}
          onClose={() => setCreating(false)}
          onSaved={async (id) => {
            toast.ok(tr("Proveedor dado de alta"));
            setCreating(false);
            // Se ve al momento en la lista (además del aviso en tiempo real para las demás personas).
            const { data } = await realtimeClient().from("accounts").select(SUPPLIER_SELECT).eq("id", id).maybeSingle();
            if (data) upsert(data as unknown as SupplierRow);
          }}
        />
      )}
    </div>
  );
}

export function SupplierDrawer({ row, defaultKind, onClose, onSaved }: { row: SupplierRow | null; defaultKind: string; onClose: () => void; onSaved: (id: string) => void }) {
  const tr = useTr(ERP_PURCHASES);
  const toast = useToast();
  const [pending, start] = useTransition();
  const [v, setV] = useState<Form>(row ? toForm(row) : { ...EMPTY, supplier_kind: defaultKind });
  const f = (k: keyof Form) => ({ value: v[k] as string, onChange: (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value })) });
  // Condiciones del catálogo (ADR-121): con ellas «Programar pagos» propone el anticipo y el saldo.
  const [terms, setTerms] = useState<Awaited<ReturnType<typeof listSupplierTerms>>>([]);
  useEffect(() => {
    let alive = true;
    listSupplierTerms().then((t) => alive && setTerms(t)).catch(() => {});
    return () => { alive = false; };
  }, []);
  const termHint = (t: (typeof terms)[number]) =>
    [t.advance_pct ? tr("{p}% anticipo", { p: t.advance_pct }) : null, t.days ? tr("{n} días", { n: t.days }) : null].filter(Boolean).join(" · ");
  const pickTerm = (code: string) => {
    const t = terms.find((x) => x.code === code);
    setV((x) => ({ ...x, supplier_terms_code: code, supplier_terms_text: x.supplier_terms_text.trim() || !t ? x.supplier_terms_text : t.name }));
  };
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
      title={row ? tr("Editar proveedor") : tr("Nuevo proveedor")}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{tr("Cancelar")}</Button>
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
        <Field label={tr("Condiciones de pago (catálogo)")} htmlFor="sp-terms-code" className="sm:col-span-2" hint={tr("Con el % de anticipo y los días de crédito se proponen sus pagos programados. ¿Falta una? Agrégala en Administración → Catálogos → Condiciones de pago.")}>
          <Select id="sp-terms-code" value={v.supplier_terms_code} onChange={(e) => pickTerm(e.target.value)}>
            <option value="">{tr("Sin elegir")}</option>
            {terms.map((t) => <option key={t.code} value={t.code}>{t.name}{termHint(t) ? ` (${termHint(t)})` : ""}</option>)}
            {v.supplier_terms_code && !terms.some((t) => t.code === v.supplier_terms_code) && <option value={v.supplier_terms_code}>{v.supplier_terms_code}</option>}
          </Select>
        </Field>
        <Field label={tr("Condiciones de pago (detalle)")} htmlFor="sp-terms" className="sm:col-span-2" hint={tr("Como las da el proveedor, p. ej. «70% anticipo - 30% contra aviso de embarque». Se copian a cada OC.")}>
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
