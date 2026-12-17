import { cn } from "./cn";

const controlBase =
  "block w-full rounded-xl border border-(--maya-border-soft) bg-white px-4 text-sm text-(--ink) placeholder:text-(--ink-muted)/60 outline-none transition-all duration-200 focus:border-(--maya-neutral-black) focus:ring-2 focus:ring-(--maya-neutral-black)/10 disabled:opacity-50 aria-[invalid=true]:border-danger";

export function Label({
  className,
  ...props
}: React.LabelHTMLAttributes<HTMLLabelElement>) {
  return (
    <label
      className={cn(
        "mb-1.5 block text-xs font-medium text-(--ink-muted)",
        className,
      )}
      {...props}
    />
  );
}

export function Input({
  className,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cn(controlBase, "h-11", className)} {...props} />;
}

export function SearchInput({
  className,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div className="relative w-full">
      <span className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5 text-(--ink-muted)">
        <svg
          className="size-4"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          viewBox="0 0 24 24"
        >
          <circle cx="11" cy="11" r="8" />
          <path d="m21 21-4.35-4.35" />
        </svg>
      </span>
      <input
        type="search"
        className={cn(
          controlBase,
          "h-10 rounded-full pl-10 pr-4 text-sm bg-white/80 border-(--maya-border-soft) placeholder:text-(--ink-muted)",
          className,
        )}
        {...props}
      />
    </div>
  );
}

export function Select({
  className,
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={cn(
        controlBase,
        "h-11 appearance-none bg-[url('data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2020%2020%22%20fill%3D%22%237E7C77%22%3E%3Cpath%20fill-rule%3D%22evenodd%22%20d%3D%22M5.23%207.21a.75.75%200%20011.06.02L10%2011.168l3.71-3.938a.75.75%200%20111.08%201.04l-4.25%204.5a.75.75%200%2001-1.08%200l-4.25-4.5a.75.75%200%2001.02-1.06z%22%20clip-rule%3D%22evenodd%22%2F%3E%3C%2Fsvg%3E')] bg-[length:1.25rem_1.25rem] bg-[right_0.85rem_center] bg-no-repeat pr-10",
        className,
      )}
      {...props}
    />
  );
}

export function Textarea({
  className,
  ...props
}: React.ComponentProps<"textarea">) {
  return (
    <textarea
      className={cn(controlBase, "py-3 min-h-[96px]", className)}
      {...props}
    />
  );
}

export function Checkbox({
  label,
  className,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & { label: React.ReactNode }) {
  return (
    <label
      className={cn(
        "inline-flex items-center gap-2.5 text-sm font-medium text-(--ink) cursor-pointer select-none",
        className,
      )}
    >
      <input
        type="checkbox"
        className="size-4 rounded-md border-(--maya-border-soft) text-(--maya-neutral-black) accent-(--maya-neutral-black) focus:ring-0"
        {...props}
      />
      {label}
    </label>
  );
}

export function Field({
  label,
  htmlFor,
  hint,
  error,
  className,
  children,
}: {
  label: string;
  htmlFor: string;
  hint?: string;
  error?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={className}>
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {error ? (
        <FieldError id={`${htmlFor}-error`}>{error}</FieldError>
      ) : hint ? (
        <p className="mt-1.5 text-xs text-(--ink-muted)">{hint}</p>
      ) : null}
    </div>
  );
}

/** Error junto a un campo o a una línea (ADR-091): mismo ícono y color en toda la app. */
export function FieldError({ children, id, className }: { children: React.ReactNode; id?: string; className?: string }) {
  return (
    <p id={id} role="alert" className={cn("mt-1.5 flex items-start gap-1.5 text-xs leading-snug text-danger", className)}>
      <svg viewBox="0 0 24 24" className="mt-px size-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7.5v5.5M12 16v.01" />
      </svg>
      <span>{children}</span>
    </p>
  );
}
