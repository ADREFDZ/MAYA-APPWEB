import { Badge } from "@/components/ui";
import { MOVEMENT_KIND_LABEL, formatQty, type MovementKind } from "@/lib/erp/inventory";
import type { MovementRow } from "./shared";
import { getTr } from "@/lib/i18n/server";
import { ERP_INVENTORY } from "@/lib/i18n/phrases/erp-inventory";
import { getTrLoose } from "@/lib/i18n/server";
import { ERP_LABELS } from "@/lib/i18n/phrases/erp-labels";

const dateFmt = new Intl.DateTimeFormat("es-MX", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "America/Mexico_City" });
export const formatWhen = (iso: string) => dateFmt.format(new Date(iso));

export async function KindBadge({ kind }: { kind: MovementKind }) {
  const tl = await getTrLoose(ERP_LABELS);
  const tone = kind === "alta" || kind === "recepcion" || kind === "devolucion" ? "ok" : kind === "salida" ? "info" : kind === "ajuste" ? "warning" : "neutral";
  return <Badge tone={tone}>{tl(MOVEMENT_KIND_LABEL[kind]) ?? kind}</Badge>;
}

export function QtyCell({ qty, unit }: { qty: number; unit: string }) {
  const n = Number(qty);
  if (n === 0) return <span className="text-(--ink-muted)">—</span>;
  return <span className={n > 0 ? "text-ok" : "text-danger"}>{n > 0 ? "+" : "−"}{formatQty(Math.abs(n), unit)}</span>;
}

export function whereText(m: MovementRow) {
  if (m.kind === "reubicacion") return `${m.from_loc?.code ?? "Sin ubicación"} → ${m.loc?.code ?? "Sin ubicación"}`;
  return m.loc?.code ?? "—";
}
