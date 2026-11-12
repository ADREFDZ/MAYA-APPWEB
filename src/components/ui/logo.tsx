import Image from "next/image";
import { cn } from "./cn";

/** Wordmark oficial (archivo del manual; no se redibuja). `tone`: color del logotipo. */
export function MayaLogo({ tone = "dark", className }: { tone?: "dark" | "light"; className?: string }) {
  return (
    <Image
      src={tone === "light" ? "/brand/maya-logo-blanco.png" : "/brand/maya-logo-negro.png"}
      alt="Maya"
      width={600}
      height={89}
      priority
      className={cn("h-auto w-28", className)}
    />
  );
}
