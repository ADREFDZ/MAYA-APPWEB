import { redirect } from "next/navigation";

/** WhatsApp ahora tiene su propio espacio (ADR-078): /admin/whatsapp?tab=x → /whatsapp/x. */
export default async function OldWhatsAppPage({ searchParams }: { searchParams: Promise<{ tab?: string; estado?: string }> }) {
  const { tab, estado } = await searchParams;
  const keys = ["solicitudes", "asistente", "flujo", "responsables", "mensajes", "conexion"];
  const to = tab && keys.includes(tab) ? `/whatsapp/${tab}` : "/whatsapp";
  redirect(estado ? `${to}?estado=${encodeURIComponent(estado)}` : to);
}
