"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Badge, ButtonLink, Checkbox, EmptyRow, Input, Select, Table, TD, TH, THead, TR, cn } from "@/components/ui";
import { realtimeClient, useRealtime } from "@/lib/realtime";
import { CUSTOMER_LIST_SELECT, PRICE_LEVELS, customerName, formatAddress, missingFiscal, pickAddress, type CustomerListRow } from "./shared";
import { useTr } from "@/lib/i18n/client";
import { ERP_LISTS } from "@/lib/i18n/phrases/erp-lists";

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");
const norm = (s: string | null | undefined) => (s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Lista de clientes como «Customers» de SPS: filtros arriba, barra A–Z y las mismas columnas. */
export function CustomersView({
  initialRows,
  types,
  branches,
  people,
  terms,
  userId,
  topic,
  canCreate,
  initialFiscal = false,
}: {
  initialRows: CustomerListRow[];
  types: { id: string; name: string }[];
  branches: { id: string; code: string }[];
  people: Record<string, string>;
  terms: Record<string, string>;
  userId: string;
  topic: string;
  canCreate: boolean;
  /** Solo los que no tienen datos para facturar (llega del Resumen de Catálogos). */
  initialFiscal?: boolean;
}) {
  const tr = useTr(ERP_LISTS);
  const [rows, setRows] = useState(initialRows);
  const [f, setF] = useState({ name: "", type: "", address: "", phone: "", branch: "", status: "activos", letter: "", fiscal: initialFiscal });
  const [flash, setFlash] = useState<Set<string>>(new Set());
  const set = (k: Exclude<keyof typeof f, "fiscal">) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));

  // Tiempo real fila por fila (ADR-026).
  useRealtime<Record<string, unknown>>(
    [topic],
    async ({ record }) => {
      if (!record?.id) return;
      const { data } = await realtimeClient().from("accounts").select(CUSTOMER_LIST_SELECT).eq("id", record.id as string).maybeSingle();
      if (!data) return;
      const row = data as unknown as CustomerListRow;
      if (!row.is_customer) return;
      setRows((list) => {
        const i = list.findIndex((r) => r.id === row.id);
        if (i < 0) return [...list, row].sort((a, b) => a.legal_name.localeCompare(b.legal_name, "es"));
        const next = [...list];
        next[i] = row;
        return next;
      });
      setFlash((s) => new Set(s).add(row.id));
    },
    {
      onResync: async () => {
        const { data } = await realtimeClient().from("accounts").select(CUSTOMER_LIST_SELECT).eq("is_customer", true).order("legal_name").limit(5000);
        if (data) setRows(data as unknown as CustomerListRow[]);
      },
    },
  );

  const visible = useMemo(() => {
    const qn = norm(f.name), qa = norm(f.address), qp = norm(f.phone).replace(/\s/g, "");
    return rows.filter((r) => {
      if (f.status === "activos" && !r.is_active) return false;
      if (f.status === "inactivos" && r.is_active) return false;
      if (f.type && r.account_type_id !== f.type) return false;
      if (f.branch && r.branch_id !== f.branch) return false;
      if (f.fiscal && !missingFiscal(r)) return false;
      if (f.letter && !norm(customerName(r)).startsWith(f.letter.toLowerCase())) return false;
      if (qn) {
        const contact = (r.contacts ?? []).map((c) => `${c.first_name} ${c.last_name ?? ""}`).join(" ");
        if (![r.legal_name, r.trade_name, r.code, String(r.customer_number ?? ""), contact].some((v) => norm(v).includes(qn))) return false;
      }
      if (qa && !(r.addresses ?? []).some((a) => norm(formatAddress(a).join(" ")).includes(qa))) return false;
      if (qp && ![r.phone_e164, r.mobile, r.email].some((v) => norm(v).replace(/\s/g, "").includes(qp))) return false;
      return true;
    });
  }, [rows, f]);

  return (
    <div className="space-y-4">
      {/* Filtros como SPS */}
      <section className="grid gap-3 rounded-2xl border border-(--border-card) p-4 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1fr_0.8fr_0.8fr_auto]">
        <Input aria-label={tr("Nombre, código o contacto")} placeholder={tr("Nombre / DBA / número / contacto")} value={f.name} onChange={set("name")} />
        <Select aria-label={tr("Tipo de cliente")} value={f.type} onChange={set("type")}>
          <option value="">{tr("Tipo de cliente")}</option>
          {types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </Select>
        <Input aria-label={tr("Dirección")} placeholder={tr("Dirección o ciudad")} value={f.address} onChange={set("address")} />
        <Input aria-label={tr("Teléfono o correo")} placeholder={tr("Teléfono / correo")} value={f.phone} onChange={set("phone")} />
        <Select aria-label={tr("Ubicación")} value={f.branch} onChange={set("branch")}>
          <option value="">{tr("Ubicación")}</option>
          {branches.map((b) => <option key={b.id} value={b.id}>{b.code}</option>)}
        </Select>
        <Select aria-label={tr("Estado")} value={f.status} onChange={set("status")}>
          <option value="activos">{tr("Activos")}</option>
          <option value="inactivos">{tr("Inactivos")}</option>
          <option value="todos">{tr("Todos")}</option>
        </Select>
        {canCreate && <ButtonLink href="/erp/lists/clientes/nueva" variant="primary">{tr("+ Nuevo cliente")}</ButtonLink>}
      </section>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-0.5" role="group" aria-label={tr("Inicial")}>
          {LETTERS.map((l) => (
            <button key={l} type="button" onClick={() => setF((x) => ({ ...x, letter: x.letter === l ? "" : l }))} className={cn("size-7 rounded-md text-xs", f.letter === l ? "bg-(--ink) text-white" : "text-(--ink-muted) hover:bg-(--surface-subtle)")}>
              {l}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-4">
          <Checkbox label={tr("Sin datos fiscales")} checked={f.fiscal} onChange={(e) => setF((x) => ({ ...x, fiscal: e.target.checked }))} />
          <p className="text-sm text-(--ink-muted)">Clientes: {visible.length} de {rows.length}</p>
        </div>
      </div>

      <Table>
        <THead>
          <tr>
            <TH>{tr("Nombre")}</TH>
            <TH>{tr("Tipo")}</TH>
            <TH>{tr("Dirección")}</TH>
            <TH>{tr("Teléfonos")}</TH>
            <TH>{tr("Ubicación")}</TH>
            <TH>{tr("Vendedor")}</TH>
            <TH>{tr("Nivel de precio")}</TH>
            <TH>{tr("Condiciones / IVA")}</TH>
            <TH>{tr("Referido por")}</TH>
            <TH>{tr("Estado")}</TH>
          </tr>
        </THead>
        <tbody>
          {visible.map((r) => {
            const addr = formatAddress(pickAddress(r.addresses, "fiscal") ?? pickAddress(r.addresses, "entrega"));
            const contact = (r.contacts ?? []).find((c) => c.is_primary && c.is_active) ?? (r.contacts ?? []).find((c) => c.is_active);
            return (
              <TR key={r.id} className={cn("align-top", flash.has(r.id) && "maya-row-flash")} onAnimationEnd={() => setFlash((s) => { const n = new Set(s); n.delete(r.id); return n; })}>
                <TD className="max-w-64 text-xs">
                  <Link href={`/erp/lists/clientes/${r.id}`} className="font-semibold text-(--ink) hover:underline">
                    {customerName(r)}{r.customer_number ? ` (${r.customer_number})` : ""}
                  </Link>
                  {r.trade_name && r.trade_name !== r.legal_name && <span className="block text-(--ink-muted)">Razón social: {r.legal_name}</span>}
                  {contact && <span className="block text-(--ink-muted)">Contacto: {[contact.first_name, contact.last_name].filter(Boolean).join(" ")}</span>}
                  {r.sales_lock_note && <Badge tone="danger" className="mt-1 px-1.5 py-0 text-xs">{tr("Ventas bloqueadas")}</Badge>}
                  {r.credit_blocked && <Badge tone="danger" className="mt-1 px-1.5 py-0 text-xs">{tr("Crédito retenido")}</Badge>}
                </TD>
                <TD className="text-xs">{r.account_types?.name ?? ""}</TD>
                <TD className="max-w-56 text-xs">{addr.map((l) => <span key={l} className="block">{l}</span>)}</TD>
                <TD className="text-xs">
                  {r.phone_e164 && <span className="block">T: {r.phone_e164}</span>}
                  {r.mobile && <span className="block">C: {r.mobile}</span>}
                  {r.email && <span className="block truncate text-(--ink-muted)">{r.email}</span>}
                </TD>
                <TD className="text-xs">{r.branches?.code ?? ""}</TD>
                <TD className="text-xs">
                  <span className="block">{r.owner_id ? (r.owner_id === userId ? tr("Tú") : (people[r.owner_id] ?? "—")) : "—"}</span>
                  {r.secondary_owner_id && <span className="block text-(--ink-muted)">{people[r.secondary_owner_id] ?? "—"}</span>}
                </TD>
                <TD className="text-xs">{PRICE_LEVELS[r.price_level] ?? r.price_level}</TD>
                <TD className="text-xs">
                  <span className="block">{r.payment_terms_code ? (terms[r.payment_terms_code] ?? r.payment_terms_code) : "—"}</span>
                  <span className="block text-(--ink-muted)">{r.tax_code ?? "IVA16"} · {r.preferred_currency}</span>
                </TD>
                <TD className="text-xs">{r.referred_by ?? ""}</TD>
                <TD><Badge tone={r.is_active ? "ok" : "neutral"}>{r.is_active ? "Activo" : "Inactivo"}</Badge></TD>
              </TR>
            );
          })}
          {!visible.length && <EmptyRow colSpan={10}>{rows.length ? tr("Nada coincide con los filtros.") : tr("Aún no hay clientes.")}</EmptyRow>}
        </tbody>
      </Table>
    </div>
  );
}
