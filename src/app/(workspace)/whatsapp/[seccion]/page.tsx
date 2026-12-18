import { notFound, redirect } from "next/navigation";
import { WHATSAPP_SECTIONS, WhatsAppSection, isConfigTab } from "../whatsapp-config";
import { getTrLoose } from "@/lib/i18n/server";
import { WHATSAPP } from "@/lib/i18n/phrases/whatsapp";

/** WhatsApp → Solicitudes, Asistente IA, Menú del bot, Responsables, Mensajes y horario, Conexión (ADR-078). */
export async function generateMetadata({ params }: { params: Promise<{ seccion: string }> }) {
  const { seccion } = await params;
  const tl = await getTrLoose(WHATSAPP);
  return { title: tl(WHATSAPP_SECTIONS.find((s) => s.key === seccion)?.label ?? "WhatsApp") };
}

export default async function WhatsAppSectionPage({
  params,
  searchParams,
}: {
  params: Promise<{ seccion: string }>;
  searchParams: Promise<{ estado?: string; tab?: string }>;
}) {
  const [{ seccion }, { estado, tab }] = await Promise.all([params, searchParams]);
  // Las secciones que ahora viven en Configuración (ADR-123) redirigen a su pestaña.
  if (isConfigTab(seccion)) redirect(`/whatsapp/configuracion?tab=${seccion}`);
  if (!WHATSAPP_SECTIONS.some((s) => s.key === seccion)) notFound();
  return <WhatsAppSection tab={seccion} estado={estado} sub={tab} />;
}
