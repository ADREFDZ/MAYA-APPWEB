import type { Metadata } from "next";
import { graphik } from "./fonts";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "MAYA", template: "%s · MAYA" },
  description: "CRM + ERP de MAYA Stone Imports",
  robots: { index: false, follow: false },
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="es-MX" className={graphik.variable}>
      <body>{children}</body>
    </html>
  );
}
