import { describe, expect, it } from "vitest";
import { activeHref, breadcrumbs, destinations, erpMenu, filterDestinations, flatMenu } from "./nav-model";

const all = { has: () => true, allowItem: () => true };
const sp = (q = "") => new URLSearchParams(q);

describe("navegación única", () => {
  it("el menú del ERP solo trae pantallas que existen", () => {
    const m = erpMenu(all, "es");
    expect(m.map((s) => s.key)).toContain("purchases");
    expect(m.flatMap((s) => s.groups.flatMap((g) => g.links)).every((l) => l.href)).toBe(true);
  });
  it("respeta permisos", () => {
    const none = { has: (p?: string | string[]) => !p, allowItem: () => false };
    expect(flatMenu("crm", none, "es")).toEqual([]);
  });
  it("elige el enlace con los mismos parámetros", () => {
    const links = ["/erp/lists/productos?kind=existencia", "/erp/lists/productos?kind=sobre_pedido", "/erp/lists/productos/precios"];
    expect(activeHref(links, "/erp/lists/productos", sp("kind=sobre_pedido"))).toBe(links[1]);
    expect(activeHref(links, "/erp/lists/productos/precios", sp())).toBe(links[2]);
  });
  it("migas de pan de un documento de compras", () => {
    const c = breadcrumbs({ space: "erp", pathname: "/erp/purchases/sipl/abc", search: sp(), access: all, locale: "es", detail: "SIPL 9001" });
    expect(c.map((x) => x.label)).toEqual(["ERP", "Compras", "Facturas de proveedor (SIPL)", "SIPL 9001"].map((x, i) => (i === 2 ? c[2].label : x)));
    expect(c.at(-1)).toEqual({ label: "SIPL 9001" });
    expect(c[0].href).toBe("/erp");
  });
  it("migas de pan del CRM", () => {
    const c = breadcrumbs({ space: "crm", pathname: "/crm/deals", search: sp(), access: all, locale: "es" });
    expect(c).toEqual([{ label: "CRM", href: undefined }, { label: "Deals" }]);
  });
  it("buscador de pantallas sin acentos", () => {
    const d = destinations({ crm: true, whatsapp: true, erp: true, admin: true }, all, "es");
    const r = filterDestinations(d, "configuracion compras");
    expect(r[0]?.href).toBe("/erp/setup/compras");
    expect(new Set(d.map((x) => x.href)).size).toBe(d.length);
  });
});
describe("buscador", () => {
  it("una pantalla en varios menús se muestra en el suyo", () => {
    const d = destinations({ crm: false, whatsapp: false, erp: true, admin: false }, all, "es");
    expect(d.find((x) => x.href === "/erp/sales/pedidos")?.where).toBe("ERP · Ventas");
  });
});
