"use client";

import Link from "next/link";
import { Drawer } from "@/components/ui/overlay";
import { HoldButton } from "@/components/ui/controls";
import { useRealtime } from "@/lib/realtime";
import { useEffect, useState, useTransition } from "react";
import { Alert, Badge, Button, Select, Textarea, cn } from "@/components/ui";
import {
  ACTIVITY_CHANNELS,
  ACTIVITY_KINDS,
  daysSince,
  docHref,
  fieldsFor,
  matchesHistoryFilter,
  type HistoryFilter,
  formatDate,
  formatMoney,
  type CrmKind,
  type StageDef,
} from "@/lib/crm/config";
import type { BoardColumn } from "@/lib/crm/layout";
import type { BoardAlert } from "@/lib/crm/data";
import { addActivity, listActivities, updateField, type Activity } from "@/app/(workspace)/crm/actions";
import { EditableCell, type CellContext, type Row } from "./cells";
import { StagePill } from "./stage-pill";
import { DealSalesPanel } from "../deal-sales-panel";
import { DealContactsPanel, LeadDealsPanel } from "../projects";
import { NextStepPanel } from "../agenda/next-step-panel";
import { ERP_ENABLED } from "@/config/features";
import { useLocale, useTr, useTrLoose } from "@/lib/i18n/client";
import { INTL_LOCALE } from "@/lib/i18n";
import { CRM_BOARD } from "@/lib/i18n/phrases/crm-board";
import { CRM_CONFIG } from "@/lib/i18n/phrases/crm-config";

const KIND_LABEL: Record<string, keyof typeof CRM_BOARD> = {
  intento: "Intento",
  respuesta: "Respondió",
  nota: "Nota",
  etapa: "Etapa",
  sistema: "Sistema",
  documento: "ERP",
};

const HISTORY_FILTERS: { code: HistoryFilter; label: keyof typeof CRM_BOARD }[] = [
  { code: "todo", label: "Todo" },
  { code: "seguimiento", label: "Seguimiento" },
  { code: "documentos", label: "Documentos" },
];

export function RecordDrawer({
  row,
  ctx,
  stages,
  columns,
  alerts,
  onClose,
  onStage,
  onConvert,
  onActivity,
  onDelete,
  dealsVersion = 0,
  sales,
  inline,
}: {
  row: Row;
  ctx: CellContext;
  stages: StageDef[];
  columns: BoardColumn[];
  alerts: BoardAlert[];
  onClose: () => void;
  onStage: (row: Row, to: string) => void;
  onConvert: (row: Row) => void;
  onActivity: () => void;
  /** Solo si quien ve puede borrar este registro. */
  onDelete?: () => void;
  /** Sube cuando se crea un deal desde este lead, para recargar su lista. */
  dealsVersion?: number;
  /** Solo deals: cliente y cotizaciones (Fase 2). */
  sales?: { userId: string; canSeeAll: boolean; canQuote: boolean };
  /** Dentro de la vista «Seguimiento»: la ficha va en la página, no en un panel lateral. */
  inline?: boolean;
}) {
  const tr = useTr(CRM_BOARD);
  const L = useTrLoose(CRM_CONFIG);
  const locale = useLocale();
  const kind: CrmKind = ctx.kind;
  const [activities, setActivities] = useState<Activity[] | null>(null);
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>("todo");
  const [type, setType] = useState<"intento" | "respuesta" | "nota">("intento");
  const [channel, setChannel] = useState("whatsapp");
  const [content, setContent] = useState("");
  const [comments, setComments] = useState(String(row.comments ?? ""));
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    let alive = true;
    setActivities(null);
    setComments(String(row.comments ?? ""));
    listActivities(kind, row.id).then((a) => alive && setActivities(a));
    return () => {
      alive = false;
    };
  }, [kind, row.id, row.stage, row.comments]);

  // Tiempo real: si alguien más registra una actividad en este registro, el historial se actualiza solo.
  useRealtime([`crm:activity:${kind}:${row.id}`], () => {
    listActivities(kind, row.id).then(setActivities);
  });

  function register(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    start(async () => {
      const res = await addActivity({ kind, id: row.id, type, channel: type === "nota" ? null : channel, content });
      if (!res.ok) return setError(res.error);
      setContent("");
      setActivities(await listActivities(kind, row.id));
      onActivity();
    });
  }

  function saveComments() {
    if (comments === String(row.comments ?? "")) return;
    start(async () => {
      const res = await updateField(kind, row.id, "comments", comments);
      if (res.ok && res.data) ctx.onSaved(res.data as Row);
      else if (!res.ok) setError(res.error);
    });
  }

  // Todos los datos: columnas del tablero (con sus nombres personalizados y las propias) y los campos solo de detalle.
  const detailFields = [
    // Campos de otras etapas solo aparecen si ya tienen dato (p. ej. el motivo aparece en No calificado).
    ...columns.filter((c) => !c.stages || c.stages.includes(row.stage) || (row[c.key] ?? null) !== null),
    ...fieldsFor(kind).filter((f) => f.detailOnly && f.type !== "longtext" && !columns.some((c) => c.key === f.key)),
  ];
  const isLead = kind === "lead";

  return (
    <Shell inline={inline} onClose={onClose} label={String(row.name)}>
        <header className={cn("sticky top-0 z-10 border-b border-(--border-card) bg-white px-6 py-4", inline && "rounded-t-(--radius-card)")}>
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="[&_button]:h-auto [&_button]:py-1 [&_button]:text-lg [&_button]:font-medium [&_input]:h-10 [&_input]:text-base">
                <EditableCell row={row} field={{ key: "name", label: tr("Nombre"), type: "text" }} ctx={ctx} />
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {onDelete && (
                <HoldButton onConfirm={onDelete} doneLabel={tr("Eliminado")}>
                  {tr("Eliminar")}
                </HoldButton>
              )}
              {!inline && (
                <Button variant="ghost" size="icon" onClick={onClose} aria-label={tr("Cerrar")}>
                  ✕
                </Button>
              )}
            </div>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <StagePill stages={stages} current={row.stage} onChange={(to) => onStage(row, to)} />
            <span className="text-xs text-(--ink-muted)">
              {tr("{n} días en la etapa", { n: daysSince(String(row.stage_changed_at)) })}
            </span>
            <ContactLinks row={row} />
            {!isLead && Boolean(row.lead_id) && (
              <Link href={`/crm/leads?lead=${String(row.lead_id)}`} className="ml-auto text-xs font-medium text-(--ink) underline">
                {tr("Ver lead de origen")}
              </Link>
            )}
          </div>
        </header>

        <div className="space-y-6 px-6 py-5">
          {alerts.length > 0 && (
            <div className="space-y-2">
              {alerts.map((a, i) => (
                <Alert key={i} tone={a.severity === "vencido" ? "danger" : "warning"} className="p-3 text-xs">
                  {a.title}
                </Alert>
              ))}
            </div>
          )}

          <section>
            <h3 className="mb-2 text-xs font-medium uppercase tracking-wider text-(--ink-muted)">{tr("Datos")}</h3>
            <dl className="grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-2">
              {detailFields.map((f) => (
                <div key={f.key} className="min-w-0">
                  <dt className="px-2 pt-2 text-xs font-medium text-(--ink-muted)">
                    {L(f.label)}
                    {f.key === "value_mxn" || f.key === "amount_paid" ? tr(" (MXN sin IVA)") : ""}
                  </dt>
                  <dd>
                    <EditableCell row={row} field={f} ctx={ctx} />
                  </dd>
                </div>
              ))}
            </dl>
            {!isLead && <DealValueNote row={row} />}
          </section>

          <NextStepPanel recordKind={kind} recordId={row.id} today={ctx.today} canEdit={kind === "lead" || (sales?.canQuote ?? false)} onChange={onActivity} />

          {isLead && <LeadDealsPanel lead={row} canCreate={row.stage === "calificado" || row.stage === "deal"} onNew={() => onConvert(row)} version={dealsVersion} />}

          {sales && <DealContactsPanel dealId={row.id} canEdit={sales.canQuote} options={ctx.options} />}

          {sales && (
            <DealSalesPanel
              dealId={row.id}
              accountId={(row.account_id as string | null) ?? null}
              contactId={(row.contact_id as string | null) ?? null}
              accountName={null}
              canQuote={sales.canQuote}
              userId={sales.userId}
              canSeeAll={sales.canSeeAll}
              suggestedName={String(row.name ?? "").split(/\s[-–]\s/)[0]?.trim() ?? ""}
            />
          )}

          <section>
            <h3 className="mb-2 text-xs font-medium uppercase tracking-wider text-(--ink-muted)">Comentarios</h3>
            <Textarea value={comments} onChange={(e) => setComments(e.target.value)} onBlur={saveComments} rows={3} />
          </section>

          <section>
            <h3 className="mb-2 text-xs font-medium uppercase tracking-wider text-(--ink-muted)">{tr("Registrar seguimiento")}</h3>
            <form onSubmit={register} className="space-y-2 rounded-(--radius-nested) border border-(--border-card) p-3">
              <div className="flex flex-wrap gap-2">
                {ACTIVITY_KINDS.map((k) => (
                  <Button key={k.code} size="sm" variant={type === k.code ? "activePill" : "pill"} onClick={() => setType(k.code)}>
                    {L(k.label)}
                  </Button>
                ))}
                {type !== "nota" && (
                  <Select aria-label={tr("Canal")} value={channel} onChange={(e) => setChannel(e.target.value)} className="h-8 w-36 text-xs">
                    {ACTIVITY_CHANNELS.map((c) => (
                      <option key={c.code} value={c.code}>
                        {L(c.label)}
                      </option>
                    ))}
                  </Select>
                )}
              </div>
              <Textarea
                value={content}
                onChange={(e) => setContent(e.target.value)}
                rows={2}
                placeholder={type === "nota" ? tr("Escribe la nota…") : tr("¿Qué pasó? (opcional)")}
                className="min-h-[64px]"
              />
              {error && <Alert tone="danger" className="p-2 text-xs">{error}</Alert>}
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-(--ink-muted)">
                  {type === "intento" ? tr("Mueve el próximo seguimiento según la etapa.") : type === "respuesta" ? tr("Si estaba sin respuesta, avanza la etapa.") : ""}
                </p>
                <Button type="submit" size="sm" disabled={pending}>
                  {pending ? tr("Guardando…") : tr("Registrar")}
                </Button>
              </div>
            </form>
          </section>

          <section>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-medium uppercase tracking-wider text-(--ink-muted)">{tr("Historial")}</h3>
              {!isLead && ERP_ENABLED && (
                <div className="flex gap-1">
                  {HISTORY_FILTERS.map((f) => (
                    <Button key={f.code} size="sm" variant={historyFilter === f.code ? "activePill" : "pill"} onClick={() => setHistoryFilter(f.code)}>
                      {tr(f.label)}
                    </Button>
                  ))}
                </div>
              )}
            </div>
            {activities === null ? (
              <p className="text-xs text-(--ink-muted)">{tr("Cargando…")}</p>
            ) : activities.filter((a) => matchesHistoryFilter(a.kind, historyFilter)).length === 0 ? (
              <p className="text-xs text-(--ink-muted)">{historyFilter === "documentos" ? tr("Sin movimientos del ERP todavía.") : tr("Sin movimientos todavía.")}</p>
            ) : (
              <ol className="space-y-3">
                {activities.filter((a) => matchesHistoryFilter(a.kind, historyFilter)).map((a) => (
                  <li key={a.id} className="flex gap-3">
                    <span
                      className={cn(
                        "mt-1.5 size-2 shrink-0 rounded-full",
                        a.kind === "respuesta" ? "bg-ok" : a.kind === "intento" ? "bg-info" : a.kind === "sistema" ? "bg-warning" : a.kind === "documento" ? "bg-(--ink)" : "bg-(--ink-muted)/40",
                      )}
                    />
                    <div className="min-w-0 text-xs">
                      <p className="text-(--ink)">
                        <Badge className="mr-1.5 px-2 py-0 text-xs">{KIND_LABEL[a.kind] ? tr(KIND_LABEL[a.kind]) : a.kind}</Badge>
                        {a.channel && <span className="mr-1 text-(--ink-muted)">{L(ACTIVITY_CHANNELS.find((c) => c.code === a.channel)?.label ?? "")}</span>}
                        {a.kind === "etapa" ? stageText(stages, a.content, L) : a.content}
                        {a.kind === "documento" && ERP_ENABLED && docHref(a.ref_type, a.ref_id) && (
                          <Link href={docHref(a.ref_type, a.ref_id) as string} className="ml-1.5 font-medium text-(--ink) underline">
                            {tr("Ver")}
                          </Link>
                        )}
                      </p>
                      <p className="mt-0.5 text-xs text-(--ink-muted)">
                        {new Date(a.created_at).toLocaleString(INTL_LOCALE[locale], { dateStyle: "medium", timeStyle: "short" })}
                        {a.author ? ` · ${a.author}` : a.kind === "sistema" || a.kind === "documento" ? ` · ${tr("Automático")}` : ""}
                      </p>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>
    </Shell>
  );
}

function stageText(stages: StageDef[], content: string, L: (s: string) => string): string {
  const [from, to] = content.split(" → ");
  const label = (c: string) => L(stages.find((s) => s.code === c)?.label ?? c);
  return `${label(from)} → ${label(to)}`;
}

/** De dónde sale el valor del deal (ADR-061): estimación, cotización o pedido; en USD, también en pesos. */
function DealValueNote({ row }: { row: Row }) {
  const tr = useTr(CRM_BOARD);
  const L = useTrLoose(CRM_CONFIG);
  const locale = useLocale();
  const source = String(row.value_source ?? "manual");
  if (source === "manual") {
    return <p className="mt-2 px-2 text-xs text-(--ink-muted)">{tr("Valor estimado por la vendedora. Se llena solo al enviar una cotización.")}</p>;
  }
  const ref = String(row.value_ref ?? "");
  const href = row.value_order_id
    ? `/erp/sales/pedidos/${String(row.value_order_id)}`
    : row.value_quote_id
      ? `/erp/sales/cotizaciones/${String(row.value_quote_id)}`
      : null;
  const usd = row.value_currency === "USD";
  return (
    <div className="mt-2 space-y-0.5 rounded-(--radius-nested) bg-(--surface-subtle) px-3 py-2 text-xs text-(--ink-muted)">
      <p>
        {tr("Bloqueado · viene de")}{" "}
        {ERP_ENABLED && href ? (
          <Link href={href} className="font-medium text-(--ink) underline">
            {ref}
          </Link>
        ) : (
          <span className="font-medium text-(--ink)">{ref}</span>
        )}
        {tr(". Para cambiarlo, modifica ese documento.")}
      </p>
      {usd && (
        <p className="tabular-nums">
          {formatMoney(row.value_usd, "USD")}
          {row.value_mxn !== null && row.value_mxn !== undefined
            ? tr(" ≈ {mxn} MXN · TC {rate} del {date}", { mxn: formatMoney(row.value_mxn), rate: Number(row.value_fx_rate).toFixed(4), date: formatDate(row.value_fx_date as string | null) }) + (row.stage === "ganada" ? tr(" (fijo desde la confirmación)") : "")
            : tr(" · sin tipo de cambio: captúralo en Administración → Catálogos generales")}
        </p>
      )}
    </div>
  );
}

/** Panel lateral o, en la vista «Seguimiento», tarjeta dentro de la página. */
function Shell({ inline, onClose, label, children }: { inline?: boolean; onClose: () => void; label: string; children: React.ReactNode }) {
  if (inline) {
    return (
      <section aria-label={label} className="rounded-(--radius-card) border border-(--border-card) bg-white shadow-(--shadow-card)">
        {children}
      </section>
    );
  }
  return (
    <Drawer flush open onClose={onClose} label={label} width="max-w-xl">
      {children}
    </Drawer>
  );
}

/** WhatsApp y llamada a un toque (solo si hay teléfono). */
function ContactLinks({ row }: { row: Row }) {
  const tr = useTr(CRM_BOARD);
  const phone = String(row.whatsapp_e164 ?? "").replace(/[^\d+]/g, "");
  if (!/^\+?\d{8,15}$/.test(phone)) return null;
  const digits = phone.replace(/\D/g, "");
  const cls = "inline-flex h-7 items-center gap-1.5 rounded-full border border-(--border-card) px-2.5 text-xs font-medium text-(--ink) transition-colors hover:bg-(--surface-canvas)";
  return (
    <span className="flex items-center gap-1.5">
      <a href={`https://wa.me/${digits}`} target="_blank" rel="noopener noreferrer" className={cls}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" className="size-3.5" aria-hidden><path d="M4 20l1.3-3.9A8 8 0 1 1 8 19.3z" /></svg>
        {tr("WhatsApp")}
      </a>
      <a href={`tel:${phone}`} className={cls}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" className="size-3.5" aria-hidden><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2" /></svg>
        {tr("Llamar")}
      </a>
    </span>
  );
}
