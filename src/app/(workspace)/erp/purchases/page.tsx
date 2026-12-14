import { SectionHome } from "../_section/section-home";
import { getTr } from "@/lib/i18n/server";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";

export default function Page() {
  return <SectionHome sectionKey="purchases" />;
}
