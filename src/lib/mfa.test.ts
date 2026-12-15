import { describe, expect, it } from "vitest";
import { mustEnrollMfa, needsMfaCode } from "./mfa";

describe("verificación en dos pasos", () => {
  const base = { email: "ana@gpomaya.com", mustChangePassword: false, mfa: { current: "aal1", next: "aal1" } };
  it("pide activarla al dejar la contraseña temporal", () => {
    expect(mustEnrollMfa(base)).toBe(true);
    expect(mustEnrollMfa({ ...base, mustChangePassword: true })).toBe(false);
    expect(mustEnrollMfa({ ...base, email: "ventas.demo@test.local" })).toBe(false);
    expect(mustEnrollMfa({ ...base, mfa: { current: "aal1", next: "aal2" } })).toBe(false);
  });
  it("pide el código si ya la tiene y la sesión no lo ha escrito", () => {
    expect(needsMfaCode({ current: "aal1", next: "aal2" })).toBe(true);
    expect(needsMfaCode({ current: "aal2", next: "aal2" })).toBe(false);
    expect(needsMfaCode({ current: "aal1", next: "aal1" })).toBe(false);
  });
});
