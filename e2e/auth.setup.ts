import { mkdirSync, writeFileSync } from "node:fs";
import { test as setup, expect } from "@playwright/test";

const FILE = "e2e/.auth/session.json";

/** Inicia sesión una vez con el usuario de pruebas y guarda la sesión para las demás pruebas. */
setup("iniciar sesión", async ({ page }) => {
  mkdirSync("e2e/.auth", { recursive: true });
  const email = process.env.E2E_EMAIL;
  const password = process.env.E2E_PASSWORD;
  if (!email || !password) {
    writeFileSync(FILE, JSON.stringify({ cookies: [], origins: [] }));
    setup.skip(true, "Define E2E_EMAIL y E2E_PASSWORD (usuario de pruebas) para correr las pruebas con sesión.");
    return;
  }
  await page.goto("/login");
  await page.getByLabel("Correo").fill(email);
  await page.getByLabel("Contraseña").fill(password);
  await page.getByRole("button", { name: /entrar|iniciar/i }).click();
  await expect(page).not.toHaveURL(/\/login/);
  await page.context().storageState({ path: FILE });
});
