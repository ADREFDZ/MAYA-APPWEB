"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Badge, Button, Dialog, Field, Textarea, cn, useToast } from "@/components/ui";
import { useRealtime } from "@/lib/realtime";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";
import { ERP_LABELS } from "@/lib/i18n/phrases/erp-labels";
import { dateFormat } from "@/lib/i18n/format";
import { closeRecon, saveReconNote } from "../../docs-actions";
import { fmtDate, type Recon, type ReconRow, type ReconState } from "../../shared";

const whenFmt = dateFormat({ day: "numeric", month: "short", year: "numeric", timeZone: "America/Mexico_City" });

const TONE: Record<ReconState, "ok" | "warning" | "danger" | "neutral" | "info"> = { cuadra: "ok", revisar: "warning", falta: "danger", sin_dato: "neutral", explicada: "info" };

const num = (v: unknown, digits: number) =>
  v == null || v === "" || Number.isNaN(Number(v)) ? null : Number(v).toLocaleString("es-MX", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const show = (r: ReconRow, v: unknown) => {
  if (v == null || v === "") return "—";
  if (r.kind === "money") return num(v, 2) ?? "—";
  if (r.kind === "fx") return num(v, 4) ?? "—";
  if (r.kind === "qty") return num(v, 2) ?? "—";
  return String(v);
};
const showDiff = (r: ReconRow) => {
  if (r.diff == null || r.kind == null) return "—";
  const d = Number(r.diff);
  const s = num(Math.abs(d), r.kind === "fx" ? 4 : 2) ?? "—";
  return d > 0 ? `+${s}` : d < 0 ? `−${s}` : s;
};

type Props = {
  siplId: string;
  data: Recon;
  people: Record<string, string>;
  userId: string;
  /** Compras / Costos / Cuentas por pagar: explica diferencias y marca conciliada. */
  canManage: boolean;
};

/** Conciliación de la importación: la IA solo lee el pedimento; las comparaciones y cálculos los hace la base (erp_sipl_reconcile). */
export function ReconCard({ siplId, data, people, userId, canManage }: Props) {
  const tr = useTr(ERP_PURCHASES);
  const tl = useTrLoose(ERP_LABELS);
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = useTransition();
  const [noteFor, setNoteFor] = useState<ReconRow | null>(null);
  const stateLabel: Record<ReconState, string> = { cuadra: tr("Cuadra"), revisar: tr("Revisar"), falta: tr("Falta capturar"), sin_dato: tr("Sin dato"), explicada: tr("Explicada") };
  const name = (id: string | null | undefined) => (!id ? "—" : id === userId ? tr("tú") : (people[id] ?? "—"));

  useRealtime<Record<string, unknown>>(
    ["erp:purchasing:all"],
    ({ table, record }) => {
      const sid = record?.sipl_id ?? (table === "supplier_invoices" ? record?.id : undefined);
      if (["sipl_recon_notes", "vendor_bills", "sipl_documents", "supplier_invoices", "stock_units"].includes(table) && (sid === siplId || (table === "sipl_recon_notes" && !sid))) router.refresh();
    },
    { onResync: () => router.refresh() },
  );

  const ped = data.pedimento;
  const rows = data.rows ?? [];
  const count = (s: ReconState[]) => rows.filter((r) => s.includes(r.state)).length;
  const ok = count(["cuadra", "explicada"]);
  const review = count(["revisar"]);
  const missing = count(["falta"]);
  const reconciled = !!data.reconciled_at;

  const toggle = (on: boolean) =>
    start(async () => {
      const r = await closeRecon(siplId, on);
      if (!r.ok) return void toast.error(r.error);
      toast.ok(on ? tr("Importación conciliada") : tr("Se quitó la marca de conciliada"));
      router.refresh();
    });

  const table = (title: string, groups: ReconRow["group"][], ourHead: string, srcHead: string) => {
    const list = groups.flatMap((g) => rows.filter((r) => r.group === g));
    if (!list.length) return null;
    return (
      <div className="mt-4">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-(--ink-muted)">{title}</h3>
        <div className="mt-1 overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="text-left text-xs text-(--ink-muted)">
                <th className="px-2 py-2 font-medium">{tr("Concepto")}</th>
                <th className="px-2 py-2 text-right font-medium">{tr("Pedimento")}</th>
                <th className="px-2 py-2 text-right font-medium">{ourHead}</th>
                <th className="px-2 py-2 font-medium">{srcHead}</th>
                <th className="px-2 py-2 text-right font-medium">{tr("Diferencia")}</th>
                <th className="w-44 px-2 py-2 font-medium" />
              </tr>
            </thead>
            <tbody>
              {list.map((r) => {
                const explainable = canManage && !reconciled && (r.state === "revisar" || r.state === "falta" || r.state === "explicada");
                return (
                  <tr key={r.key} className="border-t border-(--border-card) align-top">
                    <td className="px-2 py-2.5">
                      <p className="text-(--ink)">{tl(r.label)}</p>
                      {r.note && (
                        <p className="mt-0.5 max-w-md text-xs text-(--ink-muted)">
                          «{r.note}» · {name(r.note_by)}{r.note_at ? ` · ${whenFmt.format(new Date(r.note_at))}` : ""}
                        </p>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-2 py-2.5 text-right tabular-nums text-(--ink)">{show(r, r.ped)}</td>
                    <td className="whitespace-nowrap px-2 py-2.5 text-right tabular-nums text-(--ink)">{show(r, r.ours)}</td>
                    <td className="max-w-[18rem] truncate whitespace-nowrap px-2 py-2.5 text-(--ink-muted)" title={tl(r.source)}>{tl(r.source)}</td>
                    <td className={cn("whitespace-nowrap px-2 py-2.5 text-right tabular-nums", r.state === "revisar" || r.state === "falta" ? "text-(--ink)" : "text-(--ink-muted)")}>{showDiff(r)}</td>
                    <td className="px-2 py-2.5">
                      <div className="flex items-center justify-end gap-2">
                        <Badge tone={TONE[r.state]} className="whitespace-nowrap">{stateLabel[r.state]}</Badge>
                        {explainable && (
                          <button type="button" onClick={() => setNoteFor(r)} className="whitespace-nowrap text-xs font-medium text-(--ink) underline-offset-2 hover:underline">
                            {r.note ? tr("Editar nota") : tr("Explicar")}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    );
  };

  return (
    <section className="rounded-(--radius-card) border border-(--border-card) bg-white px-5 pb-5 pt-4 shadow-(--shadow-card)">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-medium text-(--ink)">{tr("Conciliación de la importación")}</h2>
          <p className="text-xs text-(--ink-muted)">
            {ped
              ? [
                  ped.number ? tr("Pedimento {n}", { n: ped.number }) : tr("Pedimento"),
                  ped.paid_on ? tr("pagado {d}", { d: fmtDate(ped.paid_on) }) : null,
                  ped.aduana ? tr("Aduana {a}", { a: ped.aduana }) : null,
                  tr("lo leyó la IA; los cálculos y comparaciones los hace el sistema"),
                ].filter(Boolean).join(" · ")
              : tr("Sube el pedimento en «Documentos del embarque» y léelo con IA: aquí se compara solo contra la factura, la SIPL, el packing list y las facturas del agente.")}
          </p>
        </div>
        {ped && (
          <div className="flex flex-wrap items-center gap-2">
            {reconciled ? (
              <>
                <Badge tone="ok">{tr("Conciliada · {who} · {d}", { who: name(data.reconciled_by), d: whenFmt.format(new Date(data.reconciled_at!)) })}</Badge>
                {canManage && <Button size="sm" variant="ghost" disabled={pending} onClick={() => toggle(false)}>{tr("Quitar marca")}</Button>}
              </>
            ) : (
              canManage && (
                <Button size="sm" variant={review + missing ? "secondary" : "primary"} disabled={pending || review + missing > 0} title={review + missing ? tr("Explica cada diferencia antes de marcarla conciliada.") : undefined} onClick={() => toggle(true)}>
                  {tr("Marcar conciliada")}
                </Button>
              )
            )}
          </div>
        )}
      </div>

      {ped && (
        <>
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            <Stat n={ok} label={tr("cuadran o explicadas")} />
            <Stat n={review} label={tr("diferencias por revisar")} tone={review ? "warning" : undefined} />
            <Stat n={missing} label={tr("falta capturar")} tone={missing ? "danger" : undefined} />
          </div>
          {table(tr("Mercancía: pedimento contra factura del proveedor y SIPL"), ["mercancia"], tr("Nuestro registro"), tr("Fuente"))}
          {table(tr("Impuestos: pedimento contra lo que cobró el agente aduanal"), ["impuestos", "calculos"], tr("Capturado"), tr("Factura del agente o cálculo"))}
          <p className="mt-3 text-xs text-(--ink-muted)">
            {tr("Tolerancia: $1 por redondeo. Cada diferencia lleva su nota y quién la revisó; la SIPL queda «conciliada» cuando todo cuadra o está explicado. «Sin dato»: el pedimento o la SIPL no trae ese dato.")}
          </p>
        </>
      )}

      {noteFor && <NoteDialog siplId={siplId} row={noteFor} onClose={() => setNoteFor(null)} onSaved={() => { setNoteFor(null); router.refresh(); }} />}
    </section>
  );
}

function Stat({ n, label, tone }: { n: number; label: string; tone?: "warning" | "danger" }) {
  return (
    <div className={cn("rounded-xl px-4 py-3", tone === "warning" ? "bg-warning/10" : tone === "danger" ? "bg-danger/10" : "bg-(--surface-subtle)")}>
      <p className="text-xl font-semibold tabular-nums text-(--ink)">{n}</p>
      <p className={cn("text-xs", tone === "warning" ? "text-warning" : tone === "danger" ? "text-danger" : "text-(--ink-muted)")}>{label}</p>
    </div>
  );
}

function NoteDialog({ siplId, row, onClose, onSaved }: { siplId: string; row: ReconRow; onClose: () => void; onSaved: () => void }) {
  const tr = useTr(ERP_PURCHASES);
  const tl = useTrLoose(ERP_LABELS);
  const toast = useToast();
  const [text, setText] = useState(row.note ?? "");
  const [pending, start] = useTransition();
  const save = (value: string) =>
    start(async () => {
      const r = await saveReconNote(siplId, row.key, value);
      if (!r.ok) return void toast.error(r.error);
      toast.ok(value.trim() ? tr("Nota guardada") : tr("Nota quitada"));
      onSaved();
    });
  return (
    <Dialog
      open
      onClose={onClose}
      title={tr("Explicar diferencia: {c}", { c: tl(row.label) })}
      description={tr("Queda registrado quién la explicó y cuándo.")}
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          {row.note && <Button variant="ghost" disabled={pending} onClick={() => save("")}>{tr("Quitar nota")}</Button>}
          <Button variant="secondary" onClick={onClose}>{tr("Cancelar")}</Button>
          <Button disabled={pending || text.trim().length < 3} onClick={() => save(text)}>{tr("Guardar nota")}</Button>
        </div>
      }
    >
      <Field label={tr("Nota")} htmlFor="recon-note">
        <Textarea id="recon-note" rows={3} maxLength={500} autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder={tr("Por ejemplo: el agente cobró la PRV del año nuevo; se le pidió nota de crédito.")} />
      </Field>
    </Dialog>
  );
}
