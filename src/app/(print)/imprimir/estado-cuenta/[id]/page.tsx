import { notFound, redirect } from "next/navigation";
import { MayaLogo } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { todayMx } from "@/lib/tasks";
import { money } from "@/app/(workspace)/erp/sales/shared";
import { BUCKETS, BUCKET_LABEL, addDays, agingByCustomer, buildStatement, termsText, type AccountMove } from "@/lib/erp/receivables";
import { canReadReceivables, loadOpenItems, parseDay } from "@/app/(workspace)/erp/accounting/cuentas-por-cobrar/data";
import { companyLines, fmtDay, liveSnapshot } from "../../print-data";
import { PrintButton } from "./print-button";

export const metadata = { title: "Estado de cuenta" };

const label = "text-[9px] uppercase tracking-[0.06em] text-(--ink-muted)";

/**
 * Estado de cuenta impreso para mandarlo al cliente (ADR-130): saldo anterior, facturas y pagos del periodo con
 * saldo acumulado, antigüedad de lo que debe y las cuentas de MAYA para pagar. Siempre en español.
 */
export default async function PrintStatement({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ desde?: string; hasta?: string; moneda?: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const user = await getCurrentUser();
  if (!canReadReceivables(user.permissions)) redirect("/");
  const sp = await searchParams;
  const today = todayMx();
  const to = parseDay(sp.hasta, today);
  const from = sp.desde && parseDay(sp.desde, today) <= to ? parseDay(sp.desde, today) : addDays(to, -90);
  const supabase = await createClient();
  const [head, moves, open] = await Promise.all([
    supabase.rpc("erp_customer_header", { p_account: id }),
    supabase.rpc("erp_customer_moves", { p_account: id }),
    loadOpenItems(supabase, to, id),
  ]);
  const c = head.data as { name: string; legal_name: string; code: string | null; rfc: string | null; terms: string | null; credit_days: number; email: string | null } | null;
  if (!c) notFound();
  const list = ((moves.data ?? []) as Record<string, unknown>[]).map((m) => ({ ...(m as unknown as AccountMove), charge: Number(m.charge), credit: Number(m.credit) }));
  const statements = buildStatement(list, from, to);
  const st = statements.find((s) => s.currency === sp.moneda) ?? statements[0];
  const cur = st?.currency ?? "MXN";
  const ag = agingByCustomer(open.items, to).find((a) => a.currency === cur);
  const snap = await liveSnapshot(supabase, cur, "pedido", null);
  const company = snap.company;
  const banks = snap.banks.filter((b) => b.currency_code === cur);

  return (
    <>
      <PrintButton />
      <article className="relative mx-auto max-w-[816px] bg-white p-10 text-[11px] leading-snug text-(--ink) shadow-sm print:max-w-none print:p-0 print:shadow-none">
        <header className="flex items-start justify-between gap-6 border-b border-(--ink) pb-3">
          <div>
            <MayaLogo className="h-7 w-auto" />
            <p className="mt-2 text-[10.5px] font-semibold">{company?.legal_name ?? "MAYA STONE IMPORTS SA DE CV"}</p>
            {companyLines(company).map((l) => <p key={l} className="text-[10px] text-(--ink-muted)">{l}</p>)}
          </div>
          <div className="text-right">
            <p className="text-lg font-bold uppercase tracking-wide">Estado de cuenta</p>
            <p className="mt-1 font-mono text-[12px]">{cur}</p>
            <p className="text-[10.5px]">{fmtDay(from)} – {fmtDay(to)}</p>
          </div>
        </header>

        <section className="mt-4 grid grid-cols-2 gap-4">
          <div className="rounded-md border border-(--border-card) p-3">
            <p className={label}>Cliente</p>
            <p className="mt-1 text-[12px] font-semibold">{c.legal_name || c.name}</p>
            {c.code && <p className="text-[10px] text-(--ink-muted)">No. de cliente {c.code}</p>}
            {c.rfc && <p className="text-[10px] text-(--ink-muted)">RFC: {c.rfc}</p>}
            <p className="text-[10px] text-(--ink-muted)">Condiciones: {termsText(c.terms, c.credit_days, "Contado", (n) => `${n} días`)}</p>
          </div>
          <div className="rounded-md border border-(--border-card) p-3">
            <p className={label}>Resumen</p>
            <dl className="mt-1 space-y-0.5 text-[11px]">
              <div className="flex justify-between"><dt>Saldo anterior al {fmtDay(from)}</dt><dd className="tabular-nums">{money(st?.opening ?? 0, cur)}</dd></div>
              <div className="flex justify-between"><dt>Cargos del periodo</dt><dd className="tabular-nums">{money(st?.charges ?? 0, cur)}</dd></div>
              <div className="flex justify-between"><dt>Pagos del periodo</dt><dd className="tabular-nums">−{money(st?.credits ?? 0, cur)}</dd></div>
              <div className="flex justify-between border-t border-(--ink) pt-1 text-[12px] font-bold">
                <dt>{(st?.closing ?? 0) < 0 ? `Saldo a su favor al ${fmtDay(to)}` : `Saldo al ${fmtDay(to)}`}</dt>
                <dd className="tabular-nums">{money(Math.abs(st?.closing ?? 0), cur)}</dd>
              </div>
            </dl>
          </div>
        </section>

        <table className="mt-5 w-full border-collapse">
          <thead>
            <tr className="border-b border-(--ink) text-left">
              <th className={`${label} py-1.5 font-medium`}>Fecha</th>
              <th className={`${label} py-1.5 font-medium`}>Documento</th>
              <th className={`${label} py-1.5 text-right font-medium`}>Cargo</th>
              <th className={`${label} py-1.5 text-right font-medium`}>Abono</th>
              <th className={`${label} py-1.5 text-right font-medium`}>Saldo</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-b border-(--border-card) text-(--ink-muted)">
              <td className="py-1.5">{fmtDay(from)}</td>
              <td className="py-1.5" colSpan={3}>Saldo anterior</td>
              <td className="py-1.5 text-right tabular-nums">{money(st?.opening ?? 0, cur)}</td>
            </tr>
            {(st?.moves ?? []).map((m) => (
              <tr key={`${m.kind}:${m.id}`} className="break-inside-avoid border-b border-(--border-card) align-top">
                <td className="whitespace-nowrap py-1.5 pr-3">{fmtDay(m.date)}</td>
                <td className="py-1.5 pr-3">
                  {m.doc}
                  <span className="block text-[9.5px] text-(--ink-muted)">{[m.order_folio && `Pedido ${m.order_folio}`, m.reference].filter(Boolean).join(" · ")}</span>
                </td>
                <td className="whitespace-nowrap py-1.5 text-right tabular-nums">{m.charge ? money(m.charge, cur) : ""}</td>
                <td className="whitespace-nowrap py-1.5 text-right tabular-nums">{m.credit ? money(m.credit, cur) : ""}</td>
                <td className="whitespace-nowrap py-1.5 text-right tabular-nums">{money(m.running, cur)}</td>
              </tr>
            ))}
            {!st?.moves.length && (
              <tr><td colSpan={5} className="py-4 text-center text-(--ink-muted)">Sin movimientos en el periodo.</td></tr>
            )}
          </tbody>
        </table>

        <section className="mt-5 grid grid-cols-2 gap-4 break-inside-avoid">
          <div>
            <p className={label}>Antigüedad del saldo al {fmtDay(to)}</p>
            {ag && (ag.balance > 0 || ag.deposits > 0) ? (
              <dl className="mt-1 space-y-0.5">
                {ag.balance > 0 && BUCKETS.map((b) => (
                  <div key={b} className="flex justify-between"><dt>{BUCKET_LABEL[b]}</dt><dd className="tabular-nums">{money(ag.buckets[b], cur)}</dd></div>
                ))}
                {ag.deposits > 0 && <div className="flex justify-between text-(--ink-muted)"><dt>Anticipos por aplicar</dt><dd className="tabular-nums">−{money(ag.deposits, cur)}</dd></div>}
              </dl>
            ) : (
              <p className="mt-1">Sin saldo pendiente.</p>
            )}
          </div>
          {banks.length > 0 && (
            <div>
              <p className={label}>Cuentas para pago en {cur}</p>
              {banks.map((b) => (
                <p key={`${b.bank_name}${b.account_number}`} className="mt-1">
                  <span className="font-semibold">{b.bank_name}</span>
                  {b.account_number && ` · Cuenta ${b.account_number}`}
                  {b.clabe && <span className="block text-[10px] text-(--ink-muted)">CLABE {b.clabe}</span>}
                </p>
              ))}
            </div>
          )}
        </section>

        <p className="mt-6 text-[9.5px] text-(--ink-muted)">
          Cargos: facturas de las entregas. Abonos: anticipos y pagos recibidos. Si ya realizó su pago, por favor envíenos el comprobante. Documento sin validez fiscal.
        </p>
      </article>
    </>
  );
}
