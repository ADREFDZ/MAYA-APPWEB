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
