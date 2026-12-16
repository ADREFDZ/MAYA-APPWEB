# 14 — Sistema de diseño de MAYA Systems

**Estilo vigente (3 nov 2026, definido por Adrian):** "dashboard suave". Fondo crema, tarjetas blancas flotantes con esquinas redondeadas y sombra ligera, botones y etiquetas en píldora. Toma del design system "Maya Stone Imports" las tintas Pantone, Graphik y el estilo DATA; se separa a propósito del manual impreso en esquinas y sombras.

## 1. Capas

| Capa | Archivo | Qué contiene |
|---|---|---|
| Primitivas | `src/styles/tokens/primitives.css` | Tintas Pantone, crema de fondo (`canvas`), tonos suaves, textos y 4 colores de estado. |
| Semánticos | `src/styles/tokens/themes.css` | `surface-canvas`, `surface-card`, `surface-subtle`, `surface-inverse`, `ink`, `ink-muted`, `ink-on-inverse`, `border-card`, `control-border`. Clase de contexto `.surface-inverse` (bloques oscuros: el texto se ajusta solo). |
| Tipografía | `src/styles/tokens/typography.css` | Estilos con nombre del design system (`display`, `title`, `highlight`, `body`, `small`, `data`). |
| Espacio | `src/styles/tokens/layout.css` | `space-1…5`, ancho de contenedor, menú, alturas de control y fila. |
| Tailwind | `src/app/globals.css` | Colores de MAYA (los de Tailwind se eliminan), escala de texto estándar de Tailwind, **radios, sombras y pesos de fuente** (definidos solo aquí). |
| Componentes | `src/components/ui/` | `Card`, `Panel`, `PageHeader`, `Button` (primary, secondary, pill, activePill, ghost, danger), `Badge`, `Alert`, `Field`, `Input`, `SearchInput`, `Select`, `Checkbox`, `Table`, `MayaLogo`. |
| Guía viva | `/estilos` (solo desarrollo) | Todos los tokens y componentes. |

## 2. Utilidades

- **Fondos:** `bg-canvas`, `bg-surface`, `bg-surface-subtle`, `bg-surface-inverse`.
- **Texto:** `text-ink`, `text-ink-muted`, `text-ink-on-inverse`. (También funciona `text-(--ink)`; preferir la forma corta.)
- **Bordes:** `border-card-border`, `border-control`.
- **Radios:** `rounded-card` (20 px), `rounded-nested` (14 px), `rounded-control` (10 px), `rounded-pill`. `rounded-lg`/`xl` = control y `rounded-2xl`/`3xl` = tarjeta (ADR-081).
- **Sombras:** `shadow-sm`, `shadow-card`, `shadow-floating`.
- **Texto (escala cerrada, ADR-081):** `text-xs` 12 (rótulos, ayudas), `text-table` 13 (celdas), `text-sm` 14 (texto, formularios), `text-base`/`text-lg` 16 (títulos de tarjeta), `text-xl` 20 (secciones), `text-2xl`/`text-3xl` 28 (cifras y título de página). Nada de `text-[Npx]` en pantallas: ESLint lo rechaza; los impresos sí usan px. `tabular` para importes. Encabezados de tabla en minúsculas con peso 500.
- **Pesos:** `font-normal`, `font-medium`. `font-semibold` y `font-bold` se muestran como Medium (Graphik se carga en 300/400/500; así no hay negritas falsas).

## 3. Reglas

1. Nunca hex en componentes: solo tokens. Un color nuevo se agrega en `primitives.css` → `themes.css` → `globals.css`.
2. Estados (`ok`, `warning`, `danger`, `info`) solo para estados y siempre con texto.
3. Nada de cifras de ejemplo en pantallas reales: todo número sale de la base de datos; lo que aún no existe se muestra como "—" y "Próximamente".
4. Logotipo solo con `MayaLogo` (archivo oficial).
5. Accesibilidad: foco visible, etiqueta en cada campo (`Field`), contraste AA (texto secundario `#6B6964`, 4.9:1 sobre el fondo).

## 4. Cómo hacer cambios

- Suavizar o endurecer toda la app: radios y sombras en `globals.css` (`@theme`).
- Nuevo componente: `src/components/ui/` + export en `index.ts` + ejemplo en `/estilos`.
- Nuevo módulo en el menú (escritorio y móvil): `src/config/navigation.ts` (CRM, WhatsApp, Admin) o `src/config/sps-nav.ts` (ERP). El menú, las migas de pan y el buscador salen de `src/config/nav-model.ts` (ADR-082). Una pantalla de detalle pone su nombre en las migas con `<PageCrumb label="Pedido 1543" />`.
- Detección de dispositivo: `getDeviceType()` (servidor, `src/lib/device.ts`) o `useDevice()` (cliente, `src/lib/hooks/use-device.ts`). Para mostrar/ocultar por tamaño, preferir clases responsivas (`md:hidden`).

## 5. Graphik

La app usa Graphik (licencia de MAYA, confirmada el 3 nov 2026) desde `src/fonts/` y `src/app/fonts.ts`. El comprobante de licencia va en `docs/licencias/`, nunca en `public/`.

## Componentes base (ADR-084)

Usar siempre estos antes de armar algo a mano (ejemplos en `/estilos`):

- `PageHeader`: título, `count`, `lead` (ayuda visible), `status` (Badge junto al folio), `eyebrow` y `actions`. Sin «← Volver».
- `SlabStrip`: avance de cualquier proceso; `mini` en listas y tarjetas.
- `DataTable`: columnas con `card` (title, amount, sub, status, meta) para que en celular se vuelvan tarjetas.
- `EmptyState`: `variant` empty, search (ofrece quitar filtros) o locked (a quién pedir acceso).
- `Kpi` / `KpiRow`: etiqueta, cifra, contexto; `attention` en ámbar; `loading` con esqueleto.
- `Thumb`: foto del material o ícono de placa.
- `SaveBar`: barra de guardar que aparece solo con cambios y avisa al salir.
- `Drawer`: ya trae margen; `flush` solo si el contenido pone el suyo.
