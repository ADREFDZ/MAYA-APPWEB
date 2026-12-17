import { describe, expect, it } from "vitest";
import { parseMoney } from "./controls";

describe("parseMoney", () => {
  it("lee cifras con formato, signo y espacios", () => {
    expect(parseMoney("2,450.50")).toBe(2450.5);
    expect(parseMoney("$ 1,980")).toBe(1980);
    expect(parseMoney("US$ 135.00")).toBe(135);
  });
  it("vacío o texto no es un número", () => {
    expect(parseMoney("")).toBeNull();
    expect(parseMoney("  ")).toBeNull();
    expect(parseMoney("abc")).toBeNull();
  });
});
