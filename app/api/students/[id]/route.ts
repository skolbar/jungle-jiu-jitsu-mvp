import { NextResponse } from "next/server"
import { progressAction } from "@/lib/api/progress"
import { SAFE_PROFILE_COLUMNS, isAuthFailure, requireAdminProfile } from "@/lib/auth/api-auth"
import { parseJsonBody, studentPatchSchema, uuidSchema } from "@/lib/api/validation"

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    if (!uuidSchema.safeParse(id).success) {
      return NextResponse.json({ error: "Invalid student id" }, { status: 400 })
    }

    const auth = await requireAdminProfile(request)
    if (isAuthFailure(auth)) return auth.response

    const supabase = auth.supabase
    const parsed = await parseJsonBody(request, studentPatchSchema)
    if ("response" in parsed) return parsed.response

    const body = parsed.data

    const { data: studentData, error: studentFetchError } = await supabase
      .from("profiles")
      .select("belt, degree, cycle_classes, total_classes")
      .eq("id", id)
      .single()

    if (studentFetchError || !studentData) {
      return NextResponse.json({ error: "Aluno nao encontrado" }, { status: 404 })
    }

    if (body.reset_cycle_classes) {
      if (!body.belt || body.degree === undefined || body.full_name !== undefined) {
        return NextResponse.json({ error: "Informe a graduação de destino." }, { status: 400 })
      }
      // Older clients send only the target. New clients also send the confirmed snapshot.
      return progressAction(auth.user.id, id, {
        action: "promote", belt: body.belt, degree: body.degree,
        expected_cycle: body.expected_cycle ?? studentData.cycle_classes,
        expected_total: body.expected_total ?? studentData.total_classes,
        expected_belt: body.expected_belt ?? studentData.belt,
        expected_degree: body.expected_degree ?? studentData.degree,
      })
    }

    const updatePayload: Record<string, string | number | boolean> = {
      updated_at: new Date().toISOString(),
    }

    if (body.full_name !== undefined) updatePayload.full_name = body.full_name
    if (body.belt !== undefined) updatePayload.belt = body.belt
    if (body.degree !== undefined) updatePayload.degree = body.degree

    let update = supabase
      .from("profiles")
      .update(updatePayload)
      .eq("id", id)
    // Do not overwrite a concurrent attendance import or graduation.
    if (body.belt !== undefined || body.degree !== undefined) {
      update = update.eq("belt", studentData.belt).eq("degree", studentData.degree)
    }
    const { data, error } = await update
      .select(SAFE_PROFILE_COLUMNS)
      .maybeSingle()

    if (error) throw error
    if (!data) {
      return NextResponse.json({ error: "O aluno foi alterado por outra operacao. Atualize e tente novamente." }, { status: 409 })
    }

    return NextResponse.json(data)
  } catch (error) {
    console.error("Error updating student:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    if (!uuidSchema.safeParse(id).success) {
      return NextResponse.json({ error: "Invalid student id" }, { status: 400 })
    }

    const auth = await requireAdminProfile(request)
    if (isAuthFailure(auth)) return auth.response

    const { error } = await auth.supabase.from("profiles").delete().eq("id", id)

    if (error) throw error

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("Error deleting student:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
