"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { Alert, Button, Combobox, Field, Input, Notice, Select, Textarea, useToast } from "@/components/ui";
import { Badge, PageHeader } from "@/components/ui";
import { UNIT_SHORT } from "@/lib/erp/inventory";
import { money } from "../../sales/shared";
import { issuePo, savePo } from "../actions";
import type { PoLine, PoRow } from "../shared";
import type { EditorData, ProductOpt } from "./editor-data";
import { ProductDialog } from "../../lists/productos/products-view";
import { suggestSkuSupplier } from "@/lib/erp/sku-supplier";
import { useTr } from "@/lib/i18n/client";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";

type Line = { key: string; line_kind: "producto" | "cargo"; product_id: string | null; description: string; unit_code: string; qty: string; unit_cost: string; eta: string; notes: string; requisition_id: string | null; req: string | null };
let seq = 0;
const key = () => `l${++seq}`;
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Texto corto del origen de un renglón: «REQ-0007 · Pedido PED-9021» o «REQ-0009 · Reposición». */
export const reqLabel = (r: PoLine["purchase_requisitions"]) =>
  r ? `${r.folio} · ${r.source === "pedido" ? `Pedido ${r.sales_orders?.folio ?? ""}`.trim() : "Reposición"}` : null;

/** Nueva OC / OC en borrador (New Purchase Order de SPS). Al guardar queda en borrador; se emite desde la OC.
 *  Desde Requisiciones llega con renglones ya ligados (`lines` con requisition_id) y el proveedor sugerido. */
export function PoEditor({ po, lines: initialLines, data, initialSupplierId, rejectedBy }: { po: PoRow | null; lines: PoLine[]; data: EditorData; initialSupplierId?: string | null; rejectedBy?: string | null }) {
  const tr = useTr(ERP_PURCHASES);
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const firstWh = data.warehouses[0]?.id ?? "";
  const preset = !po && initialSupplierId ? data.suppliers.find((x) => x.id === initialSupplierId) : undefined;
  const defaultTax = (country: string) => {
    const has = (c: string) => data.taxes.some((t) => t.code === c);
    if (country !== "MX" && has("EXENTO")) return "EXENTO";
    return has("IVA16") ? "IVA16" : (data.taxes[0]?.code ?? "");
  };
  const [h, setH] = useState({
    supplier_id: po?.supplier_id ?? initialSupplierId ?? "",
    currency_code: po?.currency_code ?? preset?.currency ?? "USD",
    // El tipo de cambio guardado es el del dólar: solo se propone para OC en USD.
    exchange_rate: po?.exchange_rate?.toString() ?? ((preset?.currency ?? "USD") === "USD" && data.usdRate ? String(data.usdRate) : ""),
    tax_code: po?.tax_code ?? (preset ? defaultTax(preset.country) : data.taxes.find((t) => t.code === "IVA16") ? "IVA16" : (data.taxes[0]?.code ?? "")),
    payment_terms_text: po?.payment_terms_text ?? preset?.terms ?? "",
    purchase_warehouse_id: po?.purchase_warehouse_id ?? firstWh,
    ship_to_warehouse_id: po?.ship_to_warehouse_id ?? firstWh,
    supplier_so: po?.supplier_so ?? "",
    requested_ship_date: po?.requested_ship_date ?? "",
    notes: po?.notes ?? "",
    internal_notes: po?.internal_notes ?? "",
  });
  const [lines, setLines] = useState<Line[]>(
    initialLines.map((l) => ({ key: key(), line_kind: l.line_kind, product_id: l.product_id, description: l.description, unit_code: l.unit_code, qty: String(l.qty), unit_cost: l.id ? String(l.unit_cost) : "", eta: l.eta ?? "", notes: l.notes ?? "", requisition_id: l.requisition_id, req: reqLabel(l.purchase_requisitions) })),
  );
  const [adding, setAdding] = useState<string | null>(null);
  // Materiales dados de alta desde esta OC (ADR-128): se suman a la lista sin recargar la página.
  const [created, setCreated] = useState<ProductOpt[]>([]);
  const [newProduct, setNewProduct] = useState(false);
  const products = useMemo(() => [...data.products, ...created].sort((a, b) => a.name.localeCompare(b.name, "es")), [data.products, created]);
  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const rate = data.taxes.find((t) => t.code === h.tax_code)?.rate ?? 0;
  const subtotal = lines.reduce((s, l) => s + round2(Number(l.qty || 0) * Number(l.unit_cost || 0)), 0);
  const tax = round2(subtotal * rate);

  const setHead = (k: keyof typeof h) => ({ value: h[k], onChange: (e: { target: { value: string } }) => setH((x) => ({ ...x, [k]: e.target.value })) });
  // Al cambiar de moneda, el tipo del dólar que propusimos no sirve para otra: se quita (y se propone si vuelve a USD).
  // Un tipo escrito a mano se respeta.
  const usd = data.usdRate ? String(data.usdRate) : "";
  const rateFor = (cur: string, x: typeof h) =>
    cur === x.currency_code ? x.exchange_rate : cur === "USD" ? (x.exchange_rate || usd) : x.exchange_rate === usd ? "" : x.exchange_rate;
  const setCurrency = (cur: string) => setH((x) => ({ ...x, currency_code: cur, exchange_rate: rateFor(cur, x) }));
  const setLine = (k: string, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === k ? { ...l, ...patch } : l)));

  const pickSupplier = (id: string | null) => {
    const s = data.suppliers.find((x) => x.id === id);
    setH((x) => ({
      ...x,
      supplier_id: id ?? "",
      currency_code: s && !po ? s.currency : x.currency_code,
      exchange_rate: s && !po ? rateFor(s.currency, x) : x.exchange_rate,
      payment_terms_text: s && !x.payment_terms_text ? (s.terms ?? "") : x.payment_terms_text,
      // OC nueva a proveedor extranjero: empieza Exenta (como «Tax-Exempt» de SPS); el IVA de importación
      // se paga en aduana con el pedimento. Se puede cambiar a mano.
      tax_code: s && !po ? defaultTax(s.country) : x.tax_code,
    }));
  };
  const addProduct = (id: string | null, from: ProductOpt | null = null) => {
    const p = from ?? (id ? productById.get(id) : null);
    setAdding(null);
    if (!p) return;
    setLines((ls) => [...ls, { key: key(), line_kind: "producto", product_id: p.id, description: p.name, unit_code: p.unit_code, qty: "", unit_cost: "", eta: "", notes: "", requisition_id: null, req: null }]);
  };
  const addCharge = () => setLines((ls) => [...ls, { key: key(), line_kind: "cargo", product_id: null, description: "", unit_code: data.units.includes("PZA") ? "PZA" : data.units[0], qty: "1", unit_cost: "", eta: "", notes: "", requisition_id: null, req: null }]);

  const payload = () => ({
    ...h,
    exchange_rate: h.currency_code === "MXN" ? null : h.exchange_rate,
    sales_order_id: po?.sales_order_id ?? null,
    lines: lines.map((l) => ({ line_kind: l.line_kind, product_id: l.product_id, description: l.description, unit_code: l.unit_code, qty: l.qty, unit_cost: l.unit_cost, eta: l.eta, notes: l.notes, requisition_id: l.requisition_id })),
  });
  // Emitir = aprobar la OC: primero se guarda lo que esté en pantalla y luego se emite (erp_po_issue valida permisos).
  const issue = () =>
    start(async () => {
      if (!po) return;
      const r = await savePo(po.id, payload());
      if (!r.ok) return void toast.error(r.error);
      const i = await issuePo(po.id);
      if (!i.ok) return void toast.error(i.error);
      toast.ok(i.data?.status === "por_autorizar" ? tr("OC enviada a autorizar") : "OC emitida");
      router.refresh();
    });
  const save = () =>
    start(async () => {
      const r = await savePo(po?.id ?? null, payload());
      if (!r.ok) return void toast.error(r.error);
      toast.ok(po ? "OC guardada" : tr("OC creada en borrador"));
      router.replace(`/erp/purchases/ordenes/${r.data!.id}`);
      router.refresh();
    });

  return (
    <div className="space-y-5">
      <PageHeader
        back={{ href: po ? `/erp/purchases/ordenes/${po.id}` : "/erp/purchases/ordenes", label: po ? tr("OC {folio}", { folio: po.folio }) : tr("Órdenes de compra") }}
        title={po ? <>{tr("Orden de compra")} <span className="tabular-nums">{po.folio}</span></> : tr("Nueva orden de compra")}
        status={po ? <Badge tone="neutral">{tr("Borrador")}</Badge> : undefined}
        lead={po ? undefined : tr("Elige el proveedor, agrega el material y guárdala como borrador; después se manda a autorizar.")}
      />
      {po?.rejected_at && po.reject_reason && (
        <Alert tone="warning">{tr("Rechazada por {name}: {reason}", { name: rejectedBy ?? "—", reason: po.reject_reason })}</Alert>
      )}
      {!data.suppliers.length && <Alert tone="warning">{tr("No hay proveedores activos. Da de alta uno en Compras → Proveedores.")}</Alert>}

      <section className="grid gap-4 rounded-2xl border border-(--border-card) p-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="sm:col-span-2">
          <Combobox label={tr("Proveedor *")} searchable value={h.supplier_id || null} onChange={pickSupplier} placeholder={tr("Elige el proveedor…")} options={data.suppliers.map((s) => ({ value: s.id, label: s.name, hint: s.kind === "servicios" ? "Servicios" : undefined }))} />
        </div>
        <Field label={tr("SO del proveedor")} htmlFor="po-sso" hint={tr("Su número de pedido o proforma.")}><Input id="po-sso" maxLength={80} {...setHead("supplier_so")} /></Field>
        <Field label={tr("Embarque solicitado")} htmlFor="po-ship"><Input id="po-ship" type="date" {...setHead("requested_ship_date")} /></Field>
        <Field label={tr("Moneda")} htmlFor="po-cur">
          <Select id="po-cur" value={h.currency_code} onChange={(e) => setCurrency(e.target.value)}><option>{tr("USD")}</option><option>{tr("EUR")}</option><option>{tr("MXN")}</option></Select>
        </Field>
        {h.currency_code !== "MXN" && (
          <Field label={tr("Tipo de cambio (MXN por {currency_code})", { currency_code: h.currency_code })} htmlFor="po-rate"><Input id="po-rate" inputMode="decimal" {...setHead("exchange_rate")} /></Field>
        )}
        <Field label={tr("Impuesto")} htmlFor="po-tax" hint={(data.suppliers.find((x) => x.id === h.supplier_id)?.country ?? "MX") !== "MX" ? tr("Proveedor extranjero: empieza Exenta (el IVA de importación va en el pedimento).") : undefined}>
          <Select id="po-tax" {...setHead("tax_code")}>{data.taxes.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}</Select>
        </Field>
        <Field label={tr("Ubicación de compra")} htmlFor="po-pwh">
          <Select id="po-pwh" {...setHead("purchase_warehouse_id")}>{data.warehouses.map((w) => <option key={w.id} value={w.id}>{w.code} · {w.name}</option>)}</Select>
        </Field>
        <Field label={tr("Enviar a")} htmlFor="po-swh">
          <Select id="po-swh" {...setHead("ship_to_warehouse_id")}>{data.warehouses.map((w) => <option key={w.id} value={w.id}>{w.code} · {w.name}</option>)}</Select>
        </Field>
        <Field label={tr("Condiciones de pago")} htmlFor="po-terms" className="sm:col-span-2 lg:col-span-3" hint={tr("Tal como las acordó el proveedor.")}><Input id="po-terms" maxLength={200} {...setHead("payment_terms_text")} /></Field>
      </section>

      <section className="space-y-3">
        <div className="overflow-x-auto rounded-2xl border border-(--border-card)">
          <table className="w-full min-w-[880px] text-xs">
            <thead className="bg-(--surface-subtle) text-(--ink-muted)">
              <tr>
                <th className="px-3 py-2 text-left font-medium">{tr("Producto / concepto")}</th>
                <th className="w-24 px-3 py-2 text-left font-medium">{tr("Unidad")}</th>
                <th className="w-28 px-3 py-2 text-right font-medium">{tr("Cantidad")}</th>
                <th className="w-32 px-3 py-2 text-right font-medium">{tr("Costo unitario")}</th>
                <th className="w-36 px-3 py-2 text-left font-medium">{tr("ETA")}</th>
                <th className="w-32 px-3 py-2 text-right font-medium">{tr("Importe")}</th>
                <th className="w-10" />
              </tr>
            </thead>
            <tbody className="divide-y divide-(--border-card)">
              {lines.map((l) => {
                const p = l.product_id ? productById.get(l.product_id) : null;
                return (
                  <tr key={l.key} className="align-top">
                    <td className="px-3 py-2">
                      <Input aria-label={tr("Descripción")} maxLength={300} value={l.description} placeholder={l.line_kind === "cargo" ? "Cargo: racks, muestras, flete…" : ""} onChange={(e) => setLine(l.key, { description: e.target.value })} />
                      {p && <span className="mt-1 block font-mono text-(--ink-muted)">{p.sku}</span>}
                      {l.req && <span className="mt-1 block text-(--ink-muted)">{l.req}</span>}
                      {l.line_kind === "cargo" && <span className="mt-1 block text-(--ink-muted)">{tr("Cargo (no entra al inventario)")}</span>}
                    </td>
                    <td className="px-3 py-2">
                      {l.line_kind === "producto" ? (
                        <span className="inline-block pt-3">{UNIT_SHORT[l.unit_code] ?? l.unit_code}</span>
                      ) : (
                        <Select aria-label={tr("Unidad")} value={l.unit_code} onChange={(e) => setLine(l.key, { unit_code: e.target.value })}>{data.units.map((u) => <option key={u} value={u}>{UNIT_SHORT[u] ?? u}</option>)}</Select>
                      )}
                    </td>
                    <td className="px-3 py-2"><Input aria-label={tr("Cantidad")} inputMode="decimal" className="text-right" value={l.qty} onChange={(e) => setLine(l.key, { qty: e.target.value })} /></td>
                    <td className="px-3 py-2"><Input aria-label={tr("Costo unitario")} inputMode="decimal" className="text-right" value={l.unit_cost} onChange={(e) => setLine(l.key, { unit_cost: e.target.value })} /></td>
                    <td className="px-3 py-2"><Input aria-label={tr("ETA")} type="date" value={l.eta} onChange={(e) => setLine(l.key, { eta: e.target.value })} /></td>
                    <td className="px-3 py-2 pt-5 text-right tabular-nums">{money(round2(Number(l.qty || 0) * Number(l.unit_cost || 0)), h.currency_code)}</td>
                    <td className="px-1 py-2 pt-4"><Button size="sm" variant="ghost" aria-label={tr("Quitar renglón")} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>×</Button></td>
                  </tr>
                );
              })}
              {!lines.length && <tr><td colSpan={7} className="px-3 py-6 text-center text-(--ink-muted)">{tr("Agrega productos del catálogo o cargos.")}</td></tr>}
            </tbody>
            <tfoot className="text-(--ink)">
              <tr className="border-t border-(--border-card)"><td colSpan={5} className="px-3 py-1.5 text-right text-(--ink-muted)">{tr("Subtotal")}</td><td className="px-3 py-1.5 text-right tabular-nums">{money(subtotal, h.currency_code)}</td><td /></tr>
              <tr><td colSpan={5} className="px-3 py-1.5 text-right text-(--ink-muted)">{tr("Impuesto")}</td><td className="px-3 py-1.5 text-right tabular-nums">{money(tax, h.currency_code)}</td><td /></tr>
              <tr className="font-semibold"><td colSpan={5} className="px-3 py-1.5 text-right">{tr("Total")}</td><td className="px-3 py-1.5 text-right tabular-nums">{money(subtotal + tax, h.currency_code)}</td><td /></tr>
            </tfoot>
          </table>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="w-full max-w-md">
            <Combobox label={tr("Agregar producto")} placeholder={tr("+ Agregar producto del catálogo…")} searchable value={adding} onChange={addProduct} options={products.map((p) => ({ value: p.id, label: p.name, hint: p.sku, keywords: `${p.sku} ${p.name}` }))} />
          </div>
          {data.productForm && <Button size="sm" variant="ghost" onClick={() => setNewProduct(true)}>{tr("+ Material nuevo")}</Button>}
          <Button size="sm" variant="ghost" onClick={addCharge}>{tr("+ Cargo (racks, muestras…)")}</Button>
        </div>
        {newProduct && data.productForm && (() => {
          const supplierName = data.suppliers.find((x) => x.id === h.supplier_id)?.name ?? null;
          const skuSupplier = suggestSkuSupplier(data.productForm.skuCodes, supplierName);
          return (
            <ProductDialog
              product={null}
              stock={undefined}
              prices={[]}
              units={data.productForm.units}
              currencies={data.productForm.currencies}
              canManage
              canSeePrices={false}
              skuCodes={data.productForm.skuCodes}
              fractions={data.productForm.fractions}
              taxDefaults={data.productForm.taxDefaults}
              remoteNotice={false}
              createLabel={tr("Crear y agregar a la OC")}
              seed={skuSupplier ? { sku_supplier: skuSupplier } : undefined}
              intro={
                <Notice tone="info" title={tr("Se agrega a esta OC al crearlo")}>
                  {skuSupplier
                    ? tr("El proveedor del SKU viene de {s}; cámbialo si no corresponde. Queda en el catálogo para todos.", { s: supplierName ?? "" })
                    : tr("Elige el proveedor del SKU de la lista. Queda en el catálogo para todos.")}
                </Notice>
              }
              onClose={() => setNewProduct(false)}
              onSaved={(row) => {
                const opt: ProductOpt = { id: row.id, sku: row.sku, name: row.name, unit_code: row.unit_code };
                setCreated((c) => [...c, opt]);
                addProduct(null, opt);
                setNewProduct(false);
                toast.ok(tr("{n} quedó en el catálogo y en la OC", { n: row.name }));
              }}
              onPrice={() => {}}
            />
          );
        })()}
      </section>

      <section className="grid gap-4 sm:grid-cols-2">
        <Field label={tr("Notas para el proveedor")} htmlFor="po-notes"><Textarea id="po-notes" rows={3} maxLength={2000} {...setHead("notes")} /></Field>
        <Field label={tr("Notas internas")} htmlFor="po-inotes"><Textarea id="po-inotes" rows={3} maxLength={2000} {...setHead("internal_notes")} /></Field>
      </section>

      <div className="sticky bottom-0 -mx-4 flex items-center justify-between gap-2 border-t border-(--border-card) bg-white/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6">
        <p className="text-xs text-(--ink-muted)">{po ? tr("Al emitirla, según su total en pesos queda emitida o pasa a autorización.") : tr("Se guarda en borrador; después la emites desde aquí.")}</p>
        <div className="flex gap-2">
          <Button variant={po ? "secondary" : "primary"} disabled={pending || !h.supplier_id || !lines.length} onClick={save}>{po ? tr("Guardar cambios") : "Crear OC"}</Button>
          {po && <Button disabled={pending || !h.supplier_id || !lines.length} onClick={issue}>{tr("Emitir OC")}</Button>}
        </div>
      </div>
    </div>
  );
}
