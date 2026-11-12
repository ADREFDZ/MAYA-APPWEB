import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge, DataList, EmptyRow, PageHeader, Panel, PanelHeader, Table, TD, TH, THead, TR } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";

const money = (n: number, currency: string) => new Intl.NumberFormat("es-MX", { style: "currency", currency }).format(n);

export default async function CuentaPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getCurrentUser();
  const supabase = await createClient();

  const [{ data: a }, { data: contacts }] = await Promise.all([
    supabase.from("accounts").select("*, account_types(name), owner:profiles!accounts_owner_id_fkey(full_name, email)").eq("id", id).maybeSingle(),
    supabase
      .from("contacts")
      .select("id, first_name, last_name, job_title, email, whatsapp_e164, instagram_handle, is_primary")
      .eq("account_id", id)
      .eq("is_active", true)
      .order("is_primary", { ascending: false }),
  ]);

  // RLS responde "no encontrado" también cuando no hay permiso: no se revela si existe.
  if (!a) notFound();

  const type = a.account_types as unknown as { name: string } | null;
  const owner = a.owner as unknown as { full_name: string; email: string } | null;
  const showCredit = user.permissions.has("finance.credit.manage") || user.permissions.has("finance.costs.read");

  return (
    <div className="space-y-6">
      <Link href="/cuentas" className="type-data text-ink-muted hover:underline">← Cuentas</Link>
      <PageHeader
        eyebrow={a.code}
        title={a.legal_name}
        description={a.trade_name ?? undefined}
        actions={
          <div className="flex gap-1">
            {a.is_customer && <Badge>Cliente</Badge>}
            {a.is_supplier && <Badge>Proveedor</Badge>}
            {a.is_specifier && <Badge>Especificador</Badge>}
            {!a.is_active && <Badge tone="danger">Inactiva</Badge>}
          </div>
        }
      />

      <div className="grid gap-6 lg:grid-cols-3">
        <Panel className="lg:col-span-2">
          <PanelHeader title="Datos generales" />
          <DataList
            className="p-5"
            items={[
              ["Tipo", type?.name ?? "—"],
              ["Persona", a.kind === "empresa" ? "Moral" : "Física"],
              ["RFC", a.rfc ?? "—"],
              ["Correo", a.email ?? "—"],
              ["Teléfono", a.phone_e164 ?? "—"],
              ["Moneda preferida", a.preferred_currency],
              ["Responsable", owner?.full_name || owner?.email || "—"],
            ]}
          />
        </Panel>
        {showCredit && (
          <Panel>
            <PanelHeader title="Crédito" />
            <div className="p-5">
              <p className="tabular text-highlight">{money(Number(a.credit_limit), a.credit_currency)}</p>
              <p className="mt-1 text-small text-ink-muted">{a.credit_days} días de crédito</p>
              {a.credit_blocked && <Badge tone="danger" className="mt-3">Bloqueado</Badge>}
            </div>
          </Panel>
        )}
      </div>

      <section className="space-y-3">
        <h2 className="type-data text-ink-muted">Contactos</h2>
        <Table>
          <THead>
            <tr><TH>Nombre</TH><TH>Puesto</TH><TH>Correo</TH><TH>WhatsApp</TH><TH>Instagram</TH></tr>
          </THead>
          <tbody>
            {(contacts ?? []).map((c) => (
              <TR key={c.id}>
                <TD>{c.first_name} {c.last_name}{c.is_primary && <Badge className="ml-2">Principal</Badge>}</TD>
                <TD>{c.job_title || "—"}</TD>
                <TD>{c.email ?? "—"}</TD>
                <TD className="tabular">{c.whatsapp_e164 ?? "—"}</TD>
                <TD>{c.instagram_handle ? `@${c.instagram_handle}` : "—"}</TD>
              </TR>
            ))}
            {contacts?.length === 0 && <EmptyRow colSpan={5}>Sin contactos todavía.</EmptyRow>}
          </tbody>
        </Table>
      </section>
    </div>
  );
}
