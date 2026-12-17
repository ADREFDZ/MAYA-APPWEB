import type { NextConfig } from "next";

/**
 * Rutas por espacio (ADR-040): /crm/… CRM, /erp/… ERP (siguiendo los menús de SPS), /admin/… configuración
 * general. Las direcciones viejas redirigen a las nuevas (marcadores, avisos guardados en la base de datos).
 */
const nextConfig: NextConfig = {
  async redirects() {
    return [
      { source: "/leads", destination: "/crm/leads", permanent: true },
      { source: "/deals", destination: "/crm/deals", permanent: true },
      { source: "/seguimiento", destination: "/crm/seguimiento", permanent: true },
      { source: "/cuentas/:path*", destination: "/crm/cuentas/:path*", permanent: true },
      { source: "/cuentas", destination: "/crm/cuentas", permanent: true },
      { source: "/catalogo/inicio", destination: "/erp/lists/productos/resumen", permanent: true },
      { source: "/catalogo/:path*", destination: "/erp/lists/productos/:path*", permanent: true },
      { source: "/catalogo", destination: "/erp/lists/productos", permanent: true },
      { source: "/inventario", destination: "/erp/inventory/busqueda", permanent: true },
      { source: "/inventario/:path*", destination: "/erp/inventory/:path*", permanent: true },
      { source: "/ventas/cotizaciones/:path*", destination: "/erp/sales/cotizaciones/:path*", permanent: true },
      { source: "/ventas/cotizaciones", destination: "/erp/sales/cotizaciones", permanent: true },
      { source: "/admin/erp/catalogos", destination: "/admin/catalogos", permanent: true },
      { source: "/erp/setup/ajustes", destination: "/admin/catalogos", permanent: true },
      { source: "/admin/erp", destination: "/erp/setup/avance", permanent: true },
      { source: "/admin/ventas", destination: "/admin/equipos", permanent: true },
      // Menú del ERP por área (ADR-089): los «Home» de los menús de SPS ya no existen.
      ...["lists", "presales", "purchases", "sales", "accounting", "reports"].map((k) => ({ source: `/erp/${k}`, destination: "/erp", permanent: false })),
    ];
  },
};

export default nextConfig;
