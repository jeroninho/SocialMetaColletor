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

/** Window event fired when the API answers 404 `workspace_not_found` for the selected workspace. */
export const WORKSPACE_NOT_FOUND_EVENT = "smc:workspace-not-found";

/** True for an API error body/ApiError carrying `workspace_not_found`. */
export function isWorkspaceNotFound(err: unknown): boolean {
  const e = err as { status?: number; data?: { error?: unknown } } | null;
  return e?.status === 404 && e.data?.error === "workspace_not_found";
}

export async function authFetch(url: string, options: RequestInit = {}): Promise<Response> {
  const headers = {
    ...getAuthHeaders(),
    ...(options.headers ?? {}),
  };
  const res = await fetch(url, { ...options, headers });
  if (res.status === 404) {
    const body = await res.clone().json().catch(() => null);
    if (body?.error === "workspace_not_found") window.dispatchEvent(new Event(WORKSPACE_NOT_FOUND_EVENT));
  }
  return res;
}

/** Returns the `next` query param only if it is a same-origin relative path. */
export function getSafeNext(search: string = window.location.search): string | null {
  const next = new URLSearchParams(search).get("next");
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return null;
  return next;
}
