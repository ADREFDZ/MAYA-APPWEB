import { describe, expect, it } from "vitest";
import { absoluteLink, eventOf, renderEmail } from "./template";

describe("correo de aviso", () => {
  it("escapa el contenido y arma la liga", () => {
    const r = renderEmail({ name: "Carolina Pérez", title: "Nueva solicitud <b>", body: "Proveedor X\nTel. +52 477", href: "http://localhost:3000/erp?x=1&y=2" });
    expect(r.html).toContain("Hola, Carolina");
    expect(r.html).toContain("Nueva solicitud &lt;b&gt;");
    expect(r.html).toContain("x=1&amp;y=2");
    expect(r.text).toContain("Abrir en MAYA: http://localhost:3000/erp?x=1&y=2");
  });
  it("solo ligas internas", () => {
    expect(absoluteLink("https://app.gpomaya.com/", "/crm/deals?deal=1")).toBe("https://app.gpomaya.com/crm/deals?deal=1");
    expect(absoluteLink("https://app.gpomaya.com", "https://malo.com")).toBeNull();
    expect(absoluteLink("https://app.gpomaya.com", "//malo.com")).toBeNull();
    expect(absoluteLink("https://app.gpomaya.com", null)).toBeNull();
  });
  it("reconoce el pedido cancelado", () => {
    expect(eventOf({ kind: "crm_alerta", title: "Pedido 9009 cancelado" })).toBe("pedido_cancelado");
    expect(eventOf({ kind: "crm_alerta", title: "Lead sin primer contacto" })).toBe("crm_alerta");
    expect(eventOf({ kind: "solicitud_area", title: "Nueva solicitud" })).toBe("solicitud_area");
  });
});
