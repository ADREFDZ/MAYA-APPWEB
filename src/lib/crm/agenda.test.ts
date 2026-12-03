import { describe, expect, it } from "vitest";
import { addBusinessDays, bucketOf, nextMonday, weekStart } from "./agenda";

describe("agenda", () => {
  it("agrupa por fecha", () => {
    const today = "2026-12-02";
    expect(bucketOf("2026-12-01", today)).toBe("vencidas");
    expect(bucketOf("2026-12-02", today)).toBe("hoy");
    expect(bucketOf("2026-12-03", today)).toBe("manana");
    expect(bucketOf("2026-12-09", today)).toBe("semana");
    expect(bucketOf("2026-12-10", today)).toBe("despues");
  });
  it("días hábiles, lunes próximo y semana", () => {
    expect(addBusinessDays("2026-12-04", 1)).toBe("2026-12-07"); // viernes → lunes
    expect(nextMonday("2026-12-02")).toBe("2026-12-07");
    expect(nextMonday("2026-12-07")).toBe("2026-12-14");
    expect(weekStart("2026-12-06")).toBe("2026-11-30"); // domingo → lunes anterior
  });
});

describe("agenda en documentos del ERP (ADR-063)", () => {
  it("documento ligado desde las columnas", async () => {
    const { taskDoc } = await import("./agenda");
    expect(taskDoc("pedido", "o1", "Pedido 9006")).toEqual({ type: "pedido", id: "o1", label: "Pedido 9006" });
    expect(taskDoc("cotizacion", "q1", null)).toEqual({ type: "cotizacion", id: "q1", label: "Cotización" });
    expect(taskDoc(null, null, null)).toBeNull();
    expect(taskDoc("otro", "x", "X")).toBeNull();
  });
  it("atajos según el estado del documento", async () => {
    const { docSuggestions } = await import("./agenda");
    expect(docSuggestions("pedido", "por_confirmar", "Pedido 9006")[0]).toEqual({ kind: "llamada", title: "Llamar para el anticipo del Pedido 9006" });
    expect(docSuggestions("pedido", "confirmado", "Pedido 9006").map((s) => s.title)).toContain("Cobrar el saldo del Pedido 9006");
    expect(docSuggestions("cotizacion", "enviada", "Cotización 9011-1")[0].title).toBe("Dar seguimiento a la Cotización 9011-1");
    expect(docSuggestions("cotizacion", "borrador", "Cotización 9011-1")[0].kind).toBe("tarea");
    expect(docSuggestions("remision", "por_surtir", "Remisión SAL-1")).toHaveLength(1);
  });
});

describe("calendario (ADR-064)", () => {
  it("horas a minutos", async () => {
    const { timeToMinutes } = await import("./agenda");
    expect(timeToMinutes("09:30")).toBe(570);
    expect(timeToMinutes("00:00")).toBe(0);
  });
  it("carriles: separadas, encimadas y en cadena", async () => {
    const { calendarLanes } = await import("./agenda");
    const lanes = calendarLanes([
      { id: "a", due_time: "09:00" },
      { id: "b", due_time: "09:15" },
      { id: "c", due_time: "09:50" },
      { id: "d", due_time: "12:00" },
    ]);
    expect(lanes.get("a")).toEqual({ index: 0, count: 2 });
    expect(lanes.get("b")).toEqual({ index: 1, count: 2 });
    expect(lanes.get("c")).toEqual({ index: 0, count: 2 });
    expect(lanes.get("d")).toEqual({ index: 0, count: 1 });
  });
});
