import Link from "next/link";
import { cn } from "@/components/ui";
import { Icon } from "@/components/layout/icons";
import { LiveRefresh } from "@/components/realtime/live-refresh";
import { PRODUCT_TYPE_LABEL, formatQty, type ProductType } from "@/lib/erp/inventory";
import type { Locale } from "@/lib/i18n";
import { createClient } from "@/lib/supabase/server";
import type { CurrentUser } from "@/lib/session";
import { getTrLoose } from "@/lib/i18n/server";
import { ERP_LABELS } from "@/lib/i18n/phrases/erp-labels";
import { getTr } from "@/lib/i18n/server";
import { ERP_INVENTORY } from "@/lib/i18n/phrases/erp-inventory";

type L = { label: string; href?: string; count?: number | null; tone?: "warning" };

/**
 * Inicio de Inventario con el mismo recorrido que el «Inventory Home» de SPS:
 * catálogo → en tránsito → todo el inventario → apartados; abajo traspasos, por ubicación, por tipo, ajustes y conteos.
 * Cada número sale de la base de datos y se actualiza solo (tiempo real).
 */
export async function InventoryHome({ user, locale }: { user: CurrentUser; locale: Locale }) {
  const tr = await getTr(ERP_INVENTORY);
  const tl = await getTrLoose(ERP_LABELS);
  const en = locale === "en";
  const p = user.permissions;
  const seeStock = p.has("erp.inventory.read") || p.has("erp.inventory.manage");
  const seeCatalog = seeStock || p.has("erp.catalog.read") || p.has("erp.catalog.manage");
  const seeHolds = seeStock || p.has("erp.holds.manage");
  const seeAdjust = seeStock || p.has("erp.inventory.adjust") || p.has("erp.inventory.approve");

  const supabase = await createClient();
  const [units, holds, adjs, products, warehouses] = await Promise.all([
    seeStock
      ? supabase.from("v_stock_units").select("product_type, warehouse_code, logistics_status, condition_status, status, qty_on_hand, unit_code").limit(20000)
      : null,
    seeHolds ? supabase.from("stock_holds").select("held_by").eq("status", "activo").limit(5000) : null,
    seeAdjust ? supabase.from("inventory_adjustments").select("id", { count: "exact", head: true }).eq("status", "pendiente") : null,
    seeCatalog ? supabase.from("products").select("stock_kind").eq("is_active", true).limit(10000) : null,
    supabase.from("warehouses").select("code, name").eq("is_active", true).eq("holds_stock", true).order("code"),
  ]);

  type U = { product_type: string; warehouse_code: string | null; logistics_status: string; condition_status: string; status: string; qty_on_hand: number; unit_code: string };
  const list = ((units?.data ?? []) as U[]).filter((u) => u.condition_status !== "baja");
  const inStock = list.filter((u) => u.logistics_status === "recibida" && Number(u.qty_on_hand) > 0);
  const m2 = inStock.filter((u) => u.unit_code === "M2").reduce((a, u) => a + Number(u.qty_on_hand), 0);
  const transit = list.filter((u) => u.logistics_status === "en_transito").length;
  const holdRows = (holds?.data ?? []) as { held_by: string }[];
  const kinds = ((products?.data ?? []) as { stock_kind: string }[]).reduce<Record<string, number>>((a, x) => ((a[x.stock_kind] = (a[x.stock_kind] ?? 0) + 1), a), {});
  const byType = inStock.reduce<Record<string, number>>((a, u) => ((a[u.product_type] = (a[u.product_type] ?? 0) + 1), a), {});
  const byWh = inStock.reduce<Record<string, number>>((a, u) => (u.warehouse_code ? ((a[u.warehouse_code] = (a[u.warehouse_code] ?? 0) + 1), a) : a), {});
  const n = (v: number | null | undefined) => (units ? v ?? 0 : null);

  return (
    <div className="space-y-6">
      <LiveRefresh topics={["erp:inventory", "erp:catalog"]} />
      <h1 className="text-2xl font-semibold tracking-tight text-(--ink) sm:text-3xl">{en ? "Inventory Home" : tr("Inicio de Inventario")}</h1>

      {/* Catálogo */}
      {seeCatalog && (
        <div className="mx-auto max-w-xl">
          <Card icon="catalog" title={en ? "Product Catalog" : "Catálogo de productos"} href="/erp/lists/productos/resumen" links={[
            { label: "Stock", href: "/erp/lists/productos?kind=existencia", count: products ? kinds.existencia ?? 0 : null },
            { label: en ? "Non Stock" : "Sobre pedido", href: "/erp/lists/productos?kind=sobre_pedido", count: products ? kinds.sobre_pedido ?? 0 : null },
            { label: en ? "Price List" : "Lista de precios", href: "/erp/lists/productos/precios" },
            { label: en ? "Customer Prices" : "Precios por cliente", href: "/erp/lists/productos/precios-cliente" },
          ]} />
        </div>
      )}

      {/* Flujo principal */}
      {seeStock && (
        <div className="grid items-stretch gap-4 lg:grid-cols-[1fr_auto_1.6fr_auto_1fr]">
          <Card icon="ship" title={en ? "Inventory in Transit" : tr("En tránsito")} big={n(transit)} bigLabel={en ? "slabs" : "placas"} links={[
            { label: en ? "List" : "Lista", href: "/erp/inventory/busqueda?filtro=transito" },
            { label: en ? "Calendar" : "Calendario" },
          ]} />
          <Arrow />
          <Card icon="stock" title={en ? "All Inventory" : tr("Todo el inventario")} emphasis href="/erp/inventory/busqueda" big={n(inStock.length)} bigLabel={`${en ? "slabs" : "placas"} · ${formatQty(m2, "M2")}`} links={[
            { label: en ? "Current Inventory Search" : tr("Búsqueda de inventario"), href: "/erp/inventory/busqueda" },
            { label: en ? "Inventory Walkthrough" : "Bitácora de movimientos", href: "/erp/inventory/bitacora" },
          ]} />
          <Arrow />
          <Card icon="lock" title={en ? "Holds & SOs" : "Apartados y pedidos"} big={holds ? holdRows.length : null} bigLabel={en ? "on hold" : "apartadas"} links={[
            { label: en ? "Holds" : "Apartados", href: "/erp/inventory/apartados" },
            ...(p.has("erp.holds.manage") ? [{ label: en ? "My holds" : "Mis apartados", href: "/erp/inventory/apartados", count: holdRows.filter((h) => h.held_by === user.id).length }] : []),
            { label: en ? "SOs" : "En pedido" },
          ]} />
        </div>
      )}
      {!seeStock && seeHolds && (
        <div className="mx-auto max-w-sm">
          <Card icon="lock" title={en ? "Holds" : "Apartados"} big={holds ? holdRows.length : null} links={[{ label: en ? "Holds" : "Apartados", href: "/erp/inventory/apartados" }]} />
        </div>
      )}

      <hr className="border-dashed border-(--border-card)" />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {seeStock && (
          <Card icon="transfer" title={en ? "Transfers" : "Traspasos"} links={[
            { label: en ? "Transfers" : "Traspasos" },
            { label: en ? "To Be Transferred" : "Por traspasar" },
          ]} />
        )}
        {seeStock && (
          <Card icon="location" title={en ? "Inventory by Location" : tr("Por ubicación")} links={((warehouses.data ?? []) as { code: string; name: string }[]).map((w) => ({
            label: `${w.code} · ${w.name}`, href: `/erp/inventory/busqueda?almacen=${encodeURIComponent(w.code)}`, count: byWh[w.code] ?? 0,
          }))} />
        )}
        {seeStock && (
          <Card icon="catalog" title={en ? "Inventory by Type" : "Por tipo"} links={(Object.keys(PRODUCT_TYPE_LABEL) as ProductType[]).map((t) => ({
            label: tl(PRODUCT_TYPE_LABEL[t]), href: `/erp/inventory/busqueda?tipo=${t}`, count: byType[t] ?? 0,
          }))} />
        )}
        {seeAdjust && (
          <Card icon="adjust" title={en ? "Adjustments & counts" : "Ajustes y conteos"} links={[
            { label: en ? "Inventory Adjustments" : "Ajustes de inventario", href: "/erp/inventory/ajustes", count: adjs?.count ?? 0, tone: (adjs?.count ?? 0) > 0 ? "warning" : undefined },
            { label: en ? "Physical Count" : "Conteo físico" },
            { label: en ? "Showroom Count" : tr("Conteo de showroom") },
          ]} />
        )}
      </div>
    </div>
  );
}

const Arrow = () => <span aria-hidden className="hidden items-center justify-center text-lg text-(--ink-muted) lg:flex">→</span>;

function Card({ icon, title, href, big, bigLabel, links, emphasis }: { icon: Parameters<typeof Icon>[0]["name"]; title: string; href?: string; big?: number | null; bigLabel?: string; links: L[]; emphasis?: boolean }) {
  const head = (
    <div className="flex items-center gap-3">
      <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-xl", emphasis ? "bg-(--maya-neutral-black) !text-white" : "bg-(--surface-subtle) text-(--ink)")}>
        <Icon name={icon} className="size-5" />
      </span>
      <div className="min-w-0">
        <p className="truncate text-sm font-medium text-(--ink)">{title}</p>
        {big !== undefined && (
          <p className="text-xs text-(--ink-muted) tabular-nums">
            <span className="text-lg font-semibold text-(--ink)">{big ?? "—"}</span> {bigLabel}
          </p>
        )}
      </div>
    </div>
  );
  return (
    <section className={cn("flex flex-col rounded-2xl border bg-white p-4 shadow-(--shadow-card)", emphasis ? "border-(--maya-neutral-black)/30" : "border-(--border-card)")}>
      {href ? <Link href={href} className="rounded-xl hover:opacity-80">{head}</Link> : head}
      <ul className="mt-3 divide-y divide-(--border-card) border-t border-(--border-card)">
        {links.map((l) => (
          <li key={l.label}>
            {l.href ? (
              <Link href={l.href} className="flex items-center justify-between gap-2 rounded-lg px-1 py-2 text-[13px] font-medium text-(--ink) transition-colors hover:bg-(--surface-subtle)">
                <span className="min-w-0 truncate">{l.label}</span>
                {l.count !== undefined && l.count !== null && (
                  <span className={cn("shrink-0 tabular-nums text-xs", l.tone === "warning" ? "font-semibold text-warning" : "text-(--ink-muted)")}>{l.count}</span>
                )}
              </Link>
            ) : (
              <span className="flex cursor-default px-1 py-2 text-[13px] text-(--ink-muted)/50">{l.label}</span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
