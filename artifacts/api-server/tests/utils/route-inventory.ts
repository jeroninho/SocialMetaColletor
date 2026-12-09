/**
 * Lists every route mounted on an Express 5 router by walking `router.stack`.
 *
 * Express 5 (router 2.x) layers: a route layer has `layer.route`
 * (`route.path`, `route.methods`); a nested router layer has `layer.handle.stack`.
 * Routers in this app are mounted without a path (`router.use(subRouter)`), so
 * no prefix is accumulated; a layer that does carry a literal prefix is not
 * supported and makes the walk throw instead of silently reporting wrong paths.
 */
export interface MountedRoute {
  method: string;
  path: string;
}

interface LayerLike {
  route?: { path: unknown; methods: Record<string, boolean> };
  handle?: { stack?: LayerLike[] };
  matchers?: unknown[];
  name?: string;
  slash?: boolean;
}

/** Router-level `use()` with no path has a matcher that matches everything (fast_slash). */
function isMountedAtRoot(layer: LayerLike): boolean {
  // Express 5's Layer sets `slash = true` for a path-less `use()`.
  return layer.slash === true || (layer as { matchers?: unknown[] }).matchers?.length === 0 || mountsAllPaths(layer);
}

function mountsAllPaths(layer: LayerLike): boolean {
  const matcher = (layer.matchers ?? [])[0] as ((p: string) => unknown) | undefined;
  if (!matcher) return true;
  // A root mount matches an arbitrary path with an empty `path` capture.
  const m = matcher("/__probe__/x") as { path?: string } | false;
  return !!m && m.path === "";
}

export function listMountedRoutes(router: unknown): MountedRoute[] {
  const out: MountedRoute[] = [];
  const walk = (stack: LayerLike[]) => {
    for (const layer of stack) {
      if (layer.route) {
        const path = layer.route.path;
        if (typeof path !== "string") throw new Error(`Unsupported non-string route path: ${String(path)}`);
        for (const [method, on] of Object.entries(layer.route.methods)) {
          if (on) out.push({ method: method.toUpperCase(), path });
        }
      } else if (layer.handle?.stack) {
        if (!isMountedAtRoot(layer)) throw new Error("Router mounted under a path prefix is not supported");
        walk(layer.handle.stack);
      }
    }
  };
  walk((router as { stack: LayerLike[] }).stack);
  return out;
}
