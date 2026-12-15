"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, useTransition } from "react";
import { cn } from "@/components/ui";
import { Drawer } from "@/components/ui/overlay";
import { SegmentedControl } from "@/components/ui/segmented";
import { EmptyState } from "@/components/ui/display";
import { initials } from "@/lib/initials";
import { useRealtime } from "@/lib/realtime";
import { useToast } from "@/components/ui/toast";
import { listNotifications, setNotifications, type NotificationItem } from "@/app/(workspace)/notificaciones/actions";
import { useLocale, useTr } from "@/lib/i18n/client";
import { INTL_LOCALE, type Locale, type Tr } from "@/lib/i18n";
import { SHELL } from "@/lib/i18n/phrases/shell";
import { eventOf, type NotificationSettings } from "@/lib/notifications/events";
import { playSound } from "@/lib/notifications/sounds";

type T = Tr<typeof SHELL>;

export type { NotificationItem };

type Tab = "todas" | "sin_leer" | "asignaciones" | "archivadas";
const TABS: { key: Tab; label: keyof typeof SHELL }[] = [
  { key: "todas", label: "Todas" },
  { key: "sin_leer", label: "Sin leer" },
  { key: "asignaciones", label: "Asignadas a mí" },
  { key: "archivadas", label: "Archivadas" },
];

const isAssignment = (n: NotificationItem) => n.kind === "lead_asignado" || n.kind === "solicitud_area" || /asign/i.test(n.title);

function bucket(iso: string, tr: T): string {
  const d = new Date(iso);
  const today = new Date();
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(today) - start(d)) / 86_400_000);
  if (days <= 0) return tr("Hoy");
  if (days === 1) return tr("Ayer");
  if (days < 7) return tr("Esta semana");
  return tr("Anteriores");
}

function ago(iso: string, tr: T, locale: Locale): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return tr("ahora");
  if (s < 3600) return tr("hace {n} min", { n: Math.floor(s / 60) });
  if (s < 86400) return tr("hace {n} h", { n: Math.floor(s / 3600) });
  return new Date(iso).toLocaleDateString(INTL_LOCALE[locale], { day: "numeric", month: "short" });
}

/**
 * Centro de avisos (estilo Monday): panel lateral con pestañas, agrupado por fecha,
 * marcar leído / no leído, archivar y abrir el registro. Se actualiza solo cada minuto.
 */
export function NotificationsBell({
  items: initial,
  names,
  userId,
  sound,
}: {
  items: NotificationItem[];
  names: Record<string, string>;
  userId?: string;
  /** Sonido al llegar un aviso: si la persona lo tiene prendido y el tono de cada tipo (lo define administración). */
  sound?: { on: boolean; settings: NotificationSettings };
}) {
  const tr = useTr(SHELL);
  const [items, setItems] = useState(initial);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>("todas");
  const [ring, setRing] = useState(false);
  const [, start] = useTransition();
  useEffect(() => setItems(initial), [initial]);

  // Revisa avisos nuevos cada minuto y al volver a la pestaña.
  useEffect(() => {
    let alive = true;
    const refresh = () => listNotifications().then((n) => alive && setItems(n)).catch(() => {});
    // Respaldo por si el tiempo real no está disponible; lo normal es que los avisos lleguen al instante.
    const t = window.setInterval(refresh, 5 * 60_000);
    const onVisible = () => document.visibilityState === "visible" && refresh();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  // Tiempo real: el aviso aparece en cuanto se crea, sin esperar ni recargar.
  const toast = useToast();
  useRealtime<NotificationItem>(
    userId ? [`user:${userId}:notifications`] : [],
    (change) => {
      const n = change.record;
      if (!n) return;
      setItems((prev) => {
        const i = prev.findIndex((x) => x.id === n.id);
        if (i < 0) return [n, ...prev].slice(0, 100);
        const next = prev.slice();
        next[i] = { ...prev[i], ...n };
        return next;
      });
      if (change.op === "INSERT") {
        toast.info(n.title, { detail: n.body ?? undefined });
        // La campanita se mueve un instante y suena el tono de ese tipo de aviso.
        setRing(true);
        window.setTimeout(() => setRing(false), 800);
        if (sound?.on) playSound(sound.settings[eventOf(n)]?.sound ?? "suave");
      }
    },
    { onResync: () => void listNotifications().then(setItems).catch(() => {}) },
  );

  const unread = items.filter((n) => !n.read_at && !n.archived_at).length;
  const visible = useMemo(
    () =>
      items.filter((n) =>
        tab === "archivadas" ? n.archived_at : !n.archived_at && (tab === "todas" || (tab === "sin_leer" ? !n.read_at : isAssignment(n))),
      ),
    [items, tab],
  );
  const groups = useMemo(() => {
    const g: [string, NotificationItem[]][] = [];
    for (const n of visible) {
      const b = bucket(n.created_at, tr);
      const last = g[g.length - 1];
      if (last && last[0] === b) last[1].push(n);
      else g.push([b, [n]]);
    }
    return g;
  }, [visible, tr]);

  function patch(ids: string[] | null, p: { read?: boolean; archived?: boolean }) {
    const now = new Date().toISOString();
    setItems((prev) =>
      prev.map((n) =>
        ids === null || ids.includes(n.id)
          ? {
              ...n,
              read_at: p.read === undefined ? n.read_at : p.read ? (n.read_at ?? now) : null,
              archived_at: p.archived === undefined ? n.archived_at : p.archived ? (n.archived_at ?? now) : null,
            }
          : n,
      ),
    );
    start(() => setNotifications(ids, p));
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={unread ? tr("Avisos: {n} sin leer", { n: unread }) : tr("Avisos")}
        className="relative flex size-9 items-center justify-center rounded-full text-(--ink-muted) transition-colors hover:bg-(--surface-subtle) hover:text-(--ink)"
      >
        <svg className={cn("size-5 origin-top", ring && "animate-[maya-bell_700ms_ease-in-out]")} fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24" aria-hidden>
          <path d="M15 17h5l-1.4-1.4A2 2 0 0 1 18 14.2V11a6 6 0 1 0-12 0v3.2a2 2 0 0 1-.6 1.4L4 17h5m6 0a3 3 0 1 1-6 0" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        {unread > 0 && (
          <span className="absolute -right-0.5 -top-0.5 flex min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[10px] font-semibold !text-white">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </button>

      <Drawer
        open={open}
        onClose={() => setOpen(false)}
        width="max-w-md"
        label={tr("Avisos")}
        header={
          <header className="border-b border-(--border-card) px-5 pb-3 pt-5">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-lg font-medium text-(--ink)">{tr("Avisos")}</h2>
              <div className="flex items-center gap-1">
                {unread > 0 && (
                  <button type="button" onClick={() => patch(null, { read: true })} className="rounded-full px-3 py-1.5 text-xs text-(--ink-muted) hover:bg-(--surface-subtle) hover:text-(--ink)">
                    {tr("Marcar todo como leído")}
                  </button>
                )}
                <button type="button" onClick={() => setOpen(false)} aria-label={tr("Cerrar")} className="flex size-8 items-center justify-center rounded-full text-(--ink-muted) hover:bg-(--surface-subtle)">
                  ✕
                </button>
              </div>
            </div>
            <SegmentedControl
              className="mt-3"
              size="sm"
              label={tr("Filtrar avisos")}
              value={tab}
              onChange={setTab}
              options={TABS.map((t) => ({ value: t.key, label: tr(t.label), count: t.key === "sin_leer" ? unread : undefined }))}
            />
          </header>
        }
      >
              <div>
                {groups.length === 0 && (
                  <EmptyState
                    className="py-20"
                    icon={
                      <svg className="size-6" fill="none" stroke="currentColor" strokeWidth="1.6" viewBox="0 0 24 24" aria-hidden>
                        <path d="M5 13l4 4L19 7" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    }
                    title={tab === "sin_leer" ? tr("Estás al día") : tr("Sin avisos aquí")}
                    description={tr("Aquí aparecen asignaciones y avisos de las automatizaciones.")}
                  />
                )}
                {groups.map(([label, list]) => (
                  <section key={label}>
                    <h3 className="sticky top-0 z-[1] bg-white/95 px-5 pb-1.5 pt-4 text-[11px] font-medium uppercase tracking-wider text-(--ink-muted) backdrop-blur">{label}</h3>
                    <ul>
                      {list.map((n) => (
                        <NotificationRow
                          key={n.id}
                          n={n}
                          actor={n.actor_id ? names[n.actor_id] : undefined}
                          onOpen={() => {
                            if (!n.read_at) patch([n.id], { read: true });
                            setOpen(false);
                          }}
                          onRead={(read) => patch([n.id], { read })}
                          onArchive={(archived) => patch([n.id], { archived })}
                        />
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
      </Drawer>
    </>
  );
}

function NotificationRow({
  n,
  actor,
  onOpen,
  onRead,
  onArchive,
}: {
  n: NotificationItem;
  actor?: string;
  onOpen: () => void;
  onRead: (read: boolean) => void;
  onArchive: (archived: boolean) => void;
}) {
  const tr = useTr(SHELL);
  const locale = useLocale();
  const automated = n.kind === "crm_alerta" && !actor;
  const avatar = (
    <span
      className={cn(
        "flex size-9 shrink-0 items-center justify-center rounded-full text-xs font-medium",
        automated ? "bg-(--surface-subtle) text-(--ink-muted)" : "bg-(--maya-neutral-black) !text-white",
      )}
      aria-hidden
    >
      {automated ? (
        <svg className="size-4" viewBox="0 0 20 20" fill="currentColor">
          <path d="M11 2L4 11h5l-1 7 7-9h-5l1-7z" />
        </svg>
      ) : (
        initials(actor ?? "MAYA", "")
      )}
    </span>
  );
  const body = (
    <>
      {avatar}
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-2">
          <span className={cn("truncate text-sm text-(--ink)", !n.read_at && "font-medium")}>{n.title}</span>
          <span className="shrink-0 text-[11px] text-(--ink-muted)">{ago(n.created_at, tr, locale)}</span>
        </span>
        <span className="mt-0.5 line-clamp-2 block whitespace-pre-line text-xs leading-relaxed text-(--ink-muted)">{n.body}</span>
        <span className="mt-1 block text-[11px] text-(--ink-muted)">
          {automated ? tr("Automatización") : actor ? tr("Por {name}", { name: actor }) : "MAYA Systems"}
          {n.entity ? ` · ${n.entity === "lead" ? "Lead" : "Deal"}` : ""}
        </span>
      </span>
    </>
  );
  return (
    <li className={cn("group relative border-b border-(--border-card) last:border-0", !n.read_at && "bg-(--surface-canvas)/60")}>
      {!n.read_at && <span className="absolute left-2 top-6 size-1.5 rounded-full bg-info" aria-label={tr("Sin leer")} />}
      {n.link ? (
        <Link href={n.link} onClick={onOpen} className="flex gap-3 px-5 py-3.5 hover:bg-(--surface-subtle)/60">
          {body}
        </Link>
      ) : (
        <button type="button" onClick={onOpen} className="flex w-full gap-3 px-5 py-3.5 text-left hover:bg-(--surface-subtle)/60">
          {body}
        </button>
      )}
      <div className="absolute bottom-2 right-3 hidden gap-1 group-focus-within:flex group-hover:flex">
        <button
          type="button"
          onClick={() => onRead(!n.read_at)}
          className="rounded-full border border-(--border-card) bg-white px-2.5 py-1 text-[11px] text-(--ink-muted) shadow-xs hover:text-(--ink)"
        >
          {n.read_at ? tr("Marcar no leído") : tr("Marcar leído")}
        </button>
        <button
          type="button"
          onClick={() => onArchive(!n.archived_at)}
          className="rounded-full border border-(--border-card) bg-white px-2.5 py-1 text-[11px] text-(--ink-muted) shadow-xs hover:text-(--ink)"
        >
          {n.archived_at ? tr("Desarchivar") : tr("Archivar")}
        </button>
      </div>
    </li>
  );
}
