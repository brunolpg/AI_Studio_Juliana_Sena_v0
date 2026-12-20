import "server-only";
import crypto from "node:crypto";

export const ENCRYPTED_GOOGLE_TOKEN_PREFIX = "enc:v1:";

const IV_LENGTH_BYTES = 12;
const AUTH_TAG_LENGTH_BYTES = 16;

function deriveEncryptionKey(): Buffer {
  const rawKey = process.env.GOOGLE_TOKEN_ENCRYPTION_KEY?.trim() || "";

  if (!rawKey) {
    throw new Error(
      "GOOGLE_TOKEN_ENCRYPTION_KEY não configurada. Defina uma chave de criptografia de 32 bytes (64 hex ou >= 32 caracteres) no servidor."
    );
  }

  if (/^[0-9a-fA-F]{64}$/.test(rawKey)) {
    return Buffer.from(rawKey, "hex");
  }

  // Aceita chave Base64 exata de 32 bytes
  if (/^[A-Za-z0-9+/=]{43,44}$/.test(rawKey)) {
    const decoded = Buffer.from(rawKey, "base64");
    if (decoded.length === 32) {
      return decoded;
    }
  }

  if (Buffer.byteLength(rawKey, "utf8") < 32) {
    throw new Error(
      "GOOGLE_TOKEN_ENCRYPTION_KEY inválida: forneça no mínimo 32 bytes de entropia (ou 64 caracteres hexadecimais)."
    );
  }

  return crypto.createHash("sha256").update(rawKey, "utf8").digest();
}

export function isEncryptedGoogleToken(value?: string | null): boolean {
  return Boolean(value && value.startsWith(ENCRYPTED_GOOGLE_TOKEN_PREFIX));
}

export function isLegacyPlaintextGoogleToken(value?: string | null): boolean {
  if (!value) return false;
  return value.startsWith("ya29.") || value.startsWith("1//");
}

/**
 * Criptografa tokens OAuth do Google com AES-256-GCM e prefixo versionado `enc:v1:`.
 */
export function encryptGoogleToken(plaintext: string): string {
  if (!plaintext) return "";
  if (isEncryptedGoogleToken(plaintext)) {
    return plaintext;
  }

  const key = deriveEncryptionKey();
  const iv = crypto.randomBytes(IV_LENGTH_BYTES);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return `${ENCRYPTED_GOOGLE_TOKEN_PREFIX}${iv.toString("base64")}:${authTag.toString("base64")}:${encrypted.toString("base64")}`;
}

export interface DecryptedGoogleToken {
  plaintext: string;
  isLegacyPlaintext: boolean;
}

/**
 * Descriptografa tokens OAuth armazenados em `public.google_tokens`.
 * Suporta migração temporária transparente para tokens legados (`ya29.` ou `1//`).
 */
export function decryptGoogleToken(stored?: string | null): DecryptedGoogleToken {
  if (!stored) {
    return { plaintext: "", isLegacyPlaintext: false };
  }

  if (isEncryptedGoogleToken(stored)) {
    const payload = stored.slice(ENCRYPTED_GOOGLE_TOKEN_PREFIX.length);
    const parts = payload.split(":");
    if (parts.length !== 3) {
      throw new Error("Token Google criptografado com formato inválido.");
    }

    const [ivB64, tagB64, ctB64] = parts;
    const iv = Buffer.from(ivB64, "base64");
    const authTag = Buffer.from(tagB64, "base64");
    const ciphertext = Buffer.from(ctB64, "base64");

    if (iv.length !== IV_LENGTH_BYTES || authTag.length !== AUTH_TAG_LENGTH_BYTES) {
      throw new Error("Metadados criptográficos inválidos no token Google.");
    }

    const key = deriveEncryptionKey();
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(authTag);

    const decrypted = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]);

    return {
      plaintext: decrypted.toString("utf8"),
      isLegacyPlaintext: false,
    };
  }

  if (isLegacyPlaintextGoogleToken(stored)) {
    return {
      plaintext: stored,
      isLegacyPlaintext: true,
    };
  }

  throw new Error("Formato de token OAuth Google não reconhecido ou corrompido.");
}
