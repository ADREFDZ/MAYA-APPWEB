"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { Badge, Button, Input, Select, cn, useToast } from "@/components/ui";
import { useRealtime } from "@/lib/realtime";
import { ERP_ENABLED } from "@/config/features";
import { createAccountForDeal } from "@/app/(workspace)/crm/project-actions";
import { accountLabel, createQuote, listDealQuotes, searchAccounts, setDealCustomer } from "@/app/(workspace)/erp/sales/actions";
import { QUOTE_STATUS_LABEL, QUOTE_STATUS_TONE, money, type QuoteRow } from "@/app/(workspace)/erp/sales/shared";
import { listDealOrders } from "@/app/(workspace)/erp/sales/orders-actions";
import { ORDER_STATUS_LABEL, ORDER_STATUS_TONE, orderBalance, type OrderRow } from "@/app/(workspace)/erp/sales/orders-shared";
import { useTr } from "@/lib/i18n/client";
import { CRM_ACCOUNTS } from "@/lib/i18n/phrases/crm-accounts";

/**
 * Cliente y cotizaciones del deal (Fase 2, ADR-038). El deal es la oportunidad: se liga a la cuenta y al contacto,
 * y de aquí salen sus cotizaciones (1822-1, 1822-2…), nuevas o duplicadas, en MXN o USD.
 */
export function DealSalesPanel({
  dealId,
  accountId,
  contactId,
  accountName,
  canQuote,
  userId,
  canSeeAll,
  suggestedName = "",
}: {
  dealId: string;
  accountId: string | null;
  contactId: string | null;
  accountName: string | null;
  canQuote: boolean;
  userId: string;
  canSeeAll: boolean;
  /** Nombre sugerido para buscar o crear la cuenta (la empresa que trae el deal). */
  suggestedName?: string;
}) {
  const tr = useTr(CRM_ACCOUNTS);
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [quotes, setQuotes] = useState<QuoteRow[] | null>(null);
  const [orders, setOrders] = useState<OrderRow[]>([]);
  const [picking, setPicking] = useState(false);
  const [q, setQ] = useState("");
  const [results, setResults] = useState<{ id: string; name: string; code: string | null }[]>([]);
  const [currency, setCurrency] = useState("MXN");
  const [name, setName] = useState(accountName);
  const [kind, setKind] = useState<"empresa" | "persona">("empresa");

  const reload = () => {
    if (!ERP_ENABLED) return Promise.resolve(setQuotes([]));
    void listDealOrders(dealId).then(setOrders);
    return listDealQuotes(dealId).then(setQuotes);
  };
  useEffect(() => {
    setQuotes(null);
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dealId]);
  useEffect(() => {
    if (!picking) return;
    const t = setTimeout(() => searchAccounts(q).then(setResults), 200);
    return () => clearTimeout(t);
  }, [q, picking]);
  useEffect(() => {
    if (!accountId) return setName(null);
    if (accountName) return setName(accountName);
    accountLabel(accountId).then(setName);
  }, [accountId, accountName]);

  // Tiempo real: las cotizaciones de este deal se actualizan solas.
  useRealtime<Record<string, unknown>>(
    canSeeAll ? ["erp:quotes:all", "erp:orders:all"] : [`erp:quotes:owner:${userId}`, `erp:orders:owner:${userId}`],
    ({ record }) => {
      if (record?.deal_id === dealId) void reload();
    },
    { enabled: ERP_ENABLED },
  );

  const choose = (id: string | null, label: string | null) =>
    start(async () => {
      const r = await setDealCustomer(dealId, id, null);
      if (!r.ok) return void toast.error(r.error);
      setName(label);
      setPicking(false);
      setQ("");
    });

  const openPicker = () => {
    setQ(accountId ? "" : suggestedName);
    setPicking(true);
  };

  const createAndLink = () =>
    start(async () => {
      const r = await createAccountForDeal(dealId, q, kind);
      if (!r.ok) return void toast.error(r.error);
      toast.ok(tr("Cuenta creada y ligada al deal."));
      setName(r.data!.name);
      setPicking(false);
      setQ("");
    });

  const newQuote = (copyFrom?: string) =>
    start(async () => {
      const r = await createQuote(dealId, { currency_code: currency, copy_from: copyFrom ?? null });
      if (!r.ok) return void toast.error(r.error);
      router.push(`/erp/sales/cotizaciones/${r.data!.id}`);
    });

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-xs font-medium uppercase tracking-wider text-(--ink-muted)">{ERP_ENABLED ? tr("Cliente y cotizaciones") : tr("Empresa / cuenta")}</h3>
        {ERP_ENABLED && quotes !== null && (
          <span className="text-xs text-(--ink-muted)">
            Cotizaciones ({quotes.length}) · Pedidos ({orders.length})
          </span>
        )}
      </div>

      <div className="space-y-2 rounded-(--radius-nested) border border-(--border-card) p-3">
        {!picking ? (
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            {accountId ? (
              <Link href={`/crm/cuentas/${accountId}`} className="font-medium text-(--ink) hover:underline">{name ?? tr("Cuenta ligada")}</Link>
            ) : (
              <span className="text-(--ink-muted)">{ERP_ENABLED ? tr("Sin cuenta ligada. Para cotizar, liga el deal a la cuenta del cliente.") : tr("Sin cuenta ligada.")}</span>
            )}
            {canQuote && <Button size="sm" variant="secondary" onClick={openPicker}>{accountId ? tr("Cambiar") : tr("Ligar cuenta")}</Button>}
          </div>
        ) : (
          <div className="space-y-2">
            <Input autoFocus placeholder={tr("Buscar cuenta por nombre o código…")} value={q} onChange={(e) => setQ(e.target.value)} aria-label={tr("Buscar cuenta")} />
            {q.trim().length >= 2 && results.length > 0 && <p className="text-xs text-(--ink-muted)">{tr("¿Es alguna de estas? Elige una para no duplicar al cliente.")}</p>}
            <ul className="max-h-48 overflow-y-auto">
              {results.map((a) => (
                <li key={a.id}>
                  <button type="button" disabled={pending} onClick={() => choose(a.id, a.name)} className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-sm hover:bg-(--surface-subtle)">
                    <span className="truncate">{a.name}</span>
                    {a.code && <span className="text-xs text-(--ink-muted)">{a.code}</span>}
                  </button>
                </li>
              ))}
              {!results.length && <li className="px-2 py-1.5 text-xs text-(--ink-muted)">{tr("Sin resultados.")}</li>}
            </ul>
            {q.trim().length >= 2 && (
              <div className="flex flex-wrap items-center gap-2 border-t border-(--border-card) pt-2">
                <span className="min-w-0 flex-1 truncate text-xs text-(--ink-muted)">Crear cuenta «{q.trim()}»</span>
                <Select aria-label={tr("Tipo de cuenta")} value={kind} onChange={(e) => setKind(e.target.value as "empresa" | "persona")} className="h-8 w-28 text-xs">
                  <option value="empresa">{tr("Empresa")}</option>
                  <option value="persona">{tr("Persona")}</option>
                </Select>
                <Button size="sm" disabled={pending} onClick={createAndLink}>{tr("Crear y ligar")}</Button>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={() => setPicking(false)}>{tr("Cancelar")}</Button>
            </div>
          </div>
        )}
      </div>

      {ERP_ENABLED && (
        <>
      {quotes === null ? (
        <p className="text-xs text-(--ink-muted)">{tr("Cargando cotizaciones…")}</p>
      ) : (
        <ol className="divide-y divide-(--border-card) rounded-(--radius-nested) border border-(--border-card)">
          {quotes.map((x) => (
            <li key={x.id} className={cn("flex items-center justify-between gap-2 px-3 py-2 text-sm", x.status === "reemplazada" && "opacity-60")}>
              <Link href={`/erp/sales/cotizaciones/${x.id}`} className="min-w-0 flex-1 hover:underline">
                <span className="font-mono text-xs">{x.folio}</span> <span className="tabular-nums text-(--ink-muted)">· {money(x.total, x.currency_code)} {x.currency_code}</span>
              </Link>
              <Badge tone={QUOTE_STATUS_TONE[x.status]}>{QUOTE_STATUS_LABEL[x.status]}</Badge>
              {(() => {
                const o = orders.find((ord) => ord.quote_id === x.id);
                return o ? <Link href={`/erp/sales/pedidos/${o.id}`} className="text-xs text-(--ink-muted) hover:underline">Pedido {o.folio}</Link> : null;
              })()}
              {canQuote && accountId && (
                <button type="button" disabled={pending} onClick={() => newQuote(x.id)} className={cn("text-xs text-(--ink-muted) hover:text-(--ink)")} title={tr("Duplicar en {currency}", { currency })}>
                  {tr("Duplicar")}
                </button>
              )}
            </li>
          ))}
          {!quotes.length && <li className="px-3 py-2 text-xs text-(--ink-muted)">{tr("Sin cotizaciones.")}</li>}
        </ol>
      )}

      {orders.length > 0 && (
        <ol className="divide-y divide-(--border-card) rounded-(--radius-nested) border border-(--border-card)">
          {orders.map((o) => (
            <li key={o.id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
              <Link href={`/erp/sales/pedidos/${o.id}`} className="min-w-0 flex-1 hover:underline">
                Pedido <span className="font-mono text-xs">{o.folio}</span>{" "}
                <span className="tabular-nums text-(--ink-muted)">· saldo {money(orderBalance(o), o.currency_code)}</span>
              </Link>
              <Badge tone={ORDER_STATUS_TONE[o.status]}>{ORDER_STATUS_LABEL[o.status]}</Badge>
            </li>
          ))}
        </ol>
      )}

      {canQuote && accountId && (
        <div className="flex items-center justify-end gap-2">
          <Select aria-label={tr("Moneda")} value={currency} onChange={(e) => setCurrency(e.target.value)} className="h-8 w-24 text-xs">
            <option value="MXN">{tr("MXN")}</option>
            <option value="USD">{tr("USD")}</option>
          </Select>
          <Button size="sm" disabled={pending} onClick={() => newQuote()}>{tr("Nueva cotización")}</Button>
        </div>
      )}
        </>
      )}
    </section>
  );
}
