import { createHash } from "crypto";
import { describe, expect, it } from "vitest";
import { createPkcePair } from "../../../src/utils/pkce.js";

describe("utils/pkce createPkcePair (S256)", () => {
  it("returns a verifier of 43-128 chars using only the RFC 7636 unreserved set", () => {
    const { verifier } = createPkcePair();
    expect(verifier.length).toBeGreaterThanOrEqual(43);
    expect(verifier.length).toBeLessThanOrEqual(128);
    expect(verifier).toMatch(/^[A-Za-z0-9\-._~]+$/);
  });

  it("returns challenge = base64url(sha256(verifier))", () => {
    const { verifier, challenge } = createPkcePair();
    const expected = createHash("sha256").update(verifier).digest("base64url");
    expect(challenge).toBe(expected);
    expect(challenge).not.toMatch(/[+/=]/);
  });

  it("generates a different pair on each call", () => {
    const a = createPkcePair();
    const b = createPkcePair();
    expect(a.verifier).not.toBe(b.verifier);
    expect(a.challenge).not.toBe(b.challenge);
  });
});
