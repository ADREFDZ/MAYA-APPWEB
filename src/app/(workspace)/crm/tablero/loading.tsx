export default function Loading() {
  return (
    <div className="space-y-5" aria-busy="true" aria-label="Cargando tablero">
      <div className="h-9 w-48 animate-pulse rounded-lg bg-(--surface-subtle)" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="h-28 animate-pulse rounded-(--radius-card) bg-(--surface-subtle)" />
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="h-80 animate-pulse rounded-(--radius-card) bg-(--surface-subtle)" />
        <div className="h-80 animate-pulse rounded-(--radius-card) bg-(--surface-subtle)" />
      </div>
    </div>
  );
}
