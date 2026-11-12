/** Iniciales para el avatar: «Raquel Márquez» → «RM»; sin nombre, del correo. */
export function initials(name: string, email: string): string {
  const base = name.trim() || email.split("@")[0] || "";
  const parts = base.split(/[\s._-]+/).filter(Boolean);
  const letters = parts.length >= 2 ? [parts[0][0], parts[parts.length - 1][0]] : [base[0], base[1]];
  return letters.filter(Boolean).join("").toUpperCase();
}
