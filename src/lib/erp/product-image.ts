/** URL pública de la foto de un producto (bucket product-images). Vacío si no tiene foto. */
const IMAGE_BASE = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/product-images/`;
export const productImageUrl = (path: string | null | undefined) => (path ? IMAGE_BASE + path : null);
