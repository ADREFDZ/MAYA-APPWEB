import { describe, expect, it } from "vitest";
import { computeDashboard, lastMonths, nextMonths, periodRange, type DDeal, type DLead } from "./dashboard";

const deal = (p: Partial<DDeal>): DDeal => ({
  id: Math.random().toString(36), name: "D", stage: "cotizacion_enviada", owner_id: "a", lead_id: null, value_mxn: 0, value_usd: null,
  forecast: null, expected_close: null, closed_at: null, created_at: "2026-11-01T10:00:00Z", stage_changed_at: "2026-11-01T10:00:00Z", loss_reason: null, next_follow_up: null, ...p,
});
const lead = (p: Partial<DLead>): DLead => ({
  id: Math.random().toString(36), stage: "por_contactar", owner_id: "a", origin: "expo", deal_id: null, created_at: "2026-12-01T10:00:00Z",
  stage_changed_at: "2026-12-01T10:00:00Z", disqualify_reason: null, next_follow_up: null, ...p,
});

describe("tablero", () => {
  it("periodos", () => {
    expect(periodRange("mes", "2026-12-02")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(periodRange("mes_pasado", "2026-01-15")).toEqual({ from: "2025-12-01", to: "2025-12-31" });
    expect(periodRange("trimestre", "2026-11-20")).toEqual({ from: "2026-10-01", to: "2026-12-31" });
    expect(nextMonths("2026-11-20", 3)).toEqual(["2026-11", "2026-12", "2027-01"]);
    expect(lastMonths("2026-02-10", 3)).toEqual(["2025-12", "2026-01", "2026-02"]);
  });
  it("USD: convertidos suman en pesos; solo las estimaciones en USD van aparte", () => {
    const d = computeDashboard({
      today: "2026-12-02",
      period: "mes",
      stallDays: 14,
      tasks: [],
      leads: [],
      deals: [deal({ value_mxn: 18500, value_usd: 1000 }), deal({ value_mxn: null, value_usd: 500 })],
    });
    expect(d.kpis.pipelineMxn).toBe(18500);
    expect(d.kpis.pipelineUsd).toBe(500);
  });
  it("pipeline, ganados, tasa de cierre y ciclo", () => {
    const d = computeDashboard({
      today: "2026-12-02",
      period: "mes",
      stallDays: 14,
      tasks: [],
      leads: [lead({ deal_id: "x" }), lead({})],
      deals: [
        deal({ value_mxn: 100, forecast: "compromiso_pago", expected_close: "2026-12-20" }),
        deal({ stage: "ganada", value_mxn: 300, closed_at: "2026-12-01", created_at: "2026-11-21T00:00:00Z" }),
        deal({ stage: "perdida", closed_at: "2026-12-01", loss_reason: "precio" }),
        deal({ stage: "ganada", value_mxn: 999, closed_at: "2026-11-01" }),
      ],
    });
    expect(d.kpis.pipelineMxn).toBe(100);
    expect(d.kpis.commitMxn).toBe(100);
    expect(d.kpis.pipelineUsd).toBe(0);
    expect(d.kpis.wonMxn).toBe(300);
    expect(d.kpis.winRate).toBe(0.5);
    expect(d.kpis.avgCycleDays).toBe(10);
    expect(d.kpis.leadToDeal).toBe(0.5);
    expect(d.forecastByMonth[0]).toMatchObject({ month: "2026-12", commit: 100 });
    expect(d.lossReasons).toEqual([{ code: "precio", count: 1 }]);
    expect(d.stalled.length).toBe(1);
  });
});
