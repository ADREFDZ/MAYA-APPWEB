import { ActionList, AnimatedNumber, ButtonLink, Kpi, KpiRow, Meter, PageHeader, SectionCard, type ActionItem } from "@/components/ui";
import { Icon } from "@/components/layout/icons";
import { LiveRefresh } from "@/components/realtime/live-refresh";
import { PRODUCT_TYPE_LABEL, formatQty, type ProductType } from "@/lib/erp/inventory";
import type { Locale } from "@/lib/i18n";
import { createClient } from "@/lib/supabase/server";
import type { CurrentUser } from "@/lib/session";
import { getTr, getTrLoose } from "@/lib/i18n/server";
import { ERP_LABELS } from "@/lib/i18n/phrases/erp-labels";
import { ERP_INVENTORY } from "@/lib/i18n/phrases/erp-inventory";
import { dateFormat } from "@/lib/i18n/format";

const dayFmt = dateFormat({ day: "2-digit", month: "short", timeZone: "America/Mexico_City" });
const DAY = 86_400_000;
const AGE_BANDS = [
  { key: "a", max: 90 },
  { key: "b", max: 180 },
  { key: "c", max: Infinity },
] as const;

type U = {
  product_type: string;
  product_name: string | null;
  logistics_status: string;
  condition_status: string;
  status: string;
  qty_on_hand: number;
  unit_code: string;
  received_on: string | null;
  created_at: string;
  alloc_order_status: string | null;
  alloc_hold_until: string | null;
};

/**
 * Resumen de Inventario (rediseño fase 2, ADR-098): molde «Inicio de sección». Cuatro cifras, lo que pide atención
 * con su botón, y la existencia por tipo y por antigüedad. La navegación vive en el menú y en el Inicio del ERP.
 * Todo sale de la base de datos y se actualiza solo (tiempo real).
 */
export async function InventoryHome({ user }: { user: CurrentUser; locale: Locale }) {
  const tr = await getTr(ERP_INVENTORY);
  const tl = await getTrLoose(ERP_LABELS);
  const p = user.permissions;
  const seeStock = p.has("erp.inventory.read") || p.has("erp.inventory.manage");
  const seeAdjust = seeStock || p.has("erp.inventory.adjust") || p.has("erp.inventory.approve");
  const seePurchasing = p.has("erp.purchasing.read") || p.has("erp.purchasing.manage");
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Mexico_City" });

  const supabase = await createClient();
  const [units, adjs, nextSipl] = await Promise.all([
    seeStock
      ? supabase.from("v_stock_units").select("product_type, product_name, logistics_status, condition_status, status, qty_on_hand, unit_code, received_on, created_at, alloc_order_status, alloc_hold_until").limit(20000)
      : null,
    seeAdjust ? supabase.from("inventory_adjustments").select("id", { count: "exact", head: true }).eq("status", "pendiente") : null,
    seePurchasing
      ? supabase.from("supplier_invoices").select("id, folio, container_number, eta").eq("status", "capturada").gte("eta", today).order("eta").limit(1).maybeSingle()
      : null,
  ]);

  const list = ((units?.data ?? []) as U[]).filter((u) => u.condition_status !== "baja");
  const inStock = list.filter((u) => u.logistics_status === "recibida" && Number(u.qty_on_hand) > 0);
  const m2 = inStock.filter((u) => u.unit_code === "M2").reduce((a, u) => a + Number(u.qty_on_hand), 0);
  const transit = list.filter((u) => u.logistics_status === "en_transito");
  const held = inStock.filter((u) => u.status === "apartada").length;
  const inOrder = inStock.filter((u) => u.status === "asignada");
  const endingSoon = inOrder.filter((u) => u.alloc_order_status === "por_confirmar" && u.alloc_hold_until && (Date.parse(`${u.alloc_hold_until}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / DAY <= 2).length;
  const pendingAdj = adjs?.count ?? 0;
  const sipl = (nextSipl?.data ?? null) as { id: string; folio: string; container_number: string | null; eta: string | null } | null;

  // Antigüedad desde que entró a bodega (o se capturó).
  const ageOf = (u: U) => Math.floor((Date.now() - new Date(u.received_on ? `${u.received_on}T12:00:00` : u.created_at).getTime()) / DAY);
  const bands = AGE_BANDS.map((b, i) => inStock.filter((u) => ageOf(u) <= b.max && (i === 0 || ageOf(u) > AGE_BANDS[i - 1].max)).length);
  const old = inStock.filter((u) => ageOf(u) > 180);
  const oldTop = Object.entries(old.reduce<Record<string, number>>((a, u) => ((a[u.product_name ?? "—"] = (a[u.product_name ?? "—"] ?? 0) + 1), a), {}))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map(([k]) => k);
  const byType = inStock.reduce<Record<string, number>>((a, u) => ((a[u.product_type] = (a[u.product_type] ?? 0) + 1), a), {});
  const types = (Object.keys(PRODUCT_TYPE_LABEL) as ProductType[]).filter((t) => byType[t]);
  const total = Math.max(1, inStock.length);
  const n = (v: number) => <AnimatedNumber value={v} />;

  const todo: ActionItem[] = [
    ...(pendingAdj > 0
      ? [{ key: "adj", icon: "adjust" as const, tone: "warning" as const, title: pendingAdj === 1 ? tr("1 ajuste por aprobar") : tr("{n} ajustes por aprobar", { n: pendingAdj }), sub: tr("Revísalos antes de que cambie el saldo."), href: "/erp/inventory/ajustes", action: tr("Revisar") }]
      : []),
    ...(endingSoon > 0
      ? [{ key: "soon", icon: "lock" as const, tone: "warning" as const, title: endingSoon === 1 ? tr("1 placa en pedido vence pronto") : tr("{n} placas en pedido vencen pronto", { n: endingSoon }), sub: tr("Pedidos por confirmar: vencen en 2 días o menos."), href: "/erp/inventory/apartados?vista=pedido", action: tr("Ver") }]
      : []),
    ...(sipl
      ? [{ key: "sipl", icon: "ship" as const, tone: "info" as const, title: sipl.container_number ? tr("Contenedor {n} llega el {date}", { n: sipl.container_number, date: sipl.eta ? dayFmt.format(new Date(`${sipl.eta}T12:00:00`)) : "—" }) : tr("SIPL {folio} llega el {date}", { folio: sipl.folio, date: sipl.eta ? dayFmt.format(new Date(`${sipl.eta}T12:00:00`)) : "—" }), sub: tr("SIPL {folio} · prepara el espacio para recibirla.", { folio: sipl.folio }), href: `/erp/purchases/sipl/${sipl.id}`, action: tr("Ver SIPL") }]
      : []),
    ...(old.length > 0
      ? [{ key: "old", icon: "stock" as const, tone: "neutral" as const, title: old.length === 1 ? tr("1 placa con más de 180 días") : tr("{n} placas con más de 180 días", { n: old.length }), sub: oldTop.length ? tr("Sobre todo {names}.", { names: oldTop.join(tr(" y ")) }) : undefined, href: "/erp/inventory/antiguedad", action: tr("Ver") }]
      : []),
  ];

  return (
    <div className="space-y-6">
      <LiveRefresh topics={["erp:inventory", "erp:catalog", "erp:purchasing:all"]} />
      <PageHeader
        title={tr("Inventario")}
        lead={tr("Lo que hay, lo que viene y lo que pide atención.")}
        actions={
          seeStock ? (
            <>
              <ButtonLink variant="secondary" href="/erp/inventory/bitacora">{tr("Bitácora")}</ButtonLink>
              <ButtonLink href="/erp/inventory/busqueda">
                <Icon name="search" className="size-4" />
                {tr("Buscar placas")}
              </ButtonLink>
            </>
          ) : undefined
        }
      />

      {seeStock ? (
        <>
          <KpiRow>
            <Kpi href="/erp/inventory/busqueda" label={tr("Placas en existencia")} value={n(inStock.length)} context={tr("{m2} en bodega", { m2: formatQty(m2, "M2") })} />
            <Kpi href="/erp/inventory/busqueda?filtro=transito" label={tr("En tránsito")} value={n(transit.length)} context={sipl?.eta ? tr("Próxima llegada: {date}", { date: dayFmt.format(new Date(`${sipl.eta}T12:00:00`)) }) : tr("Nada en camino")} />
            <Kpi href="/erp/inventory/apartados" label={tr("Apartadas y en pedido")} value={n(held + inOrder.length)} context={endingSoon ? tr("{n} vencen en 2 días", { n: endingSoon }) : tr("{h} apartadas · {o} en pedido", { h: held, o: inOrder.length })} attention={endingSoon > 0} />
            <Kpi href="/erp/inventory/ajustes" label={tr("Ajustes por aprobar")} value={n(pendingAdj)} context={pendingAdj ? tr("Esperan aprobación") : tr("Al día")} attention={pendingAdj > 0} />
          </KpiRow>

          <div className="grid items-start gap-5 xl:grid-cols-[1.3fr_1fr]">
            <SectionCard title={tr("Pide atención")} sub={todo.length ? (todo.length === 1 ? tr("1 pendiente") : tr("{n} pendientes", { n: todo.length })) : undefined} delay={80}>
              <ActionList items={todo} empty={tr("Al día. Nada pendiente en inventario.")} />
            </SectionCard>
            <div className="space-y-5">
              <SectionCard title={tr("Existencia por tipo")} href="/erp/inventory/busqueda" linkLabel={tr("Ver")} delay={140}>
                {types.length ? types.map((t, i) => <Meter key={t} label={tl(PRODUCT_TYPE_LABEL[t])} value={byType[t]} pct={(byType[t] / total) * 100} delay={160 + i * 50} href={`/erp/inventory/busqueda?tipo=${t}`} />) : <p className="py-2 text-table text-(--ink-muted)">{tr("Sin existencia.")}</p>}
              </SectionCard>
              <SectionCard title={tr("Antigüedad")} sub={tr("Desde que entró a bodega")} href="/erp/inventory/antiguedad" linkLabel={tr("Ver")} delay={200}>
                <Meter label={tr("0 a 90 días")} value={bands[0]} pct={(bands[0] / total) * 100} delay={220} />
                <Meter label={tr("91 a 180 días")} value={bands[1]} pct={(bands[1] / total) * 100} delay={270} />
                <Meter label={tr("Más de 180 días")} value={bands[2]} pct={(bands[2] / total) * 100} tone="warning" delay={320} href="/erp/inventory/antiguedad" />
              </SectionCard>
            </div>
          </div>
        </>
      ) : (
        <SectionCard title={tr("Pide atención")}>
          <ActionList items={todo} empty={tr("Al día. Nada pendiente en inventario.")} />
        </SectionCard>
      )}
    </div>
  );
}
