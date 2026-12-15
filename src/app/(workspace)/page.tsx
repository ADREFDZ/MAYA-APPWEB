import Link from "next/link";
import { Alert, MetricCard, PageHeader } from "@/components/ui";
import { Icon, type AnyIcon } from "@/components/layout/icons";
import { spaceAccess } from "@/config/navigation";
import { DEAL_STAGES, LEAD_STAGES, todayInMexico } from "@/lib/crm/config";
import { loadPeople } from "@/lib/crm/data";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { LiveRefresh } from "@/components/realtime/live-refresh";
import { ERP_ENABLED } from "@/config/features";
import { periodRange } from "@/lib/crm/dashboard";
import { computeErpSales, type DOrder, type DPayment, type DRate } from "@/lib/crm/dashboard-erp";
import { GOAL_KEYS, monthBounds, monthElapsed, progressOf, type GoalKey, type GoalRow, type Progress } from "@/lib/crm/goals";
import { formatMoney } from "@/lib/crm/config";
import { INTL_LOCALE, makeTr, trLoose, type Locale, type Tr } from "@/lib/i18n";
import { getLocale } from "@/lib/i18n/server";
import { HOME } from "@/lib/i18n/phrases/home";
import { CRM_CONFIG } from "@/lib/i18n/phrases/crm-config";
import { getTr } from "@/lib/i18n/server";

type T = Tr<typeof HOME>;

export async function generateMetadata() {
  return { title: makeTr(HOME, await getLocale())("Inicio") };
}

const OPEN_LEADS = ["por_contactar", "contactado_sin_respuesta", "contactado_con_respuesta", "calificado"];
const OPEN_DEALS = ["cotizacion_solicitada", "cotizacion_enviada", "en_negociacion", "en_pausa"];
const PIPELINE_DEALS = ["cotizacion_enviada", "en_negociacion"];

type LeadRow = { id: string; name: string; stage: string; owner_id: string | null; origin: string | null; created_at: string; deal_id: string | null };
type DealRow = { id: string; stage: string; owner_id: string | null; value_mxn: number | null; stage_changed_at: string; created_at: string };
type AlertRow = { id: string; entity: string; name: string; owner_id: string | null; severity: string; title: string };
type Persona = "direccion" | "gerencia" | "vendedor" | "marketing" | "operaciones" | "compras" | "almacen" | "finanzas" | "general";

const mxDay = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/Mexico_City" });
const money = (n: number, locale: Locale = "es") => new Intl.NumberFormat(INTL_LOCALE[locale], { style: "currency", currency: "MXN", maximumFractionDigits: 0 }).format(n);

function personaOf(codes: Set<string>): Persona {
  if (codes.has("direccion") || codes.has("admin_sistema")) return "direccion";
  if (codes.has("gerencia_ventas")) return "gerencia";
  if (codes.has("vendedor")) return "vendedor";
  if (codes.has("marketing")) return "marketing";
  if (codes.has("operaciones")) return "operaciones";
  if (codes.has("compras")) return "compras";
  if (codes.has("almacen")) return "almacen";
  if (codes.has("finanzas") || codes.has("contador")) return "finanzas";
  return "general";
}

/**
 * Inicio por rol. Cada quien ve lo que necesita para su día:
 * - Vendedor: sus seguimientos, su embudo y lo nuevo que le asignaron (RLS ya limita a lo suyo).
 * - Gerencia: el equipo completo, por vendedor, y lo vencido.
 * - Dirección: ventas del mes, monto en juego, conversión y equipo.
 * - Marketing: leads por origen y su conversión.
 * - Compras, almacén y finanzas: sus módulos del ERP (llegan en la siguiente fase).
 */
export default async function Home() {
  const [user, locale] = await Promise.all([getCurrentUser(), getLocale()]);
  const tr = makeTr(HOME, locale);
  const L = (s: string) => trLoose(CRM_CONFIG, s, locale);
  const access = spaceAccess(user.permissions);
  const persona = personaOf(new Set(user.roles.map((r) => r.code)));
  const first = user.fullName ? user.fullName.split(" ")[0] : "";
  const today = todayInMexico();
  const month = today.slice(0, 7);
  const weekAgo = new Date(Date.now() - 7 * 864e5).toISOString();

  const crm = access.crm && ["direccion", "gerencia", "vendedor", "marketing"].includes(persona);
  const supabase = await createClient();
  const [leadsRes, dealsRes, alertsRes, requestsRes, people] = crm
    ? await Promise.all([
        supabase.from("leads").select("id, name, stage, owner_id, origin, created_at, deal_id").order("created_at", { ascending: false }).limit(5000),
        supabase.from("deals").select("id, stage, owner_id, value_mxn, stage_changed_at, created_at").limit(5000),
        supabase.from("crm_alerts").select("id, entity, name, owner_id, severity, title").limit(500),
        persona === "direccion" || persona === "gerencia"
          ? supabase.from("whatsapp_requests").select("id", { count: "exact", head: true }).eq("status", "nuevo")
          : Promise.resolve({ count: null }),
        loadPeople(),
      ])
    : [null, null, null, null, null];

  // Paso 7 (ADR-065): la vendedora ve su Vendido y Cobrado del mes desde el ERP (RLS: solo sus pedidos).
  const sellerErp =
    crm && persona === "vendedor" && ERP_ENABLED
      ? await Promise.all([
          supabase.from("sales_orders").select("id, folio, deal_id, owner_id, status, currency_code, subtotal, discount_total, total, paid_total, confirmed_at, created_at").eq("owner_id", user.id).neq("status", "cancelado").limit(5000),
          supabase.from("sales_order_payments").select("order_id, amount, currency_code, exchange_rate, received_on, status").eq("status", "registrado").limit(10000),
          supabase.from("exchange_rates").select("rate_date, rate, source").eq("currency_code", "USD").eq("base_currency_code", "MXN").order("rate_date").limit(5000),
        ]).then(([o, p, fx]) => {
          const rank: Record<string, number> = { documento: 0, manual: 1, banxico: 2, dof: 3 };
          const rates = ((fx.data ?? []) as (DRate & { source: string })[]).sort((a, b) => a.rate_date.localeCompare(b.rate_date) || (rank[a.source] ?? 0) - (rank[b.source] ?? 0));
          return computeErpSales({ orders: (o.data ?? []) as DOrder[], payments: (p.data ?? []) as DPayment[], rates, deals: [], today, range: periodRange("mes", today) });
        })
      : null;

  // Metas del mes (la vendedora ve las suyas; si no tiene meta, no se muestra nada).
  const myGoals =
    crm && persona === "vendedor"
      ? await Promise.all([
          supabase.from("crm_sales_goals").select("owner_id, month, sold_mxn, quotes_sent, leads_attended").eq("owner_id", user.id).eq("month", monthBounds(month).first).maybeSingle(),
          supabase.rpc("crm_goal_counts", { p_from: monthBounds(month).from, p_to: monthBounds(month).to }),
        ]).then(([g, c]) => {
          const goal = g.data as GoalRow | null;
          if (!goal) return null;
          const mine = ((c.data ?? []) as { owner_id: string; quotes_sent: number; leads_attended: number }[]).find((x) => x.owner_id === user.id);
          const elapsed = monthElapsed(month, today);
          const actual: Record<GoalKey, number> = { sold_mxn: sellerErp?.sold.mxn ?? 0, quotes_sent: mine?.quotes_sent ?? 0, leads_attended: mine?.leads_attended ?? 0 };
          return GOAL_KEYS.map((k) => ({ key: k, p: progressOf(goal[k], actual[k], elapsed) })).filter((x) => x.p.goal !== null);
        })
      : null;

  // WhatsApp (ADR-078): resumen para Administración y Marketing.
  const inbox = user.permissions.has("crm.inbox.manage");
  const wa = inbox || user.permissions.has("crm.whatsapp.manage")
    ? await Promise.all([
        inbox ? supabase.from("conversations").select("unread_count, needs_human, taken_by").or("unread_count.gt.0,needs_human.eq.true").limit(2000) : Promise.resolve({ data: [] }),
        supabase.from("whatsapp_requests").select("id", { count: "exact", head: true }).eq("status", "nuevo"),
      ]).then(([c, r]) => {
        const rows = (c.data ?? []) as { unread_count: number; needs_human: boolean | null; taken_by: string | null }[];
        return {
          waiting: rows.filter((x) => x.needs_human && !x.taken_by).length,
          unreadChats: rows.filter((x) => x.unread_count > 0).length,
          requests: r.count ?? 0,
        };
      })
    : null;

  const leads = (leadsRes?.data ?? []) as LeadRow[];
  const deals = (dealsRes?.data ?? []) as DealRow[];
  const alerts = (alertsRes?.data ?? []) as AlertRow[];
  const { data: originOptions } = crm && persona === "marketing" ? await supabase.from("crm_options").select("code, label").eq("list", "origen") : { data: null };

  const activeLeads = leads.filter((l) => OPEN_LEADS.includes(l.stage) && !l.deal_id);
  const openDeals = deals.filter((d) => OPEN_DEALS.includes(d.stage));
  const pipeline = deals.filter((d) => PIPELINE_DEALS.includes(d.stage)).reduce((s, d) => s + Number(d.value_mxn ?? 0), 0);
  const wonMonth = deals.filter((d) => d.stage === "ganada" && mxDay(d.stage_changed_at).startsWith(month));
  const wonValue = wonMonth.reduce((s, d) => s + Number(d.value_mxn ?? 0), 0);
  const overdue = alerts.filter((a) => a.severity === "vencido");
  const newLeadsWeek = leads.filter((l) => l.created_at >= weekAgo);
  const recent90 = leads.filter((l) => l.created_at >= new Date(Date.now() - 90 * 864e5).toISOString());
  const conversion = recent90.length ? (recent90.filter((l) => l.deal_id).length / recent90.length) * 100 : 0;
  const pendingRequests = (requestsRes as { count: number | null } | null)?.count ?? null;

  type Kpi = { label: string; value: number; format?: "number" | "money" | "percent"; context: string; href: string; icon: AnyIcon };
  const kpis: Kpi[] =
    persona === "vendedor"
      ? [
          { label: tr("Seguimientos pendientes"), value: alerts.length, context: overdue.length ? tr("{n} vencidos", { n: overdue.length }) : tr("Nada vencido"), href: "/crm/seguimiento", icon: "follow" },
          ...(sellerErp
            ? ([
                { label: tr("Mis deals abiertos"), value: openDeals.length, context: tr("{n} leads activos", { n: activeLeads.length }), href: "/crm/deals", icon: "deals" },
                { label: tr("Vendido este mes"), value: sellerErp.sold.mxn, format: "money", context: tr("{n} pedidos confirmados (sin IVA)", { n: sellerErp.sold.count }), href: "/erp/sales/pedidos", icon: "finance" },
                { label: tr("Cobrado este mes"), value: sellerErp.paid.mxn, format: "money", context: sellerErp.pending.count ? tr("{n} pedidos esperando anticipo", { n: sellerErp.pending.count }) : tr("Anticipos y pagos (con IVA)"), href: "/erp/sales/pedidos", icon: "finance" },
              ] as Kpi[])
            : ([
                { label: tr("Mis leads activos"), value: activeLeads.length, context: tr("{n} nuevos esta semana", { n: newLeadsWeek.length }), href: "/crm/leads", icon: "leads" },
                { label: tr("Mis deals abiertos"), value: openDeals.length, context: tr("Cotización a negociación"), href: "/crm/deals", icon: "deals" },
                { label: tr("Ganado este mes"), value: wonValue, format: "money", context: tr("{n} deals ganados (sin IVA)", { n: wonMonth.length }), href: "/crm/deals", icon: "finance" },
              ] as Kpi[])),
        ]
      : persona === "marketing"
        ? [
            { label: tr("Leads nuevos (7 días)"), value: newLeadsWeek.length, context: tr("Todos los orígenes"), href: "/crm/leads", icon: "leads" },
            { label: tr("Leads este mes"), value: leads.filter((l) => mxDay(l.created_at).startsWith(month)).length, context: tr("Desde el día 1"), href: "/crm/leads", icon: "leads" },
            { label: tr("Conversión a Deal"), value: conversion, format: "percent", context: tr("Leads de los últimos 90 días"), href: "/crm/deals", icon: "deals" },
            { label: tr("Leads activos"), value: activeLeads.length, context: tr("En seguimiento por ventas"), href: "/crm/leads", icon: "follow" },
          ]
        : [
            { label: tr("Ganado este mes"), value: wonValue, format: "money", context: tr("{n} deals (sin IVA)", { n: wonMonth.length }), href: "/crm/deals", icon: "finance" },
            { label: tr("En juego"), value: pipeline, format: "money", context: tr("Cotización enviada y negociación"), href: "/crm/deals", icon: "deals" },
            persona === "direccion"
              ? { label: tr("Conversión a Deal"), value: conversion, format: "percent", context: tr("Leads de los últimos 90 días"), href: "/crm/leads", icon: "leads" }
              : { label: tr("Leads nuevos (7 días)"), value: newLeadsWeek.length, context: tr("{n} activos en total", { n: activeLeads.length }), href: "/crm/leads", icon: "leads" },
            { label: tr("Seguimientos vencidos"), value: overdue.length, context: tr("{n} pendientes en el equipo", { n: alerts.length }), href: "/crm/seguimiento", icon: "follow" },
          ];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={new Date().toLocaleDateString(INTL_LOCALE[locale], { weekday: "long", day: "numeric", month: "long", timeZone: "America/Mexico_City" })}
        title={first ? tr("Hola, {name}", { name: first }) : tr("Hola")}
      />

      {user.roles.length === 0 && <Alert tone="warning">{tr("Tu usuario todavía no tiene un rol. Pide a un administrador que te lo asigne en Administración → Usuarios y permisos.")}</Alert>}

      {wa && (
        <section className="maya-stagger rounded-(--radius-card) border border-(--border-card) bg-white p-5 shadow-(--shadow-card)">
          {inbox && <LiveRefresh topics={["whatsapp:inbox:all"]} />}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="grid size-10 place-items-center rounded-full bg-(--surface-subtle)"><Icon name="whatsapp" className="size-5" /></span>
              <div>
                <p className="font-semibold text-(--ink)">WhatsApp</p>
                <p className="text-xs text-(--ink-muted)">Conversaciones del bot y solicitudes de clientes.</p>
              </div>
            </div>
            <Link href={inbox ? "/whatsapp" : "/whatsapp/solicitudes"} className="inline-flex h-9 items-center rounded-full bg-(--maya-neutral-black) px-4 text-xs font-medium !text-white">
              {inbox ? "Abrir Bandeja" : "Ver solicitudes"}
            </Link>
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            {inbox && (
              <Link href="/whatsapp" className="rounded-2xl bg-(--surface-subtle)/60 p-4 transition-colors hover:bg-(--surface-subtle)">
                <p className="text-2xl font-semibold tabular-nums text-(--ink)">{wa.waiting}</p>
                <p className="text-xs text-(--ink-muted)">Esperan a una persona</p>
              </Link>
            )}
            {inbox && (
              <Link href="/whatsapp" className="rounded-2xl bg-(--surface-subtle)/60 p-4 transition-colors hover:bg-(--surface-subtle)">
                <p className="text-2xl font-semibold tabular-nums text-(--ink)">{wa.unreadChats}</p>
                <p className="text-xs text-(--ink-muted)">Chats sin leer</p>
              </Link>
            )}
            <Link href="/whatsapp/solicitudes?estado=nuevo" className="rounded-2xl bg-(--surface-subtle)/60 p-4 transition-colors hover:bg-(--surface-subtle)">
              <p className="text-2xl font-semibold tabular-nums text-(--ink)">{wa.requests}</p>
              <p className="text-xs text-(--ink-muted)">Solicitudes por asignar</p>
            </Link>
          </div>
        </section>
      )}

      {crm && (
        <>
          <LiveRefresh
            topics={user.permissions.has("crm.deals.read") ? ["crm:lead:all", "crm:deal:all"] : [`crm:lead:owner:${user.id}`, `crm:deal:owner:${user.id}`]}
          />
          {pendingRequests ? (
            <Link href="/whatsapp/solicitudes?estado=nuevo" className="maya-stagger flex items-center gap-3 rounded-2xl border border-warning/30 bg-warning/10 px-4 py-3 text-sm text-(--ink) transition-colors hover:bg-warning/15">
              <Icon name="whatsapp" className="size-4" />
              <span className="flex-1">
                <span className="font-medium">{tr(pendingRequests === 1 ? "{n} solicitud de WhatsApp" : "{n} solicitudes de WhatsApp", { n: pendingRequests })}</span> {tr("sin asignar a un vendedor.")}
              </span>
              <span className="text-xs font-medium">{tr("Asignar →")}</span>
            </Link>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {kpis.map((k, i) => (
              <Link key={k.label} href={k.href} className="maya-stagger block transition-transform hover:-translate-y-0.5" style={{ animationDelay: `${i * 50}ms` }}>
                <MetricCard label={k.label} value={k.value} format={k.format} context={k.context} icon={<Icon name={k.icon} className="size-4" />} />
              </Link>
            ))}
          </div>

          {myGoals && myGoals.length > 0 && <GoalsCard tr={tr} items={myGoals} daysLeft={Number(monthBounds(month).to.slice(8)) - Number(today.slice(8))} />}

          <div className="grid gap-6 xl:grid-cols-5">
            <div className="space-y-6 xl:col-span-3">
              {persona === "marketing" ? (
                <OriginCard tr={tr} leads={leads.filter((l) => mxDay(l.created_at).startsWith(month))} labels={Object.fromEntries((originOptions ?? []).map((o) => [o.code, o.label]))} />
              ) : persona === "vendedor" ? (
                <ForToday tr={tr} alerts={alerts} />
              ) : (
                <SellerTable tr={tr} locale={locale} sellers={people?.sellers ?? []} leads={activeLeads} deals={deals} alerts={alerts} month={month} />
              )}
              {persona === "vendedor" && <RecentLeads tr={tr} locale={locale} leads={newLeadsWeek.filter((l) => OPEN_LEADS.includes(l.stage))} />}
            </div>
            <div className="space-y-6 xl:col-span-2">
              <Funnel tr={tr} title={tr("Embudo de leads")} href="/crm/leads" stages={LEAD_STAGES.filter((s) => s.code !== "deal").map((s) => ({ ...s, label: L(s.label), count: leads.filter((l) => l.stage === s.code && !(s.code === "calificado" && l.deal_id)).length }))} />
              {persona !== "marketing" && <Funnel tr={tr} title={tr("Embudo de deals")} href="/crm/deals" stages={DEAL_STAGES.map((s) => ({ ...s, label: L(s.label), count: deals.filter((d) => d.stage === s.code).length }))} />}
              {persona !== "vendedor" && persona !== "marketing" && <ForToday tr={tr} alerts={overdue.length ? overdue : alerts} title={overdue.length ? tr("Vencidos del equipo") : tr("Pendientes del equipo")} names={people?.names} />}
            </div>
          </div>
        </>
      )}

      {!crm && <OperationsHome tr={tr} persona={persona} />}
    </div>
  );
}

const GOAL_LABEL: Record<GoalKey, string> = { sold_mxn: "Vendido", quotes_sent: "Cotizaciones enviadas", leads_attended: "Leads atendidos" };
const GOAL_BAR: Record<Progress["status"], string> = { sin_meta: "bg-(--ink-muted)/30", cumplida: "bg-(--maya-status-ok)", en_ritmo: "bg-(--maya-status-info)", atrasada: "bg-(--maya-status-warning)" };

/** Metas del mes de la vendedora: avance, lo que falta y si va en ritmo. */
async function GoalsCard({ tr, items, daysLeft }: { tr: T; items: { key: GoalKey; p: Progress }[]; daysLeft: number }) {
  const show = (k: GoalKey, v: number) => (k === "sold_mxn" ? formatMoney(v) : String(Math.round(v)));
  return (
    <Card tr={tr} title={tr("Mis metas del mes")} subtitle={daysLeft > 0 ? tr("Quedan {n} días", { n: daysLeft }) : tr("Último día del mes")}>
      <div className="grid gap-5 px-5 py-4 sm:grid-cols-3">
        {items.map(({ key, p }) => {
          const left = Math.max(0, (p.goal ?? 0) - p.actual);
          return (
            <div key={key} className="space-y-2">
              <p className="text-xs text-(--ink-muted)">{tr(GOAL_LABEL[key] as "Vendido")}</p>
              <p className="text-lg font-medium tabular-nums text-(--ink)">
                {show(key, p.actual)} <span className="text-sm text-(--ink-muted)">/ {show(key, p.goal ?? 0)}</span>
              </p>
              <div className="h-1.5 overflow-hidden rounded-full bg-(--surface-subtle)">
                <div className={`h-full rounded-full ${GOAL_BAR[p.status]}`} style={{ width: `${Math.min(100, p.pct ?? 0)}%` }} />
              </div>
              <p className="text-xs text-(--ink-muted)">
                {p.status === "cumplida"
                  ? tr("¡Meta cumplida!")
                  : p.status === "atrasada"
                    ? tr("Faltan {v} · vas abajo del ritmo", { v: show(key, left) })
                    : tr("Faltan {v} · vas en ritmo", { v: show(key, left) })}
              </p>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

async function Card({ tr, title, subtitle, href, children }: { tr: T; title: string; subtitle?: string; href?: string; children: React.ReactNode }) {
  return (
    <section className="maya-stagger rounded-(--radius-card) border border-(--border-card) bg-white shadow-(--shadow-card)" style={{ animationDelay: "120ms" }}>
      <header className="flex items-center justify-between gap-3 border-b border-(--border-card) px-5 py-4">
        <div>
          <h2 className="text-base font-medium text-(--ink)">{title}</h2>
          {subtitle && <p className="text-xs text-(--ink-muted)">{subtitle}</p>}
        </div>
        {href && (
          <Link href={href} className="rounded-full px-3 py-1.5 text-xs font-medium text-(--ink-muted) hover:bg-(--surface-subtle) hover:text-(--ink)">
            {tr("Ver todo →")}
          </Link>
        )}
      </header>
      {children}
    </section>
  );
}

async function ForToday({ tr, alerts, title, names }: { tr: T; alerts: AlertRow[]; title?: string; names?: Record<string, string> }) {
  const sorted = [...alerts].sort((a, b) => (a.severity === "vencido" ? -1 : 0) - (b.severity === "vencido" ? -1 : 0)).slice(0, 8);
  return (
    <Card tr={tr} title={title ?? tr("Para hoy")} subtitle={tr("Lo más urgente primero.")} href="/crm/seguimiento">
      {sorted.length === 0 ? (
        <p className="px-5 py-10 text-center text-sm text-(--ink-muted)">{tr("Al día. No hay seguimientos pendientes.")}</p>
      ) : (
        <ul className="divide-y divide-(--border-card)">
          {sorted.map((a, i) => (
            <li key={`${a.entity}-${a.id}-${i}`}>
              <Link href={a.entity === "lead" ? `/crm/leads?lead=${a.id}` : `/crm/deals?deal=${a.id}`} className="flex items-center gap-3 px-5 py-3 transition-colors hover:bg-(--surface-canvas)">
                <span className={`size-2 shrink-0 rounded-full ${a.severity === "vencido" ? "bg-danger" : "bg-warning"}`} aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-(--ink)">{a.name}</span>
                  <span className="block truncate text-xs text-(--ink-muted)">
                    {a.title}
                    {names && a.owner_id ? ` · ${names[a.owner_id] ?? ""}` : ""}
                  </span>
                </span>
                <span className="shrink-0 rounded-full bg-(--surface-subtle) px-2 py-0.5 text-[10px] font-medium text-(--ink-muted)">{a.entity === "lead" ? "Lead" : "Deal"}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

async function SellerTable({ tr, locale, sellers, leads, deals, alerts, month }: { tr: T; locale: Locale; sellers: { id: string; name: string }[]; leads: LeadRow[]; deals: DealRow[]; alerts: AlertRow[]; month: string }) {
  const rows = sellers
    .map((s) => {
      const mine = deals.filter((d) => d.owner_id === s.id);
      return {
        ...s,
        leads: leads.filter((l) => l.owner_id === s.id).length,
        deals: mine.filter((d) => OPEN_DEALS.includes(d.stage)).length,
        pipeline: mine.filter((d) => PIPELINE_DEALS.includes(d.stage)).reduce((sum, d) => sum + Number(d.value_mxn ?? 0), 0),
        won: mine.filter((d) => d.stage === "ganada" && mxDay(d.stage_changed_at).startsWith(month)).reduce((sum, d) => sum + Number(d.value_mxn ?? 0), 0),
        overdue: alerts.filter((a) => a.owner_id === s.id && a.severity === "vencido").length,
      };
    })
    .sort((a, b) => b.pipeline - a.pipeline);
  const unassigned = leads.filter((l) => !l.owner_id).length;
  return (
    <Card tr={tr} title={tr("Equipo de ventas")} subtitle={unassigned ? tr("{n} leads activos sin vendedor", { n: unassigned }) : tr("Montos sin IVA")}>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-left text-sm">
          <thead className="text-[10px] font-medium uppercase tracking-wider text-(--ink-muted)">
            <tr className="border-b border-(--border-card)">
              <th className="px-5 py-2.5">{tr("Vendedor")}</th>
              <th className="px-3 py-2.5 text-right">Leads</th>
              <th className="px-3 py-2.5 text-right">Deals</th>
              <th className="px-3 py-2.5 text-right">{tr("En juego")}</th>
              <th className="px-3 py-2.5 text-right">{tr("Ganado mes")}</th>
              <th className="px-5 py-2.5 text-right">{tr("Vencidos")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-(--border-card)">
            {rows.map((r) => (
              <tr key={r.id} className="transition-colors hover:bg-(--surface-canvas)">
                <td className="px-5 py-2.5 font-medium text-(--ink)">{r.name}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{r.leads}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{r.deals}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{money(r.pipeline, locale)}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{money(r.won, locale)}</td>
                <td className="px-5 py-2.5 text-right">
                  <span className={`inline-block min-w-6 rounded-full px-2 py-0.5 text-center text-xs tabular-nums ${r.overdue ? "bg-danger/10 font-medium text-danger" : "text-(--ink-muted)"}`}>{r.overdue}</span>
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className="px-5 py-8 text-center text-sm text-(--ink-muted)">
                  {tr("Agrega vendedores en Administración → Equipo de ventas.")}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function Funnel({ tr, title, href, stages }: { tr: T; title: string; href: string; stages: { code: string; number: string; label: string; color: string; count: number }[] }) {
  const max = Math.max(1, ...stages.map((s) => s.count));
  return (
    <Card tr={tr} title={title} href={href}>
      <ul className="space-y-2.5 px-5 py-4">
        {stages.map((s, i) => (
          <li key={s.code} className="text-xs">
            <div className="mb-1 flex items-center justify-between gap-2">
              <span className="truncate text-(--ink)">
                <span className="text-(--ink-muted)">{s.number}</span> {s.label}
              </span>
              <span className="tabular-nums text-(--ink-muted)">{s.count}</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-(--surface-subtle)">
              <div className="h-full origin-left rounded-full" style={{ width: `${(s.count / max) * 100}%`, background: s.color, animation: `maya-grow-x 600ms cubic-bezier(0.2,0.8,0.2,1) ${i * 60}ms both` }} />
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

async function RecentLeads({ tr, locale, leads }: { tr: T; locale: Locale; leads: LeadRow[] }) {
  return (
    <Card tr={tr} title={tr("Nuevos esta semana")} subtitle={tr("Leads que llegaron en los últimos 7 días.")} href="/crm/leads">
      {leads.length === 0 ? (
        <p className="px-5 py-8 text-center text-sm text-(--ink-muted)">{tr("Sin leads nuevos esta semana.")}</p>
      ) : (
        <ul className="divide-y divide-(--border-card)">
          {leads.slice(0, 6).map((l) => (
            <li key={l.id}>
              <Link href={`/crm/leads?lead=${l.id}`} className="flex items-center justify-between gap-3 px-5 py-3 text-sm transition-colors hover:bg-(--surface-canvas)">
                <span className="truncate font-medium text-(--ink)">{l.name}</span>
                <span className="shrink-0 text-xs text-(--ink-muted)">{new Date(l.created_at).toLocaleDateString(INTL_LOCALE[locale], { day: "numeric", month: "short" })}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

async function OriginCard({ tr, leads, labels }: { tr: T; leads: LeadRow[]; labels: Record<string, string> }) {
  const groups = new Map<string, { total: number; deals: number }>();
  for (const l of leads) {
    const g = groups.get(l.origin ?? "") ?? { total: 0, deals: 0 };
    g.total += 1;
    if (l.deal_id) g.deals += 1;
    groups.set(l.origin ?? "", g);
  }
  const rows = Array.from(groups.entries()).sort((a, b) => b[1].total - a[1].total);
  const max = Math.max(1, ...rows.map(([, g]) => g.total));
  return (
    <Card tr={tr} title={tr("Leads por origen este mes")} subtitle={tr("Cuántos llegan y qué parte ya pidió cotización.")}>
      <ul className="space-y-3 px-5 py-4">
        {rows.length === 0 && <li className="py-6 text-center text-sm text-(--ink-muted)">{tr("Aún no hay leads este mes.")}</li>}
        {rows.map(([code, g], i) => (
          <li key={code || "sin"} className="text-xs">
            <div className="mb-1 flex items-center justify-between gap-2">
              <span className="text-(--ink)">{labels[code] ?? (code || tr("Sin origen"))}</span>
              <span className="tabular-nums text-(--ink-muted)">
                {g.total} · {tr("{pct}% a Deal", { pct: g.total ? Math.round((g.deals / g.total) * 100) : 0 })}
              </span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-(--surface-subtle)">
              <div className="h-full origin-left rounded-full bg-(--maya-neutral-black)" style={{ width: `${(g.total / max) * 100}%`, animation: `maya-grow-x 600ms cubic-bezier(0.2,0.8,0.2,1) ${i * 60}ms both` }} />
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

const OPS: Record<string, { title: keyof typeof HOME; items: (keyof typeof HOME)[] }> = {
  operaciones: { title: "Operaciones", items: ["Pedidos por entregar y entregas de hoy", "Embarques en camino y recepciones esperadas", "Ajustes de inventario por aprobar", "Inventario envejecido y placas sin ubicación"] },
  compras: { title: "Compras", items: ["Ofertas de proveedores que llegan por WhatsApp", "Órdenes de compra por recibir", "Embarques en camino y fechas de arribo"] },
  almacen: { title: "Almacén", items: ["Pedidos por surtir hoy", "Placas por recibir y ubicar", "Inventario por placa con fotos"] },
  finanzas: { title: "Finanzas", items: ["Cobranza vencida y por vencer", "Pagos a proveedores de la semana", "Ventas facturadas del mes"] },
  general: { title: "MAYA Systems", items: ["Pide a un administrador los permisos de tu área"] },
};

async function OperationsHome({ tr, persona }: { tr: T; persona: Persona }) {
  const ops = OPS[persona] ?? OPS.general;
  return (
    <section className="maya-stagger rounded-(--radius-card) border border-(--border-card) bg-white p-6 shadow-(--shadow-card)">
      <span className="rounded-full bg-(--surface-subtle) px-2.5 py-1 text-[11px] font-medium text-(--ink-muted)">{tr("Siguiente fase · ERP")}</span>
      <h2 className="mt-3 text-base font-medium text-(--ink)">{tr("Tu inicio de {area}", { area: tr(ops.title) })}</h2>
      <p className="mt-1 text-sm text-(--ink-muted)">{tr("Cuando el ERP esté listo, aquí verás:")}</p>
      <ul className="mt-4 space-y-2">
        {ops.items.map((it) => (
          <li key={it} className="flex items-center gap-2 text-sm text-(--ink)">
            <span className="size-1.5 rounded-full bg-(--maya-neutral-black)" aria-hidden />
            {tr(it)}
          </li>
        ))}
      </ul>
      <Link href="/erp" className="mt-5 inline-flex h-9 items-center rounded-full border border-(--border-card) px-4 text-xs font-medium text-(--ink) transition-colors hover:bg-(--surface-canvas)">
        {tr("Ver el plan del ERP →")}
      </Link>
    </section>
  );
}
