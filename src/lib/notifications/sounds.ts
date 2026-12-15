"use client";

import type { SoundKey } from "./events";

/**
 * Tonos de aviso hechos con el navegador (Web Audio): sin archivos, suaves y cortos, con estilo MAYA.
 * Los navegadores solo permiten sonar después de que la persona hizo clic en la página; si aún no, no suena.
 */
let ctx: AudioContext | null = null;
let lastAt = 0;

const NOTES: Record<Exclude<SoundKey, "ninguno">, { f: number; at: number; dur: number }[]> = {
  // Dos notas suaves ascendentes.
  suave: [
    { f: 659.25, at: 0, dur: 0.22 },
    { f: 987.77, at: 0.12, dur: 0.32 },
  ],
  // Tres notas, un poco más presente: para lo que hay que atender.
  importante: [
    { f: 783.99, at: 0, dur: 0.18 },
    { f: 1046.5, at: 0.13, dur: 0.18 },
    { f: 1318.51, at: 0.26, dur: 0.38 },
  ],
  // Un solo toque breve.
  discreto: [{ f: 880, at: 0, dur: 0.2 }],
};

export function playSound(sound: SoundKey, { force = false }: { force?: boolean } = {}) {
  if (sound === "ninguno" || typeof window === "undefined") return;
  const now = Date.now();
  // Varios avisos juntos: suena una sola vez.
  if (!force && now - lastAt < 2000) return;
  lastAt = now;
  try {
    ctx ??= new AudioContext();
    if (ctx.state === "suspended") void ctx.resume();
    const t0 = ctx.currentTime + 0.01;
    for (const n of NOTES[sound]) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = n.f;
      gain.gain.setValueAtTime(0, t0 + n.at);
      gain.gain.linearRampToValueAtTime(0.12, t0 + n.at + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + n.at + n.dur);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t0 + n.at);
      osc.stop(t0 + n.at + n.dur + 0.05);
    }
  } catch {
    // Sin audio disponible: el aviso igual aparece.
  }
}
