import type { SupabaseClient } from "@supabase/supabase-js";
import {
  CONVERSATION_FIELDS,
  type InboxChannel,
  type InboxConversation,
  type InboxIdentity,
  type InboxRequest,
} from "./inbox";

export type InboxData = {
  conversations: InboxConversation[];
  identities: Record<string, InboxIdentity>;
  channels: Record<string, InboxChannel>;
  requests: Record<string, InboxRequest>;
  names: Record<string, string>;
  contacts: Record<string, string>;
  error: string | null;
};

const LIMIT = 500;

/** Carga la Bandeja en una sola ronda (lo usa la página y la reconexión). RLS: crm.inbox.manage. */
export async function loadInbox(supabase: SupabaseClient): Promise<InboxData> {
  const { data: convs, error } = await supabase
    .from("conversations")
    .select(CONVERSATION_FIELDS)
    .order("last_message_at", { ascending: false, nullsFirst: false })
    .limit(LIMIT);
  if (error) return { conversations: [], identities: {}, channels: {}, requests: {}, names: {}, contacts: {}, error: "No se pudieron cargar las conversaciones." };
  const list = (convs ?? []) as InboxConversation[];
  const ids = list.map((c) => c.id);
  const identityIds = [...new Set(list.map((c) => c.identity_id))];
  const takers = [...new Set(list.map((c) => c.taken_by).filter(Boolean))] as string[];

  const [idRes, chRes, reqRes, nameRes, contactRes] = await Promise.all([
    identityIds.length ? supabase.from("channel_identities").select("id, display_name, address_book_name, external_id").in("id", identityIds) : Promise.resolve({ data: [] }),
    supabase.from("channels").select("id, name, is_test").eq("kind", "whatsapp"),
    ids.length
      ? supabase.from("whatsapp_requests").select("id, conversation_id, kind, status, profile, summary, location_text, suggested_contact_id, assigned_contact_id, created_at").in("conversation_id", ids).order("created_at", { ascending: false })
      : Promise.resolve({ data: [] }),
    takers.length ? supabase.from("profiles").select("id, full_name").in("id", takers) : Promise.resolve({ data: [] }),
    supabase.from("routing_contacts").select("id, label, contact_name"),
  ]);

  const identities: Record<string, InboxIdentity> = {};
  for (const i of (idRes.data ?? []) as InboxIdentity[]) identities[i.id] = i;
  const channels: Record<string, InboxChannel> = {};
  for (const c of (chRes.data ?? []) as InboxChannel[]) channels[c.id] = c;
  const requests: Record<string, InboxRequest> = {};
  for (const r of (reqRes.data ?? []) as InboxRequest[]) if (!requests[r.conversation_id]) requests[r.conversation_id] = r;
  const names: Record<string, string> = {};
  for (const p of (nameRes.data ?? []) as { id: string; full_name: string | null }[]) names[p.id] = p.full_name ?? "";
  const contacts: Record<string, string> = {};
  for (const c of (contactRes.data ?? []) as { id: string; label: string; contact_name: string }[]) contacts[c.id] = `${c.contact_name} · ${c.label}`;
  return { conversations: list, identities, channels, requests, names, contacts, error: null };
}
