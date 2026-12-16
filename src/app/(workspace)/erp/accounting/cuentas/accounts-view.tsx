"use client";

import { useMemo, useState, useSyncExternalStore, useTransition } from "react";
import { Button, Checkbox, Dialog, Drawer, EmptyState, Field, Input, SearchField, Select, useToast } from "@/components/ui";
import { realtimeClient, useRealtime } from "@/lib/realtime";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { ERP_ACCOUNTING } from "@/lib/i18n/phrases/erp-accounting";
import { AUX_KINDS, AUX_LABEL, CLASSES, CLASS_LABEL, normText, treeOrder, type AccountClass, type AuxKind } from "@/lib/erp/accounting";
import { saveAccount } from "../actions";
import { ACCOUNT_FIELDS, type AccountRow } from "../shared";

type Filter = "todas" | AccountClass;

/** ¿Pantalla ancha? La ficha va a un lado; en pantallas chicas se abre como panel. */
const WIDE = "(min-width: 1280px)";
const subscribeWide = (cb: () => void) => { const mq = window.matchMedia(WIDE); mq.addEventListener("change", cb); return () => mq.removeEventListener("change", cb); };
const useWide = () => useSyncExternalStore(subscribeWide, () => window.matchMedia(WIDE).matches, () => true);

export function AccountsView({ initial, usedBy, monthCount, canEdit }: { initial: AccountRow[]; usedBy: Record<string, string[]>; monthCount: Record<string, number>; canEdit: boolean }) {
  const tr = useTr(ERP_ACCOUNTING);
  const tl = useTrLoose(ERP_ACCOUNTING);
  const [rows, setRows] = useState(initial);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("todas");
  const [openGroups, setOpenGroups] = useState<Set<string>>(() => new Set());
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<AccountRow | "new" | null>(null);
  const [flash, setFlash] = useState<string | null>(null);

  const refetch = async (code: string) => {
    const { data } = await realtimeClient().from("acc_accounts").select(ACCOUNT_FIELDS).eq("code", code).maybeSingle();
    setRows((l) => (data ? (l.some((x) => x.code === code) ? l.map((x) => (x.code === code ? (data as AccountRow) : x)) : [...l, data as AccountRow]) : l.filter((x) => x.code !== code)));
    setFlash(code);
    setTimeout(() => setFlash((f) => (f === code ? null : f)), 1400);
  };
  useRealtime<{ code?: string }>(["erp:accounting:all"], ({ table, record, old }) => {
    if (table !== "acc_accounts") return;
    const c = record?.code ?? old?.code;
    if (c) void refetch(c);
  }, {
    onResync: async () => {
      const { data } = await realtimeClient().from("acc_accounts").select(ACCOUNT_FIELDS).order("code").limit(2000);
      if (data) setRows(data as AccountRow[]);
    },
  });

  const tree = useMemo(() => treeOrder(rows), [rows]);
  const kids = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of rows) if (r.parent_code) m.set(r.parent_code, (m.get(r.parent_code) ?? 0) + 1);
    return m;
  }, [rows]);
  const counts = useMemo(() => {
    const c: Record<string, number> = { todas: rows.length };
    for (const r of rows) c[r.class] = (c[r.class] ?? 0) + 1;
    return c;
  }, [rows]);
  const missingSat = rows.filter((r) => r.accepts_entries && !r.sat_code).length;
  const searching = normText(q).length > 0;
  const parentOf = useMemo(() => new Map(rows.map((r) => [r.code, r.parent_code])), [rows]);
  const ancestorsOpen = (code: string) => {
    for (let p = parentOf.get(code); p; p = parentOf.get(p)) if (!openGroups.has(p)) return false;
    return true;
  };
  const shown = useMemo(() => {
    const n = normText(q);
    return tree.filter((a) => (filter === "todas" || a.class === filter) && (!n || normText(`${a.code} ${a.name}`).includes(n)));
  }, [tree, q, filter]);
  const visible = searching ? shown : shown.filter((a) => ancestorsOpen(a.code));
  const toggle = (code: string) => setOpenGroups((s) => { const n = new Set(s); if (n.has(code)) n.delete(code); else n.add(code); return n; });
  const current = rows.find((r) => r.code === selected) ?? null;
  const wide = useWide();

  if (!rows.length) {
    return <EmptyState title={tr("Todavía no hay cuentas")} description={tr("Corre en Supabase el SQL del catálogo de SPS que te pasó Claude; trae las cuentas y el borrador de reglas.")} />;
  }

  const detail = current && (
    <AccountDetail account={current} parent={rows.find((r) => r.code === current.parent_code) ?? null} childCount={kids.get(current.code) ?? 0}
      usedBy={usedBy[current.code] ?? []} monthCount={monthCount[current.code] ?? 0} canEdit={canEdit} onEdit={() => setEditing(current)} />
  );

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
      <div className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <SearchField value={q} onChange={setQ} label={tr("Buscar cuenta")} placeholder={tr("Buscar por número o nombre")} className="min-w-[240px] flex-1" />
          {canEdit && <Button size="sm" onClick={() => setEditing("new")}>{tr("+ Nueva cuenta")}</Button>}
        </div>
        <div className="flex flex-wrap gap-2" role="group" aria-label={tr("Tipo de cuenta")}>
          {(["todas", ...CLASSES] as Filter[]).filter((c) => c === "todas" || counts[c]).map((c) => (
            <button key={c} type="button" onClick={() => setFilter(c)} aria-pressed={filter === c}
              className={`rounded-full border px-3.5 py-1.5 text-xs transition-colors ${filter === c ? "border-transparent bg-(--maya-neutral-black) !text-white" : "border-card-border bg-white text-ink hover:bg-(--surface-subtle)"}`}>
              {c === "todas" ? tr("Todas") : tl(CLASS_LABEL[c])} <span className={filter === c ? "opacity-70" : "text-ink-muted"}>{counts[c] ?? 0}</span>
            </button>
          ))}
        </div>
        {missingSat > 0 && <p className="rounded-xl bg-warning/15 px-4 py-2.5 text-sm text-warning">{tr("{n} cuentas sin código agrupador del SAT: lo completa el contador.", { n: missingSat })}</p>}

        <div className="overflow-hidden rounded-2xl border border-card-border bg-white">
          {visible.map((a) => {
            const group = (kids.get(a.code) ?? 0) > 0;
            const open = searching || openGroups.has(a.code);
            return (
              <div key={a.code} className={`flex items-center border-b border-card-border text-sm last:border-0 ${group ? "bg-(--surface-subtle)/40" : ""} ${selected === a.code ? "!bg-(--surface-subtle)" : ""} ${a.is_active ? "" : "opacity-50"} ${flash === a.code ? "maya-row-flash" : ""}`}>
                <span className="w-9 shrink-0 text-center">
                  {group && !searching && (
                    <button type="button" onClick={() => toggle(a.code)} aria-expanded={open} aria-label={open ? tr("Cerrar grupo") : tr("Abrir grupo")} className="size-7 rounded-full text-ink-muted hover:bg-white hover:text-ink">{open ? "▾" : "▸"}</button>
                  )}
                </span>
                <button type="button" onClick={() => setSelected(a.code)} className="flex min-w-0 flex-1 items-center gap-3 py-2.5 pr-4 text-left">
                  <span className="w-28 shrink-0 tabular-nums text-ink" style={{ paddingLeft: a.depth * 16 }}>{a.code}</span>
                  <span className={`min-w-0 flex-1 truncate ${group ? "font-semibold" : ""} text-ink`}>
                    {a.name}{a.currency_code !== "MXN" && <span className="ml-2 rounded-full bg-(--surface-subtle) px-2 py-0.5 text-xs font-normal text-ink-muted">{a.currency_code}</span>}
                  </span>
                  <span className="hidden w-28 shrink-0 text-xs text-ink-muted sm:block">{a.link_kind !== "ninguno" ? tl(AUX_LABEL[a.link_kind]) : tl(CLASS_LABEL[a.class])}</span>
                  <span className="hidden w-20 shrink-0 text-right text-xs text-ink-muted sm:block">{group ? tr("{n} cuentas", { n: kids.get(a.code) ?? 0 }) : ""}</span>
                </button>
              </div>
            );
          })}
          {!visible.length && <p className="px-5 py-6 text-sm text-ink-muted">{tr("Ninguna cuenta coincide.")}</p>}
        </div>
        {!searching && (
          <p className="flex gap-3 text-xs text-ink-muted">
            <button type="button" className="hover:text-ink" onClick={() => setOpenGroups(new Set(kids.keys()))}>{tr("Abrir todo")}</button>·
            <button type="button" className="hover:text-ink" onClick={() => setOpenGroups(new Set())}>{tr("Cerrar todo")}</button>
          </p>
        )}
      </div>

      <aside className="hidden xl:block">
        <div className="sticky top-4 rounded-2xl border border-card-border bg-white p-5">
          {detail ?? <p className="text-sm text-ink-muted">{tr("Toca una cuenta para ver su ficha.")}</p>}
        </div>
      </aside>
      {current && !wide && <Drawer flush open onClose={() => setSelected(null)} label={current.name} title={`${current.code} · ${current.name}`}><div className="p-5">{detail}</div></Drawer>}

      {editing && <AccountDialog row={editing === "new" ? null : editing} accounts={rows} onClose={() => setEditing(null)} onSaved={(c) => { setEditing(null); setSelected(c); void refetch(c); }} />}
    </div>
  );
}

function AccountDetail({ account: a, parent, childCount, usedBy, monthCount, canEdit, onEdit }: {
  account: AccountRow; parent: AccountRow | null; childCount: number; usedBy: string[]; monthCount: number; canEdit: boolean; onEdit: () => void;
}) {
  const tr = useTr(ERP_ACCOUNTING);
  const tl = useTrLoose(ERP_ACCOUNTING);
  const Row = ({ k, v, muted }: { k: string; v: React.ReactNode; muted?: boolean }) => (
    <div className="flex items-start justify-between gap-3 border-b border-card-border py-2.5 text-sm last:border-0">
      <span className="text-ink-muted">{k}</span><span className={`text-right ${muted ? "text-ink-muted" : "text-ink"}`}>{v}</span>
    </div>
  );
  return (
    <div>
      <p className="text-xs text-ink-muted">{tr("Cuenta")} {a.code}</p>
      <h2 className="text-xl font-medium text-ink">{a.name}</h2>
      <p className="mt-1 text-sm text-ink-muted">
        {tl(CLASS_LABEL[a.class])} · {a.nature === "deudora" ? tr("deudora") : tr("acreedora")} · {a.currency_code}{parent ? ` · ${tr("dentro de")} ${parent.code} ${parent.name}` : ""}
      </p>
      <div className="mt-3">
        <Row k={tr("Se liga a")} v={a.link_kind !== "ninguno" ? tl(AUX_LABEL[a.link_kind]) : "—"} />
        <Row k={tr("Agrupador SAT")} v={a.sat_code ?? tr("Falta")} muted={!a.sat_code} />
        <Row k={tr("Acepta movimientos")} v={a.accepts_entries ? tr("Sí") : tr("No, agrupa {n} cuentas", { n: childCount })} />
        <Row k={tr("La usan las reglas")} v={usedBy.length ? usedBy.join(" · ") : "—"} />
        <Row k={tr("Renglones este mes")} v={monthCount} />
        {!a.is_active && <Row k={tr("Estado")} v={tr("Inactiva")} />}
      </div>
      {canEdit && <div className="mt-4 flex justify-end"><Button size="sm" onClick={onEdit}>{tr("Editar")}</Button></div>}
    </div>
  );
}

function AccountDialog({ row, accounts, onClose, onSaved }: { row: AccountRow | null; accounts: AccountRow[]; onClose: () => void; onSaved: (code: string) => void }) {
  const tr = useTr(ERP_ACCOUNTING);
  const tl = useTrLoose(ERP_ACCOUNTING);
  const toast = useToast();
  const [pending, start] = useTransition();
  const [v, setV] = useState({
    code: row?.code ?? "", name: row?.name ?? "", parent_code: row?.parent_code ?? "", class: row?.class ?? ("gasto" as AccountClass),
    nature: row?.nature ?? ("deudora" as "deudora" | "acreedora"), currency_code: row?.currency_code ?? ("MXN" as "MXN" | "USD" | "EUR"),
    sat_code: row?.sat_code ?? "", link_kind: row?.link_kind ?? ("ninguno" as AuxKind), accepts_entries: row?.accepts_entries ?? true, is_active: row?.is_active ?? true,
  });
  const set = <K extends keyof typeof v>(k: K, val: (typeof v)[K]) => setV((x) => ({ ...x, [k]: val }));
  const parents = accounts.filter((a) => a.code !== v.code).sort((a, b) => a.code.localeCompare(b.code, "es", { numeric: true }));
  const save = () =>
    start(async () => {
      const r = await saveAccount({ ...v, parent_code: v.parent_code || null }, !row);
      if (!r.ok) return void toast.error(r.error);
      toast.ok(row ? tr("Cuenta guardada") : tr("Cuenta dada de alta"));
      onSaved(v.code.trim());
    });
  return (
    <Dialog open onClose={onClose} title={row ? `${row.code} · ${row.name}` : tr("Nueva cuenta")}
      footer={<div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>{tr("Cancelar")}</Button><Button disabled={pending || v.code.trim().length < 3 || v.name.trim().length < 2} onClick={save}>{pending ? tr("Guardando…") : tr("Guardar")}</Button></div>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={tr("Número de cuenta *")} htmlFor="ac-code" hint={row ? tr("El número no se cambia.") : tr("Como en el catálogo, p. ej. 603.014")}>
          <Input id="ac-code" value={v.code} disabled={!!row} maxLength={25} onChange={(e) => set("code", e.target.value)} />
        </Field>
        <Field label={tr("Nombre *")} htmlFor="ac-name"><Input id="ac-name" value={v.name} maxLength={160} onChange={(e) => set("name", e.target.value)} /></Field>
        <Field label={tr("Cuenta padre")} htmlFor="ac-parent">
          <Select id="ac-parent" value={v.parent_code} onChange={(e) => set("parent_code", e.target.value)}>
            <option value="">{tr("Ninguna (cuenta de mayor)")}</option>
            {parents.map((a) => <option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}
          </Select>
        </Field>
        <Field label={tr("Tipo")} htmlFor="ac-class">
          <Select id="ac-class" value={v.class} onChange={(e) => set("class", e.target.value as AccountClass)}>
            {CLASSES.map((c) => <option key={c} value={c}>{tl(CLASS_LABEL[c])}</option>)}
          </Select>
        </Field>
        <Field label={tr("Naturaleza")} htmlFor="ac-nature">
          <Select id="ac-nature" value={v.nature} onChange={(e) => set("nature", e.target.value as "deudora" | "acreedora")}>
            <option value="deudora">{tr("Deudora")}</option><option value="acreedora">{tr("Acreedora")}</option>
          </Select>
        </Field>
        <Field label={tr("Moneda")} htmlFor="ac-cur">
          <Select id="ac-cur" value={v.currency_code} onChange={(e) => set("currency_code", e.target.value as "MXN" | "USD" | "EUR")}><option>MXN</option><option>USD</option><option>EUR</option></Select>
        </Field>
        <Field label={tr("Código agrupador del SAT")} htmlFor="ac-sat" hint={tr("Lo define el contador, p. ej. 102.01")}><Input id="ac-sat" value={v.sat_code} maxLength={6} onChange={(e) => set("sat_code", e.target.value)} /></Field>
        <Field label={tr("Se liga a")} htmlFor="ac-link" hint={tr("Qué lleva cada renglón como auxiliar.")}>
          <Select id="ac-link" value={v.link_kind} onChange={(e) => set("link_kind", e.target.value as AuxKind)}>
            {AUX_KINDS.map((k) => <option key={k} value={k}>{k === "ninguno" ? tr("Nada") : tl(AUX_LABEL[k])}</option>)}
          </Select>
        </Field>
        <Checkbox label={tr("Acepta movimientos (no es solo de agrupación)")} checked={v.accepts_entries} onChange={(e) => set("accepts_entries", e.target.checked)} />
        <Checkbox label={tr("Activa")} checked={v.is_active} onChange={(e) => set("is_active", e.target.checked)} />
      </div>
    </Dialog>
  );
}
