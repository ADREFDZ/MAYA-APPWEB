// Edge Function: tipo-cambio-dof (Supabase · Deno) — ADR-061
// Guarda en exchange_rates el tipo de cambio USD→MXN publicado hoy en el DOF.
// El DOF de un día publica el FIX que Banxico determinó el día hábil bancario anterior
// (serie SIE SF43718), así que se toma el último FIX con fecha anterior a hoy (hora de México).
// La llama pg_cron cada día hábil por la mañana. Protegida con el encabezado x-cron-key.
// Secretos: BANXICO_TOKEN (token del SIE), TIPO_CAMBIO_KEY (misma clave que la del cron).
// SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY los pone Supabase. No devuelve secretos.

const env = (k: string) => (Deno.env.get(k) ?? "").trim().replace(/^["']|["']$/g, "");

const SERIE_FIX = "SF43718";

/** Fecha de hoy en México como YYYY-MM-DD. */
function todayMexico(d = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(d);
}

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** "27/11/2026" → "2026-11-27" */
function fromBanxico(fecha: string): string | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(fecha.trim());
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}

Deno.serve(async (req) => {
  const key = env("TIPO_CAMBIO_KEY");
  if (!key || (req.headers.get("x-cron-key") ?? "").trim() !== key) {
    return new Response("Forbidden", { status: 403 });
  }
  const token = env("BANXICO_TOKEN");
  if (!token) return Response.json({ ok: false, error: "Falta el secreto BANXICO_TOKEN." }, { status: 500 });

  const today = todayMexico();
  const url = `https://www.banxico.org.mx/SieAPIRest/service/v1/series/${SERIE_FIX}/datos/${addDays(today, -12)}/${addDays(today, -1)}`;
  const res = await fetch(url, { headers: { "Bmx-Token": token, Accept: "application/json" } });
  if (!res.ok) return Response.json({ ok: false, error: `Banxico respondió ${res.status}.` }, { status: 502 });

  // deno-lint-ignore no-explicit-any
  const body = (await res.json().catch(() => null)) as any;
  const datos: { fecha: string; dato: string }[] = body?.bmx?.series?.[0]?.datos ?? [];
  const valid = datos
    .map((d) => ({ fecha: fromBanxico(d.fecha), rate: Number(String(d.dato).replace(",", "")) }))
    .filter((d): d is { fecha: string; rate: number } => d.fecha !== null && d.fecha < today && Number.isFinite(d.rate) && d.rate > 0)
    .sort((a, b) => a.fecha.localeCompare(b.fecha));
  const last = valid.at(-1);
  if (!last) return Response.json({ ok: false, error: "Banxico no devolvió un FIX reciente." }, { status: 502 });

  const save = await fetch(
    `${env("SUPABASE_URL")}/rest/v1/exchange_rates?on_conflict=currency_code,base_currency_code,rate_date,source`,
    {
      method: "POST",
      headers: {
        apikey: env("SUPABASE_SERVICE_ROLE_KEY"),
        Authorization: `Bearer ${env("SUPABASE_SERVICE_ROLE_KEY")}`,
        "Content-Type": "application/json",
        Prefer: "resolution=merge-duplicates,return=minimal",
      },
      body: JSON.stringify({ currency_code: "USD", base_currency_code: "MXN", rate_date: today, rate: last.rate, source: "dof" }),
    },
  );
  if (!save.ok) return Response.json({ ok: false, error: `No se pudo guardar (${save.status}).` }, { status: 500 });

  return Response.json({ ok: true, fecha_dof: today, fix_del: last.fecha, tipo_de_cambio: last.rate });
});
