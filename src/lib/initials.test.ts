import { describe, expect, it } from "vitest";
import { initials } from "./initials";

describe("initials", () => {
  it("nombre completo, nombre simple y correo", () => {
    expect(initials("Raquel Márquez", "x@y.com")).toBe("RM");
    expect(initials("Juan Carlos de la Peña", "x@y.com")).toBe("JP");
    expect(initials("Carolina", "carolina@gpomaya.com")).toBe("CA");
    expect(initials("", "d.villegas@gpomaya.com")).toBe("DV");
  });
});
