import { describe, expect, it } from "vitest";
import { accountInputSchema, normalizePhone, normalizeRfc, RFC_REGEX } from "./accounts";

const base = {
  legal_name: "Cuenta de Prueba SA de CV",
  kind: "empresa" as const,
  preferred_currency: "MXN" as const,
  is_customer: true,
  is_supplier: false,
  is_specifier: false,
};

describe("RFC", () => {
  it("normaliza mayúsculas, guiones y espacios", () => {
    expect(normalizeRfc("abc-010101 ab1")).toBe("ABC010101AB1");
  });
  it("acepta persona moral, física y genéricos", () => {
    expect(RFC_REGEX.test("ABC010101AB1")).toBe(true);
    expect(RFC_REGEX.test("ABCD010101AB1")).toBe(true);
    expect(RFC_REGEX.test("XAXX010101000")).toBe(true);
  });
  it("rechaza formatos inválidos", () => {
    expect(accountInputSchema.safeParse({ ...base, rfc: "12345" }).success).toBe(false);
  });
});

describe("Teléfono", () => {
  it("asume México para 10 dígitos", () => {
    expect(normalizePhone("477 123 4567")).toBe("+524771234567");
  });
  it("respeta el prefijo internacional", () => {
    expect(normalizePhone("+1 (305) 555-0100")).toBe("+13055550100");
  });
  it("vacío queda vacío", () => {
    expect(normalizePhone("  ")).toBe("");
  });
});

describe("Cuenta", () => {
  it("acepta una cuenta mínima válida", () => {
    const r = accountInputSchema.safeParse(base);
    expect(r.success).toBe(true);
  });
  it("exige al menos un rol", () => {
    const r = accountInputSchema.safeParse({ ...base, is_customer: false });
    expect(r.success).toBe(false);
  });
  it("convierte campos vacíos en indefinidos", () => {
    const r = accountInputSchema.safeParse({ ...base, email: " ", rfc: "", phone_e164: "" });
    expect(r.success && r.data.email === undefined && r.data.rfc === undefined).toBe(true);
  });
});
