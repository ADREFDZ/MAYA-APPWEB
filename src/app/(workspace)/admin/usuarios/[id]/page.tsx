import { notFound, redirect } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/session";
import { UserForm } from "./user-form";
import { MfaAdmin } from "./mfa-admin";
import { getTr } from "@/lib/i18n/server";
import { ADMIN } from "@/lib/i18n/phrases/admin";
import type { Metadata } from "next";
import { TITLES } from "@/lib/i18n/phrases/titles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr(TITLES))("Editar usuario") };
}

export default async function UsuarioPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await getCurrentUser();
  if (!me.permissions.has("admin.users.read")) redirect("/");

  const supabase = await createClient();
  const [{ data: user }, { data: roles }, { data: userRoles }, { data: branches }, { data: mfa }] = await Promise.all([
    supabase.from("profiles").select("id, email, full_name, branch_id, is_active").eq("id", id).maybeSingle(),
    supabase.from("roles").select("id, name, description").order("name"),
    supabase.from("user_roles").select("role_id").eq("user_id", id),
    supabase.from("branches").select("id, name").eq("is_active", true).order("name"),
    supabase.rpc("admin_users_mfa"),
  ]);
  if (!user) notFound();

  return (
    <div className="space-y-6">
      <PageHeader title={user.full_name || user.email} description={user.email} />
      <UserForm
        user={user}
        roles={roles ?? []}
        userRoleIds={(userRoles ?? []).map((r) => r.role_id)}
        branches={branches ?? []}
        canManage={me.permissions.has("admin.users.manage")}
      />
      <MfaAdmin
        userId={user.id}
        devices={((mfa ?? []) as { user_id: string; devices: number }[]).find((m) => m.user_id === user.id)?.devices ?? 0}
        canReset={me.permissions.has("admin.users.manage") && me.id !== user.id}
      />
    </div>
  );
}
