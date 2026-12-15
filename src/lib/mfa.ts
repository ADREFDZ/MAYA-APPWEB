/**
 * Verificación en dos pasos (app de códigos, TOTP). Reglas compartidas por la app y la base (private.mfa_ok):
 *  - Quien ya la activó debe escribir su código al entrar (sesión aal2).
 *  - Es obligatoria para todos en cuanto dejan la contraseña temporal.
 *  - Las cuentas de prueba (@test.local) quedan fuera.
 */
export type MfaLevel = { current: string | null; next: string | null };

export const isTestAccount = (email: string) => email.trim().toLowerCase().endsWith("@test.local");

/** ¿Debe activarla ya? (todavía no tiene dispositivo y ya cambió la contraseña temporal). */
export function mustEnrollMfa(u: { email: string; mustChangePassword: boolean; mfa: MfaLevel }): boolean {
  return u.mfa.next !== "aal2" && !u.mustChangePassword && !isTestAccount(u.email);
}

/** ¿Tiene dispositivo pero esta sesión aún no escribió el código? */
export const needsMfaCode = (mfa: MfaLevel) => mfa.next === "aal2" && mfa.current !== "aal2";
