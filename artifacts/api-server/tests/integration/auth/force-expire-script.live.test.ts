/**
 * Live-Postgres test for the dev:force-expire script core. Runs only in an
 * isolated throw-away schema (see `createLiveDb`); skips without a live DB.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLiveDb, isLiveDbAvailable, type LiveDbHandle } from "../../utils/live-db.js";
import { forceExpireToken } from "../../../scripts/force-expire-token.js";

const liveAvailable = await isLiveDbAvailable();

describe.skipIf(!liveAvailable)("force-expire-token script — live Postgres", () => {
  let handle: LiveDbHandle;

  beforeAll(async () => {
    handle = await createLiveDb({ tables: ["tokens", "users"] });
    await handle.pool.query(
      "INSERT INTO users (id, email, nome, senha_hash) VALUES ('fe-u', 'fe@example.test', 'fe', 'x')",
    );
    await handle.pool.query("INSERT INTO workspaces (id, name, created_by) VALUES ('fe-ws', 'fe', 'fe-u')");
    await handle.pool.query(
      "INSERT INTO tokens (workspace_id, platform, account_name, access_token, expires_at) VALUES ('fe-ws', 'youtube', 'a', 'enc', now() + interval '1 hour')",
    );
  });

  afterAll(async () => {
    await handle?.cleanup();
  });

  it("expires only the targeted row and reports 1 row", async () => {
    expect(await forceExpireToken(handle.pool, "fe-ws", "youtube")).toBe(1);
    const { rows } = await handle.pool.query(
      "SELECT expires_at < now() AS expired, access_token FROM tokens WHERE workspace_id = 'fe-ws'",
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].expired).toBe(true);
    expect(rows[0].access_token).toBe("enc");
  });

  it("returns 0 when no row matches", async () => {
    expect(await forceExpireToken(handle.pool, "fe-ws", "ga4")).toBe(0);
  });
});
