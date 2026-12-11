// AES-256-GCM for integration credentials. The key lives in the server environment, never in the database.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export type Sealed = { ciphertext: string; iv: string; auth_tag: string };

export function parseVaultKey(raw: string | undefined): Buffer | null {
  if (!raw) return null;
  const key = Buffer.from(raw.trim(), "base64");
  return key.length === 32 ? key : null;
}

/** `context` (row id + provider) is authenticated so a ciphertext cannot be moved to another row. */
export function seal(key: Buffer, secret: string, context: string): Sealed {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(context));
  const ciphertext = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return { ciphertext: ciphertext.toString("base64"), iv: iv.toString("base64"), auth_tag: cipher.getAuthTag().toString("base64") };
}

export function open(key: Buffer, sealed: Sealed, context: string): string {
  const tag = Buffer.from(sealed.auth_tag, "base64");
  if (tag.length !== 16) throw new Error("vault_bad_tag");
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(sealed.iv, "base64"));
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(Buffer.from(sealed.ciphertext, "base64")), decipher.final()]).toString("utf8");
}

export const isPlausibleApiKey = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_\-.]{20,200}$/.test(v);
