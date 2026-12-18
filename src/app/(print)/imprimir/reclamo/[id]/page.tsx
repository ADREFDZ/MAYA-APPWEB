import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { formatQty } from "@/lib/erp/inventory";
import { money } from "@/app/(workspace)/erp/sales/shared";
import { canSeePurchaseCosts } from "@/app/(workspace)/erp/purchases/shared";
import { CLAIM_LINE_SELECT, CLAIM_SELECT, creditSign, type ClaimLine, type ClaimRow } from "@/lib/erp/claims";
import { SpsDoc, type DocLine } from "../../sps-doc";
import { UNIT_SELECT, billTo, companyLines, fmtDay as fmtDayEs, fmtDayEn, liveSnapshot, peopleNames, slabOf } from "../../print-data";

export const metadata = { title: "Reclamo al proveedor" };

const T = {
  es: { title: "Reclamo al proveedor", vendor: "Proveedor", ship: "Recibió", sipl: "Factura / packing list", po: "OC", request: "Solicitamos", by: "Elaboró",
    sub: "Subtotal", tax: "IVA", total: "Total a favor de MAYA", sign: "Recibió el proveedor", evidence: "Evidencia",
    reasons: { falta: "No llegó", danada_devuelve: "Dañada · se devuelve", danada_queda: "Dañada · se pide descuento" },
    requests: { nota_credito: "Nota de crédito", reposicion: "Reposición del material" }, draft: "Borrador", cancelled: "Cancelado", country: "País" },
  en: { title: "Supplier Claim", vendor: "Vendor", ship: "Received by", sipl: "Invoice / packing list", po: "PO", request: "We request", by: "Prepared by",
    sub: "Subtotal", tax: "Tax", total: "Total credit to MAYA", sign: "Received by vendor", evidence: "Evidence",
    reasons: { falta: "Not received", danada_devuelve: "Damaged · returned", danada_queda: "Damaged · discount requested" },
    requests: { nota_credito: "Credit memo", reposicion: "Replacement of material" }, draft: "Draft", cancelled: "Cancelled", country: "Country" },
};

/**
 * Reclamo impreso para mandarlo al proveedor (Supplier Return / Credit Memo de SPS): placas por material y motivo con
 * su importe, totales a favor de MAYA y, en otra hoja, las fotos de evidencia. Proveedor extranjero: en inglés.
 */
export default async function PrintClaim({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ lang?: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const user = await getCurrentUser();
  if (!canSeePurchaseCosts(user.permissions)) redirect("/");
  const supabase = await createClient();
  const { data } = await supabase.from("supplier_claims").select(CLAIM_SELECT).eq("id", id).maybeSingle();
  if (!data) notFound();
  const c = data as unknown as ClaimRow;
  const sp = await searchParams;
  const lang: "es" | "en" = sp.lang === "en" || sp.lang === "es" ? sp.lang : c.accounts?.country && c.accounts.country !== "MX" ? "en" : "es";
  const t = T[lang];
  const fmtDay = lang === "en" ? fmtDayEn : fmtDayEs;
  const cur = c.currency_code;

  const [lines, people, vendor, snap, files] = await Promise.all([
    supabase.from("supplier_claim_lines").select(CLAIM_LINE_SELECT).eq("claim_id", id),
    peopleNames(supabase),
    billTo(supabase, c.supplier_id),
    liveSnapshot(supabase, cur, "pedido", null),
    supabase.from("supplier_claim_files").select("path, file_name, mime").eq("claim_id", id).eq("kind", "evidencia").is("removed_at", null).order("created_at"),
  ]);
  const ls = (lines.data ?? []) as unknown as ClaimLine[];
  const units = ls.length
    ? (((await supabase.from("stock_units").select(`id, ${UNIT_SELECT}`).in("id", ls.map((l) => l.stock_unit_id))).data ?? []) as unknown as (Parameters<typeof slabOf>[0] & { id: string })[])
    : [];
  const unitById = new Map(units.map((u) => [u.id, u]));
  // Un renglón por material y motivo, con sus placas.
  const groups = new Map<string, ClaimLine[]>();
  for (const l of ls) {
    const k = `${l.products?.sku ?? l.products?.name ?? ""}|${l.reason}|${l.unit_cost}`;
    groups.set(k, [...(groups.get(k) ?? []), l]);
  }
  const docLines: DocLine[] = [...groups.values()].map((g) => {
    const qty = g.reduce((s, l) => s + Number(l.qty), 0);
    const amount = g.reduce((s, l) => s + Number(l.amount), 0);
    return {
      name: g[0].products?.name ?? "—",
      sku: g[0].products?.sku ?? null,
      qty: formatQty(qty, g[0].unit_code),
      price: money(g[0].unit_cost, cur),
      disc: "",
      total: `${creditSign(amount)}${money(amount, cur)}`,
      note: t.reasons[g[0].reason],
      slabs: g.map((l) => unitById.get(l.stock_unit_id)).filter((u): u is NonNullable<typeof u> => !!u).map(slabOf).sort((a, b) => a.serial.localeCompare(b.serial, "es", { numeric: true })),
    };
  });
  const photos = ((files.data ?? []) as { path: string; file_name: string; mime: string }[]).filter((f) => f.mime.startsWith("image/"));
  const signed = photos.length ? (await supabase.storage.from("embarques").createSignedUrls(photos.map((f) => f.path), 600)).data ?? [] : [];
  const company = snap.company;
  const base = `/imprimir/reclamo/${id}`;
  return (
    <>
      <SpsDoc
        lang={lang}
        langLinks={{ es: `${base}?lang=es`, en: `${base}?lang=en` }}
        title={t.title}
        folio={c.folio}
        date={fmtDay(c.sent_at ?? c.created_at)}
        subtitle={null}
        company={{ name: company?.legal_name ?? "MAYA STONE IMPORTS SA DE CV", lines: companyLines(company) }}
        leftTitle={t.vendor}
        billTo={{ name: vendor.name || c.accounts?.legal_name || "", lines: [...vendor.lines, ...(c.accounts?.country ? [`${t.country}: ${c.accounts.country}`] : [])] }}
        rightTitle={t.ship}
        shipTo={{ name: company?.legal_name ?? "MAYA STONE IMPORTS SA DE CV", lines: companyLines(company) }}
        strip={[
          [t.sipl, [c.sipl?.folio, c.sipl?.invoice_number].filter(Boolean).join(" · ")],
          [t.po, c.purchase_orders?.folio ?? ""],
          [t.request, t.requests[c.request]],
          [t.by, people[c.created_by ?? ""] ?? ""],
        ]}
        lines={docLines}
        banks={[]}
        currency={cur}
        hideDiscount
        totals={[
          { label: t.sub, value: `${creditSign(c.subtotal)}${money(c.subtotal, cur)}` },
          { label: t.tax, value: `${creditSign(c.tax_total)}${money(c.tax_total, cur)}` },
          { label: `${t.total} ${cur}`, value: `${creditSign(c.total)}${money(c.total, cur)}`, strong: true },
        ]}
        terms={null}
        notes={null}
        signature={t.sign}
        watermark={c.status === "borrador" ? t.draft : c.status === "cancelado" ? t.cancelled : null}
      />
      {signed.length > 0 && (
        <article className="mx-auto mt-6 max-w-[816px] break-before-page bg-white p-10 text-[11px] text-(--ink) shadow-sm print:mt-0 print:max-w-none print:p-0 print:shadow-none">
          <p className="border-b border-(--ink) pb-2 text-sm font-bold uppercase tracking-wide">{t.evidence} · {c.folio}</p>
          <div className="mt-3 grid grid-cols-2 gap-3">
            {signed.map((s, i) =>
              s.signedUrl ? (
                <figure key={s.path ?? i} className="break-inside-avoid">
                  {/* eslint-disable-next-line @next/next/no-img-element -- enlace firmado temporal, solo para imprimir */}
                  <img src={s.signedUrl} alt={photos[i]?.file_name ?? ""} className="max-h-[320px] w-full rounded-md object-contain" />
                  <figcaption className="mt-1 text-[9.5px] text-(--ink-muted)">{photos[i]?.file_name}</figcaption>
                </figure>
              ) : null,
            )}
          </div>
        </article>
      )}
    </>
  );
}
