import { Skeleton, SkeletonRows } from "@/components/ui";

/** Mientras carga el tablero: esqueleto con la forma de la tabla (pulsa en ola). */
export default function Loading() {
  return (
    <div className="space-y-6">
      <div className="h-8 w-40 rounded-lg bg-(--surface-subtle)" />
      <div className="flex items-center gap-2 rounded-(--radius-card) border border-(--border-card) bg-white p-3 shadow-(--shadow-card)">
        <Skeleton className="h-10 flex-1 rounded-full" />
        <Skeleton className="h-10 w-44 rounded-full" delay={60} />
        <Skeleton className="h-10 w-36 rounded-full" delay={120} />
      </div>
      <div className="rounded-(--radius-card) border border-(--border-card) bg-white shadow-(--shadow-card)">
        <SkeletonRows rows={6} columns={5} />
      </div>
    </div>
  );
}
