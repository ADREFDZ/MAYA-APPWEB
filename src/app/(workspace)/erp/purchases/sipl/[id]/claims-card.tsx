"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import { Badge, Button, Checkbox, Dialog, Field, Notice, Select, Textarea, cn, useToast } from "@/components/ui";
import { useRealtime } from "@/lib/realtime";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";
import { formatQty } from "@/lib/erp/inventory";
import { CLAIM_REASON_LABEL, CLAIM_REQUEST_LABEL, CLAIM_STATUS_LABEL, CLAIM_STATUS_TONE, creditSign, type ClaimReason, type ClaimRequest, type ClaimStatus } from "@/lib/erp/claims";
import { money } from "../../../sales/shared";
import { createClaim, loadClaimCandidates, type ClaimCandidate } from "../../reclamos/actions";

const CARD = "min-w-0 rounded-(--radius-card) border border-(--border-card) bg-white shadow-(--shadow-card)";

export type SiplClaim = { id: string; folio: string; status: ClaimStatus; total: number; currency_code: string; sent_at: string | null; lines: number };

/**
 * «Reclamos al proveedor» de una SIPL (ADR-124): avisa si Almacén marcó faltantes o dañadas que aún no se reclaman
 * y lista los reclamos de la SIPL. «Crear reclamo» trae esas placas con su motivo.
 */
export function SiplClaimsCard({ siplId, claims, pending, canManage, received }: { siplId: string; claims: SiplClaim[]; pending: { missing: number; damaged: number }; canManage: boolean; received: boolean }) {
  const tr = useTr(ERP_PURCHASES);
  const tl = useTrLoose(ERP_PURCHASES);
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  useRealtime(["erp:purchasing:all"], ({ table }) => {
    if (table === "supplier_claims") router.refresh();
  });
  const todo = pending.missing + pending.damaged;
  if (!claims.length && !todo) return null;
  const what = [pending.missing ? tr("{n} faltantes", { n: pending.missing }) : null, pending.damaged ? tr("{n} dañadas", { n: pending.damaged }) : null].filter(Boolean).join(tr(" y "));

  return (
    <section className={cn(CARD, "space-y-3 px-5 pb-5 pt-4 text-sm")}>
      <div className="min-w-0">
        <h2 className="text-base font-medium text-(--ink)">{tr("Reclamos al proveedor")}</h2>
        <p className="mt-0.5 text-xs text-(--ink-muted)">{tr("Placas que llegaron dañadas o no llegaron, para que no se paguen o se repongan.")}</p>
      </div>
      {todo > 0 && received && (
        <Notice tone="warning" title={tr("{what} sin reclamar", { what })} action={canManage ? <Button size="sm" onClick={() => setCreating(true)}>{tr("Crear reclamo")}</Button> : undefined}>
          {canManage ? tr("Almacén las marcó al recibir. Reclámalas al proveedor.") : tr("Almacén las marcó al recibir. Compras hace el reclamo.")}
        </Notice>
      )}
      {claims.length > 0 && (
        <ul className="divide-y divide-(--border-card) rounded-xl border border-(--border-card)">
          {claims.map((c) => (
            <li key={c.id}>
              <Link href={`/erp/purchases/reclamos/${c.id}`} className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5 hover:bg-(--surface-subtle)/60", c.status === "cancelado" && "opacity-60")}>
                <span className="min-w-0 flex-1">
                  <span className="block font-mono font-semibold text-(--ink)">{c.folio}</span>
                  <span className="block text-xs text-(--ink-muted)">{c.lines === 1 ? tr("1 placa") : tr("{n} placas", { n: c.lines })}</span>
                </span>
                <span className="tabular-nums">{creditSign(c.total)}{money(c.total, c.currency_code)}</span>
                <Badge tone={CLAIM_STATUS_TONE[c.status]}>{tl(CLAIM_STATUS_LABEL[c.status])}</Badge>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {creating && <CreateClaimDialog siplId={siplId} onClose={() => setCreating(false)} />}
    </section>
  );
}

/** «Crear reclamo»: las placas marcadas por Almacén (las que ya están en otro reclamo no se pueden elegir). */
function CreateClaimDialog({ siplId, onClose }: { siplId: string; onClose: () => void }) {
  const tr = useTr(ERP_PURCHASES);
  const tl = useTrLoose(ERP_PURCHASES);
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [rows, setRows] = useState<ClaimCandidate[] | null>(null);
  const [picked, setPicked] = useState<Record<string, ClaimReason | null>>({});
  const [request, setRequest] = useState<ClaimRequest>("nota_credito");
  const [notes, setNotes] = useState("");
  useEffect(() => {
    loadClaimCandidates(siplId).then((r) => {
      if (!r.ok) return void toast.error(r.error);
      setRows(r.data!);
      setPicked(Object.fromEntries(r.data!.filter((c) => !c.in_claim).map((c) => [c.stock_unit_id, c.result === "falta" ? "falta" : "danada_devuelve"])));
    });
  }, [siplId, toast]);
  const chosen = useMemo(() => Object.entries(picked).filter(([, r]) => r).map(([id, r]) => ({ stock_unit_id: id, reason: r! })), [picked]);
  const save = () =>
    start(async () => {
      const r = await createClaim(siplId, { request, notes, lines: chosen });
      if (!r.ok) return void toast.error(r.error);
      toast.ok(tr("Reclamo creado en borrador"));
      router.push(`/erp/purchases/reclamos/${r.data!.id}`);
    });
  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      dismissible={false}
      title={tr("Crear reclamo")}
      description={tr("Las placas que Almacén marcó al recibir. Quita las que no quieras reclamar.")}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{tr("Cancelar")}</Button>
          <Button disabled={pending || !chosen.length} onClick={save}>{chosen.length === 1 ? tr("Crear con 1 placa") : tr("Crear con {n} placas", { n: chosen.length })}</Button>
        </div>
      }
    >
      <div className="space-y-4">
        {!rows ? (
          <p className="text-sm text-(--ink-muted)">{tr("Cargando…")}</p>
        ) : (
          <ul className="divide-y divide-(--border-card) rounded-xl border border-(--border-card)">
            {rows.map((c) => {
              const on = !!picked[c.stock_unit_id];
              return (
                <li key={c.stock_unit_id} className={cn("flex flex-wrap items-center gap-3 px-3 py-2.5 text-sm", c.in_claim && "opacity-60")}>
                  <Checkbox
                    label={<span className="font-mono">{c.serial}</span>}
                    checked={on}
                    disabled={!!c.in_claim}
                    onChange={(e) => setPicked((p) => ({ ...p, [c.stock_unit_id]: e.target.checked ? (c.result === "falta" ? "falta" : "danada_devuelve") : null }))}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{c.product_name ?? "—"}</span>
                    <span className="block text-xs text-(--ink-muted)">{[formatQty(c.qty, c.unit_code), c.notes, c.in_claim ? tr("Ya en el reclamo {f}", { f: c.in_claim }) : null].filter(Boolean).join(" · ")}</span>
                  </span>
                  {c.result === "falta" ? (
                    <Badge tone="danger">{tl(CLAIM_REASON_LABEL.falta)}</Badge>
                  ) : (
                    <Select aria-label={tr("Motivo de {s}", { s: c.serial })} className="w-52" disabled={!on} value={picked[c.stock_unit_id] ?? "danada_devuelve"}
                      onChange={(e) => setPicked((p) => ({ ...p, [c.stock_unit_id]: e.target.value as ClaimReason }))}>
                      <option value="danada_devuelve">{tl(CLAIM_REASON_LABEL.danada_devuelve)}</option>
                      <option value="danada_queda">{tl(CLAIM_REASON_LABEL.danada_queda)}</option>
                    </Select>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={tr("Qué le pedimos")} htmlFor="cl-req">
            <Select id="cl-req" value={request} onChange={(e) => setRequest(e.target.value as ClaimRequest)}>
              <option value="nota_credito">{tl(CLAIM_REQUEST_LABEL.nota_credito)}</option>
              <option value="reposicion">{tl(CLAIM_REQUEST_LABEL.reposicion)}</option>
            </Select>
          </Field>
          <Field label={tr("Notas internas")} htmlFor="cl-notes" className="sm:col-span-2">
            <Textarea id="cl-notes" rows={2} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
        </div>
      </div>
    </Dialog>
  );
}
