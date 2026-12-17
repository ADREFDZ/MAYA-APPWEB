import { describe, expect, it } from "vitest";
import { ERP_MAP, mapLink } from "./erp-menu";

const all = () => true;

describe("mapa del Inicio del ERP", () => {
  it("cada pantalla del mapa existe en el menú", () => {
    const items = [...ERP_MAP.catalogos, ...ERP_MAP.compras, ...ERP_MAP.inventario, ...ERP_MAP.ventas, ...ERP_MAP.finanzas.flat(), ...ERP_MAP.reportes];
    expect(() => items.forEach((i) => mapLink(i, all, "es"))).not.toThrow();
  });
  it("sin permiso o sin pantalla, va en gris (sin enlace)", () => {
    expect(mapLink("/erp/sales/pedidos", () => false, "es")).toEqual({ label: "Pedidos de venta" });
    expect(mapLink({ es: "Facturas", en: "Invoices" }, all, "en")).toEqual({ label: "Invoices" });
    expect(mapLink("/erp/sales/pedidos", all, "es").href).toBe("/erp/sales/pedidos");
  });
});
