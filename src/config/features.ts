/**
 * Interruptor del ERP (ADR-056). Un solo código para CRM y ERP:
 * con NEXT_PUBLIC_ERP_ENABLED=false la app funciona como "MAYA CRM" (sin menú ni rutas del ERP,
 * y el deal muestra solo la empresa/cuenta, sin cotizaciones ni pedidos). Si no se define, el ERP está encendido.
 */
export const ERP_ENABLED = process.env.NEXT_PUBLIC_ERP_ENABLED !== "false";
