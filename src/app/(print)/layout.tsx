/** Documentos para imprimir o guardar como PDF (sin el menú de la app). */
export default function PrintLayout({ children }: { children: React.ReactNode }) {
  return <div className="min-h-screen bg-(--surface-subtle) py-6 print:bg-white print:py-0">{children}</div>;
}
