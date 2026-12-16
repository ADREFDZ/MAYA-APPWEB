"use client";

import { cn } from "@/components/ui";
import { formatQty } from "@/lib/erp/inventory";
import type { ActAnswer, ActLine } from "./acts-shared";

/**
 * Renglones del acta: quien recibe marca cada uno «Bien» o «Con detalle» y, si tiene detalle, escribe qué.
 * Se usa en la app (firma en persona) y en la página del enlace (sin cuenta). `t` traduce los textos.
 */
export function ActLinesForm({ lines, answers, onChange, t = (s) => s }: {
  lines: ActLine[];
  answers: ActAnswer[];
  onChange: (next: ActAnswer[]) => void;
  t?: (s: string) => string;
}) {
  const set = (lineId: string, patch: Partial<ActAnswer>) => onChange(answers.map((a) => (a.line_id === lineId ? { ...a, ...patch } : a)));
  const allGood = () => onChange(answers.map((a) => ({ ...a, condition: a.condition ?? "bien" })));
  const pending = answers.filter((a) => !a.condition).length;
  return (
    <div className="space-y-2">
      {pending > 1 && (
        <div className="flex justify-end">
          <button type="button" onClick={allGood} className="text-xs font-medium text-(--ink) underline-offset-2 hover:underline">{t("Marcar las demás como «Bien»")}</button>
        </div>
      )}
      <ul className="divide-y divide-(--border-card) rounded-2xl border border-(--border-card)">
        {lines.map((l) => {
          const a = answers.find((x) => x.line_id === l.line_id);
          return (
            <li key={l.line_id} className="space-y-2 px-3 py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0 text-sm">
                  {l.serial && <span className="font-mono font-medium text-(--ink)">{l.serial} </span>}
                  <span className="text-(--ink)">{l.product ?? "—"}</span>
                  <span className="text-(--ink-muted)"> · {formatQty(l.qty, l.unit_code)}</span>
                </div>
                <div role="radiogroup" aria-label={t("Cómo llegó")} className="inline-flex overflow-hidden rounded-full border border-(--border-card) text-xs">
                  {(["bien", "detalle"] as const).map((c) => (
                    <button
                      key={c}
                      type="button"
                      role="radio"
                      aria-checked={a?.condition === c}
                      onClick={() => set(l.line_id, { condition: c })}
                      className={cn("px-3 py-1.5 font-medium transition-colors", a?.condition === c ? (c === "bien" ? "bg-(--ink) text-white" : "bg-warning text-white") : "text-(--ink-muted) hover:text-(--ink)")}
                    >
                      {c === "bien" ? t("Bien") : t("Con detalle")}
                    </button>
                  ))}
                </div>
              </div>
              {a?.condition === "detalle" && (
                <input
                  aria-label={t("Qué detalle tiene")}
                  placeholder={t("¿Qué detalle tiene? (ej. esquina despostillada)")}
                  value={a.note}
                  maxLength={300}
                  onChange={(e) => set(l.line_id, { note: e.target.value })}
                  className="h-9 w-full rounded-xl border border-warning/50 bg-warning/5 px-3 text-sm text-(--ink) outline-none focus:border-warning"
                />
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Respuestas vacías para los renglones del acta. */
export const emptyAnswers = (lines: ActLine[]): ActAnswer[] => lines.map((l) => ({ line_id: l.line_id, condition: null, note: "" }));
