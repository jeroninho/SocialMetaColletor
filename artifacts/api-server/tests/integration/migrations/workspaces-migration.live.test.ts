/**
 * Spec 6.8 — migration test.
 *
 * Applies the versioned SQL migrations from lib/db/migrations to a throw-away
 * schema in the real Postgres (same temp-schema idea as tests/utils/live-db.ts):
 * 0000_baseline, then seeds pre-workspace data, then 0001_workspaces and
 * 0002_metadata_nullable_metrics, and checks the backfill.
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

const DATA_TABLES = ["tokens", "metadata", "alert_rules", "alert_history", "sync_schedules", "fetch_history"];

describe.skipIf(!liveAvailable)("migrations 0000 → 0001 → 0002 on a database with data", () => {
  it("creates personal workspaces, assigns data to the admin's workspace, cleans orphans", async () => {
    const pool = await tempSchema();
    await apply(pool, "0000_baseline.sql");

    // Users: the oldest is NOT the admin, to prove the admin is preferred.
    await pool.query(
      `INSERT INTO users (id, email, nome, senha_hash, role, created_at) VALUES
        ('u-old', 'sdd-test-old@example.com', 'Old', 'x', 'user', now() - interval '3 days'),
        ('u-admin', 'sdd-test-admin@example.com', 'Admin', 'x', 'admin', now() - interval '2 days'),
        ('u-new', 'sdd-test-new@example.com', 'New', 'x', 'user', now() - interval '1 day')`,
    );
    await pool.query(
      `INSERT INTO tokens (platform, account_name, access_token) VALUES ('youtube', 'chan', 'enc')`,
    );
    await pool.query(
      `INSERT INTO metadata (platform, content_type, content_id, views, likes) VALUES ('youtube', 'video', 'v1', 42, 7)`,
    );
    await pool.query(
      `INSERT INTO alert_rules (id, user_id, name, platform, metric, condition, threshold, channel) VALUES
        (1, 'u-admin', 'rule', 'youtube', 'views', 'gt', 10, 'email'),
        (2, 'ghost-user', 'ghost rule', 'youtube', 'views', 'gt', 10, 'email')`,
    );
    await pool.query(
      `INSERT INTO alert_history (rule_id, rule_name, platform, metric, current_value, threshold, channel) VALUES
        (1, 'rule', 'youtube', 'views', 11, 10, 'email'),
        (999, 'orphan', 'youtube', 'views', 11, 10, 'email')`,
    );
    await pool.query(
      `INSERT INTO sync_schedules (user_id, platforms, interval_minutes) VALUES ('ghost-user', 'youtube', 60)`,
    );
    await pool.query(
      `INSERT INTO fetch_history (user_id, platform, url, title, author) VALUES
        ('u-new', 'youtube', 'https://y/1', 't', 'a'),
        ('ghost-user', 'youtube', 'https://y/2', 't', 'a')`,
    );

    await apply(pool, "0001_workspaces.sql");
    await apply(pool, "0002_metadata_nullable_metrics.sql");

    // One personal workspace per user, with the user as its only owner.
    const ws = await pool.query<{ id: string; created_by: string }>(`SELECT id, created_by FROM workspaces`);
    expect(ws.rows.map((r) => r.created_by).sort()).toEqual(["u-admin", "u-new", "u-old"]);
    const members = await pool.query<{ workspace_id: string; user_id: string; role: string }>(
      `SELECT workspace_id, user_id, role FROM workspace_members`,
    );
    expect(members.rows).toHaveLength(3);
    for (const w of ws.rows) {
      expect(members.rows.filter((m) => m.workspace_id === w.id)).toEqual([
        { workspace_id: w.id, user_id: w.created_by, role: "owner" },
      ]);
    }

    // Every data row lands in the admin's personal workspace.
    const adminWs = ws.rows.find((r) => r.created_by === "u-admin")!.id;
    for (const table of DATA_TABLES) {
      const { rows } = await pool.query<{ workspace_id: string }>(`SELECT DISTINCT workspace_id FROM ${table}`);
      expect(rows, table).toEqual([{ workspace_id: adminWs }]);
    }

    // Orphan alert_history row (rule 999) removed; the real one kept.
    const history = await pool.query<{ rule_id: number }>(`SELECT rule_id FROM alert_history`);
    expect(history.rows).toEqual([{ rule_id: 1 }]);

    // created_by pointing to a missing user is nulled; valid ones are kept.
    const rules = await pool.query(`SELECT id, created_by FROM alert_rules ORDER BY id`);
    expect(rules.rows).toEqual([{ id: 1, created_by: "u-admin" }, { id: 2, created_by: null }]);
    const sched = await pool.query(`SELECT created_by FROM sync_schedules`);
    expect(sched.rows).toEqual([{ created_by: null }]);
    const fh = await pool.query(`SELECT created_by FROM fetch_history ORDER BY url`);
    expect(fh.rows).toEqual([{ created_by: "u-new" }, { created_by: null }]);

    // Constraints present.
    const cons = await pool.query<{ conname: string }>(
      `SELECT c.conname FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace
       WHERE n.nspname = current_schema()`,
    );
    const names = new Set(cons.rows.map((r) => r.conname));
    for (const expected of [
      "tokens_workspace_platform_unique",
      "tokens_workspace_id_workspaces_id_fk",
      "metadata_workspace_id_workspaces_id_fk",
      "alert_rules_workspace_id_workspaces_id_fk",
      "alert_history_workspace_id_workspaces_id_fk",
      "sync_schedules_workspace_id_workspaces_id_fk",
      "fetch_history_workspace_id_workspaces_id_fk",
      "alert_history_rule_id_alert_rules_id_fk",
      "alert_rules_created_by_users_id_fk",
      "workspace_members_role_check",
    ]) {
      expect(names.has(expected), expected).toBe(true);
    }
    expect(names.has("tokens_platform_unique")).toBe(false);
    for (const table of DATA_TABLES) {
      const col = await pool.query<{ is_nullable: string }>(
        `SELECT is_nullable FROM information_schema.columns
         WHERE table_schema = current_schema() AND table_name = $1 AND column_name = 'workspace_id'`,
        [table],
      );
      expect(col.rows[0]?.is_nullable, table).toBe("NO");
    }

    // 0002: metadata metric columns are nullable without a default; existing values kept.
    const metricCols = await pool.query<{ column_name: string; is_nullable: string; column_default: string | null }>(
      `SELECT column_name, is_nullable, column_default FROM information_schema.columns
       WHERE table_schema = current_schema() AND table_name = 'metadata'
         AND column_name IN ('views','likes','comments','shares','impressions','reach','engagement_rate')
       ORDER BY column_name`,
    );
    expect(metricCols.rows).toHaveLength(7);
    for (const c of metricCols.rows) {
      expect(c.is_nullable, c.column_name).toBe("YES");
      expect(c.column_default, c.column_name).toBeNull();
    }
    const meta = await pool.query(`SELECT views, likes, shares FROM metadata`);
    expect(meta.rows).toEqual([{ views: 42, likes: 7, shares: 0 }]);
    await pool.query(
      `INSERT INTO metadata (workspace_id, platform, content_type, content_id) VALUES ($1, 'instagram', 'media', 'm1')`,
      [adminWs],
    );
    const inserted = await pool.query(`SELECT views, reach, engagement_rate FROM metadata WHERE content_id = 'm1'`);
    expect(inserted.rows).toEqual([{ views: null, reach: null, engagement_rate: null }]);
  }, 180_000);

  it("with no users, 0001 deletes the pre-existing data rows (documented behavior)", async () => {
    const pool = await tempSchema();
    await apply(pool, "0000_baseline.sql");
    await pool.query(
      `INSERT INTO tokens (platform, account_name, access_token) VALUES ('youtube', 'chan', 'enc')`,
    );
    await pool.query(
      `INSERT INTO metadata (platform, content_type, content_id) VALUES ('youtube', 'video', 'v1')`,
    );
    await pool.query(
      `INSERT INTO sync_schedules (user_id, platforms, interval_minutes) VALUES ('nobody', 'youtube', 60)`,
    );

    await apply(pool, "0001_workspaces.sql");
    await apply(pool, "0002_metadata_nullable_metrics.sql");

    expect((await pool.query(`SELECT count(*)::int AS c FROM workspaces`)).rows[0].c).toBe(0);
    for (const table of DATA_TABLES) {
      const { rows } = await pool.query<{ c: number }>(`SELECT count(*)::int AS c FROM ${table}`);
      expect(rows[0]!.c, table).toBe(0);
    }
  }, 180_000);
});
