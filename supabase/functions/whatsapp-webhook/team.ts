// Números del equipo de MAYA (ADR-122): si escribe alguien del equipo, el bot y la IA
// no contestan y la conversación pasa a la Bandeja para que la atienda una persona.

/** Deja solo dígitos y quita el «1» de celular mexicano (521… → 52…), como lo manda WhatsApp. */
export function phoneKey(raw: string | null | undefined): string {
  const d = String(raw ?? "").replace(/\D/g, "");
  if (d.length === 13 && d.startsWith("521")) return `52${d.slice(3)}`;
  return d;
}

export type TeamPhone = { name: string; phone: string | null };

/** Busca el número de quien escribe entre los del equipo; devuelve el nombre o null. */
export function findTeamMember(waId: string, team: TeamPhone[]): string | null {
  const key = phoneKey(waId);
  if (key.length < 10) return null;
  const hit = team.find((t) => t.phone && phoneKey(t.phone) === key);
  return hit ? hit.name : null;
}
