"use client";

/**
 * Origen del material en un mapa con su marca. Usa el mapa incrustable de OpenStreetMap (gratuito, sin llave
 * ni paquetes nuevos); necesita internet. El país se reconoce por nombre en español o en inglés (como viene de SPS).
 */
import { cn } from "@/components/ui";
import { useTr } from "@/lib/i18n/client";
import { ERP_INVENTORY } from "@/lib/i18n/phrases/erp-inventory";

type Point = { label: string; lat: number; lon: number; aliases?: string[] };

export const ORIGIN_COUNTRIES: Point[] = [
  { label: "México", lat: 23.6, lon: -102.5, aliases: ["mexico"] },
  { label: "China", lat: 35.9, lon: 104.2 },
  { label: "Italia", lat: 42.8, lon: 12.8, aliases: ["italy"] },
  { label: "Brasil", lat: -14.2, lon: -51.9, aliases: ["brazil"] },
  { label: "Turquía", lat: 39.0, lon: 35.2, aliases: ["turkey", "turkiye"] },
  { label: "España", lat: 40.4, lon: -3.7, aliases: ["spain"] },
  { label: "Omán", lat: 21.5, lon: 55.9, aliases: ["oman"] },
  { label: "India", lat: 21.0, lon: 78.9 },
  { label: "Grecia", lat: 39.1, lon: 21.8, aliases: ["greece"] },
  { label: "Portugal", lat: 39.6, lon: -8.0 },
  { label: "Irán", lat: 32.4, lon: 53.7, aliases: ["iran"] },
  { label: "Egipto", lat: 26.8, lon: 30.8, aliases: ["egypt"] },
  { label: "Namibia", lat: -22.9, lon: 18.5 },
  { label: "Madagascar", lat: -18.8, lon: 46.9 },
  { label: "Noruega", lat: 60.5, lon: 8.5, aliases: ["norway"] },
  { label: "Estados Unidos", lat: 39.8, lon: -98.6, aliases: ["usa", "united states", "eua"] },
  { label: "Vietnam", lat: 14.1, lon: 108.3 },
  { label: "Pakistán", lat: 30.4, lon: 69.3, aliases: ["pakistan"] },
  { label: "Sudáfrica", lat: -30.6, lon: 22.9, aliases: ["south africa"] },
  { label: "Francia", lat: 46.2, lon: 2.2, aliases: ["france"] },
  { label: "Bélgica", lat: 50.5, lon: 4.5, aliases: ["belgium"] },
  { label: "Alemania", lat: 51.2, lon: 10.4, aliases: ["germany"] },
  { label: "Argentina", lat: -38.4, lon: -63.6 },
  { label: "Perú", lat: -9.2, lon: -75.0, aliases: ["peru"] },
  { label: "Marruecos", lat: 31.8, lon: -7.1, aliases: ["morocco"] },
  { label: "Israel", lat: 31.0, lon: 34.9 },
  { label: "Indonesia", lat: -0.8, lon: 113.9 },
  { label: "Canadá", lat: 56.1, lon: -106.3, aliases: ["canada"] },
  { label: "Angola", lat: -11.2, lon: 17.9 },
  { label: "Zimbabue", lat: -19.0, lon: 29.2, aliases: ["zimbabwe"] },
  { label: "Arabia Saudita", lat: 23.9, lon: 45.1, aliases: ["saudi arabia"] },
  { label: "Taiwán", lat: 23.7, lon: 121.0, aliases: ["taiwan"] },
  { label: "Croacia", lat: 45.1, lon: 15.2, aliases: ["croatia"] },
  { label: "Bulgaria", lat: 42.7, lon: 25.5 },
  { label: "Albania", lat: 41.2, lon: 20.2 },
  { label: "Túnez", lat: 33.9, lon: 9.5, aliases: ["tunisia"] },
  { label: "Finlandia", lat: 61.9, lon: 25.7, aliases: ["finland"] },
  { label: "Sri Lanka", lat: 7.9, lon: 80.8 },
];

const norm = (s: string) => s.trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

export function originPoint(origin: string | null | undefined): Point | null {
  if (!origin?.trim()) return null;
  const q = norm(origin);
  return ORIGIN_COUNTRIES.find((c) => norm(c.label) === q || c.aliases?.includes(q)) ?? null;
}

export function OriginMap({ origin, className }: { origin: string | null | undefined; className?: string }) {
  const tr = useTr(ERP_INVENTORY);
  const point = originPoint(origin);
  if (!origin?.trim()) return null;
  if (!point) {
    return <p className={cn("text-xs text-(--ink-muted)", className)}>No ubico «{origin}» en el mapa. Escribe el país (por ejemplo Italia, Brasil o Turquía).</p>;
  }
  const spanLon = 55;
  const spanLat = 24;
  const bbox = [point.lon - spanLon, Math.max(-85, point.lat - spanLat), point.lon + spanLon, Math.min(85, point.lat + spanLat)].join(",");
  const src = `https://www.openstreetmap.org/export/embed.html?bbox=${encodeURIComponent(bbox)}&layer=mapnik&marker=${point.lat},${point.lon}`;
  return (
    <figure className={cn("overflow-hidden rounded-2xl border border-(--border-card)", className)}>
      <iframe key={point.label} title={tr("Origen del material: {label}", { label: point.label })} src={src} loading="lazy" className="block h-52 w-full border-0" referrerPolicy="no-referrer" />
      <figcaption className="flex items-center justify-between gap-2 px-4 py-2 text-xs text-(--ink-muted)">
        <span>Origen: <span className="font-medium text-(--ink)">{point.label}</span></span>
        <span>© OpenStreetMap</span>
      </figcaption>
    </figure>
  );
}
