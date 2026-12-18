import { redirect } from "next/navigation";

// Se movió a Administración → WhatsApp → Mensajes y horario.
export default function BotMensajesPage() {
  redirect("/whatsapp/configuracion?tab=mensajes");
}
