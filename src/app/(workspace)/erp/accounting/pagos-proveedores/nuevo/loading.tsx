import { Skeleton, SkeletonRows } from "@/components/ui";

export default function Loading() {
  return (
    <div className="space-y-5">
      <Skeleton className="h-8 w-64" />
      <SkeletonRows rows={8} />
    </div>
  );
}
