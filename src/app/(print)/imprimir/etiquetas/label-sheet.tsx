"use client";

import { useState } from "react";
import { BarcodeSvg } from "@/components/erp/barcode-svg";

export type LabelData = { id: string; type: string; name: string; sku: string; serial: string; barcode: string; block: string | null; bundle: string | null; dims: string | null; qty: string | null; extra: string };
type Format = "termica" | "carta";

/** Térmica: una etiqueta de 4 × 2 in por hoja (impresora de etiquetas). Carta: 10 por hoja (2 × 5). */
export function LabelSheet({ labels, initialFormat }: { labels: LabelData[]; initialFormat: Format }) {
  const [format, setFormat] = useState<Format>(initialFormat);
  return (
    <>
      <div className="mx-auto mb-4 flex max-w-[816px] items-center justify-between gap-2 print:hidden">
        <p className="text-sm text-(--ink-muted)">{labels.length} {labels.length === 1 ? "etiqueta" : "etiquetas"}</p>
        <div className="flex items-center gap-2">
          <select aria-label="Formato" value={format} onChange={(e) => setFormat(e.target.value as Format)} className="rounded-full border border-(--border-card) bg-white px-3 py-2 text-sm">
            <option value="termica">Etiqueta 4 × 2 in (impresora de etiquetas)</option>
            <option value="carta">Hoja carta (10 por hoja)</option>
          </select>
          <button type="button" onClick={() => window.print()} className="rounded-full bg-(--ink) px-4 py-2 text-sm font-medium text-white">Imprimir</button>
        </div>
      </div>
      <div className={format === "carta" ? "mx-auto grid max-w-[816px] grid-cols-2 gap-[0.2in] bg-white p-[0.4in] print:max-w-none print:p-0" : "mx-auto flex max-w-[4in] flex-col gap-4 print:max-w-none print:gap-0"}>
        {labels.map((l) => (
          <section
            key={l.id}
            className="flex h-[2in] w-[4in] break-inside-avoid flex-col justify-between overflow-hidden border border-(--border-card) bg-white p-[0.12in] text-black print:border-0"
            style={format === "termica" ? { breakAfter: "page" } : undefined}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[9px] font-semibold uppercase tracking-wide">{l.type}</p>
                <p className="truncate text-[14px] font-bold leading-tight">{l.name}</p>
                <p className="font-mono text-[9px]">{l.sku}{l.extra ? ` · ${l.extra}` : ""}</p>
              </div>
              <div className="shrink-0 text-right">
                <p className="text-[8px] uppercase">Serie</p>
                <p className="font-mono text-[15px] font-bold leading-none">{l.serial}</p>
              </div>
            </div>
            <div>
              <BarcodeSvg value={l.barcode} height={40} className="h-[0.55in] w-full" />
              <p className="text-center font-mono text-[10px] tracking-widest">{l.barcode}</p>
            </div>
            <div className="flex items-end justify-between text-[10px]">
              <span>{[l.block && `Bloque ${l.block}`, l.bundle && `Bundle ${l.bundle}`].filter(Boolean).join(" · ")}</span>
              <span className="font-semibold">{[l.dims, l.qty].filter(Boolean).join(" = ")}</span>
            </div>
          </section>
        ))}
      </div>
      <style>{format === "termica" ? "@page { size: 4in 2in; margin: 0; }" : "@page { size: letter; margin: 0.4in; }"}</style>
    </>
  );
}
