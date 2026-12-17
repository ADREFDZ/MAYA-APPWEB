import { describe, expect, it } from "vitest";
import { NO_PROGRESS, nextStep, orderStep, progressFrom, quoteStep } from "./order-progress";

const p = (x: Partial<typeof NO_PROGRESS> = {}) => ({ ...NO_PROGRESS, ...x });

describe("avance del pedido", () => {
  it("sigue el orden por confirmar → cerrado", () => {
    expect(orderStep("por_confirmar", p())).toBe(0);
    expect(orderStep("confirmado", p())).toBe(1);
    expect(orderStep("confirmado", p({ selection_signed: true }))).toBe(2);
    expect(orderStep("confirmado", p({ selection_signed: true, invoiced: true }))).toBe(3);
    expect(orderStep("confirmado", p({ invoiced: true, delivered_count: 1 }))).toBe(4);
    expect(orderStep("cerrado", p())).toBe(5);
    expect(orderStep("cancelado", p())).toBeNull();
  });
  it("una entrega parcial no cuenta como entregado", () => {
    expect(orderStep("confirmado", p({ invoiced: true, delivered_count: 1, open_deliveries: 1 }))).toBe(3);
  });
  it("propone el siguiente paso", () => {
    expect(nextStep("por_confirmar", p(), 100)).toBe("Cobrar anticipo");
    expect(nextStep("confirmado", p({ selection_sent: true }), 100)).toBe("Recordar firma de la selección");
    expect(nextStep("confirmado", p({ selection_signed: true, invoiced: true, ready_to_ship: true, open_deliveries: 1 }), 50)).toBe("Cobrar saldo antes de cargar");
    expect(nextStep("confirmado", p({ invoiced: true, delivered_count: 1 }), 0)).toBe("Cerrar pedido");
    expect(nextStep("cerrado", p(), 0)).toBeNull();
  });
  it("con la selección firmada primero se surte y luego se factura", () => {
    expect(nextStep("confirmado", p({ selection_signed: true }), 100)).toBe("Preparar hoja de surtido");
    expect(nextStep("confirmado", p({ selection_signed: true, open_deliveries: 1 }), 100)).toBe("Surtir la remisión");
    expect(nextStep("confirmado", p({ selection_signed: true, open_deliveries: 1, ready_to_ship: true }), 100)).toBe("Facturar la entrega");
  });
  it("calcula el avance igual que la vista", () => {
    const r = progressFrom([{ status: "reemplazada" }, { status: "firmada" }], [{ status: "entregada" }, { status: "surtida" }, { status: "cancelada" }], true);
    expect(r).toEqual({ selection_signed: true, selection_sent: false, invoiced: true, delivered_count: 1, open_deliveries: 1, ready_to_ship: true });
  });
  it("avance de la cotización", () => {
    expect(quoteStep("por_aprobar")).toBe(0);
    expect(quoteStep("aprobada")).toBe(1);
    expect(quoteStep("enviada")).toBe(2);
    expect(quoteStep("aceptada")).toBe(4);
    expect(quoteStep("reemplazada")).toBeNull();
  });
});
