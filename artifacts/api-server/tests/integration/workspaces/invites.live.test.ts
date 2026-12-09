/**
 * Live Postgres tests for invite links. Skips without a live DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { eq } from "drizzle-orm";
import { bearerForUser } from "../../utils/auth-headers.js";
import { createLiveDb, isLiveDbAvailable, type LiveDbHandle } from "../../utils/live-db.js";

const { dbRef } = vi.hoisted(() => ({
  dbRef: { current: null as LiveDbHandle["db"] | null },
}));

vi.mock("@workspace/db", async () => {
  const actual = await vi.importActual<typeof import("@workspace/db")>("@workspace/db");
  return new Proxy(actual, {
    get(target, key, receiver) {
      if (key === "db" && dbRef.current) return dbRef.current;
      return Reflect.get(target, key, receiver);
    },
  });
});

const liveAvailable = await isLiveDbAvailable();

describe.skipIf(!liveAvailable)("workspace invites — live Postgres", () => {
  let app: Express;
  let handle: LiveDbHandle;

  beforeAll(async () => {
    process.env["APP_BASE_URL"] = "http://app.test";
    handle = await createLiveDb({ tables: ["users"] });
    dbRef.current = handle.db;
    const { buildTestApp } = await import("../../utils/test-app.js");
    app = await buildTestApp();
  });

  beforeEach(async () => {
    await handle.pool.query("TRUNCATE TABLE workspaces, users CASCADE");
  });

  afterAll(async () => {
    dbRef.current = null;
    delete process.env["APP_BASE_URL"];
    await handle?.cleanup();
  });

  async function seedUser(id: string): Promise<string> {
    const { usersTable } = await import("@workspace/db");
    await handle.db.insert(usersTable).values({ id, email: `${id}@example.com`, nome: id, senhaHash: "x" });
    return bearerForUser({ sub: id, nome: id, email: `${id}@example.com` });
  }

  const as = (auth: string) => request.agent(app).set("Authorization", auth);

  async function setup() {
    const owner = await seedUser("owner");
    const guest = await seedUser("guest");
    const ws = await as(owner).post("/api/workspaces").send({ name: "Equipe" });
    const wsId = ws.body.workspace.id as string;
    return { owner, guest, wsId };
  }

  async function invite(owner: string, wsId: string, role = "viewer") {
    const res = await as(owner).post(`/api/workspaces/${wsId}/invites`).send({ role });
    expect(res.status).toBe(201);
    const url = res.body.url as string;
    const token = url.split("/convite/")[1]!;
    return { id: res.body.invite.id as string, token, url, body: res.body };
  }

  async function roleOf(wsId: string, userId: string): Promise<string | undefined> {
    const { workspaceMembersTable } = await import("@workspace/db");
    const rows = await handle.db.select().from(workspaceMembersTable).where(eq(workspaceMembersTable.userId, userId));
    return rows.find((r) => r.workspaceId === wsId)?.role;
  }

  it("owner invites as viewer; guest accepts and becomes a viewer member", async () => {
    const { owner, guest, wsId } = await setup();
    const inv = await invite(owner, wsId, "viewer");
    expect(inv.url.startsWith("http://app.test/convite/")).toBe(true);
    expect(inv.body.invite.role).toBe("viewer");
    expect(Date.parse(inv.body.invite.expiresAt)).toBeGreaterThan(Date.now() + 6.9 * 86400_000);

    const res = await as(guest).post(`/api/invites/${inv.token}/accept`).send({});
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ workspaceId: wsId, role: "viewer", alreadyMember: false });
    expect(await roleOf(wsId, "guest")).toBe("viewer");
  });

  it("never builds an invite link from an unsafe APP_BASE_URL (validated like OAuth redirects)", async () => {
    const { owner, wsId } = await setup();
    process.env["APP_BASE_URL"] = "javascript:alert(1)//";
    try {
      const res = await as(owner).post(`/api/workspaces/${wsId}/invites`).send({ role: "viewer" });
      expect(res.status).toBe(500);
      expect(JSON.stringify(res.body)).not.toContain("javascript:");
    } finally {
      process.env["APP_BASE_URL"] = "http://app.test";
    }
  });

  it("only editor or viewer invites can be created", async () => {
    const { owner, wsId } = await setup();
    const res = await as(owner).post(`/api/workspaces/${wsId}/invites`).send({ role: "owner" });
    expect(res.status).toBe(400);
  });

  it("public preview shows workspace name and role without login", async () => {
    const { owner, wsId } = await setup();
    const inv = await invite(owner, wsId, "editor");
    const res = await request(app).get(`/api/invites/${inv.token}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ workspaceName: "Equipe", role: "editor" });
    expect(res.body.expiresAt).toBeTruthy();
    expect((await request(app).get("/api/invites/nope")).status).toBe(404);
  });

  it("accepting requires login", async () => {
    const { owner, wsId } = await setup();
    const inv = await invite(owner, wsId);
    expect((await request(app).post(`/api/invites/${inv.token}/accept`).send({})).status).toBe(401);
  });

  it("accepting again returns 410 invite_used", async () => {
    const { owner, guest, wsId } = await setup();
    const other = await seedUser("other");
    const inv = await invite(owner, wsId);
    expect((await as(guest).post(`/api/invites/${inv.token}/accept`).send({})).status).toBe(200);
    const again = await as(other).post(`/api/invites/${inv.token}/accept`).send({});
    expect(again.status).toBe(410);
    expect(again.body.error).toBe("invite_used");
    expect((await request(app).get(`/api/invites/${inv.token}`)).body.error).toBe("invite_used");
  });

  it("an expired invite returns 410 invite_expired", async () => {
    const { owner, guest, wsId } = await setup();
    const inv = await invite(owner, wsId);
    await handle.pool.query("UPDATE workspace_invites SET expires_at = now() - interval '1 minute' WHERE id = $1", [inv.id]);
    const res = await as(guest).post(`/api/invites/${inv.token}/accept`).send({});
    expect(res.status).toBe(410);
    expect(res.body.error).toBe("invite_expired");
    expect(await roleOf(wsId, "guest")).toBeUndefined();
  });

  it("a revoked invite returns 410 invite_revoked", async () => {
    const { owner, guest, wsId } = await setup();
    const inv = await invite(owner, wsId);
    const del = await as(owner).delete(`/api/workspaces/${wsId}/invites/${inv.id}`);
    expect(del.status).toBe(204);
    const res = await as(guest).post(`/api/invites/${inv.token}/accept`).send({});
    expect(res.status).toBe(410);
    expect(res.body.error).toBe("invite_revoked");
  });

  it("an existing member accepting another invite gets alreadyMember and keeps their role", async () => {
    const { owner, wsId } = await setup();
    const inv = await invite(owner, wsId, "viewer");
    const res = await as(owner).post(`/api/invites/${inv.token}/accept`).send({});
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ workspaceId: wsId, role: "owner", alreadyMember: true });
    expect(await roleOf(wsId, "owner")).toBe("owner");
  });

  it("lists only active invites (owner only)", async () => {
    const { owner, guest, wsId } = await setup();
    const a = await invite(owner, wsId);
    const b = await invite(owner, wsId);
    await as(owner).delete(`/api/workspaces/${wsId}/invites/${b.id}`);
    const res = await as(owner).get(`/api/workspaces/${wsId}/invites`);
    expect(res.status).toBe(200);
    expect(res.body.invites.map((i: { id: string }) => i.id)).toEqual([a.id]);
    expect(JSON.stringify(res.body)).not.toContain(a.token);
    expect((await as(guest).get(`/api/workspaces/${wsId}/invites`)).status).toBe(404);
  });

  it("stores only the sha256 hash, never the token", async () => {
    const { owner, wsId } = await setup();
    const inv = await invite(owner, wsId);
    const { rows } = await handle.pool.query<{ token_hash: string }>("SELECT token_hash FROM workspace_invites WHERE id = $1", [inv.id]);
    const hash = rows[0]!.token_hash;
    expect(hash).not.toBe(inv.token);
    expect(hash).toHaveLength(64);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(inv.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("deleting the workspace removes its invite tokens (cascade)", async () => {
    const { owner, wsId } = await setup();
    await invite(owner, wsId);
    await as(owner).delete(`/api/workspaces/${wsId}`);
    const { rows } = await handle.pool.query<{ c: string }>("SELECT COUNT(*)::text AS c FROM workspace_invites");
    expect(rows[0]!.c).toBe("0");
  });
});
