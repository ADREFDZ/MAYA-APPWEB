import type { Metadata } from "next";
import { ButtonLink, FlowBand, FlowCard, FlowMap, FlowStage, FlowTicks, FlowWideCard, MayaLogo } from "@/components/ui";
import { Icon } from "@/components/layout/icons";
import { spaceAccess } from "@/config/navigation";
import { ERP_MAP, mapLink } from "@/config/erp-menu";
import { getLocale, getTr } from "@/lib/i18n/server";
import { getCurrentUser } from "@/lib/session";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("ERP") };
}

/**
 * Inicio del ERP (ADR-090): el mapa del flujo de trabajo que también es menú. Catálogos alimenta a todas
 * las áreas; Compras → Inventario → Ventas; Finanzas recibe de las tres. En gris lo que no existe todavía
 * o lo que el rol no puede abrir.
 */
export default async function ErpHome() {
  const [user, locale] = await Promise.all([getCurrentUser(), getLocale()]);
  const access = spaceAccess(user.permissions);
  const can = (p?: string | string[]) => user.permissions.has("admin.users.manage") || access.has(p);
  const en = locale === "en";
  const canProduct = user.permissions.has("erp.catalog.manage");
  const canPo = user.permissions.has("erp.purchasing.manage");
  const L = (items: (typeof ERP_MAP)["compras"]) => items.map((i) => mapLink(i, can, locale));
  const icon = (name: Parameters<typeof Icon>[0]["name"]) => <Icon name={name} className="size-[18px]" />;

  return (
    <div className="space-y-4">
      <h1 className="sr-only">{en ? "ERP Home" : "Inicio del ERP"}</h1>
      {/* Atajos para crear, según lo que el rol puede hacer (ADR-117). */}
      {(canProduct || canPo) && (
        <div className="flex flex-wrap justify-end gap-2">
          {canPo && <ButtonLink href="/erp/purchases/ordenes/nueva" variant="secondary" size="sm">{en ? "New purchase order" : "Nueva orden de compra"}</ButtonLink>}
          {canProduct && <ButtonLink href="/erp/lists/productos?nuevo=1" size="sm">{en ? "New product" : "Nuevo producto"}</ButtonLink>}
        </div>
      )}
      <FlowMap aside={<FlowCard muted icon={icon("chart")} title={en ? "Reports" : "Reportes"} links={L(ERP_MAP.reportes)} />}>
        <FlowBand icon={icon("catalog")} title={en ? "Catalogs" : "Catálogos"} links={L(ERP_MAP.catalogos)} />
        <FlowTicks at={[0, 1, 2]} />
        <FlowStage>
          <FlowCard icon={icon("ship")} title={en ? "Purchasing" : "Compras"} links={L(ERP_MAP.compras)} />
          <FlowCard featured logo={<MayaLogo className="w-24" />} icon={icon("stock")} title={en ? "Inventory" : "Inventario"} links={L(ERP_MAP.inventario)} />
          <FlowCard icon={icon("orders")} title={en ? "Sales" : "Ventas"} links={L(ERP_MAP.ventas)} />
        </FlowStage>
        <FlowTicks at={[0, 1, 2]} />
        <FlowWideCard icon={icon("finance")} title={en ? "Finance" : "Finanzas"} columns={ERP_MAP.finanzas.map((c) => L(c))} />
      </FlowMap>
      <p className="flex items-center gap-2 text-xs text-(--ink-muted)">
        <span aria-hidden className="h-2.5 w-3.5 rounded-[3px] outline-1 outline-dashed outline-(--maya-warm-gray-1)" />
        {en ? "Greyed out: not available yet." : "En gris: lo que todavía no está disponible."}
      </p>
    </div>
  );
}
