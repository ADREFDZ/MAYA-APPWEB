"use client";

import { useState } from "react";
import { MayaLogo } from "@/components/ui";

/**
 * Cotización / pedido impresos como la plantilla de MAYA en SPS (ADR-075): datos de MAYA, Facturar a, Enviar a,
 * renglón de datos, materiales con sus placas, cuentas bancarias, totales, términos y firma.
 * Arriba (no se imprime): ocultar placas, precios o totales y marcar «Copia», como SPS.
 */
export type DocLine = { name: string; sku?: string | null; qty: string; price: string; disc: string; total: string; note?: string | null; slabs: { serial: string; barcode: string | null; block: string | null; bundle: string | null; dims: string }[] };
export type SpsDocProps = {
  title: string;
  folio: string;
  date: string;
  sideNotes?: string[];
  subtitle?: string | null;
  company: { name: string; lines: string[] };
  billTo: { name: string; lines: string[] };
  shipTo: { name: string; lines: string[] };
  strip: [string, string][];
  lines: DocLine[];
  banks: { bank_name: string; currency_code: string; account_number: string | null; clabe: string | null }[];
  currency: string;
  totals: { label: string; value: string; strong?: boolean; quiet?: boolean }[];
  terms: string | null;
  notes?: string | null;
  signature?: string | null;
};

const label = "text-[9px] uppercase tracking-[0.06em] text-(--ink-muted)";

export function SpsDoc(p: SpsDocProps) {
  const [hideSlabs, setHideSlabs] = useState(false);
  const [hidePrice, setHidePrice] = useState(false);
  const [hideTotals, setHideTotals] = useState(false);
  const [copy, setCopy] = useState(false);
  const terms = (p.terms ?? "").split(/\r?\n/).map((t) => t.trim()).filter(Boolean);
  const check = (v: boolean, set: (b: boolean) => void, text: string) => (
    <label className="flex items-center gap-1.5"><input type="checkbox" checked={v} onChange={(e) => set(e.target.checked)} />{text}</label>
  );
  return (
    <>
      <div className="mx-auto mb-4 flex max-w-[816px] flex-wrap items-center gap-4 text-xs text-(--ink-muted) print:hidden">
        {check(hideSlabs, setHideSlabs, "Ocultar placas")}
        {check(hidePrice, setHidePrice, "Ocultar precio unitario")}
        {check(hideTotals, setHideTotals, "Ocultar totales")}
        {check(copy, setCopy, "Copia")}
        <button type="button" onClick={() => window.print()} className="ml-auto rounded-full bg-(--ink) px-4 py-2 text-sm font-medium text-white">Imprimir / Guardar PDF</button>
      </div>
      <article className="relative mx-auto max-w-[816px] bg-white p-10 text-[11px] leading-snug text-(--ink) shadow-sm print:max-w-none print:p-0 print:shadow-none">
        {copy && <p className="absolute right-10 top-3 text-[10px] font-semibold uppercase tracking-widest text-(--ink-muted) print:right-0 print:top-0">Copia</p>}
        <header className="flex items-start justify-between gap-6 border-b border-(--ink) pb-3">
          <div>
            <MayaLogo className="h-7 w-auto" />
            <p className="mt-2 text-[10.5px] font-semibold">{p.company.name}</p>
            {p.company.lines.map((l) => <p key={l} className="text-[10px] text-(--ink-muted)">{l}</p>)}
          </div>
          <div className="text-right">
            <p className="text-lg font-bold uppercase tracking-wide">{p.title}</p>
            <p className="font-mono text-[15px]">{p.folio}</p>
            <p>{p.date}</p>
            {p.sideNotes?.map((n) => <p key={n} className="text-(--ink-muted)">{n}</p>)}
          </div>
        </header>
        {p.subtitle && <p className="mt-2 text-[10px] text-(--ink-muted)">{p.subtitle}</p>}

        <div className="mt-3 grid grid-cols-2 gap-3">
          <Box title="Facturar a" name={p.billTo.name} lines={p.billTo.lines} />
          <Box title="Enviar a" name={p.shipTo.name} lines={p.shipTo.lines} />
        </div>

        <div className="mt-3 grid rounded-md border border-(--border-card)" style={{ gridTemplateColumns: `repeat(${p.strip.length}, minmax(0, 1fr))` }}>
          {p.strip.map(([k, v], i) => (
            <div key={k} className={`px-2 py-1.5 ${i ? "border-l border-(--border-card)" : ""}`}>
              <p className={label}>{k}</p>
              <p className="truncate">{v || "—"}</p>
            </div>
          ))}
        </div>

        <table className="mt-3 w-full border-collapse">
          <thead>
            <tr className="border-b border-(--ink)">
              <th className={`${label} py-1.5 pr-2 text-left font-semibold`}>Material / concepto</th>
              <th className={`${label} py-1.5 pr-2 text-right font-semibold`}>Cantidad</th>
              {!hidePrice && <th className={`${label} py-1.5 pr-2 text-right font-semibold`}>Precio</th>}
              {!hidePrice && <th className={`${label} py-1.5 pr-2 text-right font-semibold`}>Desc.</th>}
              {!hideTotals && <th className={`${label} py-1.5 text-right font-semibold`}>Importe</th>}
            </tr>
          </thead>
          <tbody>
            {p.lines.map((l, i) => (
              <tr key={i} className="break-inside-avoid border-b border-(--border-card) align-top">
                <td className="py-1.5 pr-2">
                  <span className="text-[11.5px] font-semibold">{l.name}</span>
                  {l.sku && <span className="ml-1.5 font-mono text-[9.5px] text-(--ink-muted)">{l.sku}</span>}
                  {l.slabs.length > 0 && <span className="text-(--ink-muted)"> · {l.slabs.length} placa{l.slabs.length === 1 ? "" : "s"}</span>}
                  {l.note && <p className="text-[10px] text-(--ink-muted)">{l.note}</p>}
                  {!hideSlabs && l.slabs.length > 0 && (
                    <table className="mt-1 w-full text-[9.5px] text-(--ink-muted)">
                      <thead><tr className={label}><td className="pr-2">Serie</td><td className="pr-2">Código</td><td className="pr-2">Bloque</td><td className="pr-2">Bundle</td>{l.slabs.some((s) => s.dims) && <td className="text-right">Medidas</td>}</tr></thead>
                      <tbody>
                        {l.slabs.map((s) => (
                          <tr key={s.serial}><td className="pr-2">{s.serial}</td><td className="pr-2">{s.barcode ?? ""}</td><td className="pr-2">{s.block ?? ""}</td><td className="pr-2">{s.bundle ?? ""}</td>{l.slabs.some((x) => x.dims) && <td className="text-right tabular-nums">{s.dims}</td>}</tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </td>
                <td className="py-1.5 pr-2 text-right tabular-nums">{l.qty}</td>
                {!hidePrice && <td className="py-1.5 pr-2 text-right tabular-nums">{l.price}</td>}
                {!hidePrice && <td className="py-1.5 pr-2 text-right tabular-nums">{l.disc}</td>}
                {!hideTotals && <td className="py-1.5 text-right tabular-nums">{l.total}</td>}
              </tr>
            ))}
          </tbody>
        </table>

        <div className="mt-3 grid grid-cols-[1.35fr_1fr] gap-4 break-inside-avoid">
          <div>
            {p.banks.length > 0 && (
              <>
                <p className={`${label} mb-1`}>Cuentas para pago en {p.currency}</p>
                <div className="grid grid-cols-2 gap-1.5">
                  {p.banks.map((b) => (
                    <div key={`${b.bank_name}-${b.account_number}`} className="rounded-md border border-(--border-card) px-2 py-1.5 text-[9.5px]">
                      <p className="text-[10px] font-semibold">{b.bank_name} · {b.currency_code}</p>
                      {b.account_number && <p>Cuenta: {b.account_number}</p>}
                      {b.clabe && <p>CLABE: {b.clabe}</p>}
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
          {!hideTotals && (
            <dl className="space-y-0.5">
              {p.totals.map((t, i) => (
                <div key={`${t.label}-${i}`}className={`flex justify-between gap-3 ${t.strong ? "mt-1 border-t border-(--ink) pt-1 text-[12px] font-bold" : ""} ${t.quiet ? "text-(--ink-muted)" : ""}`}>
                  <dt>{t.label}</dt><dd className="tabular-nums">{t.value}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>

        {p.notes && <p className="mt-3 whitespace-pre-line"><span className="text-(--ink-muted)">Notas:</span> {p.notes}</p>}

        {terms.length > 0 && (
          <section className="mt-3 border-t border-(--border-card) pt-2 text-[9.5px] text-(--ink-muted)">
            <p className={`${label} mb-1`}>Términos y condiciones</p>
            {terms.map((t, i) => <p key={i} className="mb-0.5">{t}</p>)}
          </section>
        )}

        {p.signature && (
          <div className="mt-8 grid grid-cols-2 gap-10 text-center text-[10px] break-inside-avoid">
            <div className="border-t border-(--ink) pt-1">{p.signature}</div>
            <div className="border-t border-(--ink) pt-1">Fecha</div>
          </div>
        )}
        <p className="mt-4 text-[9px] text-(--ink-muted)">Documento sin validez fiscal.</p>
      </article>
      <style>{`@page { size: letter; margin: 12mm; }`}</style>
    </>
  );
}

function Box({ title, name, lines }: { title: string; name: string; lines: string[] }) {
  return (
    <div className="rounded-md border border-(--border-card) px-2.5 py-2">
      <p className={label}>{title}</p>
      <p className="font-semibold">{name || "—"}</p>
      {lines.map((l, i) => <p key={i} className="whitespace-pre-line">{l}</p>)}
    </div>
  );
}
