import { createAdminClient } from "@/lib/supabase/admin"
import { databaseError } from "@/lib/api/database-error"
import { NextResponse } from "next/server"
import { isAuthFailure, requireAdminProfile, requireAuthenticatedProfile } from "@/lib/auth/api-auth"
import { createAttendanceSchema, parseJsonBody, uuidSchema } from "@/lib/api/validation"

export async function GET(request: Request) {
  const auth = await requireAuthenticatedProfile(request)
  if (isAuthFailure(auth)) return auth.response

  const supabase = auth.supabase
  const { searchParams } = new URL(request.url)
  const studentId = searchParams.get("studentId")

  if (studentId && !uuidSchema.safeParse(studentId).success) {
    return NextResponse.json({ error: "Invalid student id" }, { status: 400 })
  }

  let query = supabase
    .from("attendances")
    .select(`
      id,
      student_id,
      date,
      created_at,
      student:student_id (
        id,
        full_name,
        belt,
        degree
      )
    `)
    .order("date", { ascending: false })

  if (auth.profile.role === "admin" && studentId) {
    query = query.eq("student_id", studentId)
  } else if (auth.profile.role === "student") {
    if (studentId && studentId !== auth.user.id) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 })
    }
    query = query.eq("student_id", auth.user.id)
  }

  const { data, error } = await query

  if (error) {
    return databaseError(error)
  }

  return NextResponse.json(data)
}

export async function POST(request: Request) {
  const auth = await requireAdminProfile(request)
  if (isAuthFailure(auth)) return auth.response

  const parsed = await parseJsonBody(request, createAttendanceSchema)
  if ("response" in parsed) return parsed.response

  const { studentId, date } = parsed.data
  const { data, error } = await createAdminClient().rpc("record_training", {
    p_student: studentId,
    ...(date ? { p_at: date.length === 10 ? date + "T12:00:00-03:00" : date } : {}),
  })
  if (error?.code === "P0002") return NextResponse.json({ error: "Aluno não encontrado." }, { status: 404 })
  if (error?.code === "22023") return NextResponse.json({ error: "Data inválida." }, { status: 400 })
  if (error) return databaseError(error)
  return NextResponse.json(data)
}
