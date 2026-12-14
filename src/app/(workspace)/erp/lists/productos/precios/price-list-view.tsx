"use client";

import { useMemo, useState, useTransition } from "react";
import { Alert, Button, Dialog, EmptyRow, Input, SearchInput, Select, Table, TD, TH, THead, TR, cn, useToast } from "@/components/ui";
import { realtimeClient, useRealtime } from "@/lib/realtime";
import { PRODUCT_TYPE_LABEL, STOCK_KIND_LABEL, UNIT_SHORT, type ProductType } from "@/lib/erp/inventory";
import { parseSpsPriceList, type SpsPriceRow } from "@/lib/erp/sps-pricelist";
import { importPriceList, savePrice, type PriceRow } from "../actions";
import { PRICE_COLUMNS } from "../shared";
import { useTrLoose } from "@/lib/i18n/client";
import { ERP_LABELS } from "@/lib/i18n/phrases/erp-labels";
import { useTr } from "@/lib/i18n/client";
import { ERP_LISTS } from "@/lib/i18n/phrases/erp-lists";

export type PriceProduct = {
  id: string;
  sku: string;
  name: string;
  aliases: string[] | null;
  category: string | null;
  material: string | null;
  product_type: string;
  stock_kind: string;
  collection: string | null;
  sps_supplier_name: string | null;
  unit_code: string;
};

const fmt = (n: number | undefined) => (n === undefined ? "" : new Intl.NumberFormat("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n));

export function PriceListView({ products, initialPrices, canManage }: { products: PriceProduct[]; initialPrices: PriceRow[]; canManage: boolean }) {
  const tr = useTr(ERP_LISTS);
  const tl = useTrLoose(ERP_LABELS);
  const toast = useToast();
  const [prices, setPrices] = useState(initialPrices);
  const [query, setQuery] = useState("");
  const [only, setOnly] = useState<"todos" | "con" | "sin">("todos");
  const [limit, setLimit] = useState(100);
  const [importing, setImporting] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);

  useRealtime<Record<string, unknown>>(["erp:catalog"], async ({ table, record }) => {
    if (table !== "product_prices" || !record?.id) return;
    const { data } = await realtimeClient().from("product_prices").select(PRICE_COLUMNS).eq("id", record.id as string).maybeSingle();
    if (!data) return;
    const row = data as PriceRow;
    setPrices((l) => [...l.filter((x) => x.id !== row.id), row]);
    setFlash(row.product_id);
  });

  const priceOf = useMemo(() => {
    const m = new Map<string, Record<string, PriceRow>>();
    for (const p of prices) if (p.is_active && p.price_list === "lista") m.set(p.product_id, { ...(m.get(p.product_id) ?? {}), [p.currency_code]: p });
    return m;
  }, [prices]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return products.filter((p) => {
      const has = priceOf.has(p.id);
      if (only === "con" && !has) return false;
      if (only === "sin" && has) return false;
      if (!q) return true;
      return [p.sku, p.name, p.category, p.material, p.collection, p.sps_supplier_name, ...(p.aliases ?? [])].some((v) => v?.toLowerCase().includes(q));
    });
  }, [products, priceOf, query, only]);
  const withPrice = products.filter((p) => priceOf.has(p.id)).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-[240px] flex-1">
          <SearchInput value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("Buscar por nombre, SKU, categoría, grupo o proveedor…")} aria-label={tr("Buscar en la lista de precios")} />
        </div>
        <Select aria-label={tr("Mostrar")} value={only} onChange={(e) => setOnly(e.target.value as typeof only)} className="h-10 w-52">
          <option value="todos">Todos ({products.length})</option>
          <option value="con">Con precio ({withPrice})</option>
          <option value="sin">Sin precio ({products.length - withPrice})</option>
        </Select>
        {canManage && <Button variant="secondary" onClick={() => setImporting(true)}>{tr("Importar lista de SPS")}</Button>}
      </div>
      <Table>
        <THead>
          <tr>
            <TH>{tr("Producto")}</TH>
            <TH>{tr("SKU")}</TH>
            <TH>{tr("Categoría")}</TH>
            <TH>{tr("Material")}</TH>
            <TH>{tr("Tipo")}</TH>
            <TH>{tr("Se maneja")}</TH>
            <TH>{tr("Grupo")}</TH>
            <TH>{tr("Proveedor")}</TH>
            <TH className="w-36 text-right">{tr("Precio MXN")}</TH>
            <TH className="w-32 text-right">{tr("Precio USD")}</TH>
          </tr>
        </THead>
        <tbody>
          {visible.slice(0, limit).map((p) => (
            <TR key={p.id} className={cn(flash === p.id && "maya-row-flash")} onAnimationEnd={() => flash === p.id && setFlash(null)}>
              <TD>
                <span className="font-medium text-(--ink)">{p.name}</span>
                {p.aliases?.length ? <span className="block text-xs text-(--ink-muted)">AKA: {p.aliases.join(", ")}</span> : null}
              </TD>
              <TD className="font-mono text-xs text-(--ink-muted)">{p.sku}</TD>
              <TD className="text-sm">{p.category ?? ""}</TD>
              <TD className="text-sm">{p.material ?? ""}</TD>
              <TD className="text-sm">{tl(PRODUCT_TYPE_LABEL[p.product_type as ProductType]) ?? p.product_type}</TD>
              <TD className="text-sm">{tl(STOCK_KIND_LABEL[p.stock_kind as keyof typeof STOCK_KIND_LABEL]) ?? p.stock_kind}</TD>
              <TD className="text-sm">{p.collection ?? ""}</TD>
              <TD className="text-sm">{p.sps_supplier_name ?? ""}</TD>
              {(["MXN", "USD"] as const).map((cur) => (
                <TD key={cur} className="text-right">
                  <PriceCell product={p} currency={cur} row={priceOf.get(p.id)?.[cur]} canManage={canManage} onSaved={(row) => setPrices((l) => [...l.filter((x) => x.id !== row.id), row])} onError={toast.error} />
                </TD>
              ))}
            </TR>
          ))}
          {!visible.length && <EmptyRow colSpan={10}>{products.length ? tr("Nada coincide con la búsqueda.") : "No hay productos."}</EmptyRow>}
        </tbody>
      </Table>
      {visible.length > limit && (
        <div className="flex justify-center gap-2">
          <Button variant="secondary" size="sm" onClick={() => setLimit((l) => l + 200)}>{tr("Ver más")}</Button>
          <Button variant="ghost" size="sm" onClick={() => setLimit(visible.length)}>Ver todos ({visible.length})</Button>
        </div>
      )}
      {importing && <ImportDialog products={products} priceOf={priceOf} onClose={() => setImporting(false)} onDone={() => { setImporting(false); window.location.reload(); }} />}
    </div>
  );
}

/** Precio editable en su lugar (quien administra el catálogo). Se guarda al salir del campo. */
function PriceCell({ product, currency, row, canManage, onSaved, onError }: { product: PriceProduct; currency: string; row?: PriceRow; canManage: boolean; onSaved: (r: PriceRow) => void; onError: (m: string) => void }) {
  const tr = useTr(ERP_LISTS);
  const [value, setValue] = useState(row ? String(Number(row.price)) : "");
  const [pending, start] = useTransition();
  const unit = UNIT_SHORT[product.unit_code] ?? product.unit_code;
  if (!canManage) return <span className="tabular-nums">{row ? `${fmt(Number(row.price))} / ${unit}` : <span className="text-(--ink-muted)">—</span>}</span>;
  const save = () => {
    const n = Number(value);
    if (value === "" || !Number.isFinite(n) || n <= 0 || (row && Number(row.price) === n)) return;
    start(async () => {
      const r = await savePrice(product.id, { currency_code: currency, unit_code: product.unit_code, price: n });
      if (!r.ok) return void onError(r.error);
      onSaved(r.data!);
    });
  };
  return (
    <Input
      aria-label={tr("Precio {currency} de {name}", { currency: currency, name: product.name })}
      inputMode="decimal"
      value={value}
      placeholder="—"
      disabled={pending}
      onChange={(e) => setValue(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
      className="h-8 text-right tabular-nums"
      title={`Por ${unit}`}
    />
  );
}

/** Importar el Excel «Price List» de SPS: vista previa y luego guardar (precio Retail en MXN por SKU). */
function ImportDialog({ products, priceOf, onClose, onDone }: { products: PriceProduct[]; priceOf: Map<string, Record<string, PriceRow>>; onClose: () => void; onDone: () => void }) {
  const tr = useTr(ERP_LISTS);
  const toast = useToast();
  const [rows, setRows] = useState<SpsPriceRow[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const bySku = useMemo(() => new Map(products.map((p) => [p.sku, p])), [products]);

  const read = async (file?: File) => {
    if (!file) return;
    const r = parseSpsPriceList(await file.text());
    setError(r.error ?? null);
    setRows(r.error ? null : r.rows);
    setTotal(r.total);
  };
  const summary = useMemo(() => {
    if (!rows) return null;
    let nuevos = 0, cambian = 0, iguales = 0, faltan = 0;
    for (const r of rows) {
      const p = bySku.get(r.sku);
      if (!p) { faltan++; continue; }
      const cur = priceOf.get(p.id)?.MXN;
      if (!cur) nuevos++;
      else if (Number(cur.price) !== r.price) cambian++;
      else iguales++;
    }
    return { nuevos, cambian, iguales, faltan };
  }, [rows, bySku, priceOf]);

  return (
    <Dialog
      open
      onClose={onClose}
      title={tr("Importar lista de precios de SPS")}
      description={tr("En SPS: Lists → Items → Price List → exportar a Excel. Se toma el precio Retail (MXN) por SKU.")}
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{tr("Cancelar")}</Button>
          <Button
            disabled={!rows?.length || pending}
            onClick={() =>
              start(async () => {
                const r = await importPriceList(rows!.map((x) => ({ sku: x.sku, price: x.price })));
                if (!r.ok) return void toast.error(r.error);
                toast.ok(`${r.data!.saved} precios guardados${r.data!.missing.length ? ` · ${r.data!.missing.length} SKU no están en el catálogo` : ""}`);
                onDone();
              })
            }
          >
            {pending ? "Guardando…" : tr("Guardar precios")}
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        <input type="file" accept=".xls,.html,.htm" onChange={(e) => void read(e.target.files?.[0])} className="text-sm" />
        {error && <Alert tone="danger">{error}</Alert>}
        {summary && (
          <ul className="space-y-1 text-sm">
            <li>{total} productos en el archivo; {rows!.length} con precio mayor a 0.</li>
            <li>{tr("Nuevos:")} <strong>{summary.nuevos}</strong> {tr("· Cambian:")} <strong>{summary.cambian}</strong> · Sin cambio: {summary.iguales}</li>
            {summary.faltan > 0 && <li className="text-warning">{summary.faltan} SKU no están en el catálogo y no se importan.</li>}
          </ul>
        )}
      </div>
    </Dialog>
  );
}
