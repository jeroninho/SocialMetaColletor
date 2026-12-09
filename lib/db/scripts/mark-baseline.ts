// Marks the baseline migration (0000) as already applied on databases that were created
// with `drizzle-kit push` before versioned migrations existed. Run once, then use `migrate`.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import pg from "pg";

const migrationsDir = fileURLToPath(new URL("../migrations/", import.meta.url));
const sql = readFileSync(`${migrationsDir}0000_baseline.sql`, "utf8");
const journal = JSON.parse(readFileSync(`${migrationsDir}meta/_journal.json`, "utf8")) as {
  entries: { when: number }[];
};
const hash = createHash("sha256").update(sql).digest("hex");
const createdAt = journal.entries[0].when;

if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is not set.");
  process.exit(1);
}

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  const users = await client.query("select to_regclass('public.users') as t");
  if (!users.rows[0].t) {
    console.log("Skipped: table users does not exist (new database; run `migrate` instead).");
  } else {
    const hasTable = await client.query("select to_regclass('drizzle.__drizzle_migrations') as t");
    let count = 0;
    if (hasTable.rows[0].t) {
      count = Number((await client.query("select count(*) as c from drizzle.__drizzle_migrations")).rows[0].c);
    }
    if (count > 0) {
      console.log("Skipped: drizzle.__drizzle_migrations already has applied migrations.");
    } else {
      const workspaces = await client.query("select to_regclass('public.workspaces') as t");
      if (workspaces.rows[0].t) {
        // The schema is already past the baseline (e.g. created with `push`), but no migration
        // is recorded: marking only 0000 would make `migrate` re-run 0001 and fail or corrupt data.
        console.error(
          "Refusing: table workspaces already exists but no migration is recorded in " +
            "drizzle.__drizzle_migrations. This database is beyond the baseline; record the " +
            "applied migrations manually (see README) instead of running mark-baseline.",
        );
        process.exitCode = 1;
      } else {
        await client.query("begin");
        try {
          await client.query("create schema if not exists drizzle");
          await client.query(
            "create table if not exists drizzle.__drizzle_migrations (id serial primary key, hash text not null, created_at bigint)",
          );
          await client.query("insert into drizzle.__drizzle_migrations (hash, created_at) values ($1, $2)", [hash, createdAt]);
          await client.query("commit");
        } catch (err) {
          await client.query("rollback");
          throw err;
        }
        console.log("Baseline migration marked as applied.");
      }
    }
  }
} finally {
  await client.end();
}
