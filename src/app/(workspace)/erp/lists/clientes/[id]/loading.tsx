import { Skeleton, SkeletonRows } from "@/components/ui";
import { getTr } from "@/lib/i18n/server";
import { ERP_LISTS } from "@/lib/i18n/phrases/erp-lists";

export default async function Loading() {
  const tr = await getTr(ERP_LISTS);
  return (
    <div className="space-y-6" role="status" aria-label={tr("Cargando")}>
      <Skeleton className="h-8 w-72" />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-20" delay={40 * i} />)}
      </div>
      <Skeleton className="h-40 w-full" delay={120} />
      <SkeletonRows rows={5} columns={7} />
    </div>
  );
}
