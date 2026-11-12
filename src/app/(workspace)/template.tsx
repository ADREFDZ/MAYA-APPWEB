/** Cada página entra con un ligero ascenso al navegar (se vuelve a montar en cada ruta). */
export default function Template({ children }: { children: React.ReactNode }) {
  return <div className="maya-page-enter">{children}</div>;
}
