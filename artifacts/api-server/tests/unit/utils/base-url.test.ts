import { afterEach, describe, expect, it } from "vitest";
import { getBaseUrl } from "../../../src/utils/base-url.js";

describe("getBaseUrl (shared by OAuth redirects and invite links)", () => {
  const original = process.env["APP_BASE_URL"];
  afterEach(() => {
    if (original === undefined) delete process.env["APP_BASE_URL"];
    else process.env["APP_BASE_URL"] = original;
  });

  it("defaults to the local frontend", () => {
    delete process.env["APP_BASE_URL"];
    expect(getBaseUrl()).toBe("http://localhost:5173");
  });

  it("normalizes a valid http(s) URL without the trailing slash", () => {
    process.env["APP_BASE_URL"] = " https://app.example.com/ ";
    expect(getBaseUrl()).toBe("https://app.example.com");
  });

  it("rejects non-http(s) or relative values", () => {
    for (const bad of ["javascript:alert(1)", "/relative", "not a url"]) {
      process.env["APP_BASE_URL"] = bad;
      expect(() => getBaseUrl(), bad).toThrow(/APP_BASE_URL/);
    }
  });
});
