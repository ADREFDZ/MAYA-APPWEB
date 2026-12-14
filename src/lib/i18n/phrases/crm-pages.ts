import { definePhrases } from "../index";

/** Páginas del CRM: encabezados de Leads, Deals, Cuentas, Tablero y Agenda. */
export const CRM_PAGES = definePhrases({
  "Leads": "Leads",
  "Deals": "Deals",
  "Agenda": "Agenda",
  "Tablero": "Dashboard",
  "Cuentas": "Accounts",
  "Primer contacto y calificación. Cuando el prospecto pide cotización, se convierte en Deal.":
    "First contact and qualification. When the prospect asks for a quote, it becomes a Deal.",
  "Cada deal se nombra EMPRESA – NOMBRE – PROYECTO y siempre tiene próximo seguimiento. Valores sin IVA, en MXN o USD.":
    "Each deal is named COMPANY – NAME – PROJECT and always has a next follow-up. Values excl. IVA, in MXN or USD.",
  "No se pudieron cargar todos los datos.": "Not all data could be loaded.",
  "Cuentas y Contactos": "Accounts and Contacts",
  "Gestión unificada de clientes, proveedores y despachos especificadores multimoneda.":
    "One place for clients, suppliers and specifying firms, in any currency.",
  "+ Nueva cuenta": "+ New account",
  "Buscar por razón social, nombre comercial o RFC...": "Search by legal name, trade name or RFC...",
  "Buscar cuentas": "Search accounts",
  "Buscar": "Search",
  "Filtrar": "Filter",
  "No se pudieron cargar las cuentas: {msg}": "Couldn't load the accounts: {msg}",
  "Cuenta": "Account",
  "Tipo": "Type",
  "Rol": "Role",
  "RFC": "RFC",
  "Responsable": "Owner",
  "Cliente": "Client",
  "Proveedor": "Supplier",
  "Especificador": "Specifier",
  "Archivada": "Archived",
  "No se encontraron cuentas para esa búsqueda.": "No accounts match that search.",
  "Aún no hay cuentas registradas.": "No accounts yet.",
  "Anterior": "Previous",
  "Siguiente": "Next",
  "Página {n} de {total}": "Page {n} of {total}",
  "{n} cuentas": "{n} accounts",
});
