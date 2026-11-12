import localFont from "next/font/local";

/**
 * Graphik — tipografía de marca de MAYA (licencia de MAYA Stone Imports).
 * Los archivos viven en src/fonts. Para agregar un peso: convertir el .otf a .woff2,
 * añadirlo aquí y ajustar --font-weight-* en globals.css.
 */
export const graphik = localFont({
  src: [
    { path: "../fonts/Graphik-Light.woff2", weight: "300", style: "normal" },
    { path: "../fonts/Graphik-Regular.woff2", weight: "400", style: "normal" },
    { path: "../fonts/Graphik-Medium.woff2", weight: "500", style: "normal" },
  ],
  variable: "--font-graphik",
  display: "swap",
});
