import { BackLink } from "@/components/layout/back-link";
import { notFound } from "next/navigation";
import { Badge, DataList, EmptyRow, PageHeader, Panel, PanelHeader, Table, TD, TH, THead, TR } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { AccountActions } from "@/components/crm/account-actions";
import { ContactEditButton } from "@/components/crm/contact-edit";
import { getTr } from "@/lib/i18n/server";
import { CRM_ACCOUNTS } from "@/lib/i18n/phrases/crm-accounts";

const money = (n: number, currency: string) => new Intl.NumberFormat("es-MX", { style: "currency", currency }).format(n);

export default async function CuentaPage({ params }: { params: Promise<{ id: string }> }) {
  const tr = await getTr(CRM_ACCOUNTS);
  const { id } = await params;
  const user = await getCurrentUser();
  const supabase = await createClient();
  // Archivar/reactivar: solo gerencia, dirección y admin (ADR-059). Ellos también ven los contactos archivados.
  const canArchive = user.permissions.has("crm.accounts.update_all");

  const [{ data: a }, { data: contacts }] = await Promise.all([
    supabase.from("accounts").select("*, account_types(name), owner:profiles!accounts_owner_id_fkey(full_name, email)").eq("id", id).maybeSingle(),
    supabase
      .from("contacts")
      .select("id, first_name, last_name, job_title, email, whatsapp_e164, instagram_handle, is_primary, is_active")
      .eq("account_id", id)
      .in("is_active", canArchive ? [true, false] : [true])
      .order("is_active", { ascending: false })
      .order("is_primary", { ascending: false }),
  ]);

  // RLS responde "no encontrado" también cuando no hay permiso: no se revela si existe.
  if (!a) notFound();

  const type = a.account_types as unknown as { name: string } | null;
  const owner = a.owner as unknown as { full_name: string; email: string } | null;
  const showCredit = user.permissions.has("finance.credit.manage") || user.permissions.has("finance.costs.read");
  // Editan y eliminan: la vendedora que la creó, la asignada, y gerencia/dirección/admin (ADR-059).
  const mine = (a.owner_id === user.id || a.created_by === user.id) && user.permissions.has("crm.accounts.update_own");
  const canEdit = canArchive || mine;

  return (
    <div className="space-y-6">
      <BackLink fallback="/crm/cuentas" fallbackLabel={tr("Cuentas")} />
      <PageHeader
        title={a.legal_name}
        description={a.trade_name ?? undefined}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex gap-1">
              {a.is_customer && <Badge>{tr("Cliente")}</Badge>}
              {a.is_supplier && <Badge>{tr("Proveedor")}</Badge>}
              {a.is_specifier && <Badge>{tr("Especificador")}</Badge>}
              {!a.is_active && <Badge tone="warning">{tr("Archivada")}</Badge>}
            </div>
            <AccountActions accountId={a.id} name={a.legal_name} isActive={a.is_active} canEdit={canEdit} canDelete={canEdit} canArchive={canArchive} />
          </div>
        }
      />

      <div className="grid gap-6 lg:grid-cols-3">
        <Panel className="lg:col-span-2">
          <PanelHeader title={tr("Datos generales")} />
          <DataList
            className="p-5"
            items={[
              [tr("Tipo"), type?.name ?? "—"],
              [tr("Persona"), a.kind === "empresa" ? tr("Moral") : tr("Física")],
              ["RFC", a.rfc ?? "—"],
              [tr("Correo"), a.email ?? "—"],
              [tr("Teléfono"), a.phone_e164 ?? "—"],
              [tr("Moneda preferida"), a.preferred_currency],
              [tr("Responsable"), owner?.full_name || owner?.email || "—"],
            ]}
          />
        </Panel>
        {showCredit && (
          <Panel>
            <PanelHeader title={tr("Crédito")} />
            <div className="p-5">
              <p className="tabular text-highlight">{money(Number(a.credit_limit), a.credit_currency)}</p>
              <p className="mt-1 text-small text-ink-muted">{a.credit_days} días de crédito</p>
              {a.credit_blocked && <Badge tone="danger" className="mt-3">{tr("Bloqueado")}</Badge>}
            </div>
          </Panel>
        )}
      </div>

      <section className="space-y-3">
        <h2 className="type-data text-ink-muted">{tr("Contactos")}</h2>
        <Table>
          <THead>
            <tr><TH>{tr("Nombre")}</TH><TH>{tr("Puesto")}</TH><TH>{tr("Correo")}</TH><TH>{tr("WhatsApp")}</TH><TH>{tr("Instagram")}</TH><TH /></tr>
          </THead>
          <tbody>
            {(contacts ?? []).map((c) => (
              <TR key={c.id}>
                <TD>
                  {c.first_name} {c.last_name}
                  {c.is_primary && <Badge className="ml-2">{tr("Principal")}</Badge>}
                  {!c.is_active && <Badge tone="warning" className="ml-2">{tr("Archivado")}</Badge>}
                </TD>
                <TD>{c.job_title || "—"}</TD>
                <TD>{c.email ?? "—"}</TD>
                <TD className="tabular">{c.whatsapp_e164 ?? "—"}</TD>
                <TD>{c.instagram_handle ? `@${c.instagram_handle}` : "—"}</TD>
                <TD className="text-right">{canEdit && <ContactEditButton contactId={c.id} canArchive={canArchive} />}</TD>
              </TR>
            ))}
            {contacts?.length === 0 && <EmptyRow colSpan={6}>{tr("Sin contactos todavía.")}</EmptyRow>}
          </tbody>
        </Table>
      </section>
    </div>
  );
}
