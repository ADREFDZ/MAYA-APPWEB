import { redirect } from "next/navigation";
import { Alert } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { loadInbox } from "@/lib/whatsapp/data";
import { InboxView } from "@/components/whatsapp/inbox-view";
import { getTr } from "@/lib/i18n/server";
import { WHATSAPP } from "@/lib/i18n/phrases/whatsapp";

export async function generateMetadata() {
  return { title: (await getTr(WHATSAPP))("Bandeja") };
}

/** WhatsApp → Bandeja (ADR-077/078). Solo crm.inbox.manage: Administrador de sistema y Marketing. */
export default async function BandejaPage({ searchParams }: { searchParams: Promise<{ c?: string }> }) {
  const tr = await getTr(WHATSAPP);
  const [user, supabase] = await Promise.all([getCurrentUser(), createClient()]);
  if (!user.permissions.has("crm.inbox.manage")) {
    if (user.permissions.has("crm.whatsapp.manage")) redirect("/whatsapp/solicitudes");
    return <Alert tone="warning">{tr("La Bandeja de WhatsApp solo está disponible para Administración y Marketing.")}</Alert>;
  }
  const [data, { c }] = await Promise.all([loadInbox(supabase), searchParams]);
  // ?c=<id>: abre esa conversación (enlace del aviso «cliente pide una persona»).
  const openId = c && /^[0-9a-f-]{36}$/i.test(c) ? c : null;
  return <InboxView initial={data} me={{ id: user.id, name: user.fullName }} openId={openId} />;
}
