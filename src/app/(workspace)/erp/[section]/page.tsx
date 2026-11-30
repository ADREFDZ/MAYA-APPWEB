import { SectionHome } from "../_section/section-home";

/** «Home» de los menús del ERP que todavía no tienen pantallas propias (Preventa, Compras, Contabilidad, Reportes). */
export default async function Page({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params;
  return <SectionHome sectionKey={section} />;
}
