import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export type CurrentUser = {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  jobTitle: string;
  /** Tiene la contraseña temporal (se le recomienda cambiarla; ya no bloquea la app). */
  mustChangePassword: boolean;
  roles: { code: string; name: string }[];
  permissions: Set<string>;
};

type RoleRow = { roles: { code: string; name: string; role_permissions: { permission_code: string }[] | null } | null };

/**
 * Usuario actual con roles y permisos. Los permisos solo sirven para mostrar u ocultar
 * opciones en pantalla: la autorización real la hace la base de datos con RLS.
 *
 * Rápido: la sesión se valida con `getClaims` (firma del token, sin ir al servidor de Auth cuando hay
 * llaves asimétricas) y perfil + roles + permisos llegan en UNA sola ronda en paralelo.
 * `cache` evita repetirlo entre el layout y la página de la misma petición.
 */
export const getCurrentUser = cache(async (): Promise<CurrentUser> => {
  const supabase = await createClient();
  const { data: claimsData } = await supabase.auth.getClaims();
  const claims = claimsData?.claims;
  const userId = typeof claims?.sub === "string" ? claims.sub : null;
  if (!userId) redirect("/login");

  const [{ data: profile }, { data: userRoles }] = await Promise.all([
    supabase.from("profiles").select("email, full_name, phone_e164, job_title, must_change_password").eq("id", userId).single(),
    supabase.from("user_roles").select("roles(code, name, role_permissions(permission_code))").eq("user_id", userId),
  ]);

  const roles = ((userRoles ?? []) as unknown as RoleRow[]).flatMap((r) => (r.roles ? [r.roles] : []));
  return {
    id: userId,
    email: profile?.email ?? (typeof claims?.email === "string" ? claims.email : ""),
    fullName: profile?.full_name ?? "",
    phone: profile?.phone_e164 ?? null,
    jobTitle: profile?.job_title ?? "",
    mustChangePassword: profile?.must_change_password ?? false,
    roles: roles.map((r) => ({ code: r.code, name: r.name })),
    permissions: new Set(roles.flatMap((r) => (r.role_permissions ?? []).map((p) => p.permission_code))),
  };
});
