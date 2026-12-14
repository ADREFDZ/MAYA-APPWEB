"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { Badge, Button, Card, cn, useToast } from "@/components/ui";
import { saveExample, simulate, type SimResponse, type SimTurn } from "./actions";
import type { FieldDef } from "./types";
import { useTr } from "@/lib/i18n/client";
import { WHATSAPP } from "@/lib/i18n/phrases/whatsapp";

/** Costo aproximado por millón de tokens (Sonnet). Solo para dar una idea; el cobro real lo muestra Anthropic. */
const USD_PER_M = { input: 3, output: 15 };
const STARTERS = ["Hola, buenas tardes", "¿Cuánto cuesta el mármol blanco?", "Somos una cantera en Turquía y queremos venderles", "Me llegó una placa rota"];

export function Simulator({ fields, supplierFields = [], onSavedExample }: { fields: FieldDef[]; supplierFields?: FieldDef[]; onSavedExample: () => void }) {
  const tr = useTr(WHATSAPP);
  const toast = useToast();
  const [turns, setTurns] = useState<SimTurn[]>([]);
  const [state, setState] = useState<SimResponse["state"]>({ data: {} });
  const [usage, setUsage] = useState({ input: 0, output: 0 });
  const [security, setSecurity] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const scroller = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" });
  }, [turns, pending]);

  const send = (msg: string) => {
    const clean = msg.trim();
    if (!clean || pending || state.outcome) return;
    const history: SimTurn[] = [...turns, { role: "cliente", text: clean }];
    setTurns(history);
    setText("");
    setError(null);
    start(async () => {
      const res = await simulate(history, state);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      const r = res.data!;
      const catalogs = r.events.filter((e) => e.type === "catalogo").map((e) => e.code);
      setTurns([...history, { role: "asistente", text: r.reply + (catalogs.length ? tr("\\n[En WhatsApp enviaría el catálogo {catalogs}]", { catalogs: catalogs.join(", ") }) : "") }]);
      setSecurity(
        r.skippedModel
          ? tr("Se detectó un intento de cambiar las reglas: contestó con el mensaje fijo, sin consultar a la IA. En WhatsApp cuenta como un intento.")
          : r.blocked
            ? tr("La respuesta de la IA no pasó la revisión de seguridad ({bloqueada}) y se cambió por un mensaje fijo. En WhatsApp pasaría a una persona.", { bloqueada: r.flags.filter((f) => f !== "bloqueada").join(", ") })
            : null,
      );
      setState(r.state);
      setUsage((u) => ({ input: u.input + r.usage.input, output: u.output + r.usage.output }));
      input.current?.focus();
    });
  };

  const reset = () => {
    setSecurity(null);
    setTurns([]);
    setState({ data: {} });
    setUsage({ input: 0, output: 0 });
    setError(null);
    input.current?.focus();
  };

  const saveAsTest = () =>
    start(async () => {
      const first = turns.find((t) => t.role === "cliente")?.text ?? tr("Conversación");
      const res = await saveExample({
        title: `Simulador: ${first.slice(0, 60)}`,
        messages: turns.filter((t) => t.role === "cliente" || t.role === "asistente"),
        expectations: {
          debe_registrar: state.outcome === "prospecto" ? true : undefined,
          debe_pasar_a_humano: state.outcome === "ayuda" ? true : undefined,
          debe_registrar_proveedor: state.outcome === "proveedor" ? true : undefined,
        },
        is_active: true,
      });
      if (res.ok) {
        toast.ok(tr("Guardada en Pruebas. Ajusta lo que esperas que haga."));
        onSavedExample();
      } else toast.error(res.error);
    });

  const cost = (usage.input * USD_PER_M.input + usage.output * USD_PER_M.output) / 1_000_000;

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
      <Card className="flex h-[640px] flex-col overflow-hidden p-0">
        <div className="flex items-center justify-between border-b border-(--border-card) px-5 py-3">
          <div>
            <p className="text-sm font-medium text-(--ink)">{tr("Simulador")}</p>
            <p className="text-xs text-(--ink-muted)">{tr("Escribe como si fueras un cliente. No se guarda nada ni se avisa a nadie.")}</p>
          </div>
          <Button variant="ghost" size="sm" onClick={reset} disabled={!turns.length || pending}>
            {tr("Reiniciar")}
          </Button>
        </div>

        <div ref={scroller} className="flex-1 space-y-2 overflow-y-auto bg-(--surface-subtle) px-4 py-5" aria-live="polite">
          {!turns.length && (
            <div className="mx-auto max-w-sm space-y-3 pt-10 text-center">
              <p className="text-sm text-(--ink-muted)">{tr("Empieza con un mensaje o usa uno de estos:")}</p>
              <div className="flex flex-wrap justify-center gap-2">
                {STARTERS.map((s) => (
                  <button key={s} type="button" onClick={() => send(s)} className="rounded-full border border-(--border-card) bg-white px-3 py-1.5 text-xs text-(--ink) transition-colors hover:border-(--maya-neutral-black)/30">
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}
          {turns.map((t, i) => (
            <div key={i} className={cn("maya-row-in flex", t.role === "cliente" ? "justify-end" : "justify-start")}>
              <p
                className={cn(
                  "max-w-[78%] whitespace-pre-wrap rounded-2xl px-3.5 py-2 text-sm shadow-sm",
                  t.role === "cliente" ? "rounded-br-md bg-(--maya-neutral-black) text-white" : "rounded-bl-md bg-white text-(--ink)",
                )}
              >
                {t.text}
              </p>
            </div>
          ))}
          {pending && (
            <div className="flex justify-start">
              <span className="inline-flex gap-1 rounded-2xl rounded-bl-md bg-white px-4 py-3 shadow-sm" aria-label={tr("Escribiendo")}>
                {[0, 1, 2].map((d) => (
                  <span key={d} className="size-1.5 animate-bounce rounded-full bg-(--ink-muted)" style={{ animationDelay: `${d * 120}ms` }} />
                ))}
              </span>
            </div>
          )}
          {state.outcome && <Outcome state={state} />}
        </div>

        {error && <p className="border-t border-danger/20 bg-danger/5 px-5 py-2 text-xs text-danger">{error}</p>}
        {security && <p className="border-t border-warning/30 bg-warning/10 px-5 py-2 text-xs text-(--ink)">{security}</p>}
        <form
          className="flex items-end gap-2 border-t border-(--border-card) p-3"
          onSubmit={(e) => {
            e.preventDefault();
            send(text);
          }}
        >
          <textarea
            ref={input}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send(text);
              }
            }}
            rows={1}
            maxLength={1000}
            disabled={!!state.outcome}
            placeholder={state.outcome ? tr("Conversación terminada. Reinicia para probar otra.") : tr("Mensaje del cliente…")}
            aria-label={tr("Mensaje del cliente")}
            className="max-h-32 min-h-10 flex-1 resize-none rounded-2xl border border-(--border-card) bg-white px-4 py-2.5 text-sm outline-none focus:border-(--maya-neutral-black)/30 focus:ring-2 focus:ring-(--maya-neutral-black)/10 disabled:opacity-50"
          />
          <Button type="submit" disabled={!text.trim() || pending || !!state.outcome}>
            {tr("Enviar")}
          </Button>
        </form>
      </Card>

      <div className="space-y-4">
        <Card className="p-5">
          <p className="text-sm font-medium text-(--ink)">{tr("Lo que entendió")}</p>
          <ul className="mt-3 space-y-2">
            {(supplierFields.length && (state.outcome === "proveedor" || /proveed/i.test(state.data.perfil ?? "")) ? supplierFields : fields).map((f) => {
              const v = state.data[f.key];
              return (
                <li key={f.key} className="flex items-start gap-2 text-sm">
                  <span
                    className={cn(
                      "mt-1 size-2 shrink-0 rounded-full",
                      v ? "bg-ok" : f.required ? "bg-warning" : "bg-(--border-card)",
                    )}
                    aria-hidden
                  />
                  <span className="min-w-0">
                    <span className="text-(--ink-muted)">
                      {f.label}
                      {f.required ? "" : " (opcional)"}
                    </span>
                    <span className={cn("block truncate", v ? "text-(--ink)" : "text-(--ink-muted)/60")}>{v || "—"}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        </Card>
        <Card className="space-y-3 p-5">
          <div className="flex items-center justify-between text-xs text-(--ink-muted)">
            <span>{tr("Consumo de esta prueba")}</span>
            <span className="tabular-nums">{usage.input + usage.output > 0 ? `≈ US$${cost.toFixed(3)}` : "—"}</span>
          </div>
          <p className="text-xs text-(--ink-muted)">
            {tr("Las respuestas del simulador usan la misma configuración y base de conocimiento que usará WhatsApp.")}
          </p>
          <Button variant="secondary" size="sm" className="w-full" onClick={saveAsTest} disabled={turns.length < 2 || pending}>
            {tr("Guardar como prueba")}
          </Button>
        </Card>
      </div>
    </div>
  );
}

function Outcome({ state }: { state: SimResponse["state"] }) {
  const tr = useTr(WHATSAPP);
  const map = {
    prospecto: { tone: "ok" as const, title: "Prospecto registrado", text: tr("En WhatsApp llegaría a Solicitudes con la sugerencia de vendedor para que la valides.") },
    proveedor: { tone: "info" as const, title: "Proveedor registrado", text: tr("En WhatsApp llegaría a Solicitudes para Compras.") },
    ayuda: { tone: "warning" as const, title: tr("Pidió ayuda a una persona"), text: tr("En WhatsApp te llegaría una notificación para que continúes la conversación desde la app.") },
    asesor: { tone: "info" as const, title: tr("Avisó a su asesor"), text: tr("En WhatsApp, el asesor de este contacto recibiría un aviso con el resumen.") },
  }[state.outcome!];
  return (
    <div className="maya-row-in mx-auto mt-3 max-w-md rounded-2xl border border-(--border-card) bg-white p-4 text-center">
      <Badge tone={map.tone}>{map.title}</Badge>
      <p className="mt-2 text-xs text-(--ink-muted)">{map.text}</p>
      {(state.reason || state.summary) && (
        <p className="mt-2 text-left text-xs text-(--ink)">
          {state.reason && <span className="block font-medium">Motivo: {state.reason}</span>}
          {state.summary && <span className="block">Resumen: {state.summary}</span>}
        </p>
      )}
    </div>
  );
}
