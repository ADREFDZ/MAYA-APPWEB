import { Skeleton, SkeletonRows } from "@/components/ui";
import { getTr } from "@/lib/i18n/server";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";

export default async function Loading() {
  const tr = await getTr(ERP_PURCHASES);
  return (
    <div className="space-y-6" role="status" aria-label={tr("Cargando")}>
      <Skeleton className="h-3 w-32" />
      <Skeleton className="h-8 w-72" delay={60} />
      <Skeleton className="h-28 w-full rounded-2xl" delay={100} />
      <SkeletonRows rows={6} columns={8} />
    </div>
  );
}
