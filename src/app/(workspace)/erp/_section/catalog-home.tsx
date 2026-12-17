import { ActionList, AnimatedNumber, ButtonLink, Kpi, KpiRow, Meter, PageHeader, SectionCard, type ActionItem } from "@/components/ui";
import { LiveRefresh } from "@/components/realtime/live-refresh";
import { createClient } from "@/lib/supabase/server";
import type { CurrentUser } from "@/lib/session";
import { getTr } from "@/lib/i18n/server";
import { ERP_LISTS } from "@/lib/i18n/phrases/erp-lists";
import { PURCHASING_PERMS } from "../purchases/shared";
import { missingFiscal } from "../lists/clientes/shared";

type P = { id: string; stock_kind: string; category: string | null; image_path: string | null; sat_product_key: string | null };
type C = { is_generic: boolean | null; rfc: string | null; tax_regime: string | null; fiscal_postal_code: string | null };
type S = { supplier_kind: string | null };

const PRODUCT_READERS = ["erp.catalog.read", "erp.catalog.manage", "erp.inventory.read", "erp.inventory.manage"];
const TOP_CATEGORIES = 5;

/**
 * Resumen de Catálogos (rediseño fase 2, ADR-101): molde «Inicio de sección», igual que el de Inventario. Cuatro
 * cifras, los huecos que frenan el trabajo (sin precio, sin datos fiscales, sin foto, sin categoría) con su botón a
 * la lista ya filtrada, y los productos por manejo y por categoría. Cada bloque aparece según los permisos.
 */
export async function CatalogHome({ user }: { user: CurrentUser }) {
  const tr = await getTr(ERP_LISTS);
  const p = user.permissions;
  const seeProducts = PRODUCT_READERS.some((x) => p.has(x));
  const seePrices = p.has("erp.catalog.read") || p.has("erp.catalog.manage");
  const seeCustomers = p.has("crm.accounts.read_all") || p.has("crm.accounts.read_own");
  const seeSuppliers = PURCHASING_PERMS.some((x) => p.has(x));
  const canCreate = p.has("erp.catalog.manage");

  const supabase = await createClient();
  const [products, prices, customers, suppliers] = await Promise.all([
    seeProducts ? supabase.from("products").select("id, stock_kind, category, image_path, sat_product_key").eq("is_active", true).limit(10000) : null,
    seePrices ? supabase.from("product_prices").select("product_id").eq("is_active", true).limit(20000) : null,
    seeCustomers ? supabase.from("accounts").select("is_generic, rfc, tax_regime, fiscal_postal_code").eq("is_customer", true).eq("is_active", true).limit(10000) : null,
    seeSuppliers ? supabase.from("accounts").select("supplier_kind").eq("is_supplier", true).eq("is_active", true).limit(5000) : null,
  ]);

  const list = (products?.data ?? []) as P[];
  const priced = new Set(((prices?.data ?? []) as { product_id: string }[]).map((x) => x.product_id));
  const withPrice = list.filter((x) => priced.has(x.id)).length;
  const noPrice = list.length - withPrice;
  const noPhoto = list.filter((x) => !x.image_path).length;
  const noCategory = list.filter((x) => !x.category).length;
  const noSat = list.filter((x) => !x.sat_product_key).length;
  const kind = (k: string) => list.filter((x) => x.stock_kind === k).length;
  const kinds = [
    { key: "existencia", label: tr("Stock"), n: kind("existencia") },
    { key: "sobre_pedido", label: tr("Sobre pedido"), n: kind("sobre_pedido") },
    { key: "insumo", label: tr("Muestras e insumos"), n: kind("insumo") },
  ];
  const byCategory = Object.entries(list.reduce<Record<string, number>>((a, x) => (x.category ? ((a[x.category] = (a[x.category] ?? 0) + 1), a) : a), {}))
    .sort((a, b) => b[1] - a[1]);
  const topCategories = byCategory.slice(0, TOP_CATEGORIES);
  const total = Math.max(1, list.length);

  const cust = (customers?.data ?? []) as C[];
  const noFiscal = cust.filter(missingFiscal).length;
  const sup = (suppliers?.data ?? []) as S[];
  const supGoods = sup.filter((x) => x.supplier_kind === "mercancia").length;
  const supServices = sup.filter((x) => x.supplier_kind === "servicios").length;

  const n = (v: number) => <AnimatedNumber value={v} />;

  const todo: ActionItem[] = [
    ...(seePrices && noPrice > 0
      ? [{ key: "price", icon: "finance" as const, tone: "warning" as const, title: noPrice === 1 ? tr("1 producto sin precio de lista") : tr("{n} productos sin precio de lista", { n: noPrice }), sub: tr("Para cotizarlos hay que escribir el precio a mano."), href: "/erp/lists/productos?falta=precio", action: tr("Ver") }]
      : []),
    ...(seeCustomers && noFiscal > 0
      ? [{ key: "fiscal", icon: "accounts" as const, tone: "warning" as const, title: noFiscal === 1 ? tr("1 cliente sin datos fiscales") : tr("{n} clientes sin datos fiscales", { n: noFiscal }), sub: tr("Para facturar hacen falta RFC, régimen y código postal fiscal."), href: "/erp/lists/clientes?falta=fiscales", action: tr("Ver") }]
      : []),
    ...(seeProducts && noSat > 0
      ? [{ key: "sat", icon: "invoice" as const, tone: "warning" as const, title: noSat === 1 ? tr("1 producto sin clave SAT") : tr("{n} productos sin clave SAT", { n: noSat }), sub: tr("Sin clave SAT no se puede facturar. Se llena por material en Datos fiscales del catálogo."), href: "/erp/lists/productos?falta=sat", action: tr("Ver") }]
      : []),
    ...(seeProducts && noPhoto > 0
      ? [{ key: "photo", icon: "image" as const, tone: "neutral" as const, title: noPhoto === 1 ? tr("1 producto sin foto") : tr("{n} productos sin foto", { n: noPhoto }), sub: tr("La foto sale en la cotización y en la hoja de selección."), href: "/erp/lists/productos?falta=foto", action: tr("Ver") }]
      : []),
    ...(seeProducts && noCategory > 0
      ? [{ key: "cat", icon: "catalog" as const, tone: "neutral" as const, title: noCategory === 1 ? tr("1 producto sin categoría") : tr("{n} productos sin categoría", { n: noCategory }), sub: tr("No aparecen al filtrar por categoría."), href: "/erp/lists/productos?falta=categoria", action: tr("Ver") }]
      : []),
  ];

  return (
    <div className="space-y-6">
      <LiveRefresh topics={["erp:catalog", "crm:accounts:all", "erp:purchasing:all"]} />
      <PageHeader
        title={tr("Catálogos")}
        lead={tr("Lo que vendemos, a qué precio y con quién trabajamos.")}
        actions={
          <>
            {seePrices && <ButtonLink variant="secondary" href="/erp/lists/productos/precios">{tr("Lista de precios")}</ButtonLink>}
            {canCreate && <ButtonLink href="/erp/lists/productos?nuevo=1">{tr("Nuevo producto")}</ButtonLink>}
          </>
        }
      />

      <KpiRow>
        {seeProducts && (
          <Kpi href="/erp/lists/productos" label={tr("Productos activos")} value={n(list.length)} context={tr("{s} en stock · {o} sobre pedido", { s: kinds[0].n, o: kinds[1].n })} />
        )}
        {seePrices && (
          <Kpi href="/erp/lists/productos/precios" label={tr("Con precio de lista")} value={n(withPrice)} context={noPrice ? tr("{n} sin precio", { n: noPrice }) : tr("Todos tienen precio")} attention={noPrice > 0} />
        )}
        {seeCustomers && (
          <Kpi href="/erp/lists/clientes" label={tr("Clientes")} value={n(cust.length)} context={noFiscal ? tr("{n} sin datos fiscales", { n: noFiscal }) : tr("Todos con datos fiscales")} attention={noFiscal > 0} />
        )}
        {seeSuppliers && (
          <Kpi href="/erp/purchases/proveedores" label={tr("Proveedores")} value={n(sup.length)} context={tr("{g} de material · {s} de servicios", { g: supGoods, s: supServices })} />
        )}
      </KpiRow>

      <div className="grid items-start gap-5 xl:grid-cols-[1.3fr_1fr]">
        <SectionCard title={tr("Pide atención")} sub={todo.length ? (todo.length === 1 ? tr("1 pendiente") : tr("{n} pendientes", { n: todo.length })) : undefined} delay={80}>
          <ActionList items={todo} empty={tr("Al día. Los catálogos están completos.")} />
        </SectionCard>
        {seeProducts && (
          <div className="space-y-5">
            <SectionCard title={tr("Cómo se manejan")} href="/erp/lists/productos" linkLabel={tr("Ver")} delay={140}>
              {kinds.map((k, i) => <Meter key={k.key} label={k.label} value={k.n} pct={(k.n / total) * 100} delay={160 + i * 50} href={`/erp/lists/productos?kind=${k.key}`} />)}
            </SectionCard>
            <SectionCard title={tr("Por categoría")} sub={byCategory.length > TOP_CATEGORIES ? tr("Las {n} con más productos", { n: TOP_CATEGORIES }) : undefined} href="/erp/lists/productos" linkLabel={tr("Ver")} delay={200}>
              {topCategories.map(([c, v], i) => <Meter key={c} label={c} value={v} pct={(v / total) * 100} delay={220 + i * 50} href={`/erp/lists/productos?categoria=${encodeURIComponent(c)}`} />)}
              {noCategory > 0 && <Meter label={tr("Sin categoría")} value={noCategory} pct={(noCategory / total) * 100} tone="warning" delay={220 + topCategories.length * 50} href="/erp/lists/productos?falta=categoria" />}
              {!list.length && <p className="py-2 text-table text-(--ink-muted)">{tr("Sin productos.")}</p>}
            </SectionCard>
          </div>
        )}
      </div>
    </div>
  );
}
