import type { Metadata } from "next";
import { getTr } from "@/lib/i18n/server";
import { TITLES } from "@/lib/i18n/phrases/titles";
import { NewAccountPage } from "@/app/(workspace)/erp/lists/clientes/new-account-page";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Nueva cuenta") };
}

/** Nueva cuenta del CRM: el mismo formulario que ERP › Clientes (ADR-040, ADR-111). */
export default async function NuevaCuentaPage() {
  return <NewAccountPage space="crm" />;
}
