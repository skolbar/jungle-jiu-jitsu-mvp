import { NextResponse } from "next/server"
import { requireAdminProfile, isAuthFailure } from "@/lib/auth/api-auth"
import { absenceRunSchema, parseJsonBody } from "@/lib/api/validation"
import { progressError } from "@/lib/api/progress"
import { createAdminClient } from "@/lib/supabase/admin"

export async function GET(request: Request) {
  const auth = await requireAdminProfile(request)
  if (isAuthFailure(auth)) return auth.response
  const { data, error } = await createAdminClient().rpc("progress_overview", { p_actor: auth.user.id })
  if (error) return progressError(error)
  return NextResponse.json(data, { headers: { "Cache-Control": "private, no-store" } })
}

export async function POST(request: Request) {
  const auth = await requireAdminProfile(request)
  if (isAuthFailure(auth)) return auth.response
  const parsed = await parseJsonBody(request, absenceRunSchema)
  if ("response" in parsed) return parsed.response
  const { data, error } = await createAdminClient().rpc("process_absences", { p_apply: parsed.data.apply })
  if (error) return progressError(error)
  return NextResponse.json(data)
}
