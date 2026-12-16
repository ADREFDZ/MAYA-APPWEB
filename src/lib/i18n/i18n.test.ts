import { describe, expect, it } from "vitest";
import { asLocale, fill, makeT, defineDict } from "./index";
import { formatDate, formatNumber, toDate } from "./format";
import { ALL_DICTS, ALL_PHRASES } from "./registry";

const holes = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe("diccionarios", () => {
  for (const [name, dict] of Object.entries(ALL_DICTS)) {
    it(`«${name}» tiene español e inglés en cada texto, con los mismos huecos`, () => {
      for (const [key, text] of Object.entries(dict)) {
        expect(text.es.trim(), `${name}.${key} sin español`).not.toBe("");
        expect(text.en.trim(), `${name}.${key} sin inglés`).not.toBe("");
        expect(holes(text.en), `${name}.${key} con huecos distintos`).toEqual(holes(text.es));
      }
    });
  }
});

describe("frases", () => {
  for (const [name, phrases] of Object.entries(ALL_PHRASES)) {
    it(`«${name}» tiene inglés en cada frase, con los mismos huecos`, () => {
      for (const [es, en] of Object.entries(phrases)) {
        expect(en.trim(), `${name}: «${es}» sin inglés`).not.toBe("");
        expect(holes(en), `${name}: «${es}» con huecos distintos`).toEqual(holes(es));
      }
    });
  }
});

describe("traductor", () => {
  const D = defineDict({ rows: { es: "{n} filas", en: "{n} rows" } });
  it("elige el idioma y llena los huecos", () => {
    expect(makeT(D, "es")("rows", { n: 3 })).toBe("3 filas");
    expect(makeT(D, "en")("rows", { n: 3 })).toBe("3 rows");
  });
  it("deja a la vista un hueco sin valor", () => {
    expect(fill("Hola {nombre}", {})).toBe("Hola {nombre}");
  });
  it("cualquier valor raro cae a español", () => {
    expect(asLocale("fr")).toBe("es");
    expect(asLocale(undefined)).toBe("es");
    expect(asLocale("en")).toBe("en");
  });
});

describe("fechas y números", () => {
  it("una fecha sin hora no se recorre de día", () => {
    expect(toDate("2026-12-13")?.getDate()).toBe(13);
  });
  it("nombres de mes según el idioma", () => {
    expect(formatDate("2026-12-13", "es")).toMatch(/13 dic/);
    expect(formatDate("2026-12-13", "en")).toMatch(/Dec 13/);
    expect(formatDate(null, "en")).toBe("—");
  });
  it("números con miles y decimales", () => {
    expect(formatNumber(1234.5, "es", 2)).toBe("1,234.50");
    expect(formatNumber(1234.5, "en", 2)).toBe("1,234.50");
  });
});

describe("fill: variables con acento", () => {
  it("sustituye {más} y {días}", async () => {
    const { fill } = await import("./index");
    expect(fill("Ver {items} {más}", { items: 2, más: "avisos más" })).toBe("Ver 2 avisos más");
  });
});
