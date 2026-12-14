import Link from "next/link";
import { redirect } from "next/navigation";
import { cn } from "@/components/ui";
import { Icon } from "@/components/layout/icons";
import { LiveRefresh } from "@/components/realtime/live-refresh";
import { PRODUCT_TYPE_LABEL, type ProductType } from "@/lib/erp/inventory";
import { getLocale } from "@/lib/i18n/server";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { getTrLoose } from "@/lib/i18n/server";
import { ERP_LABELS } from "@/lib/i18n/phrases/erp-labels";
import { getTr } from "@/lib/i18n/server";
import { ERP_LISTS } from "@/lib/i18n/phrases/erp-lists";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Resumen de productos") };
}

const READERS = ["erp.catalog.read", "erp.catalog.manage", "erp.inventory.read", "erp.inventory.manage"];
type P = { product_type: string; stock_kind: string; category: string | null; material: string | null; collection: string | null; sps_supplier_name: string | null };

/**
 * Resumen de productos (Products Master List / Product Home de SPS): cuántos productos hay por cómo se manejan,
 * tipo, categoría y material, grupo y proveedor. Cada número abre la lista de productos ya filtrada.
 * Productos = qué vendemos (una ficha por material/SKU). Inventario = las placas y piezas físicas de esos productos.
 */
export default async function ProductHome() {
  const tr = await getTr(ERP_LISTS);
  const tl = await getTrLoose(ERP_LABELS);
  const [user, locale] = await Promise.all([getCurrentUser(), getLocale()]);
  if (!READERS.some((p) => user.permissions.has(p))) redirect("/");
  const en = locale === "en";
  const supabase = await createClient();
  const { data } = await supabase.from("products").select("product_type, stock_kind, category, material, collection, sps_supplier_name").eq("is_active", true).limit(10000);
  const rows = (data ?? []) as P[];

  const count = (key: (p: P) => string | null) => {
    const m = new Map<string, number>();
    for (const r of rows) {
      const k = key(r) || "";
      m.set(k, (m.get(k) ?? 0) + 1);
    }
    return [...m.entries()].sort((a, b) => (a[0] === "" ? 1 : b[0] === "" ? -1 : b[1] - a[1]));
  };
  const kinds = Object.fromEntries(count((r) => r.stock_kind));
  const unclassified = en ? "Unclassified" : "Sin clasificar";

  // Categoría y, dentro, material (en SPS: Category & Sub Category).
  const cats = count((r) => r.category).map(([cat, n]) => ({
    cat,
    n,
    subs: count((r) => (r.category ?? "") === cat ? r.material : "__otra__").filter(([k]) => k !== "__otra__"),
  }));

  return (
    <div className="space-y-8">
      <LiveRefresh topics={["erp:catalog"]} />
      <h1 className="text-2xl font-semibold tracking-tight text-(--ink) sm:text-3xl">{en ? "Products Master List" : "Resumen de productos"}</h1>

      {/* Diagrama como el de SPS */}
      <div className="grid items-end gap-4 lg:grid-cols-[1fr_2fr_1fr]">
        <Tile icon="orders" title={en ? "Services" : "Servicios"} soon />
        <div className="space-y-3">
          <Link href="/erp/lists/productos" className="mx-auto block w-56 rounded-2xl border border-(--border-card) bg-(--surface-subtle) px-4 py-3 text-center text-sm font-medium text-(--ink) hover:bg-(--surface-canvas)">
            {en ? "All Products" : tr("Todos los productos")} <span className="tabular-nums text-(--ink-muted)">· {rows.length}</span>
          </Link>
          <div className="grid grid-cols-2 gap-4">
            <Tile icon="stock" title={en ? "Stock Products" : "Stock"} n={kinds.existencia ?? 0} href="/erp/lists/productos?kind=existencia" />
            <Tile icon="catalog" title={en ? "Non Stock Products" : "Sobre pedido"} n={kinds.sobre_pedido ?? 0} href="/erp/lists/productos?kind=sobre_pedido" />
          </div>
        </div>
        <Tile icon="lists" title={en ? "Supplies/Samples" : "Muestras e insumos"} n={kinds.insumo ?? 0} href="/erp/lists/productos?kind=insumo" />
      </div>

      <hr className="border-(--border-card)" />

      {/* Desgloses */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Breakdown title={en ? "Type" : "Tipo"}>
          {count((r) => r.product_type).map(([t, n]) => (
            <Row key={t} label={tl(PRODUCT_TYPE_LABEL[t as ProductType]) ?? t} n={n} href={`/erp/lists/productos?tipo=${t}`} />
          ))}
        </Breakdown>
        <Breakdown title={en ? "Category & material" : tr("Categoría y material")}>
          {cats.map((c) => (
            <div key={c.cat || "none"}>
              <Row label={c.cat || unclassified} n={c.n} strong href={c.cat ? `/erp/lists/productos?q=${encodeURIComponent(c.cat)}` : undefined} />
              {c.cat && c.subs.map(([m, n]) => <Row key={m || "none"} label={m || unclassified} n={n} indent href={m ? `/erp/lists/productos?q=${encodeURIComponent(m)}` : undefined} />)}
            </div>
          ))}
        </Breakdown>
        <Breakdown title={en ? "Group / collection" : tr("Grupo o colección")}>
          {count((r) => r.collection).map(([g, n]) => <Row key={g || "none"} label={g || unclassified} n={n} href={g ? `/erp/lists/productos?q=${encodeURIComponent(g)}` : undefined} />)}
        </Breakdown>
        <Breakdown title={en ? "Supplier" : "Proveedor"}>
          {count((r) => r.sps_supplier_name).map(([s, n]) => <Row key={s || "none"} label={s || unclassified} n={n} href={s ? `/erp/lists/productos?q=${encodeURIComponent(s)}` : undefined} />)}
        </Breakdown>
      </div>
    </div>
  );
}

async function Tile({ icon, title, n, href, soon }: { icon: Parameters<typeof Icon>[0]["name"]; title: string; n?: number; href?: string; soon?: boolean }) {
  const tr = await getTr(ERP_LISTS);
  const body = (
    <div className={cn("flex flex-col items-center gap-2 rounded-2xl border border-(--border-card) bg-white p-4 text-center shadow-(--shadow-card) transition-colors", href && "hover:bg-(--surface-subtle)", soon && "opacity-50")}>
      <span className="flex size-10 items-center justify-center rounded-xl bg-(--surface-subtle) text-(--ink)"><Icon name={icon} className="size-5" /></span>
      <span className="text-sm font-medium text-(--ink)">{title}</span>
      <span className="text-lg font-semibold tabular-nums text-(--ink)">{soon ? "—" : n}</span>
    </div>
  );
  return href ? <Link href={href}>{body}</Link> : <div title={tr("Fase 2")}>{body}</div>;
}

function Breakdown({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-(--border-card) bg-white p-4 shadow-(--shadow-card)">
      <h2 className="mb-2 flex justify-between text-xs font-medium uppercase tracking-wider text-(--ink-muted)"><span>{title}</span><span>#</span></h2>
      <div className="max-h-80 divide-y divide-(--border-card) overflow-y-auto">{children}</div>
    </section>
  );
}

function Row({ label, n, href, strong, indent }: { label: string; n: number; href?: string; strong?: boolean; indent?: boolean }) {
  const cls = cn("flex items-center justify-between gap-2 py-1.5 text-[13px]", indent && "pl-4", strong ? "font-medium text-(--ink)" : "text-(--ink)");
  const inner = (
    <>
      <span className="min-w-0 truncate">{label}</span>
      <span className="shrink-0 tabular-nums text-(--ink-muted)">{n}</span>
    </>
  );
  return href ? <Link href={href} className={cn(cls, "rounded-md px-1 hover:bg-(--surface-subtle)")}>{inner}</Link> : <div className={cn(cls, "px-1 text-(--ink-muted)")}>{inner}</div>;
}
