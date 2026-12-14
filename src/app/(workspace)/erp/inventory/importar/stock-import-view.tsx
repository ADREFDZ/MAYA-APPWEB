"use client";

import { BackButton } from "@/components/layout/back-link";
import { useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Alert, Button, EmptyRow, SegmentedControl, Table, TD, TH, THead, TR, useToast } from "@/components/ui";
import { formatMoney, formatQty } from "@/lib/erp/inventory";
import { parseSpsStock, previewStockImport, type CatalogRef, type ExistingUnit, type SpsStockParse, type SpsStockRow } from "@/lib/erp/sps-inventory";
import { readXlsxFirstSheet } from "@/lib/erp/xlsx-lite";
import { importSpsStock } from "./actions";
import { useTr } from "@/lib/i18n/client";
import { ERP_INVENTORY } from "@/lib/i18n/phrases/erp-inventory";
import { dateFormat } from "@/lib/i18n/format";

export type StockImportLog = { id: string; file_name: string | null; rows_total: number; inserted: number; updated: number; unchanged: number; skipped: number; created_at: string };

type Tab = "nuevas" | "actualizadas" | "rechazadas" | "solo";
const SHOW = 200;
const dateFmt = dateFormat({ dateStyle: "medium", timeStyle: "short", timeZone: "America/Mexico_City" });
const card = "rounded-3xl bg-white p-4 shadow-[0_1px_2px_rgba(37,37,37,0.04),0_8px_24px_rgba(37,37,37,0.05)]";

export function StockImportView({
  catalog,
  existing,
  imports,
  canSeeCosts,
}: {
  catalog: CatalogRef[];
  existing: ExistingUnit[];
  imports: StockImportLog[];
  canSeeCosts: boolean;
}) {
  const tr = useTr(ERP_INVENTORY);
  const toast = useToast();
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [parsed, setParsed] = useState<SpsStockParse | null>(null);
  const [reading, setReading] = useState(false);
  const [tab, setTab] = useState<Tab>("nuevas");
  const [pending, start] = useTransition();

  const preview = useMemo(() => (parsed?.ok ? previewStockImport(parsed.rows, catalog, existing) : null), [parsed, catalog, existing]);
  const rejected = useMemo(() => (preview && parsed ? [...parsed.errors, ...preview.rechazadas] : []), [preview, parsed]);
  const valid = useMemo(() => {
    if (!preview || !parsed) return [];
    const bad = new Set(preview.rechazadas.map((r) => r.serial));
    return parsed.rows.filter((r) => !bad.has(r.serial));
  }, [preview, parsed]);

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 30 * 1024 * 1024) return void toast.error(tr("El archivo pesa más de 30 MB."));
    setReading(true);
    try {
      const table = await readXlsxFirstSheet(await file.arrayBuffer());
      const result = parseSpsStock(table);
      setFileName(file.name);
      setParsed(result);
      if (!result.ok) toast.error(tr("No se encontró la tabla de placas. Usa el reporte «Inventory Instock Valuation» en modo Detail, exportado a Excel."));
      else setTab("nuevas");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tr("No se pudo leer el archivo."));
    } finally {
      setReading(false);
      if (input.current) input.current.value = "";
    }
  };

  const toWrite = preview ? preview.nuevas.length + preview.actualizadas.length : 0;
  const confirm = () =>
    start(async () => {
      if (!fileName || !valid.length) return;
      const r = await importSpsStock({ fileName, rows: valid }); // el servidor descarta lo que no necesita (nombre)
      if (!r.ok) return void toast.error(r.error);
      toast.ok(tr("Listo: {inserted} placas nuevas, {updated} actualizadas, {unchanged} sin cambios.", { inserted: r.data.inserted, updated: r.data.updated, unchanged: r.data.unchanged }));
      router.push("/erp/inventory/busqueda");
      router.refresh();
    });

  return (
    <div className="space-y-5">
      <section className={`${card} flex flex-wrap items-center gap-4 p-5`}>
        <div className="min-w-[260px] flex-1 space-y-1">
          <h2 className="text-base font-medium text-(--ink)">{tr("Reporte de SPS")}</h2>
          <p className="text-sm text-(--ink-muted)">
            En SPS: <strong className="font-medium text-(--ink)">{tr("Reports → 151 · Inventory Instock Valuation (as of)")}</strong>, Location MAYA STONE IMPORTS,
            modo <strong className="font-medium text-(--ink)">{tr("Detail")}</strong>, sin filtros, y exportar a Excel. Trae una fila por placa con su serie.
          </p>
          {fileName && <p className="text-xs text-(--ink-muted)">Archivo: {fileName}</p>}
        </div>
        <input ref={input} type="file" accept=".xlsx" className="sr-only" onChange={(e) => void onFile(e.target.files?.[0])} aria-label={tr("Elegir reporte de SPS")} />
        <Button variant={parsed ? "secondary" : "primary"} onClick={() => input.current?.click()} disabled={reading || pending}>
          {reading ? "Leyendo…" : parsed ? "Elegir otro archivo" : "Elegir archivo"}
        </Button>
      </section>

      {preview && parsed && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label={tr("Placas nuevas")} value={preview.nuevas.length} hint={tr("Se dan de alta")} />
            <Stat label={tr("Se actualizan")} value={preview.actualizadas.length} hint={tr("Misma serie, algo cambió")} />
            <Stat label={tr("Sin cambios")} value={preview.sinCambios} hint={tr("Ya estaban igual")} />
            <Stat label={tr("No se importan")} value={rejected.length} hint={tr("Cantidad en 0, sin SKU o unidad distinta")} tone={rejected.length ? "warning" : undefined} />
          </div>
          <p className="text-sm text-(--ink-muted)">
            Existencia en el archivo: <strong className="font-medium text-(--ink)">{formatQty(preview.totales.m2, "M2")}</strong>
            {preview.totales.piezas ? ` y ${formatQty(preview.totales.piezas, "PZA")}` : ""} en {preview.totales.placas.toLocaleString("es-MX")} series
            {canSeeCosts ? ` · valor aterrizado ${formatMoney(preview.totales.landed, "MXN")}` : ""}. Todo entra al showroom de León.
          </p>
          {preview.soloEnMaya.length > 0 && (
            <Alert tone="warning">
              {preview.soloEnMaya.length} placas tienen existencia en MAYA pero ya no vienen en el reporte (posible venta o baja en SPS). No se tocan; revísalas en la pestaña «Solo en MAYA».
            </Alert>
          )}

          <div className="overflow-x-auto">
            <SegmentedControl
              label={tr("Detalle")}
              size="sm"
              value={tab}
              onChange={setTab}
              options={[
                { value: "nuevas", label: `Nuevas · ${preview.nuevas.length}` },
                { value: "actualizadas", label: `Se actualizan · ${preview.actualizadas.length}` },
                { value: "rechazadas", label: tr("No se importan · {rejected}", { rejected: rejected.length }) },
                { value: "solo", label: tr("Solo en MAYA · {soloEnMaya}", { soloEnMaya: preview.soloEnMaya.length }) },
              ]}
            />
          </div>

          {tab === "nuevas" && <UnitsTable rows={preview.nuevas} canSeeCosts={canSeeCosts} empty="No hay placas nuevas." />}
          {tab === "actualizadas" && (
            <UnitsTable
              rows={preview.actualizadas.map((a) => a.row)}
              canSeeCosts={canSeeCosts}
              extra={(r) => preview.actualizadas.find((a) => a.row.serial === r.serial)?.changes.join(", ")}
              empty="Ninguna placa cambia."
            />
          )}
          {tab === "rechazadas" && (
            <Table>
              <THead><tr><TH>{tr("Renglón")}</TH><TH>{tr("Serie")}</TH><TH>{tr("SKU")}</TH><TH>{tr("Motivo")}</TH></tr></THead>
              <tbody>
                {rejected.map((e, i) => (
                  <TR key={i}><TD className="tabular-nums">{e.row || "—"}</TD><TD className="font-mono text-xs">{e.serial ?? "—"}</TD><TD className="font-mono text-xs">{e.sku ?? "—"}</TD><TD>{e.message}</TD></TR>
                ))}
                {!rejected.length && <EmptyRow colSpan={4}>{tr("Todas las placas se pueden importar.")}</EmptyRow>}
              </tbody>
            </Table>
          )}
          {tab === "solo" && (
            <Table>
              <THead><tr><TH>{tr("Serie")}</TH><TH>{tr("SKU")}</TH><TH>{tr("Bloque")}</TH><TH className="text-right">{tr("Existencia en MAYA")}</TH></tr></THead>
              <tbody>
                {preview.soloEnMaya.slice(0, SHOW).map((u) => (
                  <TR key={u.serial}><TD className="font-mono text-xs">{u.serial}</TD><TD className="font-mono text-xs">{u.sku}</TD><TD>{u.block ?? "—"}</TD><TD className="text-right tabular-nums">{Number(u.qty_on_hand)}</TD></TR>
                ))}
                {!preview.soloEnMaya.length && <EmptyRow colSpan={4}>{tr("Todas las placas de MAYA vienen en el reporte.")}</EmptyRow>}
              </tbody>
            </Table>
          )}

          <div className="sticky bottom-4 flex flex-wrap items-center justify-end gap-3 rounded-full bg-white/90 p-2 pl-5 shadow-[0_8px_24px_rgba(37,37,37,0.08)] backdrop-blur">
            <span className="mr-auto text-sm text-(--ink-muted)">
              {toWrite ? tr("Se guardarán {toWrite} placas. Cada alta o ajuste queda en la bitácora.", { toWrite: toWrite }) : tr("No hay nada nuevo que guardar.")}
            </span>
            <BackButton fallback="/erp/inventory/busqueda">{tr("Cancelar")}</BackButton>
            <Button onClick={confirm} disabled={pending || !toWrite}>{pending ? "Importando…" : `Importar ${toWrite || ""}`.trim()}</Button>
          </div>
        </>
      )}

      <section className="space-y-2">
        <h2 className="text-sm font-medium text-(--ink)">{tr("Importaciones anteriores")}</h2>
        <Table>
          <THead><tr><TH>{tr("Fecha")}</TH><TH>{tr("Archivo")}</TH><TH className="text-right">{tr("Filas")}</TH><TH className="text-right">{tr("Nuevas")}</TH><TH className="text-right">{tr("Actualizadas")}</TH><TH className="text-right">{tr("Sin cambios")}</TH><TH className="text-right">{tr("No importadas")}</TH></tr></THead>
          <tbody>
            {imports.map((i) => (
              <TR key={i.id}>
                <TD>{dateFmt.format(new Date(i.created_at))}</TD>
                <TD>{i.file_name ?? "—"}</TD>
                <TD className="text-right tabular-nums">{i.rows_total}</TD>
                <TD className="text-right tabular-nums">{i.inserted}</TD>
                <TD className="text-right tabular-nums">{i.updated}</TD>
                <TD className="text-right tabular-nums">{i.unchanged}</TD>
                <TD className="text-right tabular-nums">{i.skipped}</TD>
              </TR>
            ))}
            {!imports.length && <EmptyRow colSpan={7}>{tr("Todavía no se ha importado inventario.")}</EmptyRow>}
          </tbody>
        </Table>
      </section>
    </div>
  );
}

function Stat({ label, value, hint, tone }: { label: string; value: number; hint: string; tone?: "warning" }) {
  return (
    <div className={card}>
      <p className="text-xs text-(--ink-muted)">{label}</p>
      <p className={tone === "warning" ? "text-2xl font-medium tabular-nums text-warning" : "text-2xl font-medium tabular-nums text-(--ink)"}>{value.toLocaleString("es-MX")}</p>
      <p className="text-xs text-(--ink-muted)">{hint}</p>
    </div>
  );
}

function UnitsTable({ rows, canSeeCosts, empty, extra }: { rows: SpsStockRow[]; canSeeCosts: boolean; empty: string; extra?: (r: SpsStockRow) => string | undefined }) {
  const tr = useTr(ERP_INVENTORY);
  const cols = 6 + (canSeeCosts ? 1 : 0) + (extra ? 1 : 0);
  return (
    <>
      <Table>
        <THead>
          <tr>
            <TH>{tr("Serie")}</TH>
            <TH>{tr("Producto")}</TH>
            <TH>{tr("Bloque")}</TH>
            <TH>{tr("Bundle")}</TH>
            <TH>{tr("Recibida")}</TH>
            <TH className="text-right">{tr("Cantidad")}</TH>
            {canSeeCosts && <TH className="text-right">{tr("Aterrizado (lote)")}</TH>}
            {extra && <TH>{tr("Qué cambia")}</TH>}
          </tr>
        </THead>
        <tbody>
          {rows.slice(0, SHOW).map((r) => (
            <TR key={r.serial}>
              <TD className="font-mono text-xs">{r.serial}</TD>
              <TD>
                <span className="text-(--ink)">{r.product_name}</span>
                <span className="block font-mono text-[11px] text-(--ink-muted)">{r.sku}</span>
              </TD>
              <TD>{r.block ?? "—"}</TD>
              <TD>{r.bundle ?? "—"}</TD>
              <TD className="whitespace-nowrap">{r.received_on ?? "—"}</TD>
              <TD className="text-right tabular-nums">{formatQty(r.qty, r.unit_code)}</TD>
              {canSeeCosts && <TD className="text-right tabular-nums">{formatMoney(r.landed_value, "MXN")}</TD>}
              {extra && <TD className="text-xs">{extra(r)}</TD>}
            </TR>
          ))}
          {!rows.length && <EmptyRow colSpan={cols}>{empty}</EmptyRow>}
        </tbody>
      </Table>
      {rows.length > SHOW && <p className="text-center text-xs text-(--ink-muted)">Se muestran {SHOW} de {rows.length}; se importan todas.</p>}
    </>
  );
}
