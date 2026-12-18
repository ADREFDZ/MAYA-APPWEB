import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { DOC_TYPE_SELECT, PO_DOC_SELECT, PO_LINE_SELECT, PO_SELECT, PURCHASING_PERMS, canSeePurchaseCosts, type DocType, type DocsSummary, type PoDoc, type PoLine, type PoRow, type PurchaseCosts } from "../../shared";
import { loadEditorData } from "../editor-data";
import { PoEditor } from "../po-editor";
import { PoView, type LineProgress } from "./po-view";
import { PAYMENT_SELECT, canManagePayments, canReadPayments, type PaymentRow } from "../../../accounting/pagos-proveedores/shared";
import { getTr } from "@/lib/i18n/server";
import { DocTasks } from "@/components/tasks/doc-tasks";
import { ScheduledPaymentsCard } from "../../scheduled-payments-card";
import { loadScheduled, scheduledAccess } from "../../scheduled-data";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Orden de compra") };
}

/** Orden de compra (vPO de SPS). En borrador y con permiso, se abre el editor. */
export default async function OcPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ pendiente?: string }> }) {
  const [{ id }, { pendiente }] = await Promise.all([params, searchParams]);
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const user = await getCurrentUser();
  const p = user.permissions;
  if (!PURCHASING_PERMS.some((x) => p.has(x))) redirect("/");
  const supabase = await createClient();
  const [po, lines, siplLines, people, docTypes, docs, docCfg] = await Promise.all([
    supabase.from("purchase_orders").select(PO_SELECT).eq("id", id).maybeSingle(),
    supabase.from("purchase_order_lines").select(PO_LINE_SELECT).eq("po_id", id).order("position"),
    supabase.from("supplier_invoice_lines").select("id, po_line_id, billed_qty, supplier_invoices!inner(po_id, status)").eq("supplier_invoices.po_id", id),
    supabase.rpc("crm_people"),
    supabase.from("import_document_types").select(DOC_TYPE_SELECT).eq("scope", "oc").order("position"),
    supabase.from("po_documents").select(PO_DOC_SELECT).eq("po_id", id).is("removed_at", null).order("created_at"),
    supabase.from("import_document_settings").select("po_close_reminder_days").maybeSingle(),
  ]);
  if (!po.data) notFound();
  const canEdit = p.has("erp.purchasing.manage");
  const showCosts = canSeePurchaseCosts(p);
  // Importes aparte: Almacén no los ve (la base no se los da).
  const costs = showCosts ? ((await supabase.rpc("erp_purchase_costs", { p_po: id })).data as PurchaseCosts | null) : null;
  const row = { ...(po.data as unknown as PoRow), subtotal: Number(costs?.po?.subtotal ?? 0), tax_total: Number(costs?.po?.tax_total ?? 0), total: Number(costs?.po?.total ?? 0) };
  const poLines = ((lines.data ?? []) as unknown as PoLine[]).map((l) => ({ ...l, unit_cost: Number(costs?.lines[l.id]?.unit_cost ?? 0), line_total: Number(costs?.lines[l.id]?.line_total ?? 0) }));

  const peopleMap = Object.fromEntries(((people.data ?? []) as { id: string; name: string }[]).map((x) => [x.id, x.name]));
  if (row.status === "borrador" && canEdit) {
    const data = await loadEditorData(supabase, p.has("erp.catalog.manage"));
    return <PoEditor po={row} lines={poLines} data={data} rejectedBy={row.rejected_by ? (peopleMap[row.rejected_by] ?? null) : null} />;
  }
  // Autoriza quien tiene erp.purchasing.approve y el rol que pide el rango; Dirección autoriza cualquiera.
  const roles = new Set(user.roles.map((r) => r.code));
  const canApprove = row.status === "por_autorizar" && p.has("erp.purchasing.approve") && (roles.has(row.approval_role ?? "") || roles.has("direccion"));

  // Avance por renglón (Qty · Fulfilled · Balance de SPS): facturado en SIPL vigentes y recibido en las recibidas.
  type SL = { id: string; po_line_id: string | null; billed_qty: number; supplier_invoices: { status: string } };
  const sl = ((siplLines.data ?? []) as unknown as SL[]).filter((l) => l.supplier_invoices.status !== "cancelada");
  const received = sl.filter((l) => l.supplier_invoices.status === "recibida").map((l) => l.id);
  const recMeasures = received.length
    ? await supabase.from("stock_units").select("supplier_invoice_line_id, stock_unit_measures(stage, qty)").in("supplier_invoice_line_id", received)
    : { data: [] };
  const recByLine = new Map<string, number>();
  for (const u of (recMeasures.data ?? []) as { supplier_invoice_line_id: string; stock_unit_measures: { stage: string; qty: number | null }[] }[]) {
    const q = Number(u.stock_unit_measures.find((m) => m.stage === "recibida")?.qty ?? 0);
    recByLine.set(u.supplier_invoice_line_id, (recByLine.get(u.supplier_invoice_line_id) ?? 0) + q);
  }
  const progress: Record<string, LineProgress> = {};
  for (const l of sl) {
    if (!l.po_line_id) continue;
    const x = (progress[l.po_line_id] ??= { billed: 0, received: 0 });
    x.billed += Number(l.billed_qty);
    if (l.supplier_invoices.status === "recibida") x.received += recByLine.get(l.id) ?? Number(l.billed_qty);
  }

  // Resumen de documentos de cada SIPL (para «Del embarque» en la tarjeta de documentos).
  const siplIds = (row.supplier_invoices ?? []).filter((s) => s.status !== "cancelada").map((s) => s.id);
  const summary = siplIds.length ? ((await supabase.rpc("erp_sipl_docs_summary", { p_ids: siplIds })).data ?? []) as DocsSummary[] : [];

  // Pagos programados (ADR-120): con el total de la OC y las condiciones del proveedor para la propuesta.
  const spAccess = scheduledAccess(p, showCosts);
  const sched = spAccess.read ? await loadScheduled(supabase, { type: "oc", id }, row.supplier_id) : null;
  const eta = (row.supplier_invoices ?? []).filter((s) => s.status !== "cancelada" && s.eta).map((s) => s.eta!).sort()[0] ?? null;
  const advances = canReadPayments(p) ? (((await supabase.from("supplier_payments").select(PAYMENT_SELECT).eq("po_id", id).order("paid_on")).data ?? []) as unknown as PaymentRow[]) : null;
  return (
    <PoView
      advances={advances}
      canPay={canManagePayments(p)}
      po={row}
      lines={poLines}
      progress={progress}
      people={peopleMap}
      canApprove={canApprove}
      userId={user.id}
      canEdit={canEdit}
      showCosts={showCosts}
      docTypes={(docTypes.data ?? []) as DocType[]}
      docs={(docs.data ?? []) as PoDoc[]}
      siplDocs={Object.fromEntries(summary.map((x) => [x.sipl_id, x]))}
      canManageDocs={p.has("erp.purchasing.manage") || p.has("erp.landed_cost.manage")}
      closeReminderDays={Number(docCfg.data?.po_close_reminder_days ?? 15)}
      scheduled={sched ? (
        <ScheduledPaymentsCard
          doc={{ type: "oc", id: row.id, label: `OC ${row.folio}`, currency: row.currency_code, total: row.total, terms: row.payment_terms_text, supplierTerms: sched.supplierTerms, eta }}
          initial={sched.rows}
          canManage={spAccess.manage}
          canPay={spAccess.pay}
          open={["emitida", "parcial", "recibida"].includes(row.status)}
        />
      ) : null}
      tasks={<DocTasks docType="oc" docId={row.id} docLabel={`OC ${row.folio}`} focus={pendiente} canCreate={row.status !== "cancelada"} />}
    />
  );
}
