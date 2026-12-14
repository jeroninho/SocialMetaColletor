/**
 * Migration 0003: token status columns + oauth_flows.
 * Applies 0000..0003 to a throw-away schema; checks columns, defaults, the
 * cascade FK and that a pre-existing token row ends up with status 'active'.
 * Skipped when no live DATABASE_URL is configured.
 */
import { afterEach, describe, expect, it } from "vitest";
import pg from "pg";
import { randomBytes } from "crypto";
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { getLiveDbUrl, isLiveDbAvailable } from "../../utils/live-db.js";

const liveAvailable = await isLiveDbAvailable();

const MIGRATIONS_DIR = fileURLToPath(new URL("../../../../../lib/db/migrations/", import.meta.url));

function statementsOf(file: string): string[] {
  const sql = readFileSync(`${MIGRATIONS_DIR}${file}`, "utf8");
  return sql
    .split("--> statement-breakpoint")
    .map((s) => s.replaceAll('"public".', "").trim())
    .filter((s) => s.replace(/--.*$/gm, "").trim().length > 0);
}

async function apply(pool: pg.Pool, file: string) {
  for (const stmt of statementsOf(file)) {
    await pool.query(stmt);
  }
}

const openSchemas: { pool: pg.Pool; name: string }[] = [];

async function tempSchema(): Promise<pg.Pool> {
  const url = getLiveDbUrl()!;
  const name = `vmig_${process.pid}_${Date.now()}_${randomBytes(3).toString("hex")}`;
  const admin = new pg.Pool({ connectionString: url, max: 1 });
  try {
    await admin.query(`CREATE SCHEMA "${name}"`);
  } finally {
    await admin.end();
  }
  const pool = new pg.Pool({ connectionString: url, max: 2, options: `-c search_path=${name}` });
  openSchemas.push({ pool, name });
  return pool;
}

afterEach(async () => {
  while (openSchemas.length > 0) {
    const { pool, name } = openSchemas.pop()!;
    await pool.end().catch(() => undefined);
    const admin = new pg.Pool({ connectionString: getLiveDbUrl()!, max: 1 });
    try {
      await admin.query(`DROP SCHEMA "${name}" CASCADE`);
    } finally {
      await admin.end();
    }
  }
});


describe.skipIf(!liveAvailable)("migration 0003 token status + oauth_flows", () => {
  it("adds status columns, keeps old tokens active, creates oauth_flows with cascade FK", async () => {
    const pool = await tempSchema();
    await apply(pool, "0000_baseline.sql");
    await pool.query(
      `INSERT INTO users (id, email, nome, senha_hash, role) VALUES ('u1', 'sdd-test-m3@example.com', 'U', 'x', 'admin')`,
    );
    await pool.query(
      `INSERT INTO tokens (platform, account_name, access_token) VALUES ('youtube', 'chan', 'enc')`,
    );
    await apply(pool, "0001_workspaces.sql");
    await apply(pool, "0002_metadata_nullable_metrics.sql");
    await apply(pool, "0003_token_status_oauth_flows.sql");

    const cols = await pool.query<{ column_name: string; is_nullable: string; column_default: string | null }>(
      `SELECT column_name, is_nullable, column_default FROM information_schema.columns
       WHERE table_schema = current_schema() AND table_name = 'tokens'
         AND column_name IN ('status','status_reason','last_refreshed_at','refresh_failures')
       ORDER BY column_name`,
    );
    const byName = Object.fromEntries(cols.rows.map((c) => [c.column_name, c]));
    expect(Object.keys(byName).sort()).toEqual(["last_refreshed_at", "refresh_failures", "status", "status_reason"]);
    expect(byName.status!.is_nullable).toBe("NO");
    expect(byName.status!.column_default).toContain("'active'");
    expect(byName.refresh_failures!.is_nullable).toBe("NO");
    expect(byName.refresh_failures!.column_default).toBe("0");
    expect(byName.status_reason!.is_nullable).toBe("YES");
    expect(byName.last_refreshed_at!.is_nullable).toBe("YES");

    const tok = await pool.query(`SELECT status, status_reason, refresh_failures, last_refreshed_at FROM tokens`);
    expect(tok.rows).toEqual([{ status: "active", status_reason: null, refresh_failures: 0, last_refreshed_at: null }]);

    const flowCols = await pool.query<{ column_name: string; is_nullable: string }>(
      `SELECT column_name, is_nullable FROM information_schema.columns
       WHERE table_schema = current_schema() AND table_name = 'oauth_flows'`,
    );
    const f = Object.fromEntries(flowCols.rows.map((c) => [c.column_name, c.is_nullable]));
    expect(f).toEqual({
      id: "NO", kind: "NO", platform: "YES", user_id: "NO", workspace_id: "NO",
      code_verifier: "YES", expires_at: "NO", consumed_at: "YES", created_at: "NO",
    });

    const ws = await pool.query<{ id: string }>(`SELECT id FROM workspaces WHERE created_by = 'u1'`);
    const wsId = ws.rows[0]!.id;
    await pool.query(
      `INSERT INTO oauth_flows (id, kind, platform, user_id, workspace_id, expires_at)
       VALUES ('f1', 'state', 'youtube', 'u1', $1, now() + interval '10 minutes')`,
      [wsId],
    );
    await pool.query(`DELETE FROM workspaces WHERE id = $1`, [wsId]);
    expect((await pool.query(`SELECT count(*)::int AS c FROM oauth_flows`)).rows[0].c).toBe(0);
  }, 180_000);
});
