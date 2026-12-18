import { NextResponse } from "next/server"
import { requireAdminProfile, requireAuthenticatedProfile, isAuthFailure } from "@/lib/auth/api-auth"
import { progressAction, progressError } from "@/lib/api/progress"
import { progressCommandSchema, parseJsonBody, uuidSchema } from "@/lib/api/validation"
import { createAdminClient } from "@/lib/supabase/admin"

type Context = { params: Promise<{ id: string }> }

export async function GET(request: Request, context: Context) {
  const auth = await requireAuthenticatedProfile(request)
  if (isAuthFailure(auth)) return auth.response
  const { id } = await context.params
  if (!uuidSchema.safeParse(id).success) return NextResponse.json({ error: "ID inválido" }, { status: 400 })
  if (auth.profile.role !== "admin" && id !== auth.user.id) {
    return NextResponse.json({ error: "Acesso negado" }, { status: 403 })
  }
  const { data, error } = await createAdminClient().rpc("progress_history", { p_actor: auth.user.id, p_student: id })
  if (error) return progressError(error)
  return NextResponse.json(data, { headers: { "Cache-Control": "private, no-store" } })
}

export async function POST(request: Request, context: Context) {
  const auth = await requireAdminProfile(request)
  if (isAuthFailure(auth)) return auth.response
  const { id } = await context.params
  if (!uuidSchema.safeParse(id).success) return NextResponse.json({ error: "ID inválido" }, { status: 400 })
  const parsed = await parseJsonBody(request, progressCommandSchema)
  if ("response" in parsed) return parsed.response
  return progressAction(auth.user.id, id, parsed.data)
}
