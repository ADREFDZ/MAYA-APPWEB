/**
 * Lector mínimo de .xlsx (primera hoja) sin dependencias: un .xlsx es un ZIP con XML adentro.
 * Usa DecompressionStream («deflate-raw»), que existe en los navegadores actuales y en Node 18+.
 * Suficiente para los reportes que exporta SPS: texto, números y fechas (como número de serie de Excel).
 */

type Entry = { name: string; method: number; compressedSize: number; offset: number };

function readEntries(view: DataView): Entry[] {
  // Fin del directorio central: firma 0x06054b50, buscada desde el final del archivo.
  let eocd = -1;
  for (let i = view.byteLength - 22; i >= Math.max(0, view.byteLength - 65_557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("No es un archivo .xlsx válido.");
  const count = view.getUint16(eocd + 10, true);
  let p = view.getUint32(eocd + 16, true);
  const decoder = new TextDecoder();
  const entries: Entry[] = [];
  for (let i = 0; i < count; i++) {
    if (view.getUint32(p, true) !== 0x02014b50) throw new Error("El .xlsx está dañado.");
    const method = view.getUint16(p + 10, true);
    const compressedSize = view.getUint32(p + 20, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const offset = view.getUint32(p + 42, true);
    const name = decoder.decode(new Uint8Array(view.buffer, view.byteOffset + p + 46, nameLen));
    entries.push({ name, method, compressedSize, offset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

/** Algunos generadores (como SPS) usan prefijos de espacio de nombres: «<x:row>» → «<row>». */
const stripPrefixes = (xml: string) => xml.replace(/^\uFEFF/, "").replace(/<(\/?)[A-Za-z][\w.-]*:/g, "<$1");

async function readEntry(view: DataView, e: Entry): Promise<string> {
  return stripPrefixes(await readRaw(view, e));
}

async function readRaw(view: DataView, e: Entry): Promise<string> {
  const nameLen = view.getUint16(e.offset + 26, true);
  const extraLen = view.getUint16(e.offset + 28, true);
  const start = e.offset + 30 + nameLen + extraLen;
  const bytes = new Uint8Array(view.buffer, view.byteOffset + start, e.compressedSize);
  if (e.method === 0) return new TextDecoder().decode(bytes);
  if (e.method !== 8) throw new Error("Compresión del .xlsx no soportada.");
  const stream = new Blob([bytes.slice()]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Response(stream).text();
}

const unescapeXml = (s: string) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&amp;/g, "&");

/** «AB12» → índice de columna 27 (base 0). */
function colIndex(ref: string): number {
  const letters = ref.match(/^[A-Z]+/)?.[0] ?? "A";
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** Celdas de la primera hoja como texto (vacías = ""). */
export async function readXlsxFirstSheet(data: ArrayBuffer): Promise<string[][]> {
  const view = new DataView(data);
  const entries = readEntries(view);
  const find = (n: string) => entries.find((e) => e.name === n);

  const sharedEntry = find("xl/sharedStrings.xml");
  const shared: string[] = [];
  if (sharedEntry) {
    const xml = await readEntry(view, sharedEntry);
    for (const si of xml.match(/<si>[\s\S]*?<\/si>/g) ?? []) {
      shared.push(unescapeXml([...si.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join("")));
    }
  }

  // Primera hoja según el libro (no siempre es sheet1.xml).
  let sheetPath = "xl/worksheets/sheet1.xml";
  const wb = find("xl/workbook.xml");
  const rels = find("xl/_rels/workbook.xml.rels");
  if (wb && rels) {
    const rid = (await readEntry(view, wb)).match(/<sheet\b[^>]*r:id="([^"]+)"/)?.[1];
    const target = rid ? (await readEntry(view, rels)).match(new RegExp(`<Relationship\\b[^>]*Id="${rid}"[^>]*Target="([^"]+)"`))?.[1] : null;
    if (target) sheetPath = target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`;
  }
  const sheet = find(sheetPath) ?? entries.find((e) => /^xl\/worksheets\/sheet\d+\.xml$/.test(e.name));
  if (!sheet) throw new Error("El .xlsx no tiene hojas.");
  const xml = await readEntry(view, sheet);

  const rows: string[][] = [];
  for (const row of xml.match(/<row\b[\s\S]*?<\/row>/g) ?? []) {
    const cells: string[] = [];
    for (const m of row.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = m[1];
      const body = m[2] ?? "";
      const ref = attrs.match(/\br="([A-Z]+\d+)"/)?.[1];
      const type = attrs.match(/\bt="([^"]+)"/)?.[1];
      const idx = ref ? colIndex(ref) : cells.length;
      let value = "";
      if (type === "inlineStr") value = unescapeXml([...body.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((x) => x[1]).join(""));
      else {
        const v = body.match(/<v>([\s\S]*?)<\/v>/)?.[1];
        if (v !== undefined) value = type === "s" ? shared[Number(v)] ?? "" : unescapeXml(v);
      }
      while (cells.length < idx) cells.push("");
      cells[idx] = value;
    }
    rows.push(cells);
  }
  return rows;
}
