import { Skeleton, SkeletonRows } from "@/components/ui";

export default function Loading() {
  return (
    <div className="space-y-6" role="status" aria-label="Cargando">
      <div className="space-y-2">
        <Skeleton className="h-3 w-24" />
        <Skeleton className="h-8 w-64" delay={60} />
      </div>
      <Skeleton className="h-10 w-full rounded-full" delay={100} />
      <SkeletonRows rows={8} columns={10} />
    </div>
  );
}
