"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "./cn";

/**
 * Firma con el dedo, pluma o mouse. Entrega la imagen como PNG (data URL) o null si está vacía.
 * Sin librerías: canvas con eventos de puntero; se adapta a la densidad de la pantalla.
 */
export function SignaturePad({ onChange, label = "Firma", clearLabel = "Borrar", className }: {
  onChange: (png: string | null) => void;
  label?: string;
  clearLabel?: string;
  className?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const last = useRef<{ x: number; y: number } | null>(null);
  const [empty, setEmpty] = useState(true);

  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ratio = Math.max(window.devicePixelRatio || 1, 1);
    const r = c.getBoundingClientRect();
    c.width = Math.round(r.width * ratio);
    c.height = Math.round(r.height * ratio);
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.scale(ratio, ratio);
    ctx.lineWidth = 2.4;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    // Tinta de la marca (variable CSS); negro si no está definida.
    ctx.strokeStyle = getComputedStyle(c).getPropertyValue("--ink").trim() || "black";
  }, []);

  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const down = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drawing.current = true;
    last.current = point(e);
  };
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current || !last.current) return;
    const ctx = e.currentTarget.getContext("2d");
    const p = point(e);
    if (!ctx) return;
    ctx.beginPath();
    ctx.moveTo(last.current.x, last.current.y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    last.current = p;
    if (empty) setEmpty(false);
  };
  const up = () => {
    if (!drawing.current) return;
    drawing.current = false;
    last.current = null;
    if (!empty && ref.current) onChange(ref.current.toDataURL("image/png"));
  };
  const clear = () => {
    const c = ref.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.restore();
    setEmpty(true);
    onChange(null);
  };

  return (
    <div className={cn("relative h-36 rounded-2xl border border-dashed border-(--border-card) bg-(--surface-subtle)/40", className)}>
      <canvas
        ref={ref}
        aria-label={label}
        role="img"
        className="h-full w-full touch-none cursor-crosshair rounded-2xl"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerLeave={up}
      />
      {empty && <span className="pointer-events-none absolute inset-0 grid place-items-center text-sm text-(--ink-muted)">{label}</span>}
      <button type="button" onClick={clear} className="absolute bottom-2 right-3 text-xs text-(--ink-muted) hover:text-(--ink)">{clearLabel}</button>
    </div>
  );
}
