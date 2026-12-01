export default function Loading() {
  return (
    <div className="space-y-5" aria-busy="true" aria-label="Cargando agenda">
      <div className="h-9 w-40 animate-pulse rounded-lg bg-(--surface-subtle)" />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="h-24 animate-pulse rounded-(--radius-card) bg-(--surface-subtle)" />
        ))}
      </div>
      <div className="h-72 animate-pulse rounded-xl bg-(--surface-subtle)" />
    </div>
  );
}
