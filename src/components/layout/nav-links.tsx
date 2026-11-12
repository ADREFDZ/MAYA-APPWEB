"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/components/ui";
import type { NavItem, Space } from "@/config/navigation";
import { Icon } from "./icons";

/** Menú del espacio (CRM o ERP): sus páginas con ícono; las que aún no existen aparecen como «Próximo». */
export function SpaceSidebar({ space, allowItem, onCollapse }: { space: Space; allowItem: (i: NavItem) => boolean; onCollapse: () => void }) {
  const pathname = usePathname();
  const items = space.items.filter(allowItem);
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between gap-2 px-4 pb-2 pt-4">
        <div className="min-w-0">
          <p className="text-[10px] font-medium uppercase tracking-wider text-(--ink-muted)">Espacio de trabajo</p>
          <p className="truncate text-sm font-medium text-(--ink)">{space.title}</p>
        </div>
        <button
          type="button"
          onClick={onCollapse}
          aria-label="Ocultar menú"
          title="Ocultar menú"
          className="flex size-7 shrink-0 items-center justify-center rounded-full text-(--ink-muted) transition-colors hover:bg-(--surface-subtle) hover:text-(--ink)"
        >
          <Icon name="collapse" className="size-3.5" />
        </button>
      </div>
      <nav aria-label={space.title} className="flex-1 space-y-0.5 overflow-y-auto px-2 py-2">
        {items.map((item) => {
          const active = item.href === "/erp" ? pathname === "/erp" : pathname.startsWith(item.href);
          if (!item.ready) {
            return (
              <div key={item.href} className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] text-(--ink-muted)/60">
                <Icon name={item.icon ?? "leads"} className="size-4" />
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
                <span className="rounded-full bg-(--surface-subtle) px-2 py-0.5 text-[9px] font-medium text-(--ink-muted)">{item.phase ? `Fase ${item.phase}` : "Próximo"}</span>
              </div>
            );
          }
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "relative flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] font-medium transition-colors",
                active ? "bg-(--surface-subtle) text-(--ink)" : "text-(--ink-muted) hover:bg-(--surface-canvas) hover:text-(--ink)",
              )}
            >
              {active && <span className="absolute inset-y-2 left-0 w-[3px] rounded-full bg-(--maya-neutral-black)" style={{ animation: "maya-grow-y 220ms ease-out" }} aria-hidden />}
              <Icon name={item.icon ?? "leads"} className="size-4" />
              <span className="truncate">{item.label}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
