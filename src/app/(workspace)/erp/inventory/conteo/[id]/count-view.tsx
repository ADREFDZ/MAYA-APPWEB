"use client";

import { useRouter } from "next/navigation";
import { useMemo, useRef, useState, useTransition } from "react";
import { Alert, Badge, Button, Card, Checkbox, Combobox, Dialog, EmptyRow, Field, Input, SegmentedControl, Table, TD, TH, THead, TR, Textarea, cn, useToast } from "@/components/ui";
import { BackLink } from "@/components/layout/back-link";
import { useRealtime } from "@/lib/realtime";
import { formatDate } from "@/lib/crm/config";
import { STOCK_STATUS_LABEL, formatQty, type StockStatus } from "@/lib/erp/inventory";
import { cancelCount, closeCount, removeScan, scanCode, type ScanResult } from "../actions";
import { COUNT_STATUS, type CountRow } from "../counts-view";
import { useTr } from "@/lib/i18n/client";
import { ERP_INVENTORY } from "@/lib/i18n/phrases/erp-inventory";
import { useTrLoose } from "@/lib/i18n/client";
import { ERP_LABELS } from "@/lib/i18n/phrases/erp-labels";
import { dateFormat } from "@/lib/i18n/format";

export type CountDetail = Omit<CountRow, "inventory_count_scans"> & { close_notes: string | null };
export type ExpectedRow = {
  stock_unit_id: string; qty: number;
  stock_units: { serial: string; barcode: string | null; block: string | null; bundle: string | null; status: StockStatus; products: { name: string; sku: string; unit_code: string } | null; warehouse_locations: { code: string } | null } | null;
};
export type ScanRow = {
  id: string; code: string; stock_unit_id: string | null; result: "encontrada" | "no_esperada" | "desconocida"; scanned_at: string; scanned_by: string | null;
  stock_units?: { serial: string; status: StockStatus; products: { name: string } | null } | null;
};
type Tab = "escaneadas" | "faltan" | "no_esperadas" | "desconocidas";
type Feedback = { tone: "ok" | "warning" | "danger" | "info"; text: string };

const RESULT: Record<ScanRow["result"], { label: string; tone: "ok" | "warning" | "danger" }> = {
  encontrada: { label: "Encontrada", tone: "ok" },
  no_esperada: { label: "No esperada", tone: "warning" },
  desconocida: { label: "No registrada", tone: "danger" },
};
const timeFmt = dateFormat({ hour: "2-digit", minute: "2-digit", second: "2-digit" });

export function CountView({ count, expected, initialScans, locations, people, perms }: {
  count: CountDetail; expected: ExpectedRow[]; initialScans: ScanRow[]; locations: { value: string; label: string }[]; people: Record<string, string>; perms: { count: boolean; close: boolean };
}) {
  const tl = useTrLoose(ERP_LABELS);
  const tr = useTr(ERP_INVENTORY);
  const router = useRouter();
  const toast = useToast();
  const [scans, setScans] = useState(initialScans);
  const [code, setCode] = useState("");
  const [location, setLocation] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [tab, setTab] = useState<Tab>("escaneadas");
  const [closing, setClosing] = useState(false);
  const [propose, setPropose] = useState(true);
  const [closeNotes, setCloseNotes] = useState("");
  const [flash, setFlash] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const busy = useRef(false);
  const open = count.status === "abierto";

  const expectedById = useMemo(() => new Map(expected.map((e) => [e.stock_unit_id, e])), [expected]);
  const scannedIds = useMemo(() => new Set(scans.map((s) => s.stock_unit_id).filter(Boolean) as string[]), [scans]);
  const missing = useMemo(
    () => expected.filter((e) => !scannedIds.has(e.stock_unit_id)).sort((a, b) => (a.stock_units?.serial ?? "").localeCompare(b.stock_units?.serial ?? "", "es", { numeric: true })),
    [expected, scannedIds],
  );
  const found = scans.filter((s) => s.result === "encontrada").length;
  const notExpected = scans.filter((s) => s.result === "no_esperada");
  const unknown = scans.filter((s) => s.result === "desconocida");
  const pct = count.expected_units ? Math.round((found / count.expected_units) * 100) : 0;

  // Varias personas pueden escanear a la vez: llega solo la fila nueva o la que se quitó.
  useRealtime<Record<string, unknown>>(
    ["erp:inventory"],
    ({ table, op, record, old }) => {
      if (table === "inventory_count_scans") {
        const row = (record ?? old) as unknown as ScanRow | null;
        if (!row || (row as unknown as { count_id: string }).count_id !== count.id) return;
        if (op === "DELETE") setScans((l) => l.filter((s) => s.id !== row.id));
        else setScans((l) => (l.some((s) => s.id === row.id || (s.id.startsWith("tmp-") && s.code === row.code)) ? l.map((s) => (s.id.startsWith("tmp-") && s.code === row.code ? { ...s, id: row.id } : s)) : [withUnit(row), ...l]));
        setFlash(row.id);
      } else if (table === "inventory_counts" && (record as { id?: string } | null)?.id === count.id) {
        if ((record as { status?: string }).status !== count.status) router.refresh();
      }
    },
    { onResync: () => router.refresh() },
  );
  function withUnit(row: ScanRow): ScanRow {
    const e = row.stock_unit_id ? expectedById.get(row.stock_unit_id) : null;
    return e?.stock_units ? { ...row, stock_units: { serial: e.stock_units.serial, status: e.stock_units.status, products: e.stock_units.products } } : row;
  }

  const submitScan = async () => {
    const value = code.trim();
    if (!value || busy.current) return;
    busy.current = true;
    setCode("");
    const r = await scanCode(count.id, value, location);
    busy.current = false;
    document.getElementById("scan")?.focus();
    if (!r.ok) return setFeedback({ tone: "danger", text: r.error });
    const d = r.data as ScanResult;
    if (d.result === "repetida") return setFeedback({ tone: "info", text: `${d.serial ?? d.code} ya estaba escaneada.` });
    setFeedback(
      d.result === "encontrada"
        ? { tone: "ok", text: `✓ ${d.serial} · ${d.product}` }
        : d.result === "no_esperada"
          ? { tone: "warning", text: tr("{serial} · {product}: no estaba en lo esperado ({bodega}).", { serial: d.serial ?? "", product: d.product ?? "", bodega: d.status ? tl(STOCK_STATUS_LABEL[d.status as StockStatus]) ?? d.status : tr("otra bodega") }) }
          : { tone: "danger", text: tr("«{code}» no existe en el sistema. Apártala para revisarla.", { code: d.code }) },
    );
    // Optimista: el eco del tiempo real reemplaza el id temporal.
    const tmp: ScanRow = { id: `tmp-${Date.now()}`, code: d.code, stock_unit_id: null, result: d.result, scanned_at: new Date().toISOString(), scanned_by: null, stock_units: d.serial ? { serial: d.serial, status: (d.status as StockStatus) ?? "disponible", products: d.product ? { name: d.product } : null } : null };
    const unitId = d.serial ? expected.find((e) => e.stock_units?.serial === d.serial)?.stock_unit_id ?? null : null;
    setScans((l) => (l.some((s) => s.code === d.code) ? l : [{ ...tmp, stock_unit_id: unitId }, ...l]));
  };

  const undo = (s: ScanRow) =>
    start(async () => {
      if (s.id.startsWith("tmp-")) return;
      const prev = scans;
      setScans((l) => l.filter((x) => x.id !== s.id));
      const r = await removeScan(s.id);
      if (!r.ok) {
        setScans(prev);
        toast.error(r.error);
      }
    });

  const finish = () =>
    start(async () => {
      const r = await closeCount(count.id, propose, closeNotes);
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      setClosing(false);
      toast.ok(propose ? `Conteo cerrado: ${r.data!.proposed} ajustes propuestos${r.data!.skipped ? ` · ${r.data!.skipped} apartadas o asignadas para revisar` : ""}` : "Conteo cerrado");
      router.refresh();
    });
  const cancel = () =>
    start(async () => {
      const r = await cancelCount(count.id);
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      toast.ok("Conteo cancelado");
      router.refresh();
    });

  const tabs = [
    { value: "escaneadas" as Tab, label: `Escaneadas · ${scans.length}` },
    { value: "faltan" as Tab, label: `Faltan · ${missing.length}` },
    { value: "no_esperadas" as Tab, label: `No esperadas · ${notExpected.length}` },
    { value: "desconocidas" as Tab, label: `No registradas · ${unknown.length}` },
  ];
  const scanList = tab === "no_esperadas" ? notExpected : tab === "desconocidas" ? unknown : scans;

  return (
    <div className="space-y-5">
      <BackLink fallback="/erp/inventory/conteo" fallbackLabel={tr("Conteos físicos")} />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-(--ink) sm:text-2xl">{tr("Conteo")} <span className="font-mono">{count.folio}</span></h1>
          <p className="mt-1 text-xs text-(--ink-muted)">
            {count.warehouses?.code} · {count.products ? count.products.name : tr("Toda la bodega")} · abierto el {formatDate(count.started_at)} por {(count.started_by && people[count.started_by]) || "—"}
            {count.closed_at && tr(" · {cancelado} el {date} por {closed_by}", { cancelado: count.status === "cerrado" ? "cerrado" : "cancelado", date: formatDate(count.closed_at), closed_by: (count.closed_by && people[count.closed_by]) || "—" })}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge tone={COUNT_STATUS[count.status].tone}>{COUNT_STATUS[count.status].label}</Badge>
          {open && perms.count && <Button size="sm" variant="ghost" onClick={cancel} disabled={pending}>{tr("Cancelar conteo")}</Button>}
          {open && perms.close && <Button size="sm" onClick={() => setClosing(true)}>{tr("Cerrar conteo")}</Button>}
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-4">
        {([
          ["Esperadas", count.expected_units],
          ["Encontradas", `${found} (${pct}%)`],
          ["Faltan", missing.length],
          ["Diferencias", notExpected.length + unknown.length],
        ] as const).map(([k, v]) => (
          <Card key={k} className="p-4">
            <p className="text-xs text-(--ink-muted)">{k}</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums text-(--ink)">{v}</p>
          </Card>
        ))}
      </div>

      {open && perms.count && (
        <Card className="space-y-3 p-5">
          <div className="grid gap-3 sm:grid-cols-[1fr_220px_auto] sm:items-end">
            <Field label={tr("Escanea el código de barras (o escribe la serie y Enter)")} htmlFor="scan">
              <Input
                id="scan"
                autoFocus
                autoComplete="off"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void submitScan();
                  }
                }}
                className="font-mono text-lg"
                placeholder={tr("MSI…")}
              />
            </Field>
            {locations.length > 0 && (
              <div>
                <p className="mb-1.5 text-sm font-medium text-(--ink)">{tr("Rack (opcional)")}</p>
                <Combobox label={tr("Rack")} value={location} onChange={setLocation} options={locations} allowClear placeholder={tr("Sin rack")} />
              </div>
            )}
            <Button onClick={() => void submitScan()} disabled={!code.trim()}>{tr("Registrar")}</Button>
          </div>
          {feedback && <Alert tone={feedback.tone}>{feedback.text}</Alert>}
        </Card>
      )}
      {count.close_notes && <Alert tone="info">Notas al cerrar: {count.close_notes}</Alert>}

      <SegmentedControl label={tr("Vista")} size="sm" value={tab} onChange={setTab} options={tabs} />

      {tab === "faltan" ? (
        <Table>
          <THead><tr><TH>{tr("Serie")}</TH><TH>{tr("Código")}</TH><TH>{tr("Producto")}</TH><TH>{tr("Bloque / Bundle")}</TH><TH>{tr("Rack")}</TH><TH>{tr("Estado")}</TH><TH className="text-right">{tr("Cantidad")}</TH></tr></THead>
          <tbody>
            {missing.map((e) => (
              <TR key={e.stock_unit_id}>
                <TD className="font-mono text-xs font-semibold">{e.stock_units?.serial}</TD>
                <TD className="font-mono text-xs">{e.stock_units?.barcode ?? "—"}</TD>
                <TD className="text-sm">{e.stock_units?.products?.name}</TD>
                <TD className="text-sm">{[e.stock_units?.block, e.stock_units?.bundle].filter(Boolean).join(" / ") || "—"}</TD>
                <TD className="text-sm">{e.stock_units?.warehouse_locations?.code ?? "—"}</TD>
                <TD className="text-sm">{e.stock_units ? tl(STOCK_STATUS_LABEL[e.stock_units.status]) : "—"}</TD>
                <TD className="text-right tabular-nums">{formatQty(e.qty, e.stock_units?.products?.unit_code ?? "M2")}</TD>
              </TR>
            ))}
            {!missing.length && <EmptyRow colSpan={7}>{expected.length ? tr("Se encontraron todas las placas esperadas.") : tr("No había placas esperadas.")}</EmptyRow>}
          </tbody>
        </Table>
      ) : (
        <Table>
          <THead><tr><TH>{tr("Hora")}</TH><TH>{tr("Código")}</TH><TH>{tr("Serie")}</TH><TH>{tr("Producto")}</TH><TH>{tr("Resultado")}</TH><TH>{tr("Por")}</TH>{open && perms.count && <TH />}</tr></THead>
          <tbody>
            {scanList.map((s) => (
              <TR key={s.id} className={cn(flash === s.id && "maya-row-flash")} onAnimationEnd={() => flash === s.id && setFlash(null)}>
                <TD className="text-xs tabular-nums text-(--ink-muted)">{timeFmt.format(new Date(s.scanned_at))}</TD>
                <TD className="font-mono text-xs">{s.code}</TD>
                <TD className="font-mono text-xs font-semibold">{s.stock_units?.serial ?? "—"}</TD>
                <TD className="text-sm">{s.stock_units?.products?.name ?? "—"}</TD>
                <TD><Badge tone={RESULT[s.result].tone}>{RESULT[s.result].label}</Badge></TD>
                <TD className="text-sm">{(s.scanned_by && people[s.scanned_by]) || "—"}</TD>
                {open && perms.count && (
                  <TD className="text-right"><Button size="sm" variant="ghost" onClick={() => undo(s)} disabled={pending || s.id.startsWith("tmp-")}>{tr("Quitar")}</Button></TD>
                )}
              </TR>
            ))}
            {!scanList.length && <EmptyRow colSpan={open && perms.count ? 7 : 6}>{tr("Sin escaneos aquí.")}</EmptyRow>}
          </tbody>
        </Table>
      )}

      <Dialog
        open={closing}
        onClose={() => setClosing(false)}
        title={tr("Cerrar conteo {folio}", { folio: count.folio })}
        description={tr("Encontradas {found} de {expected_units}. Faltan {missing}.", { found: found, expected_units: count.expected_units, missing: missing.length })}
        footer={
          <>
            <Button variant="ghost" onClick={() => setClosing(false)}>{tr("Seguir contando")}</Button>
            <Button onClick={finish} disabled={pending}>{pending ? "Cerrando…" : tr("Cerrar conteo")}</Button>
          </>
        }
      >
        <div className="space-y-4">
          <Checkbox
            label={tr("Proponer ajuste «No se encontró el material» por las {missing} placas que faltan", { missing: missing.length })}
            checked={propose}
            onChange={(e) => setPropose(e.target.checked)}
          />
          <p className="text-xs text-(--ink-muted)">{tr("Los ajustes quedan pendientes de aprobar en Ajustes (salvo que tú puedas aprobarlos). Las placas apartadas o asignadas a un pedido no se ajustan: se quedan para revisarlas. Las no registradas y no esperadas se revisan a mano.")}</p>
          <Field label={tr("Notas")} htmlFor="close-notes">
            <Textarea id="close-notes" value={closeNotes} onChange={(e) => setCloseNotes(e.target.value)} />
          </Field>
        </div>
      </Dialog>
    </div>
  );
}
