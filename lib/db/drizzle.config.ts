import { defineConfig } from "drizzle-kit";
import fs from "fs";
import path from "path";

const rootEnvFile = path.join(__dirname, "../../.env");
if (fs.existsSync(rootEnvFile)) {
  process.loadEnvFile(rootEnvFile);
}

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL, ensure the database is provisioned");
}

export default defineConfig({
  // Relative path: drizzle-kit globs this, and Windows backslash paths break the glob.
  schema: "./src/schema/index.ts",
  out: "./migrations",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL,
  },
});
