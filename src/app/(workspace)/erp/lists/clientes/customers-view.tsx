"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Avatar,
  Badge,
  Button,
  ButtonLink,
  DataTable,
  Drawer,
  EmptyState,
  FilterSelect,
  MenuItem,
  MoreMenu,
  PageHeader,
  SearchInput,
  ViewTabs,
  cn,
  filterPillClasses,
  useListView,
  type DataColumn,
  type FacetOption,
  type ListView,
} from "@/components/ui";
import { Icon } from "@/components/layout/icons";
import { usePathname } from "next/navigation";
import { scopeHref } from "@/lib/space-routes";
import { realtimeClient, useRealtime } from "@/lib/realtime";
import { CUSTOMER_LIST_SELECT, customerName, missingFiscal, pickAddress, type CustomerListRow } from "./shared";
import { useTr } from "@/lib/i18n/client";
import { ERP_LISTS } from "@/lib/i18n/phrases/erp-lists";

/** 50 por página, como Productos y SPS. */
const PAGE = 50;
const norm = (s: string | null | undefined) => (s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
type View = "activos" | "mios" | "inactivos";
type Missing = "" | "fiscales" | "contacto" | "direccion";
type Role = "" | "cliente" | "especificador" | "proveedor";
type Filters = { type: string; seller: string; branch: string; missing: Missing; role: Role };
const NO_FILTERS: Filters = { type: "", seller: "", branch: "", missing: "", role: "" };
const hasRole = (r: CustomerListRow, role: Exclude<Role, "">) => (role === "cliente" ? r.is_customer : role === "especificador" ? r.is_specifier : r.is_supplier);

const activeContact = (r: CustomerListRow) => (r.contacts ?? []).find((c) => c.is_primary && c.is_active) ?? (r.contacts ?? []).find((c) => c.is_active);
const mainAddress = (r: CustomerListRow) => pickAddress(r.addresses, "fiscal") ?? pickAddress(r.addresses, "entrega");
const cityOf = (r: CustomerListRow) => {
  const a = mainAddress(r);
  return a ? [a.city, a.state].filter(Boolean).join(", ") : "";
};

/**
 * Clientes con el molde «Lista» (ADR-105). En el CRM (mode «cuentas», ADR-111) es la misma lista con todas las cuentas
 * (clientes, especificadores y proveedores), un filtro de rol y la columna Rol en lugar de Condiciones: pestañas Activos / Míos / Inactivos, buscador (nombre, número, contacto,
 * RFC, teléfono, correo o dirección), filtros en píldora y 6 columnas; en celular, tarjetas. Tiempo real fila por fila.
 */
export function CustomersView({
  initialRows,
  people,
  terms,
  userId,
  topic,
  canCreate,
  initialMissing = "",
  loadError,
  mode = "clientes",
}: {
  initialRows: CustomerListRow[];
  people: Record<string, string>;
  terms: Record<string, string>;
  userId: string;
  topic: string;
  canCreate: boolean;
  /** Llega del Resumen de Catálogos (?falta=fiscales). */
  initialMissing?: Missing;
  loadError?: boolean;
  /** «cuentas»: la lista del CRM con todas las cuentas, no solo clientes. */
  mode?: "clientes" | "cuentas";
}) {
  const tr = useTr(ERP_LISTS);
  const pathname = usePathname();
  const accounts = mode === "cuentas";
  const [rows, setRows] = useState(initialRows);
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState<Filters>({ ...NO_FILTERS, missing: initialMissing });
  const [page, setPage] = useState(0);
  const [panel, setPanel] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  const top = useRef<HTMLDivElement>(null);

  // Tiempo real fila por fila (ADR-026).
  useRealtime<Record<string, unknown>>(
    [topic],
    async ({ record }) => {
      if (!record?.id) return;
      const { data } = await realtimeClient().from("accounts").select(CUSTOMER_LIST_SELECT).eq("id", record.id as string).maybeSingle();
      if (!data) return void setRows((l) => l.filter((r) => r.id !== record.id));
      const row = data as unknown as CustomerListRow;
      if (!accounts && !row.is_customer) return void setRows((l) => l.filter((r) => r.id !== row.id));
      setRows((list) => {
        const i = list.findIndex((r) => r.id === row.id);
        if (i < 0) return [...list, row].sort((a, b) => a.legal_name.localeCompare(b.legal_name, "es"));
        const next = [...list];
        next[i] = row;
        return next;
      });
      setFlash(row.id);
    },
    {
      onResync: async () => {
        const base = realtimeClient().from("accounts").select(CUSTOMER_LIST_SELECT);
        const { data } = await (accounts ? base : base.eq("is_customer", true)).order("legal_name").limit(5000);
        if (data) setRows(data as unknown as CustomerListRow[]);
      },
    },
  );

  const mine = (r: CustomerListRow) => r.owner_id === userId || r.secondary_owner_id === userId;
  const views: ListView<View, CustomerListRow>[] = [
    { value: "activos", label: accounts ? tr("Activas") : tr("Activos"), test: (r) => r.is_active },
    { value: "mios", label: accounts ? tr("Mías") : tr("Míos"), params: { vista: "mios" }, test: (r) => r.is_active && mine(r) },
    { value: "inactivos", label: accounts ? tr("Archivadas") : tr("Inactivos"), params: { vista: "inactivos" }, test: (r) => !r.is_active },
  ];
  const { view, setView, counts, inView } = useListView(views, "activos", rows);

  const seller = (r: CustomerListRow) => (r.owner_id ? (r.owner_id === userId ? tr("Tú") : (people[r.owner_id] ?? null)) : null);
  const facet = (r: CustomerListRow, k: Exclude<keyof Filters, "missing">) => (k === "type" ? r.account_types?.name : k === "seller" ? seller(r) : r.branches?.code) ?? null;
  const lacks = (r: CustomerListRow, m: Exclude<Missing, "">) => (m === "fiscales" ? missingFiscal(r) : m === "contacto" ? !activeContact(r) && !r.phone_e164 && !r.mobile && !r.email : !mainAddress(r));

  const visible = useMemo(() => {
    const q = norm(query.trim());
    const qd = q.replace(/\D/g, "");
    return rows.filter((r) => {
      if (!inView(r)) return false;
      for (const k of ["type", "seller", "branch"] as const) if (filters[k] && facet(r, k) !== filters[k]) return false;
      if (filters.missing && !lacks(r, filters.missing)) return false;
      if (filters.role && !hasRole(r, filters.role)) return false;
      if (!q) return true;
      const contacts = (r.contacts ?? []).map((c) => `${c.first_name} ${c.last_name ?? ""}`).join(" ");
      const addr = (r.addresses ?? []).map((a) => [a.street, a.neighborhood, a.city, a.state, a.postal_code].join(" ")).join(" ");
      if ([r.legal_name, r.trade_name, r.code, String(r.customer_number ?? ""), r.rfc, r.email, contacts, addr].some((v) => norm(v).includes(q))) return true;
      return qd.length >= 4 && [r.phone_e164, r.mobile].some((v) => (v ?? "").replace(/\D/g, "").includes(qd));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- facet/lacks dependen de people y userId, que no cambian
  }, [rows, inView, filters, query]);
  useEffect(() => setPage(0), [query, filters, view]);
  const pages = Math.max(1, Math.ceil(visible.length / PAGE));
  const current = Math.min(page, pages - 1);
  const shown = visible.slice(current * PAGE, current * PAGE + PAGE);
  const goPage = (n: number) => { setPage(n); top.current?.scrollIntoView({ block: "start", behavior: "smooth" }); };

  const options = (k: Exclude<keyof Filters, "missing">): FacetOption[] => {
    const m = new Map<string, number>();
    for (const r of rows) {
      const v = facet(r, k);
      if (inView(r) && v) m.set(v, (m.get(v) ?? 0) + 1);
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], "es")).map(([v, n]) => ({ value: v, label: v, count: n }));
  };
  const missingOptions: FacetOption[] = (["fiscales", "contacto", "direccion"] as const).map((m) => ({
    value: m,
    label: m === "fiscales" ? tr("Datos fiscales") : m === "contacto" ? tr("Contacto") : tr("Dirección"),
    count: rows.filter((r) => inView(r) && lacks(r, m)).length,
  }));
  const roleOptions: FacetOption[] = (["cliente", "especificador", "proveedor"] as const).map((m) => ({
    value: m,
    label: m === "cliente" ? tr("Cliente") : m === "especificador" ? tr("Especificador") : tr("Proveedor"),
    count: rows.filter((r) => inView(r) && hasRole(r, m)).length,
  }));
  const roles = (r: CustomerListRow) => [r.is_customer && tr("Cliente"), r.is_specifier && tr("Especificador"), r.is_supplier && tr("Proveedor")].filter(Boolean) as string[];
  const base = scopeHref("/erp/lists/clientes", pathname);
  const setFilter = <K extends keyof Filters>(k: K, v: Filters[K]) => setFilters((f) => ({ ...f, [k]: v }));
  const activeFilters = Object.values(filters).filter(Boolean).length;
  const anyFilter = !!(query.trim() || activeFilters);
  const clearAll = () => { setQuery(""); setFilters(NO_FILTERS); };

  const alerts = (r: CustomerListRow) => (
    <>
      {r.sales_lock_note && <Badge tone="danger">{tr("Ventas bloqueadas")}</Badge>}
      {r.credit_blocked && <Badge tone="danger">{tr("Crédito retenido")}</Badge>}
      {missingFiscal(r) && <Badge tone="warning">{tr("Sin datos fiscales")}</Badge>}
    </>
  );
  const hasAlerts = (r: CustomerListRow) => !!(r.sales_lock_note || r.credit_blocked || missingFiscal(r));
  const conditions = (r: CustomerListRow) => `${r.payment_terms_code ? (terms[r.payment_terms_code] ?? r.payment_terms_code) : tr("Sin condiciones")} · ${r.preferred_currency}`;

  const columns: DataColumn<CustomerListRow>[] = [
    {
      key: "cliente",
      header: accounts ? tr("Cuenta") : tr("Cliente"),
      card: "title",
      className: "min-w-64",
      cell: (r) => {
        const c = activeContact(r);
        return (
          <span className="flex min-w-0 items-center gap-3">
            <Avatar name={customerName(r)} size={36} className="max-md:hidden" />
            <span className="block min-w-0">
              <span className="block font-medium text-(--ink)">{customerName(r)}</span>
              <span className="block text-xs text-(--ink-muted) max-md:hidden">
                {r.customer_number != null && <span className="font-mono">{r.customer_number} · </span>}
                {c ? [c.first_name, c.last_name].filter(Boolean).join(" ") : tr("Sin contacto")}
              </span>
            </span>
          </span>
        );
      },
    },
    { key: "m-tipo", header: "", className: "hidden", card: "sub", cell: (r) => [r.account_types?.name, seller(r)].filter(Boolean).join(" · ") || tr("Sin tipo") },
    { key: "m-cond", header: "", className: "hidden", card: "sub", cell: (r) => [accounts ? roles(r).join(", ") : conditions(r), cityOf(r)].filter(Boolean).join(" · ") },
    { key: "tipo", header: tr("Tipo"), className: "text-(--ink-muted)", cell: (r) => r.account_types?.name ?? "—" },
    { key: "vendedor", header: tr("Vendedor"), className: "whitespace-nowrap", cell: (r) => seller(r) ?? <span className="text-(--ink-muted)">{tr("Sin vendedor")}</span> },
    accounts
      ? { key: "rol", header: tr("Rol"), className: "whitespace-nowrap", cell: (r) => <span className="flex flex-wrap gap-1">{roles(r).map((x) => <Badge key={x} tone={x === tr("Cliente") ? "ok" : x === tr("Especificador") ? "info" : "neutral"}>{x}</Badge>)}</span> }
      : { key: "condiciones", header: tr("Condiciones"), className: "min-w-40", cell: conditions },
    { key: "ciudad", header: tr("Ciudad"), className: "min-w-36 text-(--ink-muted)", cell: (r) => cityOf(r) || "—" },
    {
      key: "avisos",
      header: tr("Avisos"),
      card: "status",
      cell: (r) => (hasAlerts(r) ? <span className="flex flex-wrap gap-1 whitespace-nowrap">{alerts(r)}</span> : <span className="text-(--ink-muted) max-md:hidden">—</span>),
    },
  ];

  const exportCsv = () => {
    const head = [tr("Número"), accounts ? tr("Cuenta") : tr("Cliente"), tr("Razón social"), "RFC", tr("Tipo"), ...(accounts ? [tr("Rol")] : []), tr("Vendedor"), tr("Condiciones"), tr("Ciudad"), tr("Teléfono"), tr("Correo"), tr("Estado")];
    const body = visible.map((r) => [r.customer_number ?? "", customerName(r), r.legal_name, r.rfc ?? "", r.account_types?.name ?? "", ...(accounts ? [roles(r).join(", ")] : []), seller(r) ?? "", conditions(r), cityOf(r), r.phone_e164 ?? r.mobile ?? "", r.email ?? "", r.is_active ? tr("Activo") : tr("Inactivo")]);
    const csv = [head, ...body].map((x) => x.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${accounts ? "cuentas" : "clientes"}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const filterSelects = (
    <>
      {accounts && <FilterSelect label={tr("Rol")} value={filters.role} options={roleOptions} onChange={(v) => setFilter("role", v as Role)} />}
      <FilterSelect label={tr("Tipo")} value={filters.type} options={options("type")} onChange={(v) => setFilter("type", v)} />
      <FilterSelect label={tr("Vendedor")} value={filters.seller} options={options("seller")} onChange={(v) => setFilter("seller", v)} />
      <FilterSelect label={tr("Ubicación")} value={filters.branch} options={options("branch")} onChange={(v) => setFilter("branch", v)} />
      <FilterSelect label={tr("Le falta")} value={filters.missing} options={missingOptions} onChange={(v) => setFilter("missing", v as Missing)} />
    </>
  );

  return (
    <div ref={top} className="scroll-mt-6 space-y-4">
      <PageHeader
        title={accounts ? tr("Cuentas") : tr("Clientes")}
        count={counts[view]}
        lead={accounts ? tr("Clientes, especificadores y proveedores: un solo registro por empresa o persona.") : tr("Cada cuenta con su vendedor, sus condiciones y lo que le falta para facturar.")}
        actions={
          <>
            <MoreMenu label={accounts ? tr("Más acciones de cuentas") : tr("Más acciones de clientes")}>
              {(close) => (
                <>
                  <div className="sm:hidden"><MenuItem onClick={() => { close(); exportCsv(); }} disabled={!visible.length}>{tr("Exportar a Excel")}</MenuItem></div>
                  <MenuItem onClick={() => { close(); window.print(); }}>{tr("Imprimir la lista")}</MenuItem>
                </>
              )}
            </MoreMenu>
            <Button variant="secondary" className="max-sm:hidden" onClick={exportCsv} disabled={!visible.length}>{tr("Exportar a Excel")}</Button>
            {canCreate && <ButtonLink href={`${base}/nueva`}><Icon name="plus" className="size-4" />{accounts ? tr("Nueva cuenta") : tr("Nuevo cliente")}</ButtonLink>}
          </>
        }
      />
      {loadError && <EmptyState compact title={accounts ? tr("No se pudieron cargar las cuentas.") : tr("No se pudieron cargar los clientes.")} description={tr("Si acabas de actualizar el sistema, revisa que se hayan corrido las migraciones.")} />}

      <ViewTabs views={views} value={view} onChange={setView} counts={counts} label={accounts ? tr("Vista de cuentas") : tr("Vista de clientes")} className="print:hidden" />

      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <div className="min-w-0 flex-1 sm:w-80 sm:flex-none">
          <SearchInput value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("Nombre, contacto, RFC o teléfono…")} aria-label={accounts ? tr("Buscar cuentas") : tr("Buscar clientes")} />
        </div>
        <div className="hidden sm:contents">{filterSelects}</div>
        <button type="button" className={cn(filterPillClasses(activeFilters > 0), "sm:hidden")} onClick={() => setPanel(true)} aria-haspopup="dialog">
          <Icon name="filter" className="size-3.5" />
          {activeFilters ? tr("Filtros · {n}", { n: activeFilters }) : tr("Filtros")}
        </button>
        {anyFilter && <Button variant="ghost" size="sm" className="max-sm:hidden" onClick={clearAll}>{tr("Limpiar filtros")}</Button>}
      </div>

      <DataTable
        rows={shown}
        columns={columns}
        rowKey={(r) => r.id}
        href={(r) => `${base}/${r.id}`}
        rowClassName={(r) => cn(flash === r.id && "maya-row-flash", !r.is_active && "opacity-60")}
        empty={
          rows.length ? (
            <EmptyState variant="search" compact title={accounts ? tr("Ninguna cuenta coincide con la búsqueda.") : tr("Ningún cliente coincide con la búsqueda.")} action={anyFilter ? <Button variant="secondary" size="sm" onClick={clearAll}>{tr("Limpiar filtros")}</Button> : undefined} />
          ) : (
            <EmptyState title={accounts ? tr("Aún no hay cuentas") : tr("Aún no hay clientes")} description={canCreate ? (accounts ? tr("Da de alta la primera con «Nueva cuenta».") : tr("Da de alta el primero con «Nuevo cliente».")) : undefined} />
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

      <Drawer open={panel} onClose={() => setPanel(false)} label={tr("Filtros")} title={tr("Filtros")} width="max-w-md"
        footer={<div className="flex justify-between gap-2"><Button variant="ghost" onClick={clearAll}>{tr("Limpiar filtros")}</Button><Button onClick={() => setPanel(false)}>{accounts ? tr("Ver {n} cuentas", { n: visible.length }) : tr("Ver {n} clientes", { n: visible.length })}</Button></div>}>
        <div className="flex flex-wrap gap-2">{filterSelects}</div>
      </Drawer>
    </div>
  );
}
