import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

export async function middleware(request: NextRequest) {
  let response = NextResponse.next({
    request: {
      headers: request.headers,
    },
  });

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseAnonKey || supabaseUrl.includes("your-project")) {
    return response;
  }

  const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({
          request,
        });
        cookiesToSet.forEach(({ name, value, options }) =>
          response.cookies.set(name, value, options)
        );
      },
    },
  });

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const pathname = request.nextUrl.pathname;

  const isPrivateRoute =
    pathname.startsWith("/dashboard") ||
    pathname.startsWith("/patients") ||
    pathname.startsWith("/clinical") ||
    pathname.startsWith("/appointments") ||
    pathname.startsWith("/formulas") ||
    pathname.startsWith("/pops") ||
    pathname.startsWith("/termos") ||
    pathname.startsWith("/disponibilidade");

  if (!user) {
    if (isPrivateRoute) {
      const loginUrl = new URL("/login", request.url);
      loginUrl.searchParams.set("redirect", pathname);
      return NextResponse.redirect(loginUrl);
    }
    return response;
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .maybeSingle();

  const normalizedRole = String(profile?.role || "").toLowerCase().trim();
  const role =
    normalizedRole === "profissional"
      ? "profissional"
      : normalizedRole === "administrador" || normalizedRole === "admin"
      ? "administrador"
      : "paciente";

  // Paciente autenticado é bloqueado em todas as rotas exclusivas de staff
  if (role === "paciente") {
    const isStaffOnlyRoute =
      pathname.startsWith("/dashboard") ||
      pathname.startsWith("/patients") ||
      pathname.startsWith("/formulas") ||
      pathname.startsWith("/pops") ||
      pathname.startsWith("/termos") ||
      pathname.startsWith("/disponibilidade");

    if (isStaffOnlyRoute) {
      return NextResponse.redirect(new URL("/", request.url));
    }
  }

  return response;
}

export const config = {
  matcher: [
    "/dashboard/:path*",
    "/patients/:path*",
    "/clinical/:path*",
    "/appointments/:path*",
    "/formulas/:path*",
    "/pops/:path*",
    "/termos/:path*",
    "/disponibilidade/:path*",
  ],
};
