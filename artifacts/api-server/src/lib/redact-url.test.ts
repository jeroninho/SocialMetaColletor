import { describe, expect, it } from "vitest";
import { redactUrl } from "./redact-url";

describe("redactUrl", () => {
  it("redacts the invite token in preview and accept paths", () => {
    expect(redactUrl("/api/invites/abc_DEF-123")).toBe("/api/invites/[redacted]");
    expect(redactUrl("/api/invites/abc_DEF-123/accept")).toBe("/api/invites/[redacted]/accept");
    expect(redactUrl("/invites/tok/accept?x=1")).toBe("/invites/[redacted]/accept");
  });
  it("strips the query and leaves other paths alone", () => {
    expect(redactUrl("/api/workspaces?a=b")).toBe("/api/workspaces");
    expect(redactUrl(undefined)).toBeUndefined();
  });
});
