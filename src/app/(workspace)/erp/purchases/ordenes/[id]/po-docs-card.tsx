"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState, useTransition } from "react";
import { Badge, Button, cn, HoldButton, MenuItem, MenuSeparator, useToast } from "@/components/ui";
import { createBrowserClient } from "@/lib/supabase/browser";
import { useTr } from "@/lib/i18n/client";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";
import { dateFormat } from "@/lib/i18n/format";
import { poDocUrl, registerPoDoc, removePoDoc, updatePoDoc } from "../../docs-actions";
import { DOC_ACCEPT, DocDropZone, DocEditDialog, DocFileChip, DocTypeRow, DocUploadDialog, OTHER_DOC, openPurchaseDoc, uploadPurchaseFile } from "../../doc-pieces";
import { guessDocType, type DocType, type DocsSummary, type PoDoc } from "../../shared";

const dayFmt = dateFormat({ day: "numeric", month: "short", timeZone: "America/Mexico_City" });

type Props = {
  poId: string;
  /** La OC cancelada ya no recibe archivos. */
  open: boolean;
  types: DocType[];
  docs: PoDoc[];
  /** Resumen de documentos de cada SIPL de la OC (folio para el enlace). */
  sipls: { id: string; folio: string; summary: DocsSummary | null }[];
  people: Record<string, string>;
  userId: string;
  /** Compras / Costos: sube, cambia y quita. */
  canManage: boolean;
  showCosts: boolean;
};

/**
 * Documentos de la compra (cotización del proveedor, OC firmada, cotizaciones de flete…) y, abajo, el resumen de los de cada
 * embarque con su enlace. Mismas piezas que los documentos de la SIPL.
 */
export function PoDocsCard({ poId, open, types, docs, sipls, people, userId, canManage, showCosts }: Props) {
  const tr = useTr(ERP_PURCHASES);
  const toast = useToast();
  const router = useRouter();
  const [, start] = useTransition();
  const [uploading, setUploading] = useState(0);
  const [queue, setQueue] = useState<{ file: File; type: string }[] | null>(null);
  const [edit, setEdit] = useState<PoDoc | null>(null);
  const [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const target = useRef<string>("__picker");
  const canUpload = open && canManage;
  const name = (id: string | null) => (!id ? "—" : id === userId ? tr("tú") : (people[id] ?? "—"));

  const byType = useMemo(() => {
    const m = new Map<string, PoDoc[]>();
    for (const d of docs) m.set(d.doc_type_code ?? OTHER_DOC, [...(m.get(d.doc_type_code ?? OTHER_DOC) ?? []), d]);
    return m;
  }, [docs]);
  const rows = types.filter((t) => (t.is_active || byType.has(t.code)) && (showCosts || !t.has_prices));
  const uploadable = rows.filter((t) => t.is_active);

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
    setQueue(files.map((file) => ({ file, type: guessDocType(file.name, codes) ?? (showCosts ? OTHER_DOC : (codes[0] ?? OTHER_DOC)) })));
  }

  async function uploadAll(items: { file: File; type: string; note?: string }[]) {
    setQueue(null);
    const supabase = createBrowserClient();
    setUploading(items.length);
    for (const { file, type, note } of items) {
      try {
        const { path, mime } = await uploadPurchaseFile(supabase, `oc/${poId}`, file, tr);
        const r = await registerPoDoc({ po_id: poId, doc_type_code: type === OTHER_DOC ? null : type, path, file_name: file.name, mime, size_bytes: file.size, notes: note ?? null });
        if (!r.ok) throw new Error(r.error);
      } catch (e) {
        toast.error(e instanceof Error ? e.message : tr("No se pudo subir «{name}».", { name: file.name }));
      }
      setUploading((n) => n - 1);
    }
    start(() => router.refresh());
  }

  const openDoc = (d: PoDoc, download = false) =>
    openPurchaseDoc(() => poDocUrl(d.id, download), download, (msg) => toast.error(msg || tr("No se pudo abrir el archivo.")));

  const remove = (d: PoDoc) =>
    start(async () => {
      const r = await removePoDoc(d.id);
      if (!r.ok) return void toast.error(r.error);
      toast.ok(tr("Documento quitado"));
      router.refresh();
    });

  const chip = (d: PoDoc) => (
    <DocFileChip
      key={d.id}
      fileName={d.file_name}
      notes={d.notes}
      onOpen={() => openDoc(d)}
      menu={(close) => (
        <>
          <MenuItem onClick={() => { close(); void openDoc(d); }}>{tr("Abrir")}</MenuItem>
          <MenuItem onClick={() => { close(); void openDoc(d, true); }}>{tr("Descargar")}</MenuItem>
          {canUpload && <MenuItem onClick={() => { close(); setEdit(d); }}>{tr("Cambiar tipo o nota")}</MenuItem>}
          {canUpload && <><MenuSeparator /><div className="p-1"><HoldButton className="w-full" onConfirm={() => { close(); remove(d); }}>{tr("Mantén para quitar")}</HoldButton></div></>}
        </>
      )}
    />
  );

  const row = (key: string, label: string, sub: string, prices: boolean, list: PoDoc[], req: boolean) => {
    const last = list[list.length - 1];
    const missing = req && !list.length;
    return (
      <DocTypeRow
        key={key}
        label={label}
        sub={sub}
        prices={prices}
        files={list.map(chip)}
        missing={missing}
        meta={last ? `${name(last.created_by)} · ${dayFmt.format(new Date(last.created_at))}` : undefined}
        action={canUpload ? <Button size="sm" variant={missing ? "primary" : "secondary"} onClick={() => choose(key)}>{tr("+ Subir")}</Button> : undefined}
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
          <h2 className="text-base font-medium text-(--ink)">{tr("Documentos")}</h2>
          <p className="text-xs text-(--ink-muted)">{tr("Los de la compra, antes de que exista la factura del proveedor. Los archivos son privados.")}</p>
        </div>
        {uploading > 0 && <Badge tone="info" className="animate-pulse">{tr("Subiendo {n}…", { n: uploading })}</Badge>}
      </div>

      <div className="mt-3">
        {rows.map((t) => row(t.code, t.name, t.required ? tr("Obligatorio") : tr("Opcional"), t.has_prices, byType.get(t.code) ?? [], t.required))}
        {showCosts && (byType.has(OTHER_DOC) || canUpload) && row(OTHER_DOC, tr("Otros"), tr("Cualquier otro archivo"), false, byType.get(OTHER_DOC) ?? [], false)}
      </div>

      {sipls.length > 0 && (
        <div className="mt-1 border-t border-(--border-card) pt-3">
          <p className="mb-2 text-xs font-medium text-(--ink-muted)">{tr("Del embarque")}</p>
          <div className="space-y-2">
            {sipls.map((s) => {
              const sm = s.summary;
              const complete = sm && sm.required_total > 0 && sm.required_done === sm.required_total;
              return (
                <div key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-(--radius-nested) bg-(--surface-subtle) px-4 py-3">
                  <p className="min-w-0 flex-1 text-sm font-medium text-(--ink)">
                    {tr("SIPL {folio}", { folio: s.folio })}{" "}
                    <span className="font-normal text-(--ink-muted)">· {sm?.files === 1 ? tr("1 archivo") : tr("{n} archivos", { n: sm?.files ?? 0 })}</span>
                  </p>
                  {sm && sm.required_total > 0 && (
                    <Badge tone={complete ? "ok" : "warning"}>{tr("{a} de {b} obligatorios", { a: sm.required_done, b: sm.required_total })}</Badge>
                  )}
                  <Link href={`/erp/purchases/sipl/${s.id}`} className="text-sm font-medium text-(--ink) underline underline-offset-2">{tr("Ver documentos")}</Link>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {canUpload && <DocDropZone onClick={() => choose("__picker")} />}

      {queue && <DocUploadDialog queue={queue} types={uploadable} allowOther={showCosts} onClose={() => setQueue(null)} onUpload={uploadAll} />}
      {edit && (
        <DocEditDialog
          fileName={edit.file_name}
          type={edit.doc_type_code}
          notes={edit.notes}
          types={uploadable}
          allowOther={showCosts}
          onClose={() => setEdit(null)}
          onSave={async (type, note) => {
            const r = await updatePoDoc(edit.id, type, note);
            if (r.ok) start(() => router.refresh());
            return r;
          }}
        />
      )}
    </section>
  );
}
