import { describe, expect, it } from "vitest";
import {
  DEAL_STAGES,
  LEAD_STAGES,
  canMoveTo,
  columnsFor,
  daysSince,
  docHref,
  docValueLock,
  matchesHistoryFilter,
  followUpState,
  formatMoney,
  missingForStage,
  todayInMexico,
} from "./config";
import { codeFromLabel, parseFieldValue } from "@/lib/validation/crm";

describe("etapas según la propuesta", () => {
  it("leads tiene 1, 2, 3, 4.1, 4.2 y 5", () => {
    expect(LEAD_STAGES.map((s) => s.number)).toEqual(["1", "2", "3", "4.1", "4.2", "5"]);
  });
  it("deals tiene los seis estatus de la hoja", () => {
    expect(DEAL_STAGES.map((s) => s.label)).toEqual([
      "Cot. Solicitada",
      "Cot. Enviada",
      "Cot. En Negociación",
      "Cot. En Pausa",
      "Deals Ganados",
      "Deals Perdidos",
    ]);
  });
});

describe("columnas por grupo", () => {
  it("el motivo solo aparece en No calificado", () => {
    expect(columnsFor("lead", "no_calificado").some((c) => c.key === "disqualify_reason")).toBe(true);
    expect(columnsFor("lead", "por_contactar").some((c) => c.key === "disqualify_reason")).toBe(false);
  });
  it("deals: todas las columnas de «2. Deals» de Monday, primero las visibles de entrada (ADR-085)", () => {
    const order = [
      "next_follow_up", "expected_close", "value_mxn", "owner_id", "comments", "loss_reason", "quote_sps", "business_line",
      "sps_mxn", "forecast", "samples", "so_sps", "location", "contact_name", "comments_aa", "created_at", "updated_at",
      "closed_at", "negocio", "project_type", "advance_pct", "value_usd",
    ];
    // «Motivo pérdida» solo en Deals Perdidos.
    for (const s of DEAL_STAGES)
      expect(columnsFor("deal", s.code).map((c) => c.key)).toEqual(s.code === "perdida" ? order : order.filter((k) => k !== "loss_reason"));
  });
});

describe("reglas de etapa", () => {
  it("pide motivo para No calificado y Perdida", () => {
    expect(missingForStage("lead", "no_calificado", {}).map((f) => f.key)).toEqual(["disqualify_reason"]);
    expect(missingForStage("deal", "perdida", { loss_reason: "precio" })).toEqual([]);
  });
  it("Cot. Enviada exige QUOTE SPS y valor en MXN o USD", () => {
    expect(missingForStage("deal", "cotizacion_enviada", { value_mxn: 1000, quote_sps: " " }).map((f) => f.key)).toEqual(["quote_sps"]);
    expect(missingForStage("deal", "cotizacion_enviada", { value_usd: 500, quote_sps: "1822-1" })).toEqual([]);
    expect(missingForStage("deal", "en_negociacion", {}).map((f) => f.key)).toEqual(["value_mxn"]);
  });
  it("Ganados exige SO SPS; Perdido por «Otro» exige comentario", () => {
    expect(missingForStage("deal", "ganada", { value_mxn: 1 }).map((f) => f.key)).toEqual(["so_sps"]);
    expect(missingForStage("deal", "perdida", { loss_reason: "otro", comments: "" }).map((f) => f.key)).toEqual(["comments"]);
  });
  it("solo los movimientos de «Puede pasar a…»; gerencia puede corregir", () => {
    expect(canMoveTo("deal", "cotizacion_solicitada", "cotizacion_enviada").ok).toBe(true);
    expect(canMoveTo("deal", "cotizacion_solicitada", "ganada").ok).toBe(false);
    expect(canMoveTo("deal", "en_negociacion", "cotizacion_enviada").ok).toBe(false);
    expect(canMoveTo("deal", "en_pausa", "en_negociacion").ok).toBe(true);
    expect(canMoveTo("deal", "ganada", "perdida").reason).toMatch(/final/);
    expect(canMoveTo("deal", "ganada", "perdida", false, true).ok).toBe(true);
  });
  it("a Deal solo se llega convirtiendo", () => {
    expect(canMoveTo("lead", "calificado", "deal").ok).toBe(false);
    expect(canMoveTo("lead", "deal", "calificado").ok).toBe(false);
    expect(canMoveTo("lead", "por_contactar", "calificado").ok).toBe(true);
  });
});

describe("fechas y formato", () => {
  it("estado del seguimiento", () => {
    expect(followUpState("2026-11-05", "2026-11-06")).toBe("overdue");
    expect(followUpState("2026-11-06", "2026-11-06")).toBe("today");
    expect(followUpState(null, "2026-11-06")).toBe("none");
  });
  it("días en etapa", () => {
    expect(daysSince("2026-11-01T12:00:00Z", new Date("2026-11-06T13:00:00Z"))).toBe(5);
  });
  it("hoy en CDMX", () => {
    expect(todayInMexico(new Date("2026-11-07T03:00:00Z"))).toBe("2026-11-06");
  });
  it("dinero sin decimales", () => {
    expect(formatMoney(125000)).toContain("125,000");
    expect(formatMoney(null)).toBe("—");
  });
});

describe("valores de campos", () => {
  it("normaliza WhatsApp mexicano", () => {
    expect(parseFieldValue("lead", "whatsapp_e164", "477 704 0874")).toEqual({ ok: true, value: "+524777040874" });
    expect(parseFieldValue("lead", "whatsapp_e164", "123").ok).toBe(false);
  });
  it("monto con signos y comas", () => {
    expect(parseFieldValue("deal", "value_mxn", "$125,500.50")).toEqual({ ok: true, value: 125500.5 });
    expect(parseFieldValue("deal", "value_mxn", "-1").ok).toBe(false);
  });
  it("folios reales de SPS (QUOTE 1822-1, SO 1383) y fechas automáticas no editables", () => {
    expect(parseFieldValue("deal", "quote_sps", "1822-1")).toEqual({ ok: true, value: "1822-1" });
    expect(parseFieldValue("deal", "quote_sps", "1822-12").ok).toBe(true);
    expect(parseFieldValue("deal", "quote_sps", "1822").ok).toBe(false);
    expect(parseFieldValue("deal", "so_sps", "1383")).toEqual({ ok: true, value: "1383" });
    expect(parseFieldValue("deal", "so_sps", "1383-01").ok).toBe(false);
    expect(parseFieldValue("deal", "created_at", "2026-11-01").ok).toBe(false);
  });
  it("valor en USD con su moneda", () => {
    expect(formatMoney(1500, "USD")).toContain("USD");
  });
  it("rechaza campos fuera de la lista", () => {
    expect(parseFieldValue("lead", "stage", "deal").ok).toBe(false);
    expect(parseFieldValue("deal", "created_by", "x").ok).toBe(false);
  });
  it("origen es obligatorio", () => {
    expect(parseFieldValue("lead", "origin", "").ok).toBe(false);
  });
  it("código desde el nombre", () => {
    expect(codeFromLabel("JD + AR")).toBe("jd_ar");
    expect(codeFromLabel("Prospección")).toBe("prospeccion");
  });
});

describe("valor del deal desde documentos (ADR-061)", () => {
  it("estimación: se edita", () => {
    expect(docValueLock({ value_source: "manual" }, "value_mxn")).toBeNull();
    expect(docValueLock({}, "value_usd")).toBeNull();
  });
  it("cotización o pedido: bloqueado y dice de dónde viene", () => {
    expect(docValueLock({ value_source: "cotizacion", value_ref: "Cotización 9004-2" }, "value_mxn")).toBe("Cotización 9004-2");
    expect(docValueLock({ value_source: "pedido", value_ref: "" }, "value_usd")).toBe("una cotización o pedido");
    expect(docValueLock({ value_source: "pedido", value_ref: "Pedido 9004" }, "sps_mxn")).toBe("Pedido 9004");
  });
  it("solo bloquea los campos de valor", () => {
    expect(docValueLock({ value_source: "pedido", value_ref: "Pedido 9004" }, "forecast")).toBeNull();
  });
});

describe("bitácora unificada (ADR-062)", () => {
  it("enlace al documento", () => {
    expect(docHref("cotizacion", "q1")).toBe("/erp/sales/cotizaciones/q1");
    expect(docHref("pedido", "o1")).toBe("/erp/sales/pedidos/o1");
    expect(docHref("remision", "r1")).toBe("/erp/sales/remisiones/r1");
    expect(docHref("pedido", null)).toBeNull();
    expect(docHref("otro", "x")).toBeNull();
  });
  it("filtros del historial", () => {
    expect(matchesHistoryFilter("documento", "todo")).toBe(true);
    expect(matchesHistoryFilter("documento", "documentos")).toBe(true);
    expect(matchesHistoryFilter("documento", "seguimiento")).toBe(false);
    expect(matchesHistoryFilter("intento", "seguimiento")).toBe(true);
    expect(matchesHistoryFilter("etapa", "documentos")).toBe(false);
  });
});
