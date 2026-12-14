"use client";

/**
 * Editar, eliminar y archivar un contacto (Paso 1b, ADR-059). Se abre desde la ficha de la cuenta
 * y desde «Contactos del proyecto» del deal. Los datos se cargan al abrir; la base valida los permisos.
 */
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button, Dialog, Field, Input, useConfirm, useToast } from "@/components/ui";
import { deleteContact, getContact, setContactActive, updateContact, type ContactForm } from "@/app/(workspace)/crm/account-actions";
import { useTr } from "@/lib/i18n/client";
import { CRM_ACCOUNTS } from "@/lib/i18n/phrases/crm-accounts";

export function ContactEditButton({
  contactId,
  canArchive,
  onChanged,
  label,
  className,
}: {
  contactId: string;
  canArchive: boolean;
  onChanged?: () => void;
  label?: string;
  className?: string;
}) {
  const tr = useTr(CRM_ACCOUNTS);
  const router = useRouter();
  const toast = useToast();
  const confirm = useConfirm();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<ContactForm | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const openDialog = () => {
    setOpen(true);
    setError(null);
    setForm(null);
    void getContact(contactId).then((c) => (c ? setForm(c) : setError(tr("No tienes acceso a este contacto."))));
  };
  const close = () => setOpen(false);
  const done = (msg: string) => {
    toast.ok(msg);
    setOpen(false);
    if (onChanged) onChanged();
    else router.refresh();
  };
  const f = (k: "first_name" | "last_name" | "job_title" | "email" | "phone") => ({
    id: `contact-${k}`,
    value: form?.[k] ?? "",
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setForm((x) => (x ? { ...x, [k]: e.target.value } : x)),
  });

  const save = () =>
    start(async () => {
      if (!form) return;
      setError(null);
      const r = await updateContact(contactId, form);
      if (!r.ok) return void setError(r.error);
      done(tr("Contacto actualizado"));
    });

  const remove = async () => {
    const ok = await confirm({
      title: tr("¿Eliminar este contacto?"),
      body: tr("Solo se puede si no está en ningún deal, cotización, pedido ni conversación de WhatsApp. No se puede deshacer."),
      confirmLabel: tr("Eliminar"),
      tone: "danger",
    });
    if (!ok) return;
    start(async () => {
      const r = await deleteContact(contactId);
      if (!r.ok) return void setError(r.error);
      done(tr("Contacto eliminado"));
    });
  };

  const toggle = () =>
    start(async () => {
      if (!form) return;
      const r = await setContactActive(contactId, !form.is_active);
      if (!r.ok) return void setError(r.error);
      done(form.is_active ? tr("Contacto archivado") : tr("Contacto reactivado"));
    });

  return (
    <>
      <button type="button" onClick={openDialog} className={className ?? "text-xs text-(--ink-muted) underline-offset-2 hover:text-(--ink) hover:underline"}>
        {label ?? tr("Editar")}
      </button>
      <Dialog
        open={open}
        onClose={close}
        title={tr("Contacto")}
        dismissible={false}
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <div className="flex gap-2">
              <Button size="sm" variant="danger" disabled={pending || !form} onClick={remove}>{tr("Eliminar")}</Button>
              {canArchive && form && (
                <Button size="sm" variant="ghost" disabled={pending} onClick={toggle}>{form.is_active ? tr("Archivar") : tr("Reactivar")}</Button>
              )}
            </div>
            <div className="flex gap-2">
              <Button size="sm" variant="secondary" disabled={pending} onClick={close}>{tr("Cancelar")}</Button>
              <Button size="sm" disabled={pending || !form} onClick={save}>{tr("Guardar")}</Button>
            </div>
          </div>
        }
      >
        {!form && !error && <p className="text-sm text-(--ink-muted)">{tr("Cargando…")}</p>}
        {form && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={tr("Nombre")} htmlFor="contact-first_name"><Input {...f("first_name")} /></Field>
            <Field label={tr("Apellidos")} htmlFor="contact-last_name"><Input {...f("last_name")} /></Field>
            <Field label={tr("Puesto")} htmlFor="contact-job_title"><Input {...f("job_title")} /></Field>
            <Field label={tr("Teléfono / WhatsApp")} htmlFor="contact-phone"><Input {...f("phone")} /></Field>
            <Field label={tr("Correo")} htmlFor="contact-email" className="sm:col-span-2"><Input type="email" {...f("email")} /></Field>
            {!form.is_active && <p className="text-xs text-warning sm:col-span-2">{tr("Este contacto está archivado.")}</p>}
          </div>
        )}
        {error && <p className="mt-3 text-sm text-danger">{error}</p>}
      </Dialog>
    </>
  );
}
