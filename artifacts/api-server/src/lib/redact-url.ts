/** Strips the query string and redacts invite tokens carried in the path. */
export function redactUrl(url: string | undefined): string | undefined {
  return url?.split("?")[0]?.replace(/^((?:\/api)?\/invites\/)[^/]+/, "$1[redacted]");
}
