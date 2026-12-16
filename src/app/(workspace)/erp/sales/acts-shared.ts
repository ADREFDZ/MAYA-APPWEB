/** Acta de entrega y fotos de la remisión (plan de Marco, segunda firma). */
export type ActCondition = "bien" | "detalle";
export type ActLine = {
  line_id: string;
  stock_unit_id: string | null;
  serial: string | null;
  product: string | null;
  block: string | null;
  qty: number;
  unit_code: string;
  image_path: string | null;
  condition: ActCondition | null;
  note: string | null;
};
export type DeliveryAct = {
  id: string;
  delivery_id: string;
  status: "pendiente" | "enviada" | "firmada";
  lines: ActLine[];
  terms_text: string;
  doc_hash: string | null;
  link_expires_at: string | null;
  link_sent_to: string | null;
  signed_name: string | null;
  signed_at: string | null;
  signed_via: "persona" | "enlace" | null;
};
export const ACT_SELECT = "id, delivery_id, status, lines, terms_text, doc_hash, link_expires_at, link_sent_to, signed_name, signed_at, signed_via";
export const ACT_TERMS = "Recibí el material de esta remisión completo y en buen estado, salvo lo anotado.";

export type DeliveryPhoto = { id: string; kind: "carga" | "acta"; path: string; line_id: string | null; caption: string | null; created_at: string; url: string | null };
export const PHOTO_SELECT = "id, kind, path, line_id, caption, created_at";

/** Lo que el acta manda a la base: cada renglón con «bien» o «detalle» y su nota. */
export type ActAnswer = { line_id: string; condition: ActCondition | null; note: string };

/** Problemas antes de firmar (la base vuelve a validar). */
export function actProblems(answers: ActAnswer[], name: string, accept: boolean, signature: string | null): string[] {
  const out: string[] = [];
  if (answers.some((a) => !a.condition)) out.push("Marca cómo llegó cada renglón: bien o con detalle.");
  if (answers.some((a) => a.condition === "detalle" && a.note.trim().length < 3)) out.push("Escribe qué detalle tiene cada renglón marcado «con detalle».");
  if (name.trim().length < 3) out.push("Escribe el nombre de quien recibe.");
  if (!signature) out.push("Falta la firma.");
  if (!accept) out.push("Hay que aceptar el texto del acta.");
  return out;
}
