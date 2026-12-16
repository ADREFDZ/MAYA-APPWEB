import Link from "next/link";
import { MayaLogo, cn } from "@/components/ui";
import { Icon } from "@/components/layout/icons";
import { spaceAccess } from "@/config/navigation";
import { sectionHref, type SectionKey } from "@/config/sps-nav";
import { pick, t, type Locale, type Localized } from "@/lib/i18n";
import { getLocale } from "@/lib/i18n/server";
import { getCurrentUser } from "@/lib/session";
import { getTr } from "@/lib/i18n/server";
import { ERP_INVENTORY } from "@/lib/i18n/phrases/erp-inventory";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("ERP") };
}

type FlowItem = Localized & { href?: string; phase?: number };

const MASTER: FlowItem[] = [
  { es: "Productos", en: "Products", href: "/erp/lists/productos" },
  { es: "Clientes", en: "Customers", href: "/erp/lists/clientes" },
  { es: "Proveedores de inventario", en: "Inventory Suppliers", href: "/erp/purchases/proveedores?tipo=mercancia" },
  { es: "Proveedores de gastos", en: "Non Inventory Vendors", href: "/erp/purchases/proveedores?tipo=servicios" },
  { es: "Catálogo de cuentas", en: "Chart of Accounts", href: "/erp/accounting/cuentas" },
];
const PURCHASING: FlowItem[] = [
  { es: "Órdenes de compra", en: "PO's", href: "/erp/purchases/ordenes" },
  { es: "Facturas de proveedor (SIPL)", en: "Supplier Invoices", href: "/erp/purchases/sipl" },
  { es: "Devoluciones a proveedor", en: "Inventory Returns", phase: 3 },
  { es: "Facturas de gastos", en: "Non Inventory Bills", href: "/erp/purchases/gastos" },
];
const COMPANY: FlowItem[] = [
  { es: "Ubicaciones", en: "Locations", href: "/erp/setup/ubicaciones" },
  { es: "Inventario", en: "Inventory", href: "/erp/inventory" },
  { es: "Usuarios", en: "Users", href: "/erp/setup/usuarios" },
];
const SALES: FlowItem[] = [
  { es: "Apartados", en: "Holds", href: "/erp/inventory/apartados" },
  { es: "Pedidos de venta", en: "Sale Order", href: "/erp/sales/pedidos" },
  { es: "Facturas", en: "Invoices", phase: 4 },
  { es: "Devoluciones", en: "Returns", phase: 2 },
];
const ACCOUNTING: FlowItem[] = [
  { es: "Cuentas por cobrar", en: "Acct Receivable Home", phase: 4 },
  { es: "Cuentas por pagar", en: "Acct Payable Home", href: "/erp/accounting/pagos-proveedores" },
  { es: "Contabilidad general", en: "General Ledger Home", href: "/erp/accounting/polizas" },
  { es: "Bancos", en: "Banking Home", phase: 4 },
];

function Item({ item, locale, className }: { item: FlowItem; locale: Locale; className?: string }) {
  const label = pick(item, locale);
  const base = "flex min-h-10 items-center justify-center rounded-xl border border-(--border-card) px-3 py-2 text-center text-xs font-medium";
  if (item.href) {
    return <Link href={item.href} className={cn(base, "bg-white text-(--ink) transition-colors hover:bg-(--surface-subtle)", className)}>{label}</Link>;
  }
  return (
    <span title={item.phase ? `${t(locale, "phase")} ${item.phase}` : t(locale, "soon")} className={cn(base, "cursor-default border-dashed bg-transparent text-(--ink-muted)/70", className)}>
      {label}
    </span>
  );
}

function Block({ title, section, locale, children, className }: { title?: Localized; section?: SectionKey; locale: Locale; children: React.ReactNode; className?: string }) {
  const heading = title ? pick(title, locale) : null;
  return (
    <section className={cn("rounded-2xl border border-(--border-card) bg-white p-4 shadow-(--shadow-card)", className)}>
      {heading && (
        <h2 className="mb-3 text-center text-sm font-medium text-(--ink)">
          {section ? <Link href={sectionHref(section)} className="hover:underline">{heading}</Link> : heading}
        </h2>
      )}
      {children}
    </section>
  );
}

const Arrow = () => <span aria-hidden className="hidden items-center justify-center text-lg text-(--ink-muted) lg:flex">→</span>;

/** Inicio del ERP: el mismo diagrama de flujo que la pantalla de inicio de SPS. */
export default async function ErpHome() {
  const tr = await getTr(ERP_INVENTORY);
  const [user, locale] = await Promise.all([getCurrentUser(), getLocale()]);
  const access = spaceAccess(user.permissions);
  const seesProgress = access.has(["erp.config.manage", "admin.config.manage"]) || user.permissions.has("admin.users.manage");

  return (
    <div className="space-y-6">
      {seesProgress && (
        <div className="flex justify-end">
          <Link href="/erp/setup/avance" className="inline-flex h-8 items-center gap-1.5 rounded-full border border-(--border-card) px-3 text-xs font-medium text-(--ink-muted) transition-colors hover:bg-(--surface-subtle) hover:text-(--ink)">
            <Icon name="progress" className="size-3.5" /> {t(locale, "viewProgress")}
          </Link>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[1fr_140px]">
        <div className="space-y-4">
          <Block title={{ es: "Listas maestras", en: "Master List" }} section="lists" locale={locale}>
            <div className="grid gap-2 sm:grid-cols-3 xl:grid-cols-5">
              {MASTER.map((i) => <Item key={i.en} item={i} locale={locale} />)}
            </div>
          </Block>

          <div className="grid gap-4 lg:grid-cols-[1fr_auto_1fr_auto_1fr]">
            <Block title={{ es: "Compras", en: "Purchasing Home" }} section="purchases" locale={locale}>
              <div className="grid gap-2">{PURCHASING.map((i) => <Item key={i.en} item={i} locale={locale} />)}</div>
            </Block>
            <Arrow />
            <Block section="inventory" locale={locale} className="flex flex-col justify-center">
              <MayaLogo tone="dark" className="mx-auto mb-4 mt-1 w-24" />
              <div className="grid gap-2">{COMPANY.map((i) => <Item key={i.en} item={i} locale={locale} />)}</div>
            </Block>
            <Arrow />
            <Block title={{ es: "Ventas", en: "Sales Home" }} section="sales" locale={locale}>
              <div className="grid gap-2">{SALES.map((i) => <Item key={i.en} item={i} locale={locale} />)}</div>
            </Block>
          </div>

          <Block title={{ es: "Contabilidad", en: "Accounting" }} section="accounting" locale={locale}>
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
              {ACCOUNTING.map((i) => <Item key={i.en} item={i} locale={locale} />)}
            </div>
          </Block>
        </div>

        <Link
          href={sectionHref("reports")}
          className="flex items-center justify-center rounded-2xl border border-(--border-card) bg-white p-4 text-center text-sm font-medium text-(--ink) shadow-(--shadow-card) transition-colors hover:bg-(--surface-subtle)"
        >
          {locale === "en" ? "Reports & Analysis" : tr("Reportes y análisis")}
        </Link>
      </div>

    </div>
  );
}
