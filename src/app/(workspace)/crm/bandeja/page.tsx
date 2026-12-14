import { redirect } from "next/navigation";

/** La Bandeja se movió al espacio WhatsApp (ADR-078). */
export default function OldBandejaPage() {
  redirect("/whatsapp");
}
