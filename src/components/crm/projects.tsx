"use client";

import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { Alert, Button, Field, Input, Select, cn, useToast } from "@/components/ui";
import { Avatar } from "@/components/ui/display";
import { stageOf } from "@/lib/crm/config";
import type { CrmOption } from "@/lib/crm/data";
import {
  addDealContact,
  createContact,
  createDealFromLead,
  findSimilar,
  listDealContacts,
  listLeadDeals,
  removeDealContact,
  searchContacts,
  updateDealContact,
  type DealContact,
  type LeadDeal,
  type SimilarHit,
} from "@/app/(workspace)/crm/project-actions";
import { Modal } from "./board/stage-dialog";
import type { Row } from "./board/cells";
import { ContactEditButton } from "./contact-edit";
import { useTr } from "@/lib/i18n/client";
import { CRM_ACCOUNTS } from "@/lib/i18n/phrases/crm-accounts";
import { useTrLoose } from "@/lib/i18n/client";
import { CRM_CONFIG } from "@/lib/i18n/phrases/crm-config";

const money = (n: number | null) => (n == null ? "—" : new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN", maximumFractionDigits: 0 }).format(n));

function useDebounced<T>(value: T, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** Busca parecidos mientras se escribe y los muestra como aviso (no bloquea). */
function useSimilar(input: { text?: string; location?: string; phone?: string; email?: string; exclude?: string | null }) {
  const key = useDebounced(JSON.stringify(input), 350);
  const [hits, setHits] = useState<SimilarHit[]>([]);
  useEffect(() => {
    let live = true;
    void findSimilar(JSON.parse(key)).then((h) => live && setHits(h));
    return () => {
      live = false;
    };
  }, [key]);
  return hits;
}

const KIND_LABEL: Record<SimilarHit["kind"], keyof typeof CRM_ACCOUNTS> = { deal: "Proyecto", lead: "Lead", contact: "Contacto" };

export function SimilarList({ hits, title }: { hits: SimilarHit[]; title?: string }) {
  const L = useTrLoose(CRM_CONFIG);
  const tr = useTr(CRM_ACCOUNTS);
  if (!hits.length) return null;
  const others = hits.some((h) => !h.mine && h.owner_name);
  return (
    <div className="rounded-xl border border-warning/30 bg-warning/5 p-3" style={{ animation: "maya-fade-up 220ms ease-out" }}>
      <p className="text-xs font-medium text-(--ink)">{title ?? tr("¿Es alguno de estos?")}</p>
      {others && <p className="mt-0.5 text-[11px] text-(--ink-muted)">{tr("Si es el mismo proyecto de otra vendedora, avísale antes de seguir.")}</p>}
      <ul className="mt-2 space-y-1">
        {hits.map((h) => {
          const stage = h.stage ? stageOf(h.kind === "deal" ? "deal" : "lead", h.stage) : undefined;
          const href = h.kind === "deal" ? `/crm/deals?deal=${h.id}` : h.kind === "lead" ? `/crm/leads?lead=${h.id}` : null;
          return (
            <li key={`${h.kind}-${h.id}`} className="flex items-center gap-2 rounded-lg bg-white px-2.5 py-1.5 text-xs">
              <span className="w-16 shrink-0 text-[10px] font-medium text-(--ink-muted)">{tr(KIND_LABEL[h.kind])}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-(--ink)">{h.name}</span>
                <span className="block truncate text-[11px] text-(--ink-muted)">
                  {[h.location, stage ? L(stage.label) : null, h.reason].filter(Boolean).join(" · ")}
                </span>
              </span>
              <span className={cn("shrink-0 text-[11px]", h.mine ? "text-(--ink-muted)" : "font-medium text-warning")}>
                {h.mine ? tr("Tuyo") : h.owner_name ? tr("Lo atiende {name}", { name: h.owner_name.split(" ")[0] }) : tr("Sin vendedor")}
              </span>
              {href && h.can_open && (
                <Link href={href} className="shrink-0 font-medium text-(--ink) underline-offset-2 hover:underline">
                  {tr("Ver")}
                </Link>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** «+ Nuevo deal» desde un lead: nombre del proyecto, ciudad, línea y contacto principal. */
export function NewDealDialog({ lead, options, onClose, onDone }: { lead: Row; options: CrmOption[]; onClose: () => void; onDone: (dealId: string) => void }) {
  const tr = useTr(CRM_ACCOUNTS);
  const [name, setName] = useState(String(lead.project || lead.name || ""));
  const [location, setLocation] = useState(String(lead.location ?? ""));
  const [line, setLine] = useState("");
  const [role, setRole] = useState(String(lead.client_type && options.some((o) => o.list === "rol_contacto" && o.code === lead.client_type) ? lead.client_type : "otro"));
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const hits = useSimilar({ text: name, location });
  const lines = options.filter((o) => o.list === "linea_negocio" && o.is_active);
  const roles = options.filter((o) => o.list === "rol_contacto" && o.is_active);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    start(async () => {
      // El contacto principal sale del lead (nombre, teléfono, correo); si ya existe uno igual, se reutiliza.
      let contactId: string | null = null;
      const person = String(lead.contact_name || "").trim();
      if (person || lead.whatsapp_e164 || lead.email) {
        const existing = await findSimilar({ phone: String(lead.whatsapp_e164 ?? ""), email: String(lead.email ?? "") });
        const same = existing.find((h) => h.kind === "contact");
        if (same) contactId = same.id;
        else {
          const [first, ...rest] = (person || String(lead.name).split("/")[0]).trim().split(/\s+/);
          const c = await createContact({ firstName: first || "Contacto", lastName: rest.join(" "), phone: String(lead.whatsapp_e164 ?? ""), email: String(lead.email ?? "") });
          if (c.ok && c.data) contactId = c.data.id;
        }
      }
      const res = await createDealFromLead({ leadId: lead.id, name, businessLine: line, location, contactId, role });
      if (!res.ok) return setError(res.error);
      onDone(res.data!.dealId);
    });
  }

  return (
    <Modal title={tr("Nuevo deal")} onClose={onClose}>
      <p className="text-sm text-(--ink-muted)">{tr("Un deal es un proyecto. Si el lead tiene varios proyectos, crea uno por cada uno.")}</p>
      <form onSubmit={submit} className="mt-4 space-y-4">
        <Field label={tr("Proyecto")} htmlFor="nd-name">
          <Input id="nd-name" required autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder={tr("Residencia Cumbres")} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={tr("Ciudad")} htmlFor="nd-loc">
            <Input id="nd-loc" value={location} onChange={(e) => setLocation(e.target.value)} placeholder={tr("León")} />
          </Field>
          <Field label={tr("Línea de negocio")} htmlFor="nd-line">
            <Select id="nd-line" required value={line} onChange={(e) => setLine(e.target.value)}>
              <option value="">{tr("Elige…")}</option>
              {lines.map((o) => (
                <option key={o.code} value={o.code}>
                  {o.label}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label={tr("El contacto del lead participa como")} htmlFor="nd-role">
          <Select id="nd-role" value={role} onChange={(e) => setRole(e.target.value)}>
            {roles.map((o) => (
              <option key={o.code} value={o.code}>
                {o.label}
              </option>
            ))}
          </Select>
        </Field>
        <SimilarList hits={hits.filter((h) => h.kind === "deal")} />
        {error && <Alert tone="danger">{error}</Alert>}
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="ghost" onClick={onClose}>
            {tr("Cancelar")}
          </Button>
          <Button type="submit" disabled={pending}>
            {pending ? tr("Creando…") : hits.some((h) => h.kind === "deal") ? tr("Es otro proyecto: crear deal") : tr("Crear deal")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** En el lead: sus deals (proyectos) y el botón para crear otro. */
export function LeadDealsPanel({ lead, canCreate, onNew, version }: { lead: Row; canCreate: boolean; onNew: () => void; version: number }) {
  const tr = useTr(CRM_ACCOUNTS);
  const [deals, setDeals] = useState<LeadDeal[] | null>(null);
  useEffect(() => {
    let live = true;
    void listLeadDeals(lead.id).then((d) => live && setDeals(d));
    return () => {
      live = false;
    };
  }, [lead.id, version]);

  return (
    <section>
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-xs font-medium uppercase tracking-wider text-(--ink-muted)">Deals de este lead{deals?.length ? ` (${deals.length})` : ""}</h3>
        {canCreate && (
          <Button size="sm" variant="secondary" onClick={onNew}>
            {tr("+ Nuevo deal")}
          </Button>
        )}
      </div>
      {deals === null ? (
        <div className="h-10 animate-pulse rounded-xl bg-(--surface-subtle)" />
      ) : deals.length === 0 ? (
        <p className="rounded-xl border border-dashed border-(--border-card) px-3 py-3 text-xs text-(--ink-muted)">
          {canCreate ? tr("Aún no tiene deals. Crea uno por cada proyecto que pida cotización.") : tr("Para crear un deal, mueve el lead a «Calificado».")}
        </p>
      ) : (
        <ul className="divide-y divide-(--border-card) overflow-hidden rounded-xl border border-(--border-card)">
          {deals.map((d) => {
            const st = stageOf("deal", d.stage);
            return (
              <li key={d.id}>
                <Link href={`/crm/deals?deal=${d.id}`} className="flex items-center gap-3 px-3 py-2 text-sm transition-colors hover:bg-(--surface-canvas)">
                  <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: st?.color }} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-(--ink)">{d.name}</span>
                    <span className="block text-[11px] text-(--ink-muted)">{[st?.label, d.location].filter(Boolean).join(" · ")}</span>
                  </span>
                  <span className="shrink-0 text-xs tabular-nums text-(--ink-muted)">{money(d.value_mxn)}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** En el deal: las personas del proyecto con su rol (arquitecto, constructora, cliente final…). */
export function DealContactsPanel({ dealId, canEdit, options }: { dealId: string; canEdit: boolean; options: CrmOption[] }) {
  const tr = useTr(CRM_ACCOUNTS);
  const toast = useToast();
  const [list, setList] = useState<DealContact[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [pending, start] = useTransition();
  const roles = options.filter((o) => o.list === "rol_contacto" && o.is_active);
  const roleLabel = (code: string) => options.find((o) => o.list === "rol_contacto" && o.code === code)?.label ?? code;

  const reload = () => void listDealContacts(dealId).then(setList);
  useEffect(reload, [dealId]);

  const act = (fn: () => Promise<{ ok: boolean; error?: string }>) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) toast.error(r.error ?? tr("No se pudo guardar."));
      reload();
    });

  return (
    <section>
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-xs font-medium uppercase tracking-wider text-(--ink-muted)">Contactos del proyecto{list?.length ? ` (${list.length})` : ""}</h3>
        {canEdit && !adding && (
          <Button size="sm" variant="secondary" onClick={() => setAdding(true)}>
            {tr("+ Contacto")}
          </Button>
        )}
      </div>
      {adding && (
        <AddContact
          roles={roles}
          onCancel={() => setAdding(false)}
          onPick={(contactId, role) =>
            act(async () => {
              const r = await addDealContact(dealId, contactId, role);
              if (r.ok) setAdding(false);
              return r;
            })
          }
        />
      )}
      {list === null ? (
        <div className="h-10 animate-pulse rounded-xl bg-(--surface-subtle)" />
      ) : list.length === 0 ? (
        !adding && <p className="rounded-xl border border-dashed border-(--border-card) px-3 py-3 text-xs text-(--ink-muted)">{tr("Sin contactos. Agrega a las personas que participan: arquitecto, constructora, cliente final…")}</p>
      ) : (
        <ul className="divide-y divide-(--border-card) overflow-hidden rounded-xl border border-(--border-card)">
          {list.map((c) => (
            <li key={c.contact_id} className="group/ct flex items-center gap-3 px-3 py-2">
              <Avatar name={c.name} size={28} />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5 truncate text-sm font-medium text-(--ink)">
                  {c.name}
                  {c.is_primary && <span className="rounded-full bg-(--surface-subtle) px-1.5 py-px text-[10px] font-medium text-(--ink-muted)">{tr("Principal")}</span>}
                </span>
                <span className="block truncate text-[11px] text-(--ink-muted)">{[c.account, c.phone, c.email].filter(Boolean).join(" · ") || tr("Sin datos de contacto")}</span>
              </span>
              {canEdit ? (
                <Select aria-label={tr("Rol de {name}", { name: c.name })} value={c.role} disabled={pending} onChange={(e) => act(() => updateDealContact(dealId, c.contact_id, { role: e.target.value }))} className="h-7 w-36 text-xs">
                  {roles.map((o) => (
                    <option key={o.code} value={o.code}>
                      {o.label}
                    </option>
                  ))}
                </Select>
              ) : (
                <span className="rounded-full bg-(--surface-subtle) px-2 py-0.5 text-[11px] font-medium text-(--ink-muted)">{roleLabel(c.role)}</span>
              )}
              {canEdit && (
                <span className="flex shrink-0 gap-0.5 opacity-0 transition-opacity group-hover/ct:opacity-100 focus-within:opacity-100">
                  {!c.is_primary && (
                    <button type="button" title={tr("Hacer principal")} onClick={() => act(() => updateDealContact(dealId, c.contact_id, { primary: true }))} className="rounded-full px-1.5 py-0.5 text-xs text-(--ink-muted) hover:bg-(--surface-subtle) hover:text-(--ink)">
                      ★
                    </button>
                  )}
                  {/* Editar datos del contacto (nombre, teléfono, correo) — ADR-059 */}
                  <ContactEditButton contactId={c.contact_id} canArchive={false} onChanged={reload} label="✎" className="rounded-full px-1.5 py-0.5 text-xs text-(--ink-muted) hover:bg-(--surface-subtle) hover:text-(--ink)" />
                  <button type="button" title={tr("Quitar del proyecto")} onClick={() => act(() => removeDealContact(dealId, c.contact_id))} className="rounded-full px-1.5 py-0.5 text-xs text-(--ink-muted) hover:bg-(--surface-subtle) hover:text-danger">
                    ✕
                  </button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Buscar un contacto existente o crearlo; avisa si el teléfono o el correo ya existen. */
function AddContact({ roles, onPick, onCancel }: { roles: CrmOption[]; onPick: (contactId: string, role: string) => void; onCancel: () => void }) {
  const tr = useTr(CRM_ACCOUNTS);
  const [mode, setMode] = useState<"search" | "new">("search");
  const [q, setQ] = useState("");
  const [results, setResults] = useState<{ id: string; name: string; detail: string | null }[]>([]);
  const [role, setRole] = useState(roles[0]?.code ?? "otro");
  const [form, setForm] = useState({ firstName: "", lastName: "", phone: "", email: "" });
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const term = useDebounced(q, 250);
  const hits = useSimilar(mode === "new" ? { phone: form.phone, email: form.email } : {});

  useEffect(() => {
    if (mode !== "search") return;
    let live = true;
    void searchContacts(term).then((r) => live && setResults(r));
    return () => {
      live = false;
    };
  }, [term, mode]);

  const create = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    start(async () => {
      const r = await createContact(form);
      if (!r.ok) return setError(r.error);
      onPick(r.data!.id, role);
    });
  };

  return (
    <div className="mb-3 space-y-3 rounded-xl border border-(--border-card) bg-(--surface-canvas) p-3" style={{ animation: "maya-fade-up 200ms ease-out" }}>
      <div className="flex items-center gap-2">
        <Select aria-label={tr("Rol en el proyecto")} value={role} onChange={(e) => setRole(e.target.value)} className="h-8 w-40 text-xs">
          {roles.map((o) => (
            <option key={o.code} value={o.code}>
              {o.label}
            </option>
          ))}
        </Select>
        <span className="ml-auto flex gap-1">
          <Button size="sm" variant={mode === "search" ? "activePill" : "pill"} onClick={() => setMode("search")}>
            {tr("Buscar")}
          </Button>
          <Button size="sm" variant={mode === "new" ? "activePill" : "pill"} onClick={() => setMode("new")}>
            {tr("Nuevo")}
          </Button>
        </span>
      </div>
      {mode === "search" ? (
        <>
          <Input autoFocus placeholder={tr("Nombre, teléfono o correo…")} value={q} onChange={(e) => setQ(e.target.value)} aria-label={tr("Buscar contacto")} />
          <ul className="max-h-44 space-y-0.5 overflow-y-auto">
            {results.map((c) => (
              <li key={c.id}>
                <button type="button" onClick={() => onPick(c.id, role)} className="w-full rounded-lg px-2 py-1.5 text-left hover:bg-white">
                  <span className="block truncate text-sm text-(--ink)">{c.name}</span>
                  {c.detail && <span className="block truncate text-[11px] text-(--ink-muted)">{c.detail}</span>}
                </button>
              </li>
            ))}
            {term.trim().length >= 2 && !results.length && (
              <li className="px-2 py-1.5 text-xs text-(--ink-muted)">
                No existe.{" "}
                <button type="button" className="font-medium text-(--ink) underline" onClick={() => (setMode("new"), setForm((f) => ({ ...f, firstName: q.trim() })))}>
                  {tr("Crearlo")}
                </button>
              </li>
            )}
          </ul>
        </>
      ) : (
        <form onSubmit={create} className="space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <Input autoFocus required placeholder={tr("Nombre")} value={form.firstName} onChange={(e) => setForm({ ...form, firstName: e.target.value })} aria-label={tr("Nombre")} />
            <Input placeholder={tr("Apellidos")} value={form.lastName} onChange={(e) => setForm({ ...form, lastName: e.target.value })} aria-label={tr("Apellidos")} />
            <Input placeholder={tr("Teléfono / WhatsApp")} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} aria-label={tr("Teléfono")} inputMode="tel" />
            <Input placeholder={tr("Correo")} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} aria-label={tr("Correo")} type="email" />
          </div>
          <SimilarList hits={hits} title={tr("Ya existe alguien con estos datos")} />
          {error && <Alert tone="danger">{error}</Alert>}
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={onCancel}>
              {tr("Cancelar")}
            </Button>
            <Button size="sm" type="submit" disabled={pending}>
              {pending ? tr("Guardando…") : tr("Crear y agregar")}
            </Button>
          </div>
        </form>
      )}
      {mode === "search" && (
        <div className="flex justify-end">
          <Button size="sm" variant="ghost" onClick={onCancel}>
            {tr("Cancelar")}
          </Button>
        </div>
      )}
    </div>
  );
}
