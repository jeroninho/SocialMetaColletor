export function getApiUrl(): string {
  // The API server is mounted at the absolute `/api` path by the workspace
  // proxy, independent of this artifact's BASE_URL prefix.
  return "/api/";
}

export const WORKSPACE_STORAGE_KEY = "smc_workspace";

export function getWorkspaceId(): string | null {
  return localStorage.getItem(WORKSPACE_STORAGE_KEY);
}

export function getAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  const token = localStorage.getItem("smc_token");
  if (token) headers["Authorization"] = `Bearer ${token}`;
  const workspaceId = getWorkspaceId();
  if (workspaceId) headers["X-Workspace-Id"] = workspaceId;
  return headers;
}

export function authFetch(url: string, options: RequestInit = {}): Promise<Response> {
  const headers = {
    ...getAuthHeaders(),
    ...(options.headers ?? {}),
  };
  return fetch(url, { ...options, headers });
}

/** Returns the `next` query param only if it is a same-origin relative path. */
export function getSafeNext(search: string = window.location.search): string | null {
  const next = new URLSearchParams(search).get("next");
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return null;
  return next;
}
