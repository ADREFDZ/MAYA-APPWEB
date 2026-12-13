import { Skeleton, SkeletonRows } from "@/components/ui";

/** Mientras carga la Bandeja: lista de chats y conversación. */
export default function Loading() {
  return (
    <div className="grid h-[calc(100dvh-9rem)] min-h-[520px] gap-4 lg:grid-cols-[320px_1fr] xl:grid-cols-[320px_1fr_280px]">
      <div className="rounded-(--radius-card) border border-(--border-card) bg-white p-4">
        <Skeleton className="mb-4 h-10 w-full rounded-full" />
        <SkeletonRows rows={6} columns={1} />
      </div>
      <div className="hidden rounded-(--radius-card) border border-(--border-card) bg-white p-4 lg:block">
        <Skeleton className="h-12 w-1/2 rounded-full" />
      </div>
      <div className="hidden rounded-(--radius-card) border border-(--border-card) bg-white p-4 xl:block">
        <SkeletonRows rows={4} columns={1} />
      </div>
    </div>
  );
}
