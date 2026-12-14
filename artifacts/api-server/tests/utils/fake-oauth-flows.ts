/**
 * In-memory stand-in for `src/services/oauthFlows.ts`, for mocked-DB tests:
 *
 *   vi.mock("<rel>/src/services/oauthFlows.js", () => import("<rel>/tests/utils/fake-oauth-flows.js"));
 *
 * Same contract as the real service (single use, 5/10-minute lifetimes,
 * platform check that burns a mismatched state). The real SQL is covered by
 * `tests/integration/auth/oauth/oauth-flows.live.test.ts`.
 */
import { randomBytes } from "crypto";

interface Flow {
  kind: "nonce" | "state";
  platform: string | null;
  userId: string;
  workspaceId: string;
  codeVerifier: string | null;
  expiresAt: number;
  consumedAt: number | null;
}

export const fakeFlows = new Map<string, Flow>();

function consume(id: string, kind: Flow["kind"]): Flow | null {
  const flow = fakeFlows.get(id);
  if (!flow || flow.kind !== kind || flow.consumedAt !== null || flow.expiresAt <= Date.now()) return null;
  flow.consumedAt = Date.now();
  return flow;
}

export async function createConnectNonce(userId: string, workspaceId: string): Promise<string> {
  const id = randomBytes(24).toString("hex");
  fakeFlows.set(id, {
    kind: "nonce", platform: null, userId, workspaceId, codeVerifier: null,
    expiresAt: Date.now() + 5 * 60 * 1000, consumedAt: null,
  });
  return id;
}

export async function consumeConnectNonce(nonce: string): Promise<{ userId: string; workspaceId: string } | null> {
  const flow = consume(nonce, "nonce");
  return flow ? { userId: flow.userId, workspaceId: flow.workspaceId } : null;
}

export async function createOauthState(
  platform: string,
  userId: string,
  workspaceId: string,
  opts: { codeVerifier?: string } = {},
): Promise<string> {
  const id = randomBytes(24).toString("hex");
  fakeFlows.set(id, {
    kind: "state", platform, userId, workspaceId, codeVerifier: opts.codeVerifier ?? null,
    expiresAt: Date.now() + 10 * 60 * 1000, consumedAt: null,
  });
  return id;
}

export async function consumeOauthState(
  state: string,
  platform: string,
): Promise<{ userId: string; workspaceId: string; codeVerifier: string | null } | null> {
  const flow = consume(state, "state");
  if (!flow || flow.platform !== platform) return null;
  return { userId: flow.userId, workspaceId: flow.workspaceId, codeVerifier: flow.codeVerifier };
}

export async function deleteStaleOauthFlows(now: Date): Promise<number> {
  const cutoff = now.getTime() - 24 * 60 * 60 * 1000;
  let n = 0;
  for (const [id, f] of fakeFlows) {
    if (f.expiresAt < cutoff || (f.consumedAt !== null && f.consumedAt < cutoff)) {
      fakeFlows.delete(id);
      n++;
    }
  }
  return n;
}
