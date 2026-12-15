import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { encryptToken, decryptToken, looksLikeCiphertext, tryDecrypt } from "../../../src/utils/crypto.js";

const VALID_KEY =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

describe("utils/crypto AES-256-GCM token encryption", () => {
  const original = process.env["TOKEN_SECRET"];

  beforeEach(() => {
    process.env["TOKEN_SECRET"] = VALID_KEY;
  });

  afterAll(() => {
    process.env["TOKEN_SECRET"] = original ?? VALID_KEY;
  });

  it("roundtrips a plaintext token", () => {
    const cipher = encryptToken("oauth-access-token-123");
    expect(cipher).not.toContain("oauth-access-token-123");
    expect(decryptToken(cipher)).toBe("oauth-access-token-123");
  });

  it("produces distinct ciphertext for the same plaintext (random IV)", () => {
    const a = encryptToken("same-token");
    const b = encryptToken("same-token");
    expect(a).not.toBe(b);
    expect(decryptToken(a)).toBe("same-token");
    expect(decryptToken(b)).toBe("same-token");
  });

  it("throws on tampered ciphertext (auth-tag check)", () => {
    const cipher = encryptToken("important-token");
    const buf = Buffer.from(cipher, "base64url");
    // Flip a bit in the encrypted body region (after iv+authtag).
    buf[buf.length - 1] = buf[buf.length - 1] ^ 0x01;
    const tampered = buf.toString("base64url");
    expect(() => decryptToken(tampered)).toThrow();
  });

  it("throws when TOKEN_SECRET is missing", () => {
    delete process.env["TOKEN_SECRET"];
    expect(() => encryptToken("x")).toThrow(/TOKEN_SECRET/);
    expect(() => decryptToken("anything")).toThrow();
  });

  it("throws when TOKEN_SECRET is not 32 bytes", () => {
    process.env["TOKEN_SECRET"] = "deadbeef"; // 4 bytes
    expect(() => encryptToken("x")).toThrow(/32 bytes/);
  });

  it("throws on truncated ciphertext", () => {
    expect(() => decryptToken("abc")).toThrow();
  });
});

describe("utils/crypto tryDecrypt (strict decryption before a provider call)", () => {
  const original = process.env["TOKEN_SECRET"];

  beforeEach(() => {
    process.env["TOKEN_SECRET"] = VALID_KEY;
  });

  afterAll(() => {
    process.env["TOKEN_SECRET"] = original ?? VALID_KEY;
  });

  it("decrypts our ciphertext", () => {
    expect(tryDecrypt(encryptToken("refresh-1"))).toBe("refresh-1");
  });

  it("returns legacy plaintext Google tokens as is (not shaped like ciphertext)", () => {
    expect(looksLikeCiphertext("1//0gLegacyRefreshToken-abcdefghijklmnopqrstuvwxyz")).toBe(false);
    expect(tryDecrypt("1//0gLegacyRefreshToken-abcdefghijklmnopqrstuvwxyz")).toBe("1//0gLegacyRefreshToken-abcdefghijklmnopqrstuvwxyz");
    expect(tryDecrypt("ya29.a0AfH6SMlegacyaccess")).toBe("ya29.a0AfH6SMlegacyaccess");
    expect(tryDecrypt("short-plain")).toBe("short-plain");
  });

  it("returns null for ciphertext made with another key", () => {
    const other = (() => {
      process.env["TOKEN_SECRET"] = "f".repeat(64);
      try {
        return encryptToken("refresh-1");
      } finally {
        process.env["TOKEN_SECRET"] = VALID_KEY;
      }
    })();
    expect(looksLikeCiphertext(other)).toBe(true);
    expect(tryDecrypt(other)).toBeNull();
  });

  it("returns null for ciphertext when TOKEN_SECRET is missing or invalid", () => {
    const cipher = encryptToken("refresh-1");
    delete process.env["TOKEN_SECRET"];
    expect(tryDecrypt(cipher)).toBeNull();
    process.env["TOKEN_SECRET"] = "not-hex";
    expect(tryDecrypt(cipher)).toBeNull();
  });
});
