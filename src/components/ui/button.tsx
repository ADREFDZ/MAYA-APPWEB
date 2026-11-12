import Link from "next/link";
import { cn } from "./cn";

export type ButtonVariant =
  | "primary"
  | "secondary"
  | "pill"
  | "activePill"
  | "ghost"
  | "danger";

export type ButtonSize = "sm" | "md" | "lg" | "icon";

const baseClasses =
  "inline-flex items-center justify-center font-medium transition-all duration-200 select-none disabled:pointer-events-none disabled:opacity-40 active:scale-[0.98]";

const variantClasses: Record<ButtonVariant, string> = {
  primary:
    "bg-(--maya-neutral-black) !text-white hover:opacity-90 shadow-sm rounded-full",
  secondary:
    "bg-white border border-(--border-card) text-(--ink) shadow-sm hover:bg-(--surface-subtle) rounded-full",
  pill: "bg-(--surface-subtle) text-(--ink-muted) hover:text-(--ink) rounded-full",
  activePill: "bg-(--maya-neutral-black) !text-white shadow-sm rounded-full",
  ghost:
    "bg-transparent text-(--ink-muted) hover:text-(--ink) hover:bg-(--surface-subtle) rounded-full",
  danger:
    "bg-transparent border border-danger/40 text-danger hover:bg-danger hover:!text-white rounded-full",
};

const sizeClasses: Record<ButtonSize, string> = {
  sm: "h-8 px-4 text-xs gap-1.5",
  md: "h-10 px-5 text-sm gap-2",
  lg: "h-12 px-7 text-base gap-2.5",
  icon: "size-10 p-0 rounded-full",
};

export function buttonClasses({
  variant = "primary",
  size = "md",
  className,
}: {
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
} = {}) {
  return cn(baseClasses, variantClasses[variant], sizeClasses[size], className);
}

export type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
};

export function Button({
  variant = "primary",
  size = "md",
  className,
  type = "button",
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={buttonClasses({ variant, size, className })}
      {...props}
    />
  );
}

export type ButtonLinkProps = React.ComponentProps<typeof Link> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
};

// <-- Este componente es el que necesita la página
export function ButtonLink({
  variant = "primary",
  size = "md",
  className,
  ...props
}: ButtonLinkProps) {
  return (
    <Link className={buttonClasses({ variant, size, className })} {...props} />
  );
}
