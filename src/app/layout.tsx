import type { Metadata } from "next";
import { graphik } from "./fonts";
import "./globals.css";
import { HTML_LANG } from "@/lib/i18n";
import { getLocale } from "@/lib/i18n/server";

export const metadata: Metadata = {
  title: { default: "MAYA", template: "%s · MAYA" },
  description: "CRM + ERP de MAYA Stone Imports",
  robots: { index: false, follow: false },
};

export default async function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang={HTML_LANG[await getLocale()]} className={graphik.variable}>
      <body>{children}</body>
    </html>
  );
}
