"use client";

import { useActionState, useEffect, useState } from "react";
import { Alert, Badge, Button, Checkbox, Input, Table, TD, TH, THead, TR, useConfirm } from "@/components/ui";
import { updateRoutingContact, type RoutingFormState } from "./actions";
import { deleteResponsable } from "../whatsapp/actions";
import { useTr } from "@/lib/i18n/client";
import { WHATSAPP } from "@/lib/i18n/phrases/whatsapp";

export type RoutingRow = {
  id: string;
  area: string;
  detail: string;
  contact_name: string;
  whatsapp_e164: string | null;
  profile_id: string | null;
  is_active: boolean;
  deletable: boolean;
};

function formatPhone(e164: string | null) {
  if (!e164) return "—";
  const m = e164.match(/^\+52(\d{2,3})(\d{3,4})(\d{4})$/);
  return m ? `+52 ${m[1]} ${m[2]} ${m[3]}` : e164;
}

export function RoutingTable({ rows }: { rows: RoutingRow[] }) {
  const tr = useTr(WHATSAPP);
  const confirm = useConfirm();
  const [editing, setEditing] = useState<string | null>(null);

  return (
    <Table>
      <THead>
        <tr>
          <TH>{tr("Área")}</TH>
          <TH>{tr("Responsable")}</TH>
          <TH>WhatsApp</TH>
          <TH>{tr("Estado")}</TH>
          <TH className="text-right">
            <span className="sr-only">{tr("Acciones")}</span>
          </TH>
        </tr>
      </THead>
      <tbody>
        {rows.map((r) =>
          editing === r.id ? (
            <EditRow key={r.id} row={r} onDone={() => setEditing(null)} />
          ) : (
            <TR key={r.id}>
              <TD>
                <div className="font-medium">{r.area}</div>
                <div className="max-w-xs truncate text-xs text-(--ink-muted)" title={r.detail}>
                  {r.detail}
                </div>
              </TD>
              <TD>{r.contact_name}</TD>
              <TD className="tabular whitespace-nowrap">{formatPhone(r.whatsapp_e164)}</TD>
              <TD>
                {!r.is_active ? (
                  <Badge tone="neutral">{tr("Inactivo")}</Badge>
                ) : r.whatsapp_e164 ? (
                  <Badge tone="ok">{tr("Activo")}</Badge>
                ) : (
                  <Badge tone="warning">{tr("Sin WhatsApp")}</Badge>
                )}
              </TD>
              <TD className="text-right">
                <div className="flex justify-end gap-1">
                  <Button size="sm" variant="ghost" onClick={() => setEditing(r.id)}>
                    {tr("Editar")}
                  </Button>
                  {r.deletable && (
                    <form
                      action={deleteResponsable.bind(null, r.id)}
                      onSubmit={async (e) => {
                        const form = e.currentTarget;
                        if (form.dataset.ok) return;
                        e.preventDefault();
                        const ok = await confirm({
                          title: tr("¿Eliminar a {contact_name}?", { contact_name: r.contact_name }),
                          body: tr("Área: {area}. Las opciones que lo usan quedarán sin responsable.", { area: r.area }),
                          confirmLabel: "Eliminar",
                          tone: "danger",
                        });
                        if (ok) {
                          form.dataset.ok = "1";
                          form.requestSubmit();
                        }
                      }}
                    >
                      <Button size="sm" variant="ghost" type="submit" className="text-danger">
                        {tr("Eliminar")}
                      </Button>
                    </form>
                  )}
                </div>
              </TD>
            </TR>
          ),
        )}
      </tbody>
    </Table>
  );
}

function EditRow({ row, onDone }: { row: RoutingRow; onDone: () => void }) {
  const tr = useTr(WHATSAPP);
  const [state, action, pending] = useActionState<RoutingFormState, FormData>(updateRoutingContact, {});
  const err = (k: string) => state.fieldErrors?.[k]?.[0];
  const formId = `routing-${row.id}`;

  useEffect(() => {
    if (state.ok) onDone();
  }, [state.ok, onDone]);

  return (
    <TR className="bg-(--surface-subtle)/40">
      <TD className="align-top pt-4">
        <form id={formId} action={action}>
          <input type="hidden" name="id" value={row.id} />
          <input type="hidden" name="profile_id" value={row.profile_id ?? ""} />
        </form>
        <div className="font-medium">{row.area}</div>
        <div className="text-xs text-(--ink-muted)">{row.detail}</div>
      </TD>
      <TD className="align-top py-3">
        <Input
          form={formId}
          name="contact_name"
          aria-label={tr("Nombre del responsable")}
          defaultValue={row.contact_name}
          required
          className="h-9"
          aria-invalid={!!err("contact_name")}
        />
        {err("contact_name") && <p className="mt-1 text-xs text-danger">{err("contact_name")}</p>}
      </TD>
      <TD className="align-top py-3">
        <Input
          form={formId}
          name="whatsapp"
          aria-label="WhatsApp"
          inputMode="tel"
          placeholder="477 123 4567"
          defaultValue={row.whatsapp_e164 ?? ""}
          className="h-9 tabular"
          aria-invalid={!!err("whatsapp_e164")}
        />
        {err("whatsapp_e164") && <p className="mt-1 text-xs text-danger">{err("whatsapp_e164")}</p>}
      </TD>
      <TD className="align-top pt-4">
        <Checkbox form={formId} name="is_active" defaultChecked={row.is_active} label={tr("Activo")} />
      </TD>
      <TD className="align-top py-3 text-right">
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="ghost" type="button" onClick={onDone}>
            {tr("Cancelar")}
          </Button>
          <Button size="sm" type="submit" form={formId} disabled={pending}>
            {pending ? "Guardando…" : "Guardar"}
          </Button>
        </div>
        {state.error && (
          <Alert tone="danger" className="mt-2 text-left text-xs">
            {state.error}
          </Alert>
        )}
      </TD>
    </TR>
  );
}
