import { describe, expect, it } from "vitest";
import { routingContactFromFormData } from "./routing";

const ID = "8f0d3c1e-1d2b-4a55-9b7e-3c2f1a0b9d8e";

function fd(values: Record<string, string>) {
  const f = new FormData();
  for (const [k, v] of Object.entries(values)) f.set(k, v);
  return f;
}

describe("routingContactFromFormData", () => {
  it("normaliza 10 dígitos a +52", () => {
    const r = routingContactFromFormData(fd({ id: ID, contact_name: "Raquel", whatsapp: "477 123 4567", is_active: "on" }));
    expect(r.success && r.data.whatsapp_e164).toBe("+524771234567");
    expect(r.success && r.data.is_active).toBe(true);
  });
  it("WhatsApp vacío es válido (pendiente)", () => {
    const r = routingContactFromFormData(fd({ id: ID, contact_name: "Compras", whatsapp: "" }));
    expect(r.success).toBe(true);
    expect(r.success && r.data.whatsapp_e164).toBeUndefined();
    expect(r.success && r.data.is_active).toBe(false);
  });
  it("rechaza teléfono incompleto y nombre vacío", () => {
    const r = routingContactFromFormData(fd({ id: ID, contact_name: "", whatsapp: "123" }));
    expect(r.success).toBe(false);
    if (!r.success) {
      const e = r.error.flatten().fieldErrors;
      expect(e.contact_name).toBeDefined();
      expect(e.whatsapp_e164).toBeDefined();
    }
  });
});
