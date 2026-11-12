"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";

export type UserFormState = { error?: string; ok?: boolean };

const schema = z.object({
  id: z.string().uuid(),
  full_name: z.string().trim().max(120),
  branch_id: z.preprocess((v) => (v === "" ? null : v), z.string().uuid().nullable()),
  is_active: z.boolean(),
  role_ids: z.array(z.string().uuid()),
});

/**
 * Guarda datos y roles de un usuario. RLS exige admin.users.manage en cada paso y la base
 * impide quedarse sin administrador activo. Orden: datos → agregar roles → quitar roles.
 */
export async function updateUser(_prev: UserFormState, fd: FormData): Promise<UserFormState> {
  const parsed = schema.safeParse({
    id: fd.get("id"),
    full_name: fd.get("full_name") ?? "",
    branch_id: fd.get("branch_id") ?? "",
    is_active: fd.get("is_active") === "on",
    role_ids: fd.getAll("role_ids"),
  });
  if (!parsed.success) return { error: "Datos inválidos." };
  const { id, full_name, branch_id, is_active, role_ids } = parsed.data;

  const supabase = await createClient();
  const explain = (code?: string) =>
    code === "23514"
      ? "Debe quedar al menos un administrador de sistema activo."
      : code === "42501"
        ? "Tu rol no puede administrar usuarios."
        : "No se pudo guardar. Intenta de nuevo.";

  const { error: e1, count } = await supabase
    .from("profiles")
    .update({ full_name, branch_id, is_active }, { count: "exact" })
    .eq("id", id);
  if (e1) return { error: explain(e1.code) };
  if (!count) return { error: "Tu rol no puede administrar usuarios." };

  const { data: current, error: e2 } = await supabase.from("user_roles").select("role_id").eq("user_id", id);
  if (e2) return { error: explain(e2.code) };
  const have = new Set((current ?? []).map((r) => r.role_id));
  const want = new Set(role_ids);

  const toAdd = role_ids.filter((r) => !have.has(r));
  if (toAdd.length) {
    const { error } = await supabase.from("user_roles").insert(toAdd.map((role_id) => ({ user_id: id, role_id })));
    if (error) return { error: explain(error.code) };
  }

  const toRemove = [...have].filter((r) => !want.has(r));
  if (toRemove.length) {
    const { error } = await supabase.from("user_roles").delete().eq("user_id", id).in("role_id", toRemove);
    if (error) return { error: explain(error.code) };
  }

  revalidatePath("/admin/usuarios");
  revalidatePath(`/admin/usuarios/${id}`);
  return { ok: true };
}
