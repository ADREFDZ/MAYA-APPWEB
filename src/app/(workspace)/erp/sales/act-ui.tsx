"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Alert, Badge, Button, Checkbox, Dialog, Field, Input, SignaturePad, useToast } from "@/components/ui";
import { formatQty } from "@/lib/erp/inventory";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { ERP_SALES } from "@/lib/i18n/phrases/erp-sales";
import { linkAct, revokeAct, signAct } from "./acts-actions";
import { ACT_TERMS, actProblems, type ActLine, type DeliveryAct, type DeliveryPhoto } from "./acts-shared";
import { ActLinesForm, emptyAnswers } from "./act-form";
import { DeliveryPhotos } from "./delivery-photos";
import { SignLinkDialog } from "./sign-link-dialog";

const fmtDateTime = (d: string) => new Intl.DateTimeFormat("es-MX", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "America/Mexico_City" }).format(new Date(d));

/**
 * Acta de entrega (plan de Marco): quien recibe revisa cada renglón, anota detalles y firma. Es evidencia:
 * no cambia inventario ni montos. Se llena cuando el material ya salió.
 */
export function ActCard({ deliveryId, folio, act, draftLines, photos, canManage, onOwnChange }: {
  deliveryId: string;
  folio: string;
  act: DeliveryAct | null;
  /** Renglones de la remisión para firmar (si el acta aún no existe). */
  draftLines: ActLine[];
  /** Fotos de los detalles (tipo «acta»). */
  photos: DeliveryPhoto[];
  canManage: boolean;
  /** Avisa que el cambio es propio (para no mostrar «otra persona actualizó»). */
  onOwnChange?: () => void;
}) {
  const tr = useTr(ERP_SALES);
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [signing, setSigning] = useState(false);
  const [linking, setLinking] = useState(false);
  const signed = act?.status === "firmada";
  const lines = act?.lines?.length ? act.lines : draftLines;
  const details = signed ? lines.filter((l) => l.condition === "detalle").length : 0;

  return (
    <section className="space-y-3 rounded-(--radius-card) border border-(--border-card) bg-white px-5 pb-5 pt-4 shadow-(--shadow-card)">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-base font-medium text-(--ink)">{tr("Acta de entrega")}</h2>
          <p className="text-xs text-(--ink-muted)">{tr("Quien recibe revisa cada renglón, anota si algo llegó con detalle y firma. Se firma en el celular del chofer o con un enlace.")}</p>
        </div>
        {signed ? (
          <Badge tone={details ? "warning" : "ok"}>{details ? tr("Firmada con observaciones") : tr("Firmada")}</Badge>
        ) : act?.status === "enviada" ? (
          <Badge tone="info">{tr("Enlace enviado")}</Badge>
        ) : (
          <Badge tone="neutral">{tr("Por firmar")}</Badge>
        )}
      </div>

      {act?.status === "enviada" && act.link_expires_at && (
        <p className="text-xs text-(--ink-muted)">
          {act.link_sent_to ? tr("Para {who}", { who: act.link_sent_to }) + " · " : ""}
          {new Date(act.link_expires_at) < new Date() ? tr("El enlace venció") : tr("Vence {date}", { date: fmtDateTime(act.link_expires_at) })}
        </p>
      )}

      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-sm">
          <thead className="text-xs text-(--ink-muted)">
            <tr className="border-b border-(--border-card)">
              <th className="py-2 pr-3 text-left font-medium">{tr("Serie")}</th>
              <th className="py-2 pr-3 text-left font-medium">{tr("Material")}</th>
              <th className="py-2 pr-3 text-right font-medium">{tr("Cantidad")}</th>
              <th className="py-2 text-left font-medium">{tr("Cómo llegó")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-(--border-card)">
            {lines.map((l) => (
              <tr key={l.line_id} className="align-top">
                <td className="py-2 pr-3 font-mono">{l.serial ?? "—"}</td>
                <td className="py-2 pr-3">{l.product ?? "—"}</td>
                <td className="py-2 pr-3 text-right tabular-nums">{formatQty(l.qty, l.unit_code)}</td>
                <td className="py-2">
                  {l.condition === "bien" ? <Badge tone="ok">{tr("Bien")}</Badge>
                    : l.condition === "detalle" ? <><Badge tone="warning">{tr("Con detalle")}</Badge><span className="mt-1 block text-xs text-(--ink)">{l.note}</span></>
                    : <span className="text-(--ink-muted)">—</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {(signed ? photos.length > 0 : true) && (
        <div>
          <p className="mb-1.5 text-xs font-medium text-(--ink-muted)">{tr("Fotos de los detalles")}</p>
          <DeliveryPhotos deliveryId={deliveryId} kind="acta" photos={photos} canAdd={canManage && !signed} canRemove={canManage && !signed} onOwnChange={onOwnChange} />
        </div>
      )}

      {signed ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-(--surface-subtle) px-3 py-2 text-sm">
          <span>
            {tr("Recibió {name}", { name: act?.signed_name ?? "—" })} · {act?.signed_at ? fmtDateTime(act.signed_at) : ""} · {act?.signed_via === "enlace" ? tr("por enlace") : tr("en persona")}
          </span>
          <Link href={`/imprimir/remision/${deliveryId}`} target="_blank" className="text-xs font-medium text-(--ink) hover:underline">{tr("Ver PDF")}</Link>
        </div>
      ) : canManage ? (
        <div className="flex flex-wrap justify-end gap-2">
          {act?.status === "enviada" && (
            <Button size="sm" variant="ghost" disabled={pending} onClick={() => start(async () => {
              onOwnChange?.();
              const r = await revokeAct(deliveryId);
              if (!r.ok) toast.error(r.error); else { toast.ok(tr("Enlace revocado")); router.refresh(); }
            })}>{tr("Revocar enlace")}</Button>
          )}
          <Button size="sm" variant="secondary" onClick={() => setLinking(true)}>{act?.status === "enviada" ? tr("Enviar enlace nuevo") : tr("Enviar enlace")}</Button>
          <Button size="sm" onClick={() => setSigning(true)}>{tr("Firmar de recibido")}</Button>
        </div>
      ) : null}

      {signing && <ActSignDialog deliveryId={deliveryId} folio={folio} lines={lines} photos={photos} onOwnChange={onOwnChange} onClose={() => setSigning(false)} />}
      {linking && (
        <SignLinkDialog
          title={tr("Enviar acta para firmar")}
          description={tr("Quien recibe abre el enlace en su celular, revisa cada renglón y firma. Vence en 3 días y sirve una sola vez. Por enlace no se suben fotos.")}
          docName={`el acta de entrega de la remisión ${folio}`}
          sentTo={act?.link_sent_to ?? null}
          resend={act?.status === "enviada"}
          create={(to) => { onOwnChange?.(); return linkAct(deliveryId, to); }}
          onClose={() => setLinking(false)}
        />
      )}
    </section>
  );
}

/** Firma en persona: en el celular del chofer o en la pantalla de Almacén. */
function ActSignDialog({ deliveryId, folio, lines, photos, onOwnChange, onClose }: { deliveryId: string; folio: string; lines: ActLine[]; photos: DeliveryPhoto[]; onOwnChange?: () => void; onClose: () => void }) {
  const tr = useTr(ERP_SALES);
  const tl = useTrLoose(ERP_SALES);
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [answers, setAnswers] = useState(() => emptyAnswers(lines));
  const [name, setName] = useState("");
  const [accept, setAccept] = useState(false);
  const [png, setPng] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const problems = actProblems(answers, name, accept, png);
  const save = () =>
    start(async () => {
      setError(null);
      onOwnChange?.();
      const r = await signAct(deliveryId, { name, accept, signature: png, lines: answers });
      if (!r.ok) setError(r.error);
      else { toast.ok(tr("Acta firmada")); onClose(); router.refresh(); }
    });
  return (
    <Dialog
      open
      onClose={onClose}
      dismissible={false}
      size="lg"
      title={tr("Acta de entrega {folio}", { folio })}
      description={tr("Entrega la pantalla a quien recibe para que revise cada renglón y firme.")}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>{tr("Cancelar")}</Button>
          <Button disabled={problems.length > 0 || pending} title={problems[0] ? tl(problems[0]) : undefined} onClick={save}>{tr("Firmar de recibido")}</Button>
        </>
      }
    >
      <div className="space-y-4">
        <ActLinesForm lines={lines} answers={answers} onChange={setAnswers} t={tl} />
        {answers.some((a) => a.condition === "detalle") && (
          <div>
            <p className="mb-1.5 text-xs font-medium text-(--ink-muted)">{tr("Fotos de los detalles (opcional)")}</p>
            <DeliveryPhotos deliveryId={deliveryId} kind="acta" photos={photos} canAdd canRemove onOwnChange={onOwnChange} />
          </div>
        )}
        <p className="rounded-xl bg-(--surface-subtle) px-3 py-2 text-sm text-(--ink)">{ACT_TERMS}</p>
        <Field label={tr("Nombre de quien recibe")} htmlFor="act-name">
          <Input id="act-name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} autoComplete="off" />
        </Field>
        <SignaturePad onChange={setPng} label={tr("Firme aquí")} clearLabel={tr("Borrar")} />
        <Checkbox label={tr("Acepto el texto del acta")} checked={accept} onChange={(e) => setAccept(e.target.checked)} />
        {error && <Alert tone="danger">{error}</Alert>}
      </div>
    </Dialog>
  );
}
