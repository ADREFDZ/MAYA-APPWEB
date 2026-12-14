"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { Badge, Button, Drawer, EmptyRow, Field, Input, SearchInput, SegmentedControl, Table, TD, TH, THead, TR, Textarea, buttonClasses, cn, useConfirm, useToast } from "@/components/ui";
import { Icon } from "@/components/layout/icons";
import { realtimeClient, useRealtime } from "@/lib/realtime";
import { dateFormat } from "@/lib/i18n/format";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";
import { deleteSupplierRequest, setSupplierRequestStatus, updateSupplierRequest } from "./actions";
import { AREA_STATUS, AREA_STATUS_LABEL, DATA_LABEL, SUPPLIER_REQUEST_SELECT, UNVERIFIED_KEYS, waDigits, type AreaStatus, type SupplierRequestRow } from "./shared";

const whenFmt = dateFormat({ day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "America/Mexico_City" });
const TONE: Record<AreaStatus, "info" | "ok" | "neutral"> = { nueva: "info", contactado: "ok", descartado: "neutral" };
type Filter = "abiertas" | AreaStatus | "todas";
type FileRow = { id: string; media_path: string; media_filename: string | null; media_mime: string | null; media_size: number | null; msg_type: string; created_at: string };

/** +524771234567 → +52 477 123 4567 (México); otros países sin cambio. */
const formatPhone = (e164: string | null) => {
  const m = (e164 ?? "").match(/^\+52(\d{3})(\d{3})(\d{4})$/);
  return m ? `+52 ${m[1]} ${m[2]} ${m[3]}` : e164 || "—";
};
const name = (r: SupplierRequestRow) => r.details?.data?.empresa || r.display_name || r.phone_e164 || "—";

/** Lista de proveedores que escribieron por WhatsApp y su ficha (ADR-080). */
export function SupplierRequestsView({ initialRows, contactIds, openId }: { initialRows: SupplierRequestRow[]; contactIds: string[]; openId: string | null }) {
  const tr = useTr(ERP_PURCHASES);
  const tl = useTrLoose(ERP_PURCHASES);
  const [rows, setRows] = useState(initialRows);
  const [filter, setFilter] = useState<Filter>("abiertas");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(openId);
  const [flash, setFlash] = useState<Set<string>>(new Set());

  const upsert = (row: SupplierRequestRow) => {
    setRows((list) => {
      const i = list.findIndex((r) => r.id === row.id);
      const next = i < 0 ? [row, ...list] : list.map((r) => (r.id === row.id ? row : r));
      return next.sort((a, b) => b.created_at.localeCompare(a.created_at));
    });
    setFlash((s) => new Set([...s, row.id]));
  };

  // Tiempo real (§11): solo la solicitud que cambió.
  useRealtime<Record<string, unknown>>(
    ["erp:supplier-requests:all"],
    async ({ op, record, old }) => {
      const id = (record?.id ?? old?.id) as string | undefined;
      if (!id) return;
      if (op === "DELETE") return void setRows((l) => l.filter((r) => r.id !== id));
      const { data } = await realtimeClient().from("whatsapp_requests").select(SUPPLIER_REQUEST_SELECT).eq("id", id).maybeSingle();
      if (data) upsert(data as unknown as SupplierRequestRow);
      else setRows((l) => l.filter((r) => r.id !== id));
    },
    {
      onResync: async () => {
        if (!contactIds.length) return;
        const list = contactIds.join(",");
        const { data } = await realtimeClient()
          .from("whatsapp_requests")
          .select(SUPPLIER_REQUEST_SELECT)
          .eq("kind", "area")
          .or(`assigned_contact_id.in.(${list}),and(assigned_contact_id.is.null,suggested_contact_id.in.(${list}))`)
          .order("created_at", { ascending: false })
          .limit(500);
        if (data) setRows(data as unknown as SupplierRequestRow[]);
      },
    },
  );

  const counts = useMemo(() => {
    const c = { abiertas: 0, nueva: 0, contactado: 0, descartado: 0, todas: rows.length };
    for (const r of rows) {
      c[r.area_status]++;
      if (r.area_status !== "descartado") c.abiertas++;
    }
    return c;
  }, [rows]);

  const visible = useMemo(() => {
    const t = q.trim().toLowerCase();
    return rows.filter((r) => {
      if (filter === "abiertas" ? r.area_status === "descartado" : filter !== "todas" && r.area_status !== filter) return false;
      if (!t) return true;
      return [name(r), r.display_name, r.phone_e164, r.location_text, r.summary, ...Object.values(r.details?.data ?? {})].join(" ").toLowerCase().includes(t);
    });
  }, [rows, filter, q]);

  const current = rows.find((r) => r.id === open) ?? null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <SegmentedControl<Filter>
          label={tr("Filtrar solicitudes")}
          value={filter}
          onChange={setFilter}
          options={[
            { value: "abiertas", label: tr("Abiertas"), count: counts.abiertas },
            { value: "nueva", label: tl("Nueva"), count: counts.nueva },
            { value: "contactado", label: tl("Contactado"), count: counts.contactado },
            { value: "descartado", label: tl("Descartado"), count: counts.descartado },
            { value: "todas", label: tr("Todas"), count: counts.todas },
          ]}
        />
        <div className="w-72"><SearchInput aria-label={tr("Buscar proveedores")} value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("Buscar empresa, material, país…")} /></div>
      </div>

      <Table>
        <THead>
          <tr>
            <TH>{tr("Fecha")}</TH>
            <TH>{tr("Proveedor")}</TH>
            <TH>{tr("Qué ofrece")}</TH>
            <TH>{tr("De dónde son")}</TH>
            <TH>{tr("Estado")}</TH>
          </tr>
        </THead>
        <tbody>
          {visible.length === 0 && (
            <EmptyRow colSpan={5}>{rows.length ? tr("Nada coincide con el filtro.") : tr("Aún no hay proveedores por WhatsApp. Cuando el asistente registre uno, aparecerá aquí.")}</EmptyRow>
          )}
          {visible.map((r) => (
            <TR key={r.id} onClick={() => setOpen(r.id)} className={cn("cursor-pointer", flash.has(r.id) && "maya-row-flash")} onAnimationEnd={() => setFlash((s) => { const n = new Set(s); n.delete(r.id); return n; })}>
              <TD className="whitespace-nowrap text-xs text-(--ink-muted)">{whenFmt.format(new Date(r.created_at))}</TD>
              <TD>
                <p className="font-medium text-(--ink)">{name(r)}</p>
                {r.details?.data?.nombre && r.details.data.nombre !== name(r) && <p className="text-xs text-(--ink-muted)">{r.details.data.nombre}</p>}
              </TD>
              <TD className="max-w-80 truncate text-sm">{r.details?.data?.ofrece || r.summary || "—"}</TD>
              <TD className="text-sm">{r.details?.data?.origen || r.location_text || "—"}</TD>
              <TD><Badge tone={TONE[r.area_status]}>{tl(AREA_STATUS_LABEL[r.area_status])}</Badge></TD>
            </TR>
          ))}
        </tbody>
      </Table>

      <Drawer open={!!current} onClose={() => setOpen(null)} title={current ? name(current) : ""} width="max-w-lg">
        {current && (
          <RequestDetail
            key={current.id}
            row={current}
            onChanged={upsert}
            onDeleted={(id) => {
              setOpen(null);
              setRows((l) => l.filter((r) => r.id !== id));
            }}
          />
        )}
      </Drawer>
    </div>
  );
}

function RequestDetail({ row, onChanged, onDeleted }: { row: SupplierRequestRow; onChanged: (r: SupplierRequestRow) => void; onDeleted: (id: string) => void }) {
  const tr = useTr(ERP_PURCHASES);
  const tl = useTrLoose(ERP_PURCHASES);
  const toast = useToast();
  const [pending, start] = useTransition();
  const confirm = useConfirm();
  const [files, setFiles] = useState<FileRow[] | null>(null);
  const [editing, setEditing] = useState(false);
  const data = row.details?.data ?? {};
  const digits = waDigits(row.phone_e164);

  useEffect(() => {
    let alive = true;
    setFiles(null);
    void realtimeClient()
      .rpc("erp_supplier_request_files", { p_id: row.id })
      .then(({ data: list }) => alive && setFiles((list ?? []) as FileRow[]));
    return () => {
      alive = false;
    };
  }, [row.id]);

  const setStatus = (status: AreaStatus) =>
    start(async () => {
      const prev = row;
      onChanged({ ...row, area_status: status, area_status_at: new Date().toISOString() });
      const r = await setSupplierRequestStatus(row.id, status);
      if (!r.ok) {
        onChanged(prev);
        toast.error(r.error);
      }
    });

  const remove = async () => {
    const ok = await confirm({
      title: tr("¿Borrar a «{name}»?", { name: name(row) }),
      body: tr("Se borra de esta lista para siempre. La conversación de WhatsApp y sus archivos se conservan en la Bandeja."),
      confirmLabel: tr("Borrar"),
      tone: "danger",
    });
    if (!ok) return;
    start(async () => {
      const r = await deleteSupplierRequest(row.id);
      if (!r.ok) return void toast.error(r.error);
      onDeleted(row.id);
      toast.ok(tr("Proveedor borrado."));
    });
  };

  if (editing)
    return (
      <EditForm
        row={row}
        onCancel={() => setEditing(false)}
        onSaved={(next) => {
          onChanged(next);
          setEditing(false);
        }}
      />
    );

  const openFile = async (f: FileRow) => {
    const { data: url, error } = await realtimeClient().storage.from("whatsapp-media").createSignedUrl(f.media_path, 120);
    if (error || !url) return void toast.error(tr("No se pudo abrir el archivo."));
    window.open(url.signedUrl, "_blank", "noopener,noreferrer");
  };

  return (
    <div className="space-y-6 px-6 py-5 text-sm">
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-xs text-(--ink-muted)">{tr("Teléfono")}</p>
            <p className="font-medium tabular-nums text-(--ink)">{formatPhone(row.phone_e164)}</p>
          </div>
          {digits && (
            <div className="flex gap-2">
              <a href={`tel:+${digits}`} className={buttonClasses({ variant: "secondary", size: "sm" })}>{tr("Llamar")}</a>
              <a href={`https://wa.me/${digits}`} target="_blank" rel="noopener noreferrer" className={buttonClasses({ variant: "primary", size: "sm" })}>
                {tr("Abrir WhatsApp")}
              </a>
            </div>
          )}
        </div>
        <p className="text-xs text-(--ink-muted)">{tr("Se abre en tu WhatsApp. Escríbele desde ahí para dar seguimiento.")}</p>
      </section>

      {row.profile && (
        <p className="text-xs text-(--ink-muted)">
          {tr("Eligió en el menú del bot:")} <span className="text-(--ink)">{row.profile}</span>
        </p>
      )}

      <section className="space-y-2">
        <p className="text-[10px] font-semibold uppercase tracking-wider text-(--ink-muted)">{tr("Datos que reunió el asistente")}</p>
        {Object.keys(data).length === 0 && <p className="text-(--ink-muted)">—</p>}
        <dl className="space-y-1.5">
          {Object.entries(data)
            .filter(([, v]) => v)
            .sort(([a], [b]) => (DATA_LABEL[a] ? Object.keys(DATA_LABEL).indexOf(a) : 99) - (DATA_LABEL[b] ? Object.keys(DATA_LABEL).indexOf(b) : 99))
            .map(([k, v]) => (
            <div key={k} className="grid grid-cols-[140px_1fr] gap-3">
              <dt className="text-(--ink-muted)">{tl(DATA_LABEL[k] ?? k)}</dt>
              <dd className="min-w-0 break-words text-(--ink)">
                {/* Ligas y correos: texto plano, nunca enlace. Compras decide si los revisa. */}
                <span className={UNVERIFIED_KEYS.has(k) ? "select-all font-mono text-xs" : undefined}>{v}</span>
                {UNVERIFIED_KEYS.has(k) && <span className="ml-2 text-[11px] text-(--maya-status-warning)">{tr("sin verificar")}</span>}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      {row.summary && (
        <section className="space-y-1">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-(--ink-muted)">{tr("Resumen")}</p>
          <p className="whitespace-pre-line text-(--ink)">{row.summary}</p>
        </section>
      )}

      <section className="space-y-2">
        <p className="text-[10px] font-semibold uppercase tracking-wider text-(--ink-muted)">{tr("Archivos que mandó")}</p>
        {files === null ? (
          <p className="text-(--ink-muted)">{tr("Cargando…")}</p>
        ) : files.length === 0 ? (
          <p className="text-(--ink-muted)">—</p>
        ) : (
          <>
            <p className="text-xs text-(--maya-status-warning)">{tr("Archivos enviados por el proveedor, sin revisar. Ábrelos solo si esperabas recibirlos.")}</p>
            <ul className="space-y-1">
              {files.map((f) => (
                <li key={f.id}>
                  <button type="button" onClick={() => void openFile(f)} className="flex w-full min-w-0 items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-(--surface-subtle)">
                    <Icon name={f.msg_type === "image" || f.msg_type === "sticker" ? "image" : f.msg_type === "audio" ? "audio" : f.msg_type === "video" ? "video" : "document"} className="size-4 shrink-0 text-(--ink-muted)" />
                    <span className="truncate text-(--ink)">{f.media_filename || whenFmt.format(new Date(f.created_at))}</span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section className="space-y-2">
        <p className="text-[10px] font-semibold uppercase tracking-wider text-(--ink-muted)">{tr("Seguimiento")}</p>
        <div className="flex flex-wrap gap-2">
          {AREA_STATUS.map((s) => (
            <Button key={s} size="sm" variant={row.area_status === s ? "primary" : "secondary"} disabled={pending || row.area_status === s} onClick={() => setStatus(s)}>
              {tl(AREA_STATUS_LABEL[s])}
            </Button>
          ))}
        </div>
        {row.area_status_at && <p className="text-xs text-(--ink-muted)">{tr("Último cambio: {date}", { date: whenFmt.format(new Date(row.area_status_at)) })}</p>}
      </section>

      <section className="flex items-center justify-between gap-2 border-t border-(--card-border) pt-4">
        <Button size="sm" variant="secondary" disabled={pending} onClick={() => setEditing(true)}>
          {tr("Editar datos")}
        </Button>
        <Button size="sm" variant="ghost" disabled={pending} onClick={() => void remove()} className="text-(--maya-status-danger)">
          {tr("Borrar")}
        </Button>
      </section>
    </div>
  );
}

/** Datos de proveedor que siempre se pueden capturar, aunque el bot no los haya reunido. */
const EDIT_KEYS = ["nombre", "empresa", "ofrece", "origen", "correo", "sitio_web"] as const;

function EditForm({ row, onCancel, onSaved }: { row: SupplierRequestRow; onCancel: () => void; onSaved: (r: SupplierRequestRow) => void }) {
  const tr = useTr(ERP_PURCHASES);
  const tl = useTrLoose(ERP_PURCHASES);
  const toast = useToast();
  const [pending, start] = useTransition();
  const initial = row.details?.data ?? {};
  const keys = [...EDIT_KEYS, ...Object.keys(initial).filter((k) => !(EDIT_KEYS as readonly string[]).includes(k))];
  const [data, setData] = useState<Record<string, string>>(() => Object.fromEntries(keys.map((k) => [k, initial[k] ?? ""])));
  const [displayName, setDisplayName] = useState(row.display_name ?? "");
  const [location, setLocation] = useState(row.location_text ?? "");
  const [summary, setSummary] = useState(row.summary ?? "");

  const save = () =>
    start(async () => {
      const clean = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v));
      const r = await updateSupplierRequest(row.id, { display_name: displayName.trim(), location: location.trim(), summary: summary.trim(), data: clean });
      if (!r.ok) return void toast.error(r.error);
      onSaved({
        ...row,
        display_name: displayName.trim() || null,
        location_text: location.trim() || null,
        summary: summary.trim() || null,
        details: { ...(row.details ?? {}), data: clean },
      });
      toast.ok(tr("Datos guardados."));
    });

  return (
    <form
      className="space-y-4 px-6 py-5 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <Field label={tr("Nombre en la lista")} htmlFor="sr-display">
        <Input id="sr-display" value={displayName} maxLength={200} onChange={(e) => setDisplayName(e.target.value)} />
      </Field>
      <Field label={tr("Ubicación")} htmlFor="sr-location">
        <Input id="sr-location" value={location} maxLength={200} onChange={(e) => setLocation(e.target.value)} />
      </Field>
      {keys.map((k) => (
        <Field key={k} label={tl(DATA_LABEL[k] ?? k)} htmlFor={`sr-${k}`}>
          {k === "ofrece" ? (
            <Textarea id={`sr-${k}`} rows={3} value={data[k]} maxLength={300} onChange={(e) => setData((d) => ({ ...d, [k]: e.target.value }))} />
          ) : (
            <Input id={`sr-${k}`} value={data[k]} maxLength={300} onChange={(e) => setData((d) => ({ ...d, [k]: e.target.value }))} />
          )}
        </Field>
      ))}
      <Field label={tr("Resumen")} htmlFor="sr-summary">
        <Textarea id="sr-summary" rows={4} value={summary} maxLength={2000} onChange={(e) => setSummary(e.target.value)} />
      </Field>
      <div className="flex justify-end gap-2 border-t border-(--card-border) pt-4">
        <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={onCancel}>
          {tr("Cancelar")}
        </Button>
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "…" : tr("Guardar")}
        </Button>
      </div>
    </form>
  );
}
