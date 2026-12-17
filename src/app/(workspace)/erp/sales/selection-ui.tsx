"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { Alert, Badge, Button, Checkbox, Dialog, Field, Input, SignaturePad, useToast } from "@/components/ui";
import { formatDims, formatQty } from "@/lib/erp/inventory";
import { productImageUrl } from "@/lib/erp/product-image";
import { useTr } from "@/lib/i18n/client";
import { ERP_SALES } from "@/lib/i18n/phrases/erp-sales";
import { createSelection, linkSelection, revokeSelection, signSelection } from "./selection-actions";
import { SignLinkDialog } from "./sign-link-dialog";
import { sheetMatches, unsignedUnits, type SelectionSheet, type SelectionUnit } from "./selection-shared";

const fmtDateTime = (d: string) => new Intl.DateTimeFormat("es-MX", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "America/Mexico_City" }).format(new Date(d));

/** Agrupa las placas por material: una foto por material (no por placa). */
export function groupByProduct(units: SelectionUnit[]) {
  const m = new Map<string, { product: string; image_path: string | null; units: SelectionUnit[] }>();
  for (const u of units) {
    const k = u.product ?? u.sku ?? "—";
    const g = m.get(k) ?? { product: k, image_path: u.image_path, units: [] };
    g.units.push(u);
    m.set(k, g);
  }
  return [...m.values()];
}

/** Placas de la hoja con la foto del material. */
export function SelectionUnits({ units }: { units: SelectionUnit[] }) {
  return (
    <div className="space-y-3">
      {groupByProduct(units).map((g) => {
        const img = productImageUrl(g.image_path, "sm");
        const qty = g.units.reduce((s, u) => s + Number(u.qty), 0);
        return (
          <div key={g.product} className="flex gap-3">
            {img ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={img} alt={g.product} className="size-16 shrink-0 rounded-xl object-cover" />
            ) : (
              <div className="grid size-16 shrink-0 place-items-center rounded-xl bg-(--surface-subtle) text-xs text-(--ink-muted)">MAYA</div>
            )}
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-(--ink)">{g.product} <span className="font-normal text-(--ink-muted)">· {g.units.length} {g.units.length === 1 ? "placa" : "placas"} · {formatQty(qty, g.units[0]?.unit_code ?? "M2")}</span></p>
              <ul className="mt-1 flex flex-wrap gap-1.5">
                {g.units.map((u) => (
                  <li key={u.stock_unit_id} className="rounded-lg bg-(--surface-subtle) px-2 py-1 text-xs text-(--ink)">
                    <span className="font-mono">{u.serial}</span>
                    <span className="text-(--ink-muted)">{[u.length_cm && u.width_cm ? formatDims(u.length_cm, u.width_cm) : null, u.block ? `B ${u.block}` : null].filter(Boolean).map((x) => ` · ${x}`).join("")}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        );
      })}
    </div>
  );
}

const STATUS = {
  pendiente: { tone: "neutral", label: "Por firmar" },
  enviada: { tone: "info", label: "Enlace enviado" },
  firmada: { tone: "ok", label: "Firmada" },
  reemplazada: { tone: "neutral", label: "Reemplazada" },
} as const satisfies Record<SelectionSheet["status"], { tone: "neutral" | "info" | "ok" | "warning"; label: string }>;

/**
 * Hoja de selección del pedido (plan de Marco): el cliente revisa y firma las placas apartadas.
 * Sin hoja firmada no se registra la factura de la entrega.
 */
export function SelectionCard({ orderId, sheets, activeUnitIds, canManage }: {
  orderId: string;
  sheets: SelectionSheet[];
  /** Placas asignadas hoy (estado «activa»). */
  activeUnitIds: string[];
  canManage: boolean;
}) {
  const tr = useTr(ERP_SALES);
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [signing, setSigning] = useState<SelectionSheet | null>(null);
  const [linking, setLinking] = useState<SelectionSheet | null>(null);

  const current = sheets.find((s) => s.status === "pendiente" || s.status === "enviada") ?? null;
  const signed = sheets.filter((s) => s.status === "firmada");
  const missing = useMemo(() => unsignedUnits(activeUnitIds, sheets), [activeUnitIds, sheets]);
  // La hoja abierta debe traer justo las placas asignadas que aún no están firmadas.
  const outdated = current ? !sheetMatches(current, missing) : false;
  if (!sheets.length && !activeUnitIds.length) return null;

  const act = (fn: () => Promise<{ ok: boolean; error?: string }>, ok: string) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) toast.error(r.error ?? tr("No se pudo guardar."));
      else { toast.ok(ok); router.refresh(); }
    });

  return (
    <section className="space-y-3 rounded-(--radius-card) border border-(--border-card) bg-white px-5 pb-5 pt-4 shadow-(--shadow-card)">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-medium text-(--ink)">{tr("Hoja de selección")}</h2>
          <p className="text-xs text-(--ink-muted)">{tr("El cliente revisa y firma las placas apartadas. Sin firma no se registra la factura de la entrega.")}</p>
        </div>
        {canManage && !current && missing.length > 0 && (
          <Button size="sm" disabled={pending} onClick={() => act(() => createSelection(orderId), tr("Hoja preparada"))}>{tr("Preparar hoja")}</Button>
        )}
      </div>

      {!current && missing.length > 0 && (
        <Alert tone="warning">{missing.length === 1 ? tr("1 placa asignada sin firmar.") : tr("{n} placas asignadas sin firmar.", { n: missing.length })}</Alert>
      )}
      {!current && missing.length === 0 && signed.length > 0 && (
        <Alert tone="ok">{tr("Todas las placas asignadas están en una hoja firmada.")}</Alert>
      )}

      {current && (
        <div className="space-y-3 rounded-xl bg-(--surface-subtle)/50 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-sm font-medium text-(--ink)">{current.folio}</span>
            <Badge tone={STATUS[current.status].tone}>{tr(STATUS[current.status].label)}</Badge>
            {current.status === "enviada" && current.link_expires_at && (
              <span className="text-xs text-(--ink-muted)">
                {current.link_sent_to ? tr("Para {who}", { who: current.link_sent_to }) + " · " : ""}
                {new Date(current.link_expires_at) < new Date() ? tr("El enlace venció") : tr("Vence {date}", { date: fmtDateTime(current.link_expires_at) })}
              </span>
            )}
          </div>
          {outdated ? (
            <Alert tone="warning">{tr("Las placas del pedido cambiaron desde que se preparó esta hoja: prepara una nueva.")}</Alert>
          ) : (
            <SelectionUnits units={current.units} />
          )}
          {canManage && (
            <div className="flex flex-wrap justify-end gap-2">
              <Link href={`/imprimir/hoja-seleccion/${current.id}`} target="_blank" className="inline-flex h-8 items-center rounded-full px-3 text-sm text-(--ink-muted) hover:text-(--ink)">{tr("Imprimir")}</Link>
              {outdated ? (
                <Button size="sm" disabled={pending} onClick={() => act(() => createSelection(orderId), tr("Hoja preparada"))}>{tr("Preparar hoja nueva")}</Button>
              ) : (
                <>
                  {current.status === "enviada" && (
                    <Button size="sm" variant="ghost" disabled={pending} onClick={() => act(() => revokeSelection(current.id), tr("Enlace revocado"))}>{tr("Revocar enlace")}</Button>
                  )}
                  <Button size="sm" variant="secondary" disabled={pending} onClick={() => setLinking(current)}>{current.status === "enviada" ? tr("Enviar enlace nuevo") : tr("Enviar enlace")}</Button>
                  <Button size="sm" disabled={pending} onClick={() => setSigning(current)}>{tr("Firmar aquí")}</Button>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {signed.length > 0 && (
        <ul className="divide-y divide-(--border-card) text-sm">
          {signed.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span>
                <span className="font-mono font-medium text-(--ink)">{s.folio}</span>
                <span className="text-(--ink-muted)"> · {s.units.length === 1 ? tr("1 placa") : tr("{n} placas", { n: s.units.length })} · {tr("firmó {name}", { name: s.signed_name ?? "—" })} · {s.signed_at ? fmtDateTime(s.signed_at) : ""} · {s.signed_via === "enlace" ? tr("por enlace") : tr("en persona")}</span>
              </span>
              <Link href={`/imprimir/hoja-seleccion/${s.id}`} target="_blank" className="text-xs font-medium text-(--ink) hover:underline">{tr("Ver PDF")}</Link>
            </li>
          ))}
        </ul>
      )}

      {signing && <SignDialog sheet={signing} onClose={() => setSigning(null)} />}
      {linking && (
        <SignLinkDialog
          title={tr("Enviar enlace para firmar")}
          description={tr("El cliente abre el enlace en su celular, revisa las placas y firma. Vence en 3 días y sirve una sola vez.")}
          docName={`la hoja de selección ${linking.folio}`}
          sentTo={linking.link_sent_to}
          resend={linking.status === "enviada"}
          create={(to) => linkSelection(linking.id, to)}
          onClose={() => setLinking(null)}
        />
      )}
    </section>
  );
}

/** Firma en persona: el cliente firma en la tablet o la pantalla del vendedor. */
function SignDialog({ sheet, onClose }: { sheet: SelectionSheet; onClose: () => void }) {
  const tr = useTr(ERP_SALES);
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [name, setName] = useState("");
  const [accept, setAccept] = useState(false);
  const [png, setPng] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ready = name.trim().length >= 3 && accept && !!png;
  const save = () =>
    start(async () => {
      setError(null);
      const r = await signSelection(sheet.id, { name, accept, signature: png });
      if (!r.ok) setError(r.error);
      else { toast.ok(tr("Hoja firmada")); onClose(); router.refresh(); }
    });
  return (
    <Dialog
      open
      onClose={onClose}
      dismissible={false}
      size="lg"
      title={tr("Firmar hoja {folio}", { folio: sheet.folio })}
      description={tr("Entrega la pantalla al cliente para que revise las placas y firme.")}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>{tr("Cancelar")}</Button>
          <Button disabled={!ready || pending} onClick={save}>{tr("Guardar firma")}</Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="max-h-64 overflow-y-auto"><SelectionUnits units={sheet.units} /></div>
        <p className="rounded-xl bg-(--surface-subtle) px-3 py-2 text-sm text-(--ink)">{sheet.terms_text}</p>
        <Field label={tr("Nombre de quien firma")} htmlFor="sel-sign-name">
          <Input id="sel-sign-name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} autoComplete="off" />
        </Field>
        <SignaturePad onChange={setPng} label={tr("Firme aquí")} clearLabel={tr("Borrar")} />
        <Checkbox label={tr("Acepto el texto de la hoja")} checked={accept} onChange={(e) => setAccept(e.target.checked)} />
        {error && <Alert tone="danger">{error}</Alert>}
      </div>
    </Dialog>
  );
}
