"use client";

import { Avatar } from "@/components/ui/display";

import { useEffect, useLayoutEffect, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { cn, useConfirm, useToast } from "@/components/ui";
import { docValueLock, formatDate, formatMoney, formatPhone, followUpState, todayInMexico, type CrmKind, type FieldDef } from "@/lib/crm/config";
import type { CrmOption, Seller } from "@/lib/crm/data";
import type { FileRef } from "@/lib/crm/layout";
import { fileDownloadUrl, updateField } from "@/app/(workspace)/crm/actions";
import { createBrowserClient } from "@/lib/supabase/browser";
import { checkDuplicates } from "@/lib/crm/duplicates";
import { DUPLICATE_KIND_LABEL, DUPLICATE_MATCH_LABEL, duplicateHref } from "@/lib/crm/duplicate-links";
import { MenuLabel, Popover } from "./popover";
import { useLocale, useTr, useTrLoose } from "@/lib/i18n/client";
import { INTL_LOCALE } from "@/lib/i18n";
import { CRM_BOARD } from "@/lib/i18n/phrases/crm-board";
import { CRM_CONFIG } from "@/lib/i18n/phrases/crm-config";

export type Row = Record<string, unknown> & { id: string; stage: string };

export type CellContext = {
  kind: CrmKind;
  options: CrmOption[];
  sellers: Seller[];
  /** Nombre de cualquier usuario (para responsables que no son vendedores). */
  names: Record<string, string>;
  canAssign: boolean;
  /** Gerencia y dirección: editan columnas «solo gerencia» (Comentarios AA). */
  canManage?: boolean;
  today: string;
  onSaved: (row: Row) => void;
  onError: (message: string) => void;
};

export function optionLabel(options: CrmOption[], list: string | undefined, code: unknown): string {
  if (code === null || code === undefined || code === "") return "—";
  return options.find((o) => o.list === list && o.code === code)?.label ?? String(code);
}

export function cellValue(row: Row, key: string): unknown {
  // Deals: «Contacto» muestra el contacto principal del proyecto; si no hay, el texto que venía de Monday.
  if (key === "contact_name") {
    const c = row.contact as { first_name?: string | null; last_name?: string | null } | null | undefined;
    const name = c ? [c.first_name, c.last_name].filter(Boolean).join(" ") : "";
    return name || row.contact_name;
  }
  return key.startsWith("c_") ? (row.custom_fields as Record<string, unknown> | undefined)?.[key] : row[key];
}

export function displayValue(field: FieldDef, value: unknown, ctx: Pick<CellContext, "options" | "sellers" | "names">): string {
  const empty = value === null || value === undefined || value === "" || (Array.isArray(value) && value.length === 0);
  switch (field.type) {
    case "money":
      return formatMoney(value, field.currency);
    case "number":
      return empty ? "—" : Number(value).toLocaleString("es-MX");
    case "date":
      // Fechas con hora (ingreso, última actualización) se muestran en el día de México.
      return typeof value === "string" && value.includes("T") ? formatDate(todayInMexico(new Date(value))) : formatDate(value as string | null);
    case "bool":
      return value ? "Sí" : "No";
    case "option":
      return optionLabel(ctx.options, field.list, value);
    case "phone":
      return formatPhone(value as string | null);
    case "owner":
      return value ? (ctx.names[String(value)] ?? ctx.sellers.find((s) => s.id === value)?.name ?? "Otro usuario") : "Sin asignar";
    case "dropdown":
      return empty ? "—" : Array.isArray(value) ? value.join(", ") : String(value);
    case "rating":
      return empty ? "—" : "★".repeat(Number(value));
    case "file":
      return empty ? "—" : `${(value as FileRef[]).length} archivo${(value as FileRef[]).length === 1 ? "" : "s"}`;
    case "link":
      return empty ? "—" : linkText(String(value));
    default:
      return empty ? "—" : String(value);
  }
}

function linkText(url: string): string {
  try {
    const u = new URL(url);
    return u.hostname.replace(/^www\./, "") + (u.pathname.length > 1 ? "/…" : "");
  } catch {
    return url;
  }
}

const inputClass =
  "h-8 w-full rounded-lg border border-(--maya-neutral-black)/30 bg-white px-2 text-xs text-(--ink) outline-none focus:ring-2 focus:ring-(--maya-neutral-black)/10";
const cellBtn = "flex h-8 w-full items-center truncate rounded-lg px-2 text-left text-xs transition-colors";

/** Campos del lead que se revisan contra leads, cuentas y contactos al guardarlos. */
const DUPLICATE_KEYS = new Set(["whatsapp_e164", "email"]);

function useSave(ctx: CellContext, row: Row, field: FieldDef) {
  const [pending, start] = useTransition();
  const toast = useToast();
  const tr = useTr(CRM_BOARD);
  const tl = useTrLoose(CRM_BOARD);
  const save = (next: unknown) =>
    start(async () => {
      const res = await updateField(ctx.kind, row.id, field.key, next);
      if (res.ok && res.data) ctx.onSaved(res.data as Row);
      else if (!res.ok) ctx.onError(res.error);
      // Aviso de posible duplicado (no deshace nada; solo informa).
      if (res.ok && ctx.kind === "lead" && DUPLICATE_KEYS.has(field.key) && typeof next === "string" && next.trim()) {
        const hits = await checkDuplicates({ [field.key === "email" ? "email" : "phone"]: next, excludeId: row.id });
        const h = hits[0];
        if (h) {
          const href = duplicateHref(h);
          toast.show(tr("Posible duplicado: {what} «{name}»", { what: tl(DUPLICATE_KIND_LABEL[h.kind]), name: h.label }), {
            tone: "warning",
            duration: 10000,
            detail: [tl(DUPLICATE_MATCH_LABEL[h.matched_by]), h.owner_name ? tr("lo lleva {name}", { name: h.owner_name }) : null, hits.length > 1 ? tr("y {n} más", { n: String(hits.length - 1) }) : null].filter(Boolean).join(" · "),
            ...(href ? { action: { label: tr("Abrir"), onClick: () => window.open(href, "_blank", "noopener") } } : {}),
          });
        }
      }
    });
  return { pending, save };
}

/** Celda editable en línea. Cada tipo de columna tiene su forma de edición. */
export function EditableCell({ row, field, ctx }: { row: Row; field: FieldDef; ctx: CellContext }) {
  if (field.type === "rating") return <RatingCell row={row} field={field} ctx={ctx} />;
  if (field.type === "dropdown") return <DropdownCell row={row} field={field} ctx={ctx} />;
  if (field.type === "file") return <FileCell row={row} field={field} ctx={ctx} />;
  return <TextLikeCell row={row} field={field} ctx={ctx} />;
}

function TextLikeCell({ row, field, ctx }: { row: Row; field: FieldDef; ctx: CellContext }) {
  const tr = useTr(CRM_BOARD);
  const L = useTrLoose(CRM_CONFIG);
  const locale = useLocale();
  const value = cellValue(row, field.key);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const { pending, save: persist } = useSave(ctx, row, field);
  const ref = useRef<HTMLInputElement & HTMLSelectElement>(null);
  const lockedBy = docValueLock(row, field.key);
  const readOnly = Boolean(field.readonly) || Boolean(lockedBy) || (field.managerOnly && !ctx.canManage) || (field.type === "owner" && !ctx.canAssign);

  useEffect(() => {
    if (editing) ref.current?.focus();
  }, [editing]);

  function open() {
    if (readOnly || pending) return;
    if (field.type === "bool") return save(!value);
    setDraft(value === null || value === undefined ? "" : String(value));
    setEditing(true);
  }

  function save(next: unknown) {
    setEditing(false);
    if (String(next ?? "") === String(value ?? "")) return;
    persist(next);
  }

  if (editing) {
    const common = {
      ref,
      onBlur: () => save(draft),
      onKeyDown: (e: React.KeyboardEvent) => {
        if (e.key === "Enter") save(draft);
        if (e.key === "Escape") setEditing(false);
      },
    };
    if (field.type === "option") {
      const opts = ctx.options.filter((o) => o.list === field.list && (o.is_active || o.code === value));
      return (
        <OptionPicker
          label={field.label}
          options={opts}
          value={value as string | null}
          onPick={(code) => save(code)}
          onClose={() => setEditing(false)}
        />
      );
    }
    if (field.type === "owner") {
      const choices =
        field.type === "owner"
          ? [
              ...ctx.sellers.map((s) => ({ value: s.id, label: s.name })),
              // El responsable actual aunque no sea vendedor (p. ej. gerencia), para no perderlo al abrir la lista.
              ...(value && !ctx.sellers.some((s) => s.id === value) ? [{ value: String(value), label: ctx.names[String(value)] ?? "Otro usuario" }] : []),
            ]
          : ctx.options.filter((o) => o.list === field.list && (o.is_active || o.code === value)).map((o) => ({ value: o.code, label: o.label }));
      return (
        <select
          {...common}
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            save(e.target.value);
          }}
          className={inputClass}
          aria-label={field.label}
        >
          <option value="">{field.key === "origin" ? tr("Elige…") : "—"}</option>
          {choices.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
      );
    }
    return (
      <input
        {...common}
        type={field.type === "date" ? "date" : field.type === "email" ? "email" : field.type === "link" ? "url" : "text"}
        inputMode={field.type === "money" || field.type === "number" ? "decimal" : field.type === "phone" ? "tel" : undefined}
        placeholder={field.type === "link" ? "https://…" : undefined}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        className={inputClass}
        aria-label={field.label}
      />
    );
  }

  const text = displayValue(field, value, ctx);
  const fu = field.key === "next_follow_up" ? followUpState(value as string | null, ctx.today) : "none";
  const href =
    !value || text === "—"
      ? null
      : field.type === "link"
        ? String(value)
        : field.type === "email"
          ? `mailto:${String(value)}`
          : field.type === "phone"
            ? `https://wa.me/${String(value).replace(/\D/g, "")}`
            : null;

  return (
    <div className="group/cell relative flex items-center">
      <button
        type="button"
        onClick={open}
        disabled={readOnly}
        title={lockedBy ? tr("Viene de {doc}: para cambiarlo, modifica ese documento.", { doc: lockedBy }) : readOnly ? undefined : tr("Editar {name}", { name: L(field.label).toLowerCase() })}
        className={cn(
          cellBtn,
          !readOnly && "hover:bg-(--surface-subtle)",
          text === "—" ? "text-(--ink-muted)/60" : "text-(--ink)",
          (field.type === "money" || field.type === "number") && "justify-end tabular-nums",
          href && "pr-7 underline decoration-(--ink-muted)/40 underline-offset-2",
          pending && "opacity-50",
        )}
      >
        {field.type === "owner" ? (
          value ? (
            <span className="flex min-w-0 items-center gap-2">
              <Avatar name={text} size={22} />
              <span className="truncate">{text}</span>
            </span>
          ) : (
            <span className="text-(--ink-muted)">Sin asignar</span>
          )
        ) : field.type === "option" && text !== "—" ? (
          <OptionTag label={text} color={ctx.options.find((o) => o.list === field.list && o.code === value)?.color ?? null} />
        ) : field.byKey && text !== "—" ? (
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate tabular-nums">{text}</span>
            {row[field.byKey] ? (
              <span title={`${field.byLabel ? L(field.byLabel) : tr("Por")}: ${ctx.names[String(row[field.byKey])] ?? tr("Otro usuario")}`} className="shrink-0">
                <Avatar name={ctx.names[String(row[field.byKey])] ?? "?"} size={18} />
              </span>
            ) : null}
          </span>
        ) : field.key === "next_follow_up" ? (
          <FollowUpChip date={value as string | null} today={ctx.today} state={fu} canEdit={!readOnly} />
        ) : field.type === "bool" ? (
          <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", value ? "bg-ok/10 text-ok" : "bg-(--surface-subtle) text-(--ink-muted)")}>{text}</span>
        ) : (
          <span className="truncate" title={field.type === "longtext" && text.length > 30 ? text : undefined}>{text}</span>
        )}
      </button>
      {href && (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          title={field.type === "phone" ? tr("Abrir WhatsApp") : field.type === "email" ? tr("Escribir correo") : tr("Abrir enlace")}
          className="absolute right-1 flex size-6 items-center justify-center rounded-md text-(--ink-muted) opacity-0 transition-opacity hover:bg-(--surface-subtle) hover:text-(--ink) group-hover/cell:opacity-100"
        >
          <svg className="size-3.5" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
            <path d="M8 4H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1v-3M11 4h5v5M16 4l-7 7" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </a>
      )}
    </div>
  );
}

function RatingCell({ row, field, ctx }: { row: Row; field: FieldDef; ctx: CellContext }) {
  const tr = useTr(CRM_BOARD);
  const L = useTrLoose(CRM_CONFIG);
  const locale = useLocale();
  const value = Number(cellValue(row, field.key) ?? 0);
  const [hover, setHover] = useState(0);
  const { pending, save } = useSave(ctx, row, field);
  return (
    <div className={cn("flex h-8 items-center gap-0.5 px-2", pending && "opacity-50")} onMouseLeave={() => setHover(0)} role="radiogroup" aria-label={field.label}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          aria-checked={value === n}
          aria-label={tr("{n} de 5", { n })}
          onMouseEnter={() => setHover(n)}
          onClick={() => save(value === n ? 0 : n)}
          className={cn("text-sm leading-none transition-colors", (hover || value) >= n ? "text-warning" : "text-(--ink-muted)/25")}
        >
          ★
        </button>
      ))}
    </div>
  );
}

function DropdownCell({ row, field, ctx }: { row: Row; field: FieldDef; ctx: CellContext }) {
  const tr = useTr(CRM_BOARD);
  const L = useTrLoose(CRM_CONFIG);
  const locale = useLocale();
  const raw = cellValue(row, field.key);
  const selected = Array.isArray(raw) ? raw.map(String) : raw ? [String(raw)] : [];
  const { pending, save } = useSave(ctx, row, field);
  const options = field.options ?? [];

  function toggle(o: string, close: () => void) {
    if (field.multiple) {
      const next = selected.includes(o) ? selected.filter((x) => x !== o) : [...selected, o];
      save(next);
    } else {
      save(selected[0] === o ? null : o);
      close();
    }
  }

  return (
    <Popover
      label={`${L(field.label)}: ${selected.join(", ") || tr("vacío")}`}
      className="w-56"
      trigger={() => (
        <span className={cn(cellBtn, "gap-1 hover:bg-(--surface-subtle)", pending && "opacity-50")}>
          {selected.length === 0 ? (
            <span className="text-(--ink-muted)/60">—</span>
          ) : (
            selected.slice(0, 2).map((s) => (
              <span key={s} className="truncate rounded-full bg-(--surface-subtle) px-2 py-0.5 text-xs text-(--ink)">
                {s}
              </span>
            ))
          )}
          {selected.length > 2 && <span className="text-xs text-(--ink-muted)">+{selected.length - 2}</span>}
        </span>
      )}
    >
      {(close) => (
        <>
          <MenuLabel>{field.multiple ? tr("Elige una o varias") : tr("Elige una")}</MenuLabel>
          {options.length === 0 && <p className="px-2.5 py-2 text-xs text-(--ink-muted)">{tr("Esta lista no tiene opciones. Agrégalas desde el menú de la columna.")}</p>}
          {options.map((o) => (
            <button
              key={o}
              type="button"
              role="menuitemcheckbox"
              aria-checked={selected.includes(o)}
              onClick={() => toggle(o, close)}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-(--ink) hover:bg-(--surface-subtle)"
            >
              <span
                className={cn(
                  "flex size-4 items-center justify-center border text-xs",
                  field.multiple ? "rounded" : "rounded-full",
                  selected.includes(o) ? "border-(--maya-neutral-black) bg-(--maya-neutral-black) !text-white" : "border-(--maya-border-soft)",
                )}
              >
                {selected.includes(o) ? "✓" : ""}
              </span>
              {o}
            </button>
          ))}
        </>
      )}
    </Popover>
  );
}

function FileCell({ row, field, ctx }: { row: Row; field: FieldDef; ctx: CellContext }) {
  const tr = useTr(CRM_BOARD);
  const L = useTrLoose(CRM_CONFIG);
  const locale = useLocale();
  const confirm = useConfirm();
  const files = (Array.isArray(cellValue(row, field.key)) ? cellValue(row, field.key) : []) as FileRef[];
  const { pending, save } = useSave(ctx, row, field);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  async function upload(list: FileList | null) {
    if (!list?.length) return;
    setBusy(true);
    try {
      const supabase = createBrowserClient();
      const added: FileRef[] = [];
      for (const f of Array.from(list)) {
        if (f.size > 10 * 1024 * 1024) {
          ctx.onError(tr("«{name}» pesa más de 10 MB.", { name: f.name }));
          continue;
        }
        const safe = f.name.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-zA-Z0-9._-]+/g, "_").slice(-80);
        const path = `${ctx.kind}/${row.id}/${Date.now()}-${safe}`;
        const { error } = await supabase.storage.from("crm-archivos").upload(path, f, { upsert: false, contentType: f.type || undefined });
        if (error) ctx.onError(tr("No se pudo subir «{name}».", { name: f.name }));
        else added.push({ path, name: f.name, size: f.size });
      }
      if (added.length) save([...files, ...added]);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  async function open(f: FileRef) {
    const url = await fileDownloadUrl(ctx.kind, row.id, f.path);
    if (url) window.open(url, "_blank", "noopener,noreferrer");
    else ctx.onError(tr("No se pudo abrir el archivo."));
  }

  async function remove(f: FileRef) {
    if (!(await confirm({ title: tr("¿Quitar «{name}»?", { name: f.name }), body: tr("El archivo se borra de este registro."), confirmLabel: tr("Quitar"), tone: "danger" }))) return;
    const supabase = createBrowserClient();
    await supabase.storage.from("crm-archivos").remove([f.path]);
    save(files.filter((x) => x.path !== f.path));
  }

  return (
    <Popover
      label={tr("{name}: {n} archivos", { name: L(field.label), n: files.length })}
      className="w-72"
      trigger={() => (
        <span className={cn(cellBtn, "gap-1.5 hover:bg-(--surface-subtle)", (pending || busy) && "opacity-50")}>
          {files.length === 0 ? (
            <span className="text-(--ink-muted)/60">—</span>
          ) : (
            <>
              <svg className="size-3.5 shrink-0 text-(--ink-muted)" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
                <path d="M13 7l-5.5 5.5a1.5 1.5 0 0 0 2 2L15 9a3 3 0 0 0-4-4l-5.5 5.5a4.5 4.5 0 0 0 6.4 6.4L16 13" strokeLinecap="round" />
              </svg>
              <span className="truncate text-(--ink)">{files.length === 1 ? files[0].name : tr("{n} archivos", { n: files.length })}</span>
            </>
          )}
        </span>
      )}
    >
      {() => (
        <>
          <MenuLabel>{tr("Archivos")}</MenuLabel>
          {files.length === 0 && <p className="px-2.5 pb-2 text-xs text-(--ink-muted)">{tr("Aún no hay archivos.")}</p>}
          {files.map((f) => (
            <div key={f.path} className="group/file flex items-center gap-2 rounded-lg px-2.5 py-1.5 hover:bg-(--surface-subtle)">
              <button type="button" onClick={() => open(f)} className="min-w-0 flex-1 truncate text-left text-xs text-(--ink) underline-offset-2 hover:underline">
                {f.name}
              </button>
              <span className="shrink-0 text-xs text-(--ink-muted)">{Math.max(1, Math.round(f.size / 1024))} KB</span>
              <button type="button" onClick={() => remove(f)} aria-label={`Quitar ${f.name}`} className="shrink-0 text-xs text-(--ink-muted) opacity-0 hover:text-danger group-hover/file:opacity-100">
                ✕
              </button>
            </div>
          ))}
          <div className="mt-1 border-t border-(--border-card) px-1.5 pt-2">
            <input ref={input} type="file" multiple className="hidden" onChange={(e) => upload(e.target.files)} />
            <button
              type="button"
              disabled={busy}
              onClick={() => input.current?.click()}
              className="w-full rounded-lg bg-(--surface-subtle) px-3 py-2 text-xs font-medium text-(--ink) hover:brightness-95 disabled:opacity-50"
            >
              {busy ? tr("Subiendo…") : tr("Subir archivo")}
            </button>
          </div>
        </>
      )}
    </Popover>
  );
}

const DAY_MS = 86_400_000;

/**
 * Próximo seguimiento como chip (estilo Pipedrive): rojo si ya se pasó, verde si es hoy,
 * neutro con el día si viene después y «Agendar» si no tiene fecha.
 */
function FollowUpChip({ date, today, state, canEdit }: { date: string | null; today: string; state: "none" | "overdue" | "today" | "upcoming"; canEdit: boolean }) {
  const tr = useTr(CRM_BOARD);
  const L = useTrLoose(CRM_CONFIG);
  const locale = useLocale();
  if (state === "none" || !date) {
    return canEdit ? (
      <span className="inline-flex items-center gap-1 rounded-full border border-dashed border-(--border-card) px-2 py-0.5 text-xs text-(--ink-muted) opacity-70 transition-opacity group-hover/cell:opacity-100">
        <svg className="size-3" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden><path d="M10 4v12M4 10h12" strokeLinecap="round" /></svg>
        {tr("Agendar")}
      </span>
    ) : (
      <span className="text-(--ink-muted)/60">—</span>
    );
  }
  const days = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`)) / DAY_MS);
  const label = state === "overdue" ? tr("Vencido · {n} d", { n: days }) : state === "today" ? tr("Hoy") : new Intl.DateTimeFormat(INTL_LOCALE[locale], { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`)).replace(".", "");
  return (
    <span
      title={date}
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium tabular-nums",
        state === "overdue" && "bg-danger/10 text-danger",
        state === "today" && "bg-ok/10 text-ok",
        state === "upcoming" && "bg-(--surface-subtle) text-(--ink)",
      )}
    >
      {state === "overdue" && <span className="size-1.5 rounded-full bg-danger" aria-hidden />}
      {label}
    </span>
  );
}


/** Etiqueta de color como las de Monday (texto blanco u oscuro según el fondo). */
export function OptionTag({ label, color, className }: { label: string; color: string | null; className?: string }) {
  if (!color) return <span className={cn("truncate rounded-md bg-(--surface-subtle) px-2 py-1 text-xs font-medium text-(--ink)", className)}>{label}</span>;
  return (
    <span
      className={cn("block w-full truncate rounded-md px-2 py-1 text-center text-xs font-medium", className)}
      style={{ backgroundColor: color, color: isLight(color) ? "#1F1F1F" : "#FFFFFF" }}
    >
      {label}
    </span>
  );
}

function isLight(hex: string): boolean {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return 0.299 * r + 0.587 * g + 0.114 * b > 170;
}


/** Selector de etiquetas como el de Monday: todas las opciones a la vista, con su color. */
function OptionPicker({
  label,
  options,
  value,
  onPick,
  onClose,
}: {
  label: string;
  options: { code: string; label: string; color?: string | null }[];
  value: string | null;
  onPick: (code: string) => void;
  onClose: () => void;
}) {
  // El panel va en un portal al <body>: la tabla tiene scroll y los grupos se mueven con transform
  // (un panel dentro de la celda quedaba recortado o desaparecía).
  const anchor = useRef<HTMLSpanElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useLayoutEffect(() => {
    const cell = anchor.current?.parentElement?.getBoundingClientRect();
    if (!cell) return;
    const width = 352;
    const height = 52 + Math.ceil(options.length / 2) * 34;
    const left = Math.max(8, Math.min(cell.left, window.innerWidth - width - 12));
    const top = cell.bottom + height + 8 > window.innerHeight ? Math.max(8, cell.top - height - 4) : cell.bottom + 4;
    setPos({ top, left });
  }, [options.length]);

  useEffect(() => {
    panel.current?.focus();
    const outside = (e: PointerEvent) => {
      if (!panel.current?.contains(e.target as Node)) closeRef.current();
    };
    const close = () => closeRef.current();
    document.addEventListener("pointerdown", outside, true);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, []);

  const body = (
    <div
      ref={panel}
      role="listbox"
      aria-label={label}
      tabIndex={-1}
      onKeyDown={(e) => e.key === "Escape" && onClose()}
      className="fixed z-[90] w-[22rem] rounded-xl border border-(--border-card) bg-white p-3 shadow-(--shadow-floating) outline-none"
      style={{ top: pos?.top ?? -9999, left: pos?.left ?? -9999, visibility: pos ? "visible" : "hidden", animation: "maya-fade-up 160ms ease-out" }}
    >
      <div className="grid grid-cols-2 gap-1.5">
        {options.map((o) => (
          <button
            key={o.code}
            type="button"
            role="option"
            aria-selected={o.code === value}
            onClick={() => onPick(o.code)}
            className={cn("rounded-md transition-transform hover:scale-[1.02] focus-visible:outline-2 focus-visible:outline-offset-1", o.code === value && "ring-2 ring-(--ink)/40 ring-offset-1")}
          >
            <OptionTag label={o.label} color={o.color ?? null} className="py-1.5" />
          </button>
        ))}
      </div>
      {value && (
        <button type="button" onClick={() => onPick("")} className="mt-2 w-full rounded-md px-2 py-1 text-xs text-(--ink-muted) hover:bg-(--surface-subtle)">
          Quitar
        </button>
      )}
    </div>
  );
  return (
    <>
      <span ref={anchor} className="block h-7" aria-hidden />
      {typeof document !== "undefined" && createPortal(body, document.body)}
    </>
  );
}
