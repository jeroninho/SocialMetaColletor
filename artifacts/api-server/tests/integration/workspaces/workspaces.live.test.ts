/**
 * Live Postgres tests for workspaces, members and the personal workspace.
 * Skips when no live DATABASE_URL is configured. Uses the REAL membership
 * implementation (no registered test memberships).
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

describe.skipIf(!liveAvailable)("workspaces — live Postgres", () => {
  let app: Express;
  let handle: LiveDbHandle;

  beforeAll(async () => {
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
    await handle?.cleanup();
  });

  async function seedUser(id: string, nome = id): Promise<string> {
    const { usersTable } = await import("@workspace/db");
    await handle.db.insert(usersTable).values({
      id,
      email: `${id}@example.com`,
      nome,
      senhaHash: "x",
    });
    return bearerForUser({ sub: id, nome, email: `${id}@example.com` });
  }

  const as = (auth: string) => request.agent(app).set("Authorization", auth);

  async function createWs(auth: string, name = "Equipe"): Promise<string> {
    const res = await as(auth).post("/api/workspaces").send({ name });
    expect(res.status).toBe(201);
    return res.body.workspace.id as string;
  }

  async function addMember(workspaceId: string, userId: string, role: string) {
    const { workspaceMembersTable } = await import("@workspace/db");
    await handle.db.insert(workspaceMembersTable).values({ workspaceId, userId, role });
  }

  it("register creates 'Pessoal de {nome}' with the new user as owner", async () => {
    const res = await request(app)
      .post("/api/auth/register")
      .send({ email: "ana@example.com", nome: "Ana Silva", senha: "supersecret" });
    expect(res.status).toBe(201);

    const list = await as(`Bearer ${res.body.token}`).get("/api/workspaces");
    expect(list.status).toBe(200);
    expect(list.body.workspaces).toHaveLength(1);
    expect(list.body.workspaces[0]).toMatchObject({ name: "Pessoal de Ana Silva", role: "owner" });
  });

  it("concurrent GET /workspaces for a membership-less user creates exactly one workspace", async () => {
    const auth = await seedUser("racer", "Rui");
    const results = await Promise.all(
      Array.from({ length: 5 }, () => as(auth).get("/api/workspaces")),
    );
    for (const r of results) expect(r.status).toBe(200);
    const { rows } = await handle.pool.query<{ c: string }>("SELECT COUNT(*)::text AS c FROM workspaces");
    expect(rows[0]!.c).toBe("1");
  });

  it("requires authentication", async () => {
    const res = await request(app).get("/api/workspaces");
    expect(res.status).toBe(401);
    expect(res.body.error).toBe("unauthorized");
  });

  it("POST /workspaces returns 201 and the creator becomes owner", async () => {
    const auth = await seedUser("u1");
    const res = await as(auth).post("/api/workspaces").send({ name: "Marketing" });
    expect(res.status).toBe(201);
    expect(res.body.workspace).toMatchObject({ name: "Marketing", role: "owner" });

    const members = await as(auth).get(`/api/workspaces/${res.body.workspace.id}/members`);
    expect(members.status).toBe(200);
    expect(members.body.members).toHaveLength(1);
    expect(members.body.members[0]).toMatchObject({ userId: "u1", role: "owner", email: "u1@example.com" });
    expect(members.body.members[0].joinedAt).toBeTruthy();
  });

  it("POST /workspaces validates the name (1-80 chars, trimmed)", async () => {
    const auth = await seedUser("u1");
    expect((await as(auth).post("/api/workspaces").send({ name: "   " })).status).toBe(400);
    expect((await as(auth).post("/api/workspaces").send({ name: "x".repeat(81) })).status).toBe(400);
    const ok = await as(auth).post("/api/workspaces").send({ name: "  Padded  " });
    expect(ok.status).toBe(201);
    expect(ok.body.workspace.name).toBe("Padded");
  });

  it("a user with no memberships gets a personal workspace from GET /workspaces", async () => {
    const auth = await seedUser("lonely", "Maria");
    const res = await as(auth).get("/api/workspaces");
    expect(res.status).toBe(200);
    expect(res.body.workspaces).toHaveLength(1);
    expect(res.body.workspaces[0]).toMatchObject({ name: "Pessoal de Maria", role: "owner" });

    const again = await as(auth).get("/api/workspaces");
    expect(again.body.workspaces).toHaveLength(1);
  });

  it("owner renames; non-owner gets 403; non-member gets 404", async () => {
    const owner = await seedUser("owner");
    const editor = await seedUser("editor");
    const outsider = await seedUser("outsider");
    const wsId = await createWs(owner);
    await addMember(wsId, "editor", "editor");

    const ok = await as(owner).patch(`/api/workspaces/${wsId}`).send({ name: "Novo Nome" });
    expect(ok.status).toBe(200);
    expect(ok.body.workspace.name).toBe("Novo Nome");
    expect((await as(editor).patch(`/api/workspaces/${wsId}`).send({ name: "x" })).status).toBe(403);
    const hidden = await as(outsider).patch(`/api/workspaces/${wsId}`).send({ name: "x" });
    expect(hidden.status).toBe(404);
    expect(hidden.body.error).toBe("workspace_not_found");
  });

  it("the last owner cannot demote themselves (409 last_owner)", async () => {
    const owner = await seedUser("owner");
    const wsId = await createWs(owner);
    const res = await as(owner).patch(`/api/workspaces/${wsId}/members/owner`).send({ role: "editor" });
    expect(res.status).toBe(409);
    expect(res.body.error).toBe("last_owner");
  });

  it("the last owner cannot remove themselves (409 last_owner)", async () => {
    const owner = await seedUser("owner");
    const wsId = await createWs(owner);
    const res = await as(owner).delete(`/api/workspaces/${wsId}/members/owner`);
    expect(res.status).toBe(409);
    expect(res.body.error).toBe("last_owner");
  });

  it("with two owners, one can be demoted and the role changes", async () => {
    const owner = await seedUser("owner");
    await seedUser("second");
    const wsId = await createWs(owner);
    await addMember(wsId, "second", "owner");
    const res = await as(owner).patch(`/api/workspaces/${wsId}/members/second`).send({ role: "viewer" });
    expect(res.status).toBe(200);
    const members = await as(owner).get(`/api/workspaces/${wsId}/members`);
    expect(members.body.members.find((m: { userId: string }) => m.userId === "second").role).toBe("viewer");
  });

  it("an editor can leave the workspace (204) but cannot remove others (403)", async () => {
    const owner = await seedUser("owner");
    const editor = await seedUser("editor");
    await seedUser("viewer");
    const wsId = await createWs(owner);
    await addMember(wsId, "editor", "editor");
    await addMember(wsId, "viewer", "viewer");

    expect((await as(editor).delete(`/api/workspaces/${wsId}/members/viewer`)).status).toBe(403);
    expect((await as(editor).delete(`/api/workspaces/${wsId}/members/editor`)).status).toBe(204);
    const left = await as(editor).get(`/api/workspaces/${wsId}/members`);
    expect(left.status).toBe(404);
  });

  it("an editor cannot invite (403) and a non-member listing members gets 404", async () => {
    const owner = await seedUser("owner");
    const editor = await seedUser("editor");
    const outsider = await seedUser("outsider");
    const wsId = await createWs(owner);
    await addMember(wsId, "editor", "editor");

    const invite = await as(editor).post(`/api/workspaces/${wsId}/invites`).send({ role: "viewer" });
    expect(invite.status).toBe(403);
    expect(invite.body.error).toBe("forbidden");

    const members = await as(outsider).get(`/api/workspaces/${wsId}/members`);
    expect(members.status).toBe(404);
    expect(members.body.error).toBe("workspace_not_found");
  });

  it("deleting the workspace cascades members and invites", async () => {
    const owner = await seedUser("owner");
    const wsId = await createWs(owner);
    await as(owner).post(`/api/workspaces/${wsId}/invites`).send({ role: "viewer" });

    const count = async (table: string) =>
      Number((await handle.pool.query<{ c: string }>(`SELECT COUNT(*)::text AS c FROM ${table}`)).rows[0]!.c);
    expect(await count("workspace_invites")).toBe(1);

    const res = await as(owner).delete(`/api/workspaces/${wsId}`);
    expect(res.status).toBe(204);
    expect(await count("workspace_invites")).toBe(0);
    expect(await count("workspace_members")).toBe(0);
    const { workspacesTable } = await import("@workspace/db");
    expect(await handle.db.select().from(workspacesTable).where(eq(workspacesTable.id, wsId))).toHaveLength(0);
  });
});
