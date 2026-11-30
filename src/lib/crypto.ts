import crypto from "node:crypto";

function getRawKey(): Buffer {
  const hexKey = process.env.CREDENTIALS_ENCRYPTION_KEY;
  if (hexKey && /^[0-9a-fA-F]{64}$/.test(hexKey)) {
    return Buffer.from(hexKey, "hex");
  }
  const fallback = process.env.BETTER_AUTH_SECRET || "default-dev-key-change-in-prod";
  return crypto.createHash("sha256").update(fallback).digest();
}

/**
 * Encrypts plaintext with AES-256-GCM -> "ivHex:cipherHex:authTagHex"
 * Compatible 1:1 with Python cryptography AESGCM(key).decrypt(iv, cipher + tag, None)
 */
export function encryptSecret(plainText: string): string {
  const key = getRawKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plainText, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("hex")}:${encrypted.toString("hex")}:${tag.toString("hex")}`;
}

export function decryptSecret(payload: string): string {
  const parts = payload.split(":");
  if (parts.length !== 3) {
    throw new Error("Invalid encrypted secret format");
  }
  const [ivHex, cipherHex, tagHex] = parts;
  const key = getRawKey();
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(ivHex, "hex")
  );
  decipher.setAuthTag(Buffer.from(tagHex, "hex"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(cipherHex, "hex")),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}
