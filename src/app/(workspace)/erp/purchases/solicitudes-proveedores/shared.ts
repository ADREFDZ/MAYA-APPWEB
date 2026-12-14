/** Proveedores que llegan por WhatsApp → Compras (ADR-080). */
export type SupplierRequestRow = {
  id: string;
  display_name: string | null;
  phone_e164: string | null;
  profile: string | null;
  location_text: string | null;
  summary: string | null;
  details: { data?: Record<string, string> } | null;
  status: string;
  notes: string | null;
  area_status: "nueva" | "contactado" | "descartado";
  area_status_at: string | null;
  created_at: string;
};
export const SUPPLIER_REQUEST_SELECT =
  "id, display_name, phone_e164, profile, location_text, summary, details, status, notes, area_status, area_status_at, created_at";
export const AREA_STATUS = ["nueva", "contactado", "descartado"] as const;
export type AreaStatus = (typeof AREA_STATUS)[number];
export const AREA_STATUS_LABEL: Record<AreaStatus, string> = { nueva: "Nueva", contactado: "Contactado", descartado: "Descartado" };
/** Nombres de los datos que reúne el asistente; los que no estén aquí se muestran con su clave. */
export const DATA_LABEL: Record<string, string> = {
  nombre: "Nombre", empresa: "Empresa", ofrece: "Qué ofrece", origen: "De dónde son", correo: "Correo", sitio_web: "Sitio web o catálogo", perfil: "Perfil", ubicacion: "Ubicación",
};
/** Datos que llegan como ligas o correos: se muestran como texto sin verificar, nunca como enlace. */
export const UNVERIFIED_KEYS = new Set(["correo", "sitio_web"]);
/** +52 477 123 4567 → 524771234567 (para abrir WhatsApp en wa.me). */
export const waDigits = (e164: string | null) => (e164 ?? "").replace(/\D/g, "");
