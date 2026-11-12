import { redirect } from "next/navigation";

// Se movió a Administración → WhatsApp → Responsables.
export default function RuteoPage() {
  redirect("/admin/whatsapp?tab=responsables");
}
