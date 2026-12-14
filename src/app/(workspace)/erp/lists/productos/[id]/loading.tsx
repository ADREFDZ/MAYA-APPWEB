import { Skeleton, SkeletonRows } from "@/components/ui";
import { getTr } from "@/lib/i18n/server";
import { ERP_LISTS } from "@/lib/i18n/phrases/erp-lists";

export default function Loading() {
  return (
    <div className="space-y-5">
      <Skeleton className="h-8 w-64" />
      <div className="grid gap-5 lg:grid-cols-3">
        <Skeleton className="h-80 rounded-(--radius-card)" />
        <Skeleton className="h-80 rounded-(--radius-card)" />
        <Skeleton className="h-80 rounded-(--radius-card)" />
      </div>
      <SkeletonRows rows={8} />
    </div>
  );
}
