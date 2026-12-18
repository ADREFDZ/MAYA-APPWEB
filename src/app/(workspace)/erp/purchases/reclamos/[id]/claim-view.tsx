"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import {
  Badge,
  Button,
  Checkbox,
  Dialog,
  DocColumn,
  DocColumns,
  DocField,
  Field,
  Input,
  MenuItem,
  MoreMenu,
  Notice,
  PageHeader,
  SegmentedControl,
  Select,
  SlabStrip,
  Textarea,
  Totals,
  buttonClasses,
  cn,
  useToast,
} from "@/components/ui";
import { Icon } from "@/components/layout/icons";
import { createBrowserClient } from "@/lib/supabase/browser";
import { useRealtime } from "@/lib/realtime";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";
import { formatQty } from "@/lib/erp/inventory";
import {
  CLAIM_EVENT_LABEL,
  CLAIM_REASON_LABEL,
  CLAIM_REQUEST_LABEL,
  CLAIM_STATUS_LABEL,
  CLAIM_STATUS_TONE,
  acceptedTotal,
  claimStep,
  creditSign,
  daysSince,
  type ClaimEvent,
  type ClaimFile,
  type ClaimLine,
  type ClaimReason,
  type ClaimRequest,
  type ClaimRow,
} from "@/lib/erp/claims";
import { money } from "../../../sales/shared";
import { fmtDate, supplierName } from "../../shared";
import { DOC_ACCEPT, DocFileChip, openPurchaseDoc, uploadPurchaseFile } from "../../doc-pieces";
import {
  addClaimFile,
  cancelClaim,
  claimFileUrl,
  listReplacementSipls,
  markClaimReplaced,
  markClaimSent,
  removeClaimFile,
  respondClaim,
  updateClaim,
} from "../actions";

const CARD = "min-w-0 rounded-(--radius-card) border border-(--border-card) bg-white shadow-(--shadow-card)";
const fmtWhen = (iso: string) => new Date(iso).toLocaleString("es-MX", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/**
 * Reclamo al proveedor (ADR-124): placas con su motivo e importe, qué se pide, evidencia, respuesta y actividad.
 * Imprimir → «¿Ya se lo enviaste?» → Enviado (empieza el seguimiento) → Registrar respuesta (aceptado, reposición o
 * rechazado) → por reponer → repuesto.
 */
export function ClaimView({ claim: c, lines, files, events, people, canManage }: {
  claim: ClaimRow; lines: ClaimLine[]; files: ClaimFile[]; events: ClaimEvent[]; people: Record<string, string>; canManage: boolean;
}) {
  const tr = useTr(ERP_PURCHASES);
  const tl = useTrLoose(ERP_PURCHASES);
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [dialog, setDialog] = useState<null | "sent" | "respond" | "replaced" | "cancel">(null);
  const [notes, setNotes] = useState(c.notes ?? "");
  useRealtime(["erp:purchasing:all"], ({ table, record }) => {
    if (table === "supplier_claims" && (record as { id?: string } | null)?.id === c.id) router.refresh();
  });

  const draft = c.status === "borrador" && canManage;
  const cur = c.currency_code;
  const steps = [tr("Borrador"), tr("Enviado"), c.request === "reposicion" ? tr("Por reponer") : tr("Respuesta"), tr("Cerrado")];
  const step = claimStep(c.status);
  const sentDays = daysSince(c.sent_at);
  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, ok: string, after?: () => void) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) return void toast.error(r.error ?? "");
      toast.ok(ok);
      after?.();
      router.refresh();
    });

  const saveLines = (next: { id: string; reason: ClaimReason }[]) =>
    run(() => updateClaim(c.id, { lines: next.map((l) => ({ stock_unit_id: lines.find((x) => x.id === l.id)!.stock_unit_id, reason: l.reason })) }), tr("Reclamo actualizado"));
  const setReason = (id: string, reason: ClaimReason) => saveLines(lines.map((l) => ({ id: l.id, reason: l.id === id ? reason : l.reason })));
  const removeLine = (id: string) => saveLines(lines.filter((l) => l.id !== id).map((l) => ({ id: l.id, reason: l.reason })));

  const primary =
    canManage && c.status === "borrador" ? <Button onClick={() => setDialog("sent")}>{tr("Marcar como enviado")}</Button>
    : canManage && c.status === "enviado" ? <Button onClick={() => setDialog("respond")}>{tr("Registrar respuesta")}</Button>
    : canManage && c.status === "por_reponer" ? <Button onClick={() => setDialog("replaced")}>{tr("Llegó la reposición")}</Button>
    : null;

  return (
    <div className="space-y-5">
      <PageHeader
        back={{ href: "/erp/purchases/reclamos", label: tr("Reclamos") }}
        title={<>{tr("Reclamo")} <span className="tabular-nums">{c.folio}</span></>}
        status={<Badge tone={CLAIM_STATUS_TONE[c.status]}>{tl(CLAIM_STATUS_LABEL[c.status])}</Badge>}
        lead={[supplierName(c.accounts), c.sipl ? tr("de la SIPL {f}", { f: c.sipl.folio }) : null, c.purchase_orders ? tr("OC {f}", { f: c.purchase_orders.folio }) : null].filter(Boolean).join(" · ")}
        actions={
          <>
            <a href={`/imprimir/reclamo/${c.id}`} target="_blank" rel="noreferrer" className={buttonClasses({ variant: "secondary" })}
              onClick={() => { if (c.status === "borrador" && canManage) window.setTimeout(() => setDialog("sent"), 400); }}>
              <Icon name="print" className="size-4" />
              {tr("Imprimir")}
            </a>
            {canManage && c.status === "borrador" && (
              <MoreMenu label={tr("Más acciones del reclamo")}>
                {() => <MenuItem tone="danger" onClick={() => setDialog("cancel")}>{tr("Cancelar reclamo")}</MenuItem>}
              </MoreMenu>
            )}
            {primary && <div className="max-sm:order-first max-sm:w-full max-sm:[&>*]:w-full">{primary}</div>}
          </>
        }
      />
      {step >= 0 && <SlabStrip steps={steps} current={step} label={`${tr("Paso")} ${Math.min(step + 1, steps.length)}/${steps.length} · ${steps[Math.min(step, steps.length - 1)]}`} />}

      {c.status === "borrador" && <Notice tone="info" title={tr("En borrador")}>{tr("Revisa las placas y su motivo, imprímelo y mándaselo al proveedor por correo o WhatsApp. Después márcalo como enviado.")}</Notice>}
      {c.status === "enviado" && (
        <Notice tone={sentDays !== null && sentDays >= 7 ? "warning" : "info"} title={sentDays ? tr("Enviado hace {n} días · esperando respuesta", { n: sentDays }) : tr("Enviado hoy · esperando respuesta")}>
          {tr("Cuando el proveedor conteste, registra su respuesta. Hay un pendiente de seguimiento para quien lo envió.")}
        </Notice>
      )}
      {c.status === "rechazado" && <Notice tone="danger" title={tr("Rechazado: MAYA absorbe la pérdida")}>{c.response_note}</Notice>}
      {c.status === "por_reponer" && <Notice tone="warning" title={tr("El proveedor repondrá el material")}>{tr("Cuando llegue en otra SIPL, márcalo con «Llegó la reposición».")}</Notice>}
      {c.status === "cancelado" && <Notice tone="info" title={tr("Reclamo cancelado")}>{tr("No se mandó al proveedor.")}</Notice>}

      <DocColumns>
        <DocColumn>
          <section className={cn(CARD, "p-5")}>
            <dl className="grid gap-5 sm:grid-cols-3">
              <DocField label={tr("Proveedor")}>{supplierName(c.accounts)}</DocField>
              <DocField label={tr("SIPL")}>
                <Link href={`/erp/purchases/sipl/${c.sipl_id}`} className="hover:underline">{c.sipl?.folio}</Link>
                {c.sipl?.invoice_number && <span className="block text-xs font-normal text-(--ink-muted)">{tr("Factura {n}", { n: c.sipl.invoice_number })}</span>}
              </DocField>
              <DocField label={tr("Qué le pedimos")}>
                {draft ? (
                  <Select aria-label={tr("Qué le pedimos")} value={c.request} disabled={pending}
                    onChange={(e) => run(() => updateClaim(c.id, { request: e.target.value as ClaimRequest }), tr("Reclamo actualizado"))}>
                    <option value="nota_credito">{tl(CLAIM_REQUEST_LABEL.nota_credito)}</option>
                    <option value="reposicion">{tl(CLAIM_REQUEST_LABEL.reposicion)}</option>
                  </Select>
                ) : tl(CLAIM_REQUEST_LABEL[c.request])}
              </DocField>
              {c.sent_at && <DocField label={tr("Enviado")}>{fmtDate(c.sent_at)}</DocField>}
              {c.supplier_ref && <DocField label={tr("Nota de crédito del proveedor")}>{c.supplier_ref}</DocField>}
              {c.responded_at && <DocField label={tr("Respondió")}>{fmtDate(c.responded_at)}{c.response_note && c.status !== "rechazado" && <span className="block text-xs font-normal text-(--ink-muted)">«{c.response_note}»</span>}</DocField>}
              {c.replacement && <DocField label={tr("Reposición en")}><Link href={`/erp/purchases/sipl/${c.replacement_sipl_id}`} className="hover:underline">{tr("SIPL {f}", { f: c.replacement.folio })}</Link></DocField>}
            </dl>
          </section>

          <section className={CARD}>
            <div className="px-5 pb-2 pt-4">
              <h2 className="text-base font-medium text-(--ink)">{tr("Placas reclamadas")} <span className="ml-1 text-table font-normal text-(--ink-muted)">{lines.length}</span></h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-table">
                <thead className="border-y border-(--border-card) bg-(--surface-subtle) text-xs text-(--ink-muted)">
                  <tr>
                    <th className="px-5 py-2 text-left font-medium">{tr("Placa")}</th>
                    <th className="px-3 py-2 text-left font-medium">{tr("Material")}</th>
                    <th className="px-3 py-2 text-left font-medium">{tr("Motivo")}</th>
                    <th className="px-5 py-2 text-right font-medium">{tr("Importe")}</th>
                    {draft && <th className="w-10" />}
                  </tr>
                </thead>
                <tbody className="divide-y divide-(--border-card)">
                  {lines.map((l) => (
                    <tr key={l.id} className={cn(l.accepted === false && "bg-danger/5")}>
                      <td className="whitespace-nowrap px-5 py-2.5 font-mono">{l.stock_units?.serial}</td>
                      <td className="px-3 py-2.5">
                        <span className="block">{l.products?.name ?? "—"}</span>
                        {(l.stock_units?.block || l.stock_units?.bundle) && <span className="block text-xs text-(--ink-muted)">{[l.stock_units?.block && tr("Bloque {b}", { b: l.stock_units.block }), l.stock_units?.bundle && tr("Bundle {b}", { b: l.stock_units.bundle })].filter(Boolean).join(" · ")}</span>}
                      </td>
                      <td className="px-3 py-2.5">
                        {draft && l.reason !== "falta" ? (
                          <Select aria-label={tr("Motivo de {s}", { s: l.stock_units?.serial ?? "" })} className="w-52" value={l.reason} disabled={pending} onChange={(e) => setReason(l.id, e.target.value as ClaimReason)}>
                            <option value="danada_devuelve">{tl(CLAIM_REASON_LABEL.danada_devuelve)}</option>
                            <option value="danada_queda">{tl(CLAIM_REASON_LABEL.danada_queda)}</option>
                          </Select>
                        ) : (
                          <span className="flex flex-wrap items-center gap-1.5">
                            <Badge tone={l.reason === "falta" ? "danger" : "warning"}>{tl(CLAIM_REASON_LABEL[l.reason])}</Badge>
                            {l.accepted === true && <Badge tone="ok">{tr("Aceptada")}</Badge>}
                            {l.accepted === false && <Badge tone="danger">{tr("Rechazada")}</Badge>}
                          </span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-5 py-2.5 text-right tabular-nums">
                        <span className="block">{creditSign(l.amount)}{money(l.amount, cur)}</span>
                        <span className="block text-xs text-(--ink-muted)">{formatQty(l.qty, l.unit_code)} × {money(l.unit_cost, cur)}</span>
                      </td>
                      {draft && (
                        <td className="pr-3">
                          <button type="button" aria-label={tr("Quitar {s} del reclamo", { s: l.stock_units?.serial ?? "" })} disabled={pending || lines.length === 1}
                            onClick={() => removeLine(l.id)} className="grid size-8 place-items-center rounded-full text-(--ink-muted) hover:bg-(--surface-subtle) hover:text-(--ink) disabled:opacity-30">✕</button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="px-5 py-3 text-xs text-(--ink-muted)">{tr("Medida del packing list y costo de la SIPL. «No llegó» sale del tránsito; «Dañada · se devuelve» sale del inventario al aceptarse; «Dañada · se queda» sigue en bodega y solo se pide descuento.")}</p>
          </section>

          <ClaimFiles claim={c} files={files} canManage={canManage && c.status !== "cancelado"} people={people} />

          <section className={cn(CARD, "space-y-2 p-5")}>
            <Field label={tr("Notas internas")} htmlFor="cl-notes" hint={tr("No salen en el documento impreso.")}>
              <Textarea id="cl-notes" rows={2} maxLength={2000} value={notes} disabled={!canManage || c.status === "cancelado"} onChange={(e) => setNotes(e.target.value)}
                onBlur={() => notes !== (c.notes ?? "") && run(() => updateClaim(c.id, { notes }), tr("Notas guardadas"))} />
            </Field>
          </section>
        </DocColumn>

        <DocColumn sticky>
          <aside className={cn(CARD, "p-5")}>
            <h2 className="mb-4 text-base font-medium text-(--ink)">{tr("Resumen")}</h2>
            <Totals
              rows={[
                { key: "sub", label: tr("Subtotal"), value: `${creditSign(c.subtotal)}${money(c.subtotal, cur)}` },
                { key: "tax", label: tr("IVA"), value: `${creditSign(c.tax_total)}${money(c.tax_total, cur)}` },
                { key: "total", label: tr("Total {cur}", { cur }), value: `${creditSign(c.total)}${money(c.total, cur)}`, kind: "total" },
                ...(c.accepted_amount !== null ? [{ key: "acc", label: tr("Aceptó el proveedor"), value: `${creditSign(c.accepted_amount)}${money(c.accepted_amount, cur)}`, kind: "ok" as const }] : []),
              ]}
            />
          </aside>
          <aside className={cn(CARD, "p-5")}>
            <h2 className="mb-3 text-base font-medium text-(--ink)">{tr("Actividad")}</h2>
            <ol className="space-y-3 text-sm">
              {events.map((e) => (
                <li key={e.id}>
                  <span className="block text-(--ink)">{tl(CLAIM_EVENT_LABEL[e.event] ?? e.event)}</span>
                  {e.detail && <span className="block text-xs text-(--ink-muted)">{e.detail}</span>}
                  <span className="block text-xs text-(--ink-muted)">{[people[e.created_by ?? ""], fmtWhen(e.created_at)].filter(Boolean).join(" · ")}</span>
                </li>
              ))}
            </ol>
          </aside>
        </DocColumn>
      </DocColumns>

      {dialog === "sent" && (
        <Dialog open size="sm" onClose={() => setDialog(null)} title={tr("¿Ya se lo enviaste al proveedor?")}
          description={tr("Mándale el documento impreso o en PDF por correo o WhatsApp. Al marcarlo enviado empieza el seguimiento.")}
          footer={
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setDialog(null)}>{tr("Todavía no")}</Button>
              <Button disabled={pending} onClick={() => run(() => markClaimSent(c.id), tr("Reclamo enviado"), () => setDialog(null))}>{tr("Sí, ya se lo envié")}</Button>
            </div>
          }
        />
      )}
      {dialog === "respond" && <RespondDialog claim={c} lines={lines} onClose={() => setDialog(null)} />}
      {dialog === "replaced" && <ReplacedDialog claim={c} onClose={() => setDialog(null)} />}
      {dialog === "cancel" && <CancelClaimDialog claim={c} onClose={() => setDialog(null)} />}
    </div>
  );
}

/** Evidencia (fotos, videos, correos) y la respuesta del proveedor. */
function ClaimFiles({ claim: c, files, canManage, people }: { claim: ClaimRow; files: ClaimFile[]; canManage: boolean; people: Record<string, string> }) {
  const tr = useTr(ERP_PURCHASES);
  const toast = useToast();
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<"evidencia" | "respuesta">("evidencia");
  const [busy, setBusy] = useState(0);
  const upload = async (list: FileList | null, k: "evidencia" | "respuesta") => {
    if (!list?.length) return;
    const supabase = createBrowserClient();
    setBusy(list.length);
    for (const f of Array.from(list)) {
      try {
        const { path, mime } = await uploadPurchaseFile(supabase, `${c.sipl_id}/reclamos/${c.id}`, f, tr);
        const r = await addClaimFile(c.id, k, path, f.name, mime, f.size);
        if (!r.ok) toast.error(r.error);
      } catch (e) {
        toast.error((e as Error).message);
      }
      setBusy((n) => n - 1);
    }
    router.refresh();
  };
  const pick = (k: "evidencia" | "respuesta") => {
    setKind(k);
    input.current?.click();
  };
  const group = (k: "evidencia" | "respuesta") => files.filter((f) => f.kind === k);
  const block = (k: "evidencia" | "respuesta", title: string, hint: string) => (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-sm font-medium text-(--ink)">{title} <span className="font-normal text-(--ink-muted)">{group(k).length || ""}</span></p>
          <p className="text-xs text-(--ink-muted)">{hint}</p>
        </div>
        {canManage && <Button size="sm" variant="secondary" disabled={busy > 0} onClick={() => pick(k)}>{tr("+ Subir")}</Button>}
      </div>
      {group(k).length ? (
        <div className="flex flex-col gap-2">
          {group(k).map((f) => (
            <DocFileChip
              key={f.id}
              fileName={f.file_name}
              onOpen={() => openPurchaseDoc(() => claimFileUrl(f.id, false), false, (m) => toast.error(m || tr("No se pudo abrir el archivo.")))}
              extra={<span className="text-xs text-(--ink-muted)">{[people[f.created_by ?? ""], fmtDate(f.created_at)].filter(Boolean).join(" · ")}</span>}
              menu={(close) => (
                <>
                  <MenuItem onClick={() => { close(); openPurchaseDoc(() => claimFileUrl(f.id, true), true, (m) => toast.error(m || tr("No se pudo abrir el archivo."))); }}>{tr("Descargar")}</MenuItem>
                  {canManage && (
                    <MenuItem tone="danger" onClick={async () => { close(); const r = await removeClaimFile(f.id); if (!r.ok) toast.error(r.error); else router.refresh(); }}>{tr("Quitar")}</MenuItem>
                  )}
                </>
              )}
            />
          ))}
        </div>
      ) : (
        <p className="text-xs text-(--ink-muted)">{tr("Sin archivos.")}</p>
      )}
    </div>
  );
  return (
    <section className={cn(CARD, "space-y-5 p-5")}>
      <input ref={input} type="file" multiple accept={DOC_ACCEPT} className="hidden" onChange={(e) => { void upload(e.target.files, kind); e.target.value = ""; }} />
      {block("evidencia", tr("Evidencia"), tr("Fotos o videos de las placas dañadas, el packing list marcado, correos…"))}
      {block("respuesta", tr("Respuesta del proveedor"), tr("Su nota de crédito (PDF o XML) o su correo."))}
      {busy > 0 && <p className="text-xs text-(--ink-muted)">{tr("Subiendo {n}…", { n: busy })}</p>}
    </section>
  );
}

/** Respuesta del proveedor: aceptado (todo o en parte), reposición o rechazado. */
function RespondDialog({ claim: c, lines, onClose }: { claim: ClaimRow; lines: ClaimLine[]; onClose: () => void }) {
  const tr = useTr(ERP_PURCHASES);
  const tl = useTrLoose(ERP_PURCHASES);
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [outcome, setOutcome] = useState<"aceptado" | "reposicion" | "rechazado">(c.request === "reposicion" ? "reposicion" : "aceptado");
  const [ref, setRef] = useState("");
  const [note, setNote] = useState("");
  const [acc, setAcc] = useState<Set<string>>(new Set(lines.map((l) => l.id)));
  const amount = useMemo(() => acceptedTotal(lines, acc, c.subtotal, c.tax_total), [lines, acc, c.subtotal, c.tax_total]);
  const partial = outcome === "aceptado" && acc.size < lines.length;
  const valid = outcome === "rechazado" ? !!note.trim() : outcome === "aceptado" ? acc.size > 0 : true;
  const save = () =>
    start(async () => {
      const r = await respondClaim(c.id, { outcome, supplier_ref: ref, note, accepted_lines: outcome === "aceptado" ? [...acc] : [] });
      if (!r.ok) return void toast.error(r.error);
      toast.ok(tr("Respuesta registrada"));
      onClose();
      router.refresh();
    });
  return (
    <Dialog open size="lg" dismissible={false} onClose={onClose} title={tr("Registrar respuesta · {f}", { f: c.folio })}
      description={tr("Lo que contestó el proveedor. Las placas se resuelven al guardar y no se puede deshacer.")}
      footer={
        <div className="flex items-center justify-between gap-3">
          <span className="text-sm">{outcome === "aceptado" ? tr("Acepta −{m}", { m: money(amount, c.currency_code) }) : ""}</span>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onClose}>{tr("Cancelar")}</Button>
            <Button disabled={pending || !valid} onClick={save}>{tr("Guardar respuesta")}</Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        <SegmentedControl<"aceptado" | "reposicion" | "rechazado"> label={tr("Qué respondió")} value={outcome} onChange={setOutcome}
          options={[{ value: "aceptado", label: tr("Aceptó (nota de crédito)") }, { value: "reposicion", label: tr("Repondrá el material") }, { value: "rechazado", label: tr("Rechazó") }]} />
        {outcome === "aceptado" && (
          <>
            <Field label={tr("Número de su nota de crédito")} htmlFor="rs-ref"><Input id="rs-ref" maxLength={80} value={ref} onChange={(e) => setRef(e.target.value)} /></Field>
            <div className="space-y-1">
              <p className="text-sm font-medium text-(--ink)">{tr("Placas que aceptó")}</p>
              <ul className="divide-y divide-(--border-card) rounded-xl border border-(--border-card)">
                {lines.map((l) => (
                  <li key={l.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                    <Checkbox label={<span className="font-mono">{l.stock_units?.serial}</span>} checked={acc.has(l.id)}
                      onChange={(e) => setAcc((s) => { const n = new Set(s); if (e.target.checked) n.add(l.id); else n.delete(l.id); return n; })} />
                    <span className="flex-1 text-xs text-(--ink-muted)">{tl(CLAIM_REASON_LABEL[l.reason])}</span>
                    <span className="tabular-nums">{creditSign(l.amount)}{money(l.amount, c.currency_code)}</span>
                  </li>
                ))}
              </ul>
            </div>
            {partial && <Notice tone="warning" title={tr("Aceptó solo una parte")}>{tr("Las placas sin marcar se tratan como rechazadas: MAYA absorbe esa parte y se avisa a quien autoriza compras.")}</Notice>}
          </>
        )}
        {outcome === "reposicion" && <Notice tone="info" title={tr("Repondrá el material")}>{tr("Las faltantes salen del tránsito y las dañadas que se devuelven salen del inventario. Cuando llegue la reposición, márcala en el reclamo.")}</Notice>}
        {outcome === "rechazado" && <Notice tone="danger" title={tr("MAYA absorbe la pérdida")}>{tr("Las faltantes salen del tránsito como merma; las dañadas se quedan en bodega como dañadas. Se avisa a quien autoriza compras.")}</Notice>}
        <Field label={outcome === "rechazado" ? tr("Motivo del rechazo *") : tr("Nota (opcional)")} htmlFor="rs-note">
          <Textarea id="rs-note" rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <p className="text-xs text-(--ink-muted)">{tr("Sube su nota de crédito o su correo en «Respuesta del proveedor».")}</p>
      </div>
    </Dialog>
  );
}

/** Llegó la reposición: en qué SIPL. */
function ReplacedDialog({ claim: c, onClose }: { claim: ClaimRow; onClose: () => void }) {
  const tr = useTr(ERP_PURCHASES);
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [list, setList] = useState<{ id: string; folio: string; container: string | null }[] | null>(null);
  const [sipl, setSipl] = useState("");
  useEffect(() => { listReplacementSipls(c.supplier_id, c.sipl_id).then(setList).catch(() => setList([])); }, [c.supplier_id, c.sipl_id]);
  return (
    <Dialog open size="sm" onClose={onClose} title={tr("Llegó la reposición")} description={tr("Elige la SIPL donde llegó el material que repuso el proveedor.")}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{tr("Cancelar")}</Button>
          <Button disabled={pending || !sipl} onClick={() => start(async () => { const r = await markClaimReplaced(c.id, sipl); if (!r.ok) return void toast.error(r.error); toast.ok(tr("Reclamo cerrado: repuesto")); onClose(); router.refresh(); })}>{tr("Guardar")}</Button>
        </div>
      }
    >
      <Field label={tr("SIPL")} htmlFor="rp-sipl">
        <Select id="rp-sipl" value={sipl} onChange={(e) => setSipl(e.target.value)}>
          <option value="">{list ? (list.length ? tr("Elige…") : tr("No hay otras SIPL de este proveedor")) : tr("Cargando…")}</option>
          {(list ?? []).map((s) => <option key={s.id} value={s.id}>{tr("SIPL {f}", { f: s.folio })}{s.container ? ` · ${s.container}` : ""}</option>)}
        </Select>
      </Field>
    </Dialog>
  );
}

function CancelClaimDialog({ claim: c, onClose }: { claim: ClaimRow; onClose: () => void }) {
  const tr = useTr(ERP_PURCHASES);
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [reason, setReason] = useState("");
  return (
    <Dialog open size="sm" onClose={onClose} title={tr("Cancelar reclamo {f}", { f: c.folio })} description={tr("Las placas quedan libres para otro reclamo.")}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{tr("Regresar")}</Button>
          <Button variant="danger" disabled={pending || !reason.trim()} onClick={() => start(async () => { const r = await cancelClaim(c.id, reason); if (!r.ok) return void toast.error(r.error); toast.ok(tr("Reclamo cancelado")); onClose(); router.refresh(); })}>{tr("Cancelar reclamo")}</Button>
        </div>
      }
    >
      <Field label={tr("Motivo")} htmlFor="cc-reason"><Textarea id="cc-reason" rows={2} maxLength={500} autoFocus value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
    </Dialog>
  );
}
