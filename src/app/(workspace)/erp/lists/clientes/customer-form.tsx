"use client";

import { DuplicateHint } from "@/components/crm/duplicate-hint";
import { usePathname, useRouter } from "next/navigation";
import { scopeHref } from "@/lib/space-routes";
import { useMemo, useState, useTransition } from "react";
import { Checkbox, Combobox, DocColumn, DocColumns, Field, Input, Notice, SaveBar, Select, Textarea, cn, useToast } from "@/components/ui";
import { SEGMENT_LABEL, PROJECT_TYPE_LABEL, FULFILLMENT_LABEL } from "../../sales/orders-shared";
import { saveCustomer } from "./actions";
import { DOC_DELIVERY_LABEL, PRICE_LEVELS, TAX_EXEMPT_LABEL, type Address, type CustomerRow } from "./shared";
import { useTr } from "@/lib/i18n/client";
import { ERP_LISTS } from "@/lib/i18n/phrases/erp-lists";

type Opt = { id: string; name: string };
type Addr = { street: string; ext_number: string; int_number: string; neighborhood: string; city: string; state: string; postal_code: string };
const emptyAddr: Addr = { street: "", ext_number: "", int_number: "", neighborhood: "", city: "", state: "", postal_code: "" };
const toAddr = (a: Address | null | undefined): Addr => (a ? { street: a.street ?? "", ext_number: a.ext_number ?? "", int_number: a.int_number ?? "", neighborhood: a.neighborhood ?? "", city: a.city ?? "", state: a.state ?? "", postal_code: a.postal_code ?? "" } : { ...emptyAddr });
const s = (v: string | number | null | undefined) => (v === null || v === undefined ? "" : String(v));

/** Tarjeta del formulario (mismo molde que los documentos). */
const CARD = "min-w-0 scroll-mt-6 rounded-(--radius-card) border border-(--border-card) bg-white p-5 shadow-(--shadow-card)";
const sameAddr = (a: Addr, b: Addr) => (Object.keys(a) as (keyof Addr)[]).every((k) => a[k].trim() === b[k].trim());
const emptyAddrValue = (a: Addr) => Object.values(a).every((x) => !x.trim());

/**
 * Alta y edición de cliente con el molde de documento (ADR-105): tarjetas Cliente, Contacto, Facturación (datos
 * fiscales y dirección; envío igual o distinto), Ventas, Controles, Crédito (solo Crédito y cobranza) y Notas; a la
 * derecha «Antes de guardar» dice qué falta. Guardar con la barra de cambios.
 */
export function CustomerForm({
  initial,
  billing,
  shipping,
  types,
  branches,
  terms,
  taxes,
  sellers,
  people,
  parents,
  userId,
  canCredit,
  canReassign,
}: {
  initial: CustomerRow | null;
  billing: Address | null;
  shipping: Address | null;
  types: Opt[];
  branches: { id: string; code: string; name: string }[];
  terms: { code: string; name: string }[];
  taxes: { code: string; name: string }[];
  sellers: Opt[];
  /** Todas las personas: para mostrar al vendedor actual aunque no esté en el equipo de ventas. */
  people?: Opt[];
  parents: Opt[];
  userId: string;
  canCredit: boolean;
  canReassign: boolean;
}) {
  const tr = useTr(ERP_LISTS);
  const toast = useToast();
  const router = useRouter();
  const pathname = usePathname();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const i = initial;
  const [v, setV] = useState({
    legal_name: s(i?.legal_name), trade_name: s(i?.trade_name), kind: i?.kind ?? "empresa", account_type_id: s(i?.account_type_id),
    parent_account_id: s(i?.parent_account_id), referred_by: s(i?.referred_by),
    phone_e164: s(i?.phone_e164), phone_secondary: s(i?.phone_secondary), mobile: s(i?.mobile), email: s(i?.email),
    accounting_email: s(i?.accounting_email), website: s(i?.website),
    rfc: s(i?.rfc), tax_regime: s(i?.tax_regime), cfdi_use: s(i?.cfdi_use), fiscal_postal_code: s(i?.fiscal_postal_code),
    branch_id: s(i?.branch_id ?? branches[0]?.id), is_multi_location: i?.is_multi_location ?? false, is_generic: i?.is_generic ?? false,
    owner_id: s(i?.owner_id ?? userId), secondary_owner_id: s(i?.secondary_owner_id), project_manager_id: s(i?.project_manager_id),
    price_level: i?.price_level ?? "lista", tax_code: s(i?.tax_code ?? "IVA16"), tax_exempt: i?.tax_exempt ?? false, tax_exempt_reason: s(i?.tax_exempt_reason),
    payment_terms_code: s(i?.payment_terms_code ?? "contado"), lead_source: s(i?.lead_source), end_use_segment: s(i?.end_use_segment),
    default_project_type: i?.default_project_type ?? "stock", default_fulfillment: i?.default_fulfillment ?? "entrega",
    po_required: i?.po_required ?? false, finance_charges: i?.finance_charges ?? true, doc_delivery: s(i?.doc_delivery),
    preferred_currency: i?.preferred_currency ?? "MXN", customer_since: s(i?.customer_since ?? new Date().toLocaleDateString("en-CA", { timeZone: "America/Mexico_City" })),
    sales_alert_note: s(i?.sales_alert_note), delivery_instructions: s(i?.delivery_instructions), notes: s(i?.notes),
    is_customer: i?.is_customer ?? true, is_specifier: i?.is_specifier ?? false,
  });
  const [credit, setCredit] = useState({
    credit_limit: s(i?.credit_limit ?? 0), credit_currency: s(i?.credit_currency ?? "MXN"), credit_days: s(i?.credit_days ?? 0), hold_days: s(i?.hold_days ?? 0),
    credit_blocked: i?.credit_blocked ?? false, credit_lock_exempt: i?.credit_lock_exempt ?? false, sales_lock_note: s(i?.sales_lock_note), collection_notes: s(i?.collection_notes),
  });
  const [bill, setBill] = useState<Addr>(toAddr(billing));
  const [ship, setShip] = useState<Addr>(toAddr(shipping));
  // Envío igual que facturación: sin dirección de envío, o la misma.
  const [sameShip, setSameShip] = useState(() => !shipping || emptyAddrValue(toAddr(shipping)) || sameAddr(toAddr(shipping), toAddr(billing)));
  const [start0] = useState(() => JSON.stringify({ v, credit, bill, ship, sameShip }));
  const dirty = useMemo(() => JSON.stringify({ v, credit, bill, ship, sameShip }) !== start0, [v, credit, bill, ship, sameShip, start0]);

  const t = (k: keyof typeof v) => ({ value: v[k] as string, onChange: (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value })) });
  const c = (k: keyof typeof v) => ({ checked: v[k] as boolean, onChange: (e: { target: { checked: boolean } }) => setV((x) => ({ ...x, [k]: e.target.checked })) });
  const cr = (k: keyof typeof credit) => ({ value: credit[k] as string, onChange: (e: { target: { value: string } }) => setCredit((x) => ({ ...x, [k]: e.target.value })) });

  const submit = () =>
    start(async () => {
      setError(null);
      const r = await saveCustomer(i?.id ?? null, { ...v, billing: bill, shipping: sameShip ? bill : ship, credit: canCredit ? { ...credit } : null });
      if (!r.ok) {
        setError(r.error);
        return void toast.error(r.error);
      }
      toast.ok(i ? tr("Cliente actualizado") : tr("Cliente dado de alta"));
      // Se queda en el espacio desde el que se editó (CRM → /crm/cuentas, ERP → /erp/lists/clientes).
      router.push(scopeHref(`/erp/lists/clientes/${r.data!.id}`, pathname));
      router.refresh();
    });

  const discard = () => {
    if (!i) return router.push(scopeHref("/erp/lists/clientes", pathname));
    const s0 = JSON.parse(start0) as { v: typeof v; credit: typeof credit; bill: Addr; ship: Addr; sameShip: boolean };
    setV(s0.v);
    setCredit(s0.credit);
    setBill(s0.bill);
    setShip(s0.ship);
    setSameShip(s0.sameShip);
    setError(null);
  };

  const hasContact = !!(v.phone_e164.trim() || v.mobile.trim() || v.email.trim());
  const fiscalOk = v.is_generic || !!(v.rfc.trim() && v.tax_regime.trim() && v.fiscal_postal_code.trim());
  const checks: { ok: boolean; label: string; hint?: string }[] = [
    { ok: !!v.legal_name.trim(), label: tr("Nombre (obligatorio)") },
    ...(!v.is_customer && !v.is_specifier && !i?.is_supplier ? [{ ok: false, label: tr("Marca si es cliente, especificador o los dos") }] : []),
    { ok: !!(v.owner_id && v.payment_terms_code), label: tr("Vendedor y condiciones") },
    { ok: hasContact, label: tr("Teléfono o correo") },
    { ok: fiscalOk, label: tr("RFC, régimen y CP fiscal"), hint: fiscalOk ? undefined : tr("Se puede guardar sin ellos; para facturar hacen falta.") },
  ];

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <DocColumns>
        <DocColumn>
          {/* Cliente */}
          <Section title={tr("Cliente")} className="max-lg:order-1">
            <Field label={tr("Nombre o razón social *")} htmlFor="c-legal" className="sm:col-span-2"><Input id="c-legal" required maxLength={200} {...t("legal_name")} /></Field>
            <Field label={tr("Nombre comercial")} htmlFor="c-trade" hint={tr("El que se ve en listas y documentos.")}><Input id="c-trade" maxLength={200} {...t("trade_name")} /></Field>
            <Field label={tr("Tipo de cliente")} htmlFor="c-type">
              <Select id="c-type" {...t("account_type_id")}>
                <option value="">—</option>
                {types.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </Select>
            </Field>
            <Field label={tr("Persona")} htmlFor="c-kind">
              <Select id="c-kind" {...t("kind")}><option value="empresa">{tr("Moral (empresa)")}</option><option value="persona">{tr("Física")}</option></Select>
            </Field>
            <Field label={tr("Número de cliente")} htmlFor="c-num" hint={tr("Lo asigna el sistema.")}><Input id="c-num" disabled value={i?.customer_number ? String(i.customer_number) : tr("Nuevo")} /></Field>
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-(--ink-muted)">{tr("Cliente padre")}</p>
              <Combobox label={tr("Cliente padre")} searchable allowClear placeholder="—" value={v.parent_account_id || null} onChange={(x) => setV((y) => ({ ...y, parent_account_id: x ?? "" }))} options={parents.filter((p) => p.id !== i?.id).map((p) => ({ value: p.id, label: p.name }))} />
            </div>
            <Field label={tr("Referido por")} htmlFor="c-ref"><Input id="c-ref" maxLength={200} {...t("referred_by")} /></Field>
            <Field label={tr("¿Cómo nos conoció?")} htmlFor="c-src"><Input id="c-src" maxLength={120} {...t("lead_source")} /></Field>
            <fieldset className="space-y-2 sm:col-span-2 lg:col-span-3">
              <legend className="mb-1.5 text-xs font-medium text-(--ink-muted)">{tr("Rol de la cuenta")}</legend>
              <div className="flex flex-wrap gap-x-6 gap-y-2">
                <Checkbox label={tr("Cliente (nos compra material)")} {...c("is_customer")} />
                <Checkbox label={tr("Especificador (despacho, arquitecto)")} {...c("is_specifier")} />
              </div>
              {i?.is_supplier && <p className="text-xs text-(--ink-muted)">{tr("También es proveedor; eso lo maneja Compras.")}</p>}
            </fieldset>
          </Section>

          {/* Contacto */}
          <Section title={tr("Contacto")} className="max-lg:order-3">
            <Field label={tr("Teléfono principal")} htmlFor="c-ph" hint={tr("10 dígitos o +código.")}><Input id="c-ph" inputMode="tel" {...t("phone_e164")} /></Field>
            <Field label={tr("Teléfono secundario")} htmlFor="c-ph2"><Input id="c-ph2" inputMode="tel" maxLength={30} {...t("phone_secondary")} /></Field>
            <Field label={tr("Celular")} htmlFor="c-mob"><Input id="c-mob" inputMode="tel" maxLength={30} {...t("mobile")} /></Field>
            <Field label={tr("Correo")} htmlFor="c-mail"><Input id="c-mail" type="email" {...t("email")} /></Field>
            <Field label={tr("Correo de contabilidad")} htmlFor="c-amail" hint={tr("Para enviar facturas.")}><Input id="c-amail" type="email" {...t("accounting_email")} /></Field>
            <Field label={tr("Sitio web")} htmlFor="c-web"><Input id="c-web" maxLength={200} {...t("website")} /></Field>
          </Section>

          {/* Facturación */}
          <Section id="facturacion" title={tr("Facturación")} note={tr("Lo pide el SAT para timbrar")} className="max-lg:order-4">
            <Field label={tr("RFC")} htmlFor="c-rfc"><Input id="c-rfc" maxLength={15} className="uppercase" {...t("rfc")} /></Field>
            <Field label={tr("Régimen fiscal")} htmlFor="c-reg" hint={tr("Clave SAT de 3 dígitos (601, 612…).")}><Input id="c-reg" maxLength={3} inputMode="numeric" {...t("tax_regime")} /></Field>
            <Field label={tr("Uso de CFDI")} htmlFor="c-cfdi" hint="G01, G03, P01…"><Input id="c-cfdi" maxLength={4} className="uppercase" {...t("cfdi_use")} /></Field>
            <Field label={tr("CP fiscal")} htmlFor="c-cpf"><Input id="c-cpf" maxLength={5} inputMode="numeric" {...t("fiscal_postal_code")} /></Field>
            <p className="pt-2 text-table font-medium text-(--ink) sm:col-span-2 lg:col-span-3">{tr("Dirección fiscal")}</p>
            <AddressFields id="b" value={bill} onChange={setBill} />
            <div className="sm:col-span-2 lg:col-span-3">
              <Checkbox label={tr("Enviar a la misma dirección")} checked={sameShip} onChange={(e) => setSameShip(e.target.checked)} />
            </div>
            {!sameShip && (
              <>
                <p className="pt-2 text-table font-medium text-(--ink) sm:col-span-2 lg:col-span-3">{tr("Dirección de envío")}</p>
                <AddressFields id="s" value={ship} onChange={setShip} />
              </>
            )}
          </Section>

          {/* Ventas */}
          <Section title={tr("Ventas")} className="max-lg:order-5">
            <Field label={tr("Vendedor 1")} htmlFor="c-own" hint={canReassign || !i ? undefined : tr("Solo Gerencia reasigna clientes.")}>
              <Select id="c-own" disabled={!canReassign && !!i} {...t("owner_id")}>
                {/* Si el vendedor actual no está en el equipo de ventas (p. ej. administración), se muestra igual para no reasignar sin querer. */}
                {!sellers.some((x) => x.id === v.owner_id) && (people ?? []).filter((x) => x.id === v.owner_id).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                {sellers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </Select>
            </Field>
            <Field label={tr("Vendedor 2")} htmlFor="c-own2">
              <Select id="c-own2" {...t("secondary_owner_id")}>
                <option value="">—</option>
                {sellers.filter((x) => x.id !== v.owner_id).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </Select>
            </Field>
            <Field label={tr("Project manager")} htmlFor="c-pm">
              <Select id="c-pm" {...t("project_manager_id")}>
                <option value="">—</option>
                {!sellers.some((x) => x.id === v.project_manager_id) && (people ?? []).filter((x) => x.id === v.project_manager_id).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                {sellers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </Select>
            </Field>
            <Field label={tr("Ubicación")} htmlFor="c-br">
              <Select id="c-br" {...t("branch_id")}>
                <option value="">—</option>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.code} · {b.name}</option>)}
              </Select>
            </Field>
            <Field label={tr("Nivel de precio")} htmlFor="c-pl">
              <Select id="c-pl" {...t("price_level")}>{Object.entries(PRICE_LEVELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>
            </Field>
            <Field label={tr("Condiciones de pago")} htmlFor="c-terms">
              <Select id="c-terms" {...t("payment_terms_code")}>
                <option value="">—</option>
                {terms.map((x) => <option key={x.code} value={x.code}>{x.name}</option>)}
              </Select>
            </Field>
            <Field label={tr("Moneda")} htmlFor="c-cur">
              <Select id="c-cur" {...t("preferred_currency")}><option value="MXN">{tr("MXN")}</option><option value="USD">{tr("USD")}</option><option value="EUR">{tr("EUR")}</option></Select>
            </Field>
            <Field label={tr("IVA")} htmlFor="c-tax">
              <Select id="c-tax" {...t("tax_code")}>{taxes.map((x) => <option key={x.code} value={x.code}>{x.name}</option>)}</Select>
            </Field>
            <Field label={tr("Segmento")} htmlFor="c-seg">
              <Select id="c-seg" {...t("end_use_segment")}>
                <option value="">—</option>
                {Object.entries(SEGMENT_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </Select>
            </Field>
            <Field label={tr("Tipo de proyecto")} htmlFor="c-pt">
              <Select id="c-pt" {...t("default_project_type")}>{Object.entries(PROJECT_TYPE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>
            </Field>
            <Field label={tr("Forma de entrega por omisión")} htmlFor="c-ful">
              <Select id="c-ful" {...t("default_fulfillment")}>{Object.entries(FULFILLMENT_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>
            </Field>
            <div className="flex flex-col gap-2 sm:col-span-2 lg:col-span-3">
              <div className="flex flex-wrap gap-x-5 gap-y-2">
                <Checkbox label={tr("Exento de IVA")} {...c("tax_exempt")} />
                <Checkbox label={tr("Cliente en varias ubicaciones")} {...c("is_multi_location")} />
                <Checkbox label={tr("Cliente genérico (venta al público)")} {...c("is_generic")} />
              </div>
              {v.tax_exempt && (
                <Select aria-label={tr("Motivo de exención")} className="sm:max-w-xs" {...t("tax_exempt_reason")}>
                  <option value="">{tr("Motivo de exención…")}</option>
                  {Object.entries(TAX_EXEMPT_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </Select>
              )}
            </div>
          </Section>

          {/* Controles */}
          <Section title={tr("Documentos y controles")} className="max-lg:order-6">
            <Field label={tr("Enviar documentos por")} htmlFor="c-doc">
              <Select id="c-doc" {...t("doc_delivery")}>
                <option value="">—</option>
                {Object.entries(DOC_DELIVERY_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </Select>
            </Field>
            <Field label={tr("Cliente desde")} htmlFor="c-since"><Input id="c-since" type="date" {...t("customer_since")} /></Field>
            <div className="flex flex-col justify-center gap-2 sm:col-span-2 lg:col-span-3">
              <Checkbox label={tr("OC obligatoria: se necesita la orden de compra del cliente para cada pedido")} {...c("po_required")} />
              <Checkbox label={tr("Aplicar cargos moratorios por pagos tardíos")} {...c("finance_charges")} />
            </div>
            <Field label={tr("Nota de alerta en ventas")} htmlFor="c-alert" hint={tr("Aparece en cotizaciones y pedidos de este cliente.")} className="sm:col-span-2 lg:col-span-3">
              <Input id="c-alert" maxLength={500} {...t("sales_alert_note")} />
            </Field>
          </Section>

          {/* Crédito: solo Crédito y cobranza */}
          {canCredit && (
            <Section title={tr("Crédito")} className="max-lg:order-7">
              <Field label={tr("Límite de crédito")} htmlFor="cr-lim"><Input id="cr-lim" type="number" min="0" step="0.01" {...cr("credit_limit")} /></Field>
              <Field label={tr("Moneda del crédito")} htmlFor="cr-cur">
                <Select id="cr-cur" {...cr("credit_currency")}><option value="MXN">{tr("MXN")}</option><option value="USD">{tr("USD")}</option><option value="EUR">{tr("EUR")}</option></Select>
              </Field>
              <Field label={tr("Días de crédito")} htmlFor="cr-days"><Input id="cr-days" type="number" min="0" max="365" {...cr("credit_days")} /></Field>
              <Field label={tr("Días de gracia (candado de vencidos)")} htmlFor="cr-hold"><Input id="cr-hold" type="number" min="0" max="365" {...cr("hold_days")} /></Field>
              <div className="flex flex-wrap gap-x-5 gap-y-2 sm:col-span-2 lg:col-span-3">
                <Checkbox label={tr("Crédito retenido")} checked={credit.credit_blocked} onChange={(e) => setCredit((x) => ({ ...x, credit_blocked: e.target.checked }))} />
                <Checkbox label={tr("Exento del candado de crédito")} checked={credit.credit_lock_exempt} onChange={(e) => setCredit((x) => ({ ...x, credit_lock_exempt: e.target.checked }))} />
              </div>
              <Field label={tr("Nota de bloqueo de ventas")} htmlFor="cr-lock" hint={tr("Se muestra en rojo en cotizaciones y pedidos.")} className="sm:col-span-2 lg:col-span-3"><Input id="cr-lock" maxLength={500} {...cr("sales_lock_note")} /></Field>
              <Field label={tr("Notas de cobranza")} htmlFor="cr-col" className="sm:col-span-2 lg:col-span-3"><Input id="cr-col" maxLength={1000} {...cr("collection_notes")} /></Field>
            </Section>
          )}

          <Section title={tr("Instrucciones y notas")} cols="sm:grid-cols-2" className="max-lg:order-8">
            <Field label={tr("Instrucciones especiales / de entrega")} htmlFor="c-del"><Textarea id="c-del" rows={3} maxLength={1000} {...t("delivery_instructions")} /></Field>
            <Field label={tr("Notas generales")} htmlFor="c-notes"><Textarea id="c-notes" rows={3} maxLength={4000} {...t("notes")} /></Field>
          </Section>

          <div className="space-y-3 max-lg:order-9">
            <DuplicateHint rfc={v.rfc} email={v.email} phone={v.phone_e164 || v.mobile} excludeId={i?.id} />
            {error && <Notice tone="danger" title={tr("No se pudo guardar")}>{error}</Notice>}
          </div>
        </DocColumn>

        <DocColumn sticky>
          <section className={cn(CARD, "max-lg:order-2")}>
            <h2 className="mb-3 text-base font-medium text-(--ink)">{tr("Antes de guardar")}</h2>
            <ul className="space-y-2.5">
              {checks.map((x) => (
                <li key={x.label} className="flex gap-2.5 text-table">
                  {x.ok ? (
                    <svg aria-hidden viewBox="0 0 24 24" className="mt-0.5 size-4 shrink-0 text-ok" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
                  ) : (
                    <span aria-hidden className="mt-0.5 size-4 shrink-0 rounded-full border-2 border-warning" />
                  )}
                  <span className="min-w-0">
                    <span className={x.ok ? "text-(--ink)" : "font-medium text-(--ink)"}>{x.label}</span>
                    <span className="sr-only">{x.ok ? tr("listo") : tr("pendiente")}</span>
                    {x.hint && <span className="mt-0.5 block text-xs text-(--ink-muted)">{x.hint}</span>}
                  </span>
                </li>
              ))}
            </ul>
          </section>
          {!canCredit && (
            <section className={cn(CARD, "max-lg:order-10")}>
              <h2 className="mb-1 text-base font-medium text-(--ink)">{tr("Crédito")}</h2>
              <p className="text-table text-(--ink-muted)">{tr("Límite, días y retenciones: solo Crédito y cobranza los cambia.")}</p>
            </section>
          )}
        </DocColumn>
      </DocColumns>

      <SaveBar changes={dirty} saving={pending} onSave={submit} onDiscard={discard} saveLabel={i ? tr("Guardar cambios") : tr("Dar de alta")} />
    </form>
  );
}

function Section({ id, title, children, cols = "sm:grid-cols-2 lg:grid-cols-3", note, className }: { id?: string; title: string; children: React.ReactNode; cols?: string; note?: string; className?: string }) {
  return (
    <section id={id} className={cn(CARD, className)}>
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-medium text-(--ink)">{title}</h2>
        {note && <p className="text-xs text-(--ink-muted)">{note}</p>}
      </div>
      <div className={cn("grid gap-4", cols)}>{children}</div>
    </section>
  );
}

function AddressFields({ id, value, onChange }: { id: string; value: Addr; onChange: (a: Addr) => void }) {
  const tr = useTr(ERP_LISTS);
  const f = (k: keyof Addr) => ({ value: value[k], onChange: (e: { target: { value: string } }) => onChange({ ...value, [k]: e.target.value }) });
  return (
    <>
      <Field label={tr("Calle")} htmlFor={`${id}-st`} className="sm:col-span-2"><Input id={`${id}-st`} maxLength={200} {...f("street")} /></Field>
      <Field label={tr("Número exterior")} htmlFor={`${id}-ext`}><Input id={`${id}-ext`} maxLength={30} {...f("ext_number")} /></Field>
      <Field label={tr("Interior / suite")} htmlFor={`${id}-int`}><Input id={`${id}-int`} maxLength={30} {...f("int_number")} /></Field>
      <Field label={tr("Colonia")} htmlFor={`${id}-col`}><Input id={`${id}-col`} maxLength={120} {...f("neighborhood")} /></Field>
      <Field label={tr("Ciudad")} htmlFor={`${id}-city`}><Input id={`${id}-city`} maxLength={120} {...f("city")} /></Field>
      <Field label={tr("Estado")} htmlFor={`${id}-state`}><Input id={`${id}-state`} maxLength={120} {...f("state")} /></Field>
      <Field label={tr("Código postal")} htmlFor={`${id}-cp`}><Input id={`${id}-cp`} maxLength={10} {...f("postal_code")} /></Field>
    </>
  );
}
