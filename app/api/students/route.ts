import { databaseError } from "@/lib/api/database-error"
import { NextResponse } from "next/server"
import { SAFE_PROFILE_COLUMNS, isAuthFailure, requireAdminProfile } from "@/lib/auth/api-auth"

export async function GET(request: Request) {
  const auth = await requireAdminProfile(request)
  if (isAuthFailure(auth)) return auth.response

  const { data: students, error } = await auth.supabase
    .from("profiles")
    .select(SAFE_PROFILE_COLUMNS)
    .eq("role", "student")
    .order("created_at", { ascending: false })

  if (error) {
    return databaseError(error)
  }

  return NextResponse.json(students)
}

export async function POST(request: Request) {
  const auth = await requireAdminProfile(request)
  if (isAuthFailure(auth)) return auth.response
  return NextResponse.json({ error: "Use /api/admin/create-user para criar perfil e login juntos." }, { status: 410 })
}

export async function PUT(request: Request) {
  const auth = await requireAdminProfile(request)
  if (isAuthFailure(auth)) return auth.response

  return NextResponse.json({ error: "Use PATCH /api/students/:id para editar o perfil." }, { status: 410 })
}
