/**
 * Copias ligeras de una foto, hechas en el navegador antes de subirla (ADR-076). La original no se toca.
 * Sin paquetes ni servicios de pago: usa el canvas del navegador.
 */
export type ImageCopy = { blob: Blob; type: string };

/** Medidas de una imagen reducida para que su lado mayor no pase de `max` (nunca se agranda). */
export function fitWithin(width: number, height: number, max: number) {
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

const toBlob = (canvas: HTMLCanvasElement, type: string, quality: number) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));

/**
 * Copia de la foto con lado mayor ≤ `max`, en WebP a la calidad pedida. Si el navegador no sabe hacer WebP
 * (algunos Safari), la hace en JPG a la misma calidad. Respeta la orientación de la cámara.
 */
export async function makeCopy(file: File, max: number, quality: number): Promise<ImageCopy> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    const size = fitWithin(bitmap.width, bitmap.height, max);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, 0, 0, size.width, size.height);
    const webp = await toBlob(canvas, "image/webp", quality);
    if (webp && webp.type === "image/webp") return { blob: webp, type: "image/webp" };
    const jpg = await toBlob(canvas, "image/jpeg", quality);
    if (!jpg) throw new Error("encode");
    return { blob: jpg, type: "image/jpeg" };
  } finally {
    bitmap.close();
  }
}

/** Copia para ver en grande y miniatura. */
export const PHOTO_COPIES = { lg: { max: 2048, quality: 0.9 }, sm: { max: 480, quality: 0.85 } } as const;
