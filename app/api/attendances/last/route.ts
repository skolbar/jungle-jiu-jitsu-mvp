import { databaseError } from "@/lib/api/database-error"
import { createAdminClient } from "@/lib/supabase/admin"
import { NextResponse } from "next/server"
import { isAuthFailure, requireAdminProfile } from "@/lib/auth/api-auth"

export async function GET(request: Request) {
  const auth = await requireAdminProfile(request)
  if (isAuthFailure(auth)) return auth.response

  const { data, error } = await createAdminClient().rpc("training_summary")
  if (error) return databaseError(error)
  return NextResponse.json(data)
}
