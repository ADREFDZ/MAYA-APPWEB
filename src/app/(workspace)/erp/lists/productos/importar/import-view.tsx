"use client";

import { BackButton } from "@/components/layout/back-link";
import { useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Alert, Badge, Button, EmptyRow, SegmentedControl, Table, TD, TH, THead, TR, useToast } from "@/components/ui";
import { PRODUCT_TYPE_LABEL, STOCK_KIND_LABEL, type ProductType, type StockKind } from "@/lib/erp/inventory";
import { catalogQuality, parseSpsCatalog, previewImport, type ExistingProduct, type SpsParseResult, type SpsProduct } from "@/lib/erp/sps-catalog";
import { importSpsCatalog } from "../actions";
import { useTrLoose } from "@/lib/i18n/client";
import { ERP_LABELS } from "@/lib/i18n/phrases/erp-labels";
import { useTr } from "@/lib/i18n/client";
import { ERP_LISTS } from "@/lib/i18n/phrases/erp-lists";
import { dateFormat } from "@/lib/i18n/format";

export type ImportLog = { id: string; report: string | null; file_name: string | null; rows_total: number; inserted: number; updated: number; unchanged: number; created_at: string };

const FIELD_LABEL: Record<string, string> = {
  name: "Nombre", aliases: "Alias", product_type: "Tipo", stock_kind: "Existencia", category: "Categoría", material: "Material",
  collection: "Colección", finish: "Acabado", origin: "Origen", thickness_mm: "Espesor", default_length_cm: "Largo",
  default_width_cm: "Ancho", color: "Color", sps_supplier_name: "Proveedor", reorder_min_qty: "Mínimo", notes: "Notas",
};
type Tab = "nuevos" | "actualizados" | "duplicados" | "errores";
const SHOW = 200;
const dateFmt = dateFormat({ dateStyle: "medium", timeStyle: "short", timeZone: "America/Mexico_City" });

export function ImportView({ existing, imports }: { existing: ExistingProduct[]; imports: ImportLog[] }) {
  const tr = useTr(ERP_LISTS);
  const tl = useTrLoose(ERP_LABELS);
  const toast = useToast();
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [parsed, setParsed] = useState<SpsParseResult | null>(null);
  const [reading, setReading] = useState(false);
  const [tab, setTab] = useState<Tab>("nuevos");
  const [pending, start] = useTransition();

  const preview = useMemo(() => (parsed ? previewImport(parsed.products, existing) : null), [parsed, existing]);

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) return void toast.error(tr("El archivo pesa más de 20 MB."));
    setReading(true);
    try {
      const text = await file.text();
      const result = parseSpsCatalog(text);
      setFileName(file.name);
      setParsed(result);
      if (!result.report) toast.error(tr("No se encontró la tabla de productos. Sube el archivo tal como lo exporta SPS (no lo vuelvas a guardar en Excel)."));
      else setTab(result.products.length ? "nuevos" : "errores");
    } catch {
      toast.error(tr("No se pudo leer el archivo."));
    } finally {
      setReading(false);
      if (input.current) input.current.value = "";
    }
  };

  const quality = useMemo(() => (parsed?.products.length ? catalogQuality(parsed.products) : []), [parsed]);
  const toWrite = preview ? preview.nuevos.length + preview.actualizados.length : 0;

  const confirm = () =>
    start(async () => {
      if (!parsed?.report || !fileName) return;
      const r = await importSpsCatalog({ fileName, report: parsed.report, rows: parsed.products });
      if (!r.ok) return void toast.error(r.error);
      toast.ok(tr("Listo: {inserted} nuevos, {updated} actualizados, {unchanged} sin cambios.", { inserted: r.data!.inserted, updated: r.data!.updated, unchanged: r.data!.unchanged }));
      router.push("/erp/lists/productos");
      router.refresh();
    });

  return (
    <div className="space-y-5">
      <section className="flex flex-wrap items-center gap-4 rounded-3xl bg-white p-5 shadow-[0_1px_2px_rgba(37,37,37,0.04),0_8px_24px_rgba(37,37,37,0.05)]">
        <div className="min-w-[260px] flex-1 space-y-1">
          <h2 className="text-base font-medium text-(--ink)">{tr("Archivo de SPS")}</h2>
          <p className="text-sm text-(--ink-muted)">
            En SPS: <strong className="font-medium text-(--ink)">{tr("Inventory → Product Catalogue → All Products → Export to Excel")}</strong>. También sirve el reporte
            completo <em>{tr("Export Products")}</em>, que además trae acabado, espesor, color, medidas y stock de seguridad.
          </p>
          {fileName && <p className="text-xs text-(--ink-muted)">Archivo: {fileName}</p>}
        </div>
        <input ref={input} type="file" accept=".xls,.html,.htm" className="sr-only" onChange={(e) => void onFile(e.target.files?.[0])} aria-label={tr("Elegir archivo de SPS")} />
        <Button variant={parsed ? "secondary" : "primary"} onClick={() => input.current?.click()} disabled={reading || pending}>
          {reading ? "Leyendo…" : parsed ? "Elegir otro archivo" : "Elegir archivo"}
        </Button>
      </section>

      {parsed?.report && preview && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label={tr("Nuevos")} value={preview.nuevos.length} hint={tr("Se agregan al catálogo")} />
            <Stat label={tr("Se actualizan")} value={preview.actualizados.length} hint={tr("Mismo SKU, algún dato cambió")} />
            <Stat label={tr("Sin cambios")} value={preview.sinCambios} hint={tr("Ya estaban igual")} />
            <Stat label={tr("Para revisar")} value={preview.posiblesDuplicados.length + parsed.errors.length} hint={tr("Posibles repetidos y filas con error")} tone={preview.posiblesDuplicados.length + parsed.errors.length ? "warning" : undefined} />
          </div>

          {quality.length > 0 && (
            <Alert tone="info">
              Calidad de datos (mismas revisiones que la importación definitiva): {quality.map((q) => `${q.label} · ${q.skus.length}`).join(" · ")}. Se importan
              igual; complétalos en SPS antes del corte o aquí en la ficha del producto.
            </Alert>
          )}

          {preview.posiblesDuplicados.length > 0 && (
            <Alert tone="warning">
              {preview.posiblesDuplicados.length === 1 ? "Un producto tiene" : `${preview.posiblesDuplicados.length} productos tienen`} el mismo nombre que otro con SKU distinto. Se importan
              igual (en SPS son productos separados); revísalos en la pestaña «Posibles repetidos» y archiva el que sobre.
            </Alert>
          )}

          <div className="overflow-x-auto">
            <SegmentedControl
              label={tr("Detalle")}
              size="sm"
              value={tab}
              onChange={setTab}
              options={[
                { value: "nuevos", label: `Nuevos · ${preview.nuevos.length}` },
                { value: "actualizados", label: `Se actualizan · ${preview.actualizados.length}` },
                { value: "duplicados", label: `Posibles repetidos · ${preview.posiblesDuplicados.length}` },
                { value: "errores", label: tr("No se importan · {errors}", { errors: parsed.errors.length }) },
              ]}
            />
          </div>

          {tab === "nuevos" && <ProductsTable rows={preview.nuevos} empty="No hay productos nuevos." />}
          {tab === "actualizados" && (
            <ProductsTable
              rows={preview.actualizados.map((a) => a.product)}
              extra={(p) => preview.actualizados.find((a) => a.product.sku === p.sku)?.changes.map((c) => tl(FIELD_LABEL[c]) ?? c).join(", ")}
              extraLabel={tr("Qué cambia")}
              empty={tr("Ningún producto existente cambia.")}
            />
          )}
          {tab === "duplicados" && (
            <Table>
              <THead><tr><TH>{tr("SKU")}</TH><TH>{tr("Producto")}</TH><TH>{tr("Mismo nombre que el SKU")}</TH></tr></THead>
              <tbody>
                {preview.posiblesDuplicados.map((d) => (
                  <TR key={d.sku}><TD className="font-mono text-xs">{d.sku}</TD><TD>{d.name}</TD><TD className="font-mono text-xs">{d.with}</TD></TR>
                ))}
                {!preview.posiblesDuplicados.length && <EmptyRow colSpan={3}>{tr("No se encontraron nombres repetidos.")}</EmptyRow>}
              </tbody>
            </Table>
          )}
          {tab === "errores" && (
            <Table>
              <THead><tr><TH>{tr("Renglón")}</TH><TH>{tr("SKU")}</TH><TH>{tr("Motivo")}</TH></tr></THead>
              <tbody>
                {[...parsed.errors, ...parsed.warnings].map((e, i) => (
                  <TR key={i}><TD className="tabular-nums">{e.row}</TD><TD className="font-mono text-xs">{e.sku ?? "—"}</TD><TD>{e.message}</TD></TR>
                ))}
                {!parsed.errors.length && !parsed.warnings.length && <EmptyRow colSpan={3}>{tr("Todas las filas se pueden importar.")}</EmptyRow>}
              </tbody>
            </Table>
          )}

          <div className="sticky bottom-4 flex flex-wrap items-center justify-end gap-3 rounded-full bg-white/90 p-2 pl-5 shadow-[0_8px_24px_rgba(37,37,37,0.08)] backdrop-blur">
            <span className="mr-auto text-sm text-(--ink-muted)">
              {toWrite ? tr("Se guardarán {toWrite} productos. Precios, notas y mínimos capturados en MAYA no se tocan.", { toWrite: toWrite }) : tr("No hay nada nuevo que guardar.")}
            </span>
            <BackButton fallback="/erp/lists/productos">{tr("Cancelar")}</BackButton>
            <Button onClick={confirm} disabled={pending || !toWrite}>{pending ? "Importando…" : `Importar ${toWrite || ""}`.trim()}</Button>
          </div>
        </>
      )}

      <section className="space-y-2">
        <h2 className="text-sm font-medium text-(--ink)">{tr("Importaciones anteriores")}</h2>
        <Table>
          <THead><tr><TH>{tr("Fecha")}</TH><TH>{tr("Archivo")}</TH><TH className="text-right">{tr("Filas")}</TH><TH className="text-right">{tr("Nuevos")}</TH><TH className="text-right">{tr("Actualizados")}</TH><TH className="text-right">{tr("Sin cambios")}</TH></tr></THead>
          <tbody>
            {imports.map((i) => (
              <TR key={i.id}>
                <TD>{dateFmt.format(new Date(i.created_at))}</TD>
                <TD>{i.file_name ?? "—"}</TD>
                <TD className="text-right tabular-nums">{i.rows_total}</TD>
                <TD className="text-right tabular-nums">{i.inserted}</TD>
                <TD className="text-right tabular-nums">{i.updated}</TD>
                <TD className="text-right tabular-nums">{i.unchanged}</TD>
              </TR>
            ))}
            {!imports.length && <EmptyRow colSpan={6}>{tr("Todavía no se ha importado nada.")}</EmptyRow>}
          </tbody>
        </Table>
      </section>
    </div>
  );
}

function Stat({ label, value, hint, tone }: { label: string; value: number; hint: string; tone?: "warning" }) {
  return (
    <div className="rounded-3xl bg-white p-4 shadow-[0_1px_2px_rgba(37,37,37,0.04),0_8px_24px_rgba(37,37,37,0.05)]">
      <p className="text-xs text-(--ink-muted)">{label}</p>
      <p className={tone === "warning" ? "text-2xl font-medium tabular-nums text-warning" : "text-2xl font-medium tabular-nums text-(--ink)"}>{value.toLocaleString("es-MX")}</p>
      <p className="text-xs text-(--ink-muted)">{hint}</p>
    </div>
  );
}

function ProductsTable({ rows, empty, extra, extraLabel }: { rows: SpsProduct[]; empty: string; extra?: (p: SpsProduct) => string | undefined; extraLabel?: string }) {
  const tr = useTr(ERP_LISTS);
  const tl = useTrLoose(ERP_LABELS);
  return (
    <>
      <Table>
        <THead>
          <tr>
            <TH>{tr("SKU")}</TH>
            <TH>{tr("Producto")}</TH>
            <TH>{tr("Tipo")}</TH>
            <TH>{tr("Cómo se maneja")}</TH>
            <TH>{tr("Material")}</TH>
            <TH>{tr("Acabado")}</TH>
            <TH>{tr("Origen")}</TH>
            {extra && <TH>{extraLabel}</TH>}
          </tr>
        </THead>
        <tbody>
          {rows.slice(0, SHOW).map((p) => (
            <TR key={p.sku}>
              <TD className="font-mono text-xs text-(--ink-muted)">{p.sku}</TD>
              <TD>
                <span className="text-(--ink)">{p.name}</span>
                {p.collection && <span className="block text-xs text-(--ink-muted)">{p.collection}</span>}
              </TD>
              <TD><Badge>{tl(PRODUCT_TYPE_LABEL[p.product_type as ProductType])}</Badge></TD>
              <TD>{tl(STOCK_KIND_LABEL[p.stock_kind as StockKind])}</TD>
              <TD>{p.material ?? "—"}</TD>
              <TD>{p.finish ?? "—"}</TD>
              <TD>{p.origin ?? "—"}</TD>
              {extra && <TD className="text-xs">{extra(p)}</TD>}
            </TR>
          ))}
          {!rows.length && <EmptyRow colSpan={extra ? 8 : 7}>{empty}</EmptyRow>}
        </tbody>
      </Table>
      {rows.length > SHOW && <p className="text-center text-xs text-(--ink-muted)">Se muestran {SHOW} de {rows.length}; se importan todos.</p>}
    </>
  );
}
