"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export function AdminBack() {
  const pathname = usePathname();
  if (pathname === "/admin") return null;
  return (
    <Link href="/admin" className="group mb-3 inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-xs font-medium text-(--ink-muted) hover:bg-(--surface-subtle) hover:text-(--ink)">
      <span className="transition-transform group-hover:-translate-x-0.5">←</span> Administración
    </Link>
  );
}
