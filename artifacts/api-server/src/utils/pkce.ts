import { createHash, randomBytes } from "crypto";

/**
 * PKCE pair (RFC 7636), always S256.
 * verifier: 48 random bytes in base64url = 64 chars from [A-Za-z0-9-_].
 * challenge: base64url(sha256(verifier)).
 */
export function createPkcePair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(48).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}
