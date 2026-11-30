"use client";

import { MayaLogo } from "@/components/ui";

/** Hoja tamaño carta con la marca MAYA. El botón usa la impresión del navegador (también «Guardar como PDF»). */
export function PrintSheet({ title, folio, meta, children }: { title: string; folio: string; meta: [string, string][]; children: React.ReactNode }) {
  return (
    <>
      <div className="mx-auto mb-4 flex max-w-[816px] justify-end gap-2 print:hidden">
        <button type="button" onClick={() => window.print()} className="rounded-full bg-(--ink) px-4 py-2 text-sm font-medium text-white">Imprimir / Guardar PDF</button>
      </div>
      <article className="mx-auto max-w-[816px] bg-white p-10 text-[12px] leading-relaxed text-(--ink) shadow-sm print:max-w-none print:p-0 print:shadow-none">
        <header className="flex items-start justify-between gap-6 border-b border-(--border-card) pb-4">
          <div>
            <MayaLogo className="h-6 w-auto" />
            <p className="mt-2 text-[11px] text-(--ink-muted)">MAYA STONE IMPORTS SA DE CV</p>
          </div>
          <div className="text-right">
            <p className="text-lg font-semibold uppercase tracking-wide">{title}</p>
            <p className="font-mono text-base">{folio}</p>
          </div>
        </header>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-1 border-b border-(--border-card) py-4 sm:grid-cols-3">
          {meta.filter(([, v]) => v).map(([k, v]) => (
            <div key={k}>
              <dt className="text-[10px] uppercase tracking-wide text-(--ink-muted)">{k}</dt>
              <dd className="whitespace-pre-line font-medium">{v}</dd>
            </div>
          ))}
        </dl>
        <div className="py-4">{children}</div>
      </article>
      <style>{`@page { size: letter; margin: 14mm; }`}</style>
    </>
  );
}

export function PrintTable({ head, rows, right = [] }: { head: string[]; rows: (string | number)[][]; right?: number[] }) {
  return (
    <table className="w-full border-collapse text-[11px]">
      <thead>
        <tr className="border-b border-(--ink)">
          {head.map((h, i) => <th key={h} className={`py-1.5 pr-2 font-semibold ${right.includes(i) ? "text-right" : "text-left"}`}>{h}</th>)}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i} className="border-b border-(--border-card) align-top">
            {r.map((c, j) => <td key={j} className={`py-1.5 pr-2 ${right.includes(j) ? "text-right tabular-nums" : ""}`}>{c}</td>)}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
