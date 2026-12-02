import { test, expect } from "@playwright/test";

const conSesion = !!process.env.E2E_EMAIL;
test.skip(!conSesion, "Sin usuario de pruebas (E2E_EMAIL).");

/** Recorridos de solo lectura por las pantallas críticas del ERP (no guardan nada). */
test.describe("Productos como SPS", () => {
  test("los filtros se aplican al escribir, sin botón", async ({ page }) => {
    await page.goto("/erp/lists/productos");
    const conteo = page.getByText(/^Todos:|^Productos de stock:/).first();
    await expect(conteo).toBeVisible();
    const antes = await conteo.textContent();
    await page.getByLabel("Buscar productos").fill("zzzz-no-existe");
    await expect(page.getByText("Ningún producto coincide con la búsqueda.")).toBeVisible();
    await page.getByRole("button", { name: "Limpiar filtros" }).click();
    await expect(conteo).toHaveText(antes ?? "");
  });

  test("la ficha del producto abre con sus pestañas", async ({ page }) => {
    await page.goto("/erp/lists/productos");
    await page.locator("tbody tr a").first().click();
    await expect(page).toHaveURL(/\/erp\/lists\/productos\/[0-9a-f-]{36}$/);
    await expect(page.getByText("Saldo de inventario").or(page.getByText("Origen")).first()).toBeVisible();
    await expect(page.getByRole("radio", { name: /Info/ }).or(page.getByRole("button", { name: /Info/ })).first()).toBeVisible();
  });
});

test.describe("Inventario", () => {
  for (const [ruta, titulo] of [
    ["/erp/inventory/conteo", "Conteo físico"],
    ["/erp/inventory/antiguedad", "Antigüedad de inventario"],
    ["/erp/inventory/busqueda", "Inventario por placa"],
  ] as const) {
    test(`${titulo} carga`, async ({ page }) => {
      await page.goto(ruta);
      await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
      await expect(page.getByText("No se pudo cargar")).toHaveCount(0);
    });
  }
});

test.describe("Compras", () => {
  test("facturas de fletes carga y el formulario nuevo pide los campos de SPS", async ({ page }) => {
    await page.goto("/erp/purchases/gastos");
    await expect(page.getByRole("heading", { name: "Facturas de fletes" })).toBeVisible();
    await page.goto("/erp/purchases/gastos/nueva");
    for (const campo of ["Factura #", "Fecha de la factura", "Condiciones de pago", "Impuesto", "Moneda"]) {
      await expect(page.getByLabel(campo)).toBeVisible();
    }
  });
});
