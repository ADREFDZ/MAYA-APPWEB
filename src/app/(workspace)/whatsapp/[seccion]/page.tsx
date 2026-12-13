import { notFound } from "next/navigation";
import { WHATSAPP_SECTIONS, WhatsAppSection } from "../whatsapp-config";

/** WhatsApp → Solicitudes, Asistente IA, Menú del bot, Responsables, Mensajes y horario, Conexión (ADR-078). */
export async function generateMetadata({ params }: { params: Promise<{ seccion: string }> }) {
  const { seccion } = await params;
  return { title: WHATSAPP_SECTIONS.find((s) => s.key === seccion)?.label ?? "WhatsApp" };
}

export default async function WhatsAppSectionPage({
  params,
  searchParams,
}: {
  params: Promise<{ seccion: string }>;
  searchParams: Promise<{ estado?: string }>;
}) {
  const [{ seccion }, { estado }] = await Promise.all([params, searchParams]);
  if (!WHATSAPP_SECTIONS.some((s) => s.key === seccion)) notFound();
  return <WhatsAppSection tab={seccion} estado={estado} />;
}
