"use client";

import { useFormStatus } from "react-dom";
import { Button, type ButtonProps } from "./button";

/** Botón de envío para formularios con server action: se desactiva y muestra `pendingLabel` mientras se envía. */
export function SubmitButton({ children, pendingLabel, disabled, ...props }: Omit<ButtonProps, "type"> & { pendingLabel?: React.ReactNode }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" disabled={pending || disabled} aria-busy={pending || undefined} {...props}>
      {pending && pendingLabel ? pendingLabel : children}
    </Button>
  );
}
