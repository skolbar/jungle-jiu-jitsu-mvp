import "server-only"
import { NextResponse } from "next/server"
import { requireAdminProfile, isAuthFailure } from "@/lib/auth/api-auth"
import { createAdminClient } from "@/lib/supabase/admin"
import { databaseError } from "@/lib/api/database-error"
import { bulkCheckInDecisionSchema, checkInDecisionSchema, parseJsonBody } from "@/lib/api/validation"

export async function decideCheckIns(request: Request, bulk: boolean) {
  const auth = await requireAdminProfile(request)
  if (isAuthFailure(auth)) return auth.response
  const parsed = bulk
    ? await parseJsonBody(request, bulkCheckInDecisionSchema)
    : await parseJsonBody(request, checkInDecisionSchema)
  if ("response" in parsed) return parsed.response

  const ids = "id" in parsed.data ? [parsed.data.id] : parsed.data.ids
  if (!ids) {
    // Older clients cannot identify which pending entries the admin reviewed.
    return NextResponse.json({ error: "Atualize o aplicativo ou valide um check-in por vez." }, { status: 409 })
  }
  const { data, error } = await createAdminClient().rpc("decide_check_ins", {
    p_admin: auth.user.id, p_ids: ids, p_status: parsed.data.status,
  })
  if (error) return databaseError(error)
  if (bulk) return NextResponse.json({ updated: data.updated, ignored: data.ignored, credited: data.credited })
  if (!data.decision) return NextResponse.json({ error: "Check-in já processado ou indisponível." }, { status: 409 })
  return NextResponse.json({ ...data.decision, credited: data.credited === 1 })
}
