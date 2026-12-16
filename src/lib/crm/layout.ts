import { z } from "zod";
import { fieldsFor, stagesFor, type CrmKind, type FieldDef, type StageDef } from "./config";

/**
 * Personalización de los tableros (tabla crm_board_settings), solo para crm.config.manage:
 * orden, nombre y color de los grupos; orden, nombre, visibilidad y grupos de cada columna;
 * columnas propias. Las etapas (códigos) no cambian: las usan las automatizaciones.
 */

export const CUSTOM_TYPES = [
  { code: "text", label: "Texto", hint: "Texto corto" },
  { code: "dropdown", label: "Lista de opciones", hint: "Opciones que tú defines; una o varias" },
  { code: "number", label: "Número", hint: "Cantidades, m², piezas" },
  { code: "money", label: "Dinero (MXN)", hint: "Montos en pesos" },
  { code: "date", label: "Fecha", hint: "Una fecha" },
  { code: "bool", label: "Sí / No", hint: "Casilla" },
  { code: "rating", label: "Calificación", hint: "1 a 5 estrellas" },
  { code: "phone", label: "Teléfono", hint: "Abre llamada o WhatsApp" },
  { code: "email", label: "Correo", hint: "Abre el correo" },
  { code: "link", label: "Enlace", hint: "Drive, planos, Instagram…" },
  { code: "file", label: "Archivo", hint: "PDF, fotos (máx. 10 MB)" },
] as const;
export type CustomType = (typeof CUSTOM_TYPES)[number]["code"];

export const STAGE_COLORS = ["#7E7C77", "#C9A227", "#2F6FB2", "#2E8B57", "#B4473C", "#7A4FB0", "#1F1F1F", "#C26A2E", "#3A8C8C", "#B0528A"];

const HEX = /^#[0-9a-fA-F]{6}$/;
const KEY = /^[a-z0-9_]{1,44}$/;
const CUSTOM_KEY = /^c_[a-z0-9_]{1,40}$/;

export const layoutSchema = z.object({
  stages: z
    .array(z.object({ code: z.string().regex(KEY), label: z.string().trim().min(1).max(40).optional(), color: z.string().regex(HEX).optional() }))
    .max(20)
    .default([]),
  columns: z
    .array(
      z.object({
        key: z.string().regex(KEY),
        label: z.string().trim().min(1).max(40).optional(),
        hidden: z.boolean().optional(),
        /** null = todos los grupos; lista = solo esos grupos; sin definir = como viene de fábrica. */
        stages: z.array(z.string().regex(KEY)).max(20).nullable().optional(),
      }),
    )
    .max(60)
    .default([]),
  custom: z
    .array(
      z.object({
        key: z.string().regex(CUSTOM_KEY),
        label: z.string().trim().min(1).max(40),
        type: z.enum(["text", "number", "money", "date", "bool", "dropdown", "rating", "phone", "email", "link", "file"]),
        options: z.array(z.string().trim().min(1).max(40)).max(30).optional(),
        multiple: z.boolean().optional(),
      }),
    )
    .max(30)
    .default([]),
  /**
   * Papelera de columnas (como Monday): al eliminar, la columna se va aquí y se puede restaurar con sus datos
   * durante TRASH_DAYS días. Pasado ese plazo (o con «Eliminar definitivamente») ya no se puede restaurar.
   */
  trash: z
    .array(
      z.object({
        key: z.string().regex(KEY),
        label: z.string().trim().min(1).max(40),
        deletedAt: z.string().datetime(),
        deletedBy: z.string().max(80).optional(),
        permanent: z.boolean().optional(),
        /** Definición de la columna propia, para restaurarla tal cual. */
        def: z
          .object({
            key: z.string().regex(CUSTOM_KEY),
            label: z.string().trim().min(1).max(40),
            type: z.enum(["text", "number", "money", "date", "bool", "dropdown", "rating", "phone", "email", "link", "file"]),
            options: z.array(z.string().trim().min(1).max(40)).max(30).optional(),
            multiple: z.boolean().optional(),
          })
          .optional(),
      }),
    )
    .max(120)
    .default([]),
});
export type BoardLayout = z.infer<typeof layoutSchema>;

export const EMPTY_LAYOUT: BoardLayout = { stages: [], columns: [], custom: [], trash: [] };

export const TRASH_DAYS = 30;
const DAY = 86_400_000;

export type TrashEntry = BoardLayout["trash"][number];

/** Días que le quedan en la papelera (0 = ya no se puede restaurar). */
export function trashDaysLeft(entry: TrashEntry, now = Date.now()): number {
  if (entry.permanent) return 0;
  return Math.max(0, Math.ceil((Date.parse(entry.deletedAt) + TRASH_DAYS * DAY - now) / DAY));
}

/** Lo que se puede restaurar todavía. */
export function restorableTrash(layout: BoardLayout, now = Date.now()): TrashEntry[] {
  return layout.trash.filter((t) => trashDaysLeft(t, now) > 0);
}

export function parseLayout(raw: unknown): BoardLayout {
  const r = layoutSchema.safeParse(raw ?? {});
  return r.success ? r.data : EMPTY_LAYOUT;
}

export type BoardColumn = FieldDef & { custom?: CustomType; hidden: boolean; defaultLabel: string };

/** Etapas en el orden y con los nombres/colores elegidos. */
export function resolveStages(kind: CrmKind, layout: BoardLayout): StageDef[] {
  // En Leads, el grupo «5 Deal» ya no se muestra: el lead convertido se queda en «Calificado» con su marca de Deal.
  const base = stagesFor(kind).filter((s) => !(kind === "lead" && s.code === "deal"));
  const order = layout.stages.map((s) => s.code).filter((c) => base.some((b) => b.code === c));
  const rest = base.filter((b) => !order.includes(b.code)).map((b) => b.code);
  return [...order, ...rest].map((code) => {
    const b = base.find((s) => s.code === code)!;
    const o = layout.stages.find((s) => s.code === code);
    return { ...b, label: o?.label ?? b.label, color: o?.color ?? b.color };
  });
}

/** Todas las columnas (de fábrica y propias) en orden, con su configuración. */
export function resolveColumns(kind: CrmKind, layout: BoardLayout): BoardColumn[] {
  const deleted = new Set(layout.trash.map((t) => t.key));
  const builtIn: BoardColumn[] = fieldsFor(kind)
    .filter((f) => !f.detailOnly && !deleted.has(f.key))
    .map((f) => ({ ...f, hidden: Boolean(f.hiddenByDefault), defaultLabel: f.label }));
  const custom: BoardColumn[] = layout.custom.map((c) => ({
    key: c.key,
    label: c.label,
    defaultLabel: c.label,
    type: c.type,
    custom: c.type,
    options: c.options,
    multiple: c.multiple,
    width: c.type === "bool" ? "w-24" : c.type === "rating" ? "w-32" : c.type === "file" || c.type === "dropdown" ? "w-44" : "w-36",
    hidden: false,
  }));
  const all = [...builtIn, ...custom];
  const ordered = [
    ...layout.columns.map((c) => all.find((a) => a.key === c.key)).filter((c): c is BoardColumn => Boolean(c)),
    ...all.filter((a) => !layout.columns.some((c) => c.key === a.key)),
  ];
  return ordered.map((col) => {
    const o = layout.columns.find((c) => c.key === col.key);
    if (!o) return col;
    return {
      ...col,
      label: o.label ?? col.label,
      hidden: o.hidden ?? col.hidden,
      stages: o.stages === undefined ? col.stages : (o.stages ?? undefined),
    };
  });
}

export function columnsForStage(columns: BoardColumn[], stage: string): BoardColumn[] {
  return columns.filter((c) => !c.hidden && (!c.stages || c.stages.includes(stage)));
}

// ---------------------------------------------------------------------------
// Cambios (funciones puras: devuelven un layout nuevo)
// ---------------------------------------------------------------------------
function withStages(kind: CrmKind, layout: BoardLayout) {
  return resolveStages(kind, layout).map((s) => {
    const o = layout.stages.find((x) => x.code === s.code);
    return { code: s.code, ...(o?.label ? { label: o.label } : {}), ...(o?.color ? { color: o.color } : {}) };
  });
}

function withColumns(kind: CrmKind, layout: BoardLayout) {
  return resolveColumns(kind, layout).map((c) => layout.columns.find((x) => x.key === c.key) ?? { key: c.key });
}

export function reorderStages(kind: CrmKind, layout: BoardLayout, codes: string[]): BoardLayout {
  const current = withStages(kind, layout);
  const next = codes.map((c) => current.find((s) => s.code === c)).filter((s): s is (typeof current)[number] => Boolean(s));
  return { ...layout, stages: [...next, ...current.filter((s) => !codes.includes(s.code))] };
}

export function updateStage(kind: CrmKind, layout: BoardLayout, code: string, patch: { label?: string; color?: string }): BoardLayout {
  const defaults = stagesFor(kind).find((s) => s.code === code);
  return {
    ...layout,
    stages: withStages(kind, layout).map((s) => {
      if (s.code !== code) return s;
      const label = patch.label !== undefined ? patch.label.trim() : s.label;
      const color = patch.color ?? s.color;
      return {
        code,
        ...(label && label !== defaults?.label ? { label } : {}),
        ...(color && color !== defaults?.color ? { color } : {}),
      };
    }),
  };
}

export function moveColumn(kind: CrmKind, layout: BoardLayout, key: string, beforeKey: string | null): BoardLayout {
  const cols = withColumns(kind, layout);
  const item = cols.find((c) => c.key === key);
  if (!item || key === beforeKey) return layout;
  const rest = cols.filter((c) => c.key !== key);
  const idx = beforeKey ? rest.findIndex((c) => c.key === beforeKey) : -1;
  if (idx < 0) rest.push(item);
  else rest.splice(idx, 0, item);
  return { ...layout, columns: rest };
}

export function updateColumn(
  kind: CrmKind,
  layout: BoardLayout,
  key: string,
  patch: { label?: string; hidden?: boolean; stages?: string[] | null },
): BoardLayout {
  const isCustom = layout.custom.some((c) => c.key === key);
  return {
    ...layout,
    custom: isCustom && patch.label ? layout.custom.map((c) => (c.key === key ? { ...c, label: patch.label!.trim() } : c)) : layout.custom,
    columns: withColumns(kind, layout).map((c) => {
      if (c.key !== key) return c;
      const next = { ...c, ...patch };
      if (patch.label !== undefined) {
        const base = fieldsFor(kind).find((f) => f.key === key)?.label;
        if (isCustom || patch.label.trim() === base) delete next.label;
        else next.label = patch.label.trim();
      }
      // Guardar «visible» solo si de entrada estaría oculta (ADR-085); si no, se deja el valor de fábrica.
      if (patch.hidden === false && !fieldsFor(kind).find((f) => f.key === key)?.hiddenByDefault) delete next.hidden;
      return next;
    }),
  };
}

export function addCustomColumn(
  kind: CrmKind,
  layout: BoardLayout,
  label: string,
  type: CustomType,
  stages: string[] | null,
  extra: { options?: string[]; multiple?: boolean } = {},
): { layout: BoardLayout; key: string } {
  const slug =
    label
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 30) || "columna";
  let key = `c_${slug}`;
  for (let i = 2; layout.custom.some((c) => c.key === key); i++) key = `c_${slug}_${i}`;
  const options = type === "dropdown" ? (extra.options ?? []).map((o) => o.trim()).filter(Boolean).slice(0, 30) : undefined;
  const next: BoardLayout = {
    ...layout,
    custom: [...layout.custom, { key, label: label.trim(), type, ...(options ? { options, multiple: Boolean(extra.multiple) } : {}) }],
  };
  return { key, layout: { ...next, columns: [...withColumns(kind, next).filter((c) => c.key !== key), { key, stages }] } };
}

/** Cambia las opciones de una columna de lista. */
export function setColumnOptions(layout: BoardLayout, key: string, options: string[], multiple?: boolean): BoardLayout {
  const clean = [...new Set(options.map((o) => o.trim()).filter(Boolean))].slice(0, 30);
  return { ...layout, custom: layout.custom.map((c) => (c.key === key ? { ...c, options: clean, ...(multiple === undefined ? {} : { multiple }) } : c)) };
}

/** Quita una columna propia del tablero (los valores guardados se conservan en el registro). */
/** Elimina una columna (propia o de fábrica): se va a la papelera con su configuración; los datos no se tocan. */
export function deleteColumn(kind: CrmKind, layout: BoardLayout, key: string, by?: string, now = new Date()): BoardLayout {
  const col = resolveColumns(kind, layout).find((c) => c.key === key);
  if (!col) return layout;
  const def = layout.custom.find((c) => c.key === key);
  const entry: TrashEntry = { key, label: col.label, deletedAt: now.toISOString(), ...(by ? { deletedBy: by } : {}), ...(def ? { def } : {}) };
  return {
    ...layout,
    custom: layout.custom.filter((c) => c.key !== key),
    trash: [entry, ...pruneTrash(layout.trash, now.getTime()).filter((t) => t.key !== key)],
  };
}

/** Regresa una columna de la papelera, con sus datos, en el mismo lugar donde estaba. */
export function restoreColumn(layout: BoardLayout, key: string, now = Date.now()): BoardLayout {
  const entry = layout.trash.find((t) => t.key === key);
  if (!entry || trashDaysLeft(entry, now) === 0) return layout;
  return {
    ...layout,
    custom: entry.def ? [...layout.custom.filter((c) => c.key !== key), entry.def] : layout.custom,
    columns: layout.columns.map((c) => (c.key === key ? { ...c, hidden: false } : c)),
    trash: layout.trash.filter((t) => t.key !== key),
  };
}

/** «Eliminar definitivamente»: ya no se puede restaurar. */
export function purgeColumn(layout: BoardLayout, key: string): BoardLayout {
  return { ...layout, trash: layout.trash.map((t) => (t.key === key ? { ...t, permanent: true } : t)) };
}

/**
 * Vencidas: las propias se quitan de la lista (su definición se pierde); las de fábrica se quedan marcadas
 * como definitivas para que no vuelvan a aparecer.
 */
function pruneTrash(trash: TrashEntry[], now: number): TrashEntry[] {
  return trash.flatMap((t) => {
    if (trashDaysLeft(t, now) > 0) return [t];
    if (t.def) return [];
    return [{ key: t.key, label: t.label, deletedAt: t.deletedAt, permanent: true }];
  });
}

/** Compatibilidad: quitar una columna propia = mandarla a la papelera. */
export function removeCustomColumn(layout: BoardLayout, key: string): BoardLayout {
  const def = layout.custom.find((c) => c.key === key);
  if (!def) return layout;
  return {
    ...layout,
    custom: layout.custom.filter((c) => c.key !== key),
    trash: [{ key, label: def.label, deletedAt: new Date().toISOString(), def }, ...layout.trash.filter((t) => t.key !== key)],
  };
}

export type FileRef = { path: string; name: string; size: number };

/** Valor de una columna propia escrito por la persona → valor que se guarda. */
export function parseCustomValue(
  type: CustomType,
  raw: unknown,
  def: { options?: string[]; multiple?: boolean } = {},
): { ok: true; value: unknown } | { ok: false; error: string } {
  const text = typeof raw === "string" ? raw.trim() : raw;
  const empty = text === "" || text === null || text === undefined || (Array.isArray(text) && text.length === 0);
  switch (type) {
    case "bool":
      return { ok: true, value: text === true || text === "true" || text === "on" };
    case "number":
    case "money": {
      if (empty) return { ok: true, value: null };
      const n = Number(String(text).replace(/[$,\s]/g, ""));
      return Number.isFinite(n) ? { ok: true, value: n } : { ok: false, error: "Escribe un número." };
    }
    case "rating": {
      if (empty) return { ok: true, value: null };
      const n = Number(text);
      return Number.isInteger(n) && n >= 0 && n <= 5 ? { ok: true, value: n || null } : { ok: false, error: "Calificación de 1 a 5." };
    }
    case "date":
      if (empty) return { ok: true, value: null };
      return /^\d{4}-\d{2}-\d{2}$/.test(String(text)) ? { ok: true, value: String(text) } : { ok: false, error: "Fecha inválida." };
    case "dropdown": {
      if (empty) return { ok: true, value: null };
      const values = (Array.isArray(text) ? text : [text]).map(String);
      const allowed = def.options ?? [];
      if (values.some((v) => !allowed.includes(v))) return { ok: false, error: "Esa opción no existe en la lista." };
      return { ok: true, value: def.multiple ? values : values[0] };
    }
    case "email":
      if (empty) return { ok: true, value: null };
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(text)) ? { ok: true, value: String(text).toLowerCase() } : { ok: false, error: "Correo inválido." };
    case "phone": {
      if (empty) return { ok: true, value: null };
      const s = String(text).replace(/[^\d+]/g, "");
      return s.replace(/\D/g, "").length >= 8 ? { ok: true, value: s } : { ok: false, error: "Teléfono inválido." };
    }
    case "link": {
      if (empty) return { ok: true, value: null };
      const s = String(text);
      const url = /^https?:\/\//i.test(s) ? s : `https://${s}`;
      try {
        new URL(url);
        return url.length <= 500 ? { ok: true, value: url } : { ok: false, error: "Enlace demasiado largo." };
      } catch {
        return { ok: false, error: "Enlace inválido." };
      }
    }
    case "file": {
      if (empty) return { ok: true, value: null };
      const list = Array.isArray(text) ? text : [];
      const okList = list.every(
        (f) => f && typeof f === "object" && typeof (f as FileRef).path === "string" && /^(lead|deal)\/[0-9a-f-]{36}\//.test((f as FileRef).path),
      );
      return okList && list.length <= 20 ? { ok: true, value: list } : { ok: false, error: "Archivos inválidos." };
    }
    default: {
      if (empty) return { ok: true, value: null };
      const s = String(text);
      return s.length <= 200 ? { ok: true, value: s } : { ok: false, error: "Máximo 200 caracteres." };
    }
  }
}
