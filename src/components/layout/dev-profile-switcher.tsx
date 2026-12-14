"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { cn } from "@/components/ui";
import { leaveDevProfile, switchDevProfile } from "@/app/auth/dev-switch/actions";
import { useTr } from "@/lib/i18n/client";
import { HOME } from "@/lib/i18n/phrases/home";

const STORAGE_KEY = "maya_dev_switcher_pos";

/**
 * Solo se dibuja cuando el servidor lo autoriza (desarrollo + administrador o cuenta de prueba).
 * Recibe únicamente nombres y correos de prueba: ninguna contraseña llega al navegador.
 */
export function DevProfileSwitcher({
  currentEmail,
  profiles,
}: {
  currentEmail: string;
  profiles: { roleName: string; email: string }[];
}) {
  const tr = useTr(HOME);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [position, setPosition] = useState<{ x: number; y: number } | null>(null);
  const positionRef = useRef({ x: 16, y: 16 });
  const pillRef = useRef<HTMLDivElement>(null);
  const onDemo = profiles.some((p) => p.email === currentEmail.toLowerCase());

  useEffect(() => {
    let saved: { x: number; y: number } | null = null;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) saved = JSON.parse(raw);
    } catch {
      /* sin almacenamiento */
    }
    const initial = saved && typeof saved.x === "number" && typeof saved.y === "number" ? saved : { x: 16, y: window.innerHeight - 64 };
    const clamped = {
      x: Math.max(8, Math.min(initial.x, window.innerWidth - 200)),
      y: Math.max(8, Math.min(initial.y, window.innerHeight - 50)),
    };
    positionRef.current = clamped;
    setPosition(clamped);
  }, []);

  function onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    e.preventDefault();
    const sx = e.clientX;
    const sy = e.clientY;
    const { x: px, y: py } = positionRef.current;
    const move = (m: PointerEvent) => {
      if (!pillRef.current) return;
      const r = pillRef.current.getBoundingClientRect();
      const next = {
        x: Math.max(8, Math.min(px + m.clientX - sx, window.innerWidth - r.width - 8)),
        y: Math.max(8, Math.min(py + m.clientY - sy, window.innerHeight - r.height - 8)),
      };
      positionRef.current = next;
      setPosition(next);
    };
    const up = () => {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(positionRef.current));
      } catch {
        /* ignorar */
      }
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  }

  if (!position) return null;

  const pill = "rounded-full px-3 py-1 text-xs font-semibold transition-all";

  return (
    <div
      ref={pillRef}
      style={{ transform: `translate3d(${position.x}px, ${position.y}px, 0)` }}
      className="fixed left-0 top-0 z-50 flex select-none items-center gap-1.5 rounded-full border border-(--border-card) bg-white/95 p-1.5 shadow-(--shadow-floating) backdrop-blur-md touch-none"
    >
      <div
        onPointerDown={onPointerDown}
        title={tr("Mantén presionado para mover")}
        className="flex h-7 w-5 cursor-grab items-center justify-center rounded-full text-(--ink-muted) hover:bg-(--surface-subtle) active:cursor-grabbing"
      >
        <svg className="size-3.5 opacity-60" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
          {[5, 12, 19].flatMap((cy) => [9, 15].map((cx) => <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="1.2" />))}
        </svg>
      </div>
      <span className="px-1 text-[10px] font-semibold uppercase tracking-wider text-(--ink-muted)">Prueba</span>
      {profiles.map((p) => {
        const current = currentEmail.toLowerCase() === p.email;
        return (
          <button
            key={p.email}
            type="button"
            disabled={pending || current}
            onClick={() =>
              start(async () => {
                setError(null);
                const res = await switchDevProfile(p.email);
                if (res?.error) setError(res.error);
              })
            }
            className={cn(
              pill,
              current ? "bg-(--maya-neutral-black) !text-white shadow-sm" : "text-(--ink-muted) hover:bg-(--surface-subtle) hover:text-(--ink)",
              pending && "cursor-wait opacity-50",
            )}
          >
            {p.roleName}
          </button>
        );
      })}
      {onDemo && (
        <button type="button" disabled={pending} onClick={() => start(() => leaveDevProfile())} className={cn(pill, "text-(--ink-muted) hover:bg-(--surface-subtle) hover:text-(--ink)")}>
          Salir a mi cuenta
        </button>
      )}
      {error && <span className="px-2 text-xs text-danger">{error}</span>}
    </div>
  );
}
