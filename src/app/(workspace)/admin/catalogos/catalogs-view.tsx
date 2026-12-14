"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { EditableTable, SegmentedControl } from "@/components/ui";
import { useToast } from "@/components/ui/toast";
import { CATALOGS as ALL } from "@/lib/erp/catalogs";

/** Catálogos generales. Ubicaciones, almacenes y racks viven en el ERP → Configuración → Ubicaciones (como SPS). */
const CATALOGS = ALL.filter((c) => c.table !== "warehouses" && c.table !== "warehouse_locations");
import { saveCatalogRow } from "@/app/(workspace)/erp/setup/actions";
import { useTr } from "@/lib/i18n/client";
import { ADMIN } from "@/lib/i18n/phrases/admin";

type Option = { value: string; label: string };

export function CatalogsView({
  data,
  options,
  editable,
  initial,
}: {
  data: Record<string, Record<string, unknown>[]>;
  options: Record<string, Option[]>;
  editable: Record<string, boolean>;
  initial?: string;
}) {
  const tr = useTr(ADMIN);
  const [table, setTable] = useState(CATALOGS.some((c) => c.table === initial) ? initial! : CATALOGS[0].table);
  const toast = useToast();
  const router = useRouter();
  const def = CATALOGS.find((c) => c.table === table)!;
  const canEdit = editable[table];

  return (
    <section className="rounded-(--radius-card) border border-(--border-card) bg-white shadow-(--shadow-card)">
      <header className="space-y-3 border-b border-(--border-card) px-5 pb-4 pt-4">
        <SegmentedControl
          label={tr("Catálogo")}
          size="sm"
          value={table}
          onChange={(t) => {
            setTable(t);
            try {
              window.history.replaceState(null, "", `?t=${t}`);
            } catch {
              /* ignorar */
            }
          }}
          options={CATALOGS.map((c) => ({ value: c.table, label: c.title, count: data[c.table]?.length || undefined }))}
        />
        <div key={table} style={{ animation: "maya-fade-up 220ms ease-out" }}>
          <h2 className="text-base font-medium text-(--ink)">{def.title}</h2>
          <p className="mt-0.5 text-xs text-(--ink-muted)">{def.description}</p>
          {!canEdit && <p className="mt-1 text-[11px] text-(--ink-muted)">{tr("Solo lectura para tu rol.")}</p>}
        </div>
      </header>
      <div key={table} style={{ animation: "maya-fade-up 260ms ease-out" }}>
        <EditableTable
          columns={def.columns}
          rows={data[table] ?? []}
          rowId={(r) => def.key.map((k) => String(r[k])).join("|")}
          rowKey={(r) => Object.fromEntries(def.key.map((k) => [k, String(r[k])]))}
          options={options}
          canEdit={canEdit}
          canCreate={canEdit && def.canCreate}
          addLabel={tr("Agregar {singular}", { singular: def.singular })}
          emptyText={`Sin ${def.title.toLowerCase()}`}
          onError={(m) => toast.error(m)}
          onSave={async (values, key) => {
            const res = await saveCatalogRow(table, values, key);
            if (res.ok) {
              toast.ok(key ? "Cambios guardados." : "Agregado.");
              if (!key) router.refresh();
            }
            return res.ok ? { ok: true, data: res.data } : { ok: false, error: res.error };
          }}
        />
      </div>
    </section>
  );
}
