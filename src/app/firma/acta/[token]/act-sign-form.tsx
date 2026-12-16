"use client";

import { useState, useTransition } from "react";
import { Alert, Badge, Button, Checkbox, Field, Input, SignaturePad } from "@/components/ui";
import { formatQty } from "@/lib/erp/inventory";
import { signActPublic } from "@/app/(workspace)/erp/sales/acts-actions";
import { ActLinesForm, emptyAnswers } from "@/app/(workspace)/erp/sales/act-form";
import { actProblems, type ActLine } from "@/app/(workspace)/erp/sales/acts-shared";

const fmt = (d: string) => new Intl.DateTimeFormat("es-MX", { day: "2-digit", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "America/Mexico_City" }).format(new Date(d));

/** Revisión y firma de quien recibe, desde su celular. */
export function PublicActForm({ token, act }: {
  token: string;
  act: { folio: string; order_folio: string; project: string | null; customer: string | null; lines: ActLine[]; terms: string; expires_at: string };
}) {
  const [pending, start] = useTransition();
  const [answers, setAnswers] = useState(() => emptyAnswers(act.lines));
  const [name, setName] = useState("");
  const [accept, setAccept] = useState(false);
  const [png, setPng] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ signed_at: string; signed_name: string; doc_hash: string } | null>(null);
  const problems = actProblems(answers, name, accept, png);
  const total = act.lines.filter((l) => l.unit_code === "M2").reduce((s, l) => s + Number(l.qty), 0);

  const sign = () =>
    start(async () => {
      setError(null);
      const r = await signActPublic(token, { name, accept, signature: png, lines: answers });
      if (!r.ok) setError(r.error);
      else setDone(r.data ?? null);
    });

  if (done)
    return (
      <section className="space-y-4 rounded-2xl bg-white p-6 shadow-sm">
        <div className="text-center">
          <p className="text-lg font-semibold text-(--ink)">¡Gracias! El acta quedó firmada</p>
          <p className="mt-1 text-sm text-(--ink-muted)">{act.folio} · recibió {done.signed_name} · {fmt(done.signed_at)}</p>
        </div>
        <ul className="divide-y divide-(--border-card) rounded-2xl border border-(--border-card) text-sm">
          {act.lines.map((l) => {
            const a = answers.find((x) => x.line_id === l.line_id);
            return (
              <li key={l.line_id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <span>{l.serial && <span className="font-mono">{l.serial} </span>}{l.product} · {formatQty(l.qty, l.unit_code)}</span>
                {a?.condition === "detalle" ? <span className="text-xs"><Badge tone="warning">Con detalle</Badge> {a.note}</span> : <Badge tone="ok">Bien</Badge>}
              </li>
            );
          })}
        </ul>
        <p className="rounded-xl bg-(--surface-subtle) px-3 py-2 text-sm text-(--ink)">{act.terms}</p>
        <p className="break-all text-[11px] text-(--ink-muted)">Huella del documento: <span className="font-mono">{done.doc_hash}</span></p>
        <div className="flex justify-center print:hidden"><Button variant="secondary" onClick={() => window.print()}>Guardar o imprimir</Button></div>
        <p className="text-center text-xs text-(--ink-muted)">Tu asesor de MAYA ya recibió el aviso. Este enlace deja de funcionar.</p>
      </section>
    );

  return (
    <section className="space-y-5 rounded-2xl bg-white p-6 shadow-sm">
      <div>
        <p className="text-lg font-semibold text-(--ink)">Acta de entrega</p>
        <p className="text-sm text-(--ink-muted)">{[act.customer, act.project, `Pedido ${act.order_folio}`].filter((x, i, arr) => x && arr.indexOf(x) === i).join(" · ")}</p>
        <p className="mt-1 text-sm text-(--ink-muted)">{act.lines.length} {act.lines.length === 1 ? "renglón" : "renglones"}{total ? ` · ${formatQty(total, "M2")}` : ""}</p>
      </div>
      <p className="text-sm text-(--ink)">Revisa cada placa y marca cómo llegó. Si algo tiene detalle, escribe qué.</p>
      <ActLinesForm lines={act.lines} answers={answers} onChange={setAnswers} />
      <p className="rounded-xl bg-(--surface-subtle) px-3 py-2 text-sm text-(--ink)">{act.terms}</p>
      <Field label="Nombre de quien recibe" htmlFor="acta-name">
        <Input id="acta-name" value={name} maxLength={120} autoComplete="name" onChange={(e) => setName(e.target.value)} />
      </Field>
      <SignaturePad onChange={setPng} label="Firma aquí con tu dedo" clearLabel="Borrar" />
      <Checkbox label="Acepto el texto del acta" checked={accept} onChange={(e) => setAccept(e.target.checked)} />
      {error && <Alert tone="danger">{error}</Alert>}
      {problems.length > 0 && !error && <p className="text-center text-xs text-(--ink-muted)">{problems[0]}</p>}
      <Button className="w-full" size="lg" disabled={problems.length > 0 || pending} onClick={sign}>{pending ? "Guardando…" : "Firmar de recibido"}</Button>
      <p className="text-center text-xs text-(--ink-muted)">Este enlace vence el {fmt(act.expires_at)} y sirve una sola vez.</p>
    </section>
  );
}
