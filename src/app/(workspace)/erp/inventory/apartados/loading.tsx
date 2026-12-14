import { Skeleton, SkeletonRows } from "@/components/ui";
import { getTr } from "@/lib/i18n/server";
import { ERP_INVENTORY } from "@/lib/i18n/phrases/erp-inventory";

export default async function Loading() {
  const tr = await getTr(ERP_INVENTORY);
  return (
    <div className="space-y-6" role="status" aria-label={tr("Cargando")}>
      <div className="space-y-2">
        <Skeleton className="h-3 w-24" />
        <Skeleton className="h-8 w-64" delay={60} />
      </div>
      <Skeleton className="h-10 w-full rounded-full" delay={100} />
      <SkeletonRows rows={8} columns={7} />
    </div>
  );
}
