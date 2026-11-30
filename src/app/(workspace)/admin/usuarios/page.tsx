import { redirect } from "next/navigation";
import { Alert, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { UsersView, type UserRow } from "./users-view";

export const metadata = { title: "Usuarios" };

/**
 * Usuarios (User Admin / Company Resources de SPS): filtros a la izquierda, resumen arriba y la tabla con nombre,
 * correo, último acceso, rol, ubicación y estado. La misma pantalla se abre en Administración y en el ERP → Configuración.
 */
export default async function UsuariosPage() {
  const user = await getCurrentUser();
  if (!user.permissions.has("admin.users.read")) redirect("/");

  const supabase = await createClient();
  const [users, logins, branches, roles] = await Promise.all([
    supabase.from("profiles").select("id, email, full_name, job_title, is_active, branch_id, branches(name, code), user_roles(roles(code, name))").order("full_name"),
    supabase.rpc("admin_user_last_sign_in"),
    supabase.from("branches").select("id, code, name").order("code"),
    supabase.from("roles").select("code, name").order("name"),
  ]);
  const last = new Map(((logins.data ?? []) as { id: string; last_sign_in_at: string | null }[]).map((l) => [l.id, l.last_sign_in_at]));
  const rows: UserRow[] = ((users.data ?? []) as unknown as {
    id: string; email: string; full_name: string | null; job_title: string | null; is_active: boolean; branch_id: string | null;
    branches: { name: string; code: string } | null; user_roles: { roles: { code: string; name: string } | null }[];
  }[]).map((u) => ({
    id: u.id,
    email: u.email,
    name: u.full_name || "Sin nombre",
    jobTitle: u.job_title,
    active: u.is_active,
    branchId: u.branch_id,
    branch: u.branches ? u.branches.code : null,
    roles: u.user_roles.flatMap((r) => (r.roles ? [r.roles] : [])),
    lastSignIn: last.get(u.id) ?? null,
  }));

  return (
    <div className="space-y-6">
      <PageHeader title="Usuarios" />
      {users.error && <Alert tone="danger">No se pudieron cargar los usuarios: {users.error.message}</Alert>}
      <UsersView
        rows={rows}
        branches={(branches.data ?? []) as { id: string; code: string; name: string }[]}
        roles={(roles.data ?? []) as { code: string; name: string }[]}
      />
    </div>
  );
}
