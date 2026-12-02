import { describe, expect, it } from "vitest";
import { accentInsensitivePattern, accentOr, cleanSearchTerm } from "./search";

describe("búsqueda sin acentos", () => {
  it("encuentra con o sin acento", () => {
    const re = new RegExp(accentInsensitivePattern("Publico"), "i");
    expect(re.test("PRUEBA Venta al Público en General")).toBe(true);
    expect(re.test("VENTA AL PUBLICO")).toBe(true);
    const re2 = new RegExp(accentInsensitivePattern("Público"), "i");
    expect(re2.test("VENTA AL PUBLICO")).toBe(true);
    expect(new RegExp(accentInsensitivePattern("pena"), "i").test("Peña Nieto")).toBe(true);
  });
  it("no se rompe con caracteres especiales", () => {
    expect(cleanSearchTerm('a,b(c)"d%')).toBe("a b c d");
    expect(() => new RegExp(accentInsensitivePattern("a.b*c?"))).not.toThrow();
    expect(new RegExp(accentInsensitivePattern("a.b"), "i").test("axb")).toBe(false);
  });
  it("arma la condición or", () => {
    expect(accentOr(["legal_name", "code"], "ab")).toBe('legal_name.imatch."[aáàäâ]b",code.imatch."[aáàäâ]b"');
  });
});
