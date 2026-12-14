import { createServerClient } from "@supabase/ssr"
import { NextResponse, type NextRequest } from "next/server"
import { isTemporaryAuthError } from "@/lib/auth/errors"

const adminPaths = [
  "/dashboard",
  "/alunos",
  "/catraca",
  "/graduacao",
  "/conteudos",
  "/comunicados",
  "/validar-checkins",
  "/configuracoes",
  "/membros",
  "/parceiros",
  "/auth/post-login",
]

const studentPrefix = "/student"

function isProtectedPath(pathname: string) {
  return [...adminPaths, studentPrefix].some((p) => pathname === p || pathname.startsWith(`${p}/`))
}

export async function updateSession(request: NextRequest) {
  const pathname = request.nextUrl.pathname

  if (!isProtectedPath(pathname)) {
    return NextResponse.next()
  }

  let response = NextResponse.next({ request })
  response.headers.set("Cache-Control", "private, no-store")
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll(cookies) {
          cookies.forEach(({ name, value }) => request.cookies.set(name, value))
          response = NextResponse.next({ request })
          response.headers.set("Cache-Control", "private, no-store")
          cookies.forEach(({ name, value, options }) => response.cookies.set(name, value, options))
        },
      },
    },
  )

  // Refresh before rendering: Server Components cannot persist rotated cookies.
  const { data: { user }, error } = await supabase.auth.getUser()
  if (error && isTemporaryAuthError(error)) {
    return new NextResponse("Servico temporariamente indisponivel. Tente novamente em instantes.", {
      status: 503,
      headers: { "Retry-After": "30", "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" },
    })
  }
  if (error || !user) {
    const url = request.nextUrl.clone()
    url.pathname = "/login"
    url.search = ""
    const redirect = NextResponse.redirect(url)
    response.cookies.getAll().forEach((cookie) => redirect.cookies.set(cookie))
    redirect.headers.set("Cache-Control", "private, no-store")
    return redirect
  }

  return response
}
