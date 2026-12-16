"use client";

import { useState, useTransition } from "react";
import { Alert, Button, Checkbox, Field, Input, SignaturePad } from "@/components/ui";
import { formatQty } from "@/lib/erp/inventory";
import { signNoticePublic } from "@/app/(workspace)/erp/sales/notice-actions";
import { SelectionUnits } from "@/app/(workspace)/erp/sales/selection-ui";
import type { SelectionUnit } from "@/app/(workspace)/erp/sales/selection-shared";

const fmt = (d: string) => new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "long", year: "numeric", timeZone: "America/Mexico_City" }).format(new Date(d.length === 10 ? `${d}T12:00:00` : d));

/** El cliente ve su material, la política de almacenaje y firma «Enterado». */
export function PublicNoticeForm({ token, notice }: {
  token: string;
  notice: { folio: string; order_folio: string; project: string | null; customer: string | null; units: SelectionUnit[]; total_qty: number; text: string; ready_since: string; free_until: string; expires_at: string };
}) {
  const [pending, start] = useTransition();
  const [name, setName] = useState("");
  const [accept, setAccept] = useState(false);
  const [png, setPng] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ signed_at: string; signed_name: string; doc_hash: string } | null>(null);
  const ready = name.trim().length >= 3 && accept && !!png;
  const unit = notice.units[0]?.unit_code ?? "M2";

  const sign = () =>
    start(async () => {
      setError(null);
      const r = await signNoticePublic(token, { name, accept, signature: png });
      if (!r.ok) setError(r.error);
      else setDone(r.data ?? null);
    });

  const summary = (
    <>
      <SelectionUnits units={notice.units} />
      <p className="rounded-xl bg-(--surface-subtle) px-3 py-2 text-sm text-(--ink)">{notice.text}</p>
      <div className="grid grid-cols-2 gap-3 text-sm">
        <div className="rounded-xl border border-(--border-card) px-3 py-2"><p className="text-xs text-(--ink-muted)">Disponible desde</p><p className="font-semibold text-(--ink)">{fmt(notice.ready_since)}</p></div>
        <div className="rounded-xl border border-(--border-card) px-3 py-2"><p className="text-xs text-(--ink-muted)">Sin costo hasta</p><p className="font-semibold text-(--ink)">{fmt(notice.free_until)}</p></div>
      </div>
    </>
  );

  if (done)
    return (
      <section className="space-y-4 rounded-2xl bg-white p-6 shadow-sm">
        <div className="text-center">
          <p className="text-lg font-semibold text-(--ink)">¡Gracias! Quedó registrado</p>
          <p className="mt-1 text-sm text-(--ink-muted)">{notice.folio} · firmó {done.signed_name} · {fmt(done.signed_at)}</p>
        </div>
        {summary}
        <p className="break-all text-[11px] text-(--ink-muted)">Huella del documento: <span className="font-mono">{done.doc_hash}</span></p>
        <div className="flex justify-center print:hidden"><Button variant="secondary" onClick={() => window.print()}>Guardar o imprimir</Button></div>
        <p className="text-center text-xs text-(--ink-muted)">Para programar la entrega o la recolección, escríbele a tu asesor de MAYA.</p>
      </section>
    );

  return (
    <section className="space-y-5 rounded-2xl bg-white p-6 shadow-sm">
      <div>
        <p className="text-lg font-semibold text-(--ink)">Tu material ya está listo</p>
        <p className="text-sm text-(--ink-muted)">{[notice.customer, notice.project].filter((x, i, a) => x && a.indexOf(x) === i).join(" · ")}</p>
        <p className="mt-1 text-sm text-(--ink-muted)">{notice.units.length} {notice.units.length === 1 ? "placa" : "placas"} · {formatQty(notice.total_qty, unit)}</p>
      </div>
      {summary}
      <Field label="Tu nombre completo" htmlFor="aviso-name">
        <Input id="aviso-name" value={name} maxLength={120} autoComplete="name" onChange={(e) => setName(e.target.value)} />
      </Field>
      <SignaturePad onChange={setPng} label="Firma aquí con tu dedo" clearLabel="Borrar" />
      <Checkbox label="Enterado: mi material está disponible y conozco la política de almacenaje" checked={accept} onChange={(e) => setAccept(e.target.checked)} />
      {error && <Alert tone="danger">{error}</Alert>}
      <Button className="w-full" size="lg" disabled={!ready || pending} onClick={sign}>{pending ? "Guardando…" : "Firmar de enterado"}</Button>
      <p className="text-center text-xs text-(--ink-muted)">¿Quieres programar la entrega? Escríbele a tu asesor. Este enlace vence el {fmt(notice.expires_at)}.</p>
    </section>
  );
}
