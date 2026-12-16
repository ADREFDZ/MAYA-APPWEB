"use client";

import { useState } from "react";
import {
  AnimatedNumber,
  Avatar,
  AvatarGroup,
  Button,
  Combobox,
  ContextMenu,
  Dialog,
  Drawer,
  EmptyState,
  HoldButton,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  MetricCard,
  MultiSelect,
  Popover,
  SearchField,
  SegmentBar,
  SelectionBar,
  StatFilter,
  SegmentedControl,
  Skeleton,
  SkeletonRows,
  Switch,
  ToastProvider,
  Tooltip,
  useToast,
  useConfirm,
  ConfirmProvider,
  SignaturePad,
} from "@/components/ui";

const CITIES = ["Mérida", "Cancún", "Monterrey", "CDMX", "Guadalajara", "Querétaro", "Puebla", "Tulum", "Playa del Carmen"].map((c) => ({ value: c, label: c }));
const LINES = [
  { value: "piedra", label: "Piedra natural" },
  { value: "porcelanato", label: "Porcelanato" },
  { value: "mobiliario", label: "Mobiliario" },
  { value: "proyectos", label: "Proyectos" },
];

function Demo({ title, note, children }: { title: string; note: string; children: React.ReactNode }) {
  return (
    <div className="rounded-(--radius-card) border border-(--border-card) bg-white p-5 shadow-(--shadow-card)">
      <p className="text-sm font-medium text-(--ink)">{title}</p>
      <p className="mt-0.5 text-xs text-(--ink-muted)">{note}</p>
      <div className="mt-4 flex flex-wrap items-center gap-3">{children}</div>
    </div>
  );
}

function Inner() {
  const toast = useToast();
  const confirm = useConfirm();
  const [dialog, setDialog] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [tab, setTab] = useState<"todas" | "sin_leer" | "asignadas">("todas");
  const [view, setView] = useState<"table" | "kanban">("table");
  const [on, setOn] = useState(true);
  const [q, setQ] = useState("");
  const [city, setCity] = useState<string | null>(null);
  const [lines, setLines] = useState<string[]>(["piedra"]);
  const [value, setValue] = useState(1_284_500);
  const [stat, setStat] = useState<string | null>(null);
  const [picked, setPicked] = useState(2);

  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-lg font-medium text-(--ink)">Componentes interactivos</h2>
        <p className="text-sm text-(--ink-muted)">Propios de MAYA, sin dependencias. Animaciones con resorte en src/lib/motion.ts; respetan «reducir movimiento».</p>
      </div>

      <Demo title="StatFilter · SegmentBar · SelectionBar" note="Cifras que también filtran (tócalas), barra partida por estado y barra de acciones de lo seleccionado (Inventario, UX-1). Cifras de ejemplo.">
        <div className="grid w-full grid-cols-2 gap-3 lg:grid-cols-4">
          <StatFilter tone="ok" label="Disponibles" value={24} hint="118.5 m²" active={stat === "d"} onClick={() => setStat(stat === "d" ? null : "d")} />
          <StatFilter tone="warning" label="Apartadas" value={3} hint="1 tuya" active={stat === "a"} onClick={() => setStat(stat === "a" ? null : "a")} />
          <StatFilter tone="info" label="En pedido" value={5} hint="2 vencen pronto" active={stat === "p"} onClick={() => setStat(stat === "p" ? null : "p")} />
          <StatFilter tone="neutral" label="En tránsito" value={0} hint="Nada en camino" active={stat === "t"} onClick={() => setStat(stat === "t" ? null : "t")} />
        </div>
        <SegmentBar className="max-w-md" segments={[{ value: 6, tone: "ok", label: "disponibles" }, { value: 2, tone: "warning", label: "apartadas" }, { value: 1, tone: "info", label: "en pedido" }]} />
        {picked > 0 ? (
          <SelectionBar className="w-full" summary={`${picked} placas · 13.00 m²`} onClear={() => setPicked(0)}>
            <button type="button" className="h-8 rounded-full border border-white/40 px-4 text-xs font-medium text-white hover:bg-white/10">Apartar</button>
            <button type="button" className="h-8 rounded-full bg-white px-4 text-xs font-medium text-(--maya-neutral-black)">Agregar a cotización</button>
          </SelectionBar>
        ) : (
          <Button size="sm" variant="secondary" onClick={() => setPicked(2)}>Elegir 2 placas</Button>
        )}
      </Demo>
      <div className="grid gap-4 lg:grid-cols-2">
        <Demo title="Avisos (Toast)" note="Pila abajo a la derecha. Pasa el mouse para abrirla en abanico; desliza a la derecha para descartar.">
          <Button size="sm" onClick={() => toast.ok("Se guardó el lead.")}>Éxito</Button>
          <Button size="sm" variant="secondary" onClick={() => toast.error("No se pudo guardar.", { detail: "Revisa tu conexión." })}>Error</Button>
          <Button size="sm" variant="secondary" onClick={() => toast.info("Lead movido a «Calificado».", { action: { label: "Deshacer", onClick: () => toast.ok("Se deshizo.") } })}>Con acción</Button>
          <Button size="sm" variant="ghost" onClick={() => void toast.promise(new Promise((r) => setTimeout(r, 1500)), { loading: "Guardando…", success: "Guardado", error: "Falló" }).catch(() => {})}>
            Promesa
          </Button>
        </Demo>

        <Demo title="Diálogo y paneles" note="Fondo con desenfoque, foco atrapado, Esc cierra. El panel se cierra arrastrando la cabecera.">
          <Button size="sm" onClick={() => setDialog(true)}>Abrir diálogo</Button>
          <Button size="sm" variant="secondary" onClick={() => setDrawer(true)}>Panel lateral</Button>
          <Button size="sm" variant="secondary" onClick={() => setSheet(true)}>Hoja inferior</Button>
        </Demo>

        <Demo title="Confirmación" note="Reemplaza el aviso del navegador: const ok = await useConfirm()({ title, body, confirmLabel, tone }).">
          <Button
            variant="danger"
            onClick={async () => {
              const ok = await confirm({ title: "¿Eliminar «Ubicación»?", body: "La columna se va a la papelera por 30 días.", confirmLabel: "Eliminar", tone: "danger" });
              toast.show(ok ? "Eliminada" : "Cancelado");
            }}
          >
            Eliminar columna
          </Button>
        </Demo>
        <Demo title="Control segmentado" note="Una sola píldora que se desliza con resorte. Flechas ← → también funcionan.">
          <SegmentedControl label="Filtro" value={tab} onChange={setTab} options={[{ value: "todas", label: "Todas" }, { value: "sin_leer", label: "Sin leer", count: 3 }, { value: "asignadas", label: "Asignadas a mí" }]} />
          <SegmentedControl label="Vista" variant="solid" size="sm" value={view} onChange={setView} options={[{ value: "table", label: "Tabla" }, { value: "kanban", label: "Tablero" }]} />
        </Demo>

        <Demo title="Menús" note="Resaltado que se desliza entre opciones, entrada escalonada. Clic derecho sobre la tarjeta para el menú contextual.">
          <Popover label="Opciones" trigger={() => <span className="rounded-full border border-(--border-card) px-4 py-1.5 text-xs font-medium">Opciones ▾</span>}>
            {() => (
              <>
                <MenuLabel>Registro</MenuLabel>
                <MenuItem onClick={() => toast.info("Abrir detalle")} hint="↵">Abrir detalle</MenuItem>
                <MenuItem onClick={() => toast.info("Convertir")}>Convertir en Deal</MenuItem>
                <MenuSeparator />
                <MenuItem tone="danger" onClick={() => toast.error("Eliminado")}>Eliminar</MenuItem>
              </>
            )}
          </Popover>
          <ContextMenu menu={() => (<><MenuItem onClick={() => toast.info("Copiado")}>Copiar código</MenuItem><MenuItem onClick={() => toast.info("Duplicado")}>Duplicar</MenuItem></>)}>
            <div className="rounded-xl border border-dashed border-(--border-card) px-4 py-3 text-xs text-(--ink-muted)">Clic derecho aquí</div>
          </ContextMenu>
        </Demo>

        <Demo title="Selección" note="Lista con búsqueda (sin acentos) y selección múltiple con chips y «+N».">
          <Combobox className="w-48" label="Ciudad" placeholder="Ciudad…" value={city} onChange={setCity} options={CITIES} allowClear />
          <MultiSelect className="w-56" label="Líneas" values={lines} onChange={setLines} options={LINES} />
        </Demo>

        <Demo title="Controles" note="Interruptor con perilla elástica, buscador con limpiar, botón de mantener presionado y etiquetas.">
          <Switch checked={on} onChange={setOn} label={on ? "Activa" : "Inactiva"} />
          <SearchField className="w-56" value={q} onChange={setQ} label="Buscar" />
          <HoldButton onConfirm={() => toast.ok("Confirmado")}>Mantén para eliminar</HoldButton>
          <Tooltip content="Sin seguimiento hace 5 días">
            <span tabIndex={0} className="size-2.5 rounded-full bg-danger" />
          </Tooltip>
        </Demo>

        <Demo title="Firma" note="Firma con el dedo, pluma o mouse; entrega un PNG. Se usa en la hoja de selección (firma del cliente).">
          <SignaturePad className="w-full" onChange={() => {}} label="Firme aquí" />
        </Demo>
        <Demo title="Cifras" note="Odómetro: cada dígito rueda en la dirección del cambio.">
          <MetricCard className="w-full sm:w-64" label="Pipeline (sin IVA)" value={value} format="money" change={12} context="vs. mes anterior" />
          <div className="flex flex-col gap-2">
            <span className="text-2xl font-medium text-(--ink)"><AnimatedNumber value={value / 10_000} decimals={1} suffix=" k" /></span>
            <Button size="sm" variant="secondary" onClick={() => setValue((v) => Math.round(v * (0.7 + Math.random() * 0.6)))}>Cambiar cifra</Button>
          </div>
        </Demo>

        <Demo title="Personas, carga y vacíos" note="Avatares con tono estable por nombre; esqueleto en ola; estado vacío.">
          <Avatar name="Raquel Márquez" />
          <AvatarGroup names={["Raquel Márquez", "Luis Pérez", "Ana Gómez", "Jorge Díaz", "Sofía Ruiz", "Carlos Méndez"]} />
          <div className="w-full space-y-2">
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-4 w-1/2" delay={90} />
          </div>
          <EmptyState compact className="w-full rounded-xl border border-dashed border-(--border-card)" title="Sin registros" description="Mueve un registro a esta etapa." />
        </Demo>
      </div>

      <Dialog
        open={dialog}
        onClose={() => setDialog(false)}
        title="Convertir en Deal"
        description="El lead se queda en «Calificado» como historial."
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setDialog(false)}>Cancelar</Button>
            <Button size="sm" onClick={() => (setDialog(false), toast.ok("Deal creado"))}>Convertir</Button>
          </>
        }
      >
        <Combobox label="Línea de negocio" value={null} onChange={() => {}} options={LINES} />
      </Dialog>
      <Drawer flush open={drawer} onClose={() => setDrawer(false)} title="Detalle del lead">
        <SkeletonRows rows={8} columns={2} />
      </Drawer>
      <Drawer flush open={sheet} side="bottom" onClose={() => setSheet(false)} title="Acciones">
        <div className="space-y-2 p-6 text-sm text-(--ink-muted)">Arrastra la barra hacia abajo para cerrar.</div>
      </Drawer>
    </section>
  );
}

/** Vitrina de los componentes (solo en /estilos, página de desarrollo). */
export function ComponentsShowcase() {
  return (
    <ToastProvider>
      <ConfirmProvider>
      <Inner />
      </ConfirmProvider>
    </ToastProvider>
  );
}
