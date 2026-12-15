import { Skeleton, SkeletonRows } from "@/components/ui";
import { getTr } from "@/lib/i18n/server";
import { ERP_ACCOUNTING } from "@/lib/i18n/phrases/erp-accounting";

export default async function Loading() {
  const tr = await getTr(ERP_ACCOUNTING);
  return (
    <div className="space-y-6" role="status" aria-label={tr("Cargando")}>
      <Skeleton className="h-8 w-72" />
      <Skeleton className="h-4 w-96" delay={60} />
      <SkeletonRows rows={8} columns={5} />
    </div>
  );
}
