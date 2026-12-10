import { describe, expect, it } from "vitest";
import { fitWithin } from "./image-optimize";

describe("copias de foto", () => {
  it("reduce el lado mayor sin deformar", () => {
    expect(fitWithin(4032, 3024, 2048)).toEqual({ width: 2048, height: 1536 });
    expect(fitWithin(3024, 4032, 480)).toEqual({ width: 360, height: 480 });
  });

  it("nunca agranda una foto chica", () => {
    expect(fitWithin(800, 600, 2048)).toEqual({ width: 800, height: 600 });
  });
});
