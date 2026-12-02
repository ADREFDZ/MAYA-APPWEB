import { defineConfig } from "@playwright/test";

/**
 * Pruebas de extremo a extremo (ADR-051). Corren contra la app local (npm run dev) con un usuario de pruebas:
 *   E2E_EMAIL=... E2E_PASSWORD=... npm run e2e
 * Usan el Chrome instalado (no descargan navegadores). Sin E2E_EMAIL las pruebas con sesión se saltan.
 * Solo leen pantallas: no guardan nada en la base.
 */
export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000",
    channel: "chrome",
    storageState: "e2e/.auth/session.json",
    trace: "retain-on-failure",
  },
  projects: [
    { name: "sesion", testMatch: /auth\.setup\.ts/, use: { storageState: undefined } },
    { name: "app", dependencies: ["sesion"], testIgnore: /auth\.setup\.ts/ },
  ],
});
