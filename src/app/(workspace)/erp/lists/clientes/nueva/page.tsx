import { NewAccountPage } from "../new-account-page";
import { getTr } from "@/lib/i18n/server";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Nuevo cliente") };
}

/** New Customer de SPS. */
export default async function NuevoClientePage() {
  return <NewAccountPage space="erp" />;
}
