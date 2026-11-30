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

export const metadata = { title: "Cuentas" };
const PAGE_SIZE = 50;

export default async function CuentasPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const { q = "" } = await searchParams;
  const user = await getCurrentUser();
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
    const safe = term.replace(/[%_,()]/g, " ");
    query = query.or(
      `legal_name.ilike.%${safe}%,trade_name.ilike.%${safe}%,rfc.ilike.%${safe}%,code.ilike.%${safe}%`,
    );
  }

  const { data: accounts, error } = await query;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Cuentas y Contactos"
        description="Gestión unificada de clientes, proveedores y despachos especificadores multimoneda."
        actions={
          user.permissions.has("crm.accounts.create") && (
            <ScopedLink href="/crm/cuentas/nueva" className={buttonClasses({})}>+ Nueva cuenta</ScopedLink>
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
              placeholder="Buscar por razón social, nombre comercial o RFC..."
              aria-label="Buscar cuentas"
            />
          </div>
          <Button type="submit" variant="secondary" size="sm">
            Filtrar
          </Button>
        </form>
      </Card>

      {error && (
        <Alert tone="danger">
          No se pudieron cargar las cuentas: {error.message}
        </Alert>
      )}

      {/* Tabla Flotante Redondeada */}
      <Table>
        <THead>
          <tr>
            <TH>Código</TH>
            <TH>Cuenta</TH>
            <TH>Tipo</TH>
            <TH>Rol</TH>
            <TH>RFC</TH>
            <TH>Responsable</TH>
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
                <TD className="font-mono text-xs text-(--ink-muted)">
                  {a.code}
                </TD>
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
                  {a.is_customer && <Badge>Cliente</Badge>}
                  {a.is_supplier && <Badge tone="neutral">Proveedor</Badge>}
                  {a.is_specifier && <Badge tone="info">Especificador</Badge>}
                  {!a.is_active && <Badge tone="danger">Inactiva</Badge>}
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
                ? "No se encontraron cuentas para esa búsqueda."
                : "Aún no hay cuentas registradas."}
            </EmptyRow>
          )}
        </tbody>
      </Table>
    </div>
  );
}
