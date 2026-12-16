import { notFound } from "next/navigation";
import {
  Alert,
  Notice,
  NoticeStack,
  Badge,
  Button,
  Card,
  Checkbox,
  DataList,
  EmptyRow,
  Field,
  Input,
  MayaLogo,
  PageHeader,
  Panel,
  PanelHeader,
  SearchInput,
  Select,
  Table,
  TD,
  TH,
  THead,
  TR,
} from "@/components/ui";

import { ComponentsShowcase } from "./components-showcase";
import { BaseShowcase } from "./base-showcase";

export const metadata = { title: "Guía visual" };

const colors = [
  ["canvas", "bg-canvas", "Fondo general de la app"],
  ["surface", "bg-surface", "Tarjetas, tablas, formularios"],
  ["surface-subtle", "bg-surface-subtle", "Bloques secundarios, píldoras"],
  ["surface-inverse", "bg-surface-inverse", "Botón primario, énfasis"],
  ["warm-gray-1", "bg-(--maya-warm-gray-1)", "Pantone Warm Gray 1 C"],
  ["cool-gray-1", "bg-(--maya-cool-gray-1)", "Pantone Cool Gray 1 C"],
] as const;

const status = [
  ["ok", "bg-ok"],
  ["warning", "bg-warning"],
  ["danger", "bg-danger"],
  ["info", "bg-info"],
] as const;

export default function EstilosPage() {
  if (process.env.NODE_ENV === "production") notFound();

  return (
    <main className="mx-auto max-w-7xl space-y-8 bg-canvas p-4 sm:p-8">
      <PageHeader
        eyebrow="MAYA"
        title="Guía visual"
        description="Tokens y componentes de src/components/ui. Un cambio aquí se refleja en toda la app."
      />

      <Card className="space-y-4">
        <h2 className="text-base font-medium text-ink">Logotipo</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-nested bg-surface-subtle p-10">
            <MayaLogo className="w-36" />
          </div>
          <div className="surface-inverse rounded-nested p-10">
            <MayaLogo tone="light" className="w-36" />
          </div>
        </div>
      </Card>

      <Card className="space-y-4">
        <h2 className="text-base font-medium text-ink">Color</h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {colors.map(([name, cls, desc]) => (
            <div
              key={name}
              className="overflow-hidden rounded-nested border border-card-border"
            >
              <div className={`h-16 ${cls}`} />
              <div className="p-3">
                <p className="text-xs font-medium text-ink">{name}</p>
                <p className="text-xs text-ink-muted">{desc}</p>
              </div>
            </div>
          ))}
        </div>
        <div className="flex flex-wrap gap-4">
          {status.map(([name, cls]) => (
            <span
              key={name}
              className="inline-flex items-center gap-2 text-xs text-ink-muted"
            >
              <span className={`size-3 rounded-pill ${cls}`} />
              {name}
            </span>
          ))}
        </div>
      </Card>

      <Card className="space-y-3">
        <h2 className="text-base font-medium text-ink">Tipografía Graphik · 6 tamaños</h2>
        <p className="text-xs text-ink-muted">No se usan tamaños sueltos (text-[11px]…): ESLint los rechaza. Los impresos sí usan px.</p>
        <p className="text-3xl font-medium tracking-tight">Título de página y cifras — 28 · text-3xl / text-2xl</p>
        <p className="text-xl font-medium">Título de sección — 20 · text-xl</p>
        <p className="text-base font-medium">Título de tarjeta — 16 · text-base</p>
        <p className="text-sm">Texto y formularios — 14 · text-sm</p>
        <p className="text-table">Celdas de tabla — 13 · text-table</p>
        <p className="text-xs text-ink-muted">Rótulos y ayudas — 12 · text-xs</p>
        <p className="type-data text-ink-muted">
          Dato del manual — Stone Imports • info@gpomaya.com
        </p>
      </Card>

      <Card className="space-y-4">
        <h2 className="text-base font-medium text-ink">Botones y estados</h2>
        <div className="flex flex-wrap items-center gap-2">
          <Button>Primario</Button>
          <Button variant="secondary">Secundario</Button>
          <Button variant="pill">Píldora</Button>
          <Button variant="activePill">Píldora activa</Button>
          <Button variant="ghost">Discreto</Button>
          <Button variant="danger">Cancelar pedido</Button>
          <Button disabled>Deshabilitado</Button>
          <Button size="sm">Pequeño</Button>
        </div>

        <div className="flex flex-wrap gap-2">
          <Badge>Cliente</Badge>
          <Badge tone="ok">Disponible</Badge>
          <Badge tone="warning">Apartada</Badge>
          <Badge tone="danger">Bloqueado</Badge>
          <Badge tone="info">En tránsito</Badge>
          <Badge tone="inverse">Vendida</Badge>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          <Alert tone="ok">Cambios guardados.</Alert>
          <Alert tone="warning">El apartado vence mañana.</Alert>
          <Alert tone="danger">Sin permiso para cambiar el crédito.</Alert>
          <Alert tone="info">
            La cotización usa el tipo de cambio del día.
          </Alert>
        </div>

        <div className="space-y-2">
          <p className="text-xs font-medium text-ink-muted">Aviso (Notice): ícono, título, explicación y acción. Varios avisos van en NoticeStack (por gravedad; más de dos se agrupan).</p>
          <NoticeStack>
            <Notice tone="danger" title="Crédito retenido">El cliente tiene el crédito bloqueado. Revisa con Cobranza antes de surtir.</Notice>
            <Notice tone="warning" title="Falta el anticipo para confirmar" progress={{ value: 0, max: 100, label: "$0 de $14,500.00" }} action={<Button size="sm">Registrar anticipo</Button>}>
              Al cobrar el 70% el pedido se confirma y el deal pasa a Ganada.
            </Notice>
            <Notice tone="info" title="Otra persona actualizó este pedido" >Ya ves la versión más reciente (en pantallas reales se puede cerrar).</Notice>
            <Notice tone="ok" title="Pedido confirmado">Anticipo cubierto. El deal está en Ganada.</Notice>
          </NoticeStack>
        </div>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel>
          <PanelHeader title="Formulario" />
          <div className="space-y-4 p-6">
            <SearchInput placeholder="Buscar cuenta, RFC o código" />
            <Field label="Razón social" htmlFor="demo-name">
              <Input
                id="demo-name"
                placeholder="Desarrolladora del Bajío SA de CV"
              />
            </Field>
            <Field
              label="RFC"
              htmlFor="demo-rfc"
              error="RFC con formato inválido"
            >
              <Input id="demo-rfc" defaultValue="ABC-12" aria-invalid />
            </Field>
            <Field
              label="Moneda"
              htmlFor="demo-cur"
              hint="Se puede cotizar en otra moneda."
            >
              <Select id="demo-cur">
                <option>MXN</option>
                <option>USD</option>
              </Select>
            </Field>
            <Checkbox label="Especificador" defaultChecked />
          </div>
        </Panel>

        <Panel>
          <PanelHeader
            title="Ficha"
            actions={<Badge tone="ok">Activa</Badge>}
          />
          <DataList
            className="p-6"
            items={[
              ["Código", "CTA-000123"],
              ["Tipo", "Despacho de arquitectura"],
              ["RFC", "ABC010101AB1"],
              ["Moneda", "USD"],
            ]}
          />
        </Panel>
      </div>

      <Table>
        <THead>
          <tr>
            <TH>Serie</TH>
            <TH>Material</TH>
            <TH className="text-right">m²</TH>
            <TH>Estado</TH>
          </tr>
        </THead>
        <tbody>
          <TR>
            <TD className="tabular">PL-00412</TD>
            <TD>Caliza de ejemplo, apomazado 2 cm</TD>
            <TD className="tabular text-right">5.82</TD>
            <TD>
              <Badge tone="ok">Disponible</Badge>
            </TD>
          </TR>
          <TR>
            <TD className="tabular">PL-00413</TD>
            <TD>Caliza de ejemplo, apomazado 2 cm</TD>
            <TD className="tabular text-right">5.79</TD>
            <TD>
              <Badge tone="warning">Apartada</Badge>
            </TD>
          </TR>
          <EmptyRow colSpan={4}>Fila vacía de ejemplo.</EmptyRow>
        </tbody>
      </Table>
      <BaseShowcase />

      <ComponentsShowcase />
    </main>
  );
}
