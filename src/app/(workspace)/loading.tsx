import { Skeleton } from "@/components/ui";

/** Respuesta inmediata al navegar: el esqueleto aparece al instante mientras llegan los datos. */
export default function Loading() {
  return (
    <div className="space-y-6" role="status" aria-label="Cargando">
      <div className="space-y-2">
        <Skeleton className="h-3 w-24" />
        <Skeleton className="h-8 w-56" delay={60} />
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-32 rounded-(--radius-card)" delay={i * 70} />
        ))}
      </div>
      <Skeleton className="h-64 rounded-(--radius-card)" delay={200} />
    </div>
  );
}
