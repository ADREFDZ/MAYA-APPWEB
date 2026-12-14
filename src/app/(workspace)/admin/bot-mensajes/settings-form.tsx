"use client";

import { useActionState, useState } from "react";
import { Alert, Button, Card, Checkbox, Field, Input } from "@/components/ui";
import { WEEK_DAYS } from "@/lib/validation/bot";
import { updateBotSettings, type BotFormState } from "./actions";
import { useTr } from "@/lib/i18n/client";
import { WHATSAPP } from "@/lib/i18n/phrases/whatsapp";

export type SettingsValue = {
  hours_enabled: boolean;
  hours: Record<string, [string, string]>;
  pause_days: number;
};

export function SettingsForm({ value }: { value: SettingsValue }) {
  const tr = useTr(WHATSAPP);
  const [state, action, pending] = useActionState<BotFormState, FormData>(updateBotSettings, {});
  const [enabled, setEnabled] = useState(value.hours_enabled);
  const [open, setOpen] = useState<Record<string, boolean>>(
    Object.fromEntries(WEEK_DAYS.map((d) => [d.iso, !!value.hours[d.iso]])),
  );

  return (
    <Card className="p-6">
      <form action={action} className="space-y-5">
        <div>
          <h3 className="text-base font-medium text-(--ink)">{tr("Horario y silencio")}</h3>
          <p className="mt-0.5 text-xs text-(--ink-muted)">
            {tr("Con el horario activo, el mensaje «Fuera de horario» se agrega a las respuestas que lleguen cuando está cerrado")}
            (si ese mensaje está activado). Hora del centro de México.
          </p>
        </div>

        <Checkbox
          name="hours_enabled"
          checked={enabled}
          onChange={(e) => setEnabled(e.target.checked)}
          label={tr("Usar horario de atención")}
        />

        <div className={enabled ? "space-y-2" : "pointer-events-none space-y-2 opacity-50"} aria-disabled={!enabled}>
          {WEEK_DAYS.map((d) => (
            <div key={d.iso} className="grid grid-cols-[120px_1fr_1fr] items-center gap-3 sm:grid-cols-[140px_140px_140px]">
              <Checkbox
                name={`open_${d.iso}`}
                checked={open[d.iso]}
                onChange={(e) => setOpen((o) => ({ ...o, [d.iso]: e.target.checked }))}
                label={d.label}
              />
              <Input
                type="time"
                name={`from_${d.iso}`}
                aria-label={`${d.label}: abre`}
                defaultValue={value.hours[d.iso]?.[0] ?? "09:00"}
                disabled={!open[d.iso]}
                className="h-9 tabular"
              />
              <Input
                type="time"
                name={`to_${d.iso}`}
                aria-label={`${d.label}: cierra`}
                defaultValue={value.hours[d.iso]?.[1] ?? "18:00"}
                disabled={!open[d.iso]}
                className="h-9 tabular"
              />
            </div>
          ))}
        </div>

        <Field
          label={tr("Días de silencio después de canalizar")}
          htmlFor="pause_days"
          hint={tr("Durante esos días el bot no le vuelve a escribir a esa persona, para no interrumpir a quien la atiende.")}
          className="max-w-xs"
        >
          <Input id="pause_days" name="pause_days" type="number" min={1} max={60} defaultValue={value.pause_days} className="h-10 tabular" />
        </Field>

        {state.error && <Alert tone="danger">{state.error}</Alert>}
        <div className="flex items-center justify-end gap-3">
          {state.ok && !pending && <span className="text-xs text-ok">{tr("Guardado")}</span>}
          <Button type="submit" size="sm" disabled={pending}>
            {pending ? "Guardando…" : "Guardar"}
          </Button>
        </div>
      </form>
    </Card>
  );
}
