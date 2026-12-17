import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Request, Response } from "express";

vi.mock("../../../src/services/membership.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../src/services/membership.js")>();
  return { ...actual, getMembershipRole: vi.fn() };
});

import { getMembershipRole, roleAtLeast } from "../../../src/services/membership.js";
import { workspaceContext, requireRole } from "../../../src/middleware/workspace.js";
import { bearerForUser } from "../../utils/auth-headers.js";

function mockRes() {
  const res: any = {};
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  return res as Response & { status: ReturnType<typeof vi.fn>; json: ReturnType<typeof vi.fn> };
}

function mockReq(headers: Record<string, string> = {}): Request {
  return { headers } as unknown as Request;
}

beforeEach(() => { vi.mocked(getMembershipRole).mockReset(); });

describe("workspaceContext", () => {
  it("401 sem Bearer", async () => {
    const res = mockRes();
    const next = vi.fn();
    await workspaceContext(mockReq(), res, next);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json.mock.calls[0][0].error).toBe("unauthorized");
    expect(next).not.toHaveBeenCalled();
  });

  it("401 com Bearer inválido", async () => {
    const res = mockRes();
    const next = vi.fn();
    await workspaceContext(mockReq({ authorization: "Bearer not-a-token" }), res, next);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json.mock.calls[0][0].error).toBe("unauthorized");
    expect(next).not.toHaveBeenCalled();
  });

  it("400 workspace_required com cabeçalho só de espaços", async () => {
    const res = mockRes();
    const next = vi.fn();
    await workspaceContext(
      mockReq({ authorization: bearerForUser({ sub: "u1" }), "x-workspace-id": "   " }),
      res,
      next,
    );
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json.mock.calls[0][0].error).toBe("workspace_required");
    expect(next).not.toHaveBeenCalled();
  });

  it("500 quando getMembershipRole lança", async () => {
    vi.mocked(getMembershipRole).mockImplementation(() => Promise.reject(new Error("db down")));
    const res = mockRes();
    const next = vi.fn();
    await workspaceContext(
      mockReq({ authorization: bearerForUser({ sub: "u1" }), "x-workspace-id": "ws-1" }),
      res,
      next,
    );
    expect(res.status).toHaveBeenCalledWith(500);
    expect(next).not.toHaveBeenCalled();
  });

  it("400 workspace_required sem cabeçalho", async () => {
    const res = mockRes();
    const next = vi.fn();
    await workspaceContext(mockReq({ authorization: bearerForUser({ sub: "u1" }) }), res, next);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json.mock.calls[0][0].error).toBe("workspace_required");
  });

  it("404 workspace_not_found quando não é membro", async () => {
    vi.mocked(getMembershipRole).mockResolvedValue(null);
    const res = mockRes();
    const next = vi.fn();
    await workspaceContext(
      mockReq({ authorization: bearerForUser({ sub: "u1" }), "x-workspace-id": "ws-1" }),
      res,
      next,
    );
    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json.mock.calls[0][0].error).toBe("workspace_not_found");
    expect(next).not.toHaveBeenCalled();
  });

  it("membro viewer chama next e preenche req.workspace", async () => {
    vi.mocked(getMembershipRole).mockResolvedValue("viewer");
    const res = mockRes();
    const next = vi.fn();
    const req = mockReq({ authorization: bearerForUser({ sub: "u1" }), "x-workspace-id": "ws-1" });
    await workspaceContext(req, res, next);
    expect(next).toHaveBeenCalledOnce();
    expect(req.workspace).toEqual({ id: "ws-1", role: "viewer" });
    expect(getMembershipRole).toHaveBeenCalledWith("u1", "ws-1");
  });
});

describe("requireRole", () => {
  const run = (min: "editor" | "owner", role: "viewer" | "editor" | "owner") => {
    const res = mockRes();
    const next = vi.fn();
    const req = { workspace: { id: "ws-1", role } } as unknown as Request;
    requireRole(min)(req, res, next);
    return { res, next };
  };

  it("editor exigido: viewer recebe 403 forbidden", () => {
    const { res, next } = run("editor", "viewer");
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json.mock.calls[0][0].error).toBe("forbidden");
    expect(next).not.toHaveBeenCalled();
  });
  it("editor exigido: editor passa", () => {
    expect(run("editor", "editor").next).toHaveBeenCalledOnce();
  });
  it("owner exigido: editor recebe 403", () => {
    const { res } = run("owner", "editor");
    expect(res.status).toHaveBeenCalledWith(403);
  });
});

describe("roleAtLeast", () => {
  it("compara papéis", () => {
    expect(roleAtLeast("owner", "editor")).toBe(true);
    expect(roleAtLeast("viewer", "editor")).toBe(false);
  });
});
