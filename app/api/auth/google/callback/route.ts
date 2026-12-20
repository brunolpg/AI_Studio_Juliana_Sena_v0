import crypto from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { AuthGuardError, requireStaff } from "@/lib/auth/guards";
import { encryptGoogleToken } from "@/lib/security/token-crypto";
import {
  getGmailRedirectUri,
  getGoogleOAuthClientConfig,
  sanitizeReturnToPath,
  verifySignedOAuthState,
} from "@/lib/google-gmail/gmail-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const GOOGLE_OAUTH_STATE_COOKIE = "google_oauth_state";

function buildRedirectUrl(requestUrl: string, returnPath: string, params: Record<string, string>) {
  const url = new URL(sanitizeReturnToPath(returnPath, "/clinical"), requestUrl);
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  return url.toString();
}

function redirectClearingStateCookie(
  requestUrl: string,
  returnPath: string,
  params: Record<string, string>
) {
  const response = NextResponse.redirect(buildRedirectUrl(requestUrl, returnPath, params));
  response.cookies.set({
    name: GOOGLE_OAUTH_STATE_COOKIE,
    value: "",
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/api/auth/google",
    maxAge: 0,
  });
  return response;
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export async function GET(request: Request) {
  const reqUrl = new URL(request.url);
  const code = reqUrl.searchParams.get("code");
  const stateParam = reqUrl.searchParams.get("state");
  const oauthError = reqUrl.searchParams.get("error");

  const cookieStore = await cookies();
  const stateCookie = cookieStore.get(GOOGLE_OAUTH_STATE_COOKIE)?.value || "";

  const parsedState = verifySignedOAuthState(stateParam);
  const returnTo = parsedState?.returnTo || "/clinical";

  if (oauthError) {
    return redirectClearingStateCookie(request.url, returnTo, { gmail_error: oauthError });
  }

  let ctx: Awaited<ReturnType<typeof requireStaff>>;
  try {
    ctx = await requireStaff();
  } catch (err) {
    if (err instanceof AuthGuardError && err.status === 403) {
      return redirectClearingStateCookie(request.url, "/", { gmail_error: "forbidden" });
    }
    return redirectClearingStateCookie(request.url, "/login", { gmail_error: "unauthenticated" });
  }

  // Anti-CSRF: exige correspondência exata (constant-time) com o cookie HttpOnly assinado
  if (
    !stateParam ||
    !stateCookie ||
    !timingSafeStringEqual(stateParam, stateCookie) ||
    !parsedState ||
    parsedState.userId !== ctx.user.id
  ) {
    return redirectClearingStateCookie(request.url, returnTo, { gmail_error: "invalid_state" });
  }

  if (!code) {
    return redirectClearingStateCookie(request.url, returnTo, { gmail_error: "missing_code" });
  }

  const { clientId, clientSecret } = getGoogleOAuthClientConfig();
  if (!clientId || !clientSecret) {
    console.error("[Google OAuth Callback] GOOGLE_CLIENT_ID ou GOOGLE_CLIENT_SECRET ausentes.");
    return redirectClearingStateCookie(request.url, returnTo, {
      gmail_error: "missing_credentials",
    });
  }

  try {
    const redirectUri = getGmailRedirectUri(request);

    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
      }),
    });

    if (!tokenRes.ok) {
      const errBody = await tokenRes.text().catch(() => tokenRes.statusText);
      console.error("[Google OAuth Callback] Erro na troca de código por token:", tokenRes.status, errBody);
      return redirectClearingStateCookie(request.url, returnTo, {
        gmail_error: "token_exchange_failed",
      });
    }

    const tokenData = await tokenRes.json();
    const accessToken: string | undefined = tokenData.access_token;
    const newRefreshToken: string | undefined = tokenData.refresh_token;
    const expiresIn = Number(tokenData.expires_in || 3600);
    const returnedScope: string = String(tokenData.scope || "");
    const tokenType: string = String(tokenData.token_type || "Bearer");

    if (!accessToken) {
      return redirectClearingStateCookie(request.url, returnTo, {
        gmail_error: "missing_access_token",
      });
    }

    if (!returnedScope.includes("gmail.send")) {
      return redirectClearingStateCookie(request.url, returnTo, {
        gmail_error: "missing_gmail_scope",
      });
    }

    // Identifica o e-mail Google autorizado
    let authorizedEmail = "";
    try {
      const userInfoRes = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (userInfoRes.ok) {
        const userInfo = await userInfoRes.json();
        authorizedEmail = String(userInfo?.email || "").trim().toLowerCase();
      }
    } catch (infoErr) {
      console.warn("[Google OAuth Callback] Aviso ao consultar userinfo:", infoErr);
    }

    // Preserva refresh_token e escopos anteriores caso o Google não envie novo refresh_token
    const { data: existingToken } = await ctx.supabase
      .from("google_tokens")
      .select("refresh_token, scope, calendar_id")
      .eq("user_id", ctx.user.id)
      .maybeSingle();

    const mergedScopes = Array.from(
      new Set(
        [...(existingToken?.scope || "").split(/\s+/), ...returnedScope.split(/\s+/)]
          .map((s) => s.trim())
          .filter(Boolean)
      )
    ).join(" ");

    const expiryDate = Date.now() + expiresIn * 1000;
    const encryptedAccessToken = encryptGoogleToken(accessToken);
    const rawRefreshToken = newRefreshToken || existingToken?.refresh_token || null;
    const encryptedRefreshToken = rawRefreshToken
      ? encryptGoogleToken(rawRefreshToken)
      : null;

    const { error: upsertErr } = await ctx.supabase.from("google_tokens").upsert(
      {
        user_id: ctx.user.id,
        access_token: encryptedAccessToken,
        refresh_token: encryptedRefreshToken,
        expiry_date: expiryDate,
        scope: mergedScopes || returnedScope,
        token_type: tokenType,
        calendar_id: existingToken?.calendar_id || "primary",
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id" }
    );

    if (upsertErr) {
      console.error("[Google OAuth Callback] Erro ao persistir tokens em google_tokens:", upsertErr);
      return redirectClearingStateCookie(request.url, returnTo, {
        gmail_error: "db_persist_failed",
      });
    }

    const redirectParams: Record<string, string> = { gmail_connected: "1" };
    if (authorizedEmail) {
      redirectParams.gmail_account = authorizedEmail;
    }

    return redirectClearingStateCookie(request.url, returnTo, redirectParams);
  } catch (err) {
    console.error("[Google OAuth Callback] Exceção inesperada:", err);
    return redirectClearingStateCookie(request.url, returnTo, {
      gmail_error: "unexpected_error",
    });
  }
}
