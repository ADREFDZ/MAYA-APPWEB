import { loadPending } from "./actions";
import { PendingView } from "./pending-view";
import { getTr } from "@/lib/i18n/server";
import { TASKS } from "@/lib/i18n/phrases/tasks";

export async function generateMetadata() {
  return { title: (await getTr(TASKS))("Mis pendientes") };
}

/** Mis pendientes (ADR-119): lo que me asignaron, lo que asigné y lo que sigo; también la Agenda del CRM. */
export default async function PendientesPage() {
  const { userId, items, seesAll } = await loadPending();
  return <PendingView items={items} userId={userId} seesAll={seesAll} />;
}
