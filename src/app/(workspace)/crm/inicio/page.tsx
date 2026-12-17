import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { FlowBand, FlowCard, FlowMap, FlowStage, FlowTicks, MayaLogo, type FlowLink } from "@/components/ui";
import { Icon } from "@/components/layout/icons";
import { SPACES, spaceAccess, type NavItem } from "@/config/navigation";
import { mapLink } from "@/config/erp-menu";
import { getLocale } from "@/lib/i18n/server";
import { getCurrentUser } from "@/lib/session";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getLocale()) === "en" ? "CRM Home" : "Inicio del CRM" };
}

const ITEMS: NavItem[] = SPACES.flatMap((s) => s.items);

/**
 * Inicio del CRM (ADR-090): el mismo mapa-menú que el Inicio del ERP. Entrada (WhatsApp) → Leads → Deals →
 * Ventas del ERP; Gerencia a la derecha solo para quien la administra. Al tocar CRM en el riel se sigue
 * llegando a Leads; este mapa es «Inicio del CRM» en el menú.
 */
export default async function CrmHome() {
  const [user, locale] = await Promise.all([getCurrentUser(), getLocale()]);
  const access = spaceAccess(user.permissions);
  if (!access.crm) redirect("/");
  const can = (p?: string | string[]) => user.permissions.has("admin.users.manage") || access.has(p);
  const en = locale === "en";

  /** Pantalla de un espacio por su ruta: nombre del menú y enlace solo si el rol la puede abrir. */
  const nav = (href: string, label?: string): FlowLink => {
    const item = ITEMS.find((i) => i.href === href);
    if (!item) throw new Error(`El mapa del CRM apunta a una pantalla que no está en el menú: ${href}`);
    return { label: label ?? (en ? (item.labelEn ?? item.label) : item.label), href: access.allowItem(item) ? item.href : undefined };
  };
  const erp = (href: string) => mapLink(href, can, locale);
  const icon = (name: Parameters<typeof Icon>[0]["name"]) => <Icon name={name} className="size-[18px]" />;
  const manager = can("crm.config.manage");

  return (
    <div className="space-y-4">
      <h1 className="sr-only">{en ? "CRM Home" : "Inicio del CRM"}</h1>
      <FlowMap aside={manager ? <FlowCard className="self-start" icon={icon("chart")} title={en ? "Management" : "Gerencia"} links={[nav("/crm/tablero"), nav("/crm/metas")]} /> : undefined}>
        <FlowBand icon={icon("whatsapp")} title={en ? "Inbound" : "Entrada"} links={[nav("/whatsapp/solicitudes", en ? "WhatsApp requests" : "Solicitudes de WhatsApp"), nav("/whatsapp")]} />
        <FlowTicks at={[0]} />
        <FlowStage>
          <FlowCard icon={icon("leads")} title="Leads" links={[nav("/crm/leads"), nav("/crm/duplicados")]} />
          <FlowCard featured logo={<MayaLogo className="w-24" />} icon={icon("deals")} title="Deals" links={[nav("/crm/deals"), nav("/crm/seguimiento"), nav("/crm/cuentas")]} />
          <FlowCard icon={icon("orders")} title={en ? "Sales · ERP" : "Ventas · ERP"} links={[erp("/erp/sales/cotizaciones"), erp("/erp/sales/pedidos"), nav("/erp/lists/productos?kind=existencia")]} />
        </FlowStage>
      </FlowMap>
    </div>
  );
}
