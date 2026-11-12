import Link from "next/link";
import { redirect } from "next/navigation";
import { Alert, Badge, EmptyRow, PageHeader, Table, TD, TH, THead, TR } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";

export const metadata = { title: "Usuarios y permisos" };

export default async function UsuariosPage() {
  const user = await getCurrentUser();
  if (!user.permissions.has("admin.users.read")) redirect("/");

  const supabase = await createClient();
  const { data: users, error } = await supabase
    .from("profiles")
    .select("id, email, full_name, is_active, branches(name), user_roles(roles(name))")
    .order("full_name");

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Administración"
        title="Usuarios y permisos"
        description="Aquí se asignan roles y se activan o desactivan usuarios. Las cuentas de acceso se crean en Supabase (Authentication → Users → Add user)."
      />
      {error && <Alert tone="danger">No se pudieron cargar los usuarios: {error.message}</Alert>}
      <Table>
        <THead>
          <tr><TH>Nombre</TH><TH>Correo</TH><TH>Sucursal</TH><TH>Roles</TH><TH>Estado</TH></tr>
        </THead>
        <tbody>
          {(users ?? []).map((u) => {
            const roles = (u.user_roles as unknown as { roles: { name: string } | null }[]).flatMap((r) => (r.roles ? [r.roles.name] : []));
            const branch = u.branches as unknown as { name: string } | null;
            return (
              <TR key={u.id}>
                <TD>
                  <Link href={`/admin/usuarios/${u.id}`} className="hover:underline">{u.full_name || "Sin nombre"}</Link>
                </TD>
                <TD>{u.email}</TD>
                <TD>{branch?.name ?? "—"}</TD>
                <TD className="space-x-1">
                  {roles.length ? roles.map((r) => <Badge key={r}>{r}</Badge>) : <Badge tone="warning">Sin rol</Badge>}
                </TD>
                <TD>{u.is_active ? <Badge tone="ok">Activo</Badge> : <Badge tone="danger">Inactivo</Badge>}</TD>
              </TR>
            );
          })}
          {users?.length === 0 && <EmptyRow colSpan={5}>Sin usuarios.</EmptyRow>}
        </tbody>
      </Table>
    </div>
  );
}
