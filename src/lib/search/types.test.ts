import { describe, expect, it } from "vitest";
import { fold, highlight } from "./types";

describe("búsqueda global: resaltado", () => {
  it("quita acentos y mayúsculas", () => {
    expect(fold("Mármol ÁNA")).toBe("marmol ana");
  });
  it("marca la palabra aunque tenga acentos", () => {
    const parts = highlight("Ána Lomás Ríos", "lomas");
    expect(parts.filter((p) => p.hit).map((p) => p.t)).toEqual(["Lomás"]);
    expect(parts.map((p) => p.t).join("")).toBe("Ána Lomás Ríos");
  });
  it("marca varias palabras en cualquier orden", () => {
    const hits = highlight("Constructora Lomas del Bosque", "bosque lomas").filter((p) => p.hit).map((p) => p.t);
    expect(hits).toEqual(["Lomas", "Bosque"]);
  });
  it("sin búsqueda o sin coincidencia deja el texto igual", () => {
    expect(highlight("COT-0142", "")).toEqual([{ t: "COT-0142", hit: false }]);
    expect(highlight("COT-0142", "xyz")).toEqual([{ t: "COT-0142", hit: false }]);
  });
  it("trata los símbolos como texto", () => {
    expect(highlight("EJ_99%", "9%").filter((p) => p.hit).map((p) => p.t)).toEqual(["9%"]);
  });
});
