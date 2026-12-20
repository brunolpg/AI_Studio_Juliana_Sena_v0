import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { isSafeStorageUrlOrPath } from "@/lib/validations/storage-url";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function timingSafeCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function verifyWebhookRequest(req: Request, rawBody: string, secret: string): boolean {
  const signatureHeader =
    req.headers.get("x-infinitepay-signature") ||
    req.headers.get("x-webhook-signature") ||
    "";

  if (signatureHeader) {
    const cleanedSig = signatureHeader.replace(/^sha256=/i, "").trim();
    const expectedHex = crypto
      .createHmac("sha256", secret)
      .update(rawBody, "utf8")
      .digest("hex");
    const expectedB64 = crypto
      .createHmac("sha256", secret)
      .update(rawBody, "utf8")
      .digest("base64");

    if (timingSafeCompare(cleanedSig, expectedHex) || timingSafeCompare(cleanedSig, expectedB64)) {
      return true;
    }
    return false;
  }

  const secretHeader = req.headers.get("x-webhook-secret")?.trim() || "";
  if (secretHeader && timingSafeCompare(secretHeader, secret)) {
    return true;
  }

  const authHeader = req.headers.get("authorization")?.trim() || "";
  if (authHeader.toLowerCase().startsWith("bearer ")) {
    const bearerToken = authHeader.slice(7).trim();
    if (bearerToken && timingSafeCompare(bearerToken, secret)) {
      return true;
    }
  }

  return false;
}

function sanitizeReceiptUrl(rawUrl: unknown): string | null {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (isSafeStorageUrlOrPath(trimmed)) return trimmed;

  // Permite URL oficial HTTPS de recibo da InfinitePay
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol === "https:" &&
      (parsed.hostname === "infinitepay.io" || parsed.hostname.endsWith(".infinitepay.io"))
    ) {
      return trimmed;
    }
  } catch {
    // URL inválida
  }

  return null;
}

export async function POST(req: Request) {
  try {
    const webhookSecret = process.env.INFINITEPAY_WEBHOOK_SECRET?.trim() || "";
    if (!webhookSecret) {
      console.error("[InfinitePay Webhook] INFINITEPAY_WEBHOOK_SECRET não configurado.");
      return NextResponse.json(
        { error: "Webhook não configurado no servidor." },
        { status: 503 }
      );
    }

    const rawBody = await req.text();
    if (!verifyWebhookRequest(req, rawBody, webhookSecret)) {
      return NextResponse.json(
        { error: "Assinatura do webhook inválida ou ausente." },
        { status: 401 }
      );
    }

    let body: any;
    try {
      body = JSON.parse(rawBody);
    } catch {
      return NextResponse.json({ error: "Payload JSON inválido." }, { status: 400 });
    }

    // Extrai identificadores da notificação da InfinitePay
    const appointmentId = body.order_nsu || body.data?.order_nsu;
    const status = body.status || body.data?.status;
    const transactionNsu =
      body.transaction_nsu || body.data?.transaction_nsu || body.id;
    const receiptUrl = sanitizeReceiptUrl(
      body.receipt_url || body.data?.receipt_url || body.data?.receipt
    );

    if (!appointmentId || typeof appointmentId !== "string" || !UUID_REGEX.test(appointmentId)) {
      return NextResponse.json(
        { error: "order_nsu inválido ou não informado no payload." },
        { status: 400 }
      );
    }

    // Verifica se o status reflete pagamento concluído
    const isPaid =
      status === "paid" ||
      status === "approved" ||
      status === "confirmed" ||
      body.event === "payment.approved";

    if (isPaid) {
      const adminSupabase = getSupabaseAdminClient();
      if (!adminSupabase) {
        return NextResponse.json(
          { error: "Serviço de banco indisponível." },
          { status: 503 }
        );
      }

      await adminSupabase
        .from("appointments")
        .update({
          status_pagamento: "Pago",
          metodo_pagamento: "infinitepay",
          transacao_id: String(transactionNsu || ""),
          ...(receiptUrl ? { comprovante_url: receiptUrl } : {}),
          updated_at: new Date().toISOString(),
        })
        .eq("id", appointmentId);
    }

    return NextResponse.json({ received: true });
  } catch (err: any) {
    console.error("[InfinitePay Webhook Error]", err);
    return NextResponse.json(
      { error: "Erro ao processar webhook." },
      { status: 500 }
    );
  }
}
