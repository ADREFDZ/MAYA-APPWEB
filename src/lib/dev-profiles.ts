/**
 * Selector de perfiles de prueba (solo desarrollo, solo en el servidor).
 *
 * - Nunca se activa en producción.
 * - Requiere DEV_PROFILE_SWITCHER=1 y DEV_DEMO_PASSWORD en .env.local (no se sube al repositorio).
 * - Solo cuentas de prueba @test.local; la cuenta real del administrador NO está aquí:
 *   para volver a ella se cierra sesión y se entra con su contraseña.
 * - Este módulo no debe importarse desde componentes cliente.
 */

export type DevProfileOption = { roleName: string; email: string };

export const DEMO_PROFILES: DevProfileOption[] = [
  { roleName: "Gerente", email: "gerente.demo@test.local" },
  { roleName: "Ventas", email: "ventas.demo@test.local" },
  { roleName: "Finanzas", email: "finanzas.demo@test.local" },
  { roleName: "Almacén", email: "almacen.demo@test.local" },
];

export function devSwitcherEnabled(): boolean {
  return (
    process.env.NODE_ENV !== "production" &&
    process.env.DEV_PROFILE_SWITCHER === "1" &&
    Boolean(process.env.DEV_DEMO_PASSWORD)
  );
}

export function isDemoEmail(email: string): boolean {
  const e = email.trim().toLowerCase();
  return DEMO_PROFILES.some((p) => p.email === e) && e.endsWith("@test.local");
}

/** Puede usar el selector: administrador del sistema o alguien que ya está en una cuenta de prueba. */
export function canUseDevSwitcher(user: { email: string; permissions: Set<string> }): boolean {
  return devSwitcherEnabled() && (user.permissions.has("admin.users.read") || isDemoEmail(user.email));
}
