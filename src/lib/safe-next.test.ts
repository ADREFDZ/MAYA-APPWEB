import { describe, expect, it } from "vitest";
import { safeNext } from "./safe-next";

describe("safeNext", () => {
  it("acepta rutas propias", () => {
    expect(safeNext("/restablecer")).toBe("/restablecer");
    expect(safeNext("/crm/leads?vista=1")).toBe("/crm/leads?vista=1");
  });
  it("rechaza otros sitios y pantallas de acceso", () => {
    for (const v of ["https://x.com", "//x.com", "/\\x.com", "/login", "/verificar", "/auth/confirmar", "", null, undefined]) {
      expect(safeNext(v)).toBe("/");
    }
  });
});
