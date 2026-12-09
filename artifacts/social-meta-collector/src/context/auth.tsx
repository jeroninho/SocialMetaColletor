import { useQueryClient } from "@tanstack/react-query";
import React, { createContext, useContext, useEffect, useState, useCallback } from "react";

export interface AuthUser {
  id: string;
  email: string;
  nome: string;
  /** Global app role ("admin" | "user"), independent of workspace roles. */
  role?: string;
}

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  logout: () => void;
  refetch: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function getApiBase() {
  // The API server is mounted at the absolute `/api` path by the workspace
  // proxy, independent of this artifact's BASE_URL prefix.
  return "/api";
}

export function getToken(): string | null {
  return localStorage.getItem("smc_token");
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);

  const clearSession = useCallback(() => {
    localStorage.removeItem("smc_token");
    localStorage.removeItem("smc_workspace");
    queryClient.clear();
    setUser(null);
  }, [queryClient]);

  const fetchMe = useCallback(async () => {
    setLoading(true);
    const token = getToken();
    if (!token) {
      setUser(null);
      setLoading(false);
      return;
    }

    try {
      const res = await fetch(`${getApiBase()}/auth/me`, {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (res.ok) {
        const data = (await res.json()) as AuthUser;
        setUser(data);
      } else {
        clearSession();
      }
    } catch {
      // Network error: preserve token for retry, clear user to be safe
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, [clearSession]);

  useEffect(() => {
    void fetchMe();
  }, [fetchMe]);

  const logout = clearSession;

  return (
    <AuthContext.Provider value={{ user, loading, logout, refetch: fetchMe }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
