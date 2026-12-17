import { createCipheriv, createDecipheriv, randomBytes } from "crypto";

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;

function getKey(): Buffer {
  const raw = process.env["TOKEN_SECRET"];
  if (!raw) throw new Error("TOKEN_SECRET env var is not set");
  const buf = Buffer.from(raw, "hex");
  if (buf.length !== 32) throw new Error("TOKEN_SECRET must be 32 bytes (64 hex chars)");
  return buf;
}

export function encryptToken(plaintext: string): string {
  const key = getKey();
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_LENGTH });

  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return Buffer.concat([iv, authTag, encrypted]).toString("base64url");
}

export function decryptToken(ciphertext: string): string {
  const key = getKey();
  const buf = Buffer.from(ciphertext, "base64url");

  if (buf.length < IV_LENGTH + AUTH_TAG_LENGTH + 1) {
    throw new Error("Invalid ciphertext length");
  }

  const iv = buf.subarray(0, IV_LENGTH);
  const authTag = buf.subarray(IV_LENGTH, IV_LENGTH + AUTH_TAG_LENGTH);
  const encrypted = buf.subarray(IV_LENGTH + AUTH_TAG_LENGTH);

  const decipher = createDecipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_LENGTH });
  decipher.setAuthTag(authTag);

  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
}

/**
 * Lenient variants used by the OAuth routes: when TOKEN_SECRET is missing or
 * invalid, encryption falls back to storing the plaintext, and decryption
 * returns the input unchanged (so such rows remain readable).
 */
export function safeEncrypt(plaintext: string): string {
  try {
    return encryptToken(plaintext);
  } catch {
    return plaintext;
  }
}

export function safeDecrypt(ciphertext: string): string {
  try {
    return decryptToken(ciphertext);
  } catch {
    return ciphertext;
  }
}

const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;

/**
 * True when `value` has the shape `encryptToken` produces: base64url only,
 * decoding to at least IV + auth tag + 1 byte (39+ characters).
 * Provider tokens stored in plaintext (legacy rows written while TOKEN_SECRET
 * was absent) normally fail this test: Google refresh tokens start with
 * `1//` and access tokens contain `.`, neither of which is base64url.
 */
export function looksLikeCiphertext(value: string): boolean {
  if (!BASE64URL_RE.test(value)) return false;
  return Buffer.from(value, "base64url").length >= IV_LENGTH + AUTH_TAG_LENGTH + 1;
}

/**
 * Strict decryption for a value that is about to be SENT to a provider
 * (refresh, revoke). Rule:
 * - shaped like ciphertext and decrypts with TOKEN_SECRET → the plaintext;
 * - NOT shaped like ciphertext → legacy plaintext row, returned as is;
 * - shaped like ciphertext but cannot be decrypted (TOKEN_SECRET missing,
 *   invalid or rotated, corrupt value) → `null`: the caller must not call the
 *   provider (it would send ciphertext and get the grant judged dead).
 * A legacy plaintext token that happens to be pure base64url of 39+ chars is
 * treated as undecryptable: the safe side (no call, no state change).
 */
export function tryDecrypt(value: string): string | null {
  if (!looksLikeCiphertext(value)) return value;
  try {
    return decryptToken(value);
  } catch {
    return null;
  }
}
