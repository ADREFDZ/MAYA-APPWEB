"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { cn, useConfirm, useToast } from "@/components/ui";
import { makeCopy } from "@/lib/erp/image-optimize";
import { createBrowserClient } from "@/lib/supabase/browser";
import { useTr } from "@/lib/i18n/client";
import { ERP_SALES } from "@/lib/i18n/phrases/erp-sales";
import { addDeliveryPhoto, removeDeliveryPhoto } from "./acts-actions";
import type { DeliveryPhoto } from "./acts-shared";

/**
 * Fotos de la remisión (bucket privado). Con el celular abre la cámara. La foto se reduce en el navegador
 * (lado mayor 1600 px) antes de subirla, para que suba rápido con datos móviles.
 */
export function DeliveryPhotos({ deliveryId, kind, photos, canAdd, canRemove, className, onOwnChange }: {
  deliveryId: string;
  kind: "carga" | "acta";
  photos: DeliveryPhoto[];
  canAdd: boolean;
  canRemove: boolean;
  className?: string;
  /** Avisa que el cambio es propio (para no mostrar «otra persona actualizó»). */
  onOwnChange?: () => void;
}) {
  const tr = useTr(ERP_SALES);
  const toast = useToast();
  const confirm = useConfirm();
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(0);

  async function upload(list: FileList | null) {
    const files = Array.from(list ?? []).filter((f) => f.type.startsWith("image/"));
    if (!files.length) return;
    setBusy(files.length);
    onOwnChange?.();
    const supabase = createBrowserClient();
    let ok = 0;
    for (const f of files) {
      try {
        const copy = await makeCopy(f, 1600, 0.82);
        const path = `${deliveryId}/${kind}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${copy.type === "image/webp" ? "webp" : "jpg"}`;
        const up = await supabase.storage.from("remisiones").upload(path, copy.blob, { contentType: copy.type, upsert: false });
        if (up.error) throw new Error(up.error.message);
        const r = await addDeliveryPhoto(deliveryId, kind, path, null, null);
        if (!r.ok) toast.error(r.error);
        else ok++;
      } catch {
        toast.error(tr("No se pudo subir «{name}».", { name: f.name }));
      }
      setBusy((n) => n - 1);
    }
    if (input.current) input.current.value = "";
    if (ok) { onOwnChange?.(); toast.ok(ok === 1 ? tr("Foto guardada") : tr("{n} fotos guardadas", { n: ok })); router.refresh(); }
  }

  async function remove(p: DeliveryPhoto) {
    if (!(await confirm({ title: tr("¿Quitar esta foto?"), body: tr("Se borra de la remisión."), confirmLabel: tr("Quitar"), tone: "danger" }))) return;
    onOwnChange?.();
    const r = await removeDeliveryPhoto(p.id);
    if (!r.ok) toast.error(r.error);
    else router.refresh();
  }

  return (
    <div className={cn("flex flex-wrap gap-2", className)}>
      {photos.map((p) => (
        <div key={p.id} className="group relative">
          <a href={p.url ?? undefined} target="_blank" rel="noreferrer" className="block size-20 overflow-hidden rounded-xl bg-(--surface-subtle)">
            {p.url && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={p.url} alt={p.caption ?? tr("Foto de la remisión")} className="size-full object-cover" loading="lazy" />
            )}
          </a>
          {canRemove && (
            <button type="button" onClick={() => remove(p)} aria-label={tr("Quitar foto")} className="absolute -right-1.5 -top-1.5 hidden size-6 place-items-center rounded-full bg-white text-xs text-(--ink) shadow group-hover:grid">×</button>
          )}
        </div>
      ))}
      {Array.from({ length: busy }).map((_, i) => <div key={`b${i}`} className="size-20 animate-pulse rounded-xl bg-(--surface-subtle)" />)}
      {canAdd && (
        <label className="grid size-20 cursor-pointer place-items-center rounded-xl border border-dashed border-(--border-card) text-center text-xs text-(--ink-muted) hover:text-(--ink)">
          <span>+ {tr("Foto")}</span>
          <input ref={input} type="file" accept="image/*" capture="environment" multiple className="sr-only" onChange={(e) => void upload(e.target.files)} />
        </label>
      )}
      {!canAdd && photos.length === 0 && <p className="text-xs text-(--ink-muted)">{tr("Sin fotos.")}</p>}
    </div>
  );
}
