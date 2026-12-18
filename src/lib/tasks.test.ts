import { describe, expect, it } from "vitest";
import { bucketOf, daysFrom, inView, sortPending, taskHref, type PendingItem } from "./tasks";

const base: PendingItem = {
  id: "t1", source: "task", kind: "tarea", title: "A", notes: null, due_date: "2026-12-18", due_time: null, status: "abierta",
  doc_label: "OC 0001", href: "", assignee_id: "u1", created_by: "u2", followers: [], done_at: null, done_note: null,
};

describe("pendientes", () => {
  it("arma el enlace al documento con el pendiente", () => {
    expect(taskHref("oc", "d1", "t1")).toBe("/erp/purchases/ordenes/d1?pendiente=t1");
    expect(taskHref("proveedor", "d1", "t1")).toBe("/erp/purchases/proveedores/d1?pendiente=t1");
  });
  it("agrupa por vencimiento", () => {
    expect(bucketOf("2026-12-17", "2026-12-18")).toBe("vencido");
    expect(bucketOf("2026-12-18", "2026-12-18")).toBe("hoy");
    expect(bucketOf("2026-12-25", "2026-12-18")).toBe("semana");
    expect(bucketOf("2026-12-26", "2026-12-18")).toBe("despues");
    expect(daysFrom("2026-12-15", "2026-12-18")).toBe(-3);
    expect(daysFrom("2027-01-01", "2026-12-31")).toBe(1);
  });
  it("ordena lo más urgente primero (sin hora al final del día)", () => {
    const a = { ...base, id: "a", due_date: "2026-12-18", due_time: null };
    const b = { ...base, id: "b", due_date: "2026-12-18", due_time: "09:00" };
    const c = { ...base, id: "c", due_date: "2026-12-10" };
    expect([a, b, c].sort(sortPending).map((x) => x.id)).toEqual(["c", "b", "a"]);
  });
  it("cada pestaña muestra lo que le toca", () => {
    expect(inView(base, "mios", "u1")).toBe(true);
    expect(inView(base, "creados", "u2")).toBe(true);
    expect(inView(base, "creados", "u1")).toBe(false);
    expect(inView({ ...base, followers: ["u3"] }, "sigo", "u3")).toBe(true);
    expect(inView({ ...base, status: "hecha" }, "mios", "u1")).toBe(false);
    expect(inView({ ...base, status: "hecha" }, "hechos", "u1")).toBe(true);
    expect(inView({ ...base, status: "cancelada" }, "todos", "u1")).toBe(false);
  });
});
