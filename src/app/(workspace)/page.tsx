import Link from "next/link";
import { ActionList, Alert, AnimatedNumber, Badge, ColumnChart, EmptyLine, Kpi, KpiRow, ListRow, Meter, PageHeader, SectionCard, SlabStrip, type ActionItem as Action, type BlockTone as Tone } from "@/components/ui";
import { Icon } from "@/components/layout/icons";
import { spaceAccess } from "@/config/navigation";
import { ERP_ENABLED } from "@/config/features";
import { DEAL_STAGES, LEAD_STAGES, todayInMexico } from "@/lib/crm/config";
import { loadPeople } from "@/lib/crm/data";
import { computeErpSales, toMxn, type DOrder, type DPayment, type DRate } from "@/lib/crm/dashboard-erp";
import { GOAL_KEYS, monthBounds, monthElapsed, progressOf, type GoalKey, type GoalRow, type Progress } from "@/lib/crm/goals";
import { STALE_DAYS, addDays, daysBetween } from "@/lib/crm/display";
import { leadTitle } from "@/lib/crm/display";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { LiveRefresh } from "@/components/realtime/live-refresh";
import { INTL_LOCALE, makeTr, trLoose, type Tr } from "@/lib/i18n";
import { getLocale } from "@/lib/i18n/server";
import { HOME } from "@/lib/i18n/phrases/home";
import { CRM_CONFIG } from "@/lib/i18n/phrases/crm-config";
import { ERP_LABELS } from "@/lib/i18n/phrases/erp-labels";
import { ORDER_STATUS_LABEL, ORDER_STATUS_TONE, type OrderStatus } from "./erp/sales/orders-shared";

type T = Tr<typeof HOME>;

export async function generateMetadata() {
  return { title: makeTr(HOME, await getLocale())("Inicio") };
}

const OPEN_LEADS = ["por_contactar", "contactado_sin_respuesta", "contactado_con_respuesta", "calificado"];
const OPEN_DEALS = ["cotizacion_solicitada", "cotizacion_enviada", "en_negociacion", "en_pausa"];
const DEAL_PATH = DEAL_STAGES.filter((s) => s.code !== "perdida");

type LeadRow = { id: string; name: string; stage: string; owner_id: string | null; origin: string | null; created_at: string; deal_id: string | null; contact_name: string | null; company: string | null; project: string | null };
type DealRow = { id: string; name: string; stage: string; owner_id: string | null; value_mxn: number | null; stage_changed_at: string; created_at: string; contact_name: string | null; expected_close: string | null; closed_at: string | null };
type AlertRow = { id: string; entity: string; name: string; owner_id: string | null; severity: string; title: string; due_date: string | null };
type OrderRow = DOrder & { project_name: string | null; account_id: string | null };
type Persona = "direccion" | "gerencia" | "vendedor" | "marketing" | "compras" | "almacen" | "finanzas" | "general";

function personaOf(codes: Set<string>): Persona {
  if (codes.has("direccion") || codes.has("admin_sistema")) return "direccion";
  if (codes.has("gerencia_ventas")) return "gerencia";
  if (codes.has("vendedor")) return "vendedor";
  if (codes.has("marketing")) return "marketing";
  if (codes.has("compras")) return "compras";
  if (codes.has("almacen") || codes.has("operaciones")) return "almacen";
  if (codes.has("finanzas") || codes.has("contador")) return "finanzas";
  return "general";
}

const rows = <X,>(r: { data: unknown } | null | undefined) => ((r?.data ?? []) as X[]);

/**
 * Inicio por rol (ADR-086). El mismo molde para todos: saludo con lo importante del día, cuatro indicadores,
 * «Tu día» con lo que pide acción y dos tableros del área. Todo sale del CRM y del ERP y se actualiza solo;
 * la base (RLS) limita a cada quien a lo suyo.
 */
export default async function Home() {
  const [user, locale] = await Promise.all([getCurrentUser(), getLocale()]);
  const tr = makeTr(HOME, locale);
  const L = (s: string) => trLoose(CRM_CONFIG, s, locale);
  const LE = (s: string) => trLoose(ERP_LABELS, s, locale);
  const P = user.permissions;
  // Las metas las captura gerencia (pantalla Metas); quien no puede abrirla no ve el enlace.
  const goalsLink = P.has("crm.config.manage") ? { href: "/crm/metas", linkLabel: tr("Ver metas") } : {};
  const access = spaceAccess(P);
  const persona = personaOf(new Set(user.roles.map((r) => r.code)));
  const first = user.fullName ? user.fullName.split(" ")[0] : "";
  const today = todayInMexico();
  const month = today.slice(0, 7);
  const money = (n: number) => new Intl.NumberFormat(INTL_LOCALE[locale], { style: "currency", currency: "MXN", maximumFractionDigits: 0 }).format(n);
  const short = (n: number) => (Math.abs(n) >= 1e6 ? `$${(n / 1e6).toLocaleString(INTL_LOCALE[locale], { maximumFractionDigits: 2 })} M` : money(n));
  const supabase = await createClient();

  const wantsCrm = access.crm && ["direccion", "gerencia", "vendedor", "marketing"].includes(persona);
  const wantsSales = ERP_ENABLED && ["direccion", "gerencia", "vendedor", "finanzas"].includes(persona);
  const wantsStock = ERP_ENABLED && ["direccion", "almacen"].includes(persona) && (P.has("erp.inventory.read") || P.has("erp.inventory.manage"));
  const wantsBuying = ERP_ENABLED && ["direccion", "gerencia", "compras", "almacen"].includes(persona);
  const mine = persona === "vendedor";
  const ordersQ = supabase.from("sales_orders").select("id, folio, deal_id, owner_id, status, currency_code, subtotal, discount_total, total, paid_total, confirmed_at, created_at, project_name, account_id").neq("status", "cancelado");
  const goalsQ = supabase.from("crm_sales_goals").select("owner_id, month, sold_mxn, quotes_sent, leads_attended").eq("month", monthBounds(month).first);

  // Todo en una sola ronda.
  const [leadsR, dealsR, alertsR, people, ordersR, paymentsR, ratesR, goalsR, goalCountsR, quotesR, posR, reqR, siplR, deliveriesR, unitsR, countsR, costsR, waR] = await Promise.all([
    wantsCrm ? supabase.from("leads").select("id, name, stage, owner_id, origin, created_at, deal_id, contact_name, company, project").order("created_at", { ascending: false }).limit(5000) : null,
    wantsCrm ? supabase.from("deals").select("id, name, stage, owner_id, value_mxn, stage_changed_at, created_at, contact_name, expected_close, closed_at").limit(5000) : null,
    wantsCrm ? supabase.from("crm_alerts").select("id, entity, name, owner_id, severity, title, due_date").limit(500) : null,
    wantsCrm ? loadPeople() : null,
    wantsSales ? (mine ? ordersQ.eq("owner_id", user.id) : ordersQ).limit(5000) : null,
    wantsSales ? supabase.from("sales_order_payments").select("order_id, amount, currency_code, exchange_rate, received_on, status").eq("status", "registrado").limit(10000) : null,
    wantsSales || wantsStock || wantsBuying ? supabase.from("exchange_rates").select("rate_date, rate, source").eq("currency_code", "USD").eq("base_currency_code", "MXN").order("rate_date").limit(5000) : null,
    wantsCrm && (mine || persona === "gerencia") ? (mine ? goalsQ.eq("owner_id", user.id) : goalsQ) : null,
    wantsCrm && (mine || persona === "gerencia") ? supabase.rpc("crm_goal_counts", { p_from: monthBounds(month).from, p_to: monthBounds(month).to }) : null,
    ["direccion", "gerencia"].includes(persona) && ERP_ENABLED ? supabase.from("quotes").select("id, folio, total, currency_code, owner_id, project_name, created_at").eq("status", "por_aprobar").order("created_at").limit(50) : null,
    wantsBuying ? supabase.from("purchase_orders").select("id, folio, total, currency_code, supplier_id, status, approval_requested_at").eq("status", "por_autorizar").order("approval_requested_at").limit(50) : null,
    wantsBuying ? supabase.from("purchase_requisitions").select("id, folio, description, qty, qty_covered, unit_code, sales_order_id, needed_by, created_at").eq("status", "por_comprar").order("created_at").limit(200) : null,
    wantsBuying || wantsStock ? supabase.from("supplier_invoices").select("id, folio, supplier_id, status, transit_status, eta, invoice_date, bl_date, arrived_on, customs_cleared_on, container_number").eq("status", "capturada").order("eta", { nullsFirst: false }).limit(50) : null,
    ["almacen", "direccion"].includes(persona) && ERP_ENABLED ? supabase.from("sales_deliveries").select("id, folio, order_id, status, fulfillment_type, requested_date").in("status", ["por_surtir", "surtida"]).order("requested_date", { nullsFirst: false }).limit(100) : null,
    wantsStock ? supabase.from("v_stock_units").select("id, status, condition_status, received_on, created_at, qty_on_hand, logistics_status").eq("logistics_status", "recibida").in("status", ["disponible", "apartada", "asignada"]).limit(20000) : null,
    wantsStock ? supabase.from("inventory_counts").select("id", { count: "exact", head: true }).eq("status", "abierto") : null,
    wantsStock && P.has("finance.costs.read") ? supabase.from("stock_unit_costs").select("stock_unit_id, landed_cost, currency_code").limit(20000) : null,
    P.has("crm.inbox.manage") ? supabase.from("conversations").select("unread_count, needs_human, taken_by").or("unread_count.gt.0,needs_human.eq.true").limit(2000) : null,
  ]);

  const rates = (() => {
    const rank: Record<string, number> = { documento: 0, manual: 1, banxico: 2, dof: 3 };
    return rows<DRate & { source: string }>(ratesR).sort((a, b) => a.rate_date.localeCompare(b.rate_date) || (rank[a.source] ?? 0) - (rank[b.source] ?? 0));
  })();
  const leads = rows<LeadRow>(leadsR);
  const deals = rows<DealRow>(dealsR);
  const alerts = rows<AlertRow>(alertsR).sort((a, b) => (a.severity === "vencido" ? 0 : 1) - (b.severity === "vencido" ? 0 : 1) || String(a.due_date ?? "").localeCompare(String(b.due_date ?? "")));
  const names = people?.names ?? {};
  const orders = rows<OrderRow>(ordersR);
  const payments = rows<DPayment>(paymentsR);
  const sales = wantsSales ? computeErpSales({ orders, payments, rates, deals: [], today, range: { from: monthBounds(month).from, to: monthBounds(month).to } }) : null;

  const overdue = alerts.filter((a) => a.severity === "vencido");
  const openDeals = deals.filter((d) => OPEN_DEALS.includes(d.stage));
  const inPlay = openDeals.reduce((s, d) => s + Number(d.value_mxn ?? 0), 0);
  const stale = openDeals.filter((d) => daysBetween(String(d.stage_changed_at).slice(0, 10), today) > STALE_DAYS).sort((a, b) => Number(b.value_mxn ?? 0) - Number(a.value_mxn ?? 0));
  const activeLeads = leads.filter((l) => OPEN_LEADS.includes(l.stage) && !l.deal_id);
  const weekAgo = addDays(today, -7);
  const newLeads = leads.filter((l) => l.created_at.slice(0, 10) >= weekAgo);
  const unassigned = activeLeads.filter((l) => !l.owner_id);

  // Metas del mes
  const goals = rows<GoalRow>(goalsR);
  const goalCounts = rows<{ owner_id: string; quotes_sent: number; leads_attended: number }>(goalCountsR);
  const elapsed = monthElapsed(month, today);
  const progressFor = (ownerId: string): { key: GoalKey; p: Progress }[] => {
    const g = goals.find((x) => x.owner_id === ownerId);
    if (!g) return [];
    const c = goalCounts.find((x) => x.owner_id === ownerId);
    const actual: Record<GoalKey, number> = { sold_mxn: sales?.bySeller[ownerId]?.soldMxn ?? 0, quotes_sent: c?.quotes_sent ?? 0, leads_attended: c?.leads_attended ?? 0 };
    return GOAL_KEYS.map((k) => ({ key: k, p: progressOf(g[k], actual[k], elapsed) })).filter((x) => x.p.goal !== null);
  };
  const dayOfMonth = Number(today.slice(8));
  const daysInMonth = Number(monthBounds(month).to.slice(8));

  // Compras y almacén
  const quotesToApprove = rows<{ id: string; folio: string; total: number; currency_code: string; owner_id: string | null; project_name: string | null }>(quotesR);
  const posToApprove = rows<{ id: string; folio: string; total: number; currency_code: string; supplier_id: string | null }>(posR);
  const reqs = rows<{ id: string; folio: string; description: string | null; qty: number; qty_covered: number; unit_code: string | null; needed_by: string | null }>(reqR);
  const sipls = rows<{ id: string; folio: string; supplier_id: string | null; transit_status: string | null; eta: string | null; invoice_date: string | null; bl_date: string | null; arrived_on: string | null; customs_cleared_on: string | null; container_number: string | null }>(siplR);
  const deliveries = rows<{ id: string; folio: string; order_id: string; status: string; fulfillment_type: string; requested_date: string | null }>(deliveriesR);
  const units = rows<{ id: string; status: string; condition_status: string | null; received_on: string | null; created_at: string; qty_on_hand: number }>(unitsR);
  const openCounts = (countsR as { count: number | null } | null)?.count ?? 0;
  const costs = new Map(rows<{ stock_unit_id: string; landed_cost: number | null; currency_code: string | null }>(costsR).map((c) => [c.stock_unit_id, c]));
  const soon = addDays(today, 7);
  const arriving = sipls.filter((s) => s.eta && s.eta <= soon);
  const docsSummary = wantsBuying && arriving.length
    ? rows<{ sipl_id: string; required_total: number; required_done: number }>(await supabase.rpc("erp_sipl_docs_summary", { p_ids: arriving.map((s) => s.id) }))
    : [];
  const missingDocs = docsSummary.filter((d) => d.required_done < d.required_total);
  const supplierIds = Array.from(new Set([...sipls.map((s) => s.supplier_id), ...posToApprove.map((p) => p.supplier_id)].filter(Boolean) as string[]));
  const suppliers = supplierIds.length
    ? Object.fromEntries(rows<{ id: string; legal_name: string; trade_name: string | null }>(await supabase.from("accounts").select("id, legal_name, trade_name").in("id", supplierIds)).map((a) => [a.id, a.trade_name || a.legal_name]))
    : {};
  const toInspect = units.filter((u) => u.condition_status === "pendiente_inspeccion").length;
  const held = units.filter((u) => u.status === "apartada" || u.status === "asignada");
  const unitValue = (id: string, qty: number) => {
    const c = costs.get(id);
    return c?.landed_cost ? toMxn(Number(c.landed_cost) * qty, c.currency_code, today, rates) : 0;
  };
  const stockValue = units.reduce((s, u) => s + unitValue(u.id, Number(u.qty_on_hand)), 0);
  const oldUnits = units.filter((u) => daysBetween((u.received_on ?? u.created_at).slice(0, 10), today) > 180);

  // WhatsApp (Administración y Marketing)
  const waRows = rows<{ unread_count: number; needs_human: boolean | null; taken_by: string | null }>(waR);
  const waWaiting = waRows.filter((x) => x.needs_human && !x.taken_by).length;

  const dateRaw = new Date().toLocaleDateString(INTL_LOCALE[locale], { weekday: "long", day: "numeric", month: "long", timeZone: "America/Mexico_City" });
  const dateLine = dateRaw.charAt(0).toUpperCase() + dateRaw.slice(1);
  const n = (v: number) => <AnimatedNumber value={v} />;
  const m = (v: number) => <AnimatedNumber value={Math.round(v)} format="money" />;
  const leadHref = (a: { entity: string; id: string }) => (a.entity === "lead" ? `/crm/leads?lead=${a.id}` : `/crm/deals?deal=${a.id}`);
  const alertActions = (list: AlertRow[], withOwner: boolean, max: number): Action[] =>
    list.slice(0, max).map((a) => ({
      key: `${a.entity}-${a.id}`,
      icon: a.entity === "lead" ? "leads" : "deals",
      tone: a.severity === "vencido" ? "danger" : "warning",
      title: a.entity === "lead" ? leadTitle({ name: a.name }).title : a.name,
      sub: [a.title, withOwner && a.owner_id ? names[a.owner_id] : null].filter(Boolean).join(" · "),
      href: leadHref(a),
      action: tr("Abrir"),
    }));
  const orderTone = (s: string): Tone => (ORDER_STATUS_TONE[s as OrderStatus] === "warning" ? "warning" : ORDER_STATUS_TONE[s as OrderStatus] === "ok" ? "ok" : "neutral");
  const realtime = (
    <LiveRefresh
      topics={[
        ...(wantsCrm ? (P.has("crm.deals.read") ? ["crm:lead:all", "crm:deal:all"] : [`crm:lead:owner:${user.id}`, `crm:deal:owner:${user.id}`]) : []),
        ...(wantsSales ? ["erp:orders:all"] : []),
        ...(wantsStock ? ["erp:inventory"] : []),
        ...(wantsBuying ? ["erp:purchases:all"] : []),
        ...(waR ? ["whatsapp:inbox:all"] : []),
      ]}
    />
  );

  // -------------------------------------------------------------------------------------------- Vendedor
  if (persona === "vendedor") {
    const myGoals = progressFor(user.id);
    const soldGoal = myGoals.find((g) => g.key === "sold_mxn")?.p;
    const toQuote = openDeals.filter((d) => d.stage === "cotizacion_solicitada");
    const myOrders = orders.filter((o) => o.status === "por_confirmar" || o.status === "confirmado").sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 5);
    const day: Action[] = [
      ...alertActions(overdue, false, 4),
      ...toQuote.slice(0, 2).map((d) => ({ key: `q-${d.id}`, icon: "document" as const, tone: "info" as Tone, title: tr("Cotizar «{name}»", { name: d.name }), sub: tr("Cotización solicitada hace {n} días", { n: daysBetween(d.stage_changed_at.slice(0, 10), today) }), href: `/crm/deals?deal=${d.id}`, action: tr("Cotizar") })),
      ...alertActions(alerts.filter((a) => a.severity !== "vencido"), false, 2),
    ].slice(0, 7);
    const summary = [
      overdue.length ? tr(overdue.length === 1 ? "1 seguimiento vencido" : "{n} seguimientos vencidos", { n: overdue.length }) : null,
      toQuote.length ? tr(toQuote.length === 1 ? "1 cotización por enviar" : "{n} cotizaciones por enviar", { n: toQuote.length }) : null,
    ].filter(Boolean);
    return (
      <div className="space-y-5">
        {realtime}
        <Greeting date={dateLine} hello={first ? tr("Hola, {name}", { name: first }) : tr("Hola")} lead={summary.length ? `${tr("Tienes")} ${summary.join(` ${tr("y")} `)}.` : tr("Vas al día: no tienes nada vencido.")} noRole={user.roles.length === 0} tr={tr} />
        <KpiRow>
          <Kpi href="/erp/sales/pedidos?mias=1" label={tr("Vendido este mes")} value={m(sales?.sold.mxn ?? 0)} context={soldGoal?.goal ? tr("Meta {goal} · {pct} %", { goal: short(soldGoal.goal), pct: Math.round(soldGoal.pct ?? 0) }) : tr("{n} pedidos confirmados · sin IVA", { n: sales?.sold.count ?? 0 })} />
          <Kpi href="/crm/deals" label={tr("En juego")} value={m(inPlay)} context={tr(openDeals.length === 1 ? "1 deal abierto" : "{n} deals abiertos", { n: openDeals.length })} />
          <Kpi href="/crm/leads" label={tr("Seguimientos vencidos")} value={n(overdue.length)} context={overdue.length ? tr("De {n} pendientes", { n: alerts.length }) : tr("Nada vencido")} attention={overdue.length > 0} />
          <Kpi href="/crm/leads" label={tr("Leads nuevos")} value={n(newLeads.length)} context={tr("Últimos 7 días")} />
        </KpiRow>
        <div className="grid gap-5 xl:grid-cols-[1.2fr_1fr]">
          <SectionCard title={tr("Tu día")} sub={tr("Lo más urgente primero")} href="/crm/leads" linkLabel={tr("Ir a Seguimiento")} delay={80}>
            <ActionList items={day} empty={tr("Al día. No hay seguimientos pendientes.")} />
          </SectionCard>
          <SectionCard title={tr("Tu meta del mes")} sub={tr("Día {d} de {total}", { d: dayOfMonth, total: daysInMonth })} {...goalsLink} delay={140}>
            {myGoals.length === 0 ? <EmptyLine>{tr("Gerencia aún no captura tu meta de este mes.")}</EmptyLine> : <GoalBars tr={tr} items={myGoals} money={money} />}
          </SectionCard>
        </div>
        <div className="grid gap-5 xl:grid-cols-2">
          <SectionCard title={tr("Tus deals")} sub={tr("Abiertos, de mayor a menor valor")} href="/crm/deals" linkLabel={tr("Ver deals")} delay={200}>
            <DealList deals={openDeals} money={money} L={L} empty={tr("Sin deals abiertos.")} />
          </SectionCard>
          <SectionCard title={tr("Tus pedidos")} sub={tr("Por confirmar y confirmados")} href="/erp/sales/pedidos?mias=1" linkLabel={tr("Ver pedidos")} delay={260}>
            {myOrders.length === 0 ? (
              <EmptyLine>{tr("Sin pedidos abiertos.")}</EmptyLine>
            ) : (
              <ul className="divide-y divide-(--border-card)">
                {myOrders.map((o, i) => (
                  <ListRow key={o.id} href={`/erp/sales/pedidos/${o.id}`} title={o.folio} sub={o.project_name ?? undefined} delay={300 + i * 40} right={<Badge tone={orderTone(o.status)}>{LE(ORDER_STATUS_LABEL[o.status as OrderStatus] ?? o.status)}</Badge>} />
                ))}
              </ul>
            )}
          </SectionCard>
        </div>
      </div>
    );
  }

  // -------------------------------------------------------------------------------------------- Gerencia de ventas
  if (persona === "gerencia") {
    const team = (people?.sellers ?? []).map((s) => ({ ...s, sold: sales?.bySeller[s.id]?.soldMxn ?? 0, goal: progressFor(s.id).find((g) => g.key === "sold_mxn")?.p ?? null, overdue: overdue.filter((a) => a.owner_id === s.id).length })).sort((a, b) => b.sold - a.sold);
    const teamGoal = team.reduce((s, x) => s + (x.goal?.goal ?? 0), 0);
    const approvals: Action[] = [
      ...quotesToApprove.map((q) => ({ key: `q-${q.id}`, icon: "document" as const, tone: "warning" as Tone, title: tr("{folio} · descuento por aprobar", { folio: q.folio }), sub: [q.owner_id ? names[q.owner_id] : null, q.project_name, money(toMxn(Number(q.total), q.currency_code, today, rates))].filter(Boolean).join(" · "), href: `/erp/sales/cotizaciones/${q.id}`, action: tr("Revisar") })),
      ...posToApprove.map((p) => ({ key: `po-${p.id}`, icon: "invoice" as const, tone: "info" as Tone, title: tr("{folio} · OC por autorizar", { folio: p.folio }), sub: [p.supplier_id ? suppliers[p.supplier_id] : null, `${Number(p.total).toLocaleString(INTL_LOCALE[locale], { maximumFractionDigits: 0 })} ${p.currency_code}`].filter(Boolean).join(" · "), href: `/erp/purchases/ordenes/${p.id}`, action: tr("Autorizar") })),
    ];
    const funnel = [
      { label: L("Leads"), v: leads.filter((l) => l.created_at.slice(0, 10) >= addDays(today, -90)).length },
      { label: L("Calificado"), v: leads.filter((l) => l.created_at.slice(0, 10) >= addDays(today, -90) && (l.stage === "calificado" || l.stage === "deal")).length },
      { label: tr("Deals"), v: deals.filter((d) => d.created_at.slice(0, 10) >= addDays(today, -90)).length },
      { label: tr("Ganados"), v: deals.filter((d) => d.created_at.slice(0, 10) >= addDays(today, -90) && d.stage === "ganada").length },
    ];
    return (
      <div className="space-y-5">
        {realtime}
        <Greeting
          date={dateLine}
          hello={first ? tr("Hola, {name}", { name: first }) : tr("Hola")}
          lead={[tr("Tu equipo lleva {sold}", { sold: money(sales?.sold.mxn ?? 0) }) + (teamGoal ? ` ${tr("de {goal}", { goal: short(teamGoal) })}` : ""), approvals.length ? tr(approvals.length === 1 ? "1 pendiente espera tu autorización" : "{n} pendientes esperan tu autorización", { n: approvals.length }) : null].filter(Boolean).join(" · ") + "."}
          noRole={false}
          tr={tr}
        />
        <KpiRow>
          <Kpi href="/crm/tablero" label={tr("Vendido del equipo")} value={m(sales?.sold.mxn ?? 0)} context={teamGoal ? tr("{pct} % de la meta · día {d} de {total}", { pct: Math.round(((sales?.sold.mxn ?? 0) / teamGoal) * 100), d: dayOfMonth, total: daysInMonth }) : tr("Este mes · sin IVA")} />
          <Kpi label={tr("Por autorizar")} value={n(approvals.length)} context={tr("{q} descuentos · {p} OC", { q: quotesToApprove.length, p: posToApprove.length })} attention={approvals.length > 0} />
          <Kpi href="/crm/leads" label={tr("Vencidos del equipo")} value={n(overdue.length)} context={team[0] && overdue.length ? tr("Más en: {name}", { name: [...team].sort((a, b) => b.overdue - a.overdue)[0].name }) : tr("Nada vencido")} attention={overdue.length > 0} />
          <Kpi href="/crm/leads" label={tr("Leads sin vendedor")} value={n(unassigned.length)} context={tr("Activos")} attention={unassigned.length > 0} />
        </KpiRow>
        <div className="grid gap-5 xl:grid-cols-[1.2fr_1fr]">
          <SectionCard title={tr("Espera tu autorización")} sub={tr("Descuentos y órdenes de compra")} delay={80}>
            <ActionList items={approvals.slice(0, 7)} empty={tr("Nada pendiente de autorizar.")} />
          </SectionCard>
          <SectionCard title={tr("Equipo")} sub={teamGoal ? tr("Vendido contra meta este mes") : tr("Vendido este mes (sin IVA)")} {...goalsLink} delay={140}>
            {team.length === 0 ? <EmptyLine>{tr("Agrega vendedores en Administración → Equipo de ventas.")}</EmptyLine> : team.map((s, i) => (
              <Meter key={s.id} label={<span className="flex items-center gap-2">{s.name}{s.overdue > 0 && <span className="rounded-full bg-danger/10 px-1.5 text-xs font-medium tabular-nums text-danger">{s.overdue}</span>}</span>} value={s.goal?.goal ? `${short(s.sold)} / ${short(s.goal.goal)}` : short(s.sold)} pct={s.goal?.goal ? (s.sold / s.goal.goal) * 100 : (s.sold / Math.max(1, team[0].sold)) * 100} tone={s.goal?.status === "cumplida" ? "ok" : s.goal?.status === "atrasada" ? "warning" : "ink"} delay={200 + i * 60} />
            ))}
          </SectionCard>
        </div>
        <div className="grid gap-5 xl:grid-cols-2">
          <SectionCard title={tr("Deals estancados")} sub={tr("Más de {n} días en la misma etapa", { n: STALE_DAYS })} href="/crm/deals" linkLabel={tr("Ver deals")} delay={200}>
            <ActionList
              items={stale.slice(0, 6).map((d) => ({ key: d.id, icon: "clock" as never, tone: "warning", title: d.name, sub: [d.owner_id ? names[d.owner_id] : null, tr("{n} días en «{stage}»", { n: daysBetween(d.stage_changed_at.slice(0, 10), today), stage: L(DEAL_STAGES.find((s) => s.code === d.stage)?.label ?? d.stage) }), d.value_mxn ? money(Number(d.value_mxn)) : null].filter(Boolean).join(" · "), href: `/crm/deals?deal=${d.id}`, action: tr("Ver") }))}
              empty={tr("Ningún deal estancado.")}
            />
          </SectionCard>
          <SectionCard title={tr("Embudo")} sub={tr("Lo que entró en los últimos 90 días")} href="/crm/tablero" linkLabel={tr("Ver tablero")} delay={260}>
            {funnel.map((f, i) => (
              <Meter key={f.label} label={f.label} value={`${f.v}${i > 0 && funnel[0].v ? ` · ${Math.round((f.v / funnel[0].v) * 100)} %` : ""}`} pct={(f.v / Math.max(1, funnel[0].v)) * 100} tone={i === 3 ? "ok" : i === 0 ? "ink" : "info"} delay={300 + i * 70} />
            ))}
          </SectionCard>
        </div>
      </div>
    );
  }

  // -------------------------------------------------------------------------------------------- Dirección (y Finanzas)
  if (persona === "direccion" || persona === "finanzas") {
    const weeks = (() => {
      const { from, to } = monthBounds(month);
      const out: { label: string; a: number; b: number }[] = [];
      for (let start = from, i = 1; start <= to; start = addDays(start, 7), i++) {
        const end = addDays(start, 6) > to ? to : addDays(start, 6);
        const w = computeErpSales({ orders, payments, rates, deals: [], today, range: { from: start, to: end } });
        out.push({ label: tr("Sem {n}", { n: i }), a: w.sold.mxn, b: w.paid.mxn });
      }
      return out;
    })();
    const sellers = (people?.sellers ?? []).map((s) => ({ ...s, sold: sales?.bySeller[s.id]?.soldMxn ?? 0 })).filter((s) => s.sold > 0).sort((a, b) => b.sold - a.sold);
    const alertsList: Action[] = [
      ...(sales && sales.receivable.count ? [{ key: "cxc", icon: "finance" as const, tone: "warning" as Tone, title: tr(sales.receivable.count === 1 ? "1 pedido con saldo por cobrar" : "{n} pedidos con saldo por cobrar", { n: sales.receivable.count }), sub: money(sales.receivable.mxn), href: "/erp/sales/pedidos?estado=abiertos", action: tr("Ver") }] : []),
      ...(sales && sales.pending.count ? [{ key: "pc", icon: "orders" as const, tone: "info" as Tone, title: tr(sales.pending.count === 1 ? "1 pedido espera anticipo" : "{n} pedidos esperan anticipo", { n: sales.pending.count }), sub: tr("El más antiguo, hace {n} días", { n: sales.pending.oldestDays }), href: "/erp/sales/pedidos", action: tr("Ver") }] : []),
      ...(arriving.length ? [{ key: "arr", icon: "ship" as const, tone: "info" as Tone, title: tr(arriving.length === 1 ? "1 embarque llega en 7 días" : "{n} embarques llegan en 7 días", { n: arriving.length }), sub: missingDocs.length ? tr("{n} con documentos pendientes", { n: missingDocs.length }) : arriving.map((s) => s.folio).join(", "), href: "/erp/purchases/sipl?estado=transito", action: tr("Ver") }] : []),
      ...(overdue.length ? [{ key: "ov", icon: "follow" as const, tone: "danger" as Tone, title: tr(overdue.length === 1 ? "1 seguimiento vencido en el equipo" : "{n} seguimientos vencidos en el equipo", { n: overdue.length }), sub: unassigned.length ? tr("{n} leads sin vendedor", { n: unassigned.length }) : undefined, href: "/crm/leads", action: tr("Ver") }] : []),
      ...(stale.length ? [{ key: "st", icon: "deals" as const, tone: "warning" as Tone, title: tr(stale.length === 1 ? "1 deal estancado" : "{n} deals estancados", { n: stale.length }), sub: tr("{v} en juego", { v: money(stale.reduce((s, d) => s + Number(d.value_mxn ?? 0), 0)) }), href: "/crm/deals", action: tr("Ver") }] : []),
      ...(posToApprove.length ? [{ key: "po", icon: "invoice" as const, tone: "info" as Tone, title: tr(posToApprove.length === 1 ? "1 OC por autorizar" : "{n} OC por autorizar", { n: posToApprove.length }), href: "/erp/purchases/ordenes?estado=por_autorizar", action: tr("Ver") }] : []),
      ...(quotesToApprove.length ? [{ key: "qa", icon: "document" as const, tone: "warning" as Tone, title: tr(quotesToApprove.length === 1 ? "1 descuento por aprobar" : "{n} descuentos por aprobar", { n: quotesToApprove.length }), href: "/erp/sales/cotizaciones", action: tr("Ver") }] : []),
    ];
    const totalUnits = units.length || 1;
    return (
      <div className="space-y-5">
        {realtime}
        <Greeting date={dateLine} hello={first ? tr("Hola, {name}", { name: first }) : tr("Hola")} lead={tr("Este mes: {sold} vendido · {rec} por cobrar.", { sold: money(sales?.sold.mxn ?? 0), rec: money(sales?.receivable.mxn ?? 0) })} noRole={user.roles.length === 0} tr={tr} />
        {waR && waWaiting > 0 && (
          <Link href="/whatsapp" className="maya-stagger flex items-center gap-3 rounded-[16px] border border-warning/30 bg-warning/10 px-4 py-3 text-table text-(--ink) transition-colors hover:bg-warning/15">
            <Icon name="whatsapp" className="size-4" />
            <span className="flex-1 font-medium">{tr(waWaiting === 1 ? "1 conversación de WhatsApp espera a una persona" : "{n} conversaciones de WhatsApp esperan a una persona", { n: waWaiting })}</span>
            <span className="text-xs font-medium">{tr("Abrir Bandeja")}</span>
          </Link>
        )}
        <KpiRow>
          <Kpi href="/crm/tablero" label={tr("Vendido")} value={m(sales?.sold.mxn ?? 0)} context={tr("Este mes · sin IVA")} />
          <Kpi href="/crm/tablero" label={tr("Cobrado")} value={m(sales?.paid.mxn ?? 0)} context={tr("Anticipos y pagos del mes")} />
          <Kpi href="/erp/sales/pedidos?estado=abiertos" label={tr("Por cobrar")} value={m(sales?.receivable.mxn ?? 0)} context={tr(sales?.receivable.count === 1 ? "1 pedido con saldo" : "{n} pedidos con saldo", { n: sales?.receivable.count ?? 0 })} attention={(sales?.receivable.count ?? 0) > 0} />
          {wantsStock ? (
            <Kpi href="/erp/inventory/antiguedad" label={tr("Inventario")} value={costs.size ? m(stockValue) : n(units.length)} context={costs.size ? tr("{n} placas · costo aterrizado", { n: units.length }) : tr("Placas en bodega")} />
          ) : (
            <Kpi href="/crm/deals" label={tr("En juego")} value={m(inPlay)} context={tr(openDeals.length === 1 ? "1 deal abierto" : "{n} deals abiertos", { n: openDeals.length })} />
          )}
        </KpiRow>
        <div className="grid gap-5 xl:grid-cols-[1.2fr_1fr]">
          <SectionCard title={tr("Ventas y cobranza")} sub={tr("Por semana, este mes")} href="/crm/tablero" linkLabel={tr("Ver tablero")} delay={80}>
            {weeks.some((w) => w.a || w.b) ? <ColumnChart weeks={weeks} labels={[tr("Vendido"), tr("Cobrado")]} format={money} /> : <EmptyLine>{tr("Aún no hay ventas ni cobros este mes.")}</EmptyLine>}
          </SectionCard>
          <SectionCard title={tr("Alertas")} sub={tr("Lo que conviene saber hoy")} delay={140}>
            <ActionList items={alertsList} empty={tr("Todo en orden por ahora.")} />
          </SectionCard>
        </div>
        <div className="grid gap-5 xl:grid-cols-2">
          <SectionCard title={tr("Vendedores")} sub={tr("Vendido este mes (sin IVA)")} href="/crm/tablero" linkLabel={tr("Ver equipo")} delay={200}>
            {sellers.length === 0 ? <EmptyLine>{tr("Aún no hay ventas confirmadas este mes.")}</EmptyLine> : sellers.slice(0, 7).map((s, i) => <Meter key={s.id} label={s.name} value={short(s.sold)} pct={(s.sold / sellers[0].sold) * 100} tone={i === 0 ? "ok" : "ink"} delay={260 + i * 60} />)}
          </SectionCard>
          {wantsStock ? (
            <SectionCard title={tr("Inventario")} sub={tr("Lo que se mueve y lo que no")} href="/erp/inventory/antiguedad" linkLabel={tr("Ver antigüedad")} delay={260}>
              <Meter label={tr("Disponible")} value={tr("{n} placas", { n: units.filter((u) => u.status === "disponible").length })} pct={(units.filter((u) => u.status === "disponible").length / totalUnits) * 100} tone="ok" delay={320} href="/erp/inventory/busqueda?vista=placas" />
              <Meter label={tr("Apartado o asignado")} value={tr("{n} placas", { n: held.length })} pct={(held.length / totalUnits) * 100} tone="info" delay={380} href="/erp/inventory/apartados" />
              <Meter label={tr("Más de 180 días en bodega")} value={tr("{n} placas", { n: oldUnits.length })} pct={(oldUnits.length / totalUnits) * 100} tone="warning" delay={440} href="/erp/inventory/antiguedad" />
            </SectionCard>
          ) : (
            <SectionCard title={tr("Pedidos que esperan anticipo")} sub={tr("Los más antiguos primero")} href="/erp/sales/pedidos" linkLabel={tr("Ver pedidos")} delay={260}>
              {sales && sales.pending.list.length ? (
                <ul className="divide-y divide-(--border-card)">
                  {sales.pending.list.map((o, i) => <ListRow key={o.id} href={`/erp/sales/pedidos/${o.id}`} title={o.folio} sub={tr("Hace {n} días", { n: o.days })} right={<span className="text-table font-medium tabular-nums">{money(o.mxn)}</span>} delay={300 + i * 40} />)}
                </ul>
              ) : <EmptyLine>{tr("Ninguno por ahora.")}</EmptyLine>}
            </SectionCard>
          )}
        </div>
      </div>
    );
  }

  // -------------------------------------------------------------------------------------------- Almacén
  if (persona === "almacen") {
    const toShip = deliveries.filter((d) => d.status === "por_surtir" || d.status === "surtida");
    const day: Action[] = [
      ...toShip.slice(0, 5).map((d) => ({ key: d.id, icon: "ship" as const, tone: (d.requested_date && d.requested_date <= today ? "warning" : "info") as Tone, title: tr("Salida {folio}", { folio: d.folio }), sub: [d.status === "surtida" ? tr("Surtida, falta entregar") : tr("Por surtir"), d.fulfillment_type === "recoge" ? tr("Recoge el cliente") : tr("Entrega"), d.requested_date ? tr("para el {date}", { date: d.requested_date }) : null].filter(Boolean).join(" · "), href: `/erp/sales/remisiones/${d.id}`, action: d.status === "surtida" ? tr("Entregar") : tr("Preparar") })),
      ...(toInspect ? [{ key: "insp", icon: "stock" as const, tone: "warning" as Tone, title: tr(toInspect === 1 ? "Inspeccionar 1 placa" : "Inspeccionar {n} placas", { n: toInspect }), sub: tr("Recibidas sin revisar"), href: "/erp/inventory/busqueda?vista=placas", action: tr("Revisar") }] : []),
      ...(openCounts ? [{ key: "cnt", icon: "lists" as const, tone: "info" as Tone, title: tr(openCounts === 1 ? "1 conteo abierto" : "{n} conteos abiertos", { n: openCounts }), href: "/erp/inventory/conteo", action: tr("Continuar") }] : []),
    ];
    return (
      <div className="space-y-5">
        {realtime}
        <Greeting date={dateLine} hello={first ? tr("Hola, {name}", { name: first }) : tr("Hola")} lead={tr("{s} salidas pendientes · {a} embarques llegan en 7 días.", { s: toShip.length, a: arriving.length })} noRole={user.roles.length === 0} tr={tr} />
        <KpiRow>
          <Kpi href="/erp/sales/remisiones?estado=por_surtir" label={tr("Salidas pendientes")} value={n(toShip.length)} context={tr("{n} para hoy o antes", { n: toShip.filter((d) => d.requested_date && d.requested_date <= today).length })} attention={toShip.some((d) => d.requested_date && d.requested_date < today)} />
          <Kpi href="/erp/inventory/busqueda?filtro=transito" label={tr("Por recibir")} value={n(arriving.length)} context={tr("Llegan en 7 días")} />
          <Kpi href="/erp/inventory/apartados" label={tr("Placas apartadas")} value={n(held.length)} context={tr("Apartadas o asignadas a pedido")} />
          <Kpi href="/erp/inventory/busqueda?vista=placas" label={tr("Por inspeccionar")} value={n(toInspect)} context={tr("Recibidas sin revisar")} attention={toInspect > 0} />
        </KpiRow>
        <div className="grid gap-5 xl:grid-cols-[1.2fr_1fr]">
          <SectionCard title={tr("Hoy en bodega")} sub={tr("Salidas, inspección y conteos")} href="/erp/sales/remisiones" linkLabel={tr("Ver salidas")} delay={80}>
            <ActionList items={day} empty={tr("Nada pendiente en bodega.")} />
          </SectionCard>
          <ArrivingCard tr={tr} sipls={sipls} suppliers={suppliers} today={today} delay={140} />
        </div>
      </div>
    );
  }

  // -------------------------------------------------------------------------------------------- Compras
  if (persona === "compras") {
    const day: Action[] = [
      ...(reqs.length ? [{ key: "req", icon: "lists" as const, tone: "warning" as Tone, title: tr(reqs.length === 1 ? "1 requisición por comprar" : "{n} requisiciones por comprar", { n: reqs.length }), sub: reqs.slice(0, 3).map((r) => r.description ?? r.folio).join(" · "), href: "/erp/purchases/requisiciones", action: tr("Armar OC") }] : []),
      ...missingDocs.slice(0, 3).map((d) => {
        const s = sipls.find((x) => x.id === d.sipl_id);
        return { key: `doc-${d.sipl_id}`, icon: "document" as const, tone: "warning" as Tone, title: tr("{folio}: faltan {n} documentos", { folio: s?.folio ?? "", n: d.required_total - d.required_done }), sub: s?.eta ? tr("Llega el {date}", { date: s.eta }) : undefined, href: `/erp/purchases/sipl/${d.sipl_id}`, action: tr("Subir") };
      }),
      ...posToApprove.slice(0, 3).map((p) => ({ key: `po-${p.id}`, icon: "invoice" as const, tone: "info" as Tone, title: tr("{folio} · OC por autorizar", { folio: p.folio }), sub: p.supplier_id ? suppliers[p.supplier_id] : undefined, href: `/erp/purchases/ordenes/${p.id}`, action: tr("Ver") })),
    ];
    return (
      <div className="space-y-5">
        {realtime}
        <Greeting date={dateLine} hello={first ? tr("Hola, {name}", { name: first }) : tr("Hola")} lead={tr("{r} requisiciones por comprar · {p} OC por autorizar · {s} embarques en camino.", { r: reqs.length, p: posToApprove.length, s: sipls.length })} noRole={user.roles.length === 0} tr={tr} />
        <KpiRow>
          <Kpi href="/erp/purchases/requisiciones" label={tr("Por comprar")} value={n(reqs.length)} context={tr("Requisiciones abiertas")} attention={reqs.length > 0} />
          <Kpi href="/erp/purchases/ordenes?estado=por_autorizar" label={tr("OC por autorizar")} value={n(posToApprove.length)} context={tr("Esperan a quien autoriza")} />
          <Kpi href="/erp/purchases/sipl?estado=transito" label={tr("En camino")} value={n(sipls.length)} context={tr("{n} llegan en 7 días", { n: arriving.length })} />
          <Kpi href="/erp/purchases/sipl?estado=transito" label={tr("Documentos faltantes")} value={n(missingDocs.length)} context={tr("Embarques que llegan en 7 días")} attention={missingDocs.length > 0} />
        </KpiRow>
        <div className="grid gap-5 xl:grid-cols-[1.2fr_1fr]">
          <SectionCard title={tr("Por hacer")} sub={tr("Requisiciones, documentos y autorizaciones")} delay={80}>
            <ActionList items={day} empty={tr("Nada pendiente en compras.")} />
          </SectionCard>
          <ArrivingCard tr={tr} sipls={sipls} suppliers={suppliers} today={today} delay={140} />
        </div>
      </div>
    );
  }

  // -------------------------------------------------------------------------------------------- Marketing y general
  const byOrigin = new Map<string, { total: number; deals: number }>();
  for (const l of leads.filter((x) => x.created_at.slice(0, 7) === month)) {
    const g = byOrigin.get(l.origin ?? "") ?? { total: 0, deals: 0 };
    g.total += 1;
    if (l.deal_id) g.deals += 1;
    byOrigin.set(l.origin ?? "", g);
  }
  const origins = Array.from(byOrigin.entries()).sort((a, b) => b[1].total - a[1].total);
  const { data: originOptions } = persona === "marketing" ? await supabase.from("crm_options").select("code, label").eq("list", "origen") : { data: null };
  const originLabel = Object.fromEntries((originOptions ?? []).map((o) => [o.code as string, o.label as string]));
  return (
    <div className="space-y-5">
      {realtime}
      <Greeting date={dateLine} hello={first ? tr("Hola, {name}", { name: first }) : tr("Hola")} lead={persona === "marketing" ? tr("{n} leads nuevos en los últimos 7 días.", { n: newLeads.length }) : tr("Bienvenido a MAYA Systems.")} noRole={user.roles.length === 0} tr={tr} />
      {persona === "marketing" ? (
        <>
          <KpiRow>
            <Kpi href="/crm/leads" label={tr("Leads nuevos")} value={n(newLeads.length)} context={tr("Últimos 7 días")} />
            <Kpi href="/crm/leads" label={tr("Leads este mes")} value={n(leads.filter((l) => l.created_at.slice(0, 7) === month).length)} context={tr("Desde el día 1")} />
            <Kpi href="/crm/leads" label={tr("Leads activos")} value={n(activeLeads.length)} context={tr("En seguimiento por ventas")} />
            <Kpi href="/whatsapp" label={tr("WhatsApp")} value={n(waWaiting)} context={tr("Esperan a una persona")} attention={waWaiting > 0} />
          </KpiRow>
          <div className="grid gap-5 xl:grid-cols-2">
            <SectionCard title={tr("Leads por origen este mes")} sub={tr("Cuántos llegan y qué parte ya pidió cotización")} delay={80}>
              {origins.length === 0 ? <EmptyLine>{tr("Aún no hay leads este mes.")}</EmptyLine> : origins.map(([code, g], i) => (
                <Meter key={code || "sin"} label={originLabel[code] ?? (code || tr("Sin origen"))} value={`${g.total} · ${tr("{pct} % a deal", { pct: g.total ? Math.round((g.deals / g.total) * 100) : 0 })}`} pct={(g.total / origins[0][1].total) * 100} delay={140 + i * 60} />
              ))}
            </SectionCard>
            <SectionCard title={tr("Embudo de leads")} sub={tr("Leads activos por etapa")} href="/crm/leads" linkLabel={tr("Ver leads")} delay={140}>
              {LEAD_STAGES.filter((s) => OPEN_LEADS.includes(s.code)).map((s, i) => {
                const c = activeLeads.filter((l) => l.stage === s.code).length;
                return <Meter key={s.code} label={L(s.label)} value={c} pct={(c / Math.max(1, activeLeads.length)) * 100} tone="info" delay={200 + i * 60} />;
              })}
            </SectionCard>
          </div>
        </>
      ) : (
        <SectionCard title={tr("Tu inicio")} sub={tr("Tu usuario aún no tiene un área con tablero propio.")}>
          <EmptyLine>{tr("Pide a un administrador los permisos de tu área.")}</EmptyLine>
        </SectionCard>
      )}
    </div>
  );
}

/** Saludo: fecha, «Hola, …» y lo importante del día en una frase. */
function Greeting({ date, hello, lead, noRole, tr }: { date: string; hello: string; lead: string; noRole: boolean; tr: T }) {
  return (
    <>
      <PageHeader eyebrow={date} title={hello} lead={lead} />
      {noRole && <Alert tone="warning">{tr("Tu usuario todavía no tiene un rol. Pide a un administrador que te lo asigne en Administración → Usuarios y permisos.")}</Alert>}
    </>
  );
}

const GOAL_LABEL: Record<GoalKey, "Vendido" | "Cotizaciones enviadas" | "Leads atendidos"> = { sold_mxn: "Vendido", quotes_sent: "Cotizaciones enviadas", leads_attended: "Leads atendidos" };

function GoalBars({ tr, items, money }: { tr: T; items: { key: GoalKey; p: Progress }[]; money: (n: number) => string }) {
  const show = (k: GoalKey, v: number) => (k === "sold_mxn" ? money(v) : String(Math.round(v)));
  return (
    <div>
      {items.map(({ key, p }, i) => (
        <Meter
          key={key}
          label={tr(GOAL_LABEL[key])}
          value={`${show(key, p.actual)} / ${show(key, p.goal ?? 0)}`}
          pct={p.pct ?? 0}
          tone={p.status === "cumplida" ? "ok" : p.status === "atrasada" ? "warning" : key === "sold_mxn" ? "ink" : "info"}
          delay={200 + i * 70}
          hint={p.status === "cumplida" ? tr("¡Meta cumplida!") : p.status === "atrasada" ? tr("Faltan {v} · vas abajo del ritmo", { v: show(key, Math.max(0, (p.goal ?? 0) - p.actual)) }) : tr("Faltan {v} · vas en ritmo", { v: show(key, Math.max(0, (p.goal ?? 0) - p.actual)) })}
        />
      ))}
    </div>
  );
}

function DealList({ deals, money, L, empty }: { deals: DealRow[]; money: (n: number) => string; L: (s: string) => string; empty: string }) {
  const top = [...deals].sort((a, b) => Number(b.value_mxn ?? 0) - Number(a.value_mxn ?? 0)).slice(0, 5);
  if (top.length === 0) return <EmptyLine>{empty}</EmptyLine>;
  return (
    <ul className="divide-y divide-(--border-card)">
      {top.map((d, i) => {
        const idx = DEAL_PATH.findIndex((s) => s.code === d.stage);
        return (
          <ListRow
            key={d.id}
            href={`/crm/deals?deal=${d.id}`}
            title={d.name}
            sub={[d.contact_name, L(DEAL_STAGES.find((s) => s.code === d.stage)?.label ?? d.stage)].filter(Boolean).join(" · ")}
            delay={260 + i * 40}
            right={
              <>
                <SlabStrip steps={DEAL_PATH.map((s) => L(s.label))} current={Math.max(0, idx)} mini className="hidden w-24 sm:grid" />
                <span className="w-24 text-right text-table font-medium tabular-nums text-(--ink)">{d.value_mxn ? money(Number(d.value_mxn)) : "—"}</span>
              </>
            }
          />
        );
      })}
    </ul>
  );
}

const SIPL_STEPS = ["Factura", "Embarque", "Puerto", "Aduana", "Recibido"];
function ArrivingCard({ tr, sipls, suppliers, today, delay }: { tr: T; sipls: { id: string; folio: string; supplier_id: string | null; eta: string | null; invoice_date: string | null; bl_date: string | null; arrived_on: string | null; customs_cleared_on: string | null; container_number: string | null }[]; suppliers: Record<string, string>; today: string; delay: number }) {
  return (
    <SectionCard title={tr("Embarques en camino")} sub={tr("Por fecha de llegada")} href="/erp/purchases/sipl?estado=transito" linkLabel={tr("Ver SIPL")} delay={delay}>
      {sipls.length === 0 ? (
        <EmptyLine>{tr("Nada en camino.")}</EmptyLine>
      ) : (
        <ul className="divide-y divide-(--border-card)">
          {sipls.slice(0, 6).map((s, i) => {
            const step = s.customs_cleared_on ? 4 : s.arrived_on ? 3 : s.bl_date ? 1 : 0;
            const late = s.eta && s.eta < today;
            return (
              <ListRow
                key={s.id}
                href={`/erp/purchases/sipl/${s.id}`}
                title={s.folio}
                sub={[s.supplier_id ? suppliers[s.supplier_id] : null, s.container_number].filter(Boolean).join(" · ")}
                delay={delay + 60 + i * 40}
                right={
                  <>
                    <SlabStrip steps={SIPL_STEPS.map((x) => tr(x as "Factura"))} current={step} mini className="hidden w-24 sm:grid" />
                    <Badge tone={late ? "warning" : "info"}>{s.eta ? (late ? tr("ETA vencida") : s.eta) : tr("Sin ETA")}</Badge>
                  </>
                }
              />
            );
          })}
        </ul>
      )}
    </SectionCard>
  );
}
