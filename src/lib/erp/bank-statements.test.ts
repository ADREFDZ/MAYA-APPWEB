import { describe, expect, it } from "vitest";
import { parseActinver, parseBanBajio, parseMonex, parseStatement } from "./bank-statements";

// Estados de cuenta inventados con la misma forma que el texto que unpdf saca de cada banco.

const BANBAJIO = `ESTADO DE CUENTA
PERIODO: 1 DE DICIEMBRE AL 31 DE DICIEMBRE DE 2026
MONEDA PESOS
SALDO ANTERIOR (+) DEPOSITOS (-) CARGOS SALDO ACTUAL
$ 10,000.00 $ 5,000.00 $ 1,174.00 $ 13,826.00
FECHA NO. REF. / DESCRIPCION
SALDO INICIAL $ 10,000.00
2 DIC 5550001 ENVIO SPEI A PROVEEDOR EJEMPLO(BI- ) $ 1,000.00 $ 9,000.00
INSTITUCIÓN RECEPTORA:BANCO EJEMPLO
BENEFICIARIO:PROVEEDOR EJEMPLO SA DE CV (DATO NO VERIFICADO POR ESTA INSTITUCIÓN)
CLAVE DE RASTREO:BB12345
5 DIC COMISION POR ENVIO DE SPEI $ 150.00 $ 8,850.00
5 DIC IVA COMISION POR ENVIO DE SPEI $ 24.00 $ 8,826.00
18 DIC RECEPCION SPEI CLIENTE DEMO $ 5,000.00 $ 13,826.00
ORDENANTE:CLIENTE DEMO SA DE CV
REFERENCIA:7788
Hoja 1 de 1`;

const MONEX = `PERIODO: Del 1 Diciembre 2026 al 31 diciembre 2026
Resumen cuenta
dólar americano al 31 Diciembre 2026
Saldo inicial: 1,000.00
+ Total abonos: 2,500.00
- Total cargos: 512.50
Saldo vista: 2,987.50
Movimientos de la cuenta
Saldo inicial: 0.00 1,000.00 1,000.00
01/Dic
Depósito de intereses por saldo
Intereses $.10 Impuesto Sobre La Renta $.10
0 0.00 0.00 0.00 0.00 1,000.00 1,000.00
03/Dic
Transferencia recibida
Nombre Ordenante: CLIENTE DEMO
INTERNACIONAL
555 2,500.00 0.00 0.00 0.00 3,500.00 3,500.00
Clave de Rastreo: 123456789
10/Dic Pago a proveedor 777 0.00 500.00 0.00 0.00 3,000.00 3,000.00
Nombre Beneficiario: PROVEEDOR EJEMPLO
10/Dic
Comision Por Transferencia
0 0.00 12.50 0.00 0.00 2,987.50 2,987.50
Saldo final: 0.00 2,987.50 2,987.50`;

const ACTINVER = `Periodo: Del 01/DIC/2026 al 31/DIC/2026
Saldo inicial $0.00
Total Abonos $20,000.00
Total Cargos $20,000.00
SALDO FINAL $0.00
DETALLE DE MOVIMIENTOS DE LA CUENTA (CUENTA EJE)
Día Operación Descripción Cargo Abono Saldo
Saldo Inicial 0.00
12/17 Abono 123456-7 - Emisor: BANCO, Ordenante: CLIENTE DEMO SA DE CV, Cta ord:
000000000000000000, Beneficiario: MAYA EJEMPLO SA DE CV, Clave
Rastreo: BB111, Ref: 4455 $20,000.00 $ 20,000.00
12/17 Cargo Traspaso Cta 11111111 al Cto 2222222 $19,884.00
12/18 Cargo Cargo Comisión SPEI $100.00 ($ 100.00)
12/18 Cargo IVA Trasladado $16.00 ($ 116.00)
COMISIONES COBRADAS EN EL PERIODO`;

describe("estados de cuenta", () => {
  it("lee BanBajío: lado por el saldo, detalle del SPEI y cuadre", () => {
    const p = parseBanBajio(BANBAJIO);
    expect(p.problems).toEqual([]);
    expect(p.currency).toBe("MXN");
    expect([p.periodStart, p.periodEnd]).toEqual(["2026-12-01", "2026-12-31"]);
    expect(p.lines.map((l) => [l.date, l.direction, l.amount])).toEqual([
      ["2026-12-02", "cargo", 1000],
      ["2026-12-05", "cargo", 150],
      ["2026-12-05", "cargo", 24],
      ["2026-12-18", "abono", 5000],
    ]);
    expect(p.lines[0]).toMatchObject({ reference: "5550001", tracking: "BB12345", counterparty: "PROVEEDOR EJEMPLO SA DE CV" });
    expect(p.lines[3]).toMatchObject({ reference: "7788", counterparty: "CLIENTE DEMO SA DE CV" });
  });

  it("avisa cuando los movimientos no cuadran con el resumen", () => {
    const p = parseBanBajio(BANBAJIO.replace("$ 5,000.00 $ 1,174.00", "$ 5,000.00 $ 1,175.00"));
    expect(p.problems.length).toBeGreaterThan(0);
  });

  it("lee MONEX en dólares y omite los renglones en cero", () => {
    const p = parseMonex(MONEX, "USD");
    expect(p.problems).toEqual([]);
    expect([p.opening, p.deposits, p.charges, p.closing]).toEqual([1000, 2500, 512.5, 2987.5]);
    expect(p.lines.map((l) => [l.date, l.direction, l.amount])).toEqual([
      ["2026-12-03", "abono", 2500],
      ["2026-12-10", "cargo", 500],
      ["2026-12-10", "cargo", 12.5],
    ]);
    expect(p.lines[0]).toMatchObject({ reference: "555", tracking: "123456789", counterparty: "CLIENTE DEMO INTERNACIONAL" });
    expect(p.lines[2].reference).toBeNull();
  });

  it("lee ACTINVER con descripciones en varias líneas", () => {
    const p = parseStatement("actinver", ACTINVER, "MXN");
    expect(p.problems).toEqual([]);
    expect(p.lines).toHaveLength(4);
    expect(p.lines[0]).toMatchObject({ date: "2026-12-17", direction: "abono", amount: 20000, reference: "4455", tracking: "BB111", counterparty: "CLIENTE DEMO SA DE CV" });
    expect(p.lines.slice(1).map((l) => [l.description, l.amount])).toEqual([
      ["Traspaso Cta 11111111 al Cto 2222222", 19884],
      ["Cargo Comisión SPEI", 100],
      ["IVA Trasladado", 16],
    ]);
    expect(parseActinver(ACTINVER).periodEnd).toBe("2026-12-31");
  });
});
