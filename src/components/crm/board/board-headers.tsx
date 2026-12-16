"use client";

import { colMax } from "@/lib/crm/display";

import { useState } from "react";
import { ToolLabel } from "./board-toolbar";
import { Button, cn, useConfirm } from "@/components/ui";
import type { StageDef } from "@/lib/crm/config";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { CRM_BOARD } from "@/lib/i18n/phrases/crm-board";
import { CRM_CONFIG } from "@/lib/i18n/phrases/crm-config";
import { CUSTOM_TYPES, STAGE_COLORS, TRASH_DAYS, trashDaysLeft, type BoardColumn, type CustomType, type TrashEntry } from "@/lib/crm/layout";
import { MenuDivider, MenuItem, MenuLabel, Popover } from "./popover";

const dots = (
  <svg className="size-4" viewBox="0 0 20 20" fill="currentColor" aria-hidden>
    <circle cx="4" cy="10" r="1.6" />
    <circle cx="10" cy="10" r="1.6" />
    <circle cx="16" cy="10" r="1.6" />
  </svg>
);

const smallInput =
  "h-8 w-full rounded-lg border border-(--maya-border-soft) bg-white px-2.5 text-xs text-(--ink) outline-none focus:border-(--maya-neutral-black)/40 focus:ring-2 focus:ring-(--maya-neutral-black)/10";

function InlineRename({ value, onSave, onCancel }: { value: string; onSave: (v: string) => void; onCancel: () => void }) {
  const tr = useTr(CRM_BOARD);
  const L = useTrLoose(CRM_CONFIG);
  const [draft, setDraft] = useState(value);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (draft.trim()) onSave(draft.trim());
      }}
      onClick={(e) => e.stopPropagation()}
      className="flex items-center gap-1"
    >
      <input
        autoFocus
        value={draft}
        maxLength={40}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && onCancel()}
        onBlur={() => (draft.trim() && draft.trim() !== value ? onSave(draft.trim()) : onCancel())}
        className={cn(smallInput, "h-7 w-40 normal-case tracking-normal")}
        aria-label={tr("Nuevo nombre")}
      />
    </form>
  );
}

/** Cabecera de grupo: nombre, color y orden (solo administración y gerencia). */
export function GroupTitle({
  stage,
  count,
  canManage,
  onRename,
  onColor,
  onMove,
  isFirst,
  isLast,
}: {
  stage: StageDef;
  count: number;
  canManage: boolean;
  onRename: (label: string) => void;
  onColor: (color: string) => void;
  onMove: (dir: -1 | 1) => void;
  isFirst: boolean;
  isLast: boolean;
}) {
  const tr = useTr(CRM_BOARD);
  const L = useTrLoose(CRM_CONFIG);
  const [editing, setEditing] = useState(false);
  return (
    <div className="flex min-w-0 items-center gap-2">
      <span className="text-xs font-medium tabular-nums text-(--ink-muted)">{stage.number}</span>
      {editing ? (
        <InlineRename
          value={stage.label}
          onCancel={() => setEditing(false)}
          onSave={(v) => {
            setEditing(false);
            onRename(v);
          }}
        />
      ) : (
        <h3
          className="truncate text-sm font-medium"
          style={{ color: stage.color }}
          onDoubleClick={(e) => {
            if (!canManage) return;
            e.stopPropagation();
            setEditing(true);
          }}
        >
          {L(stage.label)}
        </h3>
      )}
      <span className="rounded-full bg-(--surface-subtle) px-2 py-0.5 text-xs font-medium tabular-nums text-(--ink-muted)">{count}</span>
      {canManage && !editing && (
        <span onClick={(e) => e.stopPropagation()} className="opacity-0 transition-opacity group-hover/section:opacity-100 focus-within:opacity-100">
          <Popover
            label={tr("Opciones del grupo {name}", { name: L(stage.label) })}
            trigger={() => <span className="flex size-7 items-center justify-center rounded-full text-(--ink-muted) hover:bg-(--surface-subtle) hover:text-(--ink)">{dots}</span>}
          >
            {(close) => (
              <>
                <MenuItem
                  onClick={() => {
                    close();
                    setEditing(true);
                  }}
                >
                  Cambiar nombre
                </MenuItem>
                <MenuItem disabled={isFirst} onClick={() => (close(), onMove(-1))}>
                  Subir grupo
                </MenuItem>
                <MenuItem disabled={isLast} onClick={() => (close(), onMove(1))}>
                  Bajar grupo
                </MenuItem>
                <MenuDivider />
                <MenuLabel>Color</MenuLabel>
                <div className="grid grid-cols-5 gap-1.5 px-2.5 pb-2">
                  {STAGE_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      aria-label={tr("Color {c}", { c })}
                      onClick={() => (close(), onColor(c))}
                      style={{ backgroundColor: c }}
                      className={cn("size-6 rounded-full transition-transform hover:scale-110", c.toLowerCase() === stage.color.toLowerCase() && "ring-2 ring-(--ink) ring-offset-2")}
                    />
                  ))}
                </div>
                <p className="px-2.5 pb-1 text-xs leading-snug text-(--ink-muted)">{tr("Las etapas no se borran: las usan las reglas automáticas.")}</p>
              </>
            )}
          </Popover>
        </span>
      )}
    </div>
  );
}

/** Encabezado de columna: arrastrar para reordenar y menú para nombre, grupos y visibilidad. */
export function ColumnHeader({
  column,
  stage,
  canManage,
  dragKey,
  onDragStart,
  onDropBefore,
  onRename,
  onScope,
  onHide,
  onRemove,
  onOptions,
}: {
  column: BoardColumn;
  stage: StageDef;
  canManage: boolean;
  dragKey: string | null;
  onDragStart: (key: string | null) => void;
  onDropBefore: (key: string) => void;
  onRename: (label: string) => void;
  onScope: (stages: string[] | null) => void;
  onHide: () => void;
  onRemove: () => void;
  onOptions: (options: string[], multiple?: boolean) => void;
}) {
  const tr = useTr(CRM_BOARD);
  const L = useTrLoose(CRM_CONFIG);
  const confirm = useConfirm();
  const [editing, setEditing] = useState(false);
  const [editingOptions, setEditingOptions] = useState(false);
  const [over, setOver] = useState(false);
  const onlyHere = column.stages?.length === 1 && column.stages[0] === stage.code;

  return (
    <th
      draggable={canManage && !editing && !editingOptions}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = "move";
        onDragStart(column.key);
      }}
      onDragEnd={() => {
        onDragStart(null);
        setOver(false);
      }}
      onDragOver={(e) => {
        if (!dragKey || dragKey === column.key) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        onDropBefore(column.key);
      }}
      className={cn(
        "group/col relative px-3 py-2.5",
        column.width,
        canManage && !editing && "cursor-grab active:cursor-grabbing",
        dragKey === column.key && "opacity-40",
        over && "shadow-[inset_3px_0_0_var(--maya-neutral-black)]",
      )}
      title={canManage ? tr("Arrastra para mover la columna") : L(column.label)}
      style={colMax(column.width)}
    >
      {editingOptions && (
        <OptionsDialog
          title={column.label}
          options={column.options ?? []}
          multiple={Boolean(column.multiple)}
          onCancel={() => setEditingOptions(false)}
          onSave={(opts, multiple) => {
            setEditingOptions(false);
            onOptions(opts, multiple);
          }}
        />
      )}
      {editing ? (
        <InlineRename
          value={column.label}
          onCancel={() => setEditing(false)}
          onSave={(v) => {
            setEditing(false);
            onRename(v);
          }}
        />
      ) : (
        <div className={cn("flex items-center gap-1", column.type === "money" && "justify-end")}>
          <span className="min-w-0 truncate">{L(column.short && column.label === column.defaultLabel ? column.short : column.label)}</span>
          {column.custom && <span className="rounded bg-(--surface-subtle) px-1 text-xs text-(--ink-muted)">{tr("propia")}</span>}
          {canManage && (
            <span className="opacity-0 transition-opacity group-hover/col:opacity-100 focus-within:opacity-100">
              <Popover label={tr("Opciones de la columna {name}", { name: L(column.label) })} trigger={() => <span className="flex size-6 items-center justify-center rounded-full text-(--ink-muted) hover:bg-(--surface-subtle) hover:text-(--ink)">{dots}</span>}>
                {(close) => (
                  <>
                    <MenuItem onClick={() => (close(), setEditing(true))}>{tr("Cambiar nombre")}</MenuItem>
                    {column.custom === "dropdown" && <MenuItem onClick={() => (close(), setEditingOptions(true))}>{tr("Editar opciones de la lista")}</MenuItem>}
                    <MenuDivider />
                    <MenuLabel>{tr("Mostrar en")}</MenuLabel>
                    <MenuItem onClick={() => (close(), onScope(null))}>
                      <Check on={!column.stages} /> {tr("Todos los grupos")}
                    </MenuItem>
                    <MenuItem onClick={() => (close(), onScope([stage.code]))}>
                      <Check on={onlyHere} /> {tr("Solo «{name}»", { name: L(stage.label) })}
                    </MenuItem>
                    {column.stages && !onlyHere && (
                      <MenuItem onClick={() => (close(), onScope(column.stages!.filter((s) => s !== stage.code)))}>{tr("Quitar de «{name}»", { name: L(stage.label) })}</MenuItem>
                    )}
                    <MenuDivider />
                    <MenuItem onClick={() => (close(), onHide())}>{tr("Ocultar en todo el tablero")}</MenuItem>
                    <MenuDivider />
                    <MenuItem
                      tone="danger"
                      onClick={() => {
                        close();
                        void confirm({
                          title: tr("¿Eliminar «{name}»?", { name: L(column.label) }),
                          body: tr("La columna se va a la papelera por 30 días. Ahí puedes restaurarla con todos sus datos."),
                          confirmLabel: tr("Eliminar"),
                          tone: "danger",
                        }).then((ok) => ok && onRemove());
                      }}
                    >
                      {tr("Eliminar columna")}
                    </MenuItem>
                  </>
                )}
              </Popover>
            </span>
          )}
        </div>
      )}
    </th>
  );
}

function Check({ on }: { on: boolean }) {
  return <span className={cn("w-3 text-center", on ? "text-(--ink)" : "text-transparent")}>✓</span>;
}

/** Botón «+» al final de los encabezados: nueva columna propia. */
export function AddColumn({
  stage,
  onAdd,
}: {
  stage: StageDef;
  onAdd: (label: string, type: CustomType, stages: string[] | null, extra: { options?: string[]; multiple?: boolean }) => void;
}) {
  const tr = useTr(CRM_BOARD);
  const L = useTrLoose(CRM_CONFIG);
  const [label, setLabel] = useState("");
  const [type, setType] = useState<CustomType>("text");
  const [scope, setScope] = useState<"all" | "here">("all");
  const [optionsText, setOptionsText] = useState("");
  const [multiple, setMultiple] = useState(false);
  const options = optionsText.split(/[\n,]/).map((o) => o.trim()).filter(Boolean);
  return (
    <Popover
      label={tr("Agregar columna")}
      align="right"
      className="w-64 p-3"
      trigger={() => <span className="flex size-7 items-center justify-center rounded-full text-base leading-none text-(--ink-muted) hover:bg-(--surface-subtle) hover:text-(--ink)">+</span>}
    >
      {(close) => (
        <form
          className="space-y-2.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (!label.trim()) return;
            if (type === "dropdown" && options.length === 0) return;
            onAdd(label.trim(), type, scope === "all" ? null : [stage.code], type === "dropdown" ? { options, multiple } : {});
            setLabel("");
            setOptionsText("");
            close();
          }}
        >
          <p className="text-xs font-medium text-(--ink)">{tr("Nueva columna")}</p>
          <input autoFocus value={label} maxLength={40} onChange={(e) => setLabel(e.target.value)} placeholder={tr("Ej. Metros m², Obra, Arquitecto…")} className={smallInput} aria-label={tr("Nombre de la columna")} />
          <select value={type} onChange={(e) => setType(e.target.value as CustomType)} className={smallInput} aria-label={tr("Tipo de dato")}>
            {CUSTOM_TYPES.map((t) => (
              <option key={t.code} value={t.code}>
                {L(t.label)}
              </option>
            ))}
          </select>
          <p className="-mt-1 text-xs text-(--ink-muted)">{L(CUSTOM_TYPES.find((t) => t.code === type)?.hint ?? "")}</p>
          {type === "dropdown" && (
            <div className="space-y-1.5">
              <textarea
                value={optionsText}
                onChange={(e) => setOptionsText(e.target.value)}
                rows={3}
                placeholder={tr("Una opción por línea\nMármol\nCuarzo\nGranito")}
                className={cn(smallInput, "h-auto py-1.5")}
                aria-label={tr("Opciones de la lista")}
              />
              <label className="flex items-center gap-2 text-xs text-(--ink-muted)">
                <input type="checkbox" checked={multiple} onChange={(e) => setMultiple(e.target.checked)} className="accent-(--maya-neutral-black)" />
                {tr("Permitir elegir varias")}
              </label>
            </div>
          )}
          <div className="flex gap-1 rounded-full bg-(--surface-subtle) p-1 text-xs">
            {(["all", "here"] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setScope(s)}
                className={cn("flex-1 truncate rounded-full px-2 py-1 font-medium", scope === s ? "bg-white text-(--ink) shadow-sm" : "text-(--ink-muted)")}
              >
                {s === "all" ? tr("Todos los grupos") : tr("Solo {name}", { name: L(stage.label) })}
              </button>
            ))}
          </div>
          <Button type="submit" size="sm" className="w-full" disabled={!label.trim() || (type === "dropdown" && options.length === 0)}>
            {tr("Agregar columna")}
          </Button>
        </form>
      )}
    </Popover>
  );
}

/** Panel de la barra superior: todas las columnas, para volver a mostrar las ocultas. */
export function ColumnsPanel({
  columns,
  onToggle,
  onReset,
  trash,
  onRestore,
  onPurge,
  personal,
}: {
  columns: BoardColumn[];
  onToggle: (key: string, hidden: boolean) => void;
  onReset: () => void;
  trash: TrashEntry[];
  onRestore: (key: string) => void;
  onPurge: (key: string) => void;
  /** Solo cambia lo que ve esta persona (sin papelera ni diseño del equipo). ADR-085. */
  personal?: boolean;
}) {
  const tr = useTr(CRM_BOARD);
  const L = useTrLoose(CRM_CONFIG);
  const confirm = useConfirm();
  const hidden = columns.filter((c) => c.hidden).length;
  const bin = trash.filter((t) => trashDaysLeft(t) > 0);
  return (
    <Popover
      label={tr("Columnas del tablero")}
      align="right"
      className="w-64"
      trigger={() => (
        <ToolLabel icon="eye" active={hidden > 0} count={hidden}>
          {tr("Columnas")}
        </ToolLabel>
      )}
    >
      {(close) => (
        <>
          <MenuLabel>{tr("Mostrar columnas")}</MenuLabel>
          <p className="px-2.5 pb-1 text-xs text-(--ink-muted)">{personal ? tr("Solo cambia lo que ves tú.") : tr("Cambia lo que ve todo el equipo.")}</p>
          {columns.map((c) => (
            <label key={c.key} className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-(--ink) hover:bg-(--surface-subtle)">
              <input type="checkbox" checked={!c.hidden} onChange={(e) => onToggle(c.key, !e.target.checked)} className="size-3.5 accent-(--maya-neutral-black)" />
              <span className="truncate">{L(c.label)}</span>
              {c.stages && <span className="ml-auto shrink-0 text-xs text-(--ink-muted)">{tr("algunos grupos")}</span>}
            </label>
          ))}
          {!personal && (
            <>
          <MenuDivider />
          <MenuLabel>{tr("Papelera")}{bin.length ? ` (${bin.length})` : ""}</MenuLabel>
          {bin.length === 0 ? (
            <p className="px-2.5 py-1.5 text-xs text-(--ink-muted)">{tr("Vacía. Las columnas eliminadas se quedan aquí {n} días.", { n: TRASH_DAYS })}</p>
          ) : (
            bin.map((t) => {
              const left = trashDaysLeft(t);
              return (
                <div key={t.key} className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs hover:bg-(--surface-subtle)">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-(--ink)">{L(t.label)}</span>
                    <span className="block text-xs text-(--ink-muted)">
                      {left === 1 ? tr("Queda 1 día") : tr("Quedan {n} días", { n: left })}
                    </span>
                  </span>
                  <button type="button" onClick={() => onRestore(t.key)} className="shrink-0 rounded-full px-2 py-0.5 font-medium text-(--ink) hover:bg-white">
                    {tr("Restaurar")}
                  </button>
                  <button
                    type="button"
                    aria-label={tr("Eliminar definitivamente {name}", { name: L(t.label) })}
                    title={tr("Eliminar definitivamente")}
                    onClick={() => {
                      void confirm({
                        title: tr("¿Eliminar «{name}» definitivamente?", { name: L(t.label) }),
                        body: tr("Ya no se podrá restaurar desde la papelera."),
                        confirmLabel: tr("Eliminar definitivamente"),
                        tone: "danger",
                      }).then((ok) => ok && onPurge(t.key));
                    }}
                    className="shrink-0 rounded-full px-1.5 py-0.5 text-danger hover:bg-white"
                  >
                    ✕
                  </button>
                </div>
              );
            })
          )}
            </>
          )}
          <MenuDivider />
          {personal ? (
            <MenuItem onClick={() => (close(), onReset())}>{tr("Volver a las columnas de entrada")}</MenuItem>
          ) : (
          <MenuItem
            tone="danger"
            onClick={() => {
              close();
              void confirm({
                title: tr("¿Volver al diseño original?"),
                body: tr("Se pierden nombres, colores y orden personalizados. Las columnas propias también se quitan."),
                confirmLabel: tr("Restablecer"),
                tone: "warning",
              }).then((ok) => ok && onReset());
            }}
          >
            {tr("Restablecer diseño original")}
          </MenuItem>
          )}
        </>
      )}
    </Popover>
  );
}

/** Editor de opciones de una columna de lista. */
function OptionsDialog({
  title,
  options,
  multiple,
  onCancel,
  onSave,
}: {
  title: string;
  options: string[];
  multiple: boolean;
  onCancel: () => void;
  onSave: (options: string[], multiple: boolean) => void;
}) {
  const tr = useTr(CRM_BOARD);
  const L = useTrLoose(CRM_CONFIG);
  const [text, setText] = useState(options.join("\n"));
  const [multi, setMulti] = useState(multiple);
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-(--maya-neutral-black)/20 p-4 normal-case tracking-normal" onMouseDown={onCancel}>
      <div onMouseDown={(e) => e.stopPropagation()} className="w-full max-w-sm cursor-default space-y-3 rounded-(--radius-card) bg-white p-5 text-left shadow-(--shadow-floating)">
        <p className="text-sm font-medium text-(--ink)">{tr("Opciones de «{name}»", { name: L(title) })}</p>
        <textarea autoFocus value={text} onChange={(e) => setText(e.target.value)} rows={7} className={cn(smallInput, "h-auto py-2 text-sm")} aria-label={tr("Opciones, una por línea")} />
        <p className="text-xs text-(--ink-muted)">{tr("Una opción por línea. Si quitas una, los registros que ya la tienen la conservan.")}</p>
        <label className="flex items-center gap-2 text-xs text-(--ink)">
          <input type="checkbox" checked={multi} onChange={(e) => setMulti(e.target.checked)} className="accent-(--maya-neutral-black)" />
          {tr("Permitir elegir varias")}
        </label>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onCancel}>
            {tr("Cancelar")}
          </Button>
          <Button size="sm" onClick={() => onSave(text.split("\n").map((o) => o.trim()).filter(Boolean), multi)}>
            {tr("Guardar")}
          </Button>
        </div>
      </div>
    </div>
  );
}
