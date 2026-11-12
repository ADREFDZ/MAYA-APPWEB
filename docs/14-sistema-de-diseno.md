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
- **Radios:** `rounded-card` (24 px), `rounded-nested` (16 px), `rounded-control` (12 px), `rounded-pill`.
- **Sombras:** `shadow-sm`, `shadow-card`, `shadow-floating`.
- **Texto:** `text-xs` (rótulos, ayudas), `text-sm` (tablas, formularios), `text-base` (títulos de tarjeta), `text-2xl` (cifras), `text-3xl` (título de página); `type-data` para el estilo DATA del manual; `tabular` para importes.
- **Pesos:** `font-normal`, `font-medium`. `font-semibold` y `font-bold` se muestran como Medium (Graphik se carga en 300/400/500; así no hay negritas falsas).

## 3. Reglas

1. Nunca hex en componentes: solo tokens. Un color nuevo se agrega en `primitives.css` → `themes.css` → `globals.css`.
2. Estados (`ok`, `warning`, `danger`, `info`) solo para estados y siempre con texto.
3. Nada de cifras de ejemplo en pantallas reales: todo número sale de la base de datos; lo que aún no existe se muestra como "—" y "Próximamente".
4. Logotipo solo con `MayaLogo` (archivo oficial).
5. Accesibilidad: foco visible, etiqueta en cada campo (`Field`), contraste AA.

## 4. Cómo hacer cambios

- Suavizar o endurecer toda la app: radios y sombras en `globals.css` (`@theme`).
- Nuevo componente: `src/components/ui/` + export en `index.ts` + ejemplo en `/estilos`.
- Nuevo módulo en el menú (escritorio y móvil): `src/config/navigation.ts` con `ready: true` y, si aplica, `mobileLabel`.
- Detección de dispositivo: `getDeviceType()` (servidor, `src/lib/device.ts`) o `useDevice()` (cliente, `src/lib/hooks/use-device.ts`). Para mostrar/ocultar por tamaño, preferir clases responsivas (`md:hidden`).

## 5. Graphik

La app usa Graphik (licencia de MAYA, confirmada el 3 nov 2026) desde `src/fonts/` y `src/app/fonts.ts`. El comprobante de licencia va en `docs/licencias/`, nunca en `public/`.
