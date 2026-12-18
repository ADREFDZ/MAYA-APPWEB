import { describe, expect, it } from "vitest";
import { findTeamMember, phoneKey } from "./team";

describe("phoneKey", () => {
  it("quita el 1 de celular mexicano y deja solo dígitos", () => {
    expect(phoneKey("5214777040326")).toBe("524777040326");
    expect(phoneKey("+52 477 704 0326")).toBe("524777040326");
    expect(phoneKey("+1 555 622 7784")).toBe("15556227784");
    expect(phoneKey(null)).toBe("");
  });
});

describe("findTeamMember", () => {
  const team = [{ name: "Raquel", phone: "+524777040326" }, { name: "Sin número", phone: null }];
  it("reconoce al equipo con o sin el 1", () => {
    expect(findTeamMember("5214777040326", team)).toBe("Raquel");
    expect(findTeamMember("524777040326", team)).toBe("Raquel");
  });
  it("no confunde a un cliente", () => {
    expect(findTeamMember("5214770000000", team)).toBeNull();
    expect(findTeamMember("", team)).toBeNull();
  });
});
