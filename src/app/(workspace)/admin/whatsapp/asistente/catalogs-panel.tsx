"use client";

import { useRef, useState, useTransition } from "react";
import { Badge, Button, Card, Drawer, EmptyState, Field, HoldButton, Input, Switch, Textarea, useToast } from "@/components/ui";
import { realtimeClient } from "@/lib/realtime";
import { deleteCatalog, saveCatalog } from "./actions";
import type { CatalogRow } from "./types";
import { useTr } from "@/lib/i18n/client";
import { WHATSAPP } from "@/lib/i18n/phrases/whatsapp";

type Draft = { id?: string; title: string; description: string; is_active: boolean; storage_path: string | null; file_name: string | null; file_size: number | null };
const MAX_BYTES = 50 * 1024 * 1024;
const sizeLabel = (b: number | null) => (b ? `${(b / 1024 / 1024).toFixed(1)} MB` : "");
/** Nombre de archivo seguro: sin acentos ni símbolos. */
const safeName = (n: string) =>
  `${n.replace(/\.pdf$/i, "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9._ ()-]+/g, "-").replace(/-+/g, "-").slice(0, 100) || "catalogo"}.pdf`;

/**
 * Catálogos en PDF que el asistente puede enviar por WhatsApp. El modelo solo ve el nombre y la descripción con un
 * código corto; el archivo lo elige y lo envía el servidor desde un bucket privado (sin ligas públicas).
 */
export function CatalogsPanel({ rows, onChange }: { rows: CatalogRow[]; onChange: (row: CatalogRow | { id: string; deleted: true }) => void }) {
  const tr = useTr(WHATSAPP);
  const toast = useToast();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const input = useRef<HTMLInputElement>(null);

  const open = (r?: CatalogRow) => {
    setError(null);
    setFile(null);
    setDraft(r ? { id: r.id, title: r.title, description: r.description, is_active: r.is_active, storage_path: r.storage_path, file_name: r.file_name, file_size: r.file_size } : { title: "", description: "", is_active: true, storage_path: null, file_name: null, file_size: null });
  };

  const pickFile = (f: File | undefined) => {
    setError(null);
    if (!f) return;
    if (f.type !== "application/pdf" || !/\.pdf$/i.test(f.name)) return void setError("Solo archivos PDF.");
    if (f.size > MAX_BYTES) return void setError(tr("El PDF pasa de 50 MB; WhatsApp no lo enviaría."));
    setFile(f);
    setDraft((d) => (d && !d.title ? { ...d, title: f.name.replace(/\.pdf$/i, "").slice(0, 80) } : d));
  };

  const save = () =>
    start(async () => {
      if (!draft) return;
      setError(null);
      let path = draft.storage_path;
      let name = draft.file_name;
      let size = draft.file_size;
      if (file) {
        path = `catalogos/${crypto.randomUUID()}.pdf`;
        name = safeName(file.name);
        size = file.size;
        const { error: upErr } = await realtimeClient().storage.from("bot-catalogos").upload(path, file, { contentType: "application/pdf", upsert: false });
        if (upErr) return void setError(tr("No se pudo subir el PDF. Revisa que se haya corrido la migración del asistente."));
      }
      if (!path || !name) return void setError(tr("Elige el PDF del catálogo."));
      const res = await saveCatalog({ id: draft.id, title: draft.title, description: draft.description, is_active: draft.is_active, storage_path: path, file_name: name, file_size: size });
      if (!res.ok) {
        if (file && path) await realtimeClient().storage.from("bot-catalogos").remove([path]);
        return void setError(res.error);
      }
      onChange({ id: res.data!.id, title: draft.title.trim(), description: draft.description.trim(), storage_path: path, file_name: name, file_size: size, is_active: draft.is_active, position: rows.find((r) => r.id === draft.id)?.position ?? rows.length + 1, updated_at: new Date().toISOString() });
      toast.ok(draft.id ? tr("Catálogo guardado") : tr("Catálogo agregado"));
      setDraft(null);
    });

  const remove = (id: string) =>
    start(async () => {
      const res = await deleteCatalog(id);
      if (!res.ok) return void toast.error(res.error);
      onChange({ id, deleted: true });
      toast.ok(tr("Catálogo eliminado"));
      setDraft(null);
    });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-xs text-(--ink-muted)">
          {tr("El asistente envía el PDF cuando la persona lo pide o le sirve (máximo los que marques en Configuración). Escribe una descripción clara: con ella decide cuál mandar.")}
        </p>
        <Button size="sm" onClick={() => open()}>{tr("Agregar catálogo")}</Button>
      </div>

      {rows.length ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {rows.map((r) => (
            <Card key={r.id} className="cursor-pointer space-y-2 p-4 transition-colors hover:border-(--maya-neutral-black)/20" onClick={() => open(r)}>
              <div className="flex items-start justify-between gap-2">
                <p className="text-sm font-medium text-(--ink)">{r.title}</p>
                {r.is_active ? <Badge tone="ok">{tr("Activo")}</Badge> : <Badge>{tr("Inactivo")}</Badge>}
              </div>
              <p className="line-clamp-2 text-xs text-(--ink-muted)">{r.description || tr("Sin descripción")}</p>
              <p className="truncate font-mono text-xs text-(--ink-muted)">{r.file_name} {sizeLabel(r.file_size) && `· ${sizeLabel(r.file_size)}`}</p>
            </Card>
          ))}
        </div>
      ) : (
        <EmptyState title={tr("Sin catálogos")} description={tr("Sube los PDF de las colecciones de MAYA para que el asistente los pueda enviar.")} />
      )}

      {draft && (
        <Drawer flush
          open
          onClose={() => setDraft(null)}
          title={draft.id ? tr("Editar catálogo") : tr("Nuevo catálogo")}
          footer={
            <div className="flex items-center justify-between gap-2">
              {draft.id ? <HoldButton onConfirm={() => remove(draft.id!)} disabled={pending}>{tr("Mantén para eliminar")}</HoldButton> : <span />}
              <div className="flex gap-2">
                <Button variant="ghost" onClick={() => setDraft(null)}>{tr("Regresar")}</Button>
                <Button disabled={pending || draft.title.trim().length < 2 || (!file && !draft.storage_path)} onClick={save}>{pending ? "Guardando…" : "Guardar"}</Button>
              </div>
            </div>
          }
        >
          <div className="space-y-4 px-6 py-5">
            {error && <p className="rounded-xl bg-danger/5 px-3 py-2 text-xs text-danger">{error}</p>}
            <Field label={tr("Archivo PDF")} htmlFor="cat-file" hint={tr("Hasta 50 MB. Se guarda en un espacio privado de MAYA Systems.")}>
              <div className="flex flex-wrap items-center gap-2">
                <input ref={input} id="cat-file" type="file" accept="application/pdf" className="hidden" onChange={(e) => pickFile(e.target.files?.[0])} />
                <Button variant="secondary" size="sm" onClick={() => input.current?.click()}>{draft.storage_path || file ? "Cambiar PDF" : "Elegir PDF"}</Button>
                <span className="truncate text-xs text-(--ink-muted)">{file ? `${file.name} · ${sizeLabel(file.size)}` : draft.file_name ?? tr("Ningún archivo")}</span>
              </div>
            </Field>
            <Field label={tr("Nombre del catálogo")} htmlFor="cat-title" hint={tr("Así lo menciona el asistente, p. ej. «Colección Mármoles 2026».")}>
              <Input id="cat-title" maxLength={80} value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
            </Field>
            <Field label={tr("Qué contiene")} htmlFor="cat-desc" hint={tr("Materiales, colores y usos. Con esto el asistente elige cuál enviar.")}>
              <Textarea id="cat-desc" rows={3} maxLength={300} value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
            </Field>
            <Switch checked={draft.is_active} onChange={(v) => setDraft({ ...draft, is_active: v })} label={draft.is_active ? "El asistente lo puede enviar" : "Inactivo"} />
          </div>
        </Drawer>
      )}
    </div>
  );
}
