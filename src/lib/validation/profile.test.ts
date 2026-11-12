import { describe, expect, it } from "vitest";
import { passwordFromFormData, profileFromFormData } from "./profile";

function fd(values: Record<string, string>) {
  const f = new FormData();
  for (const [k, v] of Object.entries(values)) f.set(k, v);
  return f;
}

describe("profileFromFormData", () => {
  it("normaliza el teléfono y acepta vacío", () => {
    const r = profileFromFormData(fd({ full_name: " Raquel Márquez ", phone: "477 123 4567" }));
    expect(r.success && r.data).toEqual({ full_name: "Raquel Márquez", phone_e164: "+524771234567" });
    const r2 = profileFromFormData(fd({ full_name: "Raquel", phone: "" }));
    expect(r2.success && r2.data.phone_e164).toBeUndefined();
  });
  it("rechaza nombre vacío", () => {
    expect(profileFromFormData(fd({ full_name: "", phone: "" })).success).toBe(false);
  });
});

describe("passwordFromFormData", () => {
  const email = "rmarquez@gpomaya.com";
  it("acepta una contraseña segura", () => {
    expect(passwordFromFormData(fd({ current: "Temporal123", next: "PiedraNatural2026", confirm: "PiedraNatural2026" }), email).success).toBe(true);
  });
  it("rechaza contraseñas débiles, repetidas o con el correo", () => {
    expect(passwordFromFormData(fd({ current: "x", next: "corta1", confirm: "corta1" }), email).success).toBe(false);
    expect(passwordFromFormData(fd({ current: "Temporal123", next: "Temporal123", confirm: "Temporal123" }), email).success).toBe(false);
    expect(passwordFromFormData(fd({ current: "x", next: "Rmarquez2026!", confirm: "Rmarquez2026!" }), email).success).toBe(false);
    expect(passwordFromFormData(fd({ current: "x", next: "PiedraNatural2026", confirm: "Otra2026Natural" }), email).success).toBe(false);
  });
});
