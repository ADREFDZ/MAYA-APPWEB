import { headers } from "next/headers";

export type DeviceType = "mobile" | "tablet" | "desktop";

/**
 * Obtiene el tipo de dispositivo directamente en componentes del servidor (RSC).
 * No genera parpadeo (layout shift) porque se resuelve antes de enviar el HTML al navegador.
 */
export async function getDeviceType(): Promise<DeviceType> {
  const headersList = await headers();
  const device = headersList.get("x-device-type") as DeviceType | null;
  return device || "desktop";
}

/**
 * Indica si el dispositivo es un móvil basándose en los headers del middleware.
 */
export async function getIsMobile(): Promise<boolean> {
  const headersList = await headers();
  return headersList.get("x-is-mobile") === "true";
}
