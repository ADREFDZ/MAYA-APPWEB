"use client";

import { useState, useTransition } from "react";
import { Alert, Button, Checkbox, Field, Input, SignaturePad } from "@/components/ui";
import { formatQty } from "@/lib/erp/inventory";
import { signSelectionPublic } from "@/app/(workspace)/erp/sales/selection-actions";
import { SelectionUnits } from "@/app/(workspace)/erp/sales/selection-ui";
import type { SelectionUnit } from "@/app/(workspace)/erp/sales/selection-shared";

const fmt = (d: string) => new Intl.DateTimeFormat("es-MX", { day: "2-digit", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "America/Mexico_City" }).format(new Date(d));

/** Revisión y firma del cliente desde su celular. */
export function PublicSignForm({ token, sheet }: {
  token: string;
  sheet: { folio: string; order_folio: string; project: string | null; customer: string | null; units: SelectionUnit[]; total_qty: number; terms: string; expires_at: string; doc_hash: string };
}) {
  const [pending, start] = useTransition();
  const [name, setName] = useState("");
  const [accept, setAccept] = useState(false);
  const [png, setPng] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ folio: string; signed_at: string; signed_name: string; doc_hash: string } | null>(null);
  const ready = name.trim().length >= 3 && accept && !!png;
  const unit = sheet.units[0]?.unit_code ?? "M2";

  const sign = () =>
    start(async () => {
      setError(null);
      const r = await signSelectionPublic(token, { name, accept, signature: png });
      if (!r.ok) setError(r.error);
      else setDone(r.data ?? null);
    });

  if (done)
    return (
      <section className="space-y-4 rounded-2xl bg-white p-6 shadow-sm">
        <div className="text-center">
          <p className="text-lg font-semibold text-(--ink)">¡Gracias! La hoja quedó firmada</p>
          <p className="mt-1 text-sm text-(--ink-muted)">{done.folio} · firmó {done.signed_name} · {fmt(done.signed_at)}</p>
        </div>
        <SelectionUnits units={sheet.units} />
        <p className="rounded-xl bg-(--surface-subtle) px-3 py-2 text-sm text-(--ink)">{sheet.terms}</p>
        <p className="break-all text-[11px] text-(--ink-muted)">Huella del documento: <span className="font-mono">{done.doc_hash}</span></p>
        <div className="flex justify-center print:hidden">
          <Button variant="secondary" onClick={() => window.print()}>Guardar o imprimir</Button>
        </div>
        <p className="text-center text-xs text-(--ink-muted)">Tu asesor de MAYA ya recibió el aviso. Este enlace deja de funcionar.</p>
      </section>
    );

  return (
    <section className="space-y-5 rounded-2xl bg-white p-6 shadow-sm">
      <div>
        <p className="text-lg font-semibold text-(--ink)">Hoja de selección</p>
        <p className="text-sm text-(--ink-muted)">
          {[sheet.customer, sheet.project, `Pedido ${sheet.order_folio}`].filter(Boolean).join(" · ")}
        </p>
        <p className="mt-1 text-sm text-(--ink-muted)">{sheet.units.length} {sheet.units.length === 1 ? "placa" : "placas"} · {formatQty(sheet.total_qty, unit)}</p>
      </div>
      <SelectionUnits units={sheet.units} />
      <p className="rounded-xl bg-(--surface-subtle) px-3 py-2 text-sm text-(--ink)">{sheet.terms}</p>
      <Field label="Tu nombre completo" htmlFor="firma-name">
        <Input id="firma-name" value={name} maxLength={120} autoComplete="name" onChange={(e) => setName(e.target.value)} />
      </Field>
      <SignaturePad onChange={setPng} label="Firma aquí con tu dedo" clearLabel="Borrar" />
      <Checkbox label="Acepto el texto de la hoja" checked={accept} onChange={(e) => setAccept(e.target.checked)} />
      {error && <Alert tone="danger">{error}</Alert>}
      <Button className="w-full" size="lg" disabled={!ready || pending} onClick={sign}>{pending ? "Guardando…" : "Firmar"}</Button>
      <p className="text-center text-xs text-(--ink-muted)">Este enlace vence el {fmt(sheet.expires_at)} y sirve una sola vez.</p>
    </section>
  );
}
