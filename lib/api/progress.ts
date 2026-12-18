import "server-only"
import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { databaseError } from "@/lib/api/database-error"

export function progressError(error: { code?: string }) {
  if (error.code === "P0001") return NextResponse.json({
    error: "Operação incompatível com o estado atual. Atualize e confira o histórico antes de repetir.",
  }, { status: 409 })
  if (error.code === "P0002") return NextResponse.json({ error: "Aluno não encontrado." }, { status: 404 })
  if (error.code === "42501") return NextResponse.json({ error: "Acesso negado." }, { status: 403 })
  if (error.code === "22023") return NextResponse.json({ error: "Dados inválidos." }, { status: 400 })
  return databaseError(error)
}

export async function progressAction(actor: string, student: string, command: Record<string, unknown>) {
  const { data, error } = await createAdminClient().rpc("progress_action", {
    p_actor: actor, p_student: student, p_command: command,
  })
  if (error) return progressError(error)
  return NextResponse.json({ id: student, ...data })
}
