"use client"

import type React from "react"
import { createContext, useContext, useState, useEffect, useCallback, useRef } from "react"
import { useRouter, usePathname } from "next/navigation"
import type { Profile } from "@/lib/domain/types"
import { logoutAction } from "@/app/actions/logout"

interface AuthContextType {
  user: Profile | null
  logout: () => Promise<void>
  isLoading: boolean
  refreshProfile: () => Promise<Profile | null>
}

const AuthContext = createContext<AuthContextType | undefined>(undefined)

async function fetchMe(signal?: AbortSignal): Promise<{ ok: true; user: Profile } | { ok: false; status: number }> {
  const res = await fetch("/api/auth/me", {
    method: "GET",
    cache: "no-store",
    signal,
  })

  if (!res.ok) {
    return { ok: false, status: res.status }
  }

  const json = await res.json()
  const user = (json?.user as Profile) ?? null
  if (!user) return { ok: false, status: 401 }

  return { ok: true, user }
}

function isPublicPath(pathname: string) {
  if (!pathname) return false
  if (pathname === "/login") return true
  if (pathname === "/politica-de-privacidade") return true
  if (pathname.startsWith("/auth/")) return true
  return false
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<Profile | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [loadedPath, setLoadedPath] = useState("")

  const router = useRouter()
  const pathname = usePathname()

  const abortRef = useRef<AbortController | null>(null)

  const refreshProfile = useCallback(async () => {
    // evita corrida/abort em navegação
    abortRef.current?.abort()
    const ac = new AbortController()
    abortRef.current = ac
    setLoadError(false)
    const timeout = setTimeout(() => ac.abort(), 15000)

    try {
      const result = await fetchMe(ac.signal)
      if (abortRef.current !== ac) return null

      if (!result.ok) {
        if (result.status === 401 || result.status === 403) {
          setUser(null)
          router.replace("/login")
        } else {
          setLoadError(true)
        }
        return null
      }

      setUser(result.user)
      return result.user
    } catch {
      if (abortRef.current === ac) setLoadError(true)
      return null
    } finally {
      clearTimeout(timeout)
    }
  }, [router])

  useEffect(() => {
    let mounted = true

    // Regra principal: NÃO consultar /api/auth/me em rotas públicas.
    // Isso elimina o spam infinito no /login e /auth/*.
    if (isPublicPath(pathname)) {
      if (mounted) {
        setUser(null)
        setIsLoading(false)
      }
      return () => {
        mounted = false
        abortRef.current?.abort()
        abortRef.current = null
      }
    }

    // Validate each private navigation; do not let child guards use a stale loading state.
    ;(async () => {
      try {
        await refreshProfile()
      } finally {
        if (mounted) {
          setIsLoading(false)
          setLoadedPath(pathname)
        }
      }
    })()

    return () => {
      mounted = false
      abortRef.current?.abort()
      abortRef.current = null
    }
  }, [pathname, refreshProfile])

  const logout = useCallback(async () => {
    abortRef.current?.abort()
    abortRef.current = null
    try {
      await logoutAction()
    } finally {
      setUser(null)
      // volta pro login sem ficar “pingando” /api/auth/me
      router.replace("/login")
    }
  }, [router])

  return (
    <AuthContext.Provider value={{ user, logout, isLoading: isLoading || (!isPublicPath(pathname) && loadedPath !== pathname), refreshProfile }}>
      {loadError && user && loadedPath===pathname && !isPublicPath(pathname) && (
        <div role="alert" className="bg-destructive p-3 text-center text-white">
          Não foi possível atualizar a sessão. <button className="underline" onClick={()=>void refreshProfile()}>Tentar novamente</button>
        </div>
      )}
      {loadError && (!user || loadedPath!==pathname) && !isPublicPath(pathname) ? (
        <main className="min-h-screen flex flex-col items-center justify-center gap-4 p-6 text-center" role="alert">
          <p>Nao foi possivel verificar sua sessao. Confira a conexao e tente novamente.</p>
          <button className="underline" onClick={() => window.location.reload()}>Tentar novamente</button>
        </main>
      ) : children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (!context) throw new Error("useAuth must be used within an AuthProvider")
  return context
}
