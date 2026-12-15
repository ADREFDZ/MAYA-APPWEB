"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button, Dialog, Switch, cn, useToast } from "@/components/ui";
import { useLocale, useTr } from "@/lib/i18n/client";
import { PROFILE } from "@/lib/i18n/phrases/profile";
import { LOCALES, LOCALE_NAME, type Locale } from "@/lib/i18n";
import { setLanguage } from "@/lib/i18n/actions";
import { hideLanguageCurtain, showLanguageCurtain } from "@/components/layout/language-curtain";
import { PasswordForm } from "./password-form";
import { setMySound } from "./actions";

/** Menú de secciones: se queda fijo y marca la sección que estás viendo. En celular, pestañas arriba. */
export function SectionNav({ sections }: { sections: { id: string; label: string }[] }) {
  const [active, setActive] = useState(sections[0]?.id);
  useEffect(() => {
    // La sección activa es la última cuyo inicio ya pasó el primer tercio de la pantalla (al llegar al final, la última).
    const update = () => {
      let current = sections[0]?.id;
      for (const s of sections) {
        const el = document.getElementById(s.id);
        if (el && el.getBoundingClientRect().top < window.innerHeight * 0.33) current = s.id;
      }
      const last = document.getElementById(sections[sections.length - 1]?.id ?? "");
      if (last && last.getBoundingClientRect().bottom <= window.innerHeight + 4) current = last.id;
      setActive(current);
    };
    update();
    document.addEventListener("scroll", update, { capture: true, passive: true });
    window.addEventListener("resize", update);
    return () => {
      document.removeEventListener("scroll", update, { capture: true });
      window.removeEventListener("resize", update);
    };
  }, [sections]);
  return (
    <nav className="-mx-1 flex gap-1 overflow-x-auto lg:sticky lg:top-4 lg:mx-0 lg:flex-col" aria-label="Secciones">
      {sections.map((s) => (
        <a
          key={s.id}
          href={`#${s.id}`}
          aria-current={active === s.id ? "true" : undefined}
          className={cn(
            "shrink-0 rounded-xl border px-3.5 py-2.5 text-sm transition-colors",
            active === s.id ? "border-(--border-card) bg-white font-medium text-ink shadow-xs" : "border-transparent text-ink-muted hover:text-ink",
          )}
        >
          {s.label}
        </a>
      ))}
    </nav>
  );
}

/** «Cambiar contraseña» abre un panel con el formulario (contraseña actual, nueva y código). */
export function PasswordDialogButton({ needsCode }: { needsCode: boolean }) {
  const tr = useTr(PROFILE);
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
        {tr("Cambiar contraseña")}
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title={tr("Cambiar contraseña")} description={tr("Usa una que solo tú conozcas. Al cambiarla se cierran tus sesiones en otros dispositivos.")}>
        <PasswordForm needsCode={needsCode} onDone={() => window.setTimeout(() => setOpen(false), 1500)} />
      </Dialog>
    </>
  );
}

/** Cada persona solo prende o apaga el sonido de sus avisos; el tono lo define administración. */
export function SoundToggle({ initial }: { initial: boolean }) {
  const tr = useTr(PROFILE);
  const toast = useToast();
  const router = useRouter();
  const [on, setOn] = useState(initial);
  const [, start] = useTransition();
  return (
    <div className="flex items-center justify-between gap-4">
      <div>
        <p className="text-sm text-ink">{tr("Sonido al llegar un aviso")}</p>
        <p className="text-xs text-ink-muted">{tr("Mientras tienes MAYA abierta. Los avisos siempre llegan a la campanita.")}</p>
      </div>
      <Switch
        label={tr("Sonido al llegar un aviso")}
        checked={on}
        onChange={(v) => {
          setOn(v);
          start(async () => {
            const r = await setMySound(v);
            if (!r.ok) {
              setOn(!v);
              return void toast.error(r.error);
            }
            router.refresh();
          });
        }}
      />
    </div>
  );
}

/** Idioma (solo para ti), igual que en el menú de tu foto: cortina sin recargar. */
export function LanguageSwitch() {
  const tr = useTr(PROFILE);
  const locale = useLocale();
  const router = useRouter();
  const toast = useToast();
  const [saving, setSaving] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const waitingFor = useRef<Locale | null>(null);
  const change = async (next: Locale) => {
    if (next === locale || saving) return;
    setSaving(true);
    const [r] = await Promise.all([setLanguage(next), showLanguageCurtain(next)]);
    if (!r.ok) {
      hideLanguageCurtain();
      setSaving(false);
      return void toast.error(tr("No se pudo cambiar el idioma."));
    }
    waitingFor.current = next;
    startRefresh(() => router.refresh());
  };
  useEffect(() => {
    if (waitingFor.current && !refreshing && locale === waitingFor.current) {
      waitingFor.current = null;
      setSaving(false);
      hideLanguageCurtain();
    }
  }, [locale, refreshing]);
  return (
    <div className="inline-flex rounded-full bg-(--surface-subtle) p-1" role="group" aria-label={tr("Idioma")}>
      {LOCALES.map((l) => (
        <button
          key={l}
          type="button"
          disabled={saving}
          aria-pressed={l === locale}
          onClick={() => void change(l)}
          className={cn("rounded-full px-4 py-1.5 text-sm transition-colors", l === locale ? "bg-white font-medium text-ink shadow-xs" : "text-ink-muted hover:text-ink")}
        >
          {LOCALE_NAME[l]}
        </button>
      ))}
    </div>
  );
}
