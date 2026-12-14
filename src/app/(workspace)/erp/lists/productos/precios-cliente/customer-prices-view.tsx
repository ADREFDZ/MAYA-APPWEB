"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import { Button, Combobox, Dialog, EmptyRow, Field, Input, SearchInput, Select, Table, TD, TH, THead, TR, Textarea, useToast } from "@/components/ui";
import { PRODUCT_TYPE_LABEL, UNIT_SHORT, type ProductType } from "@/lib/erp/inventory";
import { searchAccounts } from "@/app/(workspace)/erp/sales/actions";
import { deactivateCustomerPrice, saveCustomerPrice } from "../actions";
import { useTrLoose } from "@/lib/i18n/client";
import { ERP_LABELS } from "@/lib/i18n/phrases/erp-labels";
import { useTr } from "@/lib/i18n/client";
import { ERP_LISTS } from "@/lib/i18n/phrases/erp-lists";

export type CustomerPrice = {
  id: string;
  account_id: string;
  product_id: string;
  currency_code: string;
  unit_code: string;
  price: number;
  valid_from: string;
  valid_to: string | null;
  notes: string | null;
  accounts: { legal_name: string; trade_name: string | null } | null;
  products: { sku: string; name: string; product_type: string; category: string | null; material: string | null; collection: string | null; thickness_mm: number | null } | null;
};
type Product = { id: string; sku: string; name: string; unit_code: string };

const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Mexico_City" });
const money = (n: number, cur: string) => new Intl.NumberFormat("es-MX", { style: "currency", currency: cur }).format(Number(n));

export function CustomerPricesView({ initialRows, products, units, canManage }: { initialRows: CustomerPrice[]; products: Product[]; units: string[]; canManage: boolean }) {
  const tr = useTr(ERP_LISTS);
  const tl = useTrLoose(ERP_LABELS);
  const router = useRouter();
  const toast = useToast();
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<CustomerPrice | "new" | null>(null);
  const [pending, start] = useTransition();
  const t = today();

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return initialRows.filter((r) => !q || [r.accounts?.legal_name, r.accounts?.trade_name, r.products?.name, r.products?.sku].some((v) => v?.toLowerCase().includes(q)));
  }, [initialRows, query]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-[240px] flex-1">
          <SearchInput value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("Buscar por cliente, producto o SKU…")} aria-label={tr("Buscar precios por cliente")} />
        </div>
        {canManage && <Button onClick={() => setEditing("new")}>{tr("+ Precio especial")}</Button>}
      </div>
      <Table>
        <THead>
          <tr>
            <TH>{tr("Cliente")}</TH>
            <TH>{tr("Producto")}</TH>
            <TH>{tr("SKU")}</TH>
            <TH>{tr("Tipo")}</TH>
            <TH>{tr("Categoría")}</TH>
            <TH>{tr("Grupo")}</TH>
            <TH className="text-right">{tr("Precio / unidad")}</TH>
            <TH>{tr("Vigente desde")}</TH>
            <TH>{tr("Vence")}</TH>
            <TH />
          </tr>
        </THead>
        <tbody>
          {visible.map((r) => {
            const expired = r.valid_to !== null && r.valid_to < t;
            return (
              <TR key={r.id} className={expired ? "opacity-60" : undefined}>
                <TD className="font-medium">{r.accounts?.trade_name || r.accounts?.legal_name}</TD>
                <TD>{r.products?.name}</TD>
                <TD className="font-mono text-xs text-(--ink-muted)">{r.products?.sku}</TD>
                <TD className="text-sm">{tl(PRODUCT_TYPE_LABEL[r.products?.product_type as ProductType]) ?? ""}</TD>
                <TD className="text-sm">{[r.products?.category, r.products?.material].filter(Boolean).join(" · ")}</TD>
                <TD className="text-sm">{r.products?.collection ?? ""}</TD>
                <TD className="whitespace-nowrap text-right tabular-nums">{money(r.price, r.currency_code)} / {UNIT_SHORT[r.unit_code] ?? r.unit_code}</TD>
                <TD className="text-sm">{r.valid_from}</TD>
                <TD className="text-sm">{r.valid_to ? `${r.valid_to}${expired ? " (vencido)" : ""}` : "Sin vencimiento"}</TD>
                <TD className="text-right">
                  {canManage && (
                    <div className="flex justify-end gap-1">
                      <Button size="sm" variant="ghost" onClick={() => setEditing(r)}>{tr("Editar")}</Button>
                      <Button size="sm" variant="ghost" disabled={pending} onClick={() => start(async () => { const x = await deactivateCustomerPrice(r.id); if (!x.ok) return void toast.error(x.error); toast.ok("Precio especial quitado"); router.refresh(); })}>{tr("Quitar")}</Button>
                    </div>
                  )}
                </TD>
              </TR>
            );
          })}
          {!visible.length && <EmptyRow colSpan={10}>{initialRows.length ? tr("Nada coincide con la búsqueda.") : tr("Aún no hay precios especiales (en SPS tampoco hay ninguno hoy).")}</EmptyRow>}
        </tbody>
      </Table>
      {editing && (
        <PriceDialog
          row={editing === "new" ? null : editing}
          products={products}
          units={units}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); toast.ok("Precio especial guardado"); router.refresh(); }}
        />
      )}
    </div>
  );
}

function PriceDialog({ row, products, units, onClose, onSaved }: { row: CustomerPrice | null; products: Product[]; units: string[]; onClose: () => void; onSaved: () => void }) {
  const tr = useTr(ERP_LISTS);
  const toast = useToast();
  const [pending, start] = useTransition();
  const [accounts, setAccounts] = useState<{ value: string; label: string }[]>(row ? [{ value: row.account_id, label: row.accounts?.trade_name || row.accounts?.legal_name || "" }] : []);
  const [q, setQ] = useState("");
  const [form, setForm] = useState({
    account_id: row?.account_id ?? "",
    product_id: row?.product_id ?? "",
    currency_code: row?.currency_code ?? "MXN",
    unit_code: row?.unit_code ?? "M2",
    price: row ? String(Number(row.price)) : "",
    valid_from: row?.valid_from ?? today(),
    valid_to: row?.valid_to ?? "",
    notes: row?.notes ?? "",
  });
  useEffect(() => {
    const t = setTimeout(() => searchAccounts(q).then((r) => setAccounts((cur) => {
      const keep = cur.filter((a) => a.value === form.account_id);
      return [...keep, ...r.filter((a) => a.id !== form.account_id).map((a) => ({ value: a.id, label: a.name }))];
    })), 200);
    return () => clearTimeout(t);
  }, [q, form.account_id]);
  const set = (k: keyof typeof form, v: string) => setForm((f) => ({ ...f, [k]: v }));

  return (
    <Dialog
      open
      onClose={onClose}
      dismissible={false}
      title={row ? tr("Editar precio especial") : "Nuevo precio especial"}
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{tr("Cancelar")}</Button>
          <Button disabled={pending} onClick={() => start(async () => { const r = await saveCustomerPrice(row?.id ?? null, form); if (!r.ok) return void toast.error(r.error); onSaved(); })}>{tr("Guardar")}</Button>
        </div>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={tr("Cliente *")} htmlFor="cp-acc" className="sm:col-span-2">
          <Input id="cp-acc" placeholder={tr("Escribe para buscar la cuenta…")} value={q} onChange={(e) => setQ(e.target.value)} />
          <Select aria-label={tr("Cuenta")} value={form.account_id} onChange={(e) => set("account_id", e.target.value)} className="mt-2">
            <option value="">{tr("Elige…")}</option>
            {accounts.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
          </Select>
        </Field>
        <div className="sm:col-span-2">
          <p className="mb-1 text-xs font-medium text-(--ink-muted)">{tr("Producto *")}</p>
          <Combobox
            label={tr("Producto")}
            searchable
            value={form.product_id || null}
            onChange={(v) => { const p = products.find((x) => x.id === v); setForm((f) => ({ ...f, product_id: v ?? "", unit_code: p?.unit_code ?? f.unit_code })); }}
            options={products.map((p) => ({ value: p.id, label: p.name, hint: p.sku, keywords: `${p.sku} ${p.name}` }))}
          />
        </div>
        <Field label={tr("Precio *")} htmlFor="cp-price">
          <Input id="cp-price" inputMode="decimal" value={form.price} onChange={(e) => set("price", e.target.value)} />
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label={tr("Moneda")} htmlFor="cp-cur">
            <Select id="cp-cur" value={form.currency_code} onChange={(e) => set("currency_code", e.target.value)}>
              <option value="MXN">{tr("MXN")}</option>
              <option value="USD">{tr("USD")}</option>
            </Select>
          </Field>
          <Field label={tr("Por")} htmlFor="cp-unit">
            <Select id="cp-unit" value={form.unit_code} onChange={(e) => set("unit_code", e.target.value)}>
              {units.map((u) => <option key={u} value={u}>{UNIT_SHORT[u] ?? u}</option>)}
            </Select>
          </Field>
        </div>
        <Field label={tr("Vigente desde")} htmlFor="cp-from">
          <Input id="cp-from" type="date" value={form.valid_from} onChange={(e) => set("valid_from", e.target.value)} />
        </Field>
        <Field label={tr("Vence (opcional)")} htmlFor="cp-to">
          <Input id="cp-to" type="date" value={form.valid_to} onChange={(e) => set("valid_to", e.target.value)} />
        </Field>
        <Field label={tr("Notas")} htmlFor="cp-notes" className="sm:col-span-2">
          <Textarea id="cp-notes" value={form.notes} onChange={(e) => set("notes", e.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}
