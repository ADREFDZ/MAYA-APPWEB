import Link from "next/link";
import { PageHeader } from "@/components/ui";
import { Icon } from "@/components/layout/icons";
import { SPACES, spaceAccess } from "@/config/navigation";
import { getCurrentUser } from "@/lib/session";

export const metadata = { title: "ERP" };

const PHASE_NAME: Record<number, string> = {
  1: "Catálogo e inventario",
  2: "Ventas",
  3: "Compras e importación",
  4: "Facturación, cobros y pagos",
  5: "Reportes y contabilidad",
};

/** Resumen del ERP: los módulos que verá cada rol y en qué fase llegan. */
export default async function ErpHome() {
  const user = await getCurrentUser();
  const access = spaceAccess(user.permissions);
  const items = (SPACES.find((s) => s.key === "erp")?.items ?? []).filter((i) => i.href !== "/erp" && access.allowItem(i));
  const phases = Array.from(new Set(items.map((i) => i.phase ?? 0))).sort();
  const seesProgress = access.has(["erp.config.manage", "admin.config.manage"]);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="ERP · Operación"
        title="ERP de MAYA"
        description="Reemplazará a Stone Profit por fases. Mientras tanto SPS sigue siendo el sistema oficial; aquí verás cada módulo conforme quede listo."
        actions={
          seesProgress ? (
            <Link href="/admin/erp" className="inline-flex h-9 items-center gap-1.5 rounded-full bg-(--maya-neutral-black) px-4 text-xs font-medium !text-white hover:opacity-90">
              <Icon name="progress" className="size-4" /> Ver avance
            </Link>
          ) : null
        }
      />
      <div className="space-y-5">
        {phases.map((p, pi) => (
          <section key={p} className="maya-stagger" style={{ animationDelay: `${pi * 60}ms` }}>
            <h2 className="mb-2 text-xs font-medium uppercase tracking-wider text-(--ink-muted)">
              Fase {p} · {PHASE_NAME[p] ?? ""}
            </h2>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {items
                .filter((i) => (i.phase ?? 0) === p)
                .map((i) => {
                  const body = (
                    <>
                      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-(--surface-subtle) text-(--ink-muted)">
                        <Icon name={i.icon ?? "erp"} className="size-5" />
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-(--ink)">{i.label}</p>
                        <p className="text-[11px] text-(--ink-muted)">{i.ready ? "En pruebas · abrir" : "Próximamente"}</p>
                      </div>
                    </>
                  );
                  const cls = "flex items-center gap-3 rounded-2xl border border-(--border-card) bg-white p-4 shadow-(--shadow-card)";
                  return i.ready ? (
                    <Link key={i.href} href={i.href} className={`${cls} transition-colors hover:bg-(--surface-subtle)/40`}>{body}</Link>
                  ) : (
                    <div key={i.href} className={cls}>{body}</div>
                  );
                })}
            </div>
          </section>
        ))}
        {items.length === 0 && <p className="text-sm text-(--ink-muted)">Tu rol aún no tiene módulos del ERP asignados.</p>}
      </div>
    </div>
  );
}
