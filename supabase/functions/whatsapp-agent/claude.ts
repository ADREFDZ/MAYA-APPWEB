/**
 * Cliente de la API de Claude para el asistente (simulador, pruebas y WhatsApp en vivo).
 * La llave vive en el secreto ANTHROPIC_API_KEY; nunca en el repositorio ni en el navegador.
 */
import type { CallClaude, ClaudeResponse } from "./agent.ts";

export class AgentError extends Error {
  constructor(message: string, public code: string, public status = 400) {
    super(message);
  }
}

/** Si el modelo configurado no existe, elige el Sonnet más reciente disponible. Corta a los `timeoutMs`. */
export function claudeClient(apiKey: string, timeoutMs = 30_000): CallClaude {
  let fallback: string | null = null;
  const post = (body: Record<string, unknown>) =>
    fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  return async (body) => {
    if (fallback) body = { ...body, model: fallback };
    let res = await post(body);
    if (res.status === 404) {
      const list = await fetch("https://api.anthropic.com/v1/models?limit=100", { headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01" }, signal: AbortSignal.timeout(timeoutMs) });
      const models = list.ok ? ((await list.json()).data as { id: string }[]) : [];
      const pick = models.find((m) => m.id.includes("sonnet")) ?? models[0];
      if (!pick) throw new AgentError("No se encontró un modelo de Claude disponible para esta llave.", "sin_modelo", 502);
      fallback = pick.id;
      res = await post({ ...body, model: fallback });
    }
    if (res.status === 401) throw new AgentError("La llave de Claude no es válida. Revisa el secreto ANTHROPIC_API_KEY.", "llave_invalida", 502);
    if (res.status === 429) throw new AgentError("Claude está ocupado o se alcanzó el límite de uso. Intenta en un momento.", "limite", 502);
    if (res.status === 400) {
      const err = await res.text();
      if (/credit|billing/i.test(err)) throw new AgentError("La cuenta de Claude no tiene saldo. Agrega créditos en la consola de Anthropic.", "sin_saldo", 502);
      throw new AgentError(`Claude rechazó la solicitud: ${err.slice(0, 200)}`, "solicitud", 502);
    }
    if (!res.ok) throw new AgentError(`Claude respondió ${res.status}. Intenta de nuevo.`, "claude", 502);
    return (await res.json()) as ClaudeResponse;
  };
}
