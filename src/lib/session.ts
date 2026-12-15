import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import type { MfaLevel } from "@/lib/mfa";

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
  /** Verificación en dos pasos: nivel de esta sesión y el que puede alcanzar (aal2 = tiene dispositivo). */
  mfa: MfaLevel;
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
type ProfileRow = { email: string | null; full_name: string | null; phone_e164: string | null; job_title: string | null; must_change_password: boolean | null; language?: string | null };
type SessionProfile = { userId: string; claims: Record<string, unknown>; profile: ProfileRow | null; language: string | null };

const PROFILE_COLUMNS = "email, full_name, phone_e164, job_title, must_change_password";

/**
 * Sesión y perfil de quien hace la petición, o `null` si no ha iniciado sesión. No redirige: lo usan también
 * el idioma (ADR-079) y la pantalla de inicio de sesión. `cache` hace que layout, página e idioma compartan
 * una sola lectura por petición.
 */
export const getSessionProfile = cache(async (): Promise<SessionProfile | null> => {
  const supabase = await createClient();
  const { data: claimsData } = await supabase.auth.getClaims();
  const claims = claimsData?.claims as Record<string, unknown> | undefined;
  const userId = typeof claims?.sub === "string" ? claims.sub : null;
  if (!userId || !claims) return null;
  const first = await supabase.from("profiles").select(`${PROFILE_COLUMNS}, language`).eq("id", userId).single<ProfileRow>();
  // Mientras no exista la columna del idioma (migración sin correr), se lee el perfil sin ella.
  const profile = first.error?.code === "42703" ? (await supabase.from("profiles").select(PROFILE_COLUMNS).eq("id", userId).single<ProfileRow>()).data : first.data;
  return { userId, claims, profile: profile ?? null, language: profile?.language ?? null };
});

export const getCurrentUser = cache(async (): Promise<CurrentUser> => {
  const session = await getSessionProfile();
  if (!session) redirect("/login");
  const { userId, claims, profile } = session;

  const supabase = await createClient();
  // Verificación en dos pasos: el nivel actual viene en el token ya validado; si aún no es aal2, la base dice
  // si la persona tiene dispositivo (sin leer la sesión de la cookie, que Supabase marca como no confiable).
  const current = typeof claims?.aal === "string" ? claims.aal : null;
  const [{ data: userRoles }, { data: nextLevel }] = await Promise.all([
    supabase.from("user_roles").select("roles(code, name, role_permissions(permission_code))").eq("user_id", userId),
    current === "aal2" ? Promise.resolve({ data: "aal2" as string | null }) : supabase.rpc("my_mfa_next_level"),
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
    mfa: { current, next: typeof nextLevel === "string" ? nextLevel : null },
  };
});
