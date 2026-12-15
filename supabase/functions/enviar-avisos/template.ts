/** Correo de aviso con estilo MAYA (funciones puras; se prueban con Vitest). */
export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** El pedido cancelado viaja como alerta del CRM; igual que en la app (lib/notifications/events.ts). */
export function eventOf(n: { kind: string; title: string }): string {
  if (n.kind === "crm_alerta" && /^Pedido .+ cancelado$/.test(n.title)) return "pedido_cancelado";
  return n.kind;
}

/** Liga absoluta a la app (o null si el aviso no trae una o no es interna). */
export function absoluteLink(appUrl: string, link: string | null): string | null {
  if (!link || !link.startsWith("/") || link.startsWith("//")) return null;
  return appUrl.replace(/\/+$/, "") + link;
}

export function renderEmail(p: { name: string; title: string; body: string; href: string | null }): { subject: string; html: string; text: string } {
  const first = p.name.split(" ")[0] || "";
  const subject = p.title.slice(0, 150);
  const lines = p.body.trim().split(/\n+/).filter(Boolean);
  const html = `<!DOCTYPE html><html><body style="margin:0;background:#f4f3f0;padding:24px 12px">
<div style="font-family:Helvetica,Arial,sans-serif;max-width:520px;margin:0 auto;background:#ffffff;border-radius:16px;padding:32px 28px;color:#1a1a1a">
  <p style="letter-spacing:.35em;font-weight:600;font-size:14px;margin:0 0 28px">MAYA</p>
  ${first ? `<p style="font-size:13px;color:#7e7c77;margin:0 0 6px">Hola, ${escapeHtml(first)}</p>` : ""}
  <h2 style="font-weight:500;font-size:20px;line-height:1.3;margin:0 0 14px">${escapeHtml(p.title)}</h2>
  ${lines.map((l) => `<p style="font-size:14px;line-height:1.6;color:#4a4a4a;margin:0 0 8px">${escapeHtml(l)}</p>`).join("")}
  ${p.href ? `<p style="margin:24px 0 0"><a href="${escapeHtml(p.href)}" style="display:inline-block;background:#252525;color:#ffffff;text-decoration:none;border-radius:999px;padding:12px 22px;font-size:14px">Abrir en MAYA</a></p>` : ""}
  <p style="font-size:11px;color:#7e7c77;margin:32px 0 0;border-top:1px solid #ebe9e4;padding-top:14px">MAYA Stone Imports · Aviso automático de MAYA Systems. También lo tienes en la campanita de la app.</p>
</div></body></html>`;
  const text = [first ? `Hola, ${first}` : "", p.title, ...lines, p.href ? `Abrir en MAYA: ${p.href}` : "", "— MAYA Stone Imports"].filter(Boolean).join("\n\n");
  return { subject, html, text };
}
