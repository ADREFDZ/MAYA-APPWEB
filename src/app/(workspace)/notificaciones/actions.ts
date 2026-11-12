"use server";

import { createClient } from "@/lib/supabase/server";

export type NotificationItem = {
  id: string;
  kind: string;
  title: string;
  body: string;
  link: string | null;
  read_at: string | null;
  archived_at: string | null;
  created_at: string;
  actor_id: string | null;
  entity: string | null;
};

/** Últimos avisos de la persona (RLS: solo los suyos). */
export async function listNotifications(): Promise<NotificationItem[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("notifications")
    .select("id, kind, title, body, link, read_at, archived_at, created_at, actor_id, entity")
    .order("created_at", { ascending: false })
    .limit(100);
  return (data ?? []) as NotificationItem[];
}

/** Marcar como leído / no leído y archivar / desarchivar (ids = null → todos). */
export async function setNotifications(ids: string[] | null, patch: { read?: boolean; archived?: boolean }): Promise<void> {
  const supabase = await createClient();
  await supabase.rpc("notifications_set", {
    p_ids: ids,
    p_read: patch.read ?? null,
    p_archived: patch.archived ?? null,
  });
}
