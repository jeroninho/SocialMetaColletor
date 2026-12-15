/**
 * Log fields of an unexpected error: names and codes only. Messages are left
 * out on purpose: a DB error message can carry query params (tokens), and a
 * provider message can carry provider text.
 */
export function errorFields(err: unknown): Record<string, unknown> {
  const e = err as { name?: unknown; code?: unknown; status?: unknown; cause?: { code?: unknown } } | null;
  return {
    error: err instanceof Error ? err.name : typeof err,
    code: e?.code ?? e?.cause?.code,
    ...(typeof e?.status === "number" ? { status: e.status } : {}),
  };
}
