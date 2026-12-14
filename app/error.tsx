"use client"

import { Button } from "@/components/ui/button"

export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="min-h-screen flex flex-col items-center justify-center gap-4 p-6 text-center">
      <h1 className="text-xl font-semibold">Nao foi possivel carregar esta pagina</h1>
      <p>O servico pode estar temporariamente indisponivel. Tente novamente em instantes.</p>
      <Button onClick={reset}>Tentar novamente</Button>
    </main>
  )
}
