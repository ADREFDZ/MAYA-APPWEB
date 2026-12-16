"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Alert, Button, Dialog, Field, Input, useToast } from "@/components/ui";
import { useTr } from "@/lib/i18n/client";
import { ERP_SALES } from "@/lib/i18n/phrases/erp-sales";

/**
 * Enlace para firmar desde el celular (hoja de selección, acta de entrega): vence en 3 días, sirve una vez y la
 * clave solo se ve aquí. Se manda por WhatsApp, correo o copiándolo.
 */
export function SignLinkDialog({ title, description, docName, sentTo, resend, create, onClose }: {
  title: string;
  description: string;
  /** Cómo se llama el documento en el mensaje al cliente (siempre en español). */
  docName: string;
  sentTo: string | null;
  /** Ya hay un enlace activo: el nuevo lo reemplaza. */
  resend: boolean;
  create: (to: string) => Promise<{ ok: true; data?: { url: string } } | { ok: false; error: string }>;
  onClose: () => void;
}) {
  const tr = useTr(ERP_SALES);
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [to, setTo] = useState(sentTo ?? "");
  const [url, setUrl] = useState<string | null>(null);
  const make = () =>
    start(async () => {
      const r = await create(to);
      if (!r.ok) toast.error(r.error);
      else { setUrl(r.data?.url ?? null); router.refresh(); }
    });
  // El mensaje al cliente va en español, como los documentos impresos.
  const message = url ? `Hola, te comparto ${docName} de MAYA Stone Imports para revisar y firmar: ${url}` : "";
  const copy = async () => {
    if (!url) return;
    try { await navigator.clipboard.writeText(url); toast.ok(tr("Enlace copiado")); } catch { toast.error(tr("No se pudo copiar")); }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={title}
      description={description}
      footer={url ? <Button onClick={onClose}>{tr("Listo")}</Button> : (
        <>
          <Button variant="ghost" onClick={onClose}>{tr("Cancelar")}</Button>
          <Button disabled={pending} onClick={make}>{tr("Crear enlace")}</Button>
        </>
      )}
    >
      {!url ? (
        <div className="space-y-3">
          {resend && <Alert tone="info">{tr("Al crear un enlace nuevo, el anterior deja de funcionar.")}</Alert>}
          <Field label={tr("Para quién (nombre o teléfono)")} htmlFor="sign-link-to">
            <Input id="sign-link-to" value={to} maxLength={200} onChange={(e) => setTo(e.target.value)} />
          </Field>
        </div>
      ) : (
        <div className="space-y-3">
          <Input readOnly value={url} onFocus={(e) => e.currentTarget.select()} className="font-mono text-xs" aria-label={tr("Enlace")} />
          <div className="flex flex-wrap gap-2">
            <a href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer" className="inline-flex h-9 items-center rounded-full bg-(--ink) px-4 text-sm font-medium text-white">WhatsApp</a>
            <a href={`mailto:?subject=${encodeURIComponent(docName)}&body=${encodeURIComponent(message)}`} className="inline-flex h-9 items-center rounded-full border border-(--border-card) px-4 text-sm font-medium text-(--ink)">{tr("Correo")}</a>
            <Button variant="secondary" onClick={copy}>{tr("Copiar enlace")}</Button>
          </div>
          <p className="text-xs text-(--ink-muted)">{tr("Este enlace solo se muestra ahora. Si se pierde, crea uno nuevo.")}</p>
        </div>
      )}
    </Dialog>
  );
}
