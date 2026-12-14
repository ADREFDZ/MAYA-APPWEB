import { ScopedLink } from "@/components/layout/scoped-link";
import {
  Alert,
  Badge,
  Button,
  buttonClasses,
  Card,
  EmptyRow,
  PageHeader,
  SearchInput,
  Table,
  TD,
  TH,
  THead,
  TR,
} from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { accentOr, cleanSearchTerm } from "@/lib/search";
import { getTr } from "@/lib/i18n/server";
import { CRM_PAGES } from "@/lib/i18n/phrases/crm-pages";

export async function generateMetadata() {
  return { title: (await getTr(CRM_PAGES))("Cuentas") };
}
const PAGE_SIZE = 50;

export default async function CuentasPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const { q = "" } = await searchParams;
  const user = await getCurrentUser();
  const tr = await getTr(CRM_PAGES);
  const supabase = await createClient();

  let query = supabase
    .from("accounts")
    .select(
      "id, code, legal_name, trade_name, rfc, is_customer, is_supplier, is_specifier, is_active, account_types(name), owner:profiles!accounts_owner_id_fkey(full_name, email)",
    )
    .order("legal_name")
    .limit(PAGE_SIZE);

  const term = q.trim();
  if (term) {
    // Sin importar acentos: «publico» encuentra «Público» (ADR-058).
    if (cleanSearchTerm(term)) query = query.or(accentOr(["legal_name", "trade_name", "rfc", "code"], term));
  }

  const { data: accounts, error } = await query;

  return (
    <div className="space-y-6">
      <PageHeader
        title={tr("Cuentas y Contactos")}
        description={tr("Gestión unificada de clientes, proveedores y despachos especificadores multimoneda.")}
        actions={
          user.permissions.has("crm.accounts.create") && (
            <ScopedLink href="/crm/cuentas/nueva" className={buttonClasses({})}>{tr("+ Nueva cuenta")}</ScopedLink>
          )
        }
      />

      {/* Barra de Filtros y Búsqueda en Píldora */}
      <Card className="p-3">
        <form className="flex flex-wrap items-center gap-3" role="search">
          <div className="flex-1 min-w-[260px]">
            <SearchInput
              name="q"
              defaultValue={q}
              placeholder={tr("Buscar por razón social, nombre comercial o RFC...")}
              aria-label={tr("Buscar cuentas")}
            />
          </div>
          <Button type="submit" variant="secondary" size="sm">
            {tr("Filtrar")}
          </Button>
        </form>
      </Card>

      {error && (
        <Alert tone="danger">
          {tr("No se pudieron cargar las cuentas: {msg}", { msg: error.message })}
        </Alert>
      )}

      {/* Tabla Flotante Redondeada */}
      <Table>
        <THead>
          <tr>
            <TH>{tr("Cuenta")}</TH>
            <TH>{tr("Tipo")}</TH>
            <TH>{tr("Rol")}</TH>
            <TH>RFC</TH>
            <TH>{tr("Responsable")}</TH>
          </tr>
        </THead>
        <tbody>
          {(accounts ?? []).map((a) => {
            const type = a.account_types as unknown as { name: string } | null;
            const owner = a.owner as unknown as {
              full_name: string;
              email: string;
            } | null;
            return (
              <TR key={a.id}>
                <TD>
                  <ScopedLink
                    href={`/crm/cuentas/${a.id}`}
                    className="font-medium text-(--ink) hover:underline"
                  >
                    {a.legal_name}
                  </ScopedLink>
                  {a.trade_name && (
                    <span className="block text-xs text-(--ink-muted)">
                      {a.trade_name}
                    </span>
                  )}
                </TD>
                <TD className="text-xs text-(--ink-muted)">
                  {type?.name ?? "—"}
                </TD>
                <TD className="space-x-1 whitespace-nowrap">
                  {a.is_customer && <Badge>{tr("Cliente")}</Badge>}
                  {a.is_supplier && <Badge tone="neutral">{tr("Proveedor")}</Badge>}
                  {a.is_specifier && <Badge tone="info">{tr("Especificador")}</Badge>}
                  {!a.is_active && <Badge tone="warning">{tr("Archivada")}</Badge>}
                </TD>
                <TD className="font-mono text-xs">{a.rfc ?? "—"}</TD>
                <TD className="text-xs text-(--ink-muted)">
                  {owner?.full_name || owner?.email || "—"}
                </TD>
              </TR>
            );
          })}
          {accounts?.length === 0 && (
            <EmptyRow colSpan={6}>
              {term
                ? tr("No se encontraron cuentas para esa búsqueda.")
                : tr("Aún no hay cuentas registradas.")}
            </EmptyRow>
          )}
        </tbody>
      </Table>
    </div>
  );
}
