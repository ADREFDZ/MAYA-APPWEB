/** Frases traducidas por módulo (ADR-079). Cada archivo nuevo se agrega aquí para que la prueba lo revise. */
import type { Phrases } from "../index";
import { HOME } from "./home";
import { CRM_CONFIG } from "./crm-config";
import { CRM_BOARD } from "./crm-board";
import { SHELL } from "./shell";
import { CRM_PAGES } from "./crm-pages";
import { CRM_AGENDA } from "./crm-agenda";
import { UI } from "./ui";
import { CRM_ACCOUNTS } from "./crm-accounts";
import { CRM_DASHBOARD } from "./crm-dashboard";
import { PROFILE } from "./profile";
import { ERP_INVENTORY } from "./erp-inventory";
import { ERP_LABELS } from "./erp-labels";
import { ERP_LISTS } from "./erp-lists";
import { ERP_PURCHASES } from "./erp-purchases";
import { ERP_SALES } from "./erp-sales";
import { ERP_ACCOUNTING } from "./erp-accounting";
import { ADMIN } from "./admin";
import { TITLES } from "./titles";
import { WHATSAPP } from "./whatsapp";
import { TASKS } from "./tasks";

export const ALL_PHRASES: Record<string, Phrases> = {
  tasks: TASKS,
  home: HOME,
  crmConfig: CRM_CONFIG,
  crmBoard: CRM_BOARD,
  shell: SHELL,
  crmPages: CRM_PAGES,
  crmAgenda: CRM_AGENDA,
  ui: UI,
  crmAccounts: CRM_ACCOUNTS,
  crmDashboard: CRM_DASHBOARD,
  profile: PROFILE,
  erpInventory: ERP_INVENTORY,
  erpLabels: ERP_LABELS,
  erpLists: ERP_LISTS,
  erpPurchases: ERP_PURCHASES,
  erpSales: ERP_SALES,
  erpAccounting: ERP_ACCOUNTING,
  admin: ADMIN,
  titles: TITLES,
  whatsapp: WHATSAPP,
};
