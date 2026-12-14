"use client";

import { useActionState, useState } from "react";
import { Alert, Badge, Button, Card, Checkbox, Field, Input, Textarea } from "@/components/ui";
import { BOT_LIMITS } from "@/lib/validation/bot";
import { updateBotMessage, type BotFormState } from "./actions";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { WHATSAPP } from "@/lib/i18n/phrases/whatsapp";

export type EditableMessage = {
  key: string;
  label: string;
  description: string;
  body: string;
  buttons: { id: string; title: string }[] | null;
  list_button: string | null;
  placeholders: string[];
  is_optional: boolean;
  is_active: boolean;
};

const SAMPLE: Record<string, string> = { nombre: "Raquel", region: "Bajío" };
const PLACEHOLDER_HELP: Record<string, string> = { nombre: "nombre del responsable", region: "región del proyecto" };

function preview(text: string) {
  return text.replace(/\{(\w+)\}/g, (_, k: string) => SAMPLE[k] ?? `{${k}}`);
}

export function MessageEditor({ message }: { message: EditableMessage }) {
  const tr = useTr(WHATSAPP);
  const tl = useTrLoose(WHATSAPP);
  const [state, action, pending] = useActionState<BotFormState, FormData>(updateBotMessage, {});
  const [body, setBody] = useState(message.body);
  const [buttons, setButtons] = useState(message.buttons ?? []);
  const [listButton, setListButton] = useState(message.list_button ?? "");
  const [active, setActive] = useState(message.is_active);
  const err = (k: string) => state.fieldErrors?.[k]?.[0];
  const id = (k: string) => `${message.key}-${k}`;

  return (
    <Card className="p-0">
      <form action={action} className="grid gap-0 lg:grid-cols-[minmax(0,1fr)_320px]">
        <input type="hidden" name="key" value={message.key} />

        <div className="space-y-4 p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-base font-medium text-(--ink)">{message.label}</h3>
              <p className="mt-0.5 text-xs text-(--ink-muted)">{message.description}</p>
            </div>
            {message.is_optional ? (
              <Badge tone={active ? "ok" : "neutral"}>{active ? tr("Se envía") : "Desactivado"}</Badge>
            ) : (
              <Badge tone="neutral">{tr("Parte del flujo")}</Badge>
            )}
          </div>

          <Field
            label={tr("Mensaje")}
            htmlFor={id("body")}
            error={err("body")}
            hint={tr("{n}/{max} caracteres", { n: body.length, max: BOT_LIMITS.body })}
          >
            <Textarea
              id={id("body")}
              name="body"
              rows={3}
              maxLength={BOT_LIMITS.body}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              aria-invalid={!!err("body")}
            />
          </Field>

          {message.placeholders.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-(--ink-muted)">
              <span>{tr("Variables:")}</span>
              {message.placeholders.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setBody((b) => `${b}{${p}}`)}
                  className="rounded-full border border-(--border-card) bg-white px-2.5 py-0.5 font-medium text-(--ink) hover:bg-(--surface-subtle)"
                  title={tr("Inserta el {p}", { p: tl(PLACEHOLDER_HELP[p] ?? p) })}
                >
                  {`{${p}}`}
                </button>
              ))}
            </div>
          )}

          {buttons.length > 0 && (
            <fieldset className="space-y-2">
              <legend className="mb-1.5 text-xs font-medium text-(--ink-muted)">{tr("Botones (máx. {max} caracteres)", { max: BOT_LIMITS.buttonTitle })}</legend>
              <div className="grid gap-2 sm:grid-cols-3">
                {buttons.map((b, i) => (
                  <Input
                    key={b.id}
                    name={`button_${b.id}`}
                    aria-label={tr("Botón {i}", { i: i + 1 })}
                    value={b.title}
                    maxLength={BOT_LIMITS.buttonTitle}
                    onChange={(e) => setButtons((all) => all.map((x) => (x.id === b.id ? { ...x, title: e.target.value } : x)))}
                    className="h-10"
                  />
                ))}
              </div>
              {err("buttons") && <p className="text-xs text-danger">{err("buttons")}</p>}
            </fieldset>
          )}

          {message.list_button !== null && (
            <Field label={tr("Texto del botón de la lista")} htmlFor={id("list")} error={err("list_button")} className="max-w-xs">
              <Input
                id={id("list")}
                name="list_button"
                value={listButton}
                maxLength={BOT_LIMITS.listButton}
                onChange={(e) => setListButton(e.target.value)}
                className="h-10"
              />
            </Field>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            {message.is_optional ? (
              <Checkbox name="is_active" checked={active} onChange={(e) => setActive(e.target.checked)} label={tr("Enviar este mensaje")} />
            ) : (
              <input type="hidden" name="is_active" value="on" />
            )}
            <div className="ml-auto flex items-center gap-3">
              {state.ok && !pending && <span className="text-xs text-ok">{tr("Guardado")}</span>}
              <Button type="submit" size="sm" disabled={pending}>
                {pending ? "Guardando…" : "Guardar"}
              </Button>
            </div>
          </div>
          {state.error && <Alert tone="danger">{state.error}</Alert>}
        </div>

        {/* Vista previa estilo WhatsApp */}
        <div className="rounded-b-(--radius-card) border-t border-(--border-card) bg-(--surface-subtle) p-5 lg:rounded-r-(--radius-card) lg:rounded-bl-none lg:border-l lg:border-t-0">
          <p className="mb-3 text-[11px] font-medium uppercase tracking-wider text-(--ink-muted)">{tr("Vista previa")}</p>
          <div className={active ? "" : "opacity-50"}>
            <div className="max-w-[260px] rounded-2xl rounded-tl-sm bg-white px-3.5 py-2.5 text-sm leading-relaxed text-(--ink) shadow-sm">
              <p className="whitespace-pre-line break-words">{preview(body) || "—"}</p>
            </div>
            {buttons.length > 0 && (
              <div className="mt-1.5 max-w-[260px] space-y-1.5">
                {buttons.map((b) => (
                  <div key={b.id} className="rounded-xl bg-white py-2 text-center text-sm font-medium text-info shadow-sm">
                    {b.title || "—"}
                  </div>
                ))}
              </div>
            )}
            {message.list_button !== null && (
              <div className="mt-1.5 max-w-[260px] rounded-xl bg-white py-2 text-center text-sm font-medium text-info shadow-sm">
                ☰ {listButton || "—"}
              </div>
            )}
          </div>
        </div>
      </form>
    </Card>
  );
}
