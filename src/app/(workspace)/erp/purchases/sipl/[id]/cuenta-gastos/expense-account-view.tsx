"use client";

import { useRouter } from "next/navigation";
import { useMemo, useRef, useState, useTransition } from "react";
import { Badge, Button, Checkbox, Kpi, KpiRow, Notice, PageHeader, SectionCard, Select, Table, TD, TH, THead, TR, Totals, cn, useConfirm, useToast } from "@/components/ui";
import { parseCfdi, type Cfdi } from "@/lib/erp/cfdi";
import { classifyPdf, docTypeFor, type PdfClass, type PdfKind, type ProposedBill } from "@/lib/erp/expense-account";
import { createBrowserClient } from "@/lib/supabase/browser";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { ERP_PURCHASES } from "@/lib/i18n/phrases/erp-purchases";
import { money } from "../../../../sales/shared";
import { readSiplDoc, registerSiplDoc } from "../../../docs-actions";
import { loadExpenseAccount, registerExpenseAccount, skipCfdiPdfRead, type CgChoices } from "../../../expense-account-actions";
import { uploadPurchaseFile } from "../../../doc-pieces";
import { DOC_MAX_BYTES, fmtDate, guessDocType } from "../../../shared";
import type { CgData } from "./data";

type Sipl = { id: string; folio: string; supplier: string; po: string | null; containers: string | null; bl: string | null; pedimento: string | null };
type ExpenseType = { code: string; name: string };

/** Un archivo del ZIP ya analizado en el navegador. */
type FileItem = {
  name: string;
  bytes: Uint8Array;
  ext: "xml" | "pdf";
  cfdi?: Cfdi;
  cls?: PdfClass;
  /** Tipo de documento con que se guarda (null = sin tipo); undefined = no se guarda. */
  docType: string | null | undefined;
  save: boolean;
  notes: string | null;
};
type Ignored = { name: string; reason: "borrador" | "otro_cliente" | "sin_texto" | "no_cfdi" | "otro_formato" | "duplicado" };

const KIND_LABEL: Record<PdfKind | "xml" | "xml_agente", string> = {
  pedimento: "Pedimento pagado",
  pedimento_borrador: "Borrador del pedimento",
  cuenta_gastos: "Cuenta de gastos (PDF)",
  comprobante_pago: "Comprobante del anticipo",
  cfdi_pdf: "PDF de una factura",
  factura_sin_xml: "Factura sin XML",
  otro_maya: "Documento del embarque",
  otro_cliente: "De otro cliente",
  sin_texto: "Sin texto (imagen)",
  xml: "Factura (XML)",
  xml_agente: "Cuenta de gastos (XML)",
};
const READ_KINDS: PdfKind[] = ["pedimento", "cuenta_gastos", "comprobante_pago", "factura_sin_xml"];
/** Orden en la lista de archivos: lo que se registra primero, lo que no se guarda al final. */
const KIND_ORDER: (PdfKind | "xml")[] = ["xml", "pedimento", "cuenta_gastos", "comprobante_pago", "factura_sin_xml", "cfdi_pdf", "otro_maya", "sin_texto", "pedimento_borrador", "otro_cliente"];
/** Tipos que se pueden adivinar por el nombre de un PDF sin texto. */
const IMAGE_DOC_TYPES = ["bl", "certificado_origen", "aviso_arribo", "packing_list", "seguro", "despacho", "fotos_carga"];
const kindOf = (f: { ext: string; cls?: PdfClass }) => (f.ext === "xml" ? "xml" : f.cls!.kind);

/** Abre el ZIP (y los ZIP que trae dentro) y deja solo XML y PDF. */
async function unpack(files: File[]): Promise<{ items: { name: string; bytes: Uint8Array }[]; other: string[] }> {
  const { unzipSync } = await import("fflate");
  const items: { name: string; bytes: Uint8Array }[] = [];
  const other: string[] = [];
  const walk = (name: string, bytes: Uint8Array, depth: number) => {
    const base = name.split("/").pop() ?? name;
    const ext = base.toLowerCase().split(".").pop() ?? "";
    if (ext === "zip" && depth < 3) {
      const inner = unzipSync(bytes);
      for (const [n, b] of Object.entries(inner)) if (!n.endsWith("/") && !n.startsWith("__MACOSX")) walk(n, b, depth + 1);
    } else if (ext === "xml" || ext === "pdf") items.push({ name: base, bytes });
    else if (base && !base.startsWith(".")) other.push(base);
  };
  for (const f of files) walk(f.name, new Uint8Array(await f.arrayBuffer()), 0);
  return { items, other };
}

async function pdfText(bytes: Uint8Array): Promise<string> {
  try {
    const { extractText, getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(bytes.slice());
    const { text } = await extractText(pdf, { mergePages: true });
    return text;
  } catch {
    return "";
  }
}

export function ExpenseAccountView({ sipl, initial, expenseTypes, mayaRfcs, aiEnabled, canPay, canDocs }: {
  sipl: Sipl;
  initial: CgData;
  expenseTypes: ExpenseType[];
  mayaRfcs: string[];
  aiEnabled: boolean;
  canPay: boolean;
  canDocs: boolean;
}) {
  const tr = useTr(ERP_PURCHASES);
  const tl = useTrLoose(ERP_PURCHASES);
  const toast = useToast();
  const confirm = useConfirm();
  const router = useRouter();
  const [data, setData] = useState(initial);
  const hasSomething = initial.account.bills.length > 0 || !!initial.account.pedimento;
  const [phase, setPhase] = useState<"subir" | "archivos" | "leyendo" | "revisar">(hasSomething ? "revisar" : "subir");
  const [files, setFiles] = useState<FileItem[]>([]);
  const [ignored, setIgnored] = useState<Ignored[]>([]);
  const [progress, setProgress] = useState<{ done: number; total: number; label: string }>({ done: 0, total: 0, label: "" });
  const [busy, setBusy] = useState(false);
  const [pending, start] = useTransition();
  const input = useRef<HTMLInputElement>(null);
  const backHref = `/erp/purchases/sipl/${sipl.id}`;

  // ------------------------------------------------------------------ 1) analizar en el navegador
  async function analyze(list: File[]) {
    if (!list.length) return;
    setBusy(true);
    try {
      const { items, other } = await unpack(list);
      const ign: Ignored[] = other.map((name) => ({ name, reason: "otro_formato" }));
      const xmls: FileItem[] = [];
      for (const it of items.filter((x) => x.name.toLowerCase().endsWith(".xml"))) {
        const cfdi = parseCfdi(new TextDecoder().decode(it.bytes));
        if (!cfdi) ign.push({ name: it.name, reason: "no_cfdi" });
        else if (xmls.some((x) => x.cfdi?.uuid === cfdi.uuid)) ign.push({ name: it.name, reason: "duplicado" });
        else xmls.push({ name: it.name, bytes: it.bytes, ext: "xml", cfdi, docType: "factura_gasto", save: true, notes: `CFDI ${cfdi.uuid}` });
      }
      const uuids = new Set(xmls.map((x) => x.cfdi!.uuid));
      // RFC de MAYA: el de Sucursales o el receptor de los XML que dicen «MAYA STONE».
      const rfcs = Array.from(new Set([...mayaRfcs, ...xmls.filter((x) => /MAYA\s*STONE/i.test(x.cfdi!.receiver.name)).map((x) => x.cfdi!.receiver.rfc)]));
      const refs = [sipl.pedimento?.replace(/\D/g, "").slice(-7), ...(sipl.containers ?? "").split(/[,\s]+/), sipl.bl].filter((x): x is string => !!x && x.length >= 7);
      const texts = await Promise.all(items.filter((x) => x.name.toLowerCase().endsWith(".pdf")).map(async (it) => ({ it, text: await pdfText(it.bytes) })));
      // Primera pasada para conocer el pedimento; la segunda reconoce documentos que solo lo mencionan a él.
      const first = texts.map((t) => classifyPdf(t.text, uuids, { mayaRfcs: rfcs }));
      const peds = first.filter((c) => c.pedimento).map((c) => c.pedimento!.replace(/\D/g, "").slice(-7));
      const pdfs: FileItem[] = [];
      let paidSeen = false;
      // El pedimento pagado más reciente (por nombre) es el que se lee; los demás pagados se guardan sin leer.
      const order = texts.map((t, i) => ({ t, i })).sort((a, b) => b.t.it.name.localeCompare(a.t.it.name));
      for (const { t, i } of order) {
        let cls = first[i].kind === "otro_cliente" ? classifyPdf(t.text, uuids, { mayaRfcs: rfcs, refs: [...refs, ...peds] }) : first[i];
        if (cls.kind === "pedimento") {
          if (paidSeen) cls = { kind: "otro_maya", docType: null };
          paidSeen = true;
        }
        const docType = docTypeFor(cls);
        if (docType === undefined) {
          ign.push({ name: t.it.name, reason: cls.kind === "pedimento_borrador" ? "borrador" : cls.kind === "otro_cliente" ? "otro_cliente" : "sin_texto" });
        }
        pdfs.push({
          name: t.it.name, bytes: t.it.bytes, ext: "pdf", cls, docType, save: docType !== undefined,
          notes: cls.kind === "cfdi_pdf" || cls.kind === "cuenta_gastos" ? (cls.uuid ? `CFDI ${cls.uuid}` : null) : null,
        });
      }
      // El XML cuyo PDF es la cuenta de gastos es la factura del agente.
      const accountUuid = pdfs.find((p) => p.cls?.kind === "cuenta_gastos")?.cls?.uuid;
      for (const x of xmls) if (x.cfdi!.uuid === accountUuid) x.docType = "cuenta_gastos";
      // No volver a subir lo que ya está en la SIPL (mismo nombre).
      const existing = new Set(data.docs.map((d) => d.file_name));
      const all = [...xmls, ...pdfs]
        .map((f) => (existing.has(f.name) && f.save ? { ...f, save: false } : f))
        .sort((x, y) => KIND_ORDER.indexOf(kindOf(x)) - KIND_ORDER.indexOf(kindOf(y)) || x.name.localeCompare(y.name));
      for (const f of all) if (existing.has(f.name) && f.docType !== undefined) ign.push({ name: f.name, reason: "duplicado" });
      if (!all.some((f) => f.save)) {
        toast.error(tr("No se encontraron archivos nuevos de MAYA en lo que subiste."));
      }
      setFiles(all);
      setIgnored(ign);
      setPhase("archivos");
    } catch {
      toast.error(tr("No se pudo abrir el archivo. Revisa que sea el ZIP del agente."));
    } finally {
      setBusy(false);
    }
  }

  // ------------------------------------------------------------------ 2) guardar y leer
  async function saveAndRead() {
    const toSave = files.filter((f) => f.save && f.docType !== undefined);
    const tooBig = toSave.find((f) => f.bytes.length > DOC_MAX_BYTES);
    if (tooBig) return void toast.error(tr("«{name}» pesa más de 25 MB.", { name: tooBig.name }));
    setPhase("leyendo");
    const supabase = createBrowserClient();
    const toRead: string[] = [];
    let done = 0;
    const total = toSave.length;
    setProgress({ done, total, label: tr("Guardando documentos…") });
    const pending = [...toSave];
    const upload = async (f: FileItem) => {
      try {
        const type = f.ext === "xml" ? "application/xml" : "application/pdf";
        const file = new File([f.bytes.slice()], f.name, { type });
        const { path, mime } = await uploadPurchaseFile(supabase, sipl.id, file, tr);
        const r = await registerSiplDoc({ sipl_id: sipl.id, doc_type_code: f.docType ?? null, path, file_name: f.name, mime, size_bytes: file.size, notes: f.notes });
        if (!r.ok) throw new Error(r.error);
        if (r.data) {
          if (f.cls?.kind === "cfdi_pdf") await skipCfdiPdfRead(r.data.id);
          else if (f.cls && READ_KINDS.includes(f.cls.kind)) toRead.push(r.data.id);
        }
      } catch (e) {
        toast.error(e instanceof Error ? e.message : tr("No se pudo subir «{name}».", { name: f.name }));
      }
      const n = ++done;
      setProgress({ done: n, total, label: tr("Guardando documentos…") });
    };
    const uploader = async () => {
      while (pending.length) await upload(pending.shift()!);
    };
    await Promise.all([uploader(), uploader(), uploader()]);
    if (toRead.length && aiEnabled && canDocs) {
      let read = 0;
      setProgress({ done: 0, total: toRead.length, label: tr("Leyendo con IA el pedimento, la cuenta de gastos y el comprobante…") });
      // De 3 en 3: el pedimento es el que más tarda.
      const queue = [...toRead];
      const worker = async () => {
        while (queue.length) {
          const id = queue.shift()!;
          const r = await readSiplDoc(id);
          if (!r.ok) toast.error(r.error);
          const n = ++read;
          setProgress((p) => ({ ...p, done: n }));
        }
      };
      await Promise.all([worker(), worker(), worker()]);
    }
    const fresh = await loadExpenseAccount(sipl.id);
    if (fresh.ok && fresh.data) applyData(fresh.data);
    setPhase("revisar");
  }

  // ------------------------------------------------------------------ 3) revisar
  const a = data.account;
  const [types, setTypes] = useState<Record<string, string>>({});
  const [paidBy, setPaidBy] = useState<Record<string, boolean>>({});
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const defaults = (d: CgData) => ({
    tariffs: Object.fromEntries(d.lines.filter((l) => l.suggested != null).map((l) => [l.id, l.suggested!])) as Record<string, number>,
    payMode: (d.matchedAdvance ? "existente" : d.account.receipt?.amount ? "nuevo" : "ninguno") as "nuevo" | "existente" | "ninguno",
    bank: d.defaultBank ?? "",
    advance: d.matchedAdvance ?? d.advances[0]?.id ?? "",
  });
  const [tariffs, setTariffs] = useState<Record<string, number>>(() => defaults(initial).tariffs);
  const [payMode, setPayMode] = useState<"nuevo" | "existente" | "ninguno">(() => defaults(initial).payMode);
  const [bank, setBank] = useState<string>(() => defaults(initial).bank);
  const [advance, setAdvance] = useState<string>(() => defaults(initial).advance);
  /** Datos nuevos (después de leer): las propuestas vuelven a sus valores por defecto. */
  function applyData(d: CgData) {
    const x = defaults(d);
    setData(d);
    setTariffs(x.tariffs);
    setPayMode(x.payMode);
    setBank(x.bank);
    setAdvance(x.advance);
  }

  // Al recargar (después de leer), las propuestas nuevas toman sus valores por defecto.
  const lineTariff = (id: string) => (id in tariffs ? tariffs[id] : (data.lines.find((l) => l.id === id)?.suggested ?? 0));
  const billType = (b: ProposedBill) => types[b.key] ?? b.expenseType;
  const billPaidBy = (b: ProposedBill) => (b.isAgent ? false : paidBy[b.key] ?? b.paidByAgent);
  const usable = (b: ProposedBill) => b.state === "nueva" || b.state === "sin_xml";
  const included = a.bills.filter((b) => usable(b) && !skip.has(b.key));
  const ped = a.pedimento && !a.pedimento.registeredFolio ? a.pedimento : null;

  const totals = useMemo(() => {
    const third = a.bills.filter((b) => b.state !== "no_ingreso" && b.state !== "otro_receptor" && !b.isAgent && billPaidBy(b)).reduce((s, b) => s + b.total, 0);
    const paid = Math.round((third + (a.pedimento?.total ?? 0)) * 100) / 100;
    const fees = a.agentFees;
    const charges = Math.round((paid + fees) * 100) / 100;
    // El anticipo que dio MAYA para esta operación (comprobante o cuenta de gastos), aunque ya esté aplicado.
    const adv = a.receipt?.amount ?? a.account?.advances ?? (payMode === "existente" ? data.advances.find((x) => x.id === advance)?.amount ?? null : null);
    return { paid, fees, charges, adv, balance: adv == null ? null : Math.round((adv - charges) * 100) / 100, diff: a.account?.phxcc == null ? null : Math.round((a.account.phxcc - paid) * 100) / 100 };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [a, paidBy, payMode, advance, data.advances]);

  const reading = data.docs.filter((d) => d.read_status === "leyendo" && d.read_started_at && Date.now() - new Date(d.read_started_at).getTime() < 180_000);
  const failed = data.docs.filter((d) => d.read_status === "error");
  const canRegister = (included.length > 0 || !!ped) && !!a.agent && !reading.length && (payMode !== "nuevo" || !!bank) && (payMode !== "existente" || !!advance);

  async function register() {
    const n = included.length;
    const ok = await confirm({
      title: tr("¿Registrar la cuenta de gastos?"),
      body: (
        <ul className="list-disc space-y-1 pl-5 text-left text-sm">
          {n > 0 && <li>{n === 1 ? tr("1 factura de gasto") : tr("{n} facturas de gasto", { n })}</li>}
          {ped && <li>{tr("Impuestos del pedimento {n} ({t})", { n: ped.number ?? "—", t: money(ped.total, "MXN") })}</li>}
          {payMode === "nuevo" && a.receipt?.amount != null && <li>{tr("Anticipo al agente de {t}, aplicado a sus cargos", { t: money(a.receipt.amount, "MXN") })}</li>}
          {payMode === "existente" && <li>{tr("Se aplica el anticipo ya registrado a sus cargos")}</li>}
        </ul>
      ),
      confirmLabel: tr("Registrar"),
    });
    if (!ok) return;
    const choices: CgChoices = {
      types: Object.fromEntries(a.bills.map((b) => [b.key, billType(b)])),
      paidBy: Object.fromEntries(a.bills.map((b) => [b.key, billPaidBy(b)])),
      skip: [...skip],
      tariffs: Object.fromEntries(data.lines.map((l) => [l.id, lineTariff(l.id)]).filter(([, v]) => Number(v) > 0)),
      payment: payMode === "nuevo" ? { mode: "nuevo", bank_account_id: bank } : payMode === "existente" ? { mode: "existente", payment_id: advance } : { mode: "ninguno" },
    };
    start(async () => {
      const r = await registerExpenseAccount(sipl.id, choices);
      if (!r.ok) return void toast.error(r.error);
      // El pedimento también es una factura de gasto (del agente): no se cuenta como factura del ZIP.
      const bills = Math.max(0, (r.data?.bills.length ?? 0) - (ped ? 1 : 0));
      toast.ok(
        r.data?.payment
          ? tr("Cuenta de gastos registrada: {n} facturas, pedimento y anticipo {p}", { n: bills, p: r.data.payment })
          : tr("Cuenta de gastos registrada: {n} facturas", { n: bills }),
      );
      router.push(backHref);
      router.refresh();
    });
  }

  async function retry(id: string) {
    setBusy(true);
    const r = await readSiplDoc(id);
    if (!r.ok) toast.error(r.error);
    const fresh = await loadExpenseAccount(sipl.id);
    if (fresh.ok && fresh.data) applyData(fresh.data);
    setBusy(false);
  }

  // ------------------------------------------------------------------ dibujo
  const m = (v: number | null | undefined) => (v == null ? "—" : money(v, "MXN"));
  const lead = [sipl.po && tr("OC {f}", { f: sipl.po }), sipl.supplier, sipl.containers].filter(Boolean).join(" · ");
  const header = (actions?: React.ReactNode) => (
    <PageHeader
      back={{ href: backHref, label: tr("SIPL {folio}", { folio: sipl.folio }) }}
      title={tr("Registrar cuenta de gastos")}
      lead={lead}
      actions={actions}
    />
  );
  const picker = (
    <input
      ref={input}
      type="file"
      multiple
      accept=".zip,.xml,.pdf,application/zip,application/pdf,text/xml,application/xml"
      className="hidden"
      onChange={(e) => {
        const list = Array.from(e.target.files ?? []);
        e.target.value = "";
        void analyze(list);
      }}
    />
  );

  if (phase === "subir") {
    return (
      <div className="space-y-5">
        {header(hasSomething ? <Button variant="secondary" onClick={() => setPhase("revisar")}>{tr("Ver lo leído")}</Button> : undefined)}
        {picker}
        <section className="rounded-(--radius-card) border border-(--border-card) bg-white p-6 shadow-(--shadow-card)">
          <button
            type="button"
            disabled={busy}
            onClick={() => input.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              void analyze(Array.from(e.dataTransfer.files));
            }}
            className="flex w-full flex-col items-center gap-2 rounded-2xl border-[1.5px] border-dashed border-(--border-card) px-6 py-14 text-center hover:border-(--ink-muted) disabled:opacity-60"
          >
            <span className="text-base font-medium text-(--ink)">{busy ? tr("Abriendo y revisando los archivos…") : tr("Arrastra aquí el ZIP del agente o haz clic")}</span>
            <span className="max-w-xl text-sm text-(--ink-muted)">
              {tr("También puedes subir los XML y PDF sueltos. Se reconocen las facturas, el pedimento pagado, la cuenta de gastos y el comprobante del anticipo; los borradores y los documentos de otros clientes no se guardan.")}
            </span>
          </button>
        </section>
      </div>
    );
  }

  if (phase === "archivos") {
    const saving = files.filter((f) => f.save && f.docType !== undefined);
    const label = (f: FileItem) => (f.ext === "xml" ? (f.docType === "cuenta_gastos" ? KIND_LABEL.xml_agente : KIND_LABEL.xml) : KIND_LABEL[f.cls!.kind]);
    const tone = (f: FileItem) =>
      f.docType === undefined ? (f.cls?.kind === "otro_cliente" ? "danger" : "neutral") : f.cls?.kind === "pedimento" || f.docType === "cuenta_gastos" || f.cls?.kind === "comprobante_pago" ? "info" : f.cls?.kind === "factura_sin_xml" ? "warning" : "neutral";
    return (
      <div className="space-y-5">
        {header(
          <>
            <Button variant="secondary" onClick={() => setPhase("subir")}>{tr("Cambiar archivo")}</Button>
            <Button disabled={!saving.length} onClick={() => void saveAndRead()}>
              {saving.length === 1 ? tr("Guardar 1 documento y leer") : tr("Guardar {n} documentos y leer", { n: saving.length })}
            </Button>
          </>,
        )}
        <SectionCard title={tr("Archivos del ZIP")} sub={tr("Marca los que se guardan en la SIPL. Los que no se reconocen quedan sin marcar; revísalos antes de seguir.")}>
          <Table>
            <THead>
              <tr>
                <TH className="w-12">{tr("Guardar")}</TH>
                <TH>{tr("Archivo")}</TH>
                <TH>{tr("Qué es")}</TH>
                <TH>{tr("Detalle")}</TH>
              </tr>
            </THead>
            <tbody>
              {files.map((f, i) => (
                <TR key={f.name + i}>
                  <TD>
                    <Checkbox
                      checked={f.save}
                      label={<span className="sr-only">{tr("Guardar {name}", { name: f.name })}</span>}
                      onChange={(e) => setFiles((prev) => prev.map((x, j) => (j === i ? { ...x, save: e.target.checked, docType: x.docType === undefined ? guessDocType(x.name, IMAGE_DOC_TYPES) : x.docType } : x)))}
                    />
                  </TD>
                  <TD className="max-w-80 truncate" title={f.name}>{f.name}</TD>
                  <TD><Badge tone={tone(f)}>{tl(label(f))}</Badge></TD>
                  <TD className="text-xs text-(--ink-muted)">
                    {f.cfdi
                      ? `${f.cfdi.issuer.name} · ${f.cfdi.number} · ${money(f.cfdi.total, f.cfdi.currency)}`
                      : f.cls?.kind === "pedimento_borrador"
                        ? tr("Sin pago: no se usa")
                        : f.cls?.kind === "otro_cliente"
                          ? tr("No menciona a MAYA ni al embarque")
                          : f.cls?.kind === "sin_texto"
                            ? tr("Es una imagen: márcalo si es de este embarque")
                            : f.cls?.kind === "factura_sin_xml"
                              ? tr("Se lee con IA; pide el XML al agente")
                              : READ_KINDS.includes(f.cls!.kind)
                                ? tr("Se lee con IA")
                                : ""}
                  </TD>
                </TR>
              ))}
            </tbody>
          </Table>
          {ignored.some((x) => x.reason === "otro_formato" || x.reason === "no_cfdi") && (
            <p className="mt-3 text-xs text-(--ink-muted)">
              {tr("No se usan: {list}", { list: ignored.filter((x) => x.reason === "otro_formato" || x.reason === "no_cfdi").map((x) => x.name).join(", ") })}
            </p>
          )}
        </SectionCard>
      </div>
    );
  }

  if (phase === "leyendo") {
    const pct = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;
    return (
      <div className="space-y-5">
        {header()}
        <section className="rounded-(--radius-card) border border-(--border-card) bg-white p-8 text-center shadow-(--shadow-card)">
          <p className="text-base font-medium text-(--ink)">{progress.label}</p>
          <p className="mt-1 text-sm text-(--ink-muted)">{tr("{a} de {b}", { a: progress.done, b: progress.total })}</p>
          <span className="mx-auto mt-4 block h-2 w-80 max-w-full overflow-hidden rounded-full bg-(--surface-subtle)">
            <span className="block h-full rounded-full bg-(--maya-neutral-black) transition-[width]" style={{ width: `${pct}%` }} />
          </span>
          <p className="mt-4 text-xs text-(--ink-muted)">{tr("No cierres esta página. El pedimento puede tardar hasta un minuto.")}</p>
        </section>
      </div>
    );
  }

  // ------------------------------------------------------------------ revisar
  const notices: React.ReactNode[] = [];
  for (const w of a.warnings) notices.push(<Notice key={w} tone="warning" title={tl(w)} />);
  for (const d of failed)
    notices.push(
      <Notice key={d.id} tone="danger" title={tr("No se pudo leer «{name}»", { name: d.file_name })} action={canDocs && aiEnabled ? <Button variant="secondary" size="sm" disabled={busy} onClick={() => void retry(d.id)}>{tr("Reintentar")}</Button> : undefined}>
        {d.read_error}
      </Notice>,
    );
  const noXml = a.bills.filter((b) => b.state === "sin_xml");
  for (const b of noXml) notices.push(<Notice key={`nx-${b.key}`} tone="warning" title={tr("{n} sin XML", { n: b.number })}>{tr("Se leyó del PDF. Pide el XML al agente; puedes subirlo después.")}</Notice>);
  const withheld = a.bills.filter((b) => b.state === "retencion");
  for (const b of withheld) notices.push(<Notice key={`r-${b.key}`} tone="warning" title={tr("{n} trae retención", { n: b.number })}>{tr("No se registra aquí: captúrala en Facturas de gasto.")}</Notice>);
  const others = ignored.filter((x) => x.reason === "otro_cliente");
  if (others.length) notices.push(<Notice key="oc" tone="danger" title={others.length === 1 ? tr("1 documento de otro cliente") : tr("{n} documentos de otro cliente", { n: others.length })}>{tr("No se guardaron: {list}. Avisa al agente.", { list: others.map((x) => x.name).join(", ") })}</Notice>);
  const drafts = ignored.filter((x) => x.reason === "borrador");
  if (drafts.length) notices.push(<Notice key="dr" tone="info" title={drafts.length === 1 ? tr("1 borrador del pedimento ignorado") : tr("{n} borradores del pedimento ignorados", { n: drafts.length })}>{tr("No tienen pago; se usa el pedimento pagado.")}</Notice>);
  if (totals.diff != null && Math.abs(totals.diff) > 0.5) {
    notices.push(<Notice key="diff" tone="warning" title={tr("La cuenta de gastos no cuadra por {d}", { d: m(totals.diff) })}>{tr("Pagos por tu cuenta según el agente: {a}; encontrados: {b}. Puede faltar una factura.", { a: m(a.account!.phxcc), b: m(totals.paid) })}</Notice>);
  } else if (totals.diff != null) {
    notices.push(<Notice key="ok" tone="ok" title={tr("Todo cuadra")}>{tr("Cuenta de gastos = facturas pagadas por el agente + pedimento ({t}).", { t: m(totals.paid) })}</Notice>);
  }
  if (reading.length) notices.unshift(<Notice key="rd" tone="info" title={tr("Leyendo {n} documentos…", { n: reading.length })}>{tr("Espera a que termine para registrar.")}</Notice>);

  const stateBadge = (b: ProposedBill) =>
    b.state === "registrada" ? <Badge tone="neutral">{tr("Registrada · {f}", { f: b.registeredFolio ?? "" })}</Badge>
    : b.state === "sin_xml" ? <Badge tone="warning">{tr("Sin XML")}</Badge>
    : b.state === "retencion" ? <Badge tone="warning">{tr("Con retención")}</Badge>
    : b.state === "otro_receptor" ? <Badge tone="danger">{tr("No es a MAYA")}</Badge>
    : b.state === "no_ingreso" ? <Badge tone="neutral">{tr("No es factura de ingreso")}</Badge>
    : skip.has(b.key) ? <Badge tone="neutral">{tr("No se registra")}</Badge>
    : <Badge tone="ok">{tr("Nueva")}</Badge>;

  const nRegister = included.length;
  const nothingLeft = nRegister === 0 && !ped && a.bills.every((b) => !usable(b));
  const registerLabel = ped
    ? nRegister === 0 ? tr("Registrar el pedimento") : nRegister === 1 ? tr("Registrar 1 factura y el pedimento") : tr("Registrar {n} facturas y el pedimento", { n: nRegister })
    : nRegister === 1 ? tr("Registrar 1 factura") : tr("Registrar {n} facturas", { n: nRegister });

  return (
    <div className="space-y-5">
      {picker}
      {header(
        <>
          <Button variant="secondary" onClick={() => setPhase("subir")}>{tr("Subir más archivos")}</Button>
          {nothingLeft ? (
            <Button disabled>{tr("Ya está registrada")}</Button>
          ) : (
            <Button disabled={!canRegister || pending} onClick={() => void register()}>{pending ? tr("Registrando…") : registerLabel}</Button>
          )}
        </>,
      )}

      {nothingLeft && (
        <Notice tone="ok" title={tr("Esta cuenta de gastos ya está registrada")}>
          {tr("Las facturas, el pedimento y el anticipo están en «Fletes y gastos» y en Pagos a proveedores. Si llega otra factura del agente, súbela con «Subir más archivos».")}
        </Notice>
      )}
      <KpiRow>
        <Kpi label={tr("Pedimento")} value={<span className="text-lg tabular-nums">{a.pedimento?.number ?? "—"}</span>} context={a.pedimento ? [a.pedimento.paidOn && tr("Pagado {d}", { d: fmtDate(a.pedimento.paidOn) }), a.pedimento.fx && tr("TC {fx}", { fx: a.pedimento.fx })].filter(Boolean).join(" · ") : tr("Sin pedimento pagado")} attention={!a.pedimento} />
        <Kpi label={tr("Agente aduanal")} value={<span className="block whitespace-normal text-base leading-snug" title={a.agent?.name}>{a.agent?.name ?? "—"}</span>} context={a.agent?.rfc ?? tr("Falta la factura del agente")} attention={!a.agent} />
        <Kpi label={tr("Cargos del agente")} value={m(totals.charges)} context={tr("Pagos por tu cuenta + honorarios")} />
        <Kpi
          label={totals.balance != null && totals.balance < 0 ? tr("Saldo a cargo de MAYA") : tr("Saldo a favor de MAYA")}
          value={totals.balance == null ? "—" : m(Math.abs(totals.balance))}
          context={totals.adv == null ? tr("Sin anticipo") : tr("Anticipo {a} − cargos", { a: m(totals.adv) })}
          attention={totals.balance != null && totals.balance !== 0}
        />
      </KpiRow>

      {/* Dos columnas solo si cabe la tabla completa; si no, el pago y los avisos van abajo en dos columnas. */}
      <div className="@container">
      <div className="grid gap-5 @7xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 space-y-5">
          <SectionCard title={tr("Facturas (CFDI)")} sub={tr("Una factura de gasto por cada CFDI. El IVA va aparte (acreditable) y no suma al costo.")}>
            {a.bills.length === 0 ? (
              <p className="py-6 text-center text-sm text-(--ink-muted)">{tr("No hay facturas. Sube los XML del agente.")}</p>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <THead>
                    <tr>
                      <TH className="w-10" />
                      <TH>{tr("Proveedor · folio")}</TH>
                      <TH>{tr("Tipo de gasto")}</TH>
                      <TH className="text-right">{tr("Subtotal")}</TH>
                      <TH className="text-right">{tr("IVA")}</TH>
                      <TH className="text-right">{tr("Total")}</TH>
                      <TH>{tr("Estado")}</TH>
                    </tr>
                  </THead>
                  <tbody>
                    {a.bills.map((b) => {
                      const can = usable(b);
                      const on = can && !skip.has(b.key);
                      return (
                        <TR key={b.key} className={cn(!on && "opacity-60")}>
                          <TD>
                            {can && (
                              <Checkbox
                                checked={on}
                                label={<span className="sr-only">{tr("Registrar {n}", { n: b.number })}</span>}
                                onChange={(e) => setSkip((s) => { const n = new Set(s); if (e.target.checked) n.delete(b.key); else n.add(b.key); return n; })}
                              />
                            )}
                          </TD>
                          <TD className="min-w-64">
                            <div className="font-medium text-(--ink)">{b.vendor.name}</div>
                            <div className="flex flex-wrap items-center gap-x-1.5 text-xs text-(--ink-muted)">
                              <span>{b.number} · {fmtDate(b.date)}</span>
                              {b.isAgent ? (
                                <span>· {tr("factura del agente")}</span>
                              ) : can ? (
                                <select
                                  className="rounded-md bg-transparent py-0.5 text-xs text-(--ink-muted) underline decoration-dotted underline-offset-2 hover:text-(--ink)"
                                  value={billPaidBy(b) ? "agente" : "maya"}
                                  aria-label={tr("Quién la pagó")}
                                  onChange={(e) => setPaidBy((p) => ({ ...p, [b.key]: e.target.value === "agente" }))}
                                >
                                  <option value="agente">{tr("la pagó el agente")}</option>
                                  <option value="maya">{tr("la paga MAYA")}</option>
                                </select>
                              ) : null}
                            </div>
                          </TD>
                          <TD>
                            <Select className="h-9 w-56 text-table" value={billType(b)} disabled={!on} onChange={(e) => setTypes((t) => ({ ...t, [b.key]: e.target.value }))}>
                              {expenseTypes.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}
                            </Select>
                          </TD>
                          <TD className="text-right tabular-nums">{money(b.subtotal, b.currency)}</TD>
                          <TD className="text-right tabular-nums text-(--ink-muted)">{money(b.iva, b.currency)}</TD>
                          <TD className="text-right font-medium tabular-nums">{money(b.total, b.currency)}</TD>
                          <TD>{stateBadge(b)}</TD>
                        </TR>
                      );
                    })}
                  </tbody>
                </Table>
              </div>
            )}
          </SectionCard>

          <SectionCard title={tr("Impuestos del pedimento")} sub={tr("Se registran como gasto del agente (los pagó por tu cuenta). El IVA de importación es acreditable: no suma al costo.")}>
            {!a.pedimento ? (
              <p className="py-6 text-center text-sm text-(--ink-muted)">{tr("No se encontró el pedimento pagado. Súbelo para registrar los impuestos.")}</p>
            ) : (
              <>
                {a.pedimento.registeredFolio && <Notice tone="info" title={tr("Ya registrado en el gasto {f}", { f: a.pedimento.registeredFolio })} className="mb-3" />}
                <Table>
                  <THead>
                    <tr>
                      <TH>{tr("Concepto")}</TH>
                      <TH>{tr("Tipo de gasto")}</TH>
                      <TH className="text-right">{tr("Importe")}</TH>
                      <TH>{tr("Va al costo")}</TH>
                    </tr>
                  </THead>
                  <tbody>
                    {[
                      { k: "dta", l: tr("DTA"), t: tr("DTA y prevalidación"), v: a.pedimento.dta, c: true },
                      { k: "prv", l: tr("Prevalidación (PRV)"), t: tr("DTA y prevalidación"), v: a.pedimento.prv, c: true },
                      { k: "igi", l: tr("IGI"), t: tr("IGI (por fracción)"), v: a.pedimento.igi, c: true },
                      { k: "other", l: tr("Otras contribuciones"), t: tr("DTA y prevalidación"), v: a.pedimento.other, c: true },
                      { k: "iva", l: tr("IVA de importación (incluye el IVA del PRV)"), t: tr("IVA de importación"), v: a.pedimento.iva, c: false },
                    ]
                      .filter((r) => r.v > 0 || r.k === "igi")
                      .map((r) => (
                        <TR key={r.k}>
                          <TD>{r.l}</TD>
                          <TD className={cn(!r.c && "text-(--ink-muted)")}>{r.t}</TD>
                          <TD className="text-right tabular-nums">{m(r.v)}</TD>
                          <TD><Badge tone={r.c ? "ok" : "neutral"}>{r.c ? tr("Sí") : tr("No")}</Badge></TD>
                        </TR>
                      ))}
                    <TR>
                      <TD className="font-medium">{tr("Total pagado")}</TD>
                      <TD />
                      <TD className="text-right font-medium tabular-nums">{m(a.pedimento.total)}</TD>
                      <TD />
                    </TR>
                  </tbody>
                </Table>
              </>
            )}
          </SectionCard>

          {ped && ped.partidas.length > 0 && data.lines.length > 0 && (
            <SectionCard title={tr("Fracción e IGI por renglón de la SIPL")} sub={tr("Tomados de las partidas del pedimento. Se usan para repartir el IGI en el costo final.")}>
              <Table>
                <THead>
                  <tr>
                    <TH>{tr("Renglón de la SIPL")}</TH>
                    <TH>{tr("Hoy")}</TH>
                    <TH>{tr("Partida del pedimento")}</TH>
                  </tr>
                </THead>
                <tbody>
                  {data.lines.map((l) => (
                    <TR key={l.id}>
                      <TD className="min-w-56">{l.description}</TD>
                      <TD className="whitespace-nowrap text-xs text-(--ink-muted)">
                        {l.tariff_code ? `${l.tariff_code}${l.igi_rate != null ? ` · ${Math.round(l.igi_rate * 1000) / 10}%` : ""}` : "—"}
                      </TD>
                      <TD>
                        <Select className="h-9 w-full min-w-72 text-table" value={String(lineTariff(l.id))} onChange={(e) => setTariffs((t) => ({ ...t, [l.id]: Number(e.target.value) }))}>
                          <option value="0">{tr("No cambiar")}</option>
                          {ped.partidas.map((p) => (
                            <option key={p.seq} value={p.seq} disabled={!p.fraction}>
                              {`${p.seq} · ${p.fraction ?? "—"} · ${p.rate == null ? "—" : p.rate === 0 ? tr("exenta") : `${p.rate}%`} · ${p.description.slice(0, 40)}`}
                            </option>
                          ))}
                        </Select>
                      </TD>
                    </TR>
                  ))}
                </tbody>
              </Table>
            </SectionCard>
          )}
        </div>

        <div className="grid min-w-0 content-start gap-5 @3xl:grid-cols-2 @7xl:grid-cols-1">
          <SectionCard title={tr("Pago al agente")} sub={a.receipt ? tr("Comprobante leído del ZIP") : tr("No vino comprobante del anticipo")}>
            <Totals
              rows={[
                { key: "a", label: a.receipt?.date ? tr("Anticipo {d}", { d: fmtDate(a.receipt.date) }) : tr("Anticipo"), value: m(totals.adv) },
                { key: "b", label: tr("Pagos hechos por tu cuenta"), value: `− ${m(totals.paid)}` },
                { key: "c", label: tr("Honorarios del agente"), value: `− ${m(totals.fees)}` },
                { key: "d", label: totals.balance != null && totals.balance < 0 ? tr("Saldo a cargo de MAYA") : tr("Saldo a favor de MAYA"), value: totals.balance == null ? "—" : m(Math.abs(totals.balance)), kind: "total" },
              ]}
            />
            <div className="mt-4 space-y-3 border-t border-(--border-card) pt-4">
              {!canPay ? (
                <p className="text-xs text-(--ink-muted)">{tr("El anticipo lo registra Cuentas por pagar. Las facturas quedan por pagar al agente y a cada proveedor.")}</p>
              ) : (
                <>
                  <Select className="h-10 w-full text-table" value={payMode} aria-label={tr("Anticipo")} onChange={(e) => setPayMode(e.target.value as typeof payMode)}>
                    {a.receipt?.amount != null && !data.matchedAdvance && <option value="nuevo">{tr("Registrar el anticipo del comprobante")}</option>}
                    {data.advances.length > 0 && <option value="existente">{tr("Usar un anticipo ya registrado")}</option>}
                    <option value="ninguno">{tr("No registrar el pago ahora")}</option>
                  </Select>
                  {payMode === "nuevo" &&
                    (data.banks.length === 0 ? (
                      <Notice tone="warning" title={tr("No hay cuentas bancarias en pesos")}>{tr("Dalas de alta en Contabilidad → Bancos.")}</Notice>
                    ) : (
                      <Select className="h-10 w-full text-table" value={bank} aria-label={tr("Cuenta de donde salió")} onChange={(e) => setBank(e.target.value)}>
                        <option value="">{tr("¿De qué cuenta salió?")}</option>
                        {data.banks.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
                      </Select>
                    ))}
                  {payMode === "existente" && (
                    <Select className="h-10 w-full text-table" value={advance} aria-label={tr("Anticipo registrado")} onChange={(e) => setAdvance(e.target.value)}>
                      {data.advances.map((x) => (
                        <option key={x.id} value={x.id}>{`${x.folio} · ${fmtDate(x.paid_on)} · ${tr("por aplicar {t}", { t: m(x.unapplied) })}`}</option>
                      ))}
                    </Select>
                  )}
                  <p className="text-xs text-(--ink-muted)">
                    {payMode === "ninguno"
                      ? tr("Las facturas quedan por pagar.")
                      : tr("Se aplica a las facturas del agente, a las que pagó por tu cuenta y al pedimento. Lo que sobre queda como anticipo ligado a esta SIPL.")}
                  </p>
                </>
              )}
            </div>
          </SectionCard>

          <SectionCard title={tr("Revisa antes de registrar")}>
            <div className="space-y-3">{notices.length ? notices : <p className="text-sm text-(--ink-muted)">{tr("Nada pendiente.")}</p>}</div>
          </SectionCard>

          <SectionCard title={tr("Documentos de la cuenta de gastos")} sub={tr("Se guardaron en Documentos del embarque")}>
            <ul className="space-y-1.5 text-table text-(--ink)">
              {data.docs.map((d) => (
                <li key={d.id} className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate" title={d.file_name}>{d.file_name}</span>
                  {d.read_status === "error" ? <Badge tone="danger">{tr("No se leyó")}</Badge> : d.read_status === "aplicado" ? <Badge tone="neutral">{tr("Usado")}</Badge> : d.read_status === "leido" ? <Badge tone="ok">{tr("Leído")}</Badge> : null}
                </li>
              ))}
            </ul>
          </SectionCard>
        </div>
      </div>
      </div>
    </div>
  );
}
