"use client";

/** Botón que no se imprime (el documento es de servidor). */
export function PrintButton() {
  return (
    <div className="mx-auto mb-4 flex max-w-[816px] justify-end print:hidden">
      <button type="button" onClick={() => window.print()} className="rounded-full bg-(--ink) px-4 py-2 text-sm font-medium text-white">Imprimir / Guardar PDF</button>
    </div>
  );
}
