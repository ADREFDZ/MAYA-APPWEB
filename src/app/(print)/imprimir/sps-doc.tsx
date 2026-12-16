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
  /** Idioma de las etiquetas fijas (la OC a un proveedor extranjero sale en inglés). */
  lang?: "es" | "en";
  /** Títulos de las cajas (cotización y pedido: Facturar a / Enviar a; OC: Proveedor / Enviar a). */
  leftTitle?: string;
  rightTitle?: string;
  hideDiscount?: boolean;
  /** Prohíbe mostrar precios (quien no ve costos de compra). */
  noPrices?: boolean;
  /** Marca de agua de estado (BORRADOR, POR AUTORIZAR, CANCELADA). */
  watermark?: string | null;
  /** Enlaces para cambiar el idioma de este documento. */
  langLinks?: { es: string; en: string } | null;
};

const L = {
  es: { bill: "Facturar a", ship: "Enviar a", mat: "Material / concepto", qty: "Cantidad", price: "Precio", disc: "Desc.", amount: "Importe", slab: "placa", slabs: "placas",
    serial: "Serie", code: "Código", block: "Bloque", bundle: "Bundle", dims: "Medidas", pay: "Cuentas para pago en", account: "Cuenta", notes: "Notas:", terms: "Términos y condiciones",
    date: "Fecha", fiscal: "Documento sin validez fiscal.", copy: "Copia" },
  en: { bill: "Bill to", ship: "Ship to", mat: "Material / item", qty: "Quantity", price: "Unit price", disc: "Disc.", amount: "Amount", slab: "slab", slabs: "slabs",
    serial: "Serial", code: "Code", block: "Block", bundle: "Bundle", dims: "Size", pay: "Payment accounts in", account: "Account", notes: "Notes:", terms: "Terms and conditions",
    date: "Date", fiscal: "Not a tax document.", copy: "Copy" },
};

const label = "text-[9px] uppercase tracking-[0.06em] text-(--ink-muted)";

export function SpsDoc(p: SpsDocProps) {
  const t = L[p.lang ?? "es"];
  const [hideSlabs, setHideSlabs] = useState(false);
  const [hidePriceSel, setHidePrice] = useState(false);
  const [hideTotalsSel, setHideTotals] = useState(false);
  const hidePrice = hidePriceSel || !!p.noPrices;
  const hideTotals = hideTotalsSel || !!p.noPrices;
  const hasSlabs = p.lines.some((l) => l.slabs.length > 0);
  const [copy, setCopy] = useState(false);
  const terms = (p.terms ?? "").split(/\r?\n/).map((t) => t.trim()).filter(Boolean);
  const check = (v: boolean, set: (b: boolean) => void, text: string) => (
    <label className="flex items-center gap-1.5"><input type="checkbox" checked={v} onChange={(e) => set(e.target.checked)} />{text}</label>
  );
  return (
    <>
      <div className="mx-auto mb-4 flex max-w-[816px] flex-wrap items-center gap-4 text-xs text-(--ink-muted) print:hidden">
        {hasSlabs && check(hideSlabs, setHideSlabs, "Ocultar placas")}
        {!p.noPrices && check(hidePriceSel, setHidePrice, "Ocultar precio unitario")}
        {!p.noPrices && check(hideTotalsSel, setHideTotals, "Ocultar totales")}
        {check(copy, setCopy, "Copia")}
        {p.langLinks && (
          <span className="flex items-center gap-1 rounded-full bg-white p-0.5">
            <a href={p.langLinks.es} className={`rounded-full px-2.5 py-1 ${p.lang !== "en" ? "bg-(--ink) text-white" : ""}`}>Español</a>
            <a href={p.langLinks.en} className={`rounded-full px-2.5 py-1 ${p.lang === "en" ? "bg-(--ink) text-white" : ""}`}>English</a>
          </span>
        )}
        <button type="button" onClick={() => window.print()} className="ml-auto rounded-full bg-(--ink) px-4 py-2 text-sm font-medium text-white">Imprimir / Guardar PDF</button>
      </div>
      <article className="relative mx-auto max-w-[816px] bg-white p-10 text-[11px] leading-snug text-(--ink) shadow-sm print:max-w-none print:p-0 print:shadow-none">
        {copy && <p className="absolute right-10 top-3 text-[10px] font-semibold uppercase tracking-widest text-(--ink-muted) print:right-0 print:top-0">{t.copy}</p>}
        {p.watermark && (
          <p aria-hidden className="pointer-events-none absolute inset-x-0 top-1/3 z-10 -rotate-12 text-center text-[64px] font-bold uppercase tracking-widest text-(--ink)/[0.07]">{p.watermark}</p>
        )}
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
          <Box title={p.leftTitle ?? t.bill} name={p.billTo.name} lines={p.billTo.lines} />
          <Box title={p.rightTitle ?? t.ship} name={p.shipTo.name} lines={p.shipTo.lines} />
        </div>

        <div className="mt-3 grid rounded-md border border-(--border-card)" style={{ gridTemplateColumns: `repeat(${p.strip.length}, minmax(0, 1fr))` }}>
          {p.strip.map(([k, v], i) => (
            <div key={k} className={`px-2 py-1.5 ${i ? "border-l border-(--border-card)" : ""}`}>
              <p className={label}>{k}</p>
              <p className="line-clamp-2 break-words">{v || "—"}</p>
            </div>
          ))}
        </div>

        <table className="mt-3 w-full border-collapse">
          <thead>
            <tr className="border-b border-(--ink)">
              <th className={`${label} py-1.5 pr-2 text-left font-semibold`}>{t.mat}</th>
              <th className={`${label} py-1.5 pr-2 text-right font-semibold`}>{t.qty}</th>
              {!hidePrice && <th className={`${label} py-1.5 pr-2 text-right font-semibold`}>{t.price}</th>}
              {!hidePrice && !p.hideDiscount && <th className={`${label} py-1.5 pr-2 text-right font-semibold`}>{t.disc}</th>}
              {!hideTotals && <th className={`${label} py-1.5 text-right font-semibold`}>{t.amount}</th>}
            </tr>
          </thead>
          <tbody>
            {p.lines.map((l, i) => (
              <tr key={i} className="break-inside-avoid border-b border-(--border-card) align-top">
                <td className="py-1.5 pr-2">
                  <span className="text-[11.5px] font-semibold">{l.name}</span>
                  {l.sku && <span className="ml-1.5 font-mono text-[9.5px] text-(--ink-muted)">{l.sku}</span>}
                  {l.slabs.length > 0 && <span className="text-(--ink-muted)"> · {l.slabs.length} {l.slabs.length === 1 ? t.slab : t.slabs}</span>}
                  {l.note && <p className="text-[10px] text-(--ink-muted)">{l.note}</p>}
                  {!hideSlabs && l.slabs.length > 0 && (
                    <table className="mt-1 w-full text-[9.5px] text-(--ink-muted)">
                      <thead><tr className={label}><td className="pr-2">{t.serial}</td><td className="pr-2">{t.code}</td><td className="pr-2">{t.block}</td><td className="pr-2">{t.bundle}</td>{l.slabs.some((s) => s.dims) && <td className="text-right">{t.dims}</td>}</tr></thead>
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
                {!hidePrice && !p.hideDiscount && <td className="py-1.5 pr-2 text-right tabular-nums">{l.disc}</td>}
                {!hideTotals && <td className="py-1.5 text-right tabular-nums">{l.total}</td>}
              </tr>
            ))}
          </tbody>
        </table>

        <div className="mt-3 grid grid-cols-[1.35fr_1fr] gap-4 break-inside-avoid">
          <div>
            {p.banks.length > 0 && (
              <>
                <p className={`${label} mb-1`}>{t.pay} {p.currency}</p>
                <div className="grid grid-cols-2 gap-1.5">
                  {p.banks.map((b) => (
                    <div key={`${b.bank_name}-${b.account_number}`} className="rounded-md border border-(--border-card) px-2 py-1.5 text-[9.5px]">
                      <p className="text-[10px] font-semibold">{b.bank_name} · {b.currency_code}</p>
                      {b.account_number && <p>{t.account}: {b.account_number}</p>}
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

        {p.notes && <p className="mt-3 whitespace-pre-line"><span className="text-(--ink-muted)">{t.notes}</span> {p.notes}</p>}

        {terms.length > 0 && (
          <section className="mt-3 border-t border-(--border-card) pt-2 text-[9.5px] text-(--ink-muted)">
            <p className={`${label} mb-1`}>{t.terms}</p>
            {terms.map((t, i) => <p key={i} className="mb-0.5">{t}</p>)}
          </section>
        )}

        {p.signature && (
          <div className="mt-8 grid grid-cols-2 gap-10 text-center text-[10px] break-inside-avoid">
            <div className="border-t border-(--ink) pt-1">{p.signature}</div>
            <div className="border-t border-(--ink) pt-1">{t.date}</div>
          </div>
        )}
        <p className="mt-4 text-[9px] text-(--ink-muted)">{t.fiscal}</p>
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
