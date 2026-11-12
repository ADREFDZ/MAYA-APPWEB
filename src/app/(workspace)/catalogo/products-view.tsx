"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  Dialog,
  EmptyRow,
  EmptyState,
  Field,
  Input,
  SearchInput,
  SegmentedControl,
  Select,
  Table,
  TD,
  TH,
  THead,
  TR,
  Textarea,
  cn,
  useToast,
} from "@/components/ui";
import { realtimeClient, useRealtime } from "@/lib/realtime";
import {
  DEFAULT_UNIT,
  FINISHES,
  PRODUCT_TYPES,
  PRODUCT_TYPE_LABEL,
  REQUIRED_BY_TYPE,
  STOCK_KINDS,
  STOCK_KIND_LABEL,
  STOCK_STATE_LABEL,
  STOCK_STATE_TONE,
  UNIT_SHORT,
  formatMoney,
  formatQty,
  stockState,
  type ProductType,
  type StockState,
} from "@/lib/erp/inventory";
import { deactivatePrice, savePrice, saveProduct, type PriceRow, type ProductRow, type StockRow } from "./actions";
import { PRICE_COLUMNS, PRODUCT_COLUMNS } from "./shared";

type Option = { value: string; label: string };
type TypeFilter = "todos" | ProductType;
type KindFilter = "todos" | "existencia" | "sobre_pedido" | "insumo" | "archivados";
type StateFilter = "todos" | "con_existencia" | "por_resurtir" | "sin_existencia";
type View = "tarjetas" | "tabla";

const PAGE = 60;
/** Primero lo que hay en bodega, luego los productos de stock (Stock en SPS) sin existencia y al final los que se piden al venderse. */
const STATE_RANK: Record<StockState, number> = { con_existencia: 0, por_resurtir: 1, sin_existencia: 2, sobre_pedido: 3 };

/** Tono de la tarjeta mientras no haya foto del material. */
const MATERIAL_TONE: Record<string, string> = {
  Mármol: "#e4e0d8",
  Cuarcita: "#d8cdb9",
  Granito: "#5a5751",
  Travertino: "#d9cbb1",
  Ónix: "#e8d9b5",
  Porcelanato: "#d3cec6",
  Cuarzo: "#e7e5e0",
  "Piedra caliza": "#ddd3c0",
  Cantera: "#c9bba5",
  "Madera de ingeniería": "#b9a58a",
};
const toneOf = (p: ProductRow) => (p.material && MATERIAL_TONE[p.material]) || "#ebe9e4";

const FORM_KEYS = [
  "sku", "name", "product_type", "stock_kind", "unit_code", "category", "collection", "material", "color", "finish", "origin",
  "thickness_mm", "default_length_cm", "default_width_cm", "weight_kg", "reorder_min_qty", "notes",
] as const;
type FormState = Record<(typeof FORM_KEYS)[number], string> & { is_active: boolean };

const emptyForm = (): FormState => ({
  sku: "", name: "", product_type: "placa", stock_kind: "existencia", unit_code: "M2", category: "", collection: "", material: "",
  color: "", finish: "", origin: "", thickness_mm: "", default_length_cm: "", default_width_cm: "", weight_kg: "",
  reorder_min_qty: "", notes: "", is_active: true,
});
const toForm = (p: ProductRow): FormState => ({
  ...(Object.fromEntries(FORM_KEYS.map((k) => [k, p[k] === null || p[k] === undefined ? "" : String(p[k])])) as Record<(typeof FORM_KEYS)[number], string>),
  is_active: p.is_active,
});

const thicknessText = (mm: number | null) => (mm ? (Number(mm) % 10 === 0 ? `${Number(mm) / 10} cm` : `${Number(mm)} mm`) : null);

export function ProductsView({
  initialProducts,
  initialPrices,
  initialStock,
  units,
  currencies,
  canManage,
  canSeePrices,
  canSeeInventory,
}: {
  initialProducts: ProductRow[];
  initialPrices: PriceRow[];
  initialStock: StockRow[];
  units: Option[];
  currencies: string[];
  canManage: boolean;
  canSeePrices: boolean;
  canSeeInventory: boolean;
}) {
  const toast = useToast();
  const [products, setProducts] = useState(initialProducts);
  const [prices, setPrices] = useState(initialPrices);
  const [stockRows, setStockRows] = useState(initialStock);
  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("todos");
  const [kindFilter, setKindFilter] = useState<KindFilter>("todos");
  const [stateFilter, setStateFilter] = useState<StateFilter>("todos");
  const [view, setView] = useState<View>("tarjetas");
  const [limit, setLimit] = useState(PAGE);
  const [flash, setFlash] = useState<string | null>(null);
  const [editing, setEditing] = useState<ProductRow | "new" | null>(null);
  const [remoteNotice, setRemoteNotice] = useState(false);
  const stockTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const reloadAll = async () => {
    const sb = realtimeClient();
    const [p, pr, st] = await Promise.all([
      sb.from("products").select(PRODUCT_COLUMNS).order("name").limit(5000),
      canSeePrices ? sb.from("product_prices").select(PRICE_COLUMNS).eq("is_active", true).limit(10000) : null,
      sb.rpc("erp_product_stock"),
    ]);
    if (p.data) setProducts(p.data as ProductRow[]);
    if (pr?.data) setPrices(pr.data as PriceRow[]);
    if (st.data) setStockRows(st.data as StockRow[]);
  };
  // Muchos movimientos seguidos (una recepción de 40 placas) = una sola recarga de existencias.
  const reloadStock = () => {
    if (stockTimer.current) clearTimeout(stockTimer.current);
    stockTimer.current = setTimeout(async () => {
      const { data } = await realtimeClient().rpc("erp_product_stock");
      if (data) setStockRows(data as StockRow[]);
    }, 800);
  };
  useEffect(() => () => void (stockTimer.current && clearTimeout(stockTimer.current)), []);

  // Tiempo real: se aplica solo la fila que cambió, sin recargar ni perder la búsqueda.
  useRealtime<Record<string, unknown>>(
    canSeeInventory ? ["erp:catalog", "erp:inventory"] : ["erp:catalog"],
    ({ table, op, record, old }) => {
      if (table === "products" && record) {
        const row = record as unknown as ProductRow;
        setProducts((list) => {
          const i = list.findIndex((p) => p.id === row.id);
          if (i < 0) return [...list, row].sort((a, b) => a.name.localeCompare(b.name, "es"));
          const next = [...list];
          next[i] = { ...next[i], ...row };
          return next;
        });
        setFlash(row.id);
        if (editing && editing !== "new" && editing.id === row.id && editing.updated_at !== row.updated_at) setRemoteNotice(true);
      } else if (table === "product_prices") {
        const row = (record ?? old) as unknown as PriceRow | null;
        if (!row) return;
        setPrices((list) => {
          const rest = list.filter((p) => p.id !== row.id);
          return op !== "DELETE" && row.is_active ? [...rest, row] : rest;
        });
      } else if (table === "product_imports") {
        // Una importación manda un solo aviso al terminar: se recarga el catálogo una vez.
        void reloadAll();
      } else if (table === "stock_units" || table === "inventory_movements" || table === "stock_imports") {
        reloadStock();
      }
    },
    { onResync: () => void reloadAll() },
  );

  const stockOf = useMemo(() => new Map(stockRows.map((s) => [s.product_id, s])), [stockRows]);
  const priceOf = useMemo(() => {
    const map = new Map<string, PriceRow[]>();
    for (const p of prices) if (p.is_active) map.set(p.product_id, [...(map.get(p.product_id) ?? []), p]);
    return map;
  }, [prices]);
  const stateOf = (p: ProductRow) => stockState(p, stockOf.get(p.id)?.qty_available);

  /** Conteos de cada filtro con los demás filtros aplicados (como en Monday). */
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    const add = (k: string) => (c[k] = (c[k] ?? 0) + 1);
    for (const p of products) {
      if (!p.is_active) {
        add("k:archivados");
        continue;
      }
      const s = stockState(p, stockOf.get(p.id)?.qty_available);
      const kindOk = kindFilter === "todos" || p.stock_kind === kindFilter;
      const typeOk = typeFilter === "todos" || p.product_type === typeFilter;
      const stateOk = stateFilter === "todos" || s === stateFilter;
      if (kindOk && stateOk) { add("t:todos"); add(`t:${p.product_type}`); }
      if (typeOk && stateOk) { add("k:todos"); add(`k:${p.stock_kind}`); }
      if (typeOk && kindOk && s !== "sobre_pedido") { add("s:todos"); add(`s:${s}`); }
    }
    return c;
  }, [products, stockOf, typeFilter, kindFilter, stateFilter]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return products
      .filter((p) => {
        if (kindFilter === "archivados") return !p.is_active;
        if (!p.is_active) return false;
        if (typeFilter !== "todos" && p.product_type !== typeFilter) return false;
        if (kindFilter !== "todos" && p.stock_kind !== kindFilter) return false;
        if (stateFilter !== "todos" && stockState(p, stockOf.get(p.id)?.qty_available) !== stateFilter) return false;
        if (!q) return true;
        return [p.sku, p.name, p.material, p.finish, p.origin, p.color, p.collection, p.sps_supplier_name, ...(p.aliases ?? [])].some((v) =>
          v?.toLowerCase().includes(q),
        );
      })
      .sort((a, b) => {
        const r = STATE_RANK[stockState(a, stockOf.get(a.id)?.qty_available)] - STATE_RANK[stockState(b, stockOf.get(b.id)?.qty_available)];
        return r || a.name.localeCompare(b.name, "es");
      });
  }, [products, query, typeFilter, kindFilter, stateFilter, stockOf]);

  useEffect(() => setLimit(PAGE), [query, typeFilter, kindFilter, stateFilter]);

  const upsertLocal = (row: ProductRow) => {
    setProducts((list) => {
      const i = list.findIndex((p) => p.id === row.id);
      if (i < 0) return [...list, row].sort((a, b) => a.name.localeCompare(b.name, "es"));
      const next = [...list];
      next[i] = row;
      return next;
    });
    setFlash(row.id);
  };
  const open = (p: ProductRow | "new") => {
    setRemoteNotice(false);
    setEditing(p);
  };

  const typeOptions = [
    { value: "todos" as TypeFilter, label: `Todos · ${counts["t:todos"] ?? 0}` },
    ...PRODUCT_TYPES.map((t) => ({ value: t as TypeFilter, label: `${PRODUCT_TYPE_LABEL[t]} · ${counts[`t:${t}`] ?? 0}` })),
  ];
  // Dos preguntas distintas, dos filtros: cómo se maneja el producto (Kind de SPS) y cuánto hay hoy en bodega.
  const kindChips: { value: KindFilter; label: string; count: number }[] = [
    { value: "todos", label: "Todos", count: counts["k:todos"] ?? 0 },
    { value: "existencia", label: "Stock", count: counts["k:existencia"] ?? 0 },
    { value: "sobre_pedido", label: "Sobre pedido (Non Stock)", count: counts["k:sobre_pedido"] ?? 0 },
    { value: "insumo", label: "Insumo (Supplies)", count: counts["k:insumo"] ?? 0 },
    ...(counts["k:archivados"] ? [{ value: "archivados" as KindFilter, label: "Archivados", count: counts["k:archivados"] }] : []),
  ];
  const stateChips: { value: StateFilter; label: string; count: number }[] = [
    { value: "todos", label: "Todo", count: counts["s:todos"] ?? 0 },
    { value: "con_existencia", label: "Con existencia", count: counts["s:con_existencia"] ?? 0 },
    { value: "por_resurtir", label: "Por resurtir", count: counts["s:por_resurtir"] ?? 0 },
    { value: "sin_existencia", label: "Sin existencia", count: counts["s:sin_existencia"] ?? 0 },
  ];
  const chip = (active: boolean) =>
    cn(
      "h-8 rounded-full px-3.5 text-xs transition-colors",
      active ? "bg-(--maya-neutral-black) text-white" : "bg-(--surface-subtle) text-(--ink) hover:bg-(--surface-subtle)/70",
    );

  const stockLine = (p: ProductRow) => {
    const s = stockOf.get(p.id);
    const state = stateOf(p);
    const unit = p.unit_code;
    const pieces = (n: number) => (p.product_type === "placa" ? `${n} ${n === 1 ? "placa" : "placas"}` : null);
    if (state === "con_existencia") return [formatQty(s?.qty_available, unit) + " disponibles", s && pieces(s.units_available)].filter(Boolean).join(" · ");
    if (state === "por_resurtir") {
      const min = formatQty(p.reorder_min_qty, unit);
      return Number(s?.qty_available ?? 0) > 0 ? `Quedan ${formatQty(s?.qty_available, unit)} · mínimo ${min}` : `Agotado · mínimo ${min}`;
    }
    if (state === "sin_existencia") return p.stock_kind === "insumo" ? "Insumo · sin existencia" : "Producto de stock · sin placas registradas";
    return "Se pide al venderse";
  };
  const priceLine = (p: ProductRow) => {
    const pr = (priceOf.get(p.id) ?? [])[0];
    return pr ? `${formatMoney(pr.price, pr.currency_code)} / ${UNIT_SHORT[pr.unit_code] ?? pr.unit_code}` : null;
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-[240px] flex-1">
          <SearchInput value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar por nombre, SKU, material, colección o proveedor…" aria-label="Buscar productos" />
        </div>
        <SegmentedControl label="Vista" value={view} onChange={setView} size="sm" options={[{ value: "tarjetas", label: "Tarjetas" }, { value: "tabla", label: "Tabla" }]} />
        {canManage && <Button onClick={() => open("new")}>+ Nuevo producto</Button>}
      </div>
      <div className="overflow-x-auto">
        <SegmentedControl label="Tipo de producto" value={typeFilter} onChange={setTypeFilter} options={typeOptions} size="sm" />
      </div>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Cómo se maneja">
        <span className="w-24 text-xs text-(--ink-muted)">Se maneja</span>
        {kindChips.map((c) => (
          <button key={c.value} type="button" onClick={() => { setKindFilter(c.value); if (c.value === "sobre_pedido" || c.value === "archivados") setStateFilter("todos"); }} aria-pressed={kindFilter === c.value} className={chip(kindFilter === c.value)}>
            {c.label} · {c.count}
          </button>
        ))}
      </div>
      {kindFilter !== "sobre_pedido" && kindFilter !== "archivados" && (
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Existencia hoy">
          <span className="w-24 text-xs text-(--ink-muted)">En bodega hoy</span>
          {stateChips.map((c) => (
            <button key={c.value} type="button" onClick={() => setStateFilter(c.value)} aria-pressed={stateFilter === c.value} className={chip(stateFilter === c.value)}>
              {c.label} · {c.count}
            </button>
          ))}
        </div>
      )}

      {view === "tarjetas" ? (
        visible.length ? (
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {visible.slice(0, limit).map((p) => {
              const state = stateOf(p);
              const attrs = [p.origin, thicknessText(p.thickness_mm), p.finish].filter(Boolean).join(" · ");
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => open(p)}
                  onAnimationEnd={() => flash === p.id && setFlash(null)}
                  className={cn(
                    "flex flex-col overflow-hidden rounded-[20px] bg-white text-left shadow-[0_1px_2px_rgba(37,37,37,0.04),0_8px_24px_rgba(37,37,37,0.05)] transition-transform hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-(--maya-neutral-black)",
                    flash === p.id && "maya-row-flash",
                  )}
                >
                  <span className="flex h-28 items-start justify-end p-2.5" style={{ background: toneOf(p) }}>
                    <Badge tone={STOCK_STATE_TONE[state]} className="bg-white/90">{STOCK_STATE_LABEL[state]}</Badge>
                  </span>
                  <span className="flex flex-1 flex-col gap-1 px-3.5 pb-3.5 pt-3">
                    <span className="text-[11px] uppercase tracking-[0.1em] text-(--ink-muted)">
                      {PRODUCT_TYPE_LABEL[p.product_type as ProductType] ?? p.product_type}
                      {p.material ? ` · ${p.material}` : ""}
                      {p.collection ? ` · ${p.collection}` : ""}
                    </span>
                    <span className="line-clamp-2 font-medium text-(--ink)">{p.name}</span>
                    {attrs && <span className="text-xs text-(--ink-muted)">{attrs}</span>}
                    <span className="mt-auto flex flex-wrap justify-between gap-x-3 pt-2 text-[13px]">
                      <span className={cn(state === "por_resurtir" && "text-warning")}>{stockLine(p)}</span>
                      {canSeePrices && priceLine(p) && <span className="text-(--ink-muted)">{priceLine(p)}</span>}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <EmptyState
            title={products.length ? "Ningún producto coincide" : "Aún no hay productos"}
            description={products.length ? "Cambia la búsqueda o los filtros." : canManage ? "Crea el primero o impórtalos desde el Excel de SPS." : undefined}
          />
        )
      ) : (
        <Table>
          <THead>
            <tr>
              <TH>SKU</TH>
              <TH>Producto</TH>
              <TH>Tipo</TH>
              <TH>Acabado</TH>
              <TH>Origen</TH>
              <TH className="text-right">Espesor</TH>
              <TH>Existencia</TH>
              {canSeePrices && <TH className="text-right">Precio de lista</TH>}
            </tr>
          </THead>
          <tbody>
            {visible.slice(0, limit).map((p) => {
              const state = stateOf(p);
              return (
                <TR
                  key={p.id}
                  className={cn("cursor-pointer", flash === p.id && "maya-row-flash", !p.is_active && "opacity-60")}
                  onAnimationEnd={() => flash === p.id && setFlash(null)}
                  onClick={() => open(p)}
                >
                  <TD className="font-mono text-xs text-(--ink-muted)">{p.sku}</TD>
                  <TD>
                    <span className="font-medium text-(--ink)">{p.name}</span>
                    {(p.material || p.collection) && (
                      <span className="block text-xs text-(--ink-muted)">{[p.material, p.collection].filter(Boolean).join(" · ")}</span>
                    )}
                  </TD>
                  <TD><Badge>{PRODUCT_TYPE_LABEL[p.product_type as ProductType] ?? p.product_type}</Badge></TD>
                  <TD>{p.finish ?? "—"}</TD>
                  <TD>{p.origin ?? "—"}</TD>
                  <TD className="text-right tabular-nums">{thicknessText(p.thickness_mm) ?? "—"}</TD>
                  <TD>
                    <Badge tone={STOCK_STATE_TONE[state]}>{STOCK_STATE_LABEL[state]}</Badge>
                    {(state === "con_existencia" || state === "por_resurtir") && <span className="block text-xs text-(--ink-muted)">{stockLine(p)}</span>}
                  </TD>
                  {canSeePrices && <TD className="text-right tabular-nums">{priceLine(p) ?? <span className="text-(--ink-muted)">—</span>}</TD>}
                </TR>
              );
            })}
            {!visible.length && (
              <EmptyRow colSpan={canSeePrices ? 8 : 7}>
                {products.length ? "Ningún producto coincide con la búsqueda." : "Aún no hay productos en el catálogo."}
              </EmptyRow>
            )}
          </tbody>
        </Table>
      )}

      {visible.length > limit && (
        <div className="flex items-center justify-center gap-3 pt-2 text-sm text-(--ink-muted)">
          <span>Mostrando {limit} de {visible.length}</span>
          <Button variant="secondary" size="sm" onClick={() => setLimit((l) => l + PAGE * 2)}>Ver más</Button>
        </div>
      )}

      {editing && (
        <ProductDialog
          key={editing === "new" ? "new" : editing.id}
          product={editing === "new" ? null : editing}
          stock={editing === "new" ? undefined : stockOf.get(editing.id)}
          prices={editing === "new" ? [] : priceOf.get(editing.id) ?? []}
          units={units}
          currencies={currencies}
          canManage={canManage}
          canSeePrices={canSeePrices}
          remoteNotice={remoteNotice}
          onClose={() => setEditing(null)}
          onSaved={(row, isNew) => {
            upsertLocal(row);
            toast.ok(isNew ? "Producto creado" : "Producto guardado");
            setRemoteNotice(false);
            setEditing(isNew ? row : null);
          }}
          onPrice={(row, removed) => setPrices((list) => (removed ? list.filter((p) => p.id !== row.id) : [...list.filter((p) => p.id !== row.id), row]))}
        />
      )}
    </div>
  );
}

function ProductDialog({
  product,
  stock,
  prices,
  units,
  currencies,
  canManage,
  canSeePrices,
  remoteNotice,
  onClose,
  onSaved,
  onPrice,
}: {
  product: ProductRow | null;
  stock: StockRow | undefined;
  prices: PriceRow[];
  units: Option[];
  currencies: string[];
  canManage: boolean;
  canSeePrices: boolean;
  remoteNotice: boolean;
  onClose: () => void;
  onSaved: (row: ProductRow, isNew: boolean) => void;
  onPrice: (row: PriceRow, removed?: boolean) => void;
}) {
  const toast = useToast();
  const [form, setForm] = useState<FormState>(() => (product ? toForm(product) : emptyForm()));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, start] = useTransition();
  const readOnly = !canManage;
  const required = new Set<string>(REQUIRED_BY_TYPE[form.product_type as ProductType] ?? []);
  const set = (k: keyof FormState, v: string | boolean) => setForm((f) => ({ ...f, [k]: v }));
  const unitShort = UNIT_SHORT[form.unit_code] ?? form.unit_code.toLowerCase();
  const state = product ? stockState(product, stock?.qty_available) : null;

  const submit = () =>
    start(async () => {
      const r = await saveProduct(product?.id ?? null, { ...form, is_active: form.is_active });
      if (!r.ok) {
        setErrors(r.fields ?? {});
        toast.error(r.error);
        return;
      }
      setErrors({});
      onSaved(r.data!, !product);
    });

  const text = (k: (typeof FORM_KEYS)[number], label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}, hint?: string) => (
    <Field label={required.has(k) ? `${label} *` : label} htmlFor={`p-${k}`} error={errors[k]} hint={hint}>
      <Input id={`p-${k}`} value={form[k]} onChange={(e) => set(k, e.target.value)} disabled={readOnly} aria-invalid={!!errors[k]} {...props} />
    </Field>
  );

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      dismissible={false}
      title={product ? product.name : "Nuevo producto"}
      description={product ? `SKU ${product.sku}` : "Los campos con * son obligatorios para este tipo de producto."}
      footer={
        canManage ? (
          <div className="flex w-full items-center justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>Cancelar</Button>
            <Button onClick={submit} disabled={pending}>{pending ? "Guardando…" : product ? "Guardar cambios" : "Crear producto"}</Button>
          </div>
        ) : (
          <Button variant="secondary" onClick={onClose}>Cerrar</Button>
        )
      }
    >
      <div className="space-y-5">
        {remoteNotice && <Alert tone="warning">Otra persona acaba de actualizar este producto. Cierra y vuelve a abrirlo para ver la versión más reciente antes de guardar.</Alert>}

        {product && state && (
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-2xl bg-(--surface-subtle) px-4 py-3 text-sm">
            <Badge tone={STOCK_STATE_TONE[state]}>{STOCK_STATE_LABEL[state]}</Badge>
            <span>Disponible: <strong className="font-medium">{formatQty(stock?.qty_available, product.unit_code)}</strong>{stock?.units_available ? ` en ${stock.units_available} ${product.product_type === "placa" ? "placas" : "lotes"}` : ""}</span>
            {Number(stock?.qty_reserved ?? 0) > 0 && <span>Apartado o en pedido: {formatQty(stock?.qty_reserved, product.unit_code)}</span>}
          </div>
        )}
        {product?.source === "sps" && (
          <p className="text-xs text-(--ink-muted)">
            Viene del catálogo de SPS{product.sps_supplier_name ? ` · proveedor en SPS: ${product.sps_supplier_name}` : ""}
            {product.aliases?.length ? ` · también se llama: ${product.aliases.join(", ")}` : ""}. Al volver a importar se actualiza por SKU; lo que corrijas aquí de material, acabado, espesor o medidas se respeta.
          </p>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          {text("sku", "SKU *", { placeholder: "Ej. 011010110501002" })}
          {text("name", "Nombre *")}
          <Field label="Tipo *" htmlFor="p-type" error={errors.product_type}>
            <Select
              id="p-type"
              value={form.product_type}
              disabled={readOnly}
              onChange={(e) => {
                const t = e.target.value as ProductType;
                setForm((f) => ({ ...f, product_type: t, unit_code: product ? f.unit_code : DEFAULT_UNIT[t] }));
              }}
            >
              {PRODUCT_TYPES.map((t) => <option key={t} value={t}>{PRODUCT_TYPE_LABEL[t]}</option>)}
            </Select>
          </Field>
          <Field label="Unidad *" htmlFor="p-unit" error={errors.unit_code} hint="Unidad en la que se controla el inventario.">
            <Select id="p-unit" value={form.unit_code} disabled={readOnly} onChange={(e) => set("unit_code", e.target.value)}>
              {units.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
            </Select>
          </Field>
          <Field label="Cómo se maneja" htmlFor="p-kind" hint="«Stock» = MAYA lo mantiene en bodega (Stock en SPS). «Sobre pedido» = se pide cuando se vende (Non Stock).">
            <Select id="p-kind" value={form.stock_kind} disabled={readOnly} onChange={(e) => set("stock_kind", e.target.value)}>
              {STOCK_KINDS.map((k) => <option key={k} value={k}>{STOCK_KIND_LABEL[k]}</option>)}
            </Select>
          </Field>
          {text(
            "reorder_min_qty",
            `Mínimo para resurtir (${unitShort})`,
            { inputMode: "decimal", placeholder: "Vacío = no se resurte" },
            "Si lo llenas, avisa «Por resurtir» cuando lo disponible llegue a este mínimo. Déjalo vacío en materiales que ya no se piden.",
          )}
          {text("material", "Material", { placeholder: "Ej. Mármol, Cuarcita, Granito" })}
          {text("collection", "Colección", { placeholder: "Ej. ALEXIA, URBAN CHIC" })}
          <Field label={required.has("finish") ? "Acabado *" : "Acabado"} htmlFor="p-finish" error={errors.finish}>
            <Input id="p-finish" list="maya-finishes" value={form.finish} disabled={readOnly} onChange={(e) => set("finish", e.target.value)} aria-invalid={!!errors.finish} />
            <datalist id="maya-finishes">{FINISHES.map((f) => <option key={f} value={f} />)}</datalist>
          </Field>
          {text("origin", "Origen", { placeholder: "País" })}
          {text("thickness_mm", "Espesor (mm)", { inputMode: "decimal" })}
          {text("color", "Color")}
          {text("category", "Categoría")}
          {text("weight_kg", "Peso (kg)", { inputMode: "decimal" })}
          {text("default_length_cm", "Largo típico (cm)", { inputMode: "decimal" })}
          {text("default_width_cm", "Ancho típico (cm)", { inputMode: "decimal" })}
        </div>
        <Field label="Notas" htmlFor="p-notes" error={errors.notes}>
          <Textarea id="p-notes" value={form.notes} disabled={readOnly} onChange={(e) => set("notes", e.target.value)} />
        </Field>
        {product && canManage && (
          <Checkbox
            label="Archivar: lo quita del catálogo sin borrarlo (para productos dados de alta por error, no para los que no tienen existencia)"
            checked={!form.is_active}
            onChange={(e) => set("is_active", !e.target.checked)}
          />
        )}

        {product && canSeePrices && (
          <PricesEditor product={product} prices={prices} units={units} currencies={currencies} canManage={canManage} onPrice={onPrice} />
        )}
        {!product && canSeePrices && <p className="text-xs text-(--ink-muted)">El precio de lista se agrega después de crear el producto.</p>}
      </div>
    </Dialog>
  );
}

function PricesEditor({
  product,
  prices,
  units,
  currencies,
  canManage,
  onPrice,
}: {
  product: ProductRow;
  prices: PriceRow[];
  units: Option[];
  currencies: string[];
  canManage: boolean;
  onPrice: (row: PriceRow, removed?: boolean) => void;
}) {
  const toast = useToast();
  const [currency, setCurrency] = useState(currencies.includes("USD") ? "USD" : currencies[0] ?? "MXN");
  const [unit, setUnit] = useState(product.unit_code);
  const [price, setPrice] = useState("");
  const [pending, start] = useTransition();

  const add = () =>
    start(async () => {
      const r = await savePrice(product.id, { currency_code: currency, unit_code: unit, price });
      if (!r.ok) return void toast.error(r.error);
      onPrice(r.data!);
      setPrice("");
      toast.ok("Precio guardado");
    });

  return (
    <div className="space-y-3 rounded-2xl border border-(--border-card) p-4">
      <div>
        <h3 className="text-sm font-medium text-(--ink)">Precio de lista</h3>
        <p className="text-xs text-(--ink-muted)">Uno por moneda. Las demás listas (por ejemplo para arquitectos) se agregan cuando Ventas las defina.</p>
      </div>
      {prices.length ? (
        <ul className="divide-y divide-(--border-card)">
          {prices.map((p) => (
            <li key={p.id} className="flex items-center justify-between py-2 text-sm">
              <span className="tabular-nums">
                {formatMoney(p.price, p.currency_code)} <span className="text-xs text-(--ink-muted)">por {UNIT_SHORT[p.unit_code] ?? p.unit_code}</span>
              </span>
              {canManage && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    start(async () => {
                      const r = await deactivatePrice(p.id);
                      if (!r.ok) return void toast.error(r.error);
                      onPrice(p, true);
                    })
                  }
                >
                  Quitar
                </Button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-(--ink-muted)">Sin precio de lista.</p>
      )}
      {canManage && (
        <div className="grid gap-2 sm:grid-cols-[110px_130px_1fr_auto] sm:items-end">
          <Field label="Moneda" htmlFor="pr-cur">
            <Select id="pr-cur" value={currency} onChange={(e) => setCurrency(e.target.value)}>
              {currencies.map((c) => <option key={c} value={c}>{c}</option>)}
            </Select>
          </Field>
          <Field label="Por" htmlFor="pr-unit">
            <Select id="pr-unit" value={unit} onChange={(e) => setUnit(e.target.value)}>
              {units.map((u) => <option key={u.value} value={u.value}>{UNIT_SHORT[u.value] ?? u.value}</option>)}
            </Select>
          </Field>
          <Field label="Precio" htmlFor="pr-price">
            <Input id="pr-price" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="0.00" />
          </Field>
          <Button variant="secondary" onClick={add} disabled={pending || !price}>Guardar precio</Button>
        </div>
      )}
    </div>
  );
}
