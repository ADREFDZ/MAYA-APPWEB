"use client";

import { useState, useTransition } from "react";
import { cn } from "./cn";
import { Switch } from "./controls";
import { EmptyState } from "./display";
import { useTr } from "@/lib/i18n/client";
import { UI } from "@/lib/i18n/phrases/ui";
import { intlLocale } from "@/lib/i18n/format";

export type EditableColumn = {
  key: string;
  label: string;
  type: "text" | "number" | "bool" | "select" | "date";
  options?: { value: string; label: string }[];
  required?: boolean;
  /** Solo editable al crear. */
  createOnly?: boolean;
  /** Nunca editable. */
  readOnly?: boolean;
  width?: string;
  hint?: string;
  min?: number;
  max?: number;
};

type Row = Record<string, unknown>;
type SaveResult = { ok: true; data?: Row } | { ok: false; error: string };

const input =
  "h-8 w-full min-w-0 rounded-lg border border-(--border-card) bg-white px-2.5 text-xs text-(--ink) outline-none transition-shadow focus:border-(--maya-neutral-black)/30 focus:ring-2 focus:ring-(--maya-neutral-black)/10";

/**
 * Tabla editable en línea (reutilizable): ver, editar fila por fila, agregar y activar/desactivar con un interruptor.
 * Pensada para catálogos. Los cambios se guardan con `onSave`; si falla, regresa al valor anterior y muestra el error.
 */
export function EditableTable({
  columns,
  rows,
  rowId,
  rowKey,
  options = {},
  canEdit,
  canCreate,
  onSave,
  onError,
  emptyText = "Sin registros",
  addLabel = "Agregar",
}: {
  columns: EditableColumn[];
  rows: Row[];
  /** Identificador estable para React. */
  rowId: (row: Row) => string;
  /** Llave para guardar (p. ej. { code: "IVA16" }). */
  rowKey: (row: Row) => Record<string, string>;
  /** Opciones de listas que vienen de otras tablas, por columna. */
  options?: Record<string, { value: string; label: string }[]>;
  canEdit: boolean;
  canCreate: boolean;
  onSave: (values: Row, key?: Record<string, string>) => Promise<SaveResult>;
  onError?: (message: string) => void;
  emptyText?: string;
  addLabel?: string;
}) {
  const tr = useTr(UI);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<Row>({});
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [local, setLocal] = useState<Record<string, Row>>({});

  const optionsFor = (c: EditableColumn) => c.options ?? options[c.key] ?? [];
  const show = (c: EditableColumn, v: unknown) => {
    if (v === null || v === undefined || v === "") return <span className="text-(--ink-muted)">—</span>;
    if (c.type === "select") return optionsFor(c).find((o) => o.value === v)?.label ?? String(v);
    if (c.type === "number") return <span className="tabular-nums">{Number(v).toLocaleString("es-MX", { maximumFractionDigits: 4 })}</span>;
    if (c.type === "date") return new Date(`${String(v)}T12:00:00`).toLocaleDateString(intlLocale(), { day: "numeric", month: "short", year: "numeric" });
    return String(v);
  };

  function begin(row: Row) {
    setAdding(false);
    setError(null);
    setEditing(rowId(row));
    setDraft(Object.fromEntries(columns.map((c) => [c.key, row[c.key] ?? (c.type === "bool" ? false : "")])));
  }
  function beginAdd() {
    setEditing(null);
    setError(null);
    setAdding(true);
    setDraft(Object.fromEntries(columns.filter((c) => !c.readOnly).map((c) => [c.key, c.type === "bool" ? (c.key === "is_active" ? true : false) : c.type === "select" ? (optionsFor(c)[0]?.value ?? "") : ""])));
  }
  function values(isNew: boolean): Row {
    return Object.fromEntries(
      columns
        .filter((c) => !c.readOnly && (isNew || !c.createOnly))
        .map((c) => [c.key, c.type === "number" && draft[c.key] !== "" && draft[c.key] !== null ? Number(draft[c.key]) : draft[c.key]]),
    );
  }
  function save(row?: Row) {
    setError(null);
    start(async () => {
      const res = await onSave(values(!row), row ? rowKey(row) : undefined);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      if (row && res.data) setLocal((l) => ({ ...l, [rowId(row)]: res.data! }));
      setEditing(null);
      setAdding(false);
    });
  }
  function toggle(row: Row, key: string, value: boolean) {
    const id = rowId(row);
    const before = { ...row, ...local[id] };
    setLocal((l) => ({ ...l, [id]: { ...before, [key]: value } }));
    start(async () => {
      const editable = columns.filter((c) => !c.readOnly && !c.createOnly);
      const vals = Object.fromEntries(editable.map((c) => [c.key, c.key === key ? value : (before[c.key] ?? (c.type === "bool" ? false : null))]));
      const res = await onSave(vals, rowKey(row));
      if (!res.ok) {
        setLocal((l) => ({ ...l, [id]: before }));
        onError?.(res.error);
      }
    });
  }

  const field = (c: EditableColumn, isNew: boolean) => {
    if (c.readOnly || (!isNew && c.createOnly)) return null;
    const v = draft[c.key];
    const set = (val: unknown) => setDraft((d) => ({ ...d, [c.key]: val }));
    if (c.type === "bool") return <Switch size="sm" checked={Boolean(v)} onChange={set} label={c.label} />;
    if (c.type === "select")
      return (
        <select value={String(v ?? "")} onChange={(e) => set(e.target.value)} aria-label={c.label} className={input}>
          {!c.required && <option value="">—</option>}
          {optionsFor(c).map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      );
    return (
      <input
        value={String(v ?? "")}
        onChange={(e) => set(e.target.value)}
        type={c.type === "number" ? "number" : c.type === "date" ? "date" : "text"}
        step={c.type === "number" ? "any" : undefined}
        min={c.min}
        max={c.max}
        placeholder={c.hint ?? c.label}
        aria-label={c.label}
        className={input}
      />
    );
  };

  const editingRow = (row: Row | null) => (
    <tr className="bg-(--surface-canvas)" style={{ animation: "maya-fade-up 200ms ease-out" }}>
      {columns.map((c) => (
        <td key={c.key} className={cn("px-3 py-2 align-middle", c.width)}>
          {field(c, !row) ?? <span className="text-xs text-(--ink-muted)">{row ? show(c, { ...row, ...local[rowId(row)] }[c.key]) : "—"}</span>}
        </td>
      ))}
      <td className="whitespace-nowrap px-3 py-2 text-right">
        <button type="button" onClick={() => (setEditing(null), setAdding(false), setError(null))} className="mr-1 rounded-full px-3 py-1.5 text-xs text-(--ink-muted) hover:bg-(--surface-subtle) hover:text-(--ink)">
          {tr("Cancelar")}
        </button>
        <button type="button" disabled={pending} onClick={() => save(row ?? undefined)} className="rounded-full bg-(--maya-neutral-black) px-3.5 py-1.5 text-xs font-medium !text-white transition-opacity hover:opacity-90 disabled:opacity-40">
          {pending ? "Guardando…" : "Guardar"}
        </button>
      </td>
    </tr>
  );

  return (
    <div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-left text-sm">
          <thead className="border-b border-(--border-card) text-[10px] font-medium uppercase tracking-wider text-(--ink-muted)">
            <tr>
              {columns.map((c) => (
                <th key={c.key} className={cn("px-3 py-2.5", c.width)} title={c.hint}>
                  {c.label}
                </th>
              ))}
              <th className="w-40 px-3 py-2.5" aria-label={tr("Acciones")} />
            </tr>
          </thead>
          <tbody className="divide-y divide-(--border-card)">
            {rows.map((raw, i) => {
              const row = { ...raw, ...local[rowId(raw)] };
              if (editing === rowId(raw)) return <EditingFragment key={rowId(raw)}>{editingRow(row)}</EditingFragment>;
              return (
                <tr key={rowId(raw)} className="maya-row-in group transition-colors hover:bg-(--surface-canvas)" style={{ animationDelay: `${Math.min(i, 12) * 15}ms` }}>
                  {columns.map((c) => (
                    <td key={c.key} className={cn("px-3 py-2.5 text-xs text-(--ink)", c.width)}>
                      {c.type === "bool" ? (
                        canEdit && !c.readOnly ? (
                          <Switch size="sm" checked={Boolean(row[c.key])} onChange={(v) => toggle(raw, c.key, v)} label={`${c.label}: ${String(row[columns[0].key] ?? "")}`} />
                        ) : (
                          <span className={row[c.key] ? "text-ok" : "text-(--ink-muted)"}>{row[c.key] ? "Sí" : "No"}</span>
                        )
                      ) : (
                        show(c, row[c.key])
                      )}
                    </td>
                  ))}
                  <td className="px-3 py-2.5 text-right">
                    {canEdit && columns.some((c) => !c.readOnly && !c.createOnly && c.type !== "bool") && (
                      <button type="button" onClick={() => begin(row)} className="rounded-full px-3 py-1.5 text-xs font-medium text-(--ink-muted) opacity-0 transition-opacity hover:bg-(--surface-subtle) hover:text-(--ink) focus:opacity-100 group-hover:opacity-100">
                        {tr("Editar")}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
            {adding && editingRow(null)}
          </tbody>
        </table>
      </div>
      {rows.length === 0 && !adding && <EmptyState compact title={emptyText} />}
      {error && (
        <p role="alert" className="mx-3 mt-2 rounded-xl bg-danger/10 px-3 py-2 text-xs text-danger" style={{ animation: "maya-fade-up 200ms ease-out" }}>
          {error}
        </p>
      )}
      {canCreate && !adding && (
        <div className="px-3 py-3">
          <button type="button" onClick={beginAdd} className="inline-flex h-8 items-center gap-1.5 rounded-full border border-dashed border-(--border-card) px-3.5 text-xs font-medium text-(--ink) transition-colors hover:border-(--maya-neutral-black)/30">
            + {addLabel}
          </button>
        </div>
      )}
    </div>
  );
}

function EditingFragment({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
