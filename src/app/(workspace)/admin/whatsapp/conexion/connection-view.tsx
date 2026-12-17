"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Badge, Button, Field, Input, Panel, PanelHeader, useToast } from "@/components/ui";
import { useRealtime } from "@/lib/realtime";
import { checkChannel, connectNumber, retrySync } from "./actions";
import { useTr, useTrLoose } from "@/lib/i18n/client";
import { WHATSAPP } from "@/lib/i18n/phrases/whatsapp";
import { intlLocale } from "@/lib/i18n/format";

/**
 * Administración → WhatsApp → Conexión.
 * Conecta el número real de MAYA por coexistencia: sigue en la app de WhatsApp Business del celular
 * y además entra al bot. Usa el registro integrado de Meta (Embedded Signup) con
 * featureType "whatsapp_business_app_onboarding"; el resto lo hace la Edge Function `whatsapp-conexion`.
 */
export type ChannelRow = {
  id: string;
  name: string;
  external_id: string;
  is_test: boolean;
  is_active: boolean;
  coexistence: boolean;
  connection_status: "connected" | "disconnected";
  display_phone: string | null;
  connected_at: string | null;
  disconnect_reason: string | null;
  contacts_sync_status: SyncStatus;
  contacts_synced_count: number;
  history_sync_status: SyncStatus;
  history_progress: number | null;
  history_imported_count: number;
  last_error: string | null;
};
type SyncStatus = "not_requested" | "requested" | "receiving" | "done" | "declined" | "failed";

type FbLoginResponse = { authResponse?: { code?: string } | null; status?: string };
type FbSdk = {
  init: (o: Record<string, unknown>) => void;
  login: (cb: (r: FbLoginResponse) => void, o: Record<string, unknown>) => void;
};
declare global {
  interface Window {
    FB?: FbSdk;
    fbAsyncInit?: () => void;
  }
}

const SYNC_LABEL: Record<SyncStatus, string> = {
  not_requested: "Sin pedir",
  requested: "Pedida, esperando a Meta",
  receiving: "Recibiendo",
  done: "Lista",
  declined: "No se compartió",
  failed: "Falló",
};
const SYNC_TONE: Record<SyncStatus, "neutral" | "info" | "ok" | "warning" | "danger"> = {
  not_requested: "neutral",
  requested: "info",
  receiving: "info",
  done: "ok",
  declined: "warning",
  failed: "danger",
};

type Session = { wabaId: string; phoneNumberId: string };

export function ConnectionView({
  initial,
  appId,
  configId,
  graphVersion,
}: {
  initial: ChannelRow[];
  appId: string;
  configId: string;
  graphVersion: string;
}) {
  const tr = useTr(WHATSAPP);
  const toast = useToast();
  const [rows, setRows] = useState<ChannelRow[]>(initial);
  const [sdkReady, setSdkReady] = useState(false);
  const [sdkError, setSdkError] = useState<string | null>(null);
  // Portafolio comercial que será dueño del número (distinto al portafolio dueño de la app; error #3441170).
  const [portfolioId, setPortfolioId] = useState("");
  useEffect(() => {
    try { setPortfolioId(localStorage.getItem("maya-wa-portfolio") ?? ""); } catch { /* sin almacenamiento */ }
  }, []);
  const savePortfolio = (v: string) => {
    const clean = v.replace(/\D/g, "");
    setPortfolioId(clean);
    try { localStorage.setItem("maya-wa-portfolio", clean); } catch { /* sin almacenamiento */ }
  };
  const [busy, setBusy] = useState(false);
  const [warnings, setWarnings] = useState<string[]>([]);
  const session = useRef<Session | null>(null);
  const configured = appId !== "" && configId !== "";

  useEffect(() => setRows(initial), [initial]);

  useRealtime<ChannelRow>(["whatsapp:channels:all"], (c) => {
    setRows((prev) => {
      if (c.op === "DELETE") return prev.filter((r) => r.id !== c.old?.id);
      if (!c.record) return prev;
      const rec = c.record;
      return prev.some((r) => r.id === rec.id) ? prev.map((r) => (r.id === rec.id ? { ...r, ...rec } : r)) : [...prev, rec];
    });
  });

  // SDK de Facebook (solo en esta pantalla). Si no carga en 15 s, se explica por qué (p. ej. un bloqueador de anuncios).
  useEffect(() => {
    if (!configured) return;
    let done = false;
    const ready = () => {
      if (done || !window.FB) return;
      done = true;
      window.FB.init({ appId, autoLogAppEvents: true, xfbml: false, version: graphVersion });
      setSdkError(null);
      setSdkReady(true);
    };
    if (window.FB) {
      ready();
      return;
    }
    window.fbAsyncInit = ready;
    let script = document.getElementById("facebook-jssdk") as HTMLScriptElement | null;
    if (!script) {
      script = document.createElement("script");
      script.id = "facebook-jssdk";
      script.async = true;
      script.defer = true;
      script.crossOrigin = "anonymous";
      script.src = "https://connect.facebook.net/es_LA/sdk.js";
      document.body.appendChild(script);
    }
    const blocked = () => setSdkError(tr("El navegador no dejó cargar el inicio de sesión de Meta. Desactiva el bloqueador de anuncios o la prevención de seguimiento para localhost, o prueba en otra ventana de Chrome, y recarga la página."));
    script.addEventListener("error", blocked);
    const poll = window.setInterval(ready, 500);
    const timeout = window.setTimeout(() => { if (!done) blocked(); }, 15000);
    return () => {
      script?.removeEventListener("error", blocked);
      window.clearInterval(poll);
      window.clearTimeout(timeout);
    };
  }, [configured, appId, graphVersion, tr]);

  // Evento de sesión del registro: trae la WABA y el número elegidos
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      let host = "";
      try {
        host = new URL(e.origin).hostname;
      } catch {
        return;
      }
      if (!/(^|\.)facebook\.com$/.test(host)) return;
      let data: { type?: string; event?: string; data?: Record<string, string> } | null = null;
      try {
        data = typeof e.data === "string" ? JSON.parse(e.data) : e.data;
      } catch {
        return;
      }
      if (data?.type !== "WA_EMBEDDED_SIGNUP") return;
      if (data.event?.startsWith("FINISH")) {
        session.current = { wabaId: data.data?.waba_id ?? "", phoneNumberId: data.data?.phone_number_id ?? "" };
      } else if (data.event === "CANCEL") {
        toast.info(tr("Se canceló el registro de Meta."), { detail: data.data?.current_step ? `Paso: ${data.data.current_step}` : undefined });
      } else if (data.event === "ERROR") {
        toast.error(tr("Meta reportó un error en el registro."), { detail: data.data?.error_message });
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [toast, tr]);

  const finish = useCallback(
    async (code: string) => {
      // El evento de sesión puede llegar un poco después del código.
      for (let i = 0; i < 20 && !session.current?.wabaId; i++) await new Promise((r) => setTimeout(r, 250));
      const s = session.current;
      if (!s?.wabaId) {
        setBusy(false);
        toast.error(tr("Meta no devolvió la cuenta de WhatsApp Business. Vuelve a intentarlo."));
        return;
      }
      const res = await connectNumber({ code, waba_id: s.wabaId, phone_number_id: s.phoneNumberId || undefined });
      setBusy(false);
      session.current = null;
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      setWarnings(res.data.warnings);
      toast.ok(tr("Número {display_phone} conectado.", { display_phone: res.data.display_phone || "" }), {
        detail: res.data.coexistence ? tr("Sigue funcionando en tu celular. Se pidieron contactos e historial.") : undefined,
      });
    },
    [toast, tr],
  );

  const connect = () => {
    if (!window.FB) return;
    setBusy(true);
    setWarnings([]);
    session.current = null;
    window.FB.login(
      (response) => {
        const code = response.authResponse?.code;
        if (!code) {
          setBusy(false);
          return;
        }
        void finish(code);
      },
      {
        config_id: configId,
        response_type: "code",
        override_default_response_type: true,
        extras: {
          // Con el ID, Meta usa ese portafolio (si eres su dueño) en lugar de elegir el de la app.
          setup: portfolioId ? { business: { id: portfolioId } } : {},
          featureType: "whatsapp_business_app_onboarding",
          sessionInfoVersion: "3",
        },
      },
    );
  };

  const check = async (id: string) => {
    const res = await checkChannel(id);
    if (!res.ok) return toast.error(res.error);
    if (!res.data.ok) return toast.error(tr("El token del bot no puede usar el número: {error}", { error: res.data.error ?? "" }));
    const m = res.data.meta ?? {};
    toast.ok(tr("Meta responde bien con el token del bot."), {
      detail: [m.verified_name, m.platform_type, m.is_on_biz_app === true ? "coexistencia" : null, m.quality_rating ? `calidad ${m.quality_rating}` : null].filter(Boolean).join(" · "),
    });
  };

  const retry = async (id: string, kind: "contacts" | "history") => {
    const res = await retrySync(id, kind);
    if (!res.ok) return toast.error(res.error);
    if (!res.data.ok) return toast.error(res.data.error ?? tr("Meta rechazó la sincronización."));
    toast.ok(tr("Sincronización pedida."));
  };

  const real = rows.filter((r) => !r.is_test);
  const test = rows.filter((r) => r.is_test);

  return (
    <div className="space-y-6">
      <Panel>
        <PanelHeader title={tr("Número real por coexistencia")} />
        <div className="space-y-4 px-6 py-5 text-sm text-ink">
          <p className="text-ink-muted">
            Conecta el WhatsApp Business de MAYA sin dejar de usarlo en tu celular. Lo que contestes desde el celular se verá en el
            sistema y el bot se callará en esa conversación.
          </p>
          <ul className="list-disc space-y-1 pl-5 text-ink-muted">
            <li>{tr("WhatsApp Business actualizado (versión 2.24.17 o mayor) y chats respaldados.")}</li>
            <li>{tr("Al conectar se desvinculan los dispositivos (WhatsApp Web, etc.); después los vuelves a vincular. WhatsApp para Windows no es compatible.")}</li>
            <li>{tr("Abre la app del celular al menos cada 14 días o Meta desconecta el número del sistema.")}</li>
            <li>{tr("Contactos e historial (hasta 180 días, sin grupos) se piden una sola vez y solo durante las primeras 24 horas.")}</li>
          </ul>
          {!configured ? (
            <Alert tone="warning">
              Falta configurar la app de Meta: agrega NEXT_PUBLIC_META_APP_ID y NEXT_PUBLIC_META_ES_CONFIG_ID a las variables de entorno y
              reinicia la app.
            </Alert>
          ) : (
            <>
            <Field label={tr("ID del portafolio que será dueño del número (opcional)")} htmlFor="portfolio-id">
              <Input
                id="portfolio-id"
                inputMode="numeric"
                placeholder={tr("Ej. 1234567890123456")}
                value={portfolioId}
                onChange={(e) => savePortfolio(e.target.value)}
              />
            </Field>
            <p className="text-xs text-ink-muted">
              Debe ser un portafolio distinto al dueño de la app de Meta. Lo encuentras en business.facebook.com → Configuración → Información del negocio, o en la dirección del navegador (business_id=…).
            </p>
            </>
          )}
          {configured && (
            <Button onClick={connect} disabled={!sdkReady || busy}>
              {busy ? "Conectando…" : sdkReady ? tr("Conectar número de WhatsApp Business") : tr("Cargando Meta…")}
            </Button>
          )}
          {sdkError && <Alert tone="danger">{sdkError}</Alert>}
          {warnings.map((w) => (
            <Alert key={w} tone="warning">
              {w}
            </Alert>
          ))}
        </div>
      </Panel>

      {[...real, ...test].map((r) => (
        <ChannelCard key={r.id} row={r} onCheck={() => check(r.id)} onRetry={(k) => retry(r.id, k)} />
      ))}
    </div>
  );
}

function ChannelCard({ row, onCheck, onRetry }: { row: ChannelRow; onCheck: () => void; onRetry: (k: "contacts" | "history") => void }) {
  const tr = useTr(WHATSAPP);
  const deadline = row.connected_at ? new Date(new Date(row.connected_at).getTime() + 24 * 3600_000) : null;
  const inWindow = deadline ? deadline > new Date() : false;
  const fmt = (d: Date) => d.toLocaleString(intlLocale(), { dateStyle: "medium", timeStyle: "short" });
  return (
    <Panel>
      <PanelHeader
        title={row.name}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={row.is_test ? "neutral" : "info"}>{row.is_test ? "Prueba" : "Real"}</Badge>
            {row.coexistence && <Badge tone="info">{tr("Coexistencia")}</Badge>}
            <Badge tone={row.connection_status === "connected" && row.is_active ? "ok" : "danger"}>
              {row.connection_status === "connected" && row.is_active ? "Conectado" : "Desconectado"}
            </Badge>
          </div>
        }
      />
      <div className="space-y-3 px-6 py-5 text-sm">
        <p className="text-ink-muted">
          {row.display_phone ?? "—"} · ID {row.external_id}
          {row.connected_at ? tr(" · conectado el {connected_at}", { connected_at: fmt(new Date(row.connected_at)) }) : ""}
        </p>
        {row.connection_status === "disconnected" && (
          <Alert tone="danger">
            Meta desconectó el número del sistema{row.disconnect_reason ? ` (${row.disconnect_reason})` : ""}. Sigue funcionando en el celular;
            para volver a usar el bot, conéctalo de nuevo.
          </Alert>
        )}
        {row.coexistence && (
          <div className="grid gap-3 sm:grid-cols-2">
            <SyncLine
              label={tr("Contactos")}
              status={row.contacts_sync_status}
              detail={row.contacts_synced_count ? `${row.contacts_synced_count} recibidos` : null}
              canRetry={inWindow && ["not_requested", "failed"].includes(row.contacts_sync_status)}
              onRetry={() => onRetry("contacts")}
            />
            <SyncLine
              label={tr("Historial")}
              status={row.history_sync_status}
              detail={[row.history_progress !== null ? `${row.history_progress} %` : null, row.history_imported_count ? `${row.history_imported_count} mensajes` : null]
                .filter(Boolean)
                .join(" · ") || null}
              canRetry={inWindow && ["not_requested", "failed"].includes(row.history_sync_status)}
              onRetry={() => onRetry("history")}
            />
          </div>
        )}
        {row.coexistence && deadline && inWindow && <p className="text-xs text-ink-muted">Las sincronizaciones se pueden pedir hasta el {fmt(deadline)}.</p>}
        {row.last_error && <Alert tone="warning">{row.last_error}</Alert>}
        <Button variant="secondary" size="sm" onClick={onCheck}>
          {tr("Revisar en Meta")}
        </Button>
      </div>
    </Panel>
  );
}

function SyncLine({ label, status, detail, canRetry, onRetry }: { label: string; status: SyncStatus; detail: string | null; canRetry: boolean; onRetry: () => void }) {
  const tr = useTr(WHATSAPP);
  const tl = useTrLoose(WHATSAPP);
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl bg-(--surface-subtle) px-4 py-3">
      <div>
        <p className="font-medium text-ink">{label}</p>
        <p className="text-xs text-ink-muted">{detail ?? "—"}</p>
      </div>
      <div className="flex items-center gap-2">
        <Badge tone={SYNC_TONE[status]}>{tl(SYNC_LABEL[status])}</Badge>
        {canRetry && (
          <Button variant="ghost" size="sm" onClick={onRetry}>
            {tr("Reintentar")}
          </Button>
        )}
      </div>
    </div>
  );
}
