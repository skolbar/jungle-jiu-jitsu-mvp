import { NextResponse } from "next/server"
import { isAuthFailure, requireAuthenticatedProfile } from "@/lib/auth/api-auth"

export const dynamic = "force-dynamic"
export const revalidate = 0

export async function GET(request: Request) {
  const auth = await requireAuthenticatedProfile(request)
  if (isAuthFailure(auth)) return auth.response
  return NextResponse.json({ user: auth.profile }, { headers: { "Cache-Control": "private, no-store" } })
}
