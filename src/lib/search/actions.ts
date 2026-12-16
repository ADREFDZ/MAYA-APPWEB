"use server";

import { createClient } from "@/lib/supabase/server";
import { getLocale } from "@/lib/i18n/server";
import { trLoose, type Phrases } from "@/lib/i18n";
import { ALL_PHRASES } from "@/lib/i18n/phrases";
import { DEAL_STAGES, LEAD_STAGES } from "@/lib/crm/config";
import { STOCK_STATUS_LABEL, STOCK_STATUS_TONE } from "@/lib/erp/inventory";
import { productImageUrl } from "@/lib/erp/product-image";
import { QUOTE_STATUS_LABEL, QUOTE_STATUS_TONE } from "@/app/(workspace)/erp/sales/shared";
import { ORDER_STATUS_LABEL, ORDER_STATUS_TONE } from "@/app/(workspace)/erp/sales/orders-shared";
import { PO_STATUS_LABEL, PO_STATUS_TONE, SIPL_STATUS_LABEL, SIPL_STATUS_TONE } from "@/app/(workspace)/erp/purchases/shared";
import type { SearchGroup, SearchHit, SearchKind, SearchTone } from "./types";

type Row = { kind: SearchKind; id: string; title: string | null; sub: string | null; status: string | null; target: string | null; image: string | null };

const ACCOUNT_STATUS: Record<string, string> = { cliente: "Cliente", proveedor: "Proveedor", especificador: "Especificador", cuenta: "Cuenta", contacto: "Contacto" };

const GROUP_OF: Record<SearchKind, SearchGroup> = {
  account: "clientes", contact: "clientes", deal: "deals", lead: "deals",
  quote: "documentos", order: "documentos", po: "documentos", sipl: "documentos",
  product: "inventario", slab: "inventario",
};

const href = (r: Row): string => {
  const id = r.target ?? r.id;
  switch (r.kind) {
    case "account": case "contact": return `/crm/cuentas/${id}`;
    case "deal": return `/crm/deals?deal=${id}`;
    case "lead": return `/crm/leads?lead=${id}`;
    case "quote": return `/erp/sales/cotizaciones/${id}`;
    case "order": return `/erp/sales/pedidos/${id}`;
    case "po": return `/erp/purchases/ordenes/${id}`;
    case "sipl": return `/erp/purchases/sipl/${id}`;
    case "product": return `/erp/lists/productos/${id}`;
    case "slab": return `/erp/inventory/busqueda?placa=${id}`;
  }
};

function status(r: Row): { label: string | null; tone: SearchTone; dot?: string } {
  const s = r.status ?? "";
  switch (r.kind) {
    case "account": case "contact": return { label: ACCOUNT_STATUS[s] ?? null, tone: "neutral" };
    case "deal": case "lead": {
      const st = (r.kind === "deal" ? DEAL_STAGES : LEAD_STAGES).find((x) => x.code === s);
      return { label: st?.label ?? null, tone: "neutral", dot: st?.color };
    }
    case "quote": return { label: QUOTE_STATUS_LABEL[s as keyof typeof QUOTE_STATUS_LABEL] ?? null, tone: QUOTE_STATUS_TONE[s as keyof typeof QUOTE_STATUS_TONE] ?? "neutral" };
    case "order": return { label: ORDER_STATUS_LABEL[s as keyof typeof ORDER_STATUS_LABEL] ?? null, tone: ORDER_STATUS_TONE[s as keyof typeof ORDER_STATUS_TONE] ?? "neutral" };
    case "po": return { label: PO_STATUS_LABEL[s as keyof typeof PO_STATUS_LABEL] ?? null, tone: PO_STATUS_TONE[s as keyof typeof PO_STATUS_TONE] ?? "neutral" };
    case "sipl": return { label: SIPL_STATUS_LABEL[s as keyof typeof SIPL_STATUS_LABEL] ?? null, tone: SIPL_STATUS_TONE[s as keyof typeof SIPL_STATUS_TONE] ?? "neutral" };
    case "product": return { label: s === "inactivo" ? "Inactivo" : null, tone: "neutral" };
    case "slab": return { label: STOCK_STATUS_LABEL[s as keyof typeof STOCK_STATUS_LABEL] ?? null, tone: STOCK_STATUS_TONE[s as keyof typeof STOCK_STATUS_TONE] ?? "neutral" };
  }
}

let merged: Phrases | null = null;
const phrases = () => (merged ??= Object.assign({}, ...Object.values(ALL_PHRASES)) as Phrases);

/**
 * Búsqueda global (Ctrl K, ADR-083). La base aplica la RLS de cada tabla (app_search es SECURITY INVOKER):
 * cada quien solo encuentra lo que podría abrir.
 */
export async function searchEverything(q: string, group?: SearchGroup | null): Promise<{ hits: SearchHit[]; error?: boolean }> {
  const text = (q ?? "").trim().slice(0, 80);
  if (text.length < 2) return { hits: [] };
  const [supabase, locale] = await Promise.all([createClient(), getLocale()]);
  const { data, error } = await supabase.rpc("app_search", { p_q: text, p_kind: group ?? null, p_limit: group ? 20 : 5 });
  if (error) return { hits: [], error: true };
  const tr = (es: string) => trLoose(phrases(), es, locale);
  return {
    hits: ((data ?? []) as Row[]).map((r) => {
      const st = status(r);
      return {
        key: `${r.kind}:${r.id}`,
        kind: r.kind,
        group: GROUP_OF[r.kind],
        title: r.title || "—",
        sub: r.sub || "",
        status: st.label ? tr(st.label) : null,
        tone: st.tone,
        dot: st.dot ?? null,
        href: href(r),
        image: r.kind === "slab" || r.kind === "product" ? productImageUrl(r.image) : null,
      };
    }),
  };
}
