// Edge Function: whatsapp-diagnostico (Supabase · Deno)
// Revisa el token de WhatsApp y suscribe la app MAYA DEVELOPERS a cada cuenta de
// WhatsApp Business (WABA) a la que tiene acceso. Sin esa suscripción, Meta verifica
// el webhook pero no envía los mensajes.
// Uso: GET .../whatsapp-diagnostico?clave=<WHATSAPP_VERIFY_TOKEN>[&waba=<ID>][&negocio=<business_id>]. No devuelve secretos.

const env = (k: string) => (Deno.env.get(k) ?? "").trim().replace(/^["']|["']$/g, "");
const graph = () => `https://graph.facebook.com/${env("GRAPH_API_VERSION") || "v25.0"}`;

type Json = Record<string, unknown>;

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const key = env("WHATSAPP_VERIFY_TOKEN");
  if (!key || (url.searchParams.get("clave") ?? "").trim() !== key) {
    return new Response("Forbidden", { status: 403 });
  }

  const token = env("WHATSAPP_TOKEN");
  const out: Json = {
    secretos: {
      WHATSAPP_TOKEN: token !== "",
      META_APP_SECRET: env("META_APP_SECRET") !== "",
      WHATSAPP_VERIFY_TOKEN: true,
    },
  };
  if (!token) return Response.json(out);

  const call = async (path: string, method = "GET") => {
    const r = await fetch(`${graph()}/${path}`, { method, headers: { Authorization: `Bearer ${token}` } });
    // deno-lint-ignore no-explicit-any
    return (await r.json().catch(() => ({ status: r.status }))) as any;
  };

  const dbg = await call(`debug_token?input_token=${encodeURIComponent(token)}`);
  const data = dbg?.data ?? {};
  out.token = {
    valido: data.is_valid ?? false,
    app: data.application ?? null,
    app_id: data.app_id ?? null,
    vence: data.expires_at === 0 ? "nunca" : data.expires_at ?? null,
    permisos: data.scopes ?? [],
    error: dbg?.error?.message ?? data?.error?.message ?? null,
  };

  const wabaIds = new Set<string>();
  for (const g of data.granular_scopes ?? []) {
    if (String(g.scope).startsWith("whatsapp_business")) {
      for (const id of g.target_ids ?? []) wabaIds.add(String(id));
    }
  }

  // La cuenta también se puede indicar a mano: ?waba=<ID de la cuenta de WhatsApp Business>
  const wabaParam = (url.searchParams.get("waba") ?? "").replace(/\D/g, "");
  if (wabaParam) wabaIds.add(wabaParam);

  // Busca las cuentas del portafolio: ?negocio=<business_id>
  const biz = (url.searchParams.get("negocio") ?? "").replace(/\D/g, "");
  if (biz) {
    const propias = await call(`${biz}/owned_whatsapp_business_accounts?fields=id,name`);
    const cliente = await call(`${biz}/client_whatsapp_business_accounts?fields=id,name`);
    out.cuentas_del_portafolio = { propias, cliente };
    for (const w of [...(propias?.data ?? []), ...(cliente?.data ?? [])]) if (w?.id) wabaIds.add(String(w.id));
  }

  // El número de prueba registrado en el canal (comprueba que el token lo puede usar)
  const phoneId = (url.searchParams.get("numero") ?? "1393753200492257").replace(/\D/g, "");
  out.numero = await call(`${phoneId}?fields=id,display_phone_number,verified_name,quality_rating`);

  const cuentas: Json[] = [];
  for (const waba of wabaIds) {
    const numeros = await call(`${waba}/phone_numbers?fields=id,display_phone_number,verified_name`);
    const antes = await call(`${waba}/subscribed_apps`);
    const apps = (antes?.data ?? []).map((a: Json) => (a.whatsapp_business_api_data ?? a) as Json);
    const yaSuscrita = apps.some((a: Json) => String(a.id ?? "") === String(data.app_id ?? ""));
    const suscripcion = yaSuscrita ? "ya estaba suscrita" : await call(`${waba}/subscribed_apps`, "POST");
    cuentas.push({
      waba_id: waba,
      numeros: numeros?.data ?? numeros?.error?.message ?? [],
      apps_suscritas_antes: apps,
      suscripcion,
    });
  }
  out.cuentas_whatsapp = cuentas;
  if (wabaIds.size === 0) {
    out.aviso = "No se identificó la cuenta de WhatsApp Business. Agrega &waba=<ID> a la dirección.";
  }

  return Response.json(out, { headers: { "Cache-Control": "no-store" } });
});
