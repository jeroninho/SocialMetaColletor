import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { listWorkspaces, type Workspace, type WorkspaceRole } from "@workspace/api-client-react";
import { useAuth } from "@/context/auth";
import { WORKSPACE_NOT_FOUND_EVENT, WORKSPACE_STORAGE_KEY, isWorkspaceNotFound } from "@/lib/api-url";

const RANK: Record<WorkspaceRole, number> = { viewer: 1, editor: 2, owner: 3 };

interface WorkspaceContextValue {
  workspaces: Workspace[];
  active: Workspace | null;
  loading: boolean;
  error: boolean;
  setActive: (id: string) => void;
  can: (min: WorkspaceRole) => boolean;
  refresh: () => Promise<void>;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [activeId, setActiveId] = useState<string | null>(() => localStorage.getItem(WORKSPACE_STORAGE_KEY));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(false);
    try {
      const data = await listWorkspaces();
      setWorkspaces(data.workspaces);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  const userId = user?.id ?? null;
  useEffect(() => {
    if (userId) {
      setActiveId(localStorage.getItem(WORKSPACE_STORAGE_KEY));
      void refresh();
    } else {
      setWorkspaces([]);
    }
  }, [userId, refresh]);

  // Saved workspace if still in the list, otherwise the first one.
  const active = useMemo(
    () => workspaces.find((w) => w.id === activeId) ?? workspaces[0] ?? null,
    [workspaces, activeId],
  );

  // Keep storage in sync synchronously so child queries send the right header.
  if (userId && active && localStorage.getItem(WORKSPACE_STORAGE_KEY) !== active.id) {
    localStorage.setItem(WORKSPACE_STORAGE_KEY, active.id);
  }

  const setActive = useCallback(
    (id: string) => {
      localStorage.setItem(WORKSPACE_STORAGE_KEY, id);
      setActiveId(id);
      queryClient.clear();
    },
    [queryClient],
  );

  // The selected workspace was deleted or the user was removed from it: the API answers
  // 404 workspace_not_found. Forget it, reload the list and fall back to the first one.
  const recovering = useRef(false);
  const recoverFromMissingWorkspace = useCallback(async () => {
    if (recovering.current) return;
    recovering.current = true;
    try {
      localStorage.removeItem(WORKSPACE_STORAGE_KEY);
      setActiveId(null);
      await refresh();
      queryClient.clear();
    } finally {
      recovering.current = false;
    }
  }, [queryClient, refresh]);

  useEffect(() => {
    const onError = (err: unknown) => {
      if (isWorkspaceNotFound(err)) void recoverFromMissingWorkspace();
    };
    const unsubQueries = queryClient.getQueryCache().subscribe((event) => {
      if (event.type === "updated" && event.action.type === "error") onError(event.action.error);
    });
    const unsubMutations = queryClient.getMutationCache().subscribe((event) => {
      if (event.type === "updated" && event.action.type === "error") onError(event.action.error);
    });
    const onEvent = () => void recoverFromMissingWorkspace();
    window.addEventListener(WORKSPACE_NOT_FOUND_EVENT, onEvent);
    return () => {
      unsubQueries();
      unsubMutations();
      window.removeEventListener(WORKSPACE_NOT_FOUND_EVENT, onEvent);
    };
  }, [queryClient, recoverFromMissingWorkspace]);

  const can = useCallback(
    (min: WorkspaceRole) => (active ? RANK[active.role] >= RANK[min] : false),
    [active],
  );

  return (
    <WorkspaceContext.Provider value={{ workspaces, active, loading, error, setActive, can, refresh }}>
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error("useWorkspace must be used within WorkspaceProvider");
  return ctx;
}
