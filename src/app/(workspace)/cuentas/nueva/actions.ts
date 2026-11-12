"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { accountFromFormData } from "@/lib/validation/accounts";

export type FormState = { error?: string; fieldErrors?: Record<string, string[] | undefined> };

export async function createAccount(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = accountFromFormData(formData);
  if (!parsed.success) {
    return { error: "Revisa los campos marcados.", fieldErrors: parsed.error.flatten().fieldErrors };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.from("accounts").insert(parsed.data).select("id").single();

  if (error) {
    if (error.code === "23505") return { error: "Ya existe una cuenta con ese RFC." };
    if (error.code === "42501") return { error: "Tu rol no tiene permiso para esta acción." };
    return { error: "No se pudo guardar la cuenta. Intenta de nuevo." };
  }

  revalidatePath("/cuentas");
  redirect(`/cuentas/${data.id}`);
}
