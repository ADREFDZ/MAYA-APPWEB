"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import {
  Badge,
  Button,
  Combobox,
  DataTable,
  Dialog,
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
  Thumb,
  ViewTabs,
  cn,
  useConfirm,
  useListView,
  useToast,
  type DataColumn,
  type FacetOption,
  type ListView,
} from "@/components/ui";
import { Icon } from "@/components/layout/icons";
import { realtimeClient, useRealtime } from "@/lib/realtime";
import { UNIT_SHORT, formatMoney } from "@/lib/erp/inventory";
import { productImageUrl } from "@/lib/erp/product-image";
import { searchAccounts } from "@/app/(workspace)/erp/sales/actions";
import { deactivateCustomerPrice, saveCustomerPrice, type PriceRow } from "../actions";
import { CUSTOMER_PRICE_SELECT } from "../shared";
import { useTr } from "@/lib/i18n/client";
import { ERP_LISTS } from "@/lib/i18n/phrases/erp-lists";

export type CustomerPrice = {
  id: string;
  account_id: string;
  product_id: string;
  currency_code: string;
  unit_code: string;
  price: number;
  valid_from: string;
  valid_to: string | null;
  notes: string | null;
  is_active: boolean;
  accounts: { legal_name: string; trade_name: string | null; account_types: { name: string } | null } | null;
  products: { sku: string; name: string; category: string | null; material: string | null; unit_code: string; image_path: string | null } | null;
};
type Product = { id: string; sku: string; name: string; unit_code: string };
type View = "vigentes" | "por_vencer" | "vencidos";

/** Días antes del vencimiento en que un precio especial pasa a «Por vencer». */
const SOON_DAYS = 30;
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Mexico_City" });
/** «2026-12-01» → «1 dic 2026» (a mediodía para que la zona horaria no cambie el día). */
const fmtDate = (d: string) => new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "short", year: "numeric" }).format(new Date(`${d}T12:00:00`)).replace(".", "");
const daysBetween = (from: string, to: string) => Math.round((new Date(`${to}T12:00:00`).getTime() - new Date(`${from}T12:00:00`).getTime()) / 86_400_000);
const accountName = (r: CustomerPrice) => r.accounts?.trade_name || r.accounts?.legal_name || "";
const PCT = new Intl.NumberFormat("es-MX", { maximumFractionDigits: 1 });

/**
 * Precios por cliente (Customer Price List de SPS) con el molde «Lista» (ADR-104): pestañas por vigencia, filtros
 * de cliente y categoría, cuánto se aparta de la lista y acciones por renglón. Tiempo real por id: el aviso no
 * trae el precio y la fila se vuelve a leer con los permisos de quien la ve.
 */
export function CustomerPricesView({ initialRows, listPrices, products, units, canManage, loadError }: { initialRows: CustomerPrice[]; listPrices: PriceRow[]; products: Product[]; units: string[]; canManage: boolean; loadError?: boolean }) {
  const tr = useTr(ERP_LISTS);
  const toast = useToast();
  const confirm = useConfirm();
  const [rows, setRows] = useState(initialRows);
  const [query, setQuery] = useState("");
  const [client, setClient] = useState("");
  const [category, setCategory] = useState("");
  const [editing, setEditing] = useState<CustomerPrice | "new" | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [, start] = useTransition();
  const t = today();

  const put = (row: CustomerPrice) => setRows((l) => (row.is_active ? [row, ...l.filter((x) => x.id !== row.id)] : l.filter((x) => x.id !== row.id)));
  const fetchRow = async (id: string) => {
    const { data } = await realtimeClient().from("customer_prices").select(CUSTOMER_PRICE_SELECT).eq("id", id).maybeSingle();
    return data as unknown as CustomerPrice | null;
  };
  useRealtime<Record<string, unknown>>(
    ["erp:catalog"],
    async ({ table, record }) => {
      const id = record?.id as string | undefined;
      if (table !== "customer_prices" || !id) return;
      const row = await fetchRow(id);
      if (!row) return void setRows((l) => l.filter((x) => x.id !== id));
      put(row);
      setFlash(row.id);
    },
    {
      onResync: async () => {
        const { data } = await realtimeClient().from("customer_prices").select(CUSTOMER_PRICE_SELECT).eq("is_active", true).order("updated_at", { ascending: false }).limit(5000);
        if (data) setRows(data as unknown as CustomerPrice[]);
      },
    },
  );

  const listOf = useMemo(() => new Map(listPrices.map((p) => [`${p.product_id}:${p.currency_code}:${p.unit_code}`, Number(p.price)])), [listPrices]);
  const expired = (r: CustomerPrice) => r.valid_to !== null && r.valid_to < t;
  const soon = (r: CustomerPrice) => r.valid_to !== null && !expired(r) && daysBetween(t, r.valid_to) <= SOON_DAYS;
  const views: ListView<View, CustomerPrice>[] = [
    { value: "vigentes", label: tr("Vigentes"), test: (r) => !expired(r) },
    { value: "por_vencer", label: tr("Por vencer"), params: { vigencia: "por_vencer" }, test: soon },
    { value: "vencidos", label: tr("Vencidos"), params: { vigencia: "vencidos" }, test: expired },
  ];
  const { view, setView, counts, inView } = useListView(views, "vigentes", rows);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter(
      (r) =>
        inView(r) &&
        (!client || accountName(r) === client) &&
        (!category || r.products?.category === category) &&
        (!q || [r.accounts?.legal_name, r.accounts?.trade_name, r.products?.name, r.products?.sku].some((v) => v?.toLowerCase().includes(q))),
    );
  }, [rows, inView, client, category, query]);
  const facet = (get: (r: CustomerPrice) => string | null | undefined): FacetOption[] => {
    const m = new Map<string, number>();
    for (const r of rows) {
      const v = get(r);
      if (inView(r) && v) m.set(v, (m.get(v) ?? 0) + 1);
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], "es")).map(([v, n]) => ({ value: v, label: v, count: n }));
  };
  const anyFilter = !!(query.trim() || client || category);
  const clearAll = () => { setQuery(""); setClient(""); setCategory(""); };

  /** Cuánto se aparta de la lista (misma moneda y unidad); sin precio de lista no se dice nada. */
  const vsList = (r: CustomerPrice) => {
    const list = listOf.get(`${r.product_id}:${r.currency_code}:${r.unit_code}`);
    if (!list) return null;
    const pct = (Number(r.price) / list - 1) * 100;
    if (Math.abs(pct) < 0.05) return tr("Igual que la lista");
    return pct < 0 ? tr("−{pct}% de la lista", { pct: PCT.format(-pct) }) : tr("+{pct}% sobre la lista", { pct: PCT.format(pct) });
  };
  const validity = (r: CustomerPrice) => {
    const range = `${fmtDate(r.valid_from)} – ${r.valid_to ? fmtDate(r.valid_to) : tr("sin fin")}`;
    const badge = expired(r) ? (
      <Badge tone="neutral">{tr("Vencido")}</Badge>
    ) : r.valid_from > t ? (
      <Badge tone="info">{tr("Empieza en {n} días", { n: daysBetween(t, r.valid_from) })}</Badge>
    ) : soon(r) ? (
      <Badge tone="warning">{daysBetween(t, r.valid_to!) === 0 ? tr("Vence hoy") : daysBetween(t, r.valid_to!) === 1 ? tr("Vence mañana") : tr("Vence en {n} días", { n: daysBetween(t, r.valid_to!) })}</Badge>
    ) : null;
    return (
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="whitespace-nowrap">{range}</span>
        {badge}
      </span>
    );
  };
  const remove = async (r: CustomerPrice) => {
    const ok = await confirm({
      title: tr("¿Quitar el precio especial?"),
      body: tr("{client} vuelve a cotizar {product} con el precio de lista. Queda en el historial.", { client: accountName(r), product: r.products?.name ?? "" }),
      confirmLabel: tr("Quitar precio"),
      tone: "warning",
    });
    if (!ok) return;
    const before = rows;
    setRows((l) => l.filter((x) => x.id !== r.id));
    start(async () => {
      const x = await deactivateCustomerPrice(r.id);
      if (!x.ok) {
        setRows(before);
        return void toast.error(x.error);
      }
      toast.ok(tr("Precio especial quitado"));
    });
  };

  const columns: DataColumn<CustomerPrice>[] = [
    {
      key: "cliente",
      header: tr("Cliente"),
      card: "title",
      className: "min-w-48",
      cell: (r) => (
        <span className="block min-w-0">
          <span className="block font-medium text-(--ink)">{accountName(r)}</span>
          {r.accounts?.account_types?.name && <span className="block text-xs text-(--ink-muted) max-md:hidden">{r.accounts.account_types.name}</span>}
        </span>
      ),
    },
    {
      key: "producto",
      header: tr("Producto"),
      card: "sub",
      className: "min-w-64",
      cell: (r) => (
        <span className="flex min-w-0 items-center gap-3">
          <Thumb src={productImageUrl(r.products?.image_path)} size={36} className="max-md:hidden" />
          <span className="min-w-0">
            <span className="md:block">{r.products?.name}</span>
            <span className="font-mono text-xs text-(--ink-muted) md:block"><span className="md:hidden"> · </span>{r.products?.sku}</span>
          </span>
        </span>
      ),
    },
    {
      key: "precio",
      header: tr("Precio especial"),
      align: "right",
      card: "amount",
      className: "whitespace-nowrap",
      cell: (r) => (
        <span className="block">
          <span className="block font-medium">{formatMoney(r.price, r.currency_code)} <span className="text-xs font-normal text-(--ink-muted)">/ {UNIT_SHORT[r.unit_code] ?? r.unit_code}</span></span>
          {vsList(r) && <span className="block text-xs font-normal text-(--ink-muted) max-md:hidden">{vsList(r)}</span>}
        </span>
      ),
    },
    { key: "vigencia", header: tr("Vigencia"), card: "status", cell: validity },
    ...(canManage
      ? [
          {
            key: "acciones",
            header: <span className="sr-only">{tr("Acciones")}</span>,
            align: "right" as const,
            className: "w-12",
            card: "meta" as const,
            cell: (r: CustomerPrice) => (
              <MoreMenu quiet label={tr("Acciones del precio de {client}", { client: accountName(r) })}>
                {(close) => (
                  <>
                    <MenuItem onClick={() => { close(); setEditing(r); }}>{tr("Editar")}</MenuItem>
                    <MenuItem onClick={() => { close(); void remove(r); }}>{tr("Quitar precio")}</MenuItem>
                  </>
                )}
              </MoreMenu>
            ),
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title={tr("Precios por cliente")}
        count={counts[view]}
        lead={tr("Precio especial de un producto para un cliente. Al cotizarle, la línea lo toma antes que la lista.")}
        actions={canManage ? <Button onClick={() => setEditing("new")}><Icon name="plus" className="size-4" />{tr("Nuevo precio especial")}</Button> : undefined}
      />
      {loadError && <EmptyState compact title={tr("No se pudieron cargar los precios por cliente.")} description={tr("Si acabas de actualizar el sistema, revisa que se hayan corrido las migraciones.")} />}

      {rows.length > 0 && <ViewTabs views={views} value={view} onChange={setView} counts={counts} label={tr("Vigencia de los precios especiales")} />}

      {rows.length > 0 && <div className="flex flex-wrap items-center gap-2">
        <div className="w-full sm:w-80">
          <SearchInput value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("Buscar cliente, producto o SKU…")} aria-label={tr("Buscar precios por cliente")} />
        </div>
        <FilterSelect label={tr("Cliente")} value={client} options={facet(accountName)} onChange={setClient} />
        <FilterSelect label={tr("Categoría")} value={category} options={facet((r) => r.products?.category)} onChange={setCategory} />
        {anyFilter && <Button variant="ghost" size="sm" onClick={clearAll}>{tr("Limpiar filtros")}</Button>}
      </div>}

      <DataTable
        rows={visible}
        columns={columns}
        rowKey={(r) => r.id}
        rowClassName={(r) => cn(flash === r.id && "maya-row-flash", expired(r) && "opacity-60")}
        empty={
          rows.length && anyFilter ? (
            <EmptyState variant="search" compact title={tr("Ningún precio especial coincide con la búsqueda.")} action={<Button variant="secondary" size="sm" onClick={clearAll}>{tr("Limpiar filtros")}</Button>} />
          ) : (
            <EmptyState
              title={view === "vencidos" ? tr("No hay precios vencidos") : view === "por_vencer" ? tr("Ningún precio vence en los próximos 30 días") : tr("Aún no hay precios especiales")}
              description={view === "vigentes" && canManage ? tr("Dale a un cliente un precio distinto al de lista; al cotizarle, la línea lo toma sola.") : undefined}
              action={view === "vigentes" && canManage ? <Button size="sm" onClick={() => setEditing("new")}>{tr("Nuevo precio especial")}</Button> : undefined}
            />
          )
        }
      />
      {editing && (
        <PriceDialog
          row={editing === "new" ? null : editing}
          products={products}
          units={units}
          onClose={() => setEditing(null)}
          onSaved={async (id) => {
            setEditing(null);
            toast.ok(tr("Precio especial guardado"));
            const row = id ? await fetchRow(id) : null;
            if (row) { put(row); setFlash(row.id); }
          }}
        />
      )}
    </div>
  );
}

/** Alta o cambio de un precio especial. El cliente se busca en el servidor (solo cuentas que la persona puede ver). */
function PriceDialog({ row, products, units, onClose, onSaved }: { row: CustomerPrice | null; products: Product[]; units: string[]; onClose: () => void; onSaved: (id: string | null) => void }) {
  const tr = useTr(ERP_LISTS);
  const toast = useToast();
  const [pending, start] = useTransition();
  const [accounts, setAccounts] = useState<{ value: string; label: string; hint?: string }[]>(row ? [{ value: row.account_id, label: accountName(row) }] : []);
  const [q, setQ] = useState("");
  const [form, setForm] = useState({
    account_id: row?.account_id ?? "",
    product_id: row?.product_id ?? "",
    currency_code: row?.currency_code ?? "MXN",
    unit_code: row?.unit_code ?? "M2",
    price: row ? String(Number(row.price)) : "",
    valid_from: row?.valid_from ?? today(),
    valid_to: row?.valid_to ?? "",
    notes: row?.notes ?? "",
  });
  const picked = useRef(form.account_id);
  picked.current = form.account_id;
  useEffect(() => {
    let live = true;
    const timer = setTimeout(
      () =>
        void searchAccounts(q).then((r) => {
          if (!live) return;
          setAccounts((cur) => [
            ...cur.filter((a) => a.value === picked.current),
            ...r.filter((a) => a.id !== picked.current).map((a) => ({ value: a.id, label: a.name, hint: a.code ?? undefined })),
          ]);
        }),
      200,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [q]);
  const set = (k: keyof typeof form, v: string) => setForm((f) => ({ ...f, [k]: v }));
  const save = () =>
    start(async () => {
      const r = await saveCustomerPrice(row?.id ?? null, form);
      if (!r.ok) return void toast.error(r.error);
      onSaved(r.data?.id ?? row?.id ?? null);
    });

  return (
    <Dialog
      open
      onClose={onClose}
      dismissible={false}
      title={row ? tr("Editar precio especial") : tr("Nuevo precio especial")}
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{tr("Cancelar")}</Button>
          <Button disabled={pending || !form.account_id || !form.product_id || !form.price} onClick={save}>{pending ? tr("Guardando…") : tr("Guardar")}</Button>
        </div>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <p className="mb-1.5 text-xs font-medium text-(--ink-muted)">{tr("Cliente *")}</p>
          <Combobox
            label={tr("Cliente")}
            searchable
            placeholder={tr("Busca la cuenta…")}
            value={form.account_id || null}
            onChange={(v) => set("account_id", v ?? "")}
            onQueryChange={setQ}
            options={accounts}
            emptyText={tr("Ninguna cuenta coincide.")}
          />
        </div>
        <div className="sm:col-span-2">
          <p className="mb-1.5 text-xs font-medium text-(--ink-muted)">{tr("Producto *")}</p>
          <Combobox
            label={tr("Producto")}
            searchable
            placeholder={tr("Busca el producto…")}
            value={form.product_id || null}
            onChange={(v) => { const p = products.find((x) => x.id === v); setForm((f) => ({ ...f, product_id: v ?? "", unit_code: p?.unit_code ?? f.unit_code })); }}
            options={products.map((p) => ({ value: p.id, label: p.name, hint: p.sku, keywords: `${p.sku} ${p.name}` }))}
          />
        </div>
        <Field label={tr("Precio *")} htmlFor="cp-price">
          <Input id="cp-price" inputMode="decimal" value={form.price} onChange={(e) => set("price", e.target.value)} className="text-right tabular-nums" />
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label={tr("Moneda")} htmlFor="cp-cur">
            <Select id="cp-cur" value={form.currency_code} onChange={(e) => set("currency_code", e.target.value)}>
              <option value="MXN">{tr("MXN")}</option>
              <option value="USD">{tr("USD")}</option>
            </Select>
          </Field>
          <Field label={tr("Por")} htmlFor="cp-unit">
            <Select id="cp-unit" value={form.unit_code} onChange={(e) => set("unit_code", e.target.value)}>
              {units.map((u) => <option key={u} value={u}>{UNIT_SHORT[u] ?? u}</option>)}
            </Select>
          </Field>
        </div>
        <Field label={tr("Vigente desde")} htmlFor="cp-from">
          <Input id="cp-from" type="date" value={form.valid_from} onChange={(e) => set("valid_from", e.target.value)} />
        </Field>
        <Field label={tr("Vence (opcional)")} htmlFor="cp-to">
          <Input id="cp-to" type="date" value={form.valid_to} onChange={(e) => set("valid_to", e.target.value)} />
        </Field>
        <Field label={tr("Notas")} htmlFor="cp-notes" className="sm:col-span-2">
          <Textarea id="cp-notes" value={form.notes} onChange={(e) => set("notes", e.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}
