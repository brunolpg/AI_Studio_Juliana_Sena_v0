import "server-only";
import crypto from "node:crypto";

export type SigningAlgorithm = "RS256" | "HS256";

export interface SignedHashResult {
  assinatura: string;
  algoritmo: SigningAlgorithm;
}

/**
 * Ordena recursivamente as chaves de um objeto/array para gerar
 * uma representação JSON canônica e determinística.
 */
export function canonicalizeJson(obj: any): string {
  if (obj === null || typeof obj !== "object") {
    return JSON.stringify(obj);
  }

  if (Array.isArray(obj)) {
    return "[" + obj.map((item) => canonicalizeJson(item)).join(",") + "]";
  }

  const sortedKeys = Object.keys(obj).sort();
  const pairs: string[] = [];

  for (const key of sortedKeys) {
    const val = obj[key];
    if (val !== undefined) {
      pairs.push(`${JSON.stringify(key)}:${canonicalizeJson(val)}`);
    }
  }

  return "{" + pairs.join(",") + "}";
}

/**
 * Calcula o Hash SHA-256 (hexadecimal) da string canônica.
 */
export function gerarHashSha256(canonicalStr: string): string {
  return crypto.createHash("sha256").update(canonicalStr, "utf8").digest("hex");
}

function normalizePem(rawPem: string): string {
  return rawPem.replace(/\\n/g, "\n").replace(/^"|"$/g, "").trim();
}

function isRsaPrivateKeyPem(pem: string): boolean {
  return (
    pem.includes("BEGIN PRIVATE KEY") ||
    pem.includes("BEGIN RSA PRIVATE KEY")
  );
}

/**
 * Assina o hash SHA-256 exigindo chave configurada no servidor:
 * - CLINICA_PRIVATE_KEY (PEM RSA) => algoritmo "RS256"
 * - CLINICAL_SIGNING_SECRET (>= 32 bytes) => algoritmo "HS256"
 * Lança erro explícito caso nenhuma chave válida esteja configurada.
 */
export function assinarHash(hash: string, privateKeyPem?: string): SignedHashResult {
  const configuredPem = (privateKeyPem || process.env.CLINICA_PRIVATE_KEY || "").trim();

  if (configuredPem) {
    const formattedPem = normalizePem(configuredPem);
    if (!isRsaPrivateKeyPem(formattedPem)) {
      throw new Error(
        "CLINICA_PRIVATE_KEY inválida: forneça uma chave privada RSA em formato PEM."
      );
    }

    const signer = crypto.createSign("SHA256");
    signer.update(hash, "utf8");
    signer.end();
    const assinatura = signer.sign(formattedPem, "base64");

    return {
      assinatura,
      algoritmo: "RS256",
    };
  }

  const hmacSecret = (process.env.CLINICAL_SIGNING_SECRET || "").trim();
  if (hmacSecret) {
    if (Buffer.byteLength(hmacSecret, "utf8") < 32) {
      throw new Error(
        "CLINICAL_SIGNING_SECRET inválida: o segredo deve conter no mínimo 32 bytes."
      );
    }

    const assinatura = crypto
      .createHmac("sha256", hmacSecret)
      .update(hash, "utf8")
      .digest("base64");

    return {
      assinatura,
      algoritmo: "HS256",
    };
  }

  const envLabel = process.env.NODE_ENV === "production" ? "em produção" : "no servidor";
  throw new Error(
    `Assinatura clínica indisponível ${envLabel}: configure CLINICA_PRIVATE_KEY (PEM RSA para RS256) ou CLINICAL_SIGNING_SECRET (mínimo 32 bytes para HS256).`
  );
}

export interface SignedPayloadResult {
  payloadCanonicoStr: string;
  payloadHash: string;
  assinatura: string;
  algoritmo: SigningAlgorithm;
  assinadoEm: string;
}

/**
 * Gera o payload canônico, calcula o hash SHA-256 e produz a assinatura digital autenticada.
 */
export function assinarPayloadSOAP(payload: Record<string, any>): SignedPayloadResult {
  const assinadoEm = payload.assinado_em || new Date().toISOString();
  const completePayload = {
    ...payload,
    assinado_em: assinadoEm,
  };

  const payloadCanonicoStr = canonicalizeJson(completePayload);
  const payloadHash = gerarHashSha256(payloadCanonicoStr);
  const { assinatura, algoritmo } = assinarHash(payloadHash);

  return {
    payloadCanonicoStr,
    payloadHash,
    assinatura,
    algoritmo,
    assinadoEm,
  };
}
