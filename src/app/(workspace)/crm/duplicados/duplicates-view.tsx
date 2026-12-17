"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Badge, Button, Card, EmptyState, PageHeader, ViewTabs, cn, useConfirm, useToast } from "@/components/ui";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { CRM_PAGES } from "@/lib/i18n/phrases/crm-pages";
import { dateFormat } from "@/lib/i18n/format";
import { ignoreDuplicates, mergeDuplicates } from "./actions";
import { DUP_FIELDS, MATCH_LABEL, mergeValues, recordHref, type DupGroup, type DupKind, type DupRecord } from "./shared";

const dayFmt = dateFormat({ day: "2-digit", month: "short", year: "numeric", timeZone: "America/Mexico_City" });

/**
 * Posibles duplicados con el molde «Lista» (ADR-114): pestañas Cuentas, Contactos y Leads con cuántos grupos hay;
 * cada grupo compara los registros lado a lado para elegir cuál se queda y unirlos, o marcar que no son duplicado.
 */
export function DuplicatesView({ kind, kinds, counts, groups, records, names }: { kind: DupKind; kinds: { key: DupKind; label: string }[]; counts: Record<DupKind, number>; groups: DupGroup[]; records: DupRecord[]; names: Record<string, string> }) {
  const tr = useTr(CRM_PAGES);
  const tl = useTrLoose(CRM_PAGES);
  const router = useRouter();
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const byId = useMemo(() => new Map(records.map((r) => [r.id, r])), [records]);
  // Un registro unido desaparece de todos los grupos donde estaba.
  const visible = groups
    .map((g) => ({ ...g, ids: g.ids.filter((id) => byId.has(id) && !hidden.has(id)) }))
    .filter((g) => g.ids.length > 1);

  return (
    <div className="space-y-4">
      <PageHeader
        title={tr("Posibles duplicados")}
        count={visible.length}
        lead={tr("Registros con el mismo WhatsApp, correo, RFC o nombre. Elige cuál se queda y únelos: lo relacionado pasa al principal y el repetido se archiva.")}
      />
      <ViewTabs
        views={kinds.map((k) => ({ value: k.key, label: tl(k.label) }))}
        value={kind}
        onChange={(k) => router.push(`/crm/duplicados?tipo=${k}`)}
        counts={{ ...counts, [kind]: visible.length }}
        label={tr("Tipo de registro")}
      />
      {visible.length === 0 ? (
        <EmptyState title={tr("Sin posibles duplicados")} description={tr("No hay registros que coincidan por WhatsApp, correo, RFC o nombre.")} />
      ) : (
        visible.map((g) => (
          <GroupCard
            key={`${g.match_by}-${g.match_value}-${g.ids.join()}`}
            kind={kind}
            group={g}
            records={g.ids.map((id) => byId.get(id)!)}
            names={names}
            onDone={(gone) => setHidden((s) => new Set([...s, ...gone]))}
          />
        ))
      )}
    </div>
  );
}

function GroupCard({ kind, group, records, names, onDone }: { kind: DupKind; group: DupGroup; records: DupRecord[]; names: Record<string, string>; onDone: (gone: string[]) => void }) {
  const tr = useTr(CRM_PAGES);
  const tl = useTrLoose(CRM_PAGES);
  const toast = useToast();
  const confirm = useConfirm();
  const router = useRouter();
  const [pending, start] = useTransition();
  // Principal por omisión: el más antiguo.
  const [keepId, setKeepId] = useState(() => [...records].sort((a, b) => (a.created_at ?? "").localeCompare(b.created_at ?? ""))[0].id);
  const [picks, setPicks] = useState<Record<string, string>>({});
  const keep = records.find((r) => r.id === keepId)!;
  const fields = DUP_FIELDS[kind];

  // Por omisión cada campo toma el valor del principal; si está vacío, el primero que sí tenga.
  const pickFor = (key: string) => picks[key] ?? (keep[key] ? keep.id : (records.find((r) => r[key])?.id ?? keep.id));
  const show = (key: string, v: string | null) => {
    if (!v) return "—";
    if (key === "owner_id" || key === "account_id") return names[v] ?? "—";
    if (key === "created_at") return dayFmt.format(new Date(v));
    return v;
  };

  const merge = async () => {
    const dups = records.filter((r) => r.id !== keepId);
    const ok = await confirm({
      title: tr("¿Unir {n} en «{name}»?", { n: String(dups.length), name: show(fields[1].key, keep[fields[1].key]) }),
      body: tr("Todo lo relacionado (deals, contactos, cotizaciones, pedidos, notas y actividades) pasa al principal. Los repetidos quedan archivados con una nota; no se borran."),
      confirmLabel: tr("Unir"),
      tone: "warning",
    });
    if (!ok) return;
    const finalPicks = Object.fromEntries(fields.filter((f) => f.choose).map((f) => [f.key, pickFor(f.key)]));
    start(async () => {
      const r = await mergeDuplicates(kind, keepId, dups.map((d) => d.id), mergeValues(kind, keep, records, finalPicks));
      if (!r.ok) return void toast.error(r.error);
      toast.ok(
        r.notMoved
          ? tr("Unidos. Se movieron {moved} registros relacionados; {left} no se pudieron mover (ya existían en el principal).", { moved: String(r.moved), left: String(r.notMoved) })
          : r.moved === 1
            ? tr("Unidos. Se movió 1 registro relacionado.")
            : tr("Unidos. Se movieron {moved} registros relacionados.", { moved: String(r.moved) }),
      );
      onDone(dups.map((d) => d.id));
      router.refresh();
    });
  };

  const ignore = () =>
    start(async () => {
      const r = await ignoreDuplicates(kind, records.map((x) => x.id));
      if (!r.ok) return void toast.error(r.error);
      onDone(records.map((x) => x.id));
    });

  return (
    <Card className="space-y-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Badge tone="warning">{tl(MATCH_LABEL[group.match_by] ?? group.match_by)}</Badge>
          <span className="text-sm text-ink-muted">{group.match_value}</span>
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="ghost" disabled={pending} onClick={ignore}>
            {tr("No son duplicado")}
          </Button>
          <Button size="sm" disabled={pending} onClick={() => void merge()}>
            {pending ? "…" : tr("Unir en el principal")}
          </Button>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-sm">
          <thead>
            <tr>
              <th className="w-36" />
              {records.map((r) => (
                <th key={r.id} className="px-3 pb-2 text-left align-bottom font-normal">
                  <label className="flex cursor-pointer items-center gap-2">
                    <input type="radio" name={`keep-${group.match_by}-${group.match_value}`} checked={keepId === r.id} onChange={() => { setKeepId(r.id); setPicks({}); }} />
                    <span className={cn("text-xs font-medium", keepId === r.id ? "text-ink" : "text-ink-muted")}>
                      {keepId === r.id ? tr("Principal") : tr("Repetido")}
                    </span>
                  </label>
                  <Link href={recordHref(kind, r)} target="_blank" className="text-xs text-ink-muted underline-offset-2 hover:underline">
                    {tr("Abrir")}
                  </Link>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {fields.map((f) => {
              const values = records.map((r) => r[f.key] ?? null);
              const differ = new Set(values.map((v) => v ?? "")).size > 1;
              return (
                <tr key={f.key} className="border-t border-card-border">
                  <td className="py-2 pr-3 text-xs text-ink-muted">{tl(f.label)}</td>
                  {records.map((r) => {
                    const chosen = f.choose && pickFor(f.key) === r.id;
                    return (
                      <td key={r.id} className="px-3 py-2">
                        {f.choose && differ ? (
                          <label className="flex cursor-pointer items-start gap-2">
                            <input type="radio" name={`${group.match_by}-${group.match_value}-${f.key}`} checked={chosen} onChange={() => setPicks((p) => ({ ...p, [f.key]: r.id }))} className="mt-1" />
                            <span className={cn("break-words", chosen ? "font-medium text-ink" : "text-ink-muted")}>{show(f.key, r[f.key])}</span>
                          </label>
                        ) : (
                          <span className="break-words text-ink">{show(f.key, r[f.key])}</span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-ink-muted">{tr("Donde los datos son distintos, marca cuál se queda en el principal.")}</p>
    </Card>
  );
}
