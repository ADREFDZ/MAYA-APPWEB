"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { Badge, Button, Input, Select, cn, useToast } from "@/components/ui";
import { useRealtime } from "@/lib/realtime";
import { accountLabel, createQuote, listContacts, listDealQuotes, searchAccounts, setDealCustomer } from "@/app/(workspace)/erp/sales/actions";
import { QUOTE_STATUS_LABEL, QUOTE_STATUS_TONE, money, type QuoteRow } from "@/app/(workspace)/erp/sales/shared";
import { listDealOrders } from "@/app/(workspace)/erp/sales/orders-actions";
import { ORDER_STATUS_LABEL, ORDER_STATUS_TONE, orderBalance, type OrderRow } from "@/app/(workspace)/erp/sales/orders-shared";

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
}: {
  dealId: string;
  accountId: string | null;
  contactId: string | null;
  accountName: string | null;
  canQuote: boolean;
  userId: string;
  canSeeAll: boolean;
}) {
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [quotes, setQuotes] = useState<QuoteRow[] | null>(null);
  const [orders, setOrders] = useState<OrderRow[]>([]);
  const [contacts, setContacts] = useState<{ id: string; name: string }[]>([]);
  const [picking, setPicking] = useState(false);
  const [q, setQ] = useState("");
  const [results, setResults] = useState<{ id: string; name: string; code: string | null }[]>([]);
  const [currency, setCurrency] = useState("MXN");
  const [name, setName] = useState(accountName);

  const reload = () => {
    void listDealOrders(dealId).then(setOrders);
    return listDealQuotes(dealId).then(setQuotes);
  };
  useEffect(() => {
    setQuotes(null);
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dealId]);
  useEffect(() => {
    if (accountId) listContacts(accountId).then(setContacts);
    else setContacts([]);
  }, [accountId]);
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
  );

  const choose = (id: string | null, label: string | null) =>
    start(async () => {
      const r = await setDealCustomer(dealId, id, null);
      if (!r.ok) return void toast.error(r.error);
      setName(label);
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
      <h3 className="text-xs font-medium uppercase tracking-wider text-(--ink-muted)">Cliente y cotizaciones</h3>

      <div className="space-y-2 rounded-(--radius-nested) border border-(--border-card) p-3">
        {!picking ? (
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            {accountId ? (
              <Link href={`/crm/cuentas/${accountId}`} className="font-medium text-(--ink) hover:underline">{name ?? "Cuenta ligada"}</Link>
            ) : (
              <span className="text-(--ink-muted)">Sin cuenta ligada. Para cotizar, liga el deal a la cuenta del cliente.</span>
            )}
            {canQuote && <Button size="sm" variant="secondary" onClick={() => setPicking(true)}>{accountId ? "Cambiar" : "Ligar cuenta"}</Button>}
          </div>
        ) : (
          <div className="space-y-2">
            <Input autoFocus placeholder="Buscar cuenta por nombre o código…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar cuenta" />
            <ul className="max-h-48 overflow-y-auto">
              {results.map((a) => (
                <li key={a.id}>
                  <button type="button" disabled={pending} onClick={() => choose(a.id, a.name)} className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-sm hover:bg-(--surface-subtle)">
                    <span className="truncate">{a.name}</span>
                    {a.code && <span className="text-xs text-(--ink-muted)">{a.code}</span>}
                  </button>
                </li>
              ))}
              {!results.length && <li className="px-2 py-1.5 text-xs text-(--ink-muted)">Sin resultados.</li>}
            </ul>
            <div className="flex justify-between gap-2">
              <Link href="/crm/cuentas/nueva" className="text-xs font-medium text-(--ink) underline">Crear cuenta nueva</Link>
              <Button size="sm" variant="ghost" onClick={() => setPicking(false)}>Cancelar</Button>
            </div>
          </div>
        )}
        {accountId && !picking && (
          <Select
            aria-label="Contacto"
            value={contactId ?? ""}
            disabled={!canQuote || pending}
            onChange={(e) => start(async () => { const r = await setDealCustomer(dealId, accountId, e.target.value || null); if (!r.ok) toast.error(r.error); })}
            className="h-8 text-xs"
          >
            <option value="">{contacts.length ? "Contacto…" : "La cuenta no tiene contactos"}</option>
            {contacts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        )}
      </div>

      {quotes === null ? (
        <p className="text-xs text-(--ink-muted)">Cargando cotizaciones…</p>
      ) : (
        <ol className="divide-y divide-(--border-card) rounded-(--radius-nested) border border-(--border-card)">
          {quotes.map((x) => (
            <li key={x.id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
              <Link href={`/erp/sales/cotizaciones/${x.id}`} className="min-w-0 flex-1 hover:underline">
                <span className="font-mono text-xs">{x.folio}</span> <span className="tabular-nums text-(--ink-muted)">· {money(x.total, x.currency_code)} {x.currency_code}</span>
              </Link>
              <Badge tone={QUOTE_STATUS_TONE[x.status]}>{QUOTE_STATUS_LABEL[x.status]}</Badge>
              {canQuote && accountId && (
                <button type="button" disabled={pending} onClick={() => newQuote(x.id)} className={cn("text-xs text-(--ink-muted) hover:text-(--ink)")} title={`Duplicar en ${currency}`}>
                  Duplicar
                </button>
              )}
            </li>
          ))}
          {!quotes.length && <li className="px-3 py-2 text-xs text-(--ink-muted)">Sin cotizaciones.</li>}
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
          <Select aria-label="Moneda" value={currency} onChange={(e) => setCurrency(e.target.value)} className="h-8 w-24 text-xs">
            <option value="MXN">MXN</option>
            <option value="USD">USD</option>
          </Select>
          <Button size="sm" disabled={pending} onClick={() => newQuote()}>Nueva cotización</Button>
        </div>
      )}
    </section>
  );
}
