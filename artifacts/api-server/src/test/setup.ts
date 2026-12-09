import { beforeEach } from "vitest";

process.env["TOKEN_SECRET"] =
  process.env["TOKEN_SECRET"] ??
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env["DATABASE_URL"] =
  process.env["DATABASE_URL"] ?? "postgres://test:test@localhost:5432/test";
process.env["JWT_SECRET"] = process.env["JWT_SECRET"] ?? "test-jwt-secret";
process.env["NODE_ENV"] = process.env["NODE_ENV"] ?? "test";
delete process.env["REDIS_URL"];
delete process.env["YOUTUBE_API_KEY"];

// Route handlers memoise responses in an in-process cache (RedisClient
// `cached`). Clear it between tests so one test's payload never leaks into
// the next one's assertions.
beforeEach(async () => {
  const { cacheDelByPattern } = await import("../services/RedisClient.js");
  await cacheDelByPattern("");
});
