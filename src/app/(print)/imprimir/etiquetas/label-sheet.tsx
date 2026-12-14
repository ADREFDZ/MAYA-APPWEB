"use client";

import { useState } from "react";
import { BarcodeSvg } from "@/components/erp/barcode-svg";

/** `text`: la línea de la etiqueta como en SPS («1005 - 15 / (P102BD) / 325x200 / 6.50 SQM / MATERIAL (SKU)»). */
export type LabelData = { id: string; barcode: string; text: string };
type Format = "termica" | "carta";

/**
 * Etiqueta igual a la de SPS (plantilla «Sheet Barcode»): 4 × 1.8 in, código de barras Code 128 con el código MSI
 * de la placa y debajo el texto en negritas y centrado. Térmica: una por página para la Zebra ZT231 (USB).
 * Carta: 10 por hoja (2 × 5) para una impresora normal. Lo impreso siempre va en español.
 */
export function LabelSheet({ labels, initialFormat }: { labels: LabelData[]; initialFormat: Format }) {
  const [format, setFormat] = useState<Format>(initialFormat);
  return (
    <>
      <div className="mx-auto mb-4 flex max-w-[816px] items-center justify-between gap-2 print:hidden">
        <p className="text-sm text-(--ink-muted)">{labels.length} {labels.length === 1 ? "etiqueta" : "etiquetas"}</p>
        <div className="flex items-center gap-2">
          <select aria-label="Formato" value={format} onChange={(e) => setFormat(e.target.value as Format)} className="rounded-full border border-(--border-card) bg-white px-3 py-2 text-sm">
            <option value="termica">Etiqueta 4 × 1.8 in (Zebra)</option>
            <option value="carta">Hoja carta (10 por hoja)</option>
          </select>
          <button type="button" onClick={() => window.print()} className="rounded-full bg-(--ink) px-4 py-2 text-sm font-medium text-white">Imprimir</button>
        </div>
      </div>
      <div className={format === "carta" ? "mx-auto grid max-w-[816px] grid-cols-2 gap-x-[0.1in] gap-y-[0.2in] bg-white p-[0.3in] print:max-w-none print:p-0" : "mx-auto flex max-w-[4in] flex-col gap-4 print:max-w-none print:gap-0"}>
        {labels.map((l) => (
          <section
            key={l.id}
            className="flex h-[1.8in] w-[4in] break-inside-avoid flex-col items-center overflow-hidden border border-(--border-card) bg-white px-[0.06in] pt-[0.1in] text-black print:border-0"
            style={format === "termica" ? { breakAfter: "page" } : undefined}
          >
            <BarcodeSvg value={l.barcode} height={60} className="h-[0.78in] w-[1.85in] shrink-0" />
            {/* Negrita real (700) como SPS; el «font-bold» de la app está ajustado a 500. */}
            <p className="mt-[0.02in] text-center text-[20px] leading-[1.02]" style={{ fontWeight: 700, fontFamily: "Arial, Helvetica, sans-serif" }}>{l.text}</p>
          </section>
        ))}
      </div>
      <style>{format === "termica" ? "@page { size: 4in 1.8in; margin: 0; }" : "@page { size: letter; margin: 0.3in; }"}</style>
    </>
  );
}
