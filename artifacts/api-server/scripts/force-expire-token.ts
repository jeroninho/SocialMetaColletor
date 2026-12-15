// Dev only: forces a stored token to look expired so the refresh-on-use path
// can be validated by hand. Only runs an UPDATE on expires_at; never deletes.
//
// Uso:
//   pnpm --filter @workspace/api-server run dev:force-expire -- --workspace <id> --platform youtube
//
// Uses `pg` directly (not `@workspace/db`): that package is TypeScript with
// extensionless imports, which `node --experimental-strip-types` cannot resolve.
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import pg from "pg";

export interface Queryable {
  query(text: string, values?: unknown[]): Promise<{ rowCount: number | null }>;
}

/** Marks the (workspace, platform) token as expired one minute ago. Returns rows updated. */
export async function forceExpireToken(
  db: Queryable,
  workspaceId: string,
  platform: string,
): Promise<number> {
  const result = await db.query(
    "UPDATE tokens SET expires_at = now() - interval '1 minute' WHERE workspace_id = $1 AND platform = $2",
    [workspaceId, platform],
  );
  return result.rowCount ?? 0;
}

async function main(): Promise<number> {
  if (process.env.NODE_ENV === "production") {
    console.error("Recusado: este script não roda com NODE_ENV=production.");
    return 1;
  }
  const { values } = parseArgs({
    args: process.argv.slice(2).filter((a) => a !== "--"),
    options: { workspace: { type: "string" }, platform: { type: "string" } },
  });
  if (!values.workspace || !values.platform) {
    console.error("Uso: dev:force-expire -- --workspace <id> --platform <youtube|ga4|...>");
    return 1;
  }
  if (!process.env.DATABASE_URL) {
    console.error("DATABASE_URL não está definida.");
    return 1;
  }
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    const n = await forceExpireToken(client, values.workspace, values.platform);
    console.log(`${n} ${n === 1 ? "linha atualizada" : "linhas atualizadas"}`);
    return 0;
  } finally {
    await client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main();
}
