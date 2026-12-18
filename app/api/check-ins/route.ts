import { databaseError } from "@/lib/api/database-error"
import { NextResponse } from "next/server"
import { isAuthFailure, requireAuthenticatedProfile, requireStudentProfile } from "@/lib/auth/api-auth"
import { decideCheckIns } from "@/lib/api/check-in-decision"

export async function GET(request: Request) {
  const auth = await requireAuthenticatedProfile(request)
  if (isAuthFailure(auth)) return auth.response

  let query = auth.supabase
    .from("check_ins")
    .select(`
      id,
      status,
      created_at,
      validated_at,
      student:student_id (
        id,
        full_name,
        belt,
        degree,
        avatar_url
      )
    `)
    .order("created_at", { ascending: false })

  if (auth.profile.role !== "admin") {
    query = query.eq("student_id", auth.user.id)
  }

  const { data: checkIns, error } = await query

  if (error) {
    return databaseError(error)
  }

  return NextResponse.json(checkIns)
}

export async function POST(request: Request) {
  const auth = await requireStudentProfile(request)
  if (isAuthFailure(auth)) return auth.response

  const supabase = auth.supabase

  const { data, error } = await supabase
    .from("check_ins")
    .insert([
      {
        student_id: auth.user.id,
        status: "pending",
      },
    ])
    .select()
    .single()

  if (error) {
    return databaseError(error)
  }

  return NextResponse.json(data)
}

export function PATCH(request: Request) {
  return decideCheckIns(request, false)
}
