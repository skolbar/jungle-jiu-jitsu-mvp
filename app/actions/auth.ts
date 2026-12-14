"use server"

import { createServerClient } from "@/lib/supabase/server"
import { isTemporaryAuthError } from "@/lib/auth/errors"

export async function loginAction(email: string, password: string) {
  if (typeof email !== "string" || typeof password !== "string" ||
      !email.trim() || email.length > 254 || !password || password.length > 128) {
    return { ok: false, error: "E-mail ou senha invalidos." }
  }
  const supabase = await createServerClient()

  const { data, error } = await supabase.auth.signInWithPassword({
    email: email.trim().toLowerCase(),
    password,
  })

  if (error) {
    return { ok: false, error: isTemporaryAuthError(error)
      ? "Servico de login temporariamente indisponivel. Tente novamente em instantes."
      : "E-mail ou senha invalidos." }
  }

  // IMPORTANT:
  // Do NOT redirect here. Let the client navigate after receiving ok=true.
  // The server action will set the auth cookies via @supabase/ssr cookie adapter.
  return { ok: true, userId: data.user?.id ?? null }
}
