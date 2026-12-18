"use client";

import { useState, useTransition } from "react";
import { Button, cn, Dialog, Field, Input, Popover, Select, useToast } from "@/components/ui";
import type { createBrowserClient } from "@/lib/supabase/browser";
import { useTr } from "@/lib/i18n/client";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";
import { DOC_MAX_BYTES, DOC_MIME_BY_EXT, type DocType } from "./shared";
import type { ActionResult } from "./actions";

/**
 * Piezas de los documentos de compras (OC y embarque): renglón por tipo, archivo, zona para arrastrar, subir y los diálogos
 * para elegir el tipo. La OC y la SIPL las usan igual para que se vean y se comporten igual.
 */

/** «Otros»: archivo sin tipo (solo quien ve costos). */
export const OTHER_DOC = "__otro";
export const extOf = (n: string) => (n.split(".").pop() ?? "").toLowerCase();
export const DOC_ACCEPT = Object.keys(DOC_MIME_BY_EXT).map((x) => `.${x}`).join(",");

type Tr = ReturnType<typeof useTr<typeof ERP_PURCHASES>>;

/**
 * Sube un archivo al bucket privado «embarques» dentro de `folder` (`<sipl>` o `oc/<oc>`) y devuelve su ruta y tipo.
 * Lanza un error con el mensaje para la persona si el archivo no se acepta.
 */
export async function uploadPurchaseFile(supabase: ReturnType<typeof createBrowserClient>, folder: string, file: File, tr: Tr) {
  const ext = extOf(file.name);
  const mime = file.type && Object.values(DOC_MIME_BY_EXT).includes(file.type) ? file.type : DOC_MIME_BY_EXT[ext];
  if (!mime) throw new Error(tr("«{name}»: solo PDF, imagen, Excel, XML o ZIP.", { name: file.name }));
  if (file.size > DOC_MAX_BYTES) throw new Error(tr("«{name}» pesa más de 25 MB.", { name: file.name }));
  const safe = file.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9._-]+/g, "_").slice(-80);
  const path = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${safe}`;
  const up = await supabase.storage.from("embarques").upload(path, file, { contentType: mime, upsert: false });
  if (up.error) throw new Error(tr("No se pudo subir «{name}».", { name: file.name }));
  return { path, mime };
}

/** Abre (o descarga) un documento con su enlace temporal. La ventana se abre antes para que el navegador no la bloquee. */
export async function openPurchaseDoc(getUrl: () => Promise<ActionResult<{ url: string }>>, download: boolean, onError: (msg: string) => void) {
  const w = download ? null : window.open("", "_blank");
  const r = await getUrl();
  if (!r.ok || !r.data) {
    w?.close();
    return onError(r.ok ? "" : r.error);
  }
  if (w) w.location.href = r.data.url;
  else window.location.href = r.data.url;
}

/** Renglón de un tipo de documento: marca (✓, ! o –), nombre, archivos (con quién y cuándo subió el último) y «+ Subir». */
export function DocTypeRow({ label, sub, prices, files, missing, meta, action }: {
  label: string; sub: string; prices?: boolean; files: React.ReactNode[]; missing?: boolean; meta?: string; action?: React.ReactNode;
}) {
  const tr = useTr(ERP_PURCHASES);
  const has = files.length > 0;
  return (
    <div className="grid gap-x-4 gap-y-2 border-t border-(--border-card) py-3 sm:grid-cols-[1.5rem_minmax(0,13rem)_minmax(0,1fr)_auto] sm:items-center">
      <span className={cn("hidden size-5 place-items-center rounded-full text-xs font-bold sm:grid", has ? "bg-ok/15 text-ok" : missing ? "bg-warning/15 text-warning" : "bg-(--surface-subtle) text-(--ink-muted)")}>
        {has ? "✓" : missing ? "!" : "–"}
      </span>
      <div className="min-w-0">
        <p className="text-sm font-medium text-(--ink)">
          {label}
          {prices && <span className="ml-1.5 inline-block whitespace-nowrap rounded-full bg-(--surface-subtle) px-2 py-0.5 text-xs font-medium text-(--ink-muted)">{tr("con precios")}</span>}
        </p>
        <p className="text-xs text-(--ink-muted)">{sub}</p>
      </div>
      <div className="min-w-0 space-y-1.5">
        {has ? files : <span className="text-sm text-(--ink-muted)">{missing ? tr("Falta") : "—"}</span>}
        {has && meta && <p className="text-xs text-(--ink-muted)">{meta}</p>}
      </div>
      <div className="sm:text-right">{action}</div>
    </div>
  );
}

/** Archivo: extensión, nombre (abre) y menú «⋯». `extra` va a la derecha (estado de la lectura, etc.). */
export function DocFileChip({ fileName, notes, onOpen, menu, extra }: {
  fileName: string; notes?: string | null; onOpen: () => void; menu: (close: () => void) => React.ReactNode; extra?: React.ReactNode;
}) {
  const tr = useTr(ERP_PURCHASES);
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <span className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-xl bg-(--surface-subtle) py-1 pl-1.5 pr-1">
        <span className="shrink-0 rounded-md bg-(--maya-neutral-black) px-1.5 py-0.5 text-xs font-semibold uppercase text-white">{extOf(fileName).slice(0, 4) || "—"}</span>
        <button type="button" onClick={onOpen} className="min-w-0 truncate text-sm text-(--ink) hover:underline" title={fileName}>{fileName}</button>
        <Popover label={tr("Opciones del archivo")} align="right" trigger={() => <span className="grid size-6 place-items-center rounded-full text-(--ink-muted) hover:bg-white">⋯</span>}>
          {menu}
        </Popover>
      </span>
      {notes && <span className="text-xs text-(--ink-muted)">«{notes}»</span>}
      {extra}
    </div>
  );
}

/** Zona para arrastrar o elegir archivos. */
export function DocDropZone({ onClick }: { onClick: () => void }) {
  const tr = useTr(ERP_PURCHASES);
  return (
    <button type="button" onClick={onClick} className="mt-3 w-full rounded-2xl border-[1.5px] border-dashed border-(--border-card) px-4 py-3 text-center text-sm text-(--ink-muted) hover:border-(--ink-muted) hover:text-(--ink)">
      {tr("Arrastra archivos aquí o haz clic · PDF, imagen, Excel o ZIP · hasta 25 MB")}
    </button>
  );
}

/** Subir varios: de qué documento es cada archivo (el tipo se adivina por el nombre). */
export function DocUploadDialog({ queue, types, allowOther, onClose, onUpload }: {
  queue: { file: File; type: string }[]; types: DocType[]; allowOther: boolean; onClose: () => void; onUpload: (items: { file: File; type: string; note?: string }[]) => void;
}) {
  const tr = useTr(ERP_PURCHASES);
  const [items, setItems] = useState(queue.map((q) => ({ ...q, note: "" })));
  const valid = items.every((i) => i.type !== OTHER_DOC || allowOther);
  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={items.length === 1 ? tr("Subir 1 archivo") : tr("Subir {n} archivos", { n: items.length })}
      description={tr("Revisa de qué documento es cada uno; el tipo se adivina por el nombre.")}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{tr("Regresar")}</Button>
          <Button disabled={!valid} onClick={() => onUpload(items)}>{tr("Subir")}</Button>
        </div>
      }
    >
      <div className="space-y-3">
        {items.map((it, i) => (
          <div key={i} className="grid gap-2 rounded-xl border border-(--border-card) p-3 sm:grid-cols-[minmax(0,1fr)_14rem]">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-(--ink)" title={it.file.name}>{it.file.name}</p>
              <p className="text-xs text-(--ink-muted)">{it.file.size < 1024 * 1024 ? `${Math.max(1, Math.round(it.file.size / 1024))} KB` : `${(it.file.size / 1024 / 1024).toFixed(1)} MB`}</p>
              <Input className="mt-2 h-8" maxLength={300} placeholder={tr("Nota (opcional)")} aria-label={tr("Nota")} value={it.note} onChange={(e) => setItems((x) => x.map((y, j) => (j === i ? { ...y, note: e.target.value } : y)))} />
            </div>
            <Select aria-label={tr("Documento")} value={it.type} onChange={(e) => setItems((x) => x.map((y, j) => (j === i ? { ...y, type: e.target.value } : y)))}>
              {types.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}
              {allowOther && <option value={OTHER_DOC}>{tr("Otros")}</option>}
            </Select>
          </div>
        ))}
      </div>
    </Dialog>
  );
}

/** Cambiar el tipo o la nota de un archivo ya subido. */
export function DocEditDialog({ fileName, type: initialType, notes, types, allowOther, onClose, onSave }: {
  fileName: string; type: string | null; notes: string | null; types: DocType[]; allowOther: boolean; onClose: () => void;
  onSave: (type: string | null, note: string) => Promise<ActionResult>;
}) {
  const tr = useTr(ERP_PURCHASES);
  const toast = useToast();
  const [pending, start] = useTransition();
  const [type, setType] = useState(initialType ?? OTHER_DOC);
  const [note, setNote] = useState(notes ?? "");
  return (
    <Dialog
      open
      onClose={onClose}
      title={fileName}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{tr("Regresar")}</Button>
          <Button disabled={pending} onClick={() => start(async () => {
            const r = await onSave(type === OTHER_DOC ? null : type, note);
            if (!r.ok) return void toast.error(r.error);
            toast.ok(tr("Documento actualizado"));
            onClose();
          })}>{tr("Guardar")}</Button>
        </div>
      }
    >
      <div className="grid gap-3">
        <Field label={tr("Documento")} htmlFor="dc-type">
          <Select id="dc-type" value={type} onChange={(e) => setType(e.target.value)}>
            {types.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}
            {allowOther && <option value={OTHER_DOC}>{tr("Otros")}</option>}
          </Select>
        </Field>
        <Field label={tr("Nota")} htmlFor="dc-note"><Input id="dc-note" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </div>
    </Dialog>
  );
}
