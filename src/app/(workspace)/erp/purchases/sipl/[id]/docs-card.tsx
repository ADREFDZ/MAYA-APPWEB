"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState, useTransition } from "react";
import { Alert, Badge, Button, cn, Dialog, HoldButton, MenuItem, MenuSeparator, Select, useToast } from "@/components/ui";
import { createBrowserClient } from "@/lib/supabase/browser";
import { useRealtime } from "@/lib/realtime";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";
import { ERP_LABELS } from "@/lib/i18n/phrases/erp-labels";
import { dateFormat } from "@/lib/i18n/format";
import { markOwnChange } from "./own-change";

/** Tipos que se usan al registrar la cuenta de gastos del agente (ADR-118). */
const CG_TYPES = ["cuenta_gastos", "comprobante_pago", "factura_gasto"];
import { applyPackingList, applySiplDoc, dismissSiplDoc, readSiplDoc, registerSiplDoc, removeSiplDoc, siplDocUrl, updateSiplDoc } from "../../docs-actions";
import { DOC_ACCEPT, DocDropZone, DocEditDialog, DocFileChip, DocTypeRow, DocUploadDialog, OTHER_DOC, openPurchaseDoc, uploadPurchaseFile } from "../../doc-pieces";
import {
  DOC_FIELD_LABEL, DOC_STAGE_LABEL, TRANSIT_LABEL, docReadable, fmtDate, guessDocType, supplierName, today,
  type DateEvent, type DateKind, type DocType, type PackLine, type PackingSlab, type SiplDoc, type SiplRow, type TransitStatus,
} from "../../shared";

const dayFmt = dateFormat({ day: "numeric", month: "short", timeZone: "America/Mexico_City" });
const whenFmt = dateFormat({ day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "America/Mexico_City" });
const OTHER = OTHER_DOC;
const daysBetween = (a: string, b: string) => Math.round((new Date(`${b}T12:00:00`).getTime() - new Date(`${a}T12:00:00`).getTime()) / 86_400_000);

type Props = {
  sipl: SiplRow;
  types: DocType[];
  docs: SiplDoc[];
  events: DateEvent[];
  people: Record<string, string>;
  userId: string;
  /** Compras / Costos: sube cualquier documento, pide lecturas, cambia y quita. */
  canManage: boolean;
  /** Compras: aplica a la SIPL lo leído. */
  canApply: boolean;
  /** Almacén: sube documentos sin precios. */
  canWarehouse: boolean;
  showCosts: boolean;
  aiEnabled: boolean;
  /** Renglones de la SIPL con producto (para repartir las placas del packing list leído). */
  packLines: PackLine[];
};

/**
 * Documentos del embarque (pestaña «Files» de SPS, con lista de lo que se pide) y su lectura con IA:
 * al subir un BL, factura, aviso de arribo o pedimento, Claude lo lee y propone datos; Compras elige cuáles aplica.
 */
export function SiplDocsCard(props: Props) {
  const { sipl, types, docs, people, userId, canManage, canApply, canWarehouse, showCosts, aiEnabled, packLines } = props;
  const tr = useTr(ERP_PURCHASES);
  const tl = useTrLoose(ERP_LABELS);
  const toast = useToast();
  const router = useRouter();
  const [, start] = useTransition();
  const [reading, setReading] = useState<Set<string>>(new Set());
  const [uploading, setUploading] = useState(0);
  const [review, setReview] = useState<SiplDoc | null>(null);
  const [packing, setPacking] = useState<SiplDoc | null>(null);
  const [edit, setEdit] = useState<SiplDoc | null>(null);
  const [queue, setQueue] = useState<{ file: File; type: string }[] | null>(null);
  const [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const target = useRef<string>("__picker");
  const open = sipl.status !== "cancelada";
  const canUpload = open && (canManage || canWarehouse);
  const name = (id: string | null) => (!id ? "—" : id === userId ? tr("tú") : (people[id] ?? "—"));

  useRealtime<Record<string, unknown>>(
    ["erp:purchasing:all"],
    ({ table, record }) => {
      if ((table === "sipl_documents" || table === "sipl_date_events") && record?.sipl_id === sipl.id) router.refresh();
    },
    { onResync: () => router.refresh() },
  );

  const live = docs.filter((d) => !d.removed_at);
  const byType = useMemo(() => {
    const m = new Map<string, SiplDoc[]>();
    for (const d of live) m.set(d.doc_type_code ?? OTHER, [...(m.get(d.doc_type_code ?? OTHER) ?? []), d]);
    return m;
  }, [live]);
  // Tipos visibles: activos (o con archivos), sin los de precios para quien no ve costos. «Otros» solo para quien ve costos.
  const rows = types.filter((t) => (t.is_active || byType.has(t.code)) && (showCosts || !t.has_prices));
  const uploadable = rows.filter((t) => t.is_active && (canManage || !t.has_prices));
  const maritime = sipl.shipment_method === "maritimo";
  const required = maritime ? types.filter((t) => t.is_active && t.required) : [];
  const done = required.filter((t) => byType.has(t.code)).length;
  const missingBefore = required.filter((t) => t.stage === "antes" && !byType.has(t.code));
  const daysToEta = sipl.eta && sipl.status === "capturada" ? daysBetween(today(), sipl.eta) : null;
  const urgent = missingBefore.length > 0 && daysToEta !== null && daysToEta <= 7;

  // ------------------------------------------------------------------ subir
  function choose(type: string) {
    target.current = type;
    input.current?.click();
  }
  function onFiles(list: FileList | File[] | null, type: string | null) {
    const files = Array.from(list ?? []);
    if (input.current) input.current.value = "";
    if (!files.length) return;
    if (type) return void uploadAll(files.map((file) => ({ file, type })));
    const codes = uploadable.map((t) => t.code);
    setQueue(files.map((file) => ({ file, type: guessDocType(file.name, codes) ?? (canManage && showCosts ? OTHER : (codes[0] ?? OTHER)) })));
  }

  async function uploadAll(items: { file: File; type: string; note?: string }[]) {
    setQueue(null);
    const supabase = createBrowserClient();
    const toRead: string[] = [];
    setUploading(items.length);
    for (const { file, type, note } of items) {
      try {
        const { path, mime } = await uploadPurchaseFile(supabase, sipl.id, file, tr);
        const code = type === OTHER ? null : type;
        const r = await registerSiplDoc({ sipl_id: sipl.id, doc_type_code: code, path, file_name: file.name, mime, size_bytes: file.size, notes: note ?? null });
        if (!r.ok) throw new Error(r.error);
        const t = types.find((x) => x.code === code);
        if (r.data && t?.ai_read && docReadable(code, mime, file.size) && canManage && aiEnabled) toRead.push(r.data.id);
      } catch (e) {
        toast.error(e instanceof Error ? e.message : tr("No se pudo subir «{name}».", { name: file.name }));
      }
      setUploading((n) => n - 1);
    }
    start(() => router.refresh());
    for (const id of toRead) await read(id, true);
  }

  // ------------------------------------------------------------------ leer, abrir, quitar
  async function read(id: string, auto = false) {
    setReading((s) => new Set(s).add(id));
    if (!auto) toast.ok(tr("Leyendo el documento…"));
    const r = await readSiplDoc(id);
    setReading((s) => { const n = new Set(s); n.delete(id); return n; });
    if (!r.ok) toast.error(r.error);
    else toast.ok(tr("Documento leído: revisa los datos propuestos."));
    start(() => router.refresh());
  }

  async function openDoc(d: SiplDoc, download = false) {
    await openPurchaseDoc(() => siplDocUrl(d.id, download), download, (msg) => toast.error(msg || tr("No se pudo abrir el archivo.")));
  }

  async function remove(d: SiplDoc) {
    start(async () => {
      const r = await removeSiplDoc(d.id, "");
      if (!r.ok) return void toast.error(r.error);
      toast.ok(tr("Documento quitado"));
      router.refresh();
    });
  }

  // ------------------------------------------------------------------ dibujo
  const fileState = (d: SiplDoc) => {
    const busy = reading.has(d.id) || (d.read_status === "leyendo" && d.read_started_at && Date.now() - new Date(d.read_started_at).getTime() < 180_000);
    if (busy) return <Badge tone="info" className="animate-pulse">{tr("Leyendo…")}</Badge>;
    if (d.read_status === "leido" && d.extraction?.kind === "packing") {
      const n = d.extraction.slabs?.length ?? 0;
      return <button type="button" onClick={() => setPacking(d)} className="rounded-full bg-warning/15 px-2.5 py-0.5 text-xs font-medium text-warning hover:bg-warning/25">{tr("Revisar {n} placas", { n })}</button>;
    }
    if (d.read_status === "aplicado" && d.extraction?.kind === "packing") {
      return <Badge tone="ok">{tr("{n} placas creadas", { n: Number((d.applied as { slabs?: number } | null)?.slabs ?? 0) })}</Badge>;
    }
    // Documentos del agente o del banco (ADR-118): se usan al registrar la cuenta de gastos.
    if (d.read_status === "leido" && CG_TYPES.includes(d.doc_type_code ?? "")) {
      return <Link href={`/erp/purchases/sipl/${sipl.id}/cuenta-gastos`} className="rounded-full bg-warning/15 px-2.5 py-0.5 text-xs font-medium text-warning hover:bg-warning/25">{tr("Usar en la cuenta de gastos")}</Link>;
    }
    if (d.read_status === "aplicado" && CG_TYPES.includes(d.doc_type_code ?? "")) return <Badge tone="ok">{tr("En la cuenta de gastos")}</Badge>;
    if (d.read_status === "leido") {
      const n = Object.keys(d.extraction?.fields ?? {}).filter((k) => k in DOC_FIELD_LABEL).length;
      return <button type="button" onClick={() => setReview(d)} className="rounded-full bg-warning/15 px-2.5 py-0.5 text-xs font-medium text-warning hover:bg-warning/25">{tr("Revisar {n} datos", { n })}</button>;
    }
    if (d.read_status === "aplicado") return <Badge tone="ok">{tr("Datos aplicados")}</Badge>;
    if (d.read_status === "error" || d.read_status === "leyendo")
      return (
        <span className="inline-flex items-center gap-1.5 text-xs text-danger" title={d.read_error ?? undefined}>
          {tr("No se pudo leer")}
          {canManage && aiEnabled && <button type="button" onClick={() => read(d.id)} className="font-medium underline">{tr("Reintentar")}</button>}
        </span>
      );
    if (d.read_status === "pendiente" && canManage && aiEnabled)
      return <button type="button" onClick={() => read(d.id)} className="rounded-full bg-(--surface-subtle) px-2.5 py-0.5 text-xs font-medium text-(--ink) hover:bg-(--border-card)">{tr("Leer con IA")}</button>;
    return null;
  };

  const fileChip = (d: SiplDoc) => {
    const t = types.find((x) => x.code === d.doc_type_code);
    const canReread = canManage && aiEnabled && t?.ai_read && docReadable(d.doc_type_code, d.mime, d.size_bytes) && ["descartado"].concat(d.extraction?.kind === "packing" ? [] : ["aplicado"]).includes(d.read_status);
    const canRemove = open && (canManage || (canWarehouse && d.created_by === userId));
    return (
      <DocFileChip
        key={d.id}
        fileName={d.file_name}
        notes={d.notes}
        onOpen={() => openDoc(d)}
        extra={fileState(d)}
        menu={(close) => (
          <>
            <MenuItem onClick={() => { close(); void openDoc(d); }}>{tr("Abrir")}</MenuItem>
            <MenuItem onClick={() => { close(); void openDoc(d, true); }}>{tr("Descargar")}</MenuItem>
            {canManage && open && <MenuItem onClick={() => { close(); setEdit(d); }}>{tr("Cambiar tipo o nota")}</MenuItem>}
            {canReread && <MenuItem onClick={() => { close(); void read(d.id); }}>{tr("Leer de nuevo")}</MenuItem>}
            {canRemove && <><MenuSeparator /><div className="p-1"><HoldButton className="w-full" onConfirm={() => { close(); void remove(d); }}>{tr("Mantén para quitar")}</HoldButton></div></>}
          </>
        )}
      />
    );
  };

  const row = (key: string, label: string, sub: string, prices: boolean, list: SiplDoc[], req: boolean, canAdd: boolean) => {
    const last = list[list.length - 1];
    const missing = req && !list.length;
    return (
      <DocTypeRow
        key={key}
        label={label}
        sub={sub}
        prices={prices}
        files={list.map(fileChip)}
        missing={missing}
        meta={last ? `${name(last.created_by)} · ${dayFmt.format(new Date(last.created_at))}` : undefined}
        action={canAdd ? <Button size="sm" variant={missing ? "primary" : "secondary"} onClick={() => choose(key)}>{tr("+ Subir")}</Button> : undefined}
      />
    );
  };

  return (
    <section
      className={cn("rounded-(--radius-card) border border-(--border-card) bg-white px-5 pb-5 pt-4 shadow-(--shadow-card) transition-colors", drag && "border-(--ink) bg-(--surface-subtle)")}
      onDragOver={(e) => { if (!canUpload) return; e.preventDefault(); setDrag(true); }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => { if (!canUpload) return; e.preventDefault(); setDrag(false); onFiles(e.dataTransfer.files, null); }}
    >
      <input ref={input} type="file" multiple className="sr-only" accept={DOC_ACCEPT} onChange={(e) => onFiles(e.target.files, target.current === "__picker" ? null : target.current)} />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-medium text-(--ink)">{tr("Documentos del embarque")}</h2>
          <p className="text-xs text-(--ink-muted)">
            {maritime ? tr("Lo que pide Configuración → Compras para un embarque marítimo. Los archivos son privados.") : tr("Los obligatorios aplican a embarques marítimos. Los archivos son privados.")}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {uploading > 0 && <Badge tone="info" className="animate-pulse">{tr("Subiendo {n}…", { n: uploading })}</Badge>}
          {maritime && required.length > 0 && (
            <>
              <span className="hidden h-2 w-36 overflow-hidden rounded-full bg-(--surface-subtle) sm:block">
                <span className={cn("block h-full rounded-full", done === required.length ? "bg-ok" : "bg-warning")} style={{ width: `${Math.round((done / required.length) * 100)}%` }} />
              </span>
              <span className="text-sm font-semibold text-(--ink)">{tr("{a} de {b} obligatorios", { a: done, b: required.length })}</span>
              {urgent ? (
                <Badge tone="warning">{daysToEta! < 0 ? tr("Faltan {n} · ETA vencida", { n: missingBefore.length }) : tr("Faltan {n} · llega en {d} días", { n: missingBefore.length, d: daysToEta! })}</Badge>
              ) : done === required.length ? (
                <Badge tone="ok">{tr("Completos")}</Badge>
              ) : null}
            </>
          )}
        </div>
      </div>

      <div className="mt-3">
        {rows.map((t) =>
          row(t.code, t.name, [t.required && maritime ? tr("Obligatorio") : tr("Opcional"), tl(DOC_STAGE_LABEL[t.stage]), !t.has_prices && t.code !== "factura_comercial" ? tr("lo ve Almacén") : null, t.ai_read && aiEnabled ? tr("se lee con IA") : null].filter(Boolean).join(" · "),
            t.has_prices, byType.get(t.code) ?? [], t.required && maritime, open && t.is_active && (canManage || (canWarehouse && !t.has_prices))),
        )}
        {showCosts && row(OTHER, tr("Otros"), tr("Cualquier otro archivo"), false, byType.get(OTHER) ?? [], false, open && canManage)}
      </div>

      {canUpload && <DocDropZone onClick={() => choose("__picker")} />}

      {queue && <DocUploadDialog queue={queue} types={uploadable} allowOther={canManage && showCosts} onClose={() => setQueue(null)} onUpload={uploadAll} />}
      {edit && (
        <DocEditDialog
          fileName={edit.file_name}
          type={edit.doc_type_code}
          notes={edit.notes}
          types={uploadable}
          allowOther={canManage && showCosts}
          onClose={() => setEdit(null)}
          onSave={async (type, note) => {
            const r = await updateSiplDoc(edit.id, type, note);
            if (r.ok) start(() => router.refresh());
            return r;
          }}
        />
      )}
      {packing && <PackingDialog doc={packing} lines={packLines} canApply={canApply && sipl.status === "capturada"} onClose={() => setPacking(null)} onDone={() => { setPacking(null); router.refresh(); }} />}
      {review && <ReviewDialog doc={review} sipl={sipl} canApply={canApply} onClose={() => setReview(null)} onDone={() => { setReview(null); router.refresh(); }} />}
    </section>
  );
}

// ------------------------------------------------------------------ revisar lo leído
const COMPARE: Record<string, (s: SiplRow) => string | number | null> = {
  invoice_total: (s) => (Number(s.total) > 0 ? Number(s.total) : null),
  invoice_currency: (s) => s.currency_code,
  supplier_name: (s) => supplierName(s.accounts),
};
/** Mismo proveedor aunque cambie la razón social (LTDA, S.A. de C.V., Co. Ltd…). */
const looseName = (a: unknown, b: unknown) => {
  const clean = (v: unknown) => String(v ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\b(s\.?a\.?( de c\.?v\.?)?|ltda?\.?|co\.?|inc\.?|llc|srl|spa|gmbh)\b/g, "").replace(/[^a-z0-9]+/g, " ").trim();
  const x = clean(a), y = clean(b);
  return !!x && !!y && (x === y || x.includes(y) || y.includes(x));
};
const norm = (v: unknown) => (v == null || v === "" ? null : String(v).trim().toLowerCase().replace(/\s+/g, " "));

function ReviewDialog({ doc, sipl, canApply, onClose, onDone }: { doc: SiplDoc; sipl: SiplRow; canApply: boolean; onClose: () => void; onDone: () => void }) {
  const tr = useTr(ERP_PURCHASES);
  const tl = useTrLoose(ERP_LABELS);
  const toast = useToast();
  const [pending, start] = useTransition();
  const fields = doc.extraction?.fields ?? {};
  const rows = Object.keys(DOC_FIELD_LABEL)
    .filter((k) => fields[k])
    .map((k) => {
      const meta = DOC_FIELD_LABEL[k];
      const value = fields[k].value;
      // Los datos «solo para comparar» se comparan contra lo que ya tiene la SIPL.
      const current = meta.column ? (sipl[meta.column] as string | number | null) : (COMPARE[k]?.(sipl) ?? null);
      const same = meta.kind === "number" ? current != null && Math.abs(Number(current) - Number(value)) < 0.01 : k === "supplier_name" ? looseName(current, value) : norm(current) === norm(value);
      const state: "nuevo" | "cambia" | "igual" | "coincide" | "difiere" =
        !meta.column ? (current == null ? "coincide" : same ? "coincide" : "difiere") : same ? "igual" : current == null || current === "" ? "nuevo" : "cambia";
      return { k, meta, value, current, page: fields[k].page, state };
    });
  const selectable = rows.filter((r) => r.state === "nuevo" || r.state === "cambia");
  const [picked, setPicked] = useState<Set<string>>(new Set(selectable.map((r) => r.k)));
  const show = (kind: string, v: unknown) =>
    v == null || v === "" ? "—" : kind === "date" ? fmtDate(String(v)) : kind === "number" ? Number(v).toLocaleString("es-MX", { maximumFractionDigits: 4 }) : kind === "transit" ? tl(TRANSIT_LABEL[v as TransitStatus] ?? String(v)) : String(v);
  const warnings = doc.extraction?.warnings ?? [];

  const apply = () =>
    start(async () => {
      markOwnChange();
      const r = await applySiplDoc(doc.id, [...picked]);
      markOwnChange();
      if (!r.ok) return void toast.error(r.error);
      toast.ok(r.data?.applied ? tr("{n} datos aplicados a la SIPL", { n: r.data.applied }) : tr("Marcado como revisado"));
      onDone();
    });
  const dismiss = () =>
    start(async () => {
      const r = await dismissSiplDoc(doc.id);
      if (!r.ok) return void toast.error(r.error);
      toast.ok(tr("Lectura descartada"));
      onDone();
    });

  return (
    <Dialog
      open
      onClose={onClose}
      size="xl"
      title={tr("Datos leídos de {name}", { name: doc.file_name })}
      description={tr("Revisa y confirma. Nada cambia en la SIPL hasta que lo apliques.")}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-(--ink-muted)">{tr("Costo de la lectura: US${c}", { c: Number(doc.read_cost_usd).toFixed(3) })}</p>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onClose}>{tr("Regresar")}</Button>
            {canApply && <Button variant="secondary" disabled={pending} onClick={dismiss}>{tr("Descartar")}</Button>}
            {canApply && (
              <Button disabled={pending} onClick={apply}>
                {picked.size ? tr("Aplicar {n} seleccionados", { n: picked.size }) : tr("Marcar como revisado")}
              </Button>
            )}
          </div>
        </div>
      }
    >
      {warnings.length > 0 && (
        <Alert tone="warning" className="mb-3">
          <p className="font-medium">{tr("Revisar")}</p>
          <ul className="mt-1 list-disc pl-5">{warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
        </Alert>
      )}
      {!rows.length ? (
        <p className="text-sm text-(--ink-muted)">{tr("No se encontraron datos en este documento.")}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="text-left text-xs text-(--ink-muted)">
                <th className="w-8 px-2 py-2 font-medium" />
                <th className="px-2 py-2 font-medium">{tr("Dato")}</th>
                <th className="px-2 py-2 font-medium">{tr("Hoy en la SIPL")}</th>
                <th className="px-2 py-2 font-medium">{tr("Dice el documento")}</th>
                <th className="px-2 py-2 font-medium">{tr("Página")}</th>
                <th className="px-2 py-2 font-medium" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const can = canApply && (r.state === "nuevo" || r.state === "cambia");
                return (
                  <tr key={r.k} className="border-t border-(--border-card)">
                    <td className="px-2 py-2.5">
                      {can && (
                        <input type="checkbox" aria-label={tl(r.meta.label)} className="size-4 accent-(--maya-neutral-black)" checked={picked.has(r.k)}
                          onChange={(e) => setPicked((s) => { const n = new Set(s); if (e.target.checked) n.add(r.k); else n.delete(r.k); return n; })} />
                      )}
                    </td>
                    <td className="px-2 py-2.5 font-medium text-(--ink)">{tl(r.meta.label)}</td>
                    <td className="px-2 py-2.5 text-(--ink-muted)">{show(r.meta.kind, r.current)}</td>
                    <td className="px-2 py-2.5 font-semibold text-(--ink)">{show(r.meta.kind, r.value)}</td>
                    <td className="px-2 py-2.5 text-(--ink-muted)">{r.page ? `p. ${r.page}` : "—"}</td>
                    <td className="px-2 py-2.5">
                      {r.state === "nuevo" && <Badge tone="ok">{tr("Nuevo")}</Badge>}
                      {r.state === "cambia" && <Badge tone="warning">{r.meta.kind === "date" ? tr("Cambia · queda en el historial") : tr("Cambia")}</Badge>}
                      {r.state === "igual" && <Badge>{tr("Igual")}</Badge>}
                      {r.state === "coincide" && <Badge tone="info">{r.current == null ? tr("Solo para comparar") : tr("Coincide")}</Badge>}
                      {r.state === "difiere" && <Badge tone="warning">{tr("No coincide")}</Badge>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Dialog>
  );
}

// ------------------------------------------------------------------ seguimiento del embarque
const KIND_LABEL: Record<DateKind, string> = { factura: "Factura del proveedor", embarque: "Embarcado (BL)", eta: "ETA", arribo: "Llegó a puerto", despacho: "Despacho aduanal", recibido: "Recibido en León" };
const KIND_HINT: Record<DateKind, string> = { factura: "factura comercial", embarque: "BL", eta: "BL o aviso de arribo", arribo: "aviso de arribo", despacho: "pedimento", recibido: "recepción guiada" };

export function ShipmentTimeline({ sipl, events, docs, types, people, userId }: { sipl: SiplRow; events: DateEvent[]; docs: SiplDoc[]; types: DocType[]; people: Record<string, string>; userId: string }) {
  const tr = useTr(ERP_PURCHASES);
  const tl = useTrLoose(ERP_LABELS);
  const [showLog, setShowLog] = useState(false);
  const now = today();
  const value: Record<DateKind, string | null> = {
    factura: sipl.invoice_date, embarque: sipl.bl_date, eta: sipl.eta, arribo: sipl.arrived_on, despacho: sipl.customs_cleared_on, recibido: sipl.received_on,
  };
  const lastOf = (k: DateKind) => [...events].reverse().find((e) => e.kind === k && e.new_date === value[k]);
  const docName = (id: string | null) => {
    const d = docs.find((x) => x.id === id);
    if (!d) return tr("documento");
    return types.find((t) => t.code === d.doc_type_code)?.name ?? d.file_name;
  };
  const who = (id: string | null) => (!id ? "—" : id === userId ? tr("tú") : (people[id] ?? "—"));
  const sourceText = (e: DateEvent | undefined, k: DateKind) =>
    !e ? tl(KIND_HINT[k]) : e.source === "documento" ? docName(e.document_id) : e.source === "manual" ? tr("a mano · {who}", { who: who(e.created_by) }) : e.source === "sistema" ? tr("sistema") : tr("registro inicial");
  const etaMoves = events.filter((e) => e.kind === "eta" && e.old_date && e.new_date).length;
  const prevEta = [...events].reverse().find((e) => e.kind === "eta" && e.new_date === sipl.eta && e.old_date)?.old_date ?? null;
  const kinds: DateKind[] = ["factura", "embarque", "eta", "arribo", "despacho", "recibido"];
  // Días: en el mar (embarque → llegada o hoy), en aduana (llegada → despacho o hoy), total (embarque → recepción o hoy).
  const atSea = sipl.bl_date ? daysBetween(sipl.bl_date, sipl.arrived_on ?? sipl.received_on ?? now) : null;
  const inCustoms = sipl.arrived_on ? daysBetween(sipl.arrived_on, sipl.customs_cleared_on ?? sipl.received_on ?? now) : null;
  const total = sipl.bl_date ? daysBetween(sipl.bl_date, sipl.received_on ?? now) : null;
  const stats = [
    atSea != null && atSea >= 0 ? tr("{n} días en el mar", { n: atSea }) : null,
    inCustoms != null && inCustoms >= 0 ? tr("{n} días en puerto y aduana", { n: inCustoms }) : null,
    // El total solo aporta cuando ya llegó (si sigue en el mar, es igual a los días en el mar).
    total != null && total >= 0 && (sipl.arrived_on || sipl.received_on) ? (sipl.received_on ? tr("{n} días del embarque a León", { n: total }) : tr("{n} días desde el embarque", { n: total })) : null,
    etaMoves ? (etaMoves === 1 ? tr("ETA movida 1 vez") : tr("ETA movida {n} veces", { n: etaMoves })) : null,
  ].filter(Boolean);

  return (
    <section className="rounded-(--radius-card) border border-(--border-card) bg-white px-5 pb-5 pt-4 shadow-(--shadow-card)">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-medium text-(--ink)">{tr("Seguimiento del embarque")}</h2>
        <p className="text-xs text-(--ink-muted)">{stats.join(" · ")}</p>
      </div>
      <ol className="relative mt-4 grid grid-cols-2 gap-y-5 sm:grid-cols-3 lg:grid-cols-6">
        <span aria-hidden className="absolute left-[8%] right-[8%] top-3 hidden h-0.5 bg-(--border-card) lg:block" />
        {kinds.map((k) => {
          const v = value[k];
          const estimated = k === "eta" && !sipl.arrived_on && !sipl.received_on;
          const state = !v ? "off" : estimated ? "est" : "done";
          return (
            <li key={k} className="relative text-center">
              <span className={cn("relative mx-auto mb-2 block size-6 rounded-full border-4 border-(--surface-card)",
                state === "done" ? "bg-ok ring-1 ring-ok" : state === "est" ? "bg-warning ring-1 ring-warning" : "bg-(--surface-card) ring-1 ring-(--ink-muted)/40")} />
              <p className="text-sm font-semibold text-(--ink)">{tl(KIND_LABEL[k])}</p>
              <p className="text-xs text-(--ink-muted)">
                {v ? fmtDate(v) : tr("pendiente")}
                {k === "eta" && prevEta && v ? ` (${tr("antes {d}", { d: fmtDate(prevEta) })})` : ""}
              </p>
              <p className="text-xs text-(--ink-muted)">{v ? sourceText(lastOf(k), k) : tl(KIND_HINT[k])}</p>
            </li>
          );
        })}
      </ol>
      {events.length > 0 && (
        <div className="mt-4">
          <button type="button" onClick={() => setShowLog((x) => !x)} className="text-xs font-medium text-(--ink-muted) hover:text-(--ink)">
            {showLog ? tr("Ocultar historial") : tr("Ver historial de fechas ({n})", { n: events.length })}
          </button>
          {showLog && (
            <ul className="mt-2 divide-y divide-(--border-card) text-xs">
              {[...events].reverse().map((e) => (
                <li key={e.id} className="flex flex-wrap gap-x-3 py-1.5 text-(--ink-muted)">
                  <span className="w-36 shrink-0">{whenFmt.format(new Date(e.created_at))}</span>
                  <span className="font-medium text-(--ink)">{tl(KIND_LABEL[e.kind])}</span>
                  <span>{e.old_date ? `${fmtDate(e.old_date)} → ` : ""}{e.new_date ? fmtDate(e.new_date) : tr("sin fecha")}</span>
                  <span>· {e.source === "documento" ? docName(e.document_id) : e.source === "manual" ? tr("a mano") : e.source === "sistema" ? tr("sistema") : tr("registro inicial")} · {who(e.created_by)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

// ------------------------------------------------------------------ revisar el packing list leído
type PRow = { key: number; line: string; material: string; block: string; bundle: string; supplier_ref: string; length_cm: string; width_cm: string; thickness_mm: string; qty: string; m2_doc: number | null; out: boolean };
const OUT = "__fuera";
const toStr = (v: number | string | undefined | null) => (v == null ? "" : String(v));
const numOf = (v: string) => (v.trim() === "" ? null : Number(v.replace(",", ".")));
const m2Of = (r: PRow) => { const l = numOf(r.length_cm), w = numOf(r.width_cm); return l && w ? (l * w) / 10000 : 0; };
/** Medidas fuera de lo normal para una placa (cm) o m² que no cuadra con el documento. */
function rowFlag(r: PRow, isM2: boolean): string | null {
  if (!isM2) return numOf(r.qty) && numOf(r.qty)! > 0 ? null : "Falta cantidad";
  const l = numOf(r.length_cm), w = numOf(r.width_cm);
  if (!l || !w) return "Falta medida";
  if (l < 60 || l > 400 || w < 30 || w > 250) return "Medida rara";
  if (r.m2_doc && Math.abs(m2Of(r) - r.m2_doc) > Math.max(0.05, r.m2_doc * 0.03)) return "m² ≠ documento";
  return null;
}

function PackingDialog({ doc, lines, canApply, onClose, onDone }: { doc: SiplDoc; lines: PackLine[]; canApply: boolean; onClose: () => void; onDone: () => void }) {
  const tr = useTr(ERP_PURCHASES);
  const toast = useToast();
  const [pending, start] = useTransition();
  const [rows, setRows] = useState<PRow[]>(() =>
    (doc.extraction?.slabs ?? []).map((s: PackingSlab, i) => ({
      key: i, line: s.line_id && lines.some((l) => l.id === s.line_id) ? s.line_id : OUT, material: s.material ?? "",
      block: s.block ?? "", bundle: s.bundle ?? "", supplier_ref: s.supplier_ref ?? "",
      length_cm: toStr(s.length_cm), width_cm: toStr(s.width_cm), thickness_mm: toStr(s.thickness_mm), qty: toStr(s.qty), m2_doc: s.m2_doc ?? null,
      out: !(s.line_id && lines.some((l) => l.id === s.line_id)),
    })),
  );
  const set = (key: number, patch: Partial<PRow>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  // Lo que la lectura no supo de qué producto es: se agrupa por material y se asigna de una vez.
  const unassigned = [...new Map(rows.filter((r) => r.out).map((r) => [r.material || "—", r])).keys()];
  const assignMaterial = (material: string, line: string) =>
    setRows((rs) => rs.map((r) => ((r.material || "—") === material && (r.out || r.line === OUT || !lines.some((l) => l.id === r.line)) ? { ...r, line, out: line === OUT } : r)));
  const unassignedLine = (material: string) => rows.find((r) => (r.material || "—") === material && r.out)?.line ?? OUT;
  const byLine = lines.map((l) => ({ line: l, isM2: (l.unit_code ?? "").toUpperCase() === "M2", rows: rows.filter((r) => !r.out && r.line === l.id) }));
  const included = byLine.flatMap((g) => g.rows.map((r) => ({ r, isM2: g.isM2 })));
  const blocking = included.filter(({ r, isM2 }) => { const f = rowFlag(r, isM2); return f === "Falta medida" || f === "Falta cantidad"; }).length;
  const flagged = included.filter(({ r, isM2 }) => rowFlag(r, isM2)).length;
  const warnings = doc.extraction?.warnings ?? [];
  const inp = "h-7 w-full min-w-0 rounded-lg border border-(--border-card) bg-white px-1.5 text-xs text-(--ink) focus:border-(--ink-muted) focus:outline-none";

  const create = () =>
    start(async () => {
      markOwnChange();
      const payload = byLine.filter((g) => g.rows.length).map((g) => ({
        line_id: g.line.id,
        slabs: g.rows.map((r) => ({
          block: r.block, bundle: r.bundle, supplier_ref: r.supplier_ref,
          length_cm: g.isM2 ? r.length_cm : null, width_cm: g.isM2 ? r.width_cm : null, thickness_mm: g.isM2 ? r.thickness_mm : null, qty: g.isM2 ? null : r.qty,
        })),
      }));
      const r = await applyPackingList(doc.id, payload);
      markOwnChange();
      if (!r.ok) return void toast.error(r.error);
      toast.ok(tr("{n} placas creadas en la SIPL", { n: r.data?.created ?? 0 }));
      onDone();
    });
  const dismiss = () =>
    start(async () => {
      const r = await dismissSiplDoc(doc.id);
      if (!r.ok) return void toast.error(r.error);
      toast.ok(tr("Lectura descartada"));
      onDone();
    });

  return (
    <Dialog
      open
      onClose={onClose}
      size="xl"
      dismissible={false}
      title={tr("Placas leídas de {name}", { name: doc.file_name })}
      description={tr("Revisa y corrige antes de crear. Medidas en cm y espesor en mm; la serie (SIPL-n) y el código MSI los pone el sistema.")}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-(--ink-muted)">
            {tr("Costo de la lectura: US${c}", { c: Number(doc.read_cost_usd).toFixed(3) })}
            {flagged > 0 && <> · <span className="text-warning">{flagged === 1 ? tr("1 placa por revisar") : tr("{n} placas por revisar", { n: flagged })}</span></>}
          </p>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onClose}>{tr("Regresar")}</Button>
            {canApply && <Button variant="secondary" disabled={pending} onClick={dismiss}>{tr("Descartar")}</Button>}
            {canApply && <Button disabled={pending || !included.length || blocking > 0} onClick={create}>{tr("Crear {n} placas", { n: included.length })}</Button>}
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {warnings.length > 0 && (
          <Alert tone="warning"><p className="font-medium">{tr("Revisar")}</p><ul className="mt-1 list-disc pl-5">{warnings.map((w, i) => <li key={i}>{w}</li>)}</ul></Alert>
        )}
        {blocking > 0 && <Alert tone="danger">{tr("{n} placas no tienen medida o cantidad: corrígelas o quítalas para poder crear.", { n: blocking })}</Alert>}
        {byLine.map(({ line, isM2, rows: list }) => {
          const total = isM2 ? list.reduce((t, r) => t + m2Of(r), 0) : list.reduce((t, r) => t + (numOf(r.qty) ?? 0), 0);
          const diff = line.billed_qty ? (total - line.billed_qty) / line.billed_qty : 0;
          const tone = !list.length ? "neutral" : Math.abs(diff) <= 0.02 ? "ok" : "warning";
          return (
            <section key={line.id} className="rounded-2xl border border-(--border-card) p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-(--ink)">{line.description}</p>
                  <p className="text-xs text-(--ink-muted)">{line.sku ? `${line.sku} · ` : ""}{tr("facturado {q}", { q: `${line.billed_qty.toLocaleString("es-MX", { maximumFractionDigits: 2 })} ${line.unit_code ?? ""}` })}</p>
                </div>
                <Badge tone={tone}>
                  {tr("{n} {u} · {q}", { n: list.length, u: isM2 ? tr("placas") : tr("lotes"), q: `${total.toLocaleString("es-MX", { maximumFractionDigits: 2 })} ${isM2 ? "m²" : (line.unit_code ?? "")}` })}
                  {list.length > 0 && line.billed_qty > 0 && ` · ${diff > 0 ? "+" : ""}${(diff * 100).toFixed(1)}%`}
                </Badge>
              </div>
              {line.existing > 0 && <p className="mt-2 text-xs text-warning">{tr("Este producto ya tiene {n} placas capturadas; estas se agregan. Revisa que no estén repetidas.", { n: line.existing })}</p>}
              {list.length > 0 && tone === "warning" && <p className="mt-2 text-xs text-(--ink-muted)">{diff < 0 ? tr("Faltan {q} contra lo facturado: revisa si el proveedor mandó menos o falta una hoja.", { q: `${Math.abs(total - line.billed_qty).toFixed(2)} ${isM2 ? "m²" : (line.unit_code ?? "")}` }) : tr("Sobran {q} contra lo facturado.", { q: `${(total - line.billed_qty).toFixed(2)} ${isM2 ? "m²" : (line.unit_code ?? "")}` })}</p>}
              {list.length > 0 && (
                <div className="mt-2 overflow-x-auto">
                  <table className="w-full min-w-[760px] text-xs">
                    <thead className="text-left text-(--ink-muted)">
                      <tr>
                        <th className="w-8 py-1.5 font-medium">#</th>
                        <th className="py-1.5 font-medium">{tr("Bloque")}</th>
                        <th className="py-1.5 font-medium">{tr("Bundle")}</th>
                        {isM2 ? (
                          <>
                            <th className="w-20 py-1.5 font-medium">{tr("Largo (cm)")}</th>
                            <th className="w-20 py-1.5 font-medium">{tr("Ancho (cm)")}</th>
                            <th className="w-20 py-1.5 font-medium">{tr("Espesor (mm)")}</th>
                            <th className="w-14 py-1.5 text-right font-medium">m²</th>
                            <th className="w-20 py-1.5 pr-3 text-right font-medium">{tr("m² doc.")}</th>
                          </>
                        ) : (
                          <th className="w-24 py-1.5 font-medium">{tr("Cantidad")}</th>
                        )}
                        <th className="py-1.5 font-medium">{tr("Núm. proveedor")}</th>
                        <th className="w-28" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-(--border-card)">
                      {list.map((r, i) => {
                        const flag = rowFlag(r, isM2);
                        return (
                          <tr key={r.key} className={cn(flag && "bg-warning/10")}>
                            <td className="py-1 pr-1 text-(--ink-muted)">{i + 1}</td>
                            <td className="py-1 pr-1"><input aria-label={tr("Bloque")} className={inp} value={r.block} maxLength={60} onChange={(e) => set(r.key, { block: e.target.value })} /></td>
                            <td className="py-1 pr-1"><input aria-label={tr("Bundle")} className={inp} value={r.bundle} maxLength={60} onChange={(e) => set(r.key, { bundle: e.target.value })} /></td>
                            {isM2 ? (
                              <>
                                <td className="py-1 pr-1"><input aria-label={tr("Largo (cm)")} inputMode="decimal" className={inp} value={r.length_cm} onChange={(e) => set(r.key, { length_cm: e.target.value })} /></td>
                                <td className="py-1 pr-1"><input aria-label={tr("Ancho (cm)")} inputMode="decimal" className={inp} value={r.width_cm} onChange={(e) => set(r.key, { width_cm: e.target.value })} /></td>
                                <td className="py-1 pr-1"><input aria-label={tr("Espesor (mm)")} inputMode="decimal" className={inp} value={r.thickness_mm} onChange={(e) => set(r.key, { thickness_mm: e.target.value })} /></td>
                                <td className="py-1 pr-1 text-right tabular-nums">{m2Of(r).toFixed(2)}</td>
                                <td className="py-1 pr-3 text-right tabular-nums text-(--ink-muted)">{r.m2_doc != null ? r.m2_doc.toFixed(2) : "—"}</td>
                              </>
                            ) : (
                              <td className="py-1 pr-1"><input aria-label={tr("Cantidad")} inputMode="decimal" className={inp} value={r.qty} onChange={(e) => set(r.key, { qty: e.target.value })} /></td>
                            )}
                            <td className="py-1 pr-1"><input aria-label={tr("Núm. proveedor")} className={inp} value={r.supplier_ref} maxLength={60} onChange={(e) => set(r.key, { supplier_ref: e.target.value })} /></td>
                            <td className="py-1 text-right whitespace-nowrap">
                              {flag && <span className="mr-1 rounded-full bg-warning/15 px-2 py-0.5 text-xs text-warning">{tr(flag as "Medida rara")}</span>}
                              <button type="button" aria-label={tr("Quitar placa")} onClick={() => set(r.key, { out: true, line: OUT })} className="rounded-full px-1.5 text-(--ink-muted) hover:bg-(--surface-subtle) hover:text-(--ink)">×</button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          );
        })}
        {unassigned.length > 0 && (
          <section className="rounded-2xl border border-warning/40 p-3">
            <p className="text-sm font-semibold text-(--ink)">{tr("Fuera de la SIPL")}</p>
            <p className="text-xs text-(--ink-muted)">{tr("Materiales que no se encontraron en la SIPL o placas que quitaste. Elige a qué renglón van o déjalos fuera.")}</p>
            <table className="mt-2 w-full text-xs">
              <thead className="text-left text-(--ink-muted)"><tr><th className="py-1.5 font-medium">{tr("Material en el documento")}</th><th className="w-20 py-1.5 font-medium">{tr("Placas")}</th><th className="w-64 py-1.5 font-medium">{tr("Va a")}</th></tr></thead>
              <tbody className="divide-y divide-(--border-card)">
                {unassigned.map((m) => (
                  <tr key={m}>
                    <td className="py-1.5 pr-2 text-(--ink)">{m}</td>
                    <td className="py-1.5">{rows.filter((r) => r.out && (r.material || "—") === m).length}</td>
                    <td className="py-1.5">
                      <Select aria-label={tr("Va a")} className="h-8 text-xs" value={unassignedLine(m)} onChange={(e) => assignMaterial(m, e.target.value)}>
                        <option value={OUT}>{tr("Dejar fuera")}</option>
                        {lines.map((l) => <option key={l.id} value={l.id}>{l.description}</option>)}
                      </Select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}
      </div>
    </Dialog>
  );
}
