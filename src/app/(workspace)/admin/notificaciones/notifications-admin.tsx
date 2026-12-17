"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { Avatar, Button, Card, Drawer, FieldError, MenuItem, Popover, Select, Switch, Tooltip, useToast } from "@/components/ui";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { ADMIN } from "@/lib/i18n/phrases/admin";
import { EVENTS, SOUNDS, SOUND_LABEL, type SoundKey } from "@/lib/notifications/events";
import { playSound } from "@/lib/notifications/sounds";
import { saveNotificationSetting, saveRecipients } from "./actions";

type Row = { event: string; email_enabled: boolean; sound: SoundKey };
export type RecipientsData = {
  recipients: { event: string; role_code: string | null; user_id: string | null }[];
  roles: { code: string; name: string }[];
  people: { id: string; name: string; test: boolean; roles: string[] }[];
  compras: string[];
};
type Extra = { roles: string[]; users: string[] };
type EventDef = (typeof EVENTS)[number];

function extrasOf(data: RecipientsData, event: string): Extra {
  const rs = data.recipients.filter((r) => r.event === event);
  return { roles: rs.flatMap((r) => (r.role_code ? [r.role_code] : [])), users: rs.flatMap((r) => (r.user_id ? [r.user_id] : [])) };
}

/** Quién recibiría hoy el aviso: personas activas, sin cuentas de prueba, una sola vez cada una. */
function previewOf(data: RecipientsData, event: string, extra: Extra, roleName: (c: string) => string) {
  const out = new Map<string, { name: string; why: string }>();
  const person = new Map(data.people.map((p) => [p.id, p]));
  if (event === "solicitud_area") {
    for (const id of data.compras) {
      const p = person.get(id);
      if (p && !p.test) out.set(id, { name: p.name, why: "Responsable de Compras" });
    }
  }
  for (const code of extra.roles) {
    for (const p of data.people) if (!p.test && p.roles.includes(code) && !out.has(p.id)) out.set(p.id, { name: p.name, why: roleName(code) });
  }
  for (const id of extra.users) {
    const p = person.get(id);
    if (p && !out.has(id)) out.set(id, { name: p.name, why: "Agregado" });
  }
  return [...out.entries()].map(([id, v]) => ({ id, ...v }));
}

export function NotificationsAdmin({ initial, recipients }: { initial: Row[]; recipients: RecipientsData | null }) {
  const tr = useTr(ADMIN);
  const tl = useTrLoose(ADMIN);
  const toast = useToast();
  const [rows, setRows] = useState<Record<string, Row>>(() => Object.fromEntries(initial.map((r) => [r.event, r])));
  const [data, setData] = useState<RecipientsData | null>(recipients);
  const [editing, setEditing] = useState<EventDef | null>(null);
  const [, start] = useTransition();

  // Tiempo real: si otra persona de administración cambia algo, la página trae los datos nuevos.
  useEffect(() => setRows(Object.fromEntries(initial.map((r) => [r.event, r]))), [initial]);
  useEffect(() => setData(recipients), [recipients]);

  const roleName = (code: string) => data?.roles.find((r) => r.code === code)?.name ?? code;
  const personName = (id: string) => data?.people.find((p) => p.id === id)?.name ?? tr("Persona");

  const save = (event: string, patch: Partial<Row>) => {
    const before = rows[event];
    if (!before) return;
    const next = { ...before, ...patch };
    setRows((r) => ({ ...r, [event]: next })); // al instante; se revierte si falla
    start(async () => {
      const res = await saveNotificationSetting(event, next.email_enabled, next.sound);
      if (!res.ok) {
        setRows((r) => ({ ...r, [event]: before }));
        toast.error(res.error);
      }
    });
  };

  if (!initial.length) return <p className="text-sm text-ink-muted">{tr("Falta correr la migración de avisos en Supabase.")}</p>;

  const summary = (e: EventDef) => {
    if (!data) return tl(e.fixed?.label ?? "");
    const x = extrasOf(data, e.key);
    const parts = [...(e.fixed ? [tl(e.fixed.label)] : []), ...x.roles.map(roleName), ...x.users.map(personName)];
    return parts.join(" + ") || tr("Nadie todavía");
  };

  return (
    <>
      <Card className="overflow-x-auto p-0">
        <table className="w-full min-w-[900px] text-sm">
          <thead>
            <tr className="border-b border-card-border text-left text-xs text-ink-muted">
              <th className="px-6 py-3 font-medium">{tr("Aviso")}</th>
              <th className="px-4 py-3 font-medium">{tr("¿Quién lo recibe?")}</th>
              <th className="px-4 py-3 font-medium">{tr("Correo")}</th>
              <th className="px-4 py-3 font-medium">{tr("Sonido en la app")}</th>
            </tr>
          </thead>
          <tbody>
            {EVENTS.map((e) => {
              const r = rows[e.key];
              if (!r) return null;
              const empty = e.recipients && !e.fixed && data && extrasOf(data, e.key).roles.length + extrasOf(data, e.key).users.length === 0;
              return (
                <tr key={e.key} className="border-b border-card-border last:border-0">
                  <td className="px-6 py-4">
                    <p className="font-medium text-ink">{tl(e.label)}</p>
                    <p className="text-xs text-ink-muted">{tl(e.description)}</p>
                  </td>
                  <td className="px-4 py-4">
                    {e.recipients ? (
                      <button
                        type="button"
                        disabled={!data}
                        onClick={() => setEditing(e)}
                        className={`inline-flex max-w-[320px] items-center gap-1.5 rounded-full border bg-white px-3.5 py-1.5 text-left text-xs text-ink shadow-sm transition-colors hover:bg-(--surface-subtle) disabled:opacity-50 ${empty ? "border-danger/50" : "border-(--border-card)"}`}
                      >
                        <span className="truncate">{summary(e)}</span>
                        <span aria-hidden className="text-ink-muted">›</span>
                      </button>
                    ) : (
                      <span className="text-xs text-ink-muted">{tr("Según cada regla o proceso")}</span>
                    )}
                  </td>
                  <td className="px-4 py-4">
                    {e.email ? (
                      <div className="flex flex-col items-start gap-1">
                        <Switch size="sm" label={`${tr("Correo")} · ${tl(e.label)}`} checked={r.email_enabled} onChange={(v) => save(e.key, { email_enabled: v })} />
                        {e.hint && !r.email_enabled && <span className="text-xs text-ink-muted">{tl(e.hint)}</span>}
                      </div>
                    ) : (
                      <span className="text-xs text-ink-muted">{tr("Solo campanita")}</span>
                    )}
                  </td>
                  <td className="px-4 py-4">
                    <div className="flex items-center gap-2">
                      <Select aria-label={`${tr("Sonido")} · ${tl(e.label)}`} value={r.sound} onChange={(ev) => save(e.key, { sound: ev.target.value as SoundKey })} className="h-9 w-36 text-xs">
                        {SOUNDS.map((s) => (
                          <option key={s} value={s}>
                            {tl(SOUND_LABEL[s])}
                          </option>
                        ))}
                      </Select>
                      <Tooltip content={tr("Escuchar")}>
                        <button
                          type="button"
                          aria-label={`${tr("Escuchar")} · ${tl(SOUND_LABEL[r.sound])}`}
                          disabled={r.sound === "ninguno"}
                          onClick={() => playSound(r.sound, { force: true })}
                          className="flex size-9 items-center justify-center rounded-full border border-(--border-card) bg-white text-ink hover:bg-(--surface-subtle) disabled:opacity-40"
                        >
                          <svg viewBox="0 0 24 24" className="size-3.5" fill="currentColor" aria-hidden>
                            <path d="M8 5v14l11-7z" />
                          </svg>
                        </button>
                      </Tooltip>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="border-t border-card-border px-6 py-3 text-xs text-ink-muted">
          {tr("Los avisos de seguridad (contraseña y dispositivos de verificación) siempre se mandan por correo. Cada persona puede apagar el sonido para sí misma en Mi perfil.")}
        </p>
      </Card>
      {data && editing && (
        <RecipientsDrawer
          key={editing.key}
          def={editing}
          data={data}
          roleName={roleName}
          onClose={() => setEditing(null)}
          onSaved={(x) => {
            setData((d) => d && { ...d, recipients: [...d.recipients.filter((r) => r.event !== editing.key), ...x.roles.map((c) => ({ event: editing.key, role_code: c, user_id: null })), ...x.users.map((u) => ({ event: editing.key, role_code: null, user_id: u }))] });
            setEditing(null);
          }}
        />
      )}
    </>
  );
}

function RecipientsDrawer({
  def,
  data,
  roleName,
  onClose,
  onSaved,
}: {
  def: EventDef;
  data: RecipientsData;
  roleName: (code: string) => string;
  onClose: () => void;
  onSaved: (x: Extra) => void;
}) {
  const tr = useTr(ADMIN);
  const tl = useTrLoose(ADMIN);
  const toast = useToast();
  const [x, setX] = useState<Extra>(() => extrasOf(data, def.key));
  const [busy, start] = useTransition();
  const preview = useMemo(() => previewOf(data, def.key, x, roleName), [data, def.key, x, roleName]);
  const people = new Map(data.people.map((p) => [p.id, p]));
  const freeRoles = data.roles.filter((r) => !x.roles.includes(r.code));
  const freePeople = data.people.filter((p) => !p.test && !x.users.includes(p.id));
  const mustHave = !def.fixed && x.roles.length + x.users.length === 0;

  const submit = () =>
    start(async () => {
      const res = await saveRecipients(def.key, x.roles, x.users);
      if (!res.ok) return void toast.error(res.error);
      toast.ok(tr("Guardado"));
      onSaved(x);
    });

  const chip = (key: string, kind: string, label: string, remove: () => void) => (
    <span key={key} className="inline-flex items-center gap-1.5 rounded-full bg-(--surface-subtle) py-1.5 pl-3 pr-1.5 text-xs text-ink">
      <span className="text-ink-muted">{kind} ·</span> {label}
      <button type="button" onClick={remove} aria-label={`${tr("Quitar")} ${label}`} className="flex size-5 items-center justify-center rounded-full text-ink-muted hover:bg-white hover:text-ink">
        ×
      </button>
    </span>
  );
  const addTrigger = (label: string, open: boolean) => (
    <span className={`inline-flex items-center rounded-full border border-dashed px-3.5 py-1.5 text-xs ${open ? "border-ink text-ink" : "border-(--border-card) text-ink-muted hover:text-ink"}`}>+ {label}</span>
  );

  return (
    <Drawer flush
      open
      onClose={onClose}
      width="max-w-md"
      label={tl(def.label)}
      header={
        <div className="flex items-start justify-between gap-4 border-b border-card-border px-6 pb-5 pt-6">
          <div className="min-w-0">
            <p className="text-xs text-ink-muted">{tr("¿Quién lo recibe?")}</p>
            <h2 className="text-xl font-medium text-ink">{tl(def.label)}</h2>
            <p className="mt-1 text-sm text-ink-muted">{tr("Aplica a la campanita y, si está prendido, al correo.")}</p>
          </div>
          <button type="button" onClick={onClose} aria-label={tr("Cerrar")} className="flex size-8 shrink-0 items-center justify-center rounded-full text-ink-muted hover:bg-(--surface-subtle) hover:text-ink">
            ×
          </button>
        </div>
      }
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {tr("Cancelar")}
          </Button>
          <Button onClick={submit} disabled={busy || mustHave}>
            {busy ? tr("Guardando…") : tr("Guardar")}
          </Button>
        </div>
      }
    >
      <div className="space-y-7 px-6 py-6">
        {def.fixed && (
          <section className="space-y-2">
            <h3 className="text-xs font-medium uppercase tracking-wider text-ink-muted">{tr("Siempre")}</h3>
            <div className="rounded-card border border-card-border bg-(--surface-subtle) px-4 py-3">
              <p className="text-sm font-medium text-ink">{tl(def.fixed.label)}</p>
              <p className="text-xs text-ink-muted">{tl(def.fixed.description)}</p>
            </div>
          </section>
        )}

        <section className="space-y-3">
          <h3 className="text-xs font-medium uppercase tracking-wider text-ink-muted">{def.fixed ? tr("También avisar a") : tr("Avisar a")}</h3>
          {x.roles.length + x.users.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {x.roles.map((c) => chip(`r-${c}`, tr("Rol"), roleName(c), () => setX((v) => ({ ...v, roles: v.roles.filter((r) => r !== c) }))))}
              {x.users.map((u) => chip(`u-${u}`, tr("Persona"), people.get(u)?.name ?? tr("Persona"), () => setX((v) => ({ ...v, users: v.users.filter((r) => r !== u) }))))}
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Popover label={tr("Agregar rol")} trigger={(o) => addTrigger(tr("Agregar rol"), o)} className="max-h-72 overflow-y-auto">
              {(close) =>
                freeRoles.length ? (
                  freeRoles.map((r) => (
                    <MenuItem key={r.code} onClick={() => (setX((v) => ({ ...v, roles: [...v.roles, r.code] })), close())}>
                      {r.name}
                    </MenuItem>
                  ))
                ) : (
                  <p className="px-3 py-2 text-xs text-ink-muted">{tr("Ya están todos")}</p>
                )
              }
            </Popover>
            <Popover label={tr("Agregar persona")} trigger={(o) => addTrigger(tr("Agregar persona"), o)} className="max-h-72 overflow-y-auto">
              {(close) =>
                freePeople.length ? (
                  freePeople.map((p) => (
                    <MenuItem key={p.id} onClick={() => (setX((v) => ({ ...v, users: [...v.users, p.id] })), close())}>
                      {p.name}
                    </MenuItem>
                  ))
                ) : (
                  <p className="px-3 py-2 text-xs text-ink-muted">{tr("Ya están todos")}</p>
                )
              }
            </Popover>
          </div>
          {mustHave && <FieldError className="mt-0">{tr("Este aviso necesita al menos un rol o una persona.")}</FieldError>}
        </section>

        <section className="space-y-2">
          <h3 className="text-xs font-medium uppercase tracking-wider text-ink-muted">{tr("Hoy le llegaría a")}</h3>
          <ul className="divide-y divide-(--border-card)">
            {def.fixed && def.key !== "solicitud_area" && (
              <li className="flex items-center justify-between gap-3 py-2.5">
                <span className="flex items-center gap-3 text-sm text-ink">
                  <span className="flex size-7 items-center justify-center rounded-full border border-dashed border-(--border-card) text-xs text-ink-muted">?</span>
                  {tl(def.fixed.label)}
                </span>
                <span className="text-xs text-ink-muted">{tr("Cambia en cada caso")}</span>
              </li>
            )}
            {preview.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 py-2.5">
                <span className="flex min-w-0 items-center gap-3 text-sm text-ink">
                  <Avatar name={p.name} size={28} />
                  <span className="truncate">{p.name}</span>
                </span>
                <span className="shrink-0 text-xs text-ink-muted">{tl(p.why)}</span>
              </li>
            ))}
            {!preview.length && !def.fixed && <li className="py-2.5 text-sm text-ink-muted">{tr("Nadie todavía")}</li>}
          </ul>
          <p className="text-xs text-ink-muted">{tr("No incluye cuentas de prueba. Si alguien está en dos grupos, le llega una sola vez.")}</p>
        </section>
      </div>
    </Drawer>
  );
}
