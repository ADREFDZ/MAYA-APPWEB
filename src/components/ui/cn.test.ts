import { describe, expect, it } from "vitest";
import { cn } from "./cn";

describe("cn", () => {
  it("conserva tamaño y color de texto juntos", () => {
    expect(cn("text-data", "text-ink-muted")).toBe("text-data text-ink-muted");
  });
  it("el último tamaño gana", () => {
    expect(cn("text-data", "text-title")).toBe("text-title");
  });
  it("el último color gana", () => {
    expect(cn("text-ink", "text-danger")).toBe("text-danger");
  });
});
