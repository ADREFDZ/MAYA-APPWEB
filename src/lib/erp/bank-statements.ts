/**
 * Lectura de estados de cuenta en PDF (Bancos, ADR-133). Se recibe el texto del PDF (unpdf, línea por línea) y se
 * sacan los movimientos y el resumen del banco. Cada banco tiene su formato; el resultado se valida contra los totales
 * del propio estado de cuenta antes de usarse: si no cuadran, no se concilia.
 */

export type StatementFormat = "banbajio" | "monex" | "actinver";
export const STATEMENT_FORMATS: StatementFormat[] = ["banbajio", "monex", "actinver"];
export const FORMAT_LABEL: Record<StatementFormat, string> = { banbajio: "BanBajío", monex: "MONEX", actinver: "ACTINVER" };

export type StatementLine = {
  /** Orden en el estado de cuenta (1, 2, …). */
  n: number;
  date: string; // AAAA-MM-DD
  description: string;
  /** Líneas de detalle (ordenante, beneficiario, referencia, rastreo…). */
  detail: string;
  direction: "abono" | "cargo";
  amount: number;
  /** Saldo después del movimiento, si el banco lo da. */
  balance: number | null;
  reference: string | null;
  tracking: string | null;
  counterparty: string | null;
};

export type ParsedStatement = {
  format: StatementFormat;
  currency: string;
  periodStart: string;
  periodEnd: string;
  opening: number;
  closing: number;
  deposits: number;
  charges: number;
  lines: StatementLine[];
  /** Diferencias contra el resumen del banco (vacío si todo cuadra). */
  problems: string[];
};

const MONTHS: Record<string, number> = { ENE: 1, FEB: 2, MAR: 3, ABR: 4, MAY: 5, JUN: 6, JUL: 7, AGO: 8, SEP: 9, SET: 9, OCT: 10, NOV: 11, DIC: 12 };
const MONTH_WORDS: Record<string, number> = { ENERO: 1, FEBRERO: 2, MARZO: 3, ABRIL: 4, MAYO: 5, JUNIO: 6, JULIO: 7, AGOSTO: 8, SEPTIEMBRE: 9, SETIEMBRE: 9, OCTUBRE: 10, NOVIEMBRE: 11, DICIEMBRE: 12 };

const r2 = (n: number) => Math.round(n * 100) / 100;
const num = (s: string) => Number(s.replace(/[$,\s]/g, ""));
const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const clean = (s: string) => s.replace(/\s+/g, " ").trim();

/** Busca un dato en las líneas de detalle: «REFERENCIA:5550001», «Clave de Rastreo: …». */
function pick(detail: string, re: RegExp): string | null {
  const m = detail.match(re);
  return m ? clean(m[1]) || null : null;
}

/** Revisa que los movimientos cuadren con el resumen del banco y con el saldo final. */
function check(p: Omit<ParsedStatement, "problems">): string[] {
  const out: string[] = [];
  const dep = r2(p.lines.filter((l) => l.direction === "abono").reduce((s, l) => s + l.amount, 0));
  const chg = r2(p.lines.filter((l) => l.direction === "cargo").reduce((s, l) => s + l.amount, 0));
  if (Math.abs(dep - p.deposits) > 0.005) out.push(`Los depósitos leídos (${dep.toFixed(2)}) no cuadran con el resumen (${p.deposits.toFixed(2)}).`);
  if (Math.abs(chg - p.charges) > 0.005) out.push(`Los cargos leídos (${chg.toFixed(2)}) no cuadran con el resumen (${p.charges.toFixed(2)}).`);
  if (Math.abs(r2(p.opening + p.deposits - p.charges) - p.closing) > 0.005) out.push("El saldo inicial más depósitos menos cargos no da el saldo final.");
  if (!p.lines.length && (p.deposits > 0 || p.charges > 0)) out.push("No se encontraron movimientos.");
  return out;
}

// ---------------------------------------------------------------------------
// BanBajío (Cuenta Conecta): «1 DIC <ref> DESCRIPCIÓN $ importe $ saldo»; el lado (depósito o retiro) sale del
// cambio de saldo. Debajo vienen las líneas de detalle del SPEI.
// ---------------------------------------------------------------------------
export function parseBanBajio(text: string): ParsedStatement {
  const rows = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const period = text.match(/PERIODO:\s*(\d{1,2}) DE (\w+) AL (\d{1,2}) DE (\w+) DE (\d{4})/i);
  const y = period ? Number(period[5]) : new Date().getFullYear();
  const m1 = period ? MONTH_WORDS[period[2].toUpperCase()] ?? 1 : 1;
  const m2 = period ? MONTH_WORDS[period[4].toUpperCase()] ?? m1 : m1;
  const summary = text.match(/SALDO ANTERIOR[^\n]*\n[^\n]*?\$\s*([\d,]+\.\d\d)\s*\$\s*([\d,]+\.\d\d)\s*\$\s*([\d,]+\.\d\d)\s*\$\s*([\d,]+\.\d\d)/);
  const cur0 = text.match(/MONEDA\s+(PESOS|D[ÓO]LARES|EUROS?)/i);
  const currency = !cur0 || /PESOS/i.test(cur0[1]) ? "MXN" : /EURO/i.test(cur0[1]) ? "EUR" : "USD";
  const lineRe = /^(\d{1,2}) (ENE|FEB|MAR|ABR|MAY|JUN|JUL|AGO|SEP|SET|OCT|NOV|DIC)\s+(.*?)\$ ?([\d,]+\.\d\d)\s+\$ ?([\d,]+\.\d\d)$/;
  const detailRe = /^(INSTITUCI|BENEFICIARIO|ORDENANTE|CUENTA|REFERENCIA|CLAVE|CONCEPTO|RFC|\(DATO)/i;
  const lines: StatementLine[] = [];
  let prev: number | null = null;
  let opening: number | null = null;
  let cur: StatementLine | null = null;
  for (const l of rows) {
    if (opening === null && /^SALDO INICIAL \$/.test(l)) {
      opening = num(l.split("$")[1]);
      prev = opening;
      continue;
    }
    const m = l.match(lineRe);
    if (m) {
      const amount = num(m[4]);
      const balance = num(m[5]);
      const month = MONTHS[m[2]];
      const base = prev ?? balance;
      const direction: "abono" | "cargo" = Math.abs(r2(base + amount) - balance) < 0.01 ? "abono" : "cargo";
      // Folio del banco (número) antes de la descripción, si viene.
      const ref = m[3].match(/^(\d{4,})\s+(.*)$/);
      cur = {
        n: lines.length + 1,
        date: iso(month > m2 && m1 > m2 ? y - 1 : y, month, Number(m[1])),
        description: clean(ref ? ref[2] : m[3]),
        detail: "",
        direction,
        amount,
        balance,
        reference: ref ? ref[1] : null,
        tracking: null,
        counterparty: null,
      };
      lines.push(cur);
      prev = balance;
      continue;
    }
    if (cur && detailRe.test(l)) cur.detail = cur.detail ? `${cur.detail}\n${l}` : l;
  }
  for (const l of lines) {
    l.reference = pick(l.detail, /REFERENCIA:\s*(\S+)/i) ?? l.reference;
    l.tracking = pick(l.detail, /CLAVE DE RASTREO:\s*(\S+)/i);
    l.counterparty = pick(l.detail, /(?:BENEFICIARIO|ORDENANTE):\s*([^(\n]+)/i);
  }
  const base = {
    format: "banbajio" as const,
    currency,
    periodStart: iso(y, m1, period ? Number(period[1]) : 1),
    periodEnd: iso(y, m2, period ? Number(period[3]) : lastDay(y, m2)),
    opening: summary ? num(summary[1]) : opening ?? 0,
    deposits: summary ? num(summary[2]) : 0,
    charges: summary ? num(summary[3]) : 0,
    closing: summary ? num(summary[4]) : prev ?? 0,
    lines,
  };
  return { ...base, problems: check(base) };
}

// ---------------------------------------------------------------------------
// MONEX (cuenta vista por divisa): cada movimiento empieza con «05/Dic» y termina en la línea de números
// «<referencia> abonos cargos mov_garantía saldo_garantía saldo_disponible saldo_total». Lo que sigue hasta la
// siguiente fecha es detalle del mismo movimiento.
// ---------------------------------------------------------------------------
export function parseMonex(text: string, currency: "USD" | "MXN" | "EUR" = "USD"): ParsedStatement {
  const rows = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const period = text.match(/PERIODO:\s*Del\s+(\d{1,2})\s+(\w+)\s+(\d{4})\s+al\s+(\d{1,2})\s+(\w+)\s+(\d{4})/i);
  const y1 = period ? Number(period[3]) : new Date().getFullYear();
  const m1 = period ? MONTH_WORDS[period[2].toUpperCase()] ?? 1 : 1;
  const y2 = period ? Number(period[6]) : y1;
  const m2 = period ? MONTH_WORDS[period[5].toUpperCase()] ?? m1 : m1;
  const label = currency === "USD" ? "dólar americano" : currency === "EUR" ? "euro" : "Peso Mexicano";
  const resumen = text.match(new RegExp(`Resumen cuenta\\s*\\n\\s*${label}[^\\n]*\\n\\s*Saldo inicial:\\s*([\\d,]+\\.\\d\\d)\\s*\\n\\s*\\+ Total abonos:\\s*([\\d,]+\\.\\d\\d)\\s*\\n\\s*- Total cargos:\\s*([\\d,]+\\.\\d\\d)`, "i"))
    ?? text.match(new RegExp(`${label}[^\\n]*\\n\\s*Saldo inicial:\\s*([\\d,]+\\.\\d\\d)\\s*\\n\\s*\\+ Total abonos:\\s*([\\d,]+\\.\\d\\d)\\s*\\n\\s*- Total cargos:\\s*([\\d,]+\\.\\d\\d)`, "i"));
  const opening = resumen ? num(resumen[1]) : 0;
  const deposits = resumen ? num(resumen[2]) : 0;
  const charges = resumen ? num(resumen[3]) : 0;

  // Solo la sección de movimientos de la divisa: desde «Saldo inicial: x y z» con el saldo inicial de la divisa
  // hasta «Saldo final:».
  const lines: StatementLine[] = [];
  const dateRe = /^(\d{2})\/(Ene|Feb|Mar|Abr|May|Jun|Jul|Ago|Sep|Oct|Nov|Dic)\b\s*(.*)$/i;
  const numsRe = /^(.*?)(\S+)\s+([\d,]+\.\d\d)\s+([\d,]+\.\d\d)\s+[\d,]+\.\d\d\s+[\d,]+\.\d\d\s+([\d,]+\.\d\d)\s+([\d,]+\.\d\d)$/;
  let inSection = false;
  let pending: { date: string; text: string[] } | null = null;
  let last: StatementLine | null = null;
  for (const l of rows) {
    if (!inSection) {
      const s = l.match(/^Saldo inicial:\s*[\d,]+\.\d\d\s+([\d,]+\.\d\d)\s+([\d,]+\.\d\d)$/);
      if (s && Math.abs(num(s[2]) - opening) < 0.005) inSection = true;
      continue;
    }
    if (/^Saldo final:/.test(l)) break;
    if (/^(Hoja \d+ de \d+|CONTRATO:|<<<PAGE>>>|Movimientos de|Fechas$|Liquidación|garantia$|Saldo en$|Saldo$|disponible$|total$)/i.test(l)) continue;
    const d = l.match(dateRe);
    if (d) {
      const month = MONTHS[d[2].toUpperCase()];
      pending = { date: iso(month === m2 ? y2 : y1, month, Number(d[1])), text: d[3] ? [d[3]] : [] };
      last = null;
      const nn = d[3].match(numsRe);
      if (nn) {
        pending.text = nn[1] ? [nn[1]] : [];
        last = pushMonex(lines, pending, nn);
        pending = null;
      }
      continue;
    }
    if (pending) {
      const nn = l.match(numsRe);
      if (nn) {
        if (nn[1]) pending.text.push(nn[1]);
        last = pushMonex(lines, pending, nn);
        pending = null;
      } else pending.text.push(l);
      continue;
    }
    if (last) last.detail = last.detail ? `${last.detail}\n${l}` : l;
  }
  for (const l of lines) {
    const all = l.detail;
    l.tracking = pick(all, /Clave de Rastreo:\s*\n?\s*(\d{6,})/i);
    // Nombre en una línea; si sigue en la siguiente (todo en mayúsculas, sin «:»), se junta.
    const nm = all.match(/Nombre (?:Beneficiario|Ordenante):\s*([^\n]+)(?:\n([^\n:]+))?/);
    l.counterparty = nm ? clean(`${nm[1]} ${nm[2] && nm[2] === nm[2].toUpperCase() ? nm[2] : ""}`) || null : null;
    l.reference = pick(all, /Referencia Numerica:\s*(\S+)/i) ?? l.reference;
  }
  const base = {
    format: "monex" as const,
    currency,
    periodStart: iso(y1, m1, period ? Number(period[1]) : 1),
    periodEnd: iso(y2, m2, period ? Number(period[4]) : lastDay(y2, m2)),
    opening,
    deposits,
    charges,
    closing: r2(opening + deposits - charges),
    lines,
  };
  return { ...base, problems: check(base) };
}

function pushMonex(lines: StatementLine[], p: { date: string; text: string[] }, nn: RegExpMatchArray): StatementLine | null {
  const abono = num(nn[3]);
  const cargo = num(nn[4]);
  // Renglones informativos en cero (p. ej. intereses de $0.52 con su ISR): no son movimientos.
  if (abono === 0 && cargo === 0) return null;
  const desc = clean(p.text.join(" "));
  const line: StatementLine = {
    n: lines.length + 1,
    date: p.date,
    description: desc.slice(0, 300),
    detail: p.text.join("\n"),
    direction: abono > 0 ? "abono" : "cargo",
    amount: abono > 0 ? abono : cargo,
    balance: num(nn[6]),
    reference: nn[2] === "0" ? null : nn[2],
    tracking: null,
    counterparty: null,
  };
  lines.push(line);
  return line;
}

// ---------------------------------------------------------------------------
// ACTINVER Banco (cuenta eje): «12/17 Abono|Cargo descripción … $importe ($ saldo)»; la descripción puede seguir en
// las líneas siguientes hasta la que trae el importe.
// ---------------------------------------------------------------------------
export function parseActinver(text: string): ParsedStatement {
  const rows = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const period = text.match(/Del\s+(\d{2})\/(\w{3})\/(\d{4})\s+al\s+(\d{2})\/(\w{3})\/(\d{4})/i);
  const y1 = period ? Number(period[3]) : new Date().getFullYear();
  const m1 = period ? MONTHS[period[2].toUpperCase()] ?? 1 : 1;
  const y2 = period ? Number(period[6]) : y1;
  const m2 = period ? MONTHS[period[5].toUpperCase()] ?? m1 : m1;
  const money = (re: RegExp) => {
    const m = text.match(re);
    return m ? num(m[1]) : 0;
  };
  const opening = money(/Saldo inicial\s*\$\s*([\d,]+\.\d\d)/i);
  const deposits = money(/Total Abonos\s*\$\s*([\d,]+\.\d\d)/i);
  const charges = money(/Total Cargos\s*\$\s*([\d,]+\.\d\d)/i);
  const closing = money(/SALDO FINAL\s*\$\s*([\d,]+\.\d\d)/);

  const lines: StatementLine[] = [];
  const startRe = /^(\d{2})\/(\d{2})\s+(Abono|Cargo)\s+(.*)$/;
  const amtRe = /^(.*?)\$\s?([\d,]+\.\d\d)(?:\s+\(?\$\s?[\d,]+\.\d\d\)?)?\s*$/;
  let inSection = false;
  let pending: { date: string; dir: "abono" | "cargo"; text: string[] } | null = null;
  for (const l of rows) {
    if (/^DETALLE DE MOVIMIENTOS DE LA CUENTA/i.test(l)) { inSection = true; continue; }
    if (!inSection) continue;
    if (/^(COMISIONES COBRADAS|NO EXISTEN CARGOS)/i.test(l)) { inSection = false; pending = null; continue; }
    const s = l.match(startRe);
    if (s) {
      const month = Number(s[1]);
      pending = { date: iso(month === m2 ? y2 : y1, month, Number(s[2])), dir: s[3].toLowerCase() as "abono" | "cargo", text: [] };
      const a = s[4].match(amtRe);
      if (a) {
        pushActinver(lines, pending, a[1], num(a[2]));
        pending = null;
      } else pending.text.push(s[4]);
      continue;
    }
    if (pending) {
      const a = l.match(amtRe);
      if (a) {
        pushActinver(lines, pending, a[1], num(a[2]));
        pending = null;
      } else pending.text.push(l);
    }
  }
  for (const l of lines) {
    l.tracking = pick(l.detail, /Clave\s+Rastreo:\s*(\S+?),?\s/i) ?? pick(l.detail, /Clave\s+Rastreo:\s*(\S+)/i);
    l.reference = pick(l.detail, /Ref:\s*(\S+)/i);
    l.counterparty = pick(l.detail, l.direction === "abono" ? /Ordenante:\s*([^,]+)/i : /Beneficiario:\s*([^,*]+)/i);
  }
  const base = {
    format: "actinver" as const,
    currency: "MXN",
    periodStart: iso(y1, m1, period ? Number(period[1]) : 1),
    periodEnd: iso(y2, m2, period ? Number(period[4]) : lastDay(y2, m2)),
    opening,
    deposits,
    charges,
    closing,
    lines,
  };
  return { ...base, problems: check(base) };
}

function pushActinver(lines: StatementLine[], p: { date: string; dir: "abono" | "cargo"; text: string[] }, tail: string, amount: number) {
  const all = [...p.text, tail].map((x) => x.trim()).filter(Boolean);
  const detail = all.join(" ");
  lines.push({
    n: lines.length + 1,
    date: p.date,
    description: clean(detail.split(" - ")[0]).slice(0, 300),
    detail,
    direction: p.dir,
    amount,
    balance: null,
    reference: null,
    tracking: null,
    counterparty: null,
  });
}

/** Lee el estado de cuenta según el formato de la cuenta. */
export function parseStatement(format: StatementFormat, text: string, currency: string): ParsedStatement {
  if (format === "banbajio") return parseBanBajio(text);
  if (format === "monex") return parseMonex(text, (currency as "USD" | "MXN" | "EUR") ?? "USD");
  return parseActinver(text);
}
