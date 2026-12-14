"use client";

import { useActionState, useEffect, useState } from "react";
import { Alert, Badge, Button, Card, Checkbox, Field, Input, Select, Textarea, useConfirm } from "@/components/ui";
import { BOT_LIMITS, MAX_MENU_OPTIONS, MAX_QUESTIONS, MENU_ACTIONS, QUESTION_FIELDS, type MenuActionValue, type MenuQuestion, type QuestionKey } from "@/lib/validation/bot";
import { updateBotMessage, type BotFormState } from "../bot-mensajes/actions";
import { addOption, deleteOption, moveOption, saveOption, type FlowFormState } from "./actions";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { WHATSAPP } from "@/lib/i18n/phrases/whatsapp";

export type FlowOption = {
  id: string;
  title: string;
  description: string | null;
  action: MenuActionValue;
  reply: string;
  routing_contact_id: string | null;
  keywords: string[];
  /** Preguntas abiertas antes de registrar la solicitud (solo prospecto y área). */
  questions: MenuQuestion[];
  is_active: boolean;
};

const asksQuestions = (a: MenuActionValue) => a === "ubicacion" || a === "registro";

export type FlowContact = { id: string; area: string; contact_name: string; has_whatsapp: boolean };

type Welcome = { body: string; list_button: string };

const MAX_BUTTONS = 3;
const actionShort = (a: MenuActionValue) => MENU_ACTIONS.find((x) => x.value === a)?.short ?? a;

export function FlowEditor({
  welcome,
  closing,
  options,
  contacts,
}: {
  welcome: Welcome;
  closing: string;
  options: FlowOption[];
  contacts: FlowContact[];
}) {
  const tr = useTr(WHATSAPP);
  const [welcomeDraft, setWelcomeDraft] = useState(welcome);
  const [drafts, setDrafts] = useState<Record<string, FlowOption>>(() => Object.fromEntries(options.map((o) => [o.id, o])));
  const [open, setOpen] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(options.find((o) => o.is_active)?.id ?? null);

  // Al guardar, agregar, borrar u ordenar, el servidor manda la lista nueva.
  useEffect(() => {
    setDrafts(Object.fromEntries(options.map((o) => [o.id, o])));
  }, [options]);

  const ordered = options.map((o) => drafts[o.id] ?? o);
  const active = ordered.filter((o) => o.is_active);

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="space-y-4">
        <WelcomeCard value={welcomeDraft} onChange={setWelcomeDraft} activeCount={active.length} />

        <div className="flex items-end justify-between gap-3 pt-2">
          <div>
            <h2 className="text-base font-medium text-ink">{tr("Opciones del menú")}</h2>
            <p className="text-xs text-ink-muted">
              {tr("{n} de {max} activas", { n: active.length, max: MAX_MENU_OPTIONS })} · {active.length <= MAX_BUTTONS ? tr("se muestran como botones") : tr("se muestran como lista")}
            </p>
          </div>
          <form action={addOption}>
            <Button type="submit" size="sm" variant="secondary">
              {tr("+ Agregar opción")}
            </Button>
          </form>
        </div>

        {ordered.map((o, i) => (
          <OptionCard
            key={o.id}
            index={i}
            total={ordered.length}
            option={o}
            contacts={contacts}
            expanded={open === o.id}
            onToggle={() => {
              setOpen(open === o.id ? null : o.id);
              setSelected(o.id);
            }}
            onChange={(next) => {
              setDrafts((d) => ({ ...d, [o.id]: next }));
              setSelected(o.id);
            }}
          />
        ))}
        {ordered.length === 0 && (
          <Card className="p-6 text-sm text-ink-muted">{tr("Aún no hay opciones. Agrega la primera.")}</Card>
        )}
      </div>

      <div className="lg:sticky lg:top-6 lg:self-start">
        <PhonePreview
          welcome={welcomeDraft}
          closing={closing}
          options={active}
          selected={active.find((o) => o.id === selected) ?? null}
          onSelect={setSelected}
          contacts={contacts}
        />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

function WelcomeCard({ value, onChange, activeCount }: { value: Welcome; onChange: (v: Welcome) => void; activeCount: number }) {
  const tr = useTr(WHATSAPP);
  const [state, action, pending] = useActionState<BotFormState, FormData>(updateBotMessage, {});
  const err = (k: string) => state.fieldErrors?.[k]?.[0];

  return (
    <Card className="p-6">
      <form action={action} className="space-y-4">
        <input type="hidden" name="key" value="bienvenida" />
        <input type="hidden" name="is_active" value="on" />
        <div>
          <h2 className="text-base font-medium text-ink">{tr("Bienvenida")}</h2>
          <p className="mt-0.5 text-xs text-ink-muted">{tr("Primer mensaje de cada conversación. Debajo aparecen las opciones del menú.")}</p>
        </div>
        <Field label={tr("Mensaje")} htmlFor="welcome-body" error={err("body")} hint={`${value.body.length}/${BOT_LIMITS.body} caracteres`}>
          <Textarea
            id="welcome-body"
            name="body"
            rows={3}
            maxLength={BOT_LIMITS.body}
            value={value.body}
            onChange={(e) => onChange({ ...value, body: e.target.value })}
          />
        </Field>
        <Field
          label={tr("Texto del botón de la lista")}
          htmlFor="welcome-list"
          error={err("list_button")}
          hint={activeCount > MAX_BUTTONS ? tr("Se usa porque hay más de 3 opciones activas.") : tr("Solo se usa con 4 o más opciones activas.")}
          className="max-w-xs"
        >
          <Input
            id="welcome-list"
            name="list_button"
            maxLength={BOT_LIMITS.listButton}
            value={value.list_button}
            onChange={(e) => onChange({ ...value, list_button: e.target.value })}
            className="h-10"
          />
        </Field>
        {state.error && <Alert tone="danger">{state.error}</Alert>}
        <div className="flex items-center justify-end gap-3">
          {state.ok && !pending && <span className="text-xs text-ok">{tr("Guardado")}</span>}
          <Button type="submit" size="sm" disabled={pending}>
            {pending ? "Guardando…" : tr("Guardar bienvenida")}
          </Button>
        </div>
      </form>
    </Card>
  );
}

// ---------------------------------------------------------------------------

function OptionCard({
  index,
  total,
  option,
  contacts,
  expanded,
  onToggle,
  onChange,
}: {
  index: number;
  total: number;
  option: FlowOption;
  contacts: FlowContact[];
  expanded: boolean;
  onToggle: () => void;
  onChange: (o: FlowOption) => void;
}) {
  const tr = useTr(WHATSAPP);
  const confirm = useConfirm();
  const [state, action, pending] = useActionState<FlowFormState, FormData>(saveOption, {});
  const err = (k: string) => state.fieldErrors?.[k]?.[0];
  const id = (k: string) => `${option.id}-${k}`;
  const set = (patch: Partial<FlowOption>) => onChange({ ...option, ...patch });
  const contact = contacts.find((c) => c.id === option.routing_contact_id);

  return (
    <Card className="p-0">
      <div className="flex items-center gap-3 px-5 py-4">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-(--surface-subtle) text-xs font-medium text-ink-muted tabular">
          {index + 1}
        </span>
        <button type="button" onClick={onToggle} className="min-w-0 flex-1 text-left">
          <div className="truncate text-sm font-medium text-ink">{option.title || tr("Sin título")}</div>
          <div className="truncate text-xs text-ink-muted">
            {actionShort(option.action)}
            {option.action === "registro" && contact ? ` · ${contact.area}` : ""}
          </div>
        </button>
        <Badge tone={option.is_active ? "ok" : "neutral"}>{option.is_active ? tr("Activa") : tr("Inactiva")}</Badge>
        <div className="flex items-center">
          <form action={moveOption.bind(null, option.id, "up")}>
            <Button type="submit" size="icon" variant="ghost" disabled={index === 0} aria-label={tr("Subir")} className="size-8">
              ↑
            </Button>
          </form>
          <form action={moveOption.bind(null, option.id, "down")}>
            <Button type="submit" size="icon" variant="ghost" disabled={index === total - 1} aria-label={tr("Bajar")} className="size-8">
              ↓
            </Button>
          </form>
        </div>
        <Button type="button" size="sm" variant={expanded ? "activePill" : "pill"} onClick={onToggle}>
          {expanded ? tr("Cerrar") : tr("Editar")}
        </Button>
      </div>

      {expanded && (
        <form action={action} className="space-y-4 border-t border-card-border px-5 py-5">
          <input type="hidden" name="id" value={option.id} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={tr("Texto de la opción")} htmlFor={id("title")} error={err("title")} hint={`${option.title.length}/${BOT_LIMITS.buttonTitle}`}>
              <Input
                id={id("title")}
                name="title"
                maxLength={BOT_LIMITS.buttonTitle}
                value={option.title}
                onChange={(e) => set({ title: e.target.value })}
                className="h-10"
              />
            </Field>
            <Field label={tr("Cuando el cliente la elige")} htmlFor={id("action")}>
              <Select id={id("action")} name="action" value={option.action} onChange={(e) => set({ action: e.target.value as MenuActionValue })} className="h-10">
                {MENU_ACTIONS.map((a) => (
                  <option key={a.value} value={a.value}>
                    {a.label}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          {option.action === "registro" && (
            <Field label={tr("Área que recibe la solicitud")} htmlFor={id("contact")} error={err("routing_contact_id")} hint={tr("No se comparte su número; tú asignas la solicitud desde «Solicitudes».")}>
              <Select
                id={id("contact")}
                name="routing_contact_id"
                value={option.routing_contact_id ?? ""}
                onChange={(e) => set({ routing_contact_id: e.target.value || null })}
                className="h-10"
              >
                <option value="">{tr("Elige…")}</option>
                {contacts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.area === c.contact_name ? c.area : `${c.area} · ${c.contact_name}`}
                  </option>
                ))}
              </Select>
            </Field>
          )}

          <Field
            label={option.action === "ubicacion" ? tr("Pregunta de ciudad") : "Respuesta"}
            htmlFor={id("reply")}
            error={err("reply")}
            hint={
              option.action === "registro"
                ? tr("Mensaje de cierre; la solicitud queda en «Solicitudes» para que la asignes.")
                : option.action === "ubicacion"
                  ? tr("Después de la ciudad se envía «Cierre para prospectos» y la solicitud queda en «Solicitudes» con el vendedor sugerido.")
                  : option.action === "chat"
                    ? tr("Se registra en «Solicitudes» y el bot deja de contestar; la conversación la atiende una persona.")
                    : tr("Información fija; el cliente puede elegir otra opción después.")
            }
          >
            <Textarea
              id={id("reply")}
              name="reply"
              rows={3}
              maxLength={BOT_LIMITS.body}
              value={option.reply}
              onChange={(e) => set({ reply: e.target.value })}
            />
          </Field>

          {asksQuestions(option.action) && (
            <QuestionsField
              questions={option.questions}
              action={option.action}
              error={err("questions")}
              onChange={(questions) => set({ questions })}
            />
          )}
          <input type="hidden" name="questions" value={JSON.stringify(asksQuestions(option.action) ? option.questions : [])} />

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={tr("Descripción en la lista (opcional)")} htmlFor={id("desc")} error={err("description")} hint={tr("Solo se ve cuando el menú es lista. Máx. 72.")}>
              <Input
                id={id("desc")}
                name="description"
                maxLength={72}
                value={option.description ?? ""}
                onChange={(e) => set({ description: e.target.value || null })}
                className="h-10"
              />
            </Field>
            <Field label={tr("Palabras clave (opcional)")} htmlFor={id("kw")} error={err("keywords")} hint={tr("Separadas por coma. Activan la opción si el cliente escribe en vez de tocar.")}>
              <Input
                id={id("kw")}
                name="keywords"
                value={option.keywords.join(", ")}
                onChange={(e) => set({ keywords: e.target.value.split(",").map((k) => k.trimStart()) })}
                className="h-10"
              />
            </Field>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <Checkbox name="is_active" checked={option.is_active} onChange={(e) => set({ is_active: e.target.checked })} label={tr("Mostrar en el menú")} />
            {/* Guardar va primero en el DOM: es el que se usa al presionar Enter. */}
            <div className="flex flex-row-reverse items-center gap-2">
              <Button type="submit" size="sm" disabled={pending}>
                {pending ? "Guardando…" : "Guardar"}
              </Button>
              <Button
                type="submit"
                size="sm"
                variant="danger"
                formAction={deleteOption.bind(null, option.id)}
                onClick={async (e) => {
                  const btn = e.currentTarget;
                  if (btn.dataset.ok) return;
                  e.preventDefault();
                  const ok = await confirm({ title: tr("¿Eliminar la opción «{title}»?", { title: option.title }), body: tr("Deja de aparecer en el menú del bot."), confirmLabel: "Eliminar", tone: "danger" });
                  if (ok) {
                    btn.dataset.ok = "1";
                    btn.form?.requestSubmit(btn);
                  }
                }}
              >
                {tr("Eliminar")}
              </Button>
              {state.ok && !pending && <span className="text-xs text-ok">{tr("Guardado")}</span>}
            </div>
          </div>
          {state.error && <Alert tone="danger">{state.error}</Alert>}
        </form>
      )}
    </Card>
  );
}

/** Hasta 3 preguntas: qué dato se guarda y cómo lo pregunta el bot. */
function QuestionsField({
  questions,
  action,
  error,
  onChange,
}: {
  questions: MenuQuestion[];
  action: MenuActionValue;
  error?: string;
  onChange: (q: MenuQuestion[]) => void;
}) {
  const tr = useTr(WHATSAPP);
  const tl = useTrLoose(WHATSAPP);
  const used = new Set(questions.map((q) => q.key));
  const free = QUESTION_FIELDS.find((f) => !used.has(f.key));
  const update = (i: number, patch: Partial<MenuQuestion>) => onChange(questions.map((q, j) => (j === i ? { ...q, ...patch } : q)));

  return (
    <div className="space-y-3 rounded-xl border border-card-border p-4">
      <div>
        <p className="text-sm font-medium text-ink">{tr("Preguntas antes de registrar")}</p>
        <p className="text-xs text-ink-muted">
          {action === "ubicacion"
            ? tr("Se hacen después de la ciudad. Las respuestas quedan en la solicitud y pasan al lead.")
            : tr("Se hacen después de elegir la opción; al final se envía la respuesta de cierre. Las respuestas quedan en la solicitud.")}
        </p>
      </div>
      {questions.map((q, i) => (
        <div key={i} className="grid gap-2 sm:grid-cols-[160px_1fr_auto] sm:items-start">
          <Select aria-label={tr("Dato que se guarda")} value={q.key} onChange={(e) => update(i, { key: e.target.value as QuestionKey })} className="h-10">
            {QUESTION_FIELDS.filter((f) => f.key === q.key || !used.has(f.key)).map((f) => (
              <option key={f.key} value={f.key}>
                {tl(f.label)}
              </option>
            ))}
          </Select>
          <Input aria-label={tr("Pregunta")} value={q.text} maxLength={BOT_LIMITS.body} onChange={(e) => update(i, { text: e.target.value })} className="h-10" />
          <Button type="button" size="sm" variant="ghost" onClick={() => onChange(questions.filter((_, j) => j !== i))}>
            {tr("Quitar")}
          </Button>
        </div>
      ))}
      {questions.length === 0 && <p className="text-xs text-ink-muted">{tr("Sin preguntas: la solicitud se registra solo con nombre y teléfono.")}</p>}
      {questions.length < MAX_QUESTIONS && free && (
        <Button type="button" size="sm" variant="secondary" onClick={() => onChange([...questions, { key: free.key, text: "" }])}>
          {tr("Agregar pregunta")}
        </Button>
      )}
      {error && <p className="text-xs text-danger">{error}</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------

function PhonePreview({
  welcome,
  closing,
  options,
  selected,
  onSelect,
  contacts,
}: {
  welcome: Welcome;
  closing: string;
  options: FlowOption[];
  selected: FlowOption | null;
  onSelect: (id: string) => void;
  contacts: FlowContact[];
}) {
  const tr = useTr(WHATSAPP);
  const asList = options.length > MAX_BUTTONS;
  const contact = selected?.action === "registro" ? contacts.find((c) => c.id === selected.routing_contact_id) : null;
  const reply = selected?.reply ?? "";

  return (
    <div className="overflow-hidden rounded-card border border-card-border bg-surface shadow-card">
      <div className="flex items-center gap-3 border-b border-card-border px-4 py-3">
        <span className="flex size-8 items-center justify-center rounded-full bg-surface-inverse text-[10px] font-medium text-ink-on-inverse">M</span>
        <div>
          <div className="text-sm font-medium text-ink">MAYA Stone Imports</div>
          <div className="text-[11px] text-ink-muted">{tr("Vista previa · toca una opción")}</div>
        </div>
      </div>
      <div className="space-y-2 bg-surface-subtle p-4 text-sm">
        <Bubble from="client">Hola</Bubble>
        <Bubble>{welcome.body || "—"}</Bubble>
        {asList ? (
          <div className="max-w-[85%] space-y-1.5">
            <div className="rounded-xl bg-surface py-2 text-center text-sm font-medium text-info shadow-sm">☰ {welcome.list_button || tr("Ver opciones")}</div>
            <div className="rounded-xl bg-surface p-2 shadow-sm">
              {options.map((o) => (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => onSelect(o.id)}
                  className={`block w-full rounded-lg px-2.5 py-1.5 text-left hover:bg-(--surface-subtle) ${selected?.id === o.id ? "bg-(--surface-subtle)" : ""}`}
                >
                  <div className="text-sm text-ink">{o.title}</div>
                  {o.description && <div className="text-[11px] text-ink-muted">{o.description}</div>}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="max-w-[85%] space-y-1.5">
            {options.map((o) => (
              <button
                key={o.id}
                type="button"
                onClick={() => onSelect(o.id)}
                className={`block w-full rounded-xl bg-surface py-2 text-center text-sm font-medium text-info shadow-sm ${selected?.id === o.id ? "ring-2 ring-info/30" : ""}`}
              >
                {o.title || "—"}
              </button>
            ))}
          </div>
        )}

        {selected && (
          <>
            <Bubble from="client">{selected.title}</Bubble>
            {selected.action === "registro" && <PreviewQuestions questions={selected.questions} />}
            <Bubble>{reply || "—"}</Bubble>
            {selected.action === "ubicacion" && (
              <>
                <Bubble from="client">León, Guanajuato</Bubble>
                <PreviewQuestions questions={selected.questions} />
                <Bubble>{closing || "—"}</Bubble>
                <p className="pt-1 text-center text-[11px] text-ink-muted">{tr("Queda en «Solicitudes» con el vendedor sugerido de esa región.")}</p>
              </>
            )}
            {selected.action === "registro" && (
              <p className="pt-1 text-center text-[11px] text-ink-muted">Queda en «Solicitudes» para {contact?.area ?? tr("el área elegida")}.</p>
            )}
            {selected.action === "chat" && (
              <p className="pt-1 text-center text-[11px] text-ink-muted">{tr("Queda en «Solicitudes» y el bot deja de contestar.")}</p>
            )}
          </>
        )}
        {options.length === 0 && <p className="text-center text-xs text-ink-muted">{tr("No hay opciones activas.")}</p>}
      </div>
    </div>
  );
}

function PreviewQuestions({ questions }: { questions: MenuQuestion[] }) {
  const tr = useTr(WHATSAPP);
  return (
    <>
      {questions.map((q, i) => (
        <div key={i} className="space-y-2">
          <Bubble>{q.text || "—"}</Bubble>
          <Bubble from="client">
            <span className="italic opacity-70">{tr("(respuesta)")}</span>
          </Bubble>
        </div>
      ))}
    </>
  );
}

function Bubble({ from = "bot", children }: { from?: "bot" | "client"; children: React.ReactNode }) {
  return from === "client" ? (
    <div className="ml-auto w-fit max-w-[80%] rounded-2xl rounded-tr-sm bg-surface-inverse px-3.5 py-2 text-ink-on-inverse shadow-sm">{children}</div>
  ) : (
    <div className="w-fit max-w-[85%] whitespace-pre-line break-words rounded-2xl rounded-tl-sm bg-surface px-3.5 py-2.5 leading-relaxed text-ink shadow-sm">
      {children}
    </div>
  );
}
