import { createBrowserClient as create } from "@supabase/ssr";

/** Cliente para el navegador (solo llave publicable; RLS protege los datos). Se usa para subir archivos. */
export function createBrowserClient() {
  return create(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!);
}
