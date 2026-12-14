import "server-only"
import { NextResponse } from "next/server"

export function databaseError(error: { code?: string }, status = 500) {
  // Keep database details out of public responses and avoid logging submitted data.
  console.error("Database operation failed", { code: error.code ?? "unknown" })
  if (error.code === "23505") {
    return NextResponse.json({ error: "Este registro ja existe." }, { status: 409 })
  }
  return NextResponse.json({ error: "Nao foi possivel concluir a operacao. Tente novamente." }, { status })
}
