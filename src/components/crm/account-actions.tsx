"use client";

/**
 * Botones de la ficha de una cuenta: Editar, Eliminar y Archivar/Reactivar (Paso 1b, ADR-059).
 * Se usa igual en CRM → Cuentas y en ERP → Clientes. La base valida cada regla.
 */
import { usePathname, useRouter } from "next/navigation";
import { useTransition } from "react";
import { Button, ButtonLink, useConfirm, useToast } from "@/components/ui";
import { scopeHref } from "@/lib/space-routes";
import { deleteAccount, setAccountActive } from "@/app/(workspace)/crm/account-actions";
import { useTr } from "@/lib/i18n/client";
import { CRM_ACCOUNTS } from "@/lib/i18n/phrases/crm-accounts";

export function AccountActions({
  accountId,
  name,
  isActive,
  canEdit,
  canDelete,
  canArchive,
}: {
  accountId: string;
  name: string;
  isActive: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canArchive: boolean;
}) {
  const tr = useTr(CRM_ACCOUNTS);
  const router = useRouter();
  const pathname = usePathname();
  const toast = useToast();
  const confirm = useConfirm();
  const [pending, start] = useTransition();
  const base = scopeHref("/crm/cuentas", pathname);

  const remove = async () => {
    const ok = await confirm({
      title: tr("¿Eliminar «{name}»?", { name }),
      body: tr("Solo se puede si no tiene deals, cotizaciones, pedidos ni otros movimientos. Se borran también sus direcciones, notas y contactos sin historial. No se puede deshacer."),
      confirmLabel: tr("Eliminar"),
      tone: "danger",
    });
    if (!ok) return;
    start(async () => {
      const r = await deleteAccount(accountId);
      if (!r.ok) return void toast.error(r.error);
      toast.ok(tr("Cuenta eliminada"));
      router.push(base);
    });
  };

  const toggle = async () => {
    const ok = await confirm(
      isActive
        ? { title: tr("¿Archivar «{name}»?", { name }), body: tr("Deja de aparecer en los buscadores. Conserva todo su historial y se puede reactivar."), confirmLabel: tr("Archivar"), tone: "warning" }
        : { title: tr("¿Reactivar «{name}»?", { name }), body: tr("Vuelve a aparecer en los buscadores."), confirmLabel: tr("Reactivar"), tone: "neutral" },
    );
    if (!ok) return;
    start(async () => {
      const r = await setAccountActive(accountId, !isActive);
      if (!r.ok) return void toast.error(r.error);
      toast.ok(isActive ? tr("Cuenta archivada") : tr("Cuenta reactivada"));
      router.refresh();
    });
  };

  return (
    <div className="flex flex-wrap gap-2">
      {canEdit && <ButtonLink href={`${base}/${accountId}/editar`} variant="secondary" size="sm">{tr("Editar")}</ButtonLink>}
      {canArchive && (
        <Button size="sm" variant="ghost" disabled={pending} onClick={toggle}>{isActive ? tr("Archivar") : tr("Reactivar")}</Button>
      )}
      {canDelete && (
        <Button size="sm" variant="danger" disabled={pending} onClick={remove}>{tr("Eliminar")}</Button>
      )}
    </div>
  );
}
