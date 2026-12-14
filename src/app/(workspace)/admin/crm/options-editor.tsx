"use client";

import { useState, useTransition } from "react";
import { Alert, Button, Input, Panel, PanelHeader, cn } from "@/components/ui";
import type { CrmOption } from "@/lib/crm/data";
import { addOption, updateOption } from "@/app/(workspace)/crm/actions";
import { useTr } from "@/lib/i18n/client";
import { ADMIN } from "@/lib/i18n/phrases/admin";

export function OptionsEditor({ list, title, usedIn, options }: { list: string; title: string; usedIn: string; options: CrmOption[] }) {
  const tr = useTr(ADMIN);
  const [label, setLabel] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function run(fn: () => Promise<{ ok: boolean; error?: string }>) {
    setError(null);
    start(async () => {
      const res = await fn();
      if (!res.ok) setError(res.error ?? tr("No se pudo guardar."));
    });
  }

  function move(index: number, dir: -1 | 1) {
    const a = options[index];
    const b = options[index + dir];
    if (!a || !b) return;
    run(async () => {
      const r1 = await updateOption(a.id, { position: b.position });
      if (!r1.ok) return r1;
      return updateOption(b.id, { position: a.position });
    });
  }

  return (
    <Panel>
      <PanelHeader title={title} actions={<span className="text-xs text-(--ink-muted)">{usedIn}</span>} />
      <ul className="divide-y divide-(--border-card)">
        {options.map((o, i) => (
          <li key={o.id} className={cn("flex items-center gap-2 px-4 py-2", !o.is_active && "opacity-50")}>
            <div className="flex flex-col">
              <button type="button" aria-label={tr("Subir")} disabled={i === 0 || pending} onClick={() => move(i, -1)} className="text-[10px] text-(--ink-muted) hover:text-(--ink) disabled:opacity-30">
                ▲
              </button>
              <button type="button" aria-label={tr("Bajar")} disabled={i === options.length - 1 || pending} onClick={() => move(i, 1)} className="text-[10px] text-(--ink-muted) hover:text-(--ink) disabled:opacity-30">
                ▼
              </button>
            </div>
            <input
              defaultValue={o.label}
              aria-label={tr("Nombre de {label}", { label: o.label })}
              onBlur={(e) => e.target.value.trim() !== o.label && run(() => updateOption(o.id, { label: e.target.value }))}
              className="h-8 min-w-0 flex-1 rounded-lg border border-transparent px-2 text-sm text-(--ink) hover:border-(--border-card) focus:border-(--maya-neutral-black)/30 focus:outline-none"
            />
            <Button size="sm" variant="ghost" disabled={pending} onClick={() => run(() => updateOption(o.id, { is_active: !o.is_active }))}>
              {o.is_active ? "Ocultar" : "Mostrar"}
            </Button>
          </li>
        ))}
      </ul>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          run(async () => {
            const res = await addOption(list, label);
            if (res.ok) setLabel("");
            return res;
          });
        }}
        className="flex gap-2 border-t border-(--border-card) p-4"
      >
        <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder={tr("Nueva opción")} aria-label={tr("Nueva opción en {title}", { title: title })} className="h-9" />
        <Button type="submit" size="sm" className="h-9" disabled={pending || !label.trim()}>
          {tr("Agregar")}
        </Button>
      </form>
      {error && <Alert tone="danger" className="mx-4 mb-4 p-2 text-xs">{error}</Alert>}
    </Panel>
  );
}
