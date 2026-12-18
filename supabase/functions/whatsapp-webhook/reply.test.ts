import { describe, expect, it } from "vitest";
import { splitReply } from "./reply";

describe("respuesta de la IA en partes", () => {
  it("separa por línea en blanco en máximo dos mensajes", () => {
    expect(splitReply("Hola.\n\n¿De dónde nos escribe?")).toEqual(["Hola.", "¿De dónde nos escribe?"]);
    expect(splitReply("Uno.\n\nDos.\n\nTres.")).toEqual(["Uno.", "Dos.\nTres."]);
  });
  it("limpia espacios dobles y deja un solo mensaje si no hay separación", () => {
    expect(splitReply("Hola,  ¿cómo   está?")).toEqual(["Hola, ¿cómo está?"]);
  });
});
