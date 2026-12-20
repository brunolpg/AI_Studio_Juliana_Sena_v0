import { NextResponse } from "next/server";
import { AuthGuardError, requireStaff } from "@/lib/auth/guards";
import {
  GMAIL_OAUTH_SCOPES,
  PROFESSIONAL_GMAIL_EMAIL,
  createSignedOAuthState,
  getGmailRedirectUri,
  getGoogleOAuthClientConfig,
  sanitizeReturnToPath,
} from "@/lib/google-gmail/gmail-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const GOOGLE_OAUTH_STATE_COOKIE = "google_oauth_state";

export async function GET(request: Request) {
  let ctx: Awaited<ReturnType<typeof requireStaff>>;
  try {
    ctx = await requireStaff();
  } catch (err) {
    if (err instanceof AuthGuardError) {
      return NextResponse.json(
        { success: false, message: err.message },
        { status: err.status }
      );
    }
    return NextResponse.json(
      { success: false, message: "Sessão expirada. Faça login novamente." },
      { status: 401 }
    );
  }

  const { clientId } = getGoogleOAuthClientConfig();
  if (!clientId) {
    return NextResponse.json(
      {
        success: false,
        message: "GOOGLE_CLIENT_ID não configurado no servidor.",
      },
      { status: 500 }
    );
  }

  const reqUrl = new URL(request.url);
  let rawReturnTo = reqUrl.searchParams.get("returnTo");

  if (!rawReturnTo) {
    const referer = request.headers.get("referer");
    if (referer) {
      try {
        const refUrl = new URL(referer);
        if (refUrl.origin === reqUrl.origin) {
          rawReturnTo = refUrl.pathname;
        }
      } catch {
        // ignora referer inválido
      }
    }
  }

  const returnTo = sanitizeReturnToPath(rawReturnTo, "/clinical");
  const redirectUri = getGmailRedirectUri(request);
  const state = createSignedOAuthState({ userId: ctx.user.id, returnTo });

  const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authUrl.searchParams.set("client_id", clientId);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("access_type", "offline");
  authUrl.searchParams.set("prompt", "consent");
  authUrl.searchParams.set("include_granted_scopes", "true");
  authUrl.searchParams.set("login_hint", PROFESSIONAL_GMAIL_EMAIL);
  authUrl.searchParams.set("scope", GMAIL_OAUTH_SCOPES.join(" "));
  authUrl.searchParams.set("state", state);

  const response = NextResponse.redirect(authUrl.toString());
  response.cookies.set({
    name: GOOGLE_OAUTH_STATE_COOKIE,
    value: state,
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/api/auth/google",
    maxAge: 600,
  });

  return response;
}
