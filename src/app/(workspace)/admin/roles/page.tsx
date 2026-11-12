import { redirect } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";

export const metadata = { title: "Roles y permisos" };

const ROLE_ORDER = ["direccion", "admin_sistema", "gerencia_ventas", "vendedor", "marketing", "operaciones", "compras", "almacen", "finanzas", "contador"];
const GROUPS: { title: string; test: (code: string) => boolean }[] = [
  { title: "Administración", test: (c) => c.startsWith("admin.") },
  { title: "CRM", test: (c) => c.startsWith("crm.") },
  { title: "Catálogos y productos", test: (c) => c.startsWith("erp.config") || c.startsWith("erp.catalog") },
  { title: "Inventario", test: (c) => c.startsWith("erp.inventory") || c.startsWith("erp.holds") },
  { title: "Ventas", test: (c) => c.startsWith("erp.orders") || c.startsWith("erp.discounts") || c.startsWith("erp.deliveries") },
  { title: "Compras e importación", test: (c) => c.startsWith("erp.purchasing") || c.startsWith("erp.landed_cost") },
  { title: "Finanzas", test: (c) => c.startsWith("finance.") },
];

/** Matriz de roles y permisos (solo lectura). Las personas se asignan a un rol en Usuarios y permisos. */
export default async function RolesPage() {
  const user = await getCurrentUser();
  if (!user.permissions.has("admin.users.read")) redirect("/");
  const supabase = await createClient();
  const [{ data: roles }, { data: perms }, { data: grants }, { data: members }] = await Promise.all([
    supabase.from("roles").select("id, code, name, description"),
    supabase.from("permissions").select("code, description").order("code"),
    supabase.from("role_permissions").select("role_id, permission_code"),
    supabase.from("user_roles").select("role_id"),
  ]);
  const ordered = [...(roles ?? [])].sort((a, b) => (ROLE_ORDER.indexOf(a.code) + 1 || 99) - (ROLE_ORDER.indexOf(b.code) + 1 || 99));
  const granted = new Set((grants ?? []).map((g) => `${g.role_id}|${g.permission_code}`));
  const count = (id: string) => (members ?? []).filter((m) => m.role_id === id).length;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Administración"
        title="Roles y permisos"
        description="Qué puede ver y hacer cada rol. Los permisos los aplica la base de datos: aunque alguien escriba la dirección de una página, no verá lo que su rol no permite."
      />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {ordered.map((r, i) => (
          <div key={r.id} className="maya-stagger rounded-2xl border border-(--border-card) bg-white p-4 shadow-(--shadow-card)" style={{ animationDelay: `${i * 30}ms` }}>
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-medium text-(--ink)">{r.name}</p>
              <span className="rounded-full bg-(--surface-subtle) px-2 py-0.5 text-[10px] tabular-nums text-(--ink-muted)" title="Personas con este rol">
                {count(r.id)} {count(r.id) === 1 ? "persona" : "personas"}
              </span>
            </div>
            <p className="mt-1 text-xs text-(--ink-muted)">{r.description || "—"}</p>
          </div>
        ))}
      </div>

      <section className="overflow-hidden rounded-(--radius-card) border border-(--border-card) bg-white shadow-(--shadow-card)">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[980px] text-left text-xs">
            <thead className="border-b border-(--border-card) bg-(--surface-canvas) text-[10px] font-medium uppercase tracking-wider text-(--ink-muted)">
              <tr>
                <th className="sticky left-0 z-[1] min-w-[300px] bg-(--surface-canvas) px-4 py-3">Permiso</th>
                {ordered.map((r) => (
                  <th key={r.id} className="px-2 py-3 text-center">
                    {r.name}
                  </th>
                ))}
              </tr>
            </thead>
            {GROUPS.map((g) => {
              const list = (perms ?? []).filter((p) => g.test(p.code));
              if (!list.length) return null;
              return (
                <tbody key={g.title} className="divide-y divide-(--border-card)">
                  <tr className="bg-white">
                    <td colSpan={ordered.length + 1} className="sticky left-0 px-4 pb-1.5 pt-4 text-[11px] font-medium uppercase tracking-wider text-(--ink)">
                      {g.title}
                    </td>
                  </tr>
                  {list.map((p) => (
                    <tr key={p.code} className="transition-colors hover:bg-(--surface-canvas)">
                      <td className="sticky left-0 z-[1] bg-white px-4 py-2">
                        <span className="block text-(--ink)">{p.description || p.code}</span>
                        <span className="block text-[10px] text-(--ink-muted)">{p.code}</span>
                      </td>
                      {ordered.map((r) => (
                        <td key={r.id} className="px-2 py-2 text-center">
                          {granted.has(`${r.id}|${p.code}`) ? (
                            <span className="inline-flex size-5 items-center justify-center rounded-full bg-(--maya-neutral-black) !text-white" aria-label="Sí">
                              <svg className="size-3" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden>
                                <path d="M5 10.5l3 3 7-7" strokeLinecap="round" strokeLinejoin="round" />
                              </svg>
                            </span>
                          ) : (
                            <span className="text-(--maya-cool-gray-1)" aria-label="No">·</span>
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              );
            })}
          </table>
        </div>
      </section>
    </div>
  );
}
