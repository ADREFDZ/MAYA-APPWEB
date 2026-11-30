import { describe, expect, it } from "vitest";
import { parseSpsMoney, parseSpsPriceList } from "./sps-pricelist";

const html = `<html><body><table><tr><td>x</td></tr></table><table>
<tr><th>Name</th><th>SKU</th><th>Category</th><th>Retail</th></tr>
<tr><td>Amber Brown Honed</td><td>011060010501010</td><td>Natural Stone</td><td>Mx$0.0000</td></tr>
<tr><td>ARABESCATO GRIGIO HONED<br>AKA: ARABESCATO GRIGIO HONED IT</td><td>011010110501002</td><td>Natural Stone</td><td>Mx$4,756.1600</td></tr>
<tr><td>Beige &amp; Sink</td><td>011060010504</td><td></td><td>Mx$29,793.5200</td></tr>
</table></body></html>`;

describe("lista de precios de SPS", () => {
  it("lee SKU y precio Retail, sin los de 0", () => {
    const r = parseSpsPriceList(html);
    expect(r.total).toBe(3);
    expect(r.rows).toEqual([
      { sku: "011010110501002", name: "ARABESCATO GRIGIO HONED AKA: ARABESCATO GRIGIO HONED IT", price: 4756.16 },
      { sku: "011060010504", name: "Beige & Sink", price: 29793.52 },
    ]);
  });
  it("avisa si no es el archivo correcto", () => {
    expect(parseSpsPriceList("<table><tr><td>a</td></tr></table>").error).toBeTruthy();
  });
  it("convierte importes con símbolo y comas", () => {
    expect(parseSpsMoney("Mx$16,054.8800")).toBe(16054.88);
    expect(parseSpsMoney("")).toBeNull();
  });
});
