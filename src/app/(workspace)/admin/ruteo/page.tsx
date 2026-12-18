import { redirect } from "next/navigation";

// Se movió a Administración → WhatsApp → Responsables.
export default function RuteoPage() {
  redirect("/whatsapp/configuracion?tab=responsables");
}
