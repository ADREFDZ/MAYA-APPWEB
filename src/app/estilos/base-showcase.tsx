"use client";

import { useState } from "react";
import {
  ActionList,
  Badge,
  Button,
  ColumnChart,
  ListRow,
  MenuItem,
  MenuSeparator,
  Meter,
  MoreMenu,
  Timeline,
  Totals,
  SectionCard,
  DataTable,
  Drawer,
  EmptyState,
  Field,
  Input,
  FilterSelect,
  LineField,
  MoneyInput,
  PagerFooter,
  NUM_INPUT,
  Kpi,
  KpiRow,
  PageHeader,
  SaveBar,
  SlabStrip,
  Thumb,
  type DataColumn,
} from "@/components/ui";

/* Componentes base del rediseño (ADR-084). Datos inventados: solo para ver cómo se comportan. */

const STEPS = ["Cotizado", "Anticipo", "Placas", "Hoja firmada", "Entregado", "Facturado"];
type Row = { id: string; folio: string; obra: string; cliente: string; paso: number; total: string; estado: string; tone: "warning" | "info" | "ok" };
const ROWS: Row[] = [
  { id: "1", folio: "PED-EJEMPLO-1", obra: "Torre B", cliente: "Constructora de ejemplo", paso: 1, total: "$412,300", estado: "Esperando anticipo", tone: "warning" },
  { id: "2", folio: "PED-EJEMPLO-2", obra: "Casa Lomas", cliente: "Estudio de ejemplo", paso: 3, total: "$96,800", estado: "Placas apartadas", tone: "info" },
  { id: "3", folio: "PED-EJEMPLO-3", obra: "Cocina", cliente: "Particular de ejemplo", paso: 5, total: "$58,200", estado: "Entregado", tone: "ok" },
];
const COLS: DataColumn<Row>[] = [
  { key: "folio", header: "Pedido", card: "title", cell: (r) => <span><span className="block font-medium">{r.folio}</span><span className="block text-xs text-(--ink-muted)">{r.obra}</span></span> },
  { key: "cliente", header: "Cliente", card: "sub", cell: (r) => r.cliente },
  { key: "avance", header: "Avance", className: "w-44", card: "meta", cell: (r) => <SlabStrip steps={STEPS} current={r.paso} mini className="w-36" /> },
  { key: "total", header: "Total", align: "right", card: "amount", cell: (r) => r.total },
  { key: "estado", header: "Estado", card: "status", cell: (r) => <Badge tone={r.tone}>{r.estado}</Badge> },
];

function Block({ n, title, note, children }: { n: number; title: string; note: string; children: React.ReactNode }) {
  return (
    <section className="space-y-4 rounded-(--radius-card) border border-(--border-card) bg-white p-5 shadow-(--shadow-card) sm:p-6">
      <div className="flex gap-3">
        <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-(--maya-neutral-black) text-xs font-medium text-white">{n}</span>
        <div>
          <h3 className="text-base font-medium text-(--ink)">{title}</h3>
          <p className="text-table text-(--ink-muted)">{note}</p>
        </div>
      </div>
      {children}
    </section>
  );
}

export function BaseShowcase() {
  const [dirty, setDirty] = useState(0);
  const [saving, setSaving] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [cat, setCat] = useState("");
  const [mxn, setMxn] = useState<number | null>(2450);
  const [usd, setUsd] = useState<number | null>(null);
  const [okKey, setOkKey] = useState("");
  return (
    <div className="space-y-5">
      <h2 className="text-xl font-medium text-(--ink)">Componentes base (rediseño, ADR-084)</h2>

      <Block n={1} title="Encabezado de página" note="Título, cuántos hay, una línea de ayuda y las acciones; en documentos, estado junto al folio y «← Volver» arriba (back): regresa a donde venía la persona o, si llegó directo, a la lista.">
        <div className="space-y-6 rounded-[14px] bg-(--surface-canvas) p-5">
          <PageHeader title="Pedidos" count={12} lead="Se crean al aceptar una cotización." actions={<><Button variant="secondary">Exportar</Button><Button>Ir a cotizaciones</Button></>} />
          <PageHeader back={{ href: "/erp/sales/pedidos", label: "Pedidos de venta" }} eyebrow="Pedido · 14 dic 2026" title="PED-EJEMPLO-1" status={<Badge tone="warning">Esperando anticipo</Badge>} lead="Constructora de ejemplo · Obra Torre B" actions={<Button>Registrar anticipo</Button>} />
        </div>
      </Block>

      <Block n={2} title="Franja de avance «la placa»" note="SlabStrip: completa en el documento, mini en listas y tarjetas.">
        <SlabStrip steps={STEPS} current={3} />
        <div className="flex flex-wrap items-center gap-6">
          <SlabStrip steps={STEPS} current={1} mini className="w-40" />
          <SlabStrip steps={STEPS} current={4} mini className="w-40" />
          <SlabStrip steps={STEPS} current={6} mini className="w-40" />
        </div>
      </Block>

      <Block n={3} title="Tabla que en celular es tarjetas" note="DataTable: en escritorio tabla; en celular cada columna toma su lugar en la tarjeta (título, importe, estado).">
        <DataTable rows={ROWS} columns={COLS} rowKey={(r) => r.id} thumb={() => null} onRowClick={() => setDrawer(true)} footer="3 de 12 · ordenado por fecha" />
      </Block>

      <Block n={4} title="Estados vacíos" note="Qué es, por qué está vacío y qué hacer.">
        <div className="grid gap-3 md:grid-cols-3">
          <div className="rounded-[14px] border border-(--border-card)"><EmptyState title="Aún no hay pedidos" description="Se crean al aceptar una cotización." action={<Button variant="secondary" size="sm">Ir a cotizaciones</Button>} /></div>
          <div className="rounded-[14px] border border-(--border-card)"><EmptyState variant="search" title="Nada coincide con «torre c»" description="Revisa la palabra o quita el filtro «Míos»." action={<Button variant="secondary" size="sm">Quitar filtros</Button>} /></div>
          <div className="rounded-[14px] border border-(--border-card)"><EmptyState variant="locked" title="No tienes acceso a Compras" description="Pídelo a quien administra los roles." /></div>
        </div>
      </Block>

      <Block n={5} title="Indicadores" note="Kpi: etiqueta, cifra y contexto; ámbar si pide atención; esqueleto mientras carga.">
        <KpiRow>
          <Kpi label="Por cobrar" value="$1,284,500" context="18 pedidos con saldo" />
          <Kpi label="Esperando anticipo" value="6" context="3 llevan más de 7 días" attention />
          <Kpi label="En tránsito" value="2" context="ETA 12 y 20 ene" />
          <Kpi label="Vendido este mes" value="" loading />
        </KpiRow>
      </Block>

      <Block n={6} title="Miniatura del material" note="Thumb: foto del material; sin foto, ícono de placa.">
        <div className="flex items-center gap-4"><Thumb size={56} /><Thumb size={40} /><Thumb size={32} /></div>
      </Block>

      <Block n={7} title="Barra de guardar" note="SaveBar: aparece solo con cambios; salir con cambios pregunta antes.">
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => setDirty((d) => d + 1)}>Hacer un cambio</Button>
        </div>
        <SaveBar changes={dirty} saving={saving} onDiscard={() => setDirty(0)} onSave={() => { setSaving(true); setTimeout(() => { setSaving(false); setDirty(0); }, 700); }} />
      </Block>

      <Block n={9} title="Secciones del Inicio" note="SectionCard con ActionList («Tu día»), Meter (barras que crecen), ColumnChart (dos series) y ListRow.">
        <div className="grid gap-4 lg:grid-cols-2">
          <SectionCard title="Tu día" sub="Lo más urgente primero" href="/estilos" linkLabel="Ver todo">
            <ActionList
              empty="Al día."
              items={[
                { key: "1", icon: "leads", tone: "danger", title: "Lead de ejemplo", sub: "Seguimiento vencido hace 3 días", href: "/estilos", action: "Abrir" },
                { key: "2", icon: "document", tone: "info", title: "Cotizar «Obra de ejemplo»", sub: "Solicitada hace 2 días", href: "/estilos", action: "Cotizar" },
              ]}
            />
          </SectionCard>
          <SectionCard title="Meta del mes" sub="Día 16 de 31">
            <Meter label="Vendido" value="$186,400 / $500,000" pct={37} />
            <Meter label="Cotizaciones enviadas" value="7 / 12" pct={58} tone="info" delay={80} />
            <Meter label="Leads atendidos" value="18 / 20" pct={90} tone="ok" delay={160} />
          </SectionCard>
          <SectionCard title="Ventas y cobranza" sub="Por semana">
            <ColumnChart weeks={[{ label: "Sem 1", a: 60, b: 40 }, { label: "Sem 2", a: 85, b: 62 }, { label: "Sem 3", a: 40, b: 30 }]} labels={["Vendido", "Cobrado"]} format={(n) => `$${n}k`} />
          </SectionCard>
          <SectionCard title="Pedidos" sub="Renglones simples">
            <ul className="divide-y divide-(--border-card)">
              <ListRow href="/estilos" title="PED-EJEMPLO-1" sub="Torre B" right={<Badge tone="warning">Esperando anticipo</Badge>} />
              <ListRow href="/estilos" title="PED-EJEMPLO-2" sub="Casa Lomas" right={<Badge tone="ok">Confirmado</Badge>} />
            </ul>
          </SectionCard>
        </div>
      </Block>

      <Block n={8} title="Panel lateral" note="Drawer trae margen y pie por defecto (flush para quitarlo).">
        <Button variant="secondary" onClick={() => setDrawer(true)}>Abrir panel</Button>
        <Drawer open={drawer} onClose={() => setDrawer(false)} title="Nuevo proveedor" width="max-w-md" footer={<div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => setDrawer(false)}>Cancelar</Button><Button onClick={() => setDrawer(false)}>Guardar</Button></div>}>
          <div className="space-y-4">
            <Field label="Nombre" htmlFor="bs-name"><Input id="bs-name" defaultValue="Proveedor de ejemplo" /></Field>
            <Field label="País" htmlFor="bs-pais"><Input id="bs-pais" defaultValue="Italia" /></Field>
          </div>
        </Drawer>
      </Block>

      <Block n={10} title="Encabezado de documento" note="PageHeader con Imprimir, MoreMenu («⋯» con lo que se usa de vez en cuando) y un solo botón negro: el próximo paso.">
        <PageHeader
          title="Pedido 1543"
          status={<Badge tone="ok">Confirmado</Badge>}
          lead="Casa Ejemplo · Cliente Ejemplo Arquitectura"
          actions={
            <>
              <MoreMenu label="Más acciones">
                {() => (
                  <>
                    <MenuItem onClick={() => undefined}>Nueva hoja de surtido</MenuItem>
                    <MenuSeparator />
                    <MenuItem tone="danger" onClick={() => undefined}>Cancelar pedido</MenuItem>
                  </>
                )}
              </MoreMenu>
              <Button>Enviar hoja de selección</Button>
            </>
          }
        />
      </Block>

      <Block n={11} title="Totales" note="Totals: subtotal, IVA, total, cobrado y saldo con la barra de lo cobrado. Igual en pedido, cotización y remisión.">
        <div className="max-w-sm">
          <Totals
            rows={[
              { key: "s", label: "Subtotal", value: "$ 88,548.00" },
              { key: "i", label: "IVA", value: "$ 14,167.68" },
              { key: "t", label: "Total MXN", value: "$ 102,715.68", kind: "total" },
              { key: "c", label: "Cobrado · 70%", value: "$ 71,900.98", kind: "ok" },
              { key: "b", label: "Saldo", value: "$ 30,814.70" },
            ]}
            meter={{ pct: 70, label: "Cobrado", hint: "El saldo de cada entrega se cobra antes de cargar." }}
          />
        </div>
      </Block>

      <Block n={12} title="Actividad" note="Timeline: lo que pasó con un documento, lo más reciente arriba; muestra los primeros y «Ver todo».">
        <div className="max-w-sm">
          <Timeline
            moreLabel="Ver todo (4)"
            lessLabel="Ver menos"
            limit={3}
            items={[
              { key: "a", icon: "finance", tone: "ok", title: "Anticipo 2041 · $71,900.98", sub: "Transferencia · SPEI 4471", when: "18 dic" },
              { key: "b", icon: "document", tone: "ok", title: "Hoja de selección 88 firmada", sub: "Firmó Cliente de ejemplo", when: "17 dic 17:05" },
              { key: "c", icon: "user", tone: "warning", title: "Pidió entrega por la mañana", sub: "Vendedor de ejemplo", when: "17 dic 12:40" },
              { key: "d", icon: "document", title: "Pedido creado desde la cotización 1822-1", sub: "Vendedor de ejemplo", when: "17 dic 12:20" },
            ]}
          />
        </div>
      </Block>

      <Block n={13} title="Renglón de documento" note="LineField + NUM_INPUT: en tarjeta angosta cada campo lleva su etiqueta; en ancha (@container, @3xl) la columna ya lo dice. Números sin flechas.">
        <div className="@container max-w-md rounded-(--radius-card) border border-(--border-card) bg-white p-4">
          <div className="grid grid-cols-3 gap-2">
            <LineField label="Cantidad"><Input type="number" defaultValue="12.5" className={NUM_INPUT} /></LineField>
            <LineField label="Unidad"><Input defaultValue="m²" className="h-9" /></LineField>
            <LineField label="Precio"><Input type="number" defaultValue="1450" className={NUM_INPUT} /></LineField>
          </div>
        </div>
      </Block>
      <Block n={14} title="Filtro en píldora" note="FilterSelect: opciones con su conteo (buscador si son muchas); elegido se pone negro y dice el valor. «Quitar filtro» lo limpia.">
        <div className="flex flex-wrap gap-2">
          <FilterSelect label="Categoría" value={cat} onChange={setCat} options={[{ value: "Piedra natural", label: "Piedra natural", count: 245 }, { value: "Cuarzo", label: "Cuarzo", count: 15 }, { value: "Accesorios", label: "Accesorios", count: 8 }]} />
          <FilterSelect label="Origen" value="" onChange={() => {}} options={[{ value: "Italia", label: "Italia", count: 40 }, { value: "Brasil", label: "Brasil", count: 22 }]} />
        </div>
      </Block>
      <Block n={15} title="Importe en su lugar" note="MoneyInput: moneda antes y unidad después; al enfocarlo queda el número limpio. Guarda al salir o con Enter, Esc deshace; palomita al guardar. En tabla, DataTable con card «foot» los pone al pie de la tarjeta en celular; MoreMenu quiet para el «⋯» de cada renglón.">
        <div className="flex max-w-md flex-wrap items-center gap-2">
          <span className="w-44"><MoneyInput value={mxn} unit="m²" label="Precio MXN de ejemplo" placeholder="Sin precio" saved={okKey === "mxn"} onCommit={(n) => { setMxn(n); setOkKey("mxn"); }} /></span>
          <span className="w-44"><MoneyInput value={usd} currency="USD" unit="m²" label="Precio USD de ejemplo" placeholder="Sin precio" saved={okKey === "usd"} onCommit={(n) => { setUsd(n); setOkKey("usd"); }} /></span>
          <MoreMenu quiet label="Acciones del renglón">{(close) => <><MenuItem onClick={close}>Editar</MenuItem><MenuItem onClick={close}>Quitar precio</MenuItem></>}</MoreMenu>
        </div>
      </Block>
      <Block n={16} title="Pie de lista con páginas" note="usePager + PagerFooter: 50 por página; cambiar de búsqueda, filtro o pestaña regresa a la primera; Anterior / Siguiente suben al inicio de la lista. A la derecha cabe un resumen (p. ej. sumas por moneda).">
        <div className="text-xs text-(--ink-muted)"><PagerFooter current={1} pages={5} size={50} total={248} goPage={() => {}}><span>Total $ 1,112,546</span></PagerFooter></div>
      </Block>
    </div>
  );
}
