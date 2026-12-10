/**
 * Fotos de producto (bucket público product-images), ADR-076.
 *
 * Cada foto se guarda en tres archivos con el mismo nombre base:
 *   <producto>/<marca>.<jpg|png|webp>  → la original, intacta (es la que guarda `products.image_path`)
 *   <producto>/<marca>-lg              → copia para ver en grande (WebP calidad 90, lado mayor ≤ 2048 px)
 *   <producto>/<marca>-sm              → miniatura para listas y fichas (WebP, lado mayor ≤ 480 px)
 * Las copias no llevan extensión porque el formato depende del navegador (WebP o, si no lo soporta, JPG);
 * se sirven con su tipo correcto.
 */
export type ImageSize = "sm" | "lg" | "original";

const IMAGE_BASE = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/product-images/`;

/** Ruta de la original válida para un producto: `<id>/<números>.<jpg|png|webp>`. */
export const isOriginalPath = (productId: string, path: string) =>
  path.startsWith(`${productId}/`) && /^[^/]+\/[0-9]+\.(jpg|png|webp)$/.test(path);

/** Ruta de una versión de la foto a partir de la ruta de la original. */
export function imageVariantPath(path: string, size: ImageSize): string {
  if (size === "original") return path;
  return `${path.replace(/\.(jpg|png|webp)$/, "")}-${size}`;
}

/** Los tres archivos de una foto (para borrarla completa al reemplazarla). */
export const imageFiles = (path: string) => [path, imageVariantPath(path, "lg"), imageVariantPath(path, "sm")];

/** URL pública de la foto de un producto en el tamaño pedido. Vacío si no tiene foto. */
export const productImageUrl = (path: string | null | undefined, size: ImageSize = "sm") =>
  path ? IMAGE_BASE + imageVariantPath(path, size) : null;
