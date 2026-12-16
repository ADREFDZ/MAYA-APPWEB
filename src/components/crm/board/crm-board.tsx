"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Button, EmptyState, InfoHint, Kpi, KpiRow, PageHeader, SegmentedControl, SlabStrip, cn, useConfirm } from "@/components/ui";
import { STALE_DAYS, colMax, daysBetween, followBucket, leadTitle, type FollowBucket } from "@/lib/crm/display";
import { FollowView } from "./follow-view";
import { AvatarGroup } from "@/components/ui/display";
import { Dialog } from "@/components/ui/overlay";
import { Icon } from "@/components/layout/icons";
import { SPRING, usePresence } from "@/lib/motion";
import { crmTopics, useRealtime } from "@/lib/realtime";
import { AddSplitButton, MoreMenu, PersonFilter, SearchToggle, ToolLabel } from "./board-toolbar";
import { FilterPanel } from "./filter-panel";
import { EMPTY_FILTERS, applyFilters, parseFilters, type BoardFilters } from "@/lib/crm/filters";
import { MenuSeparator } from "@/components/ui/menu";
import { useToast } from "@/components/ui/toast";
import { DEAL_STAGES, canMoveTo, daysSince, missingForStage, todayInMexico, type CrmKind, type StageDef } from "@/lib/crm/config";
import {
  EMPTY_LAYOUT,
  addCustomColumn,
  columnsForStage,
  moveColumn,
  deleteColumn,
  purgeColumn,
  restoreColumn,
  setColumnOptions,
  reorderStages,
  resolveColumns,
  resolveStages,
  updateColumn,
  updateStage,
  type BoardLayout,
} from "@/lib/crm/layout";
import { useLocale, useTr, useTrLoose } from "@/lib/i18n/client";
import { INTL_LOCALE } from "@/lib/i18n";
import { CRM_BOARD } from "@/lib/i18n/phrases/crm-board";
import { CRM_CONFIG } from "@/lib/i18n/phrases/crm-config";
import type { BoardAlert, CrmOption, Seller } from "@/lib/crm/data";
import Link from "next/link";
import { changeStage, createRecord, createView, deleteRecord, deleteView, saveLayout, updateView, type SavedView } from "@/app/(workspace)/crm/actions";
import { MenuItem, Popover } from "./popover";
import { EditableCell, displayValue, optionLabel, type CellContext, type Row } from "./cells";
import { AddColumn, ColumnHeader, ColumnsPanel, GroupTitle } from "./board-headers";
import { RecordDrawer } from "./record-drawer";
import { StageDialog, type StageRequest } from "./stage-dialog";
import { NewDealDialog } from "../projects";
import { StagePill } from "./stage-pill";

type Props = {
  kind: CrmKind;
  title: string;
  description?: string;
  initialRows: Row[];
  options: CrmOption[];
  sellers: Seller[];
  /** Nombres de todos los usuarios (responsables que no son vendedores). */
  names: Record<string, string>;
  alertsById: Record<string, BoardAlert[]>;
  layout: BoardLayout;
  /** Vistas guardadas de esta persona. */
  views?: SavedView[];
  currentUserId: string;
  /** Ve y asigna registros de todo el equipo (gerencia y dirección). */
  canSeeAll: boolean;
  /** Deals: puede cotizar (erp.orders.manage). */
  canQuote?: boolean;
  /** Puede cambiar grupos y columnas (administración y gerencia). */
  canManage: boolean;
};

const COLLAPSE_KEY = (kind: CrmKind) => `maya.crm.${kind}.collapsed.v3`;

/** Atajos de urgencia arriba del tablero (ADR-085). */
type Focus = FollowBucket | "sin_vendedor" | "estancado";
/** Avance de un deal: sus etapas abiertas y «Ganado» (Perdido no es un paso). */
const DEAL_PATH = DEAL_STAGES.filter((s) => s.code !== "perdida");

export function CrmBoard({ kind, title, description, initialRows, options, sellers, names, alertsById, layout: initialLayout, views: initialViews = [], currentUserId, canSeeAll, canManage, canQuote }: Props) {
  const router = useRouter();
  const tr = useTr(CRM_BOARD);
  const L = useTrLoose(CRM_CONFIG);
  const locale = useLocale();
  const params = useSearchParams();
  const [rows, setRows] = useState<Row[]>(initialRows);
  const [layout, setLayout] = useState<BoardLayout>(initialLayout);
  const [query, setQuery] = useState("");
  // Vista y filtros de ESTA persona (se recuerdan en su navegador; no cambian lo que ven los demás).
  const [tab, setTab] = useState<string>("table");
  const [mainFilters, setMainFilters] = useState<BoardFilters>(EMPTY_FILTERS);
  const [views, setViews] = useState<SavedView[]>(initialViews);
  const [viewDraft, setViewDraft] = useState<BoardFilters | null>(null);
  const [naming, setNaming] = useState<null | { mode: "create" | "rename" }>(null);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [openId, setOpenId] = useState<string | null>(params.get(kind));
  const openIdRef = useRef(openId);
  useEffect(() => {
    openIdRef.current = openId;
  }, [openId]);
  const [dialog, setDialog] = useState<StageRequest | null>(null);
  const [dealsVersion, setDealsVersion] = useState(0);
  const confirm = useConfirm();
  const [quick, setQuick] = useState<Record<string, string>>({});
  const [creating, setCreating] = useState<string | null>(null);
  const [dragCol, setDragCol] = useState<string | null>(null);
  const [dragRow, setDragRow] = useState<string | null>(null);
  const [dropStage, setDropStage] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const pendingRef = useRef(false);
  useEffect(() => {
    pendingRef.current = pending;
  }, [pending]);
  const toast = useToast();
  const [pulse, setPulse] = useState<Record<string, true>>({});
  const [focus, setFocus] = useState<Focus | null>(null);
  // Columnas que esta persona eligió ver u ocultar (solo en su navegador). Gerencia cambia las del equipo.
  const colsKey = `maya.crm.${kind}.cols.${currentUserId}`;
  const [myCols, setMyCols] = useState<Record<string, boolean>>({});
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(colsKey) ?? "null");
      if (saved && typeof saved === "object") setMyCols(saved);
    } catch {
      /* sin almacenamiento */
    }
  }, [colsKey]);
  function setMyCol(key: string, hidden: boolean | null) {
    setMyCols((prev) => {
      const next = { ...prev };
      if (hidden === null) delete next[key];
      else next[key] = hidden;
      try {
        localStorage.setItem(colsKey, JSON.stringify(next));
      } catch {
        /* ignorar */
      }
      return next;
    });
  }

  // Tiempo real: los cambios de los demás llegan fila por fila (sin recargar ni perder filtros).
  function markChanged(id: string) {
    setPulse((p) => ({ ...p, [id]: true }));
    window.setTimeout(() => setPulse((p) => {
      const next = { ...p };
      delete next[id];
      return next;
    }), 1800);
  }
  useRealtime<Row>(
    crmTopics(kind, currentUserId, canSeeAll),
    (change) => {
      if (change.op === "DELETE") {
        const id = change.old?.id;
        if (!id) return;
        setRows((prev) => prev.filter((r) => r.id !== id));
        return;
      }
      const rec = change.record;
      if (!rec) return;
      // Un vendedor deja de ver lo que se reasignó a otra persona.
      if (!canSeeAll && rec.owner_id !== currentUserId) {
        setRows((prev) => prev.filter((r) => r.id !== rec.id));
        return;
      }
      const mine = rec.updated_by === currentUserId || (change.op === "INSERT" && rec.created_by === currentUserId);
      // Mis propios cambios ya están en pantalla; mientras guardo algo, un eco atrasado no debe pisarlos.
      if (mine && change.op === "UPDATE" && pendingRef.current) return;
      setRows((prev) => {
        const i = prev.findIndex((r) => r.id === rec.id);
        if (i < 0) return [rec, ...prev];
        const next = prev.slice();
        // El aviso trae la fila sin sus datos ligados: se conservan (el contacto, solo si no cambió).
        next[i] = { ...prev[i], ...rec, deal: prev[i].deal, contact: rec.contact_id === prev[i].contact_id ? prev[i].contact : null };
        return next;
      });
      if (!mine) {
        markChanged(rec.id);
        if (change.op === "UPDATE" && openIdRef.current === rec.id) {
          const who = rec.updated_by ? names[String(rec.updated_by)] : null;
          toast.info(tr("{who} actualizó este {noun}.", { who: who ?? tr("Una automatización"), noun: kind === "lead" ? "lead" : "deal" }), { detail: tr("Ya ves la versión más reciente.") });
        }
      }
    },
    { onResync: () => router.refresh() },
  );
  const stateKey = `maya.crm.${kind}.state.${currentUserId}`;

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(stateKey) ?? "null");
      if (saved) {
        setMainFilters(parseFilters(saved.filters));
        if (typeof saved.tab === "string" && (saved.tab === "table" || saved.tab === "kanban" || saved.tab === "follow" || initialViews.some((v) => `v:${v.id}` === saved.tab))) setTab(saved.tab);
      }
    } catch {
      /* sin almacenamiento */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stateKey]);
  useEffect(() => {
    try {
      localStorage.setItem(stateKey, JSON.stringify({ filters: mainFilters, tab }));
    } catch {
      /* ignorar */
    }
  }, [stateKey, mainFilters, tab]);

  const activeView = tab.startsWith("v:") ? (views.find((v) => v.id === tab.slice(2)) ?? null) : null;
  const view: "table" | "kanban" | "follow" = activeView ? (activeView.config.view === "kanban" ? "kanban" : "table") : tab === "kanban" ? "kanban" : tab === "follow" ? "follow" : "table";
  const savedFilters = activeView ? parseFilters(activeView.config.filters) : null;
  const filters = activeView ? (viewDraft ?? savedFilters!) : mainFilters;
  const viewDirty = Boolean(activeView && viewDraft && JSON.stringify(viewDraft) !== JSON.stringify(savedFilters));
  const setFilters = (f: BoardFilters) => (activeView ? setViewDraft(f) : setMainFilters(f));
  const ownerFilter = filters.quick.owner_id ?? [];
  const filtering = Boolean(query.trim()) || filters.onlyAlerts || Object.values(filters.quick).some((v) => v.length) || filters.rules.some((r) => r.field);
  const singleOwner = ownerFilter.length === 1 && ownerFilter[0] !== "__vacio__" ? ownerFilter[0] : null;
  const singleOrigin = (filters.quick.origin ?? []).length === 1 ? filters.quick.origin![0] : undefined;

  function chooseTab(next: string) {
    setTab(next);
    setViewDraft(null);
  }
  function saveNewView(name: string) {
    start(async () => {
      const res = await createView(kind, name, { filters, view });
      if (!res.ok || !res.data) return flash("danger", res.ok ? tr("No se pudo guardar.") : res.error);
      setViews((prev) => [...prev, res.data!]);
      if (!activeView) setMainFilters(EMPTY_FILTERS);
      setViewDraft(null);
      setTab(`v:${res.data.id}`);
      setNaming(null);
      flash("ok", tr("Vista «{name}» guardada. Solo tú la ves.", { name: res.data.name }));
    });
  }
  function saveViewChanges() {
    if (!activeView || !viewDraft) return;
    const config = { ...activeView.config, filters: viewDraft };
    start(async () => {
      const res = await updateView(activeView.id, { config });
      if (!res.ok) return flash("danger", res.error);
      setViews((prev) => prev.map((v) => (v.id === activeView.id ? { ...v, config } : v)));
      setViewDraft(null);
      flash("ok", tr("Vista actualizada."));
    });
  }
  function renameView(name: string) {
    if (!activeView) return;
    start(async () => {
      const res = await updateView(activeView.id, { name });
      if (!res.ok) return flash("danger", res.error);
      setViews((prev) => prev.map((v) => (v.id === activeView.id ? { ...v, name: name.trim() } : v)));
      setNaming(null);
    });
  }
  function removeView() {
    if (!activeView) return;
    const gone = activeView;
    setViews((prev) => prev.filter((v) => v.id !== gone.id));
    chooseTab("table");
    start(async () => {
      const res = await deleteView(gone.id);
      if (!res.ok) {
        setViews((prev) => [...prev, gone]);
        flash("danger", res.error);
      } else flash("ok", tr("Se borró la vista «{name}».", { name: gone.name }));
    });
  }

  const stages = useMemo(() => resolveStages(kind, layout), [kind, layout]);
  const teamColumns = useMemo(() => resolveColumns(kind, layout), [kind, layout]);
  // Gerencia edita el diseño del equipo; los demás solo eligen qué ven ellos.
  const allColumns = useMemo(
    () => (canManage ? teamColumns : teamColumns.map((c) => (c.key in myCols ? { ...c, hidden: myCols[c.key] } : c))),
    [canManage, teamColumns, myCols],
  );
  const today = todayInMexico();

  useEffect(() => setRows(initialRows), [initialRows]);
  useEffect(() => setLayout(initialLayout), [initialLayout]);

  // Grupos plegados (como Monday): por defecto todos plegados con su resumen; se recuerda lo que cada quien abre.
  useEffect(() => {
    try {
      const saved = localStorage.getItem(COLLAPSE_KEY(kind));
      if (saved) setCollapsed(JSON.parse(saved));
    } catch {
      /* sin almacenamiento: abiertos los grupos activos */
    }
  }, [kind]);
  // Como Monday: los grupos activos se ven abiertos; los cerrados (No calificado, Ganados, Perdidos…) empiezan plegados.
  const isCollapsed = (code: string) => collapsed[code] ?? Boolean(stages.find((st) => st.code === code)?.closed);

  function saveCollapsed(next: Record<string, boolean>) {
    try {
      localStorage.setItem(COLLAPSE_KEY(kind), JSON.stringify(next));
    } catch {
      /* ignorar */
    }
    return next;
  }
  function toggle(code: string) {
    setCollapsed((prev) => saveCollapsed({ ...prev, [code]: !(prev[code] ?? true) }));
  }
  function setAll(value: boolean) {
    setCollapsed(saveCollapsed(Object.fromEntries(stages.map((st) => [st.code, value]))));
  }

  const flash = useCallback((tone: "danger" | "ok", text: string) => void toast.show(text, { tone }), [toast]);

  const onSaved = useCallback((row: Row) => setRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, ...row } : r))), []);

  /** Aplica un cambio de diseño al instante y lo guarda; si falla, regresa al anterior. */
  function changeLayout(next: BoardLayout) {
    const previous = layout;
    setLayout(next);
    start(async () => {
      const res = await saveLayout(kind, next);
      if (!res.ok) {
        setLayout(previous);
        flash("danger", res.error);
      }
    });
  }

  const ctx: CellContext = { kind, options, sellers, names, canAssign: canSeeAll, canManage, today, onSaved, onError: (m) => flash("danger", m) };

  const filterFields = useMemo(() => allColumns.filter((c) => c.type !== "longtext"), [allColumns]);
  const filtered = useMemo(
    () =>
      applyFilters(rows, filters, {
        query,
        fields: [{ key: "stage", label: tr("Grupo"), type: "option" }, ...filterFields],
        hasAlert: (id) => Boolean(alertsById[id]?.length),
        searchKeys: ["name", "code", "contact_name", "company", "project", "location", "whatsapp_e164", "email", "quote_sps", "so_sps"],
      }),
    [rows, filters, query, filterFields, alertsById],
  );

  const closedStage = useMemo(() => new Set(stages.filter((st) => st.closed).map((st) => st.code)), [stages]);
  const matchesFocus = useCallback(
    (r: Row, f: Focus) => {
      if (closedStage.has(String(r.stage))) return false;
      if (f === "sin_vendedor") return !r.owner_id;
      if (f === "estancado") return daysBetween(String(r.stage_changed_at ?? today).slice(0, 10), today) > STALE_DAYS;
      return followBucket(r.next_follow_up, today) === f;
    },
    [closedStage, today],
  );
  const focusCounts = useMemo(() => {
    const keys: Focus[] = kind === "deal" ? ["vencido", "hoy", "semana", "estancado", "sin_vendedor"] : ["vencido", "hoy", "semana", "sin_vendedor"];
    return keys.map((k) => ({ key: k, n: filtered.filter((r) => matchesFocus(r, k)).length }));
  }, [filtered, matchesFocus, kind]);
  const shown = useMemo(() => (focus ? filtered.filter((r) => matchesFocus(r, focus)) : filtered), [filtered, focus, matchesFocus]);
  const narrowing = filtering || Boolean(focus);

  function requestStage(row: Row, to: string) {
    const move = canMoveTo(kind, row.stage, to, Boolean(row.deal_id), canManage);
    if (!move.ok) {
      if (move.reason) flash("danger", move.reason);
      return;
    }
    const missing = missingForStage(kind, to, row);
    if (missing.length) return setDialog({ type: "stage", row, to, missing });
    const previous = row.stage;
    onSaved({ ...row, stage: to });
    start(async () => {
      const res = await changeStage(kind, row.id, to);
      if (res.ok && res.data) onSaved(res.data as Row);
      else if (!res.ok) {
        onSaved({ ...row, stage: previous });
        flash("danger", res.error);
      }
    });
  }

  function quickAdd(stage: string, e: React.FormEvent) {
    e.preventDefault();
    const name = (quick[stage] ?? "").trim();
    if (!name) return;
    start(async () => {
      const res = await createRecord({ kind, name, stage, owner_id: singleOwner ?? currentUserId, origin: singleOrigin });
      if (!res.ok) return flash("danger", res.error);
      setRows((prev) => [res.data as Row, ...prev.filter((r) => r.id !== (res.data as Row).id)]);
      setQuick((q) => ({ ...q, [stage]: "" }));
      setOpenId(String(res.data?.id));
    });
  }

  function createIn(stage: string, name: string) {
    start(async () => {
      const res = await createRecord({ kind, name, stage, owner_id: singleOwner ?? currentUserId, origin: singleOrigin });
      if (!res.ok) return flash("danger", res.error);
      setRows((prev) => [res.data as Row, ...prev.filter((r) => r.id !== (res.data as Row).id)]);
      setCollapsed((prev) => saveCollapsed({ ...prev, [stage]: false }));
      setCreating(null);
      flash("ok", tr("Se agregó «{name}».", { name }));
      setOpenId(String(res.data?.id));
    });
  }

  /** Soltar una fila o tarjeta sobre otro grupo = cambiar de etapa (con las mismas reglas que el menú). */
  function dropOn(stage: string) {
    const row = rows.find((r) => r.id === dragRow);
    setDragRow(null);
    setDropStage(null);
    if (row && row.stage !== stage) requestStage(row, stage);
  }
  const dropProps = (stage: string) => ({
    onDragOver: (e: React.DragEvent) => {
      if (!dragRow) return;
      e.preventDefault();
      if (dropStage !== stage) setDropStage(stage);
    },
    onDragLeave: (e: React.DragEvent) => {
      if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setDropStage((s) => (s === stage ? null : s));
    },
    onDrop: (e: React.DragEvent) => {
      if (!dragRow) return;
      e.preventDefault();
      dropOn(stage);
    },
  });
  const rowDrag = (id: string) => ({
    draggable: true,
    onDragStart: (e: React.DragEvent) => {
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", id);
      setDragRow(id);
    },
    onDragEnd: () => {
      setDragRow(null);
      setDropStage(null);
    },
  });

  async function remove(row: Row, confirmed = false) {
    if (
      !confirmed &&
      !(await confirm({ title: tr("¿Eliminar «{name}»?", { name: String(row.name) }), body: tr("Se borra con su historial y no se puede deshacer."), confirmLabel: tr("Eliminar"), tone: "danger" }))
    )
      return;
    const snapshot = rows;
    setRows((prev) => prev.filter((r) => r.id !== row.id));
    if (openId === row.id) setOpenId(null);
    start(async () => {
      const res = await deleteRecord(kind, row.id);
      if (!res.ok) {
        setRows(snapshot);
        flash("danger", res.error);
      } else flash("ok", tr("Se eliminó «{name}».", { name: String(row.name) }));
    });
  }
  const canDelete = (row: Row) => canSeeAll || row.owner_id === currentUserId;

  function closeDrawer() {
    setOpenId(null);
    if (params.get(kind)) router.replace(kind === "lead" ? "/crm/leads" : "/crm/deals", { scroll: false });
  }

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  function onGroupDragEnd(e: DragEndEvent) {
    if (!e.over || e.active.id === e.over.id) return;
    const codes = stages.map((s) => s.code);
    changeLayout(reorderStages(kind, layout, arrayMove(codes, codes.indexOf(String(e.active.id)), codes.indexOf(String(e.over.id)))));
  }
  function moveGroup(code: string, dir: -1 | 1) {
    const codes = stages.map((s) => s.code);
    const i = codes.indexOf(code);
    if (i + dir < 0 || i + dir >= codes.length) return;
    changeLayout(reorderStages(kind, layout, arrayMove(codes, i, i + dir)));
  }

  const openRow = openId ? rows.find((r) => r.id === openId) : null;
  const alertCount = Object.keys(alertsById).filter((id) => rows.some((r) => r.id === id)).length;
  const noun = kind === "lead" ? "lead" : "deal";

  return (
    <div className="space-y-4">
      {/* Cabecera del tablero (estilo Monday): título, vistas y barra de herramientas */}
      <div className="space-y-3">
        <PageHeader
          title={title}
          count={rows.length.toLocaleString(locale === "en" ? "en-US" : "es-MX")}
          lead={description}
          actions={
            canManage ? (
              <Link href="/admin/automatizaciones" className="inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-table text-(--ink) transition-colors hover:bg-(--surface-canvas)">
                <Icon name="bolt" className="size-4 text-(--ink-muted)" />
                {tr("Automatizar")}
              </Link>
            ) : undefined
          }
        />
        {kind === "deal" && <DealKpis rows={rows} today={today} onStale={() => setFocus((f) => (f === "estancado" ? null : "estancado"))} staleActive={focus === "estancado"} />}
        <div className="border-b border-(--border-card)">
          <SegmentedControl
            label={tr("Vista")}
            variant="underline"
            value={tab}
            onChange={chooseTab}
            options={[
              { value: "table", label: tr("Tabla principal") },
              { value: "kanban", label: tr("Kanban") },
              { value: "follow", label: tr("Seguimiento") },
              ...views.map((v) => ({ value: `v:${v.id}`, label: v.name })),
            ]}
          />
        </div>
        <FocusChips counts={focusCounts.filter((c) => c.key !== "sin_vendedor" || canSeeAll)} value={focus} onChange={setFocus} />
        <div className="flex flex-wrap items-center gap-1">
          <AddSplitButton noun={noun} stages={stages.filter((st) => !(kind === "lead" && st.code === "deal") && missingForStage(kind, st.code, {}).length === 0)} onAdd={setCreating} />
          <span className="mx-1 h-5 w-px bg-(--border-card)" aria-hidden />
          <SearchToggle value={query} onChange={setQuery} placeholder={kind === "lead" ? tr("Lead, ciudad o WhatsApp…") : tr("Deal, cotización o SO…")} />
          {canSeeAll ? (
            <PersonFilter
              sellers={sellers}
              value={singleOwner ?? "all"}
              onChange={(id) => {
                const quick = { ...filters.quick };
                if (id === "all") delete quick.owner_id;
                else quick.owner_id = [id];
                setFilters({ ...filters, quick });
              }}
            />
          ) : (
            <span className="inline-flex h-8 items-center rounded-lg px-2.5 text-table text-(--ink-muted)">Mis {noun}s</span>
          )}
          <FilterPanel
            ctx={{ noun, rows, shown: filtered.length, stages, options, sellers, names, fields: filterFields, showOwner: canSeeAll, alertCount }}
            filters={filters}
            onChange={setFilters}
            onSaveView={() => setNaming({ mode: "create" })}
          />
          {view === "table" &&
            (canManage ? (
              <ColumnsPanel
                columns={allColumns}
                onToggle={(key, hidden) => changeLayout(updateColumn(kind, layout, key, { hidden }))}
                onReset={() => changeLayout(EMPTY_LAYOUT)}
                trash={layout.trash}
                onRestore={(key) => changeLayout(restoreColumn(layout, key))}
                onPurge={(key) => changeLayout(purgeColumn(layout, key))}
              />
            ) : (
              <ColumnsPanel
                personal
                columns={allColumns}
                onToggle={(key, hidden) => setMyCol(key, hidden === Boolean(teamColumns.find((c) => c.key === key)?.hidden) ? null : hidden)}
                onReset={() => {
                  setMyCols({});
                  try {
                    localStorage.removeItem(colsKey);
                  } catch {
                    /* ignorar */
                  }
                }}
                trash={[]}
                onRestore={() => {}}
                onPurge={() => {}}
              />
            ))}
          {view === "table" && <MoreMenu onExpandAll={() => setAll(false)} onCollapseAll={() => setAll(true)} />}
          <span className="ml-auto flex items-center gap-2">
            {viewDirty && (
              <Button size="sm" onClick={saveViewChanges} disabled={pending}>
                {tr("Guardar cambios de la vista")}
              </Button>
            )}
            {activeView && (
              <Popover label={tr("Opciones de la vista {name}", { name: activeView.name })} align="right" trigger={() => <ToolLabel icon="dots">{tr("Vista")}</ToolLabel>}>
                {() => (
                  <>
                    <MenuItem onClick={() => setNaming({ mode: "rename" })}>{tr("Cambiar nombre")}</MenuItem>
                    {viewDirty && <MenuItem onClick={() => setViewDraft(null)}>{tr("Descartar cambios")}</MenuItem>}
                    <MenuSeparator />
                    <MenuItem tone="danger" onClick={removeView}>
                      {tr("Eliminar vista")}
                    </MenuItem>
                  </>
                )}
              </Popover>
            )}
            <span className="text-xs tabular-nums text-(--ink-muted)">
              {shown.length === rows.length ? (rows.length === 1 ? tr("1 {noun}", { noun }) : tr("{n} {noun}s", { n: rows.length, noun })) : tr("{n} de {total} {noun}s", { n: shown.length, total: rows.length, noun })}
            </span>
          </span>
        </div>
      </div>

      {narrowing && shown.length === 0 && (
        <EmptyState
          variant="search"
          title={tr("Ningún {noun} coincide", { noun })}
          description={tr("Cambia o borra los filtros para ver más resultados.")}
          action={focus ? <Button variant="secondary" size="sm" onClick={() => setFocus(null)}>{tr("Quitar «{name}»", { name: tr(FOCUS_LABEL[focus]) })}</Button> : undefined}
        />
      )}

      {view === "table" ? (
        <DndContext id={`crm-${kind}-groups`} sensors={sensors} collisionDetection={closestCenter} onDragEnd={onGroupDragEnd}>
          <SortableContext items={stages.map((s) => s.code)} strategy={verticalListSortingStrategy}>
            <div className="space-y-4">
              {stages.map((stage, index) => {
                const group = shown.filter((r) => r.stage === stage.code);
                // Con filtros activos, los grupos sin resultados se ocultan (como Monday).
                if (narrowing && group.length === 0) return null;
                const cols = columnsForStage(allColumns, stage.code);
                const groupCollapsed = isCollapsed(stage.code);
                const canQuickAdd = !(kind === "lead" && stage.code === "deal") && missingForStage(kind, stage.code, {}).length === 0;
                const span = cols.length + 2 + (kind === "deal" ? 1 : 0) + (canManage ? 1 : 0);
                return (
                  <SortableGroup key={stage.code} id={stage.code} canDrag={canManage}>
                    {(handle) => (
                      <section
                        {...dropProps(stage.code)}
                        className={cn("group/section rounded-xl transition-shadow", dropStage === stage.code && "ring-2 ring-(--maya-neutral-black)/15")}
                        style={{ ["--stage" as string]: stage.color }}
                      >
                        {/* Encabezado del grupo como Monday: nombre en el color de la etapa, conteo y guía */}
                        <div className="flex items-center gap-1 py-1.5 pr-2">
                          {handle}
                          <button
                            type="button"
                            onClick={() => toggle(stage.code)}
                            aria-expanded={!groupCollapsed}
                            aria-label={groupCollapsed ? tr("Abrir {name}", { name: L(stage.label) }) : tr("Plegar {name}", { name: L(stage.label) })}
                            className="flex size-7 shrink-0 items-center justify-center rounded-full hover:bg-(--surface-subtle)"
                            style={{ color: stage.color }}
                          >
                            <svg className="size-3.5" style={{ transform: groupCollapsed ? "none" : "rotate(90deg)", transition: `transform ${SPRING.snappy.ms}ms ${SPRING.snappy.ease}` }} viewBox="0 0 20 20" fill="currentColor" aria-hidden>
                              <path d="M7 4l7 6-7 6V4z" />
                            </svg>
                          </button>
                          <GroupTitle
                            stage={stage}
                            count={group.length}
                            canManage={canManage}
                            isFirst={index === 0}
                            isLast={index === stages.length - 1}
                            onRename={(label) => changeLayout(updateStage(kind, layout, stage.code, { label }))}
                            onColor={(color) => changeLayout(updateStage(kind, layout, stage.code, { color }))}
                            onMove={(dir) => moveGroup(stage.code, dir)}
                          />
                          {stage.guide && <InfoHint>{L(stage.guide)}</InfoHint>}
                          {groupCollapsed && (
                            <GroupSummary kind={kind} rows={group} names={names} alertsById={alertsById} onOpen={() => toggle(stage.code)} />
                          )}
                          {!groupCollapsed && kind === "deal" && group.some((r) => Number(r.value_mxn ?? 0) > 0) && (
                            <span className="ml-1 text-xs tabular-nums text-(--ink-muted)">· {formatMxn(group.reduce((sum, r) => sum + Number(r.value_mxn ?? 0), 0), locale)}</span>
                          )}
                        </div>

                        <Collapse open={!groupCollapsed}>
                          <div className="overflow-x-auto rounded-xl border border-(--border-card) bg-white">
                            <table className="w-full min-w-max text-left text-xs">
                              <thead className="border-b border-(--border-card) text-xs font-medium text-(--ink-muted)">
                                <tr>
                                  <th className="sticky left-0 z-[2] w-[270px] min-w-[270px] max-w-[270px] bg-white py-2 pl-4 pr-4" style={{ boxShadow: `inset 3px 0 0 ${stage.color}, inset -1px 0 0 var(--border-card), 8px 0 10px -8px rgb(0 0 0 / 0.14)` }}>{kind === "lead" ? "Lead" : "Deal"}</th>
                                  {kind === "deal" && <th className="w-36 px-3 py-2">{tr("Avance")}</th>}
                                  {cols.map((c) => (
                                    <ColumnHeader
                                      key={c.key}
                                      column={c}
                                      stage={stage}
                                      canManage={canManage}
                                      dragKey={dragCol}
                                      onDragStart={setDragCol}
                                      onDropBefore={(before) => {
                                        if (dragCol) changeLayout(moveColumn(kind, layout, dragCol, before));
                                        setDragCol(null);
                                      }}
                                      onRename={(label) => changeLayout(updateColumn(kind, layout, c.key, { label }))}
                                      onScope={(s) => changeLayout(updateColumn(kind, layout, c.key, { stages: s }))}
                                      onHide={() => changeLayout(updateColumn(kind, layout, c.key, { hidden: true }))}
                                      onRemove={() => changeLayout(deleteColumn(kind, layout, c.key))}
                                      onOptions={(opts, multiple) => changeLayout(setColumnOptions(layout, c.key, opts, multiple))}
                                    />
                                  ))}
                                  <th className="w-14 px-3 py-2 text-right">{tr("Días")}</th>
                                  {canManage && (
                                    <th className="w-10 px-1 py-1.5 text-center">
                                      <AddColumn stage={stage} onAdd={(label, type, s, extra) => changeLayout(addCustomColumn(kind, layout, label, type, s, extra).layout)} />
                                    </th>
                                  )}
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-(--border-card)">
                                {group.map((row, rowIndex) => {
                                  const alerts = alertsById[row.id] ?? [];
                                  return (
                                    <tr
                                      key={row.id}
                                      className={cn("maya-row-in group/row transition-colors hover:bg-(--surface-canvas)", dragRow === row.id && "opacity-40", pulse[row.id] && "maya-row-flash")}
                                      style={{ animationDelay: `${Math.min(rowIndex, 15) * 18}ms` }}
                                    >
                                      <td className="sticky left-0 z-[1] w-[270px] min-w-[270px] max-w-[270px] bg-white py-1 pl-4 pr-4 transition-colors group-hover/row:bg-(--surface-canvas)" style={{ boxShadow: `inset 3px 0 0 ${stage.color}, inset -1px 0 0 var(--border-card), 8px 0 10px -8px rgb(0 0 0 / 0.14)` }}>
                                        <div className="flex items-center gap-1">
                                        <span
                                          {...rowDrag(row.id)}
                                          title={tr("Arrastra a otro grupo para cambiar de etapa")}
                                          aria-label={tr("Mover a otro grupo")}
                                          className="-ml-2 flex h-8 w-4 shrink-0 cursor-grab items-center justify-center text-(--ink-muted) opacity-0 transition-opacity group-hover/row:opacity-60 hover:!opacity-100 active:cursor-grabbing"
                                        >
                                          <svg className="size-3" viewBox="0 0 20 20" fill="currentColor" aria-hidden>
                                            {[5, 10, 15].flatMap((cy) => [7, 13].map((cx) => <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="1.6" />))}
                                          </svg>
                                        </span>
                                        <button type="button" onClick={() => setOpenId(row.id)} className="flex min-w-0 flex-1 items-center gap-2.5 py-1 text-left">
                                          <span
                                            title={alerts.map((a) => a.title).join("\n") || undefined}
                                            className={cn("size-2 shrink-0 rounded-full", alerts.length ? (alerts.some((a) => a.severity === "vencido") ? "bg-danger" : "bg-warning") : "bg-transparent")}
                                          />
                                          <RecordName row={row} kind={kind} />
                                        </button>
                                        {kind === "lead" && Boolean(row.deal_id) && <DealBadge row={row} />}
                                        <RowQuick
                                          row={row}
                                          stages={stages}
                                          onStage={(to) => requestStage(row, to)}
                                          disabled={pending}
                                          menu={
                                            <RowMenu
                                              row={row}
                                              canDelete={canDelete(row)}
                                              canConvert={kind === "lead" && row.stage === "calificado"}
                                              onConvert={() => setDialog({ type: "convert", row })}
                                              onOpen={() => setOpenId(row.id)}
                                              onDelete={() => remove(row)}
                                            />
                                          }
                                        />
                                        </div>
                                      </td>
                                      {kind === "deal" && (
                                        <td className="px-3 py-1.5">
                                          <DealProgress row={row} />
                                        </td>
                                      )}
                                      {cols.map((c) => (
                                        <td key={c.key} className={cn("px-1.5 py-1.5", c.width)} style={colMax(c.width)}>
                                          <EditableCell row={row} field={c} ctx={ctx} />
                                        </td>
                                      ))}
                                      <td className="px-3 py-1.5 text-right tabular-nums">
                                        <DaysInStage row={row} kind={kind} closed={closedStage.has(String(row.stage))} />
                                      </td>
                                      {canManage && <td aria-hidden />}
                                    </tr>
                                  );
                                })}
                                {canQuickAdd ? (
                                  <tr>
                                    <td colSpan={span} className="py-1 pl-4 pr-4" style={{ boxShadow: `inset 3px 0 0 color-mix(in srgb, ${stage.color} 35%, transparent)` }}>
                                      <form onSubmit={(e) => quickAdd(stage.code, e)} className="flex items-center gap-2">
                                        <input
                                          value={quick[stage.code] ?? ""}
                                          onChange={(e) => setQuick((q) => ({ ...q, [stage.code]: e.target.value }))}
                                          placeholder={tr("+ Agregar {noun}", { noun })}
                                          aria-label={tr("Agregar {noun} en {name}", { noun, name: L(stage.label) })}
                                          className="h-8 w-80 rounded-lg border border-transparent bg-transparent px-2 text-xs text-(--ink) placeholder:text-(--ink-muted) hover:bg-(--surface-canvas) focus:border-(--border-card) focus:bg-white focus:outline-none"
                                        />
                                        {quick[stage.code] && (
                                          <Button type="submit" size="sm" disabled={pending}>
                                            {tr("Agregar")}
                                          </Button>
                                        )}
                                      </form>
                                    </td>
                                  </tr>
                                ) : (
                                  group.length === 0 && (
                                    <tr>
                                      <td colSpan={span} className="px-4 py-5 text-center text-xs text-(--ink-muted)">
                                        {kind === "lead" && stage.code === "deal" ? tr("Los leads llegan aquí con «Convertir en Deal».") : tr("Sin registros. Mueve un registro a esta etapa desde su etiqueta.")}
                                      </td>
                                    </tr>
                                  )
                                )}
                              </tbody>
                            </table>
                          </div>
                        </Collapse>
                      </section>
                    )}
                  </SortableGroup>
                );
              })}
            </div>
          </SortableContext>
        </DndContext>
      ) : view === "follow" ? (
        <FollowView
          kind={kind}
          rows={shown.filter((r) => !closedStage.has(String(r.stage)))}
          today={today}
          openId={openId}
          onOpen={setOpenId}
          renderDetail={(row) => (
            <RecordDrawer
              inline
              row={row}
              ctx={ctx}
              stages={stages}
              columns={allColumns}
              alerts={alertsById[row.id] ?? []}
              onClose={() => setOpenId(null)}
              onStage={requestStage}
              onConvert={(r) => setDialog({ type: "convert", row: r })}
              dealsVersion={dealsVersion}
              onActivity={() => router.refresh()}
              onDelete={canDelete(row) ? () => remove(row, true) : undefined}
              sales={kind === "deal" ? { userId: currentUserId, canSeeAll, canQuote: canQuote ?? false } : undefined}
            />
          )}
        />
      ) : (
        <div className="flex gap-3 overflow-x-auto pb-6">
          {stages.map((stage) => {
            const group = shown.filter((r) => r.stage === stage.code);
            if (narrowing && group.length === 0) return null;
            return (
              <div
                key={stage.code}
                {...dropProps(stage.code)}
                className={cn(
                  "flex w-72 shrink-0 flex-col rounded-(--radius-nested) border bg-(--surface-canvas) p-2.5 transition-shadow",
                  dropStage === stage.code ? "border-(--maya-neutral-black)/40 ring-2 ring-(--maya-neutral-black)/15" : "border-(--border-card)",
                )}
              >
                <div className="mb-2.5 flex items-center justify-between rounded-xl bg-white px-3 py-2.5 shadow-xs" style={{ borderTop: `3px solid ${stage.color}` }}>
                  <span className="truncate text-xs font-medium text-(--ink)">
                    <span className="text-(--ink-muted)">{stage.number}</span> {L(stage.label)}
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    {kind === "deal" && group.some((r) => Number(r.value_mxn ?? 0) > 0) && <span className="text-xs tabular-nums text-(--ink-muted)">{formatMxn(group.reduce((sum, r) => sum + Number(r.value_mxn ?? 0), 0), locale)}</span>}
                    <span className="rounded-full bg-(--surface-subtle) px-2 py-0.5 text-xs font-medium tabular-nums text-(--ink-muted)">{group.length}</span>
                  </span>
                </div>
                <div className="max-h-[calc(100vh-300px)] flex-1 space-y-2 overflow-y-auto">
                  {group.map((row) => (
                    <KanbanCard key={row.id} drag={rowDrag(row.id)} dragging={dragRow === row.id} changed={Boolean(pulse[row.id])} row={row} kind={kind} stages={stages} options={options} alerts={alertsById[row.id] ?? []} ctx={ctx} onOpen={() => setOpenId(row.id)} onStage={(to) => requestStage(row, to)} />
                  ))}
                  {group.length === 0 && <EmptyState compact className="rounded-xl border border-dashed border-(--border-card)" title="Sin registros" />}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {openRow && view !== "follow" && (
        <RecordDrawer
          row={openRow}
          ctx={ctx}
          stages={stages}
          columns={allColumns}
          alerts={alertsById[openRow.id] ?? []}
          onClose={closeDrawer}
          onStage={requestStage}
          onConvert={(row) => setDialog({ type: "convert", row })}
          dealsVersion={dealsVersion}
          onActivity={() => router.refresh()}
          onDelete={canDelete(openRow) ? () => remove(openRow, true) : undefined}
          sales={kind === "deal" ? { userId: currentUserId, canSeeAll, canQuote: canQuote ?? false } : undefined}
        />
      )}

      <NameDialog
        open={naming !== null}
        title={naming?.mode === "rename" ? tr("Cambiar nombre de la vista") : tr("Guardar como vista nueva")}
        description={naming?.mode === "rename" ? undefined : tr("Guarda estos filtros como una pestaña tuya. Nadie más la ve.")}
        initial={naming?.mode === "rename" ? (activeView?.name ?? "") : ""}
        pending={pending}
        onClose={() => setNaming(null)}
        onSave={(name) => (naming?.mode === "rename" ? renameView(name) : saveNewView(name))}
      />

      <CreateDialog
        noun={noun}
        stage={stages.find((st) => st.code === creating) ?? null}
        pending={pending}
        onClose={() => setCreating(null)}
        onCreate={(name) => creating && createIn(creating, name)}
      />

      {dialog?.type === "convert" && (
        <NewDealDialog
          lead={dialog.row}
          options={options}
          onClose={() => setDialog(null)}
          onDone={(dealId) => {
            const row = dialog.row;
            if (!row.deal_id) onSaved({ ...row, deal_id: dealId, next_follow_up: null });
            setDialog(null);
            setDealsVersion((v) => v + 1);
            flash("ok", tr("Deal creado en «Cot. Solicitada»."));
          }}
        />
      )}
      {dialog && dialog.type !== "convert" && (
        <StageDialog
          kind={kind}
          stages={stages}
          request={dialog}
          options={options}
          onClose={() => setDialog(null)}
          onDone={(row, message) => {
            if (row) onSaved(row);
            setDialog(null);
            if (message) flash("ok", message);
            router.refresh();
          }}
        />
      )}
    </div>
  );
}

/** Grupo que se puede arrastrar desde su manija (solo administración y gerencia). */
function SortableGroup({ id, canDrag, children }: { id: string; canDrag: boolean; children: (handle: React.ReactNode) => React.ReactNode }) {
  const tr = useTr(CRM_BOARD);
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id, disabled: !canDrag });
  const handle = canDrag ? (
    <span
      {...attributes}
      {...listeners}
      title={tr("Arrastra para mover el grupo")}
      aria-label={tr("Mover grupo")}
      className="flex size-7 shrink-0 cursor-grab items-center justify-center rounded-full text-(--ink-muted) opacity-40 transition-opacity hover:bg-(--surface-subtle) hover:opacity-100 active:cursor-grabbing"
    >
      <svg className="size-3.5" viewBox="0 0 20 20" fill="currentColor" aria-hidden>
        {[5, 10, 15].flatMap((cy) => [7, 13].map((cx) => <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="1.5" />))}
      </svg>
    </span>
  ) : null;
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition, zIndex: isDragging ? 30 : undefined, position: "relative" }}
      className={cn(isDragging && "opacity-80 drop-shadow-xl")}
    >
      {children(handle)}
    </div>
  );
}

function KanbanCard({
  drag,
  dragging,
  changed,
  row,
  kind,
  stages,
  options,
  alerts,
  ctx,
  onOpen,
  onStage,
}: {
  row: Row;
  kind: CrmKind;
  stages: StageDef[];
  options: CrmOption[];
  alerts: BoardAlert[];
  ctx: CellContext;
  drag: React.HTMLAttributes<HTMLDivElement> & { draggable: boolean };
  dragging: boolean;
  changed?: boolean;
  onOpen: () => void;
  onStage: (to: string) => void;
}) {
  const sub =
    kind === "lead"
      ? [optionLabel(options, "origen", row.origin), row.location].filter((v) => v && v !== "—").join(" · ")
      : displayValue({ key: "value_mxn", label: "", type: "money" }, row.value_mxn, ctx);
  return (
    <div
      {...drag}
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => e.key === "Enter" && onOpen()}
      className={cn("cursor-grab space-y-2 rounded-xl border border-(--border-card) bg-white p-3 shadow-xs transition hover:shadow-(--shadow-card) active:cursor-grabbing", dragging && "opacity-40", changed && "maya-row-flash")}
    >
      <div className="flex items-start justify-between gap-2">
        <RecordName row={row} kind={kind} compact />
        {alerts.length > 0 && <span title={alerts.map((a) => a.title).join("\n")} className={cn("mt-1 size-2 shrink-0 rounded-full", alerts.some((a) => a.severity === "vencido") ? "bg-danger" : "bg-warning")} />}
      </div>
      {sub && sub !== "—" && <p className="text-xs text-(--ink-muted)">{sub}</p>}
      <div className="flex items-center justify-between gap-2 text-xs text-(--ink-muted)">
        <span className="truncate">{row.owner_id ? (ctx.names[String(row.owner_id)] ?? "") : "Sin asignar"}</span>
        <span className="tabular-nums">{daysSince(String(row.stage_changed_at))} d</span>
      </div>
      <div onClick={(e) => e.stopPropagation()}>
        <StagePill stages={stages} current={row.stage} onChange={onStage} className="w-full" />
      </div>
    </div>
  );
}

function RowMenu({
  row,
  canDelete,
  canConvert,
  onConvert,
  onOpen,
  onDelete,
}: {
  row: Row;
  canDelete: boolean;
  canConvert: boolean;
  onConvert: () => void;
  onOpen: () => void;
  onDelete: () => void;
}) {
  const tr = useTr(CRM_BOARD);
  return (
    <Popover
      label={tr("Opciones de {name}", { name: String(row.name) })}
      align="right"
      trigger={() => (
        <span className="flex size-7 items-center justify-center rounded-full border border-(--border-card) bg-white text-(--ink-muted) hover:text-(--ink)">
          <svg className="size-4" viewBox="0 0 20 20" fill="currentColor" aria-hidden>
            <circle cx="4" cy="10" r="1.6" />
            <circle cx="10" cy="10" r="1.6" />
            <circle cx="16" cy="10" r="1.6" />
          </svg>
        </span>
      )}
    >
      {(close) => (
        <>
          <MenuItem onClick={() => (close(), onOpen())}>{tr("Abrir detalle")}</MenuItem>
          {canConvert && <MenuItem onClick={() => (close(), onConvert())}>{tr("+ Nuevo deal")}</MenuItem>}
          {canDelete && (
            <MenuItem tone="danger" onClick={() => (close(), onDelete())}>
              {tr("Eliminar")}
            </MenuItem>
          )}
        </>
      )}
    </Popover>
  );
}

/** Marca de un lead que ya generó deals (abre el primero; la lista completa está en el detalle del lead). */
function DealBadge({ row }: { row: Row }) {
  const tr = useTr(CRM_BOARD);
  return (
    <Link
      href={`/crm/deals?deal=${String(row.deal_id)}`}
      title={tr("Ver el Deal")}
      className="ml-1 inline-flex shrink-0 items-center gap-1 rounded-full bg-(--maya-neutral-black) px-2 py-0.5 text-xs font-medium !text-white hover:opacity-90"
    >
      Deal
    </Link>
  );
}

/** Abre y pliega un grupo con resorte (altura animada con grid 0fr → 1fr). */
function Collapse({ open, children }: { open: boolean; children: React.ReactNode }) {
  const { mounted, visible } = usePresence(open, 280);
  if (!mounted) return null;
  return (
    <div style={{ display: "grid", gridTemplateRows: visible ? "1fr" : "0fr", opacity: visible ? 1 : 0.4, transition: `grid-template-rows ${SPRING.smooth.ms}ms ${SPRING.smooth.ease}, opacity 200ms ease` }}>
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  );
}

/** Resumen de un grupo plegado: cantidad, vendedores, estado de seguimiento y valor (deals). */
function GroupSummary({ kind, rows, names, alertsById, onOpen }: { kind: CrmKind; rows: Row[]; names: Record<string, string>; alertsById: Record<string, BoardAlert[]>; onOpen: () => void }) {
  const owners = Array.from(new Set(rows.map((r) => (r.owner_id ? names[String(r.owner_id)] : null)).filter(Boolean))) as string[];
  const overdue = rows.filter((r) => alertsById[r.id]?.some((a) => a.severity === "vencido")).length;
  const due = rows.filter((r) => alertsById[r.id]?.length && !alertsById[r.id].some((a) => a.severity === "vencido")).length;
  const ok = rows.length - overdue - due;
  const value = kind === "deal" ? rows.reduce((sum, r) => sum + Number(r.value_mxn ?? 0), 0) : 0;
  const pct = (n: number) => `${rows.length ? (n / rows.length) * 100 : 0}%`;
  const tr = useTr(CRM_BOARD);
  const locale = useLocale();
  return (
    <button type="button" onClick={onOpen} className="ml-auto hidden items-center gap-6 rounded-xl px-2 py-1 text-left md:flex" style={{ animation: "maya-fade-up 260ms ease-out" }}>
      <span className="w-36">
        <span className="block text-xs font-medium uppercase tracking-wider text-(--ink-muted)">{tr("Vendedores")}</span>
        <span className="mt-1 flex h-6 items-center">{owners.length ? <AvatarGroup names={owners} max={3} size={22} /> : <span className="text-xs text-(--ink-muted)">—</span>}</span>
      </span>
      <span className="w-44">
        <span className="block text-xs font-medium uppercase tracking-wider text-(--ink-muted)">{tr("Seguimiento")}</span>
        <span className="mt-2 flex h-2 overflow-hidden rounded-full bg-(--surface-subtle)" title={tr("{overdue} vencidos · {due} para hoy · {ok} al día", { overdue, due, ok })}>
          {rows.length > 0 && (
            <>
              <span className="bg-danger" style={{ width: pct(overdue), transition: "width 400ms ease" }} />
              <span className="bg-warning" style={{ width: pct(due), transition: "width 400ms ease" }} />
              <span className="bg-ok/70" style={{ width: pct(ok), transition: "width 400ms ease" }} />
            </>
          )}
        </span>
      </span>
      {kind === "deal" && (
        <span className="w-32 text-right">
          <span className="block text-xs font-medium uppercase tracking-wider text-(--ink-muted)">{tr("Valor sin IVA")}</span>
          <span className="mt-0.5 block text-xs font-medium tabular-nums text-(--ink)">{new Intl.NumberFormat(INTL_LOCALE[locale], { style: "currency", currency: "MXN", maximumFractionDigits: 0 }).format(value)}</span>
        </span>
      )}
    </button>
  );
}

/** Alta rápida desde «Agregar lead/deal»: nombre y grupo; luego se abre el detalle para completar. */
function CreateDialog({ noun, stage, pending, onClose, onCreate }: { noun: string; stage: StageDef | null; pending: boolean; onClose: () => void; onCreate: (name: string) => void }) {
  const [name, setName] = useState("");
  const tr = useTr(CRM_BOARD);
  const L = useTrLoose(CRM_CONFIG);
  useEffect(() => {
    if (stage) setName("");
  }, [stage]);
  return (
    <Dialog open={Boolean(stage)} onClose={onClose} title={tr("Agregar {noun}", { noun })} description={stage ? tr("Se crea en «{stage}». Después completas los datos en el detalle.", { stage: `${stage.number} · ${L(stage.label)}` }) : undefined}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) onCreate(name.trim());
        }}
        className="space-y-4 pb-2"
      >
        <input
          data-autofocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={noun === "lead" ? tr("Empresa / Nombre / Proyecto") : tr("Nombre del deal")}
          aria-label={tr("Nombre")}
          maxLength={200}
          className="h-11 w-full rounded-xl border border-(--border-card) bg-white px-4 text-sm text-(--ink) outline-none focus:border-(--maya-neutral-black)/30 focus:ring-2 focus:ring-(--maya-neutral-black)/10"
        />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            {tr("Cancelar")}
          </Button>
          <Button type="submit" size="sm" disabled={pending || !name.trim()}>
            {pending ? tr("Agregando…") : tr("Agregar")}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function NameDialog({ open, title, description, initial, pending, onClose, onSave }: { open: boolean; title: string; description?: string; initial: string; pending: boolean; onClose: () => void; onSave: (name: string) => void }) {
  const [name, setName] = useState(initial);
  const tr = useTr(CRM_BOARD);
  useEffect(() => {
    if (open) setName(initial);
  }, [open, initial]);
  return (
    <Dialog open={open} onClose={onClose} title={title} description={description} size="sm">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) onSave(name.trim());
        }}
        className="space-y-4 pb-2"
      >
        <input
          data-autofocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={tr("Ej. Mis leads de MAYA ADS")}
          aria-label={tr("Nombre de la vista")}
          maxLength={60}
          className="h-11 w-full rounded-xl border border-(--border-card) bg-white px-4 text-sm text-(--ink) outline-none focus:border-(--maya-neutral-black)/30 focus:ring-2 focus:ring-(--maya-neutral-black)/10"
        />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            {tr("Cancelar")}
          </Button>
          <Button type="submit" size="sm" disabled={pending || !name.trim()}>
            {tr("Guardar")}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

const FOCUS_LABEL: Record<Focus, "Vencidos" | "Para hoy" | "Esta semana" | "Después" | "Sin fecha" | "Sin vendedor" | "Estancados"> = {
  vencido: "Vencidos",
  hoy: "Para hoy",
  semana: "Esta semana",
  despues: "Después",
  sin_fecha: "Sin fecha",
  sin_vendedor: "Sin vendedor",
  estancado: "Estancados",
};

function formatMxn(n: number, locale: string) {
  return new Intl.NumberFormat(INTL_LOCALE[locale as keyof typeof INTL_LOCALE] ?? "es-MX", { style: "currency", currency: "MXN", maximumFractionDigits: 0 }).format(n);
}

/** Nombre del registro: en leads, persona arriba y empresa · proyecto abajo (ADR-085). */
function RecordName({ row, kind, compact }: { row: Row; kind: CrmKind; compact?: boolean }) {
  const { title, sub } =
    kind === "lead" ? leadTitle(row) : { title: String(row.name ?? "—"), sub: [row.contact_name, row.location].map((v) => (typeof v === "string" ? v.trim() : "")).filter(Boolean).join(" · ") };
  return (
    <span className="min-w-0">
      <span className={cn("block truncate font-medium text-(--ink)", compact ? "text-xs" : "text-table underline-offset-2 group-hover/row:underline")} title={String(row.name ?? "")}>
        {title}
      </span>
      {sub && <span className="block truncate text-xs text-(--ink-muted)">{sub}</span>}
    </span>
  );
}

/** Al pasar el cursor por la fila: WhatsApp y mover de etapa (también con teclado). */
function RowQuick({ row, stages, onStage, disabled, menu }: { row: Row; stages: StageDef[]; onStage: (to: string) => void; disabled?: boolean; menu?: React.ReactNode }) {
  const tr = useTr(CRM_BOARD);
  const phone = String(row.whatsapp_e164 ?? "").replace(/[^\d+]/g, "");
  const wa = /^\+?\d{8,15}$/.test(phone) ? `https://wa.me/${phone.replace(/\D/g, "")}` : null;
  return (
    <span className="pointer-events-none absolute inset-y-0 right-2 flex items-center gap-1 pl-6 opacity-0 transition-opacity focus-within:pointer-events-auto focus-within:opacity-100 group-hover/row:pointer-events-auto group-hover/row:opacity-100" style={{ background: "linear-gradient(90deg, transparent, var(--surface-canvas) 22px)" }}>
      {wa && (
        <a
          href={wa}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={tr("Escribir por WhatsApp")}
          title={tr("Escribir por WhatsApp")}
          className="flex size-7 items-center justify-center rounded-full border border-(--border-card) bg-white text-(--ink-muted) hover:text-(--ink)"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" className="size-3.5" aria-hidden><path d="M4 20l1.3-3.9A8 8 0 1 1 8 19.3z" /></svg>
        </a>
      )}
      <StagePill stages={stages} current={String(row.stage)} onChange={onStage} disabled={disabled} compact />
      {menu}
    </span>
  );
}

/** Franja de avance del deal (Solicitada → Ganado); un deal perdido lo dice en texto. */
function DealProgress({ row }: { row: Row }) {
  const tr = useTr(CRM_BOARD);
  const L = useTrLoose(CRM_CONFIG);
  if (row.stage === "perdida") return <span className="text-xs text-danger">{tr("Perdido")}</span>;
  const i = DEAL_PATH.findIndex((s) => s.code === row.stage);
  const current = row.stage === "ganada" ? DEAL_PATH.length : Math.max(0, i);
  return <SlabStrip steps={DEAL_PATH.map((s) => L(s.label))} current={current} mini className="w-28" />;
}

/** Días en la etapa; un deal abierto que pasa de STALE_DAYS se marca. */
function DaysInStage({ row, kind, closed }: { row: Row; kind: CrmKind; closed: boolean }) {
  const tr = useTr(CRM_BOARD);
  const d = daysSince(String(row.stage_changed_at));
  if (kind === "deal" && !closed && d > STALE_DAYS) {
    return <span title={tr("Más de {n} días en la etapa", { n: STALE_DAYS })} className="rounded-full bg-warning/15 px-2 py-0.5 text-xs font-medium text-warning">{d}</span>;
  }
  return <span className="text-(--ink-muted)">{d}</span>;
}

/** Atajos de urgencia: filtran el tablero con un toque (otra vez = quitar). */
function FocusChips({ counts, value, onChange }: { counts: { key: Focus; n: number }[]; value: Focus | null; onChange: (f: Focus | null) => void }) {
  const tr = useTr(CRM_BOARD);
  // Sin nada pendiente no se muestra la fila (evita una hilera de ceros).
  if (!value && counts.every((c) => c.n === 0)) return null;
  return (
    <div className="maya-scroll-none -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5" role="group" aria-label={tr("Urgencia del seguimiento")}>
      {counts.map(({ key, n }) => {
        const on = value === key;
        const hot = key === "vencido" || key === "estancado";
        return (
          <button
            key={key}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(on ? null : key)}
            disabled={n === 0 && !on}
            className={cn(
              "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-table transition-colors disabled:opacity-45",
              on ? (hot ? "bg-danger text-white" : "bg-(--maya-neutral-black) text-white") : hot && n > 0 ? "bg-danger/10 text-danger hover:bg-danger/15" : "bg-(--surface-canvas) text-(--ink-muted) hover:text-(--ink)",
            )}
          >
            <span className="font-medium tabular-nums">{n}</span>
            {tr(FOCUS_LABEL[key])}
          </button>
        );
      })}
    </div>
  );
}

/** Indicadores de Deals: en juego, estancados, ganado y tasa de cierre del mes (ADR-085). */
function DealKpis({ rows, today, onStale, staleActive }: { rows: Row[]; today: string; onStale: () => void; staleActive: boolean }) {
  const tr = useTr(CRM_BOARD);
  const locale = useLocale();
  const month = today.slice(0, 7);
  const open = rows.filter((r) => r.stage !== "ganada" && r.stage !== "perdida");
  const value = open.reduce((sum, r) => sum + Number(r.value_mxn ?? 0), 0);
  const stale = open.filter((r) => daysBetween(String(r.stage_changed_at ?? today).slice(0, 10), today) > STALE_DAYS).length;
  const closedThisMonth = (stage: string) => rows.filter((r) => r.stage === stage && String(r.closed_at ?? "").slice(0, 7) === month);
  const won = closedThisMonth("ganada");
  const lost = closedThisMonth("perdida");
  const wonValue = won.reduce((sum, r) => sum + Number(r.value_mxn ?? 0), 0);
  const rate = won.length + lost.length ? Math.round((won.length / (won.length + lost.length)) * 100) : null;
  return (
    <KpiRow>
      <Kpi label={tr("En juego")} value={formatMxn(value, locale)} context={open.length === 1 ? tr("1 deal abierto") : tr("{n} deals abiertos", { n: open.length })} />
      <button type="button" onClick={onStale} aria-pressed={staleActive} className={cn("rounded-(--radius-card) text-left", staleActive && "ring-2 ring-warning/60")}>
        <Kpi label={tr("Estancados")} value={stale} context={tr("Más de {n} días en la etapa", { n: STALE_DAYS })} attention={stale > 0} className="h-full" />
      </button>
      <Kpi label={tr("Ganado este mes")} value={formatMxn(wonValue, locale)} context={won.length === 1 ? tr("1 deal ganado") : tr("{n} deals ganados", { n: won.length })} />
      <Kpi label={tr("Tasa de cierre del mes")} value={rate === null ? "—" : `${rate}%`} context={rate === null ? tr("Sin deals cerrados este mes") : tr("{won} ganados · {lost} perdidos", { won: won.length, lost: lost.length })} />
    </KpiRow>
  );
}
