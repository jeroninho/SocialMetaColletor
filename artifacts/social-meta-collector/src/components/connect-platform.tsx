import React, { useState } from "react";
import { useGetAuthStatus, getGetAuthStatusQueryKey } from "@workspace/api-client-react";
import { AlertCircle, Loader2, Plug } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { useWorkspace } from "@/context/workspace";
import { getToken } from "@/context/auth";
import { authFetch } from "@/lib/api-url";
import { connectionMessage, GENERIC_NETWORK } from "@/lib/connection-messages";

export const PLATFORM_NAMES: Record<string, string> = {
  youtube: "YouTube",
  instagram: "Instagram",
  facebook: "Facebook",
  tiktok: "TikTok",
  twitter: "X / Twitter",
  ga4: "Google Analytics",
  threads: "Threads",
};

export const METRIC_PLATFORMS = ["youtube", "instagram", "facebook", "tiktok", "twitter"] as const;

/** True for the 404 `{ error: "not_connected" }` returned by the API (generated client ApiError). */
export function isNotConnected(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { status?: unknown; data?: unknown };
  if (e.status !== 404) return false;
  const data = e.data as { error?: unknown } | null | undefined;
  return !!data && typeof data === "object" && data.error === "not_connected";
}

/** True for the 409 `{ error: "needs_reconnect", platform, reason }` returned when a token can't be used. */
export function isNeedsReconnect(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { status?: unknown; data?: unknown };
  if (e.status !== 409) return false;
  const data = e.data as { error?: unknown } | null | undefined;
  return !!data && typeof data === "object" && data.error === "needs_reconnect";
}

/** The `reason` of a 409 needs_reconnect error (undefined when absent). */
export function needsReconnectReason(error: unknown): string | undefined {
  const data = (error as { data?: { reason?: unknown } } | null | undefined)?.data;
  return typeof data?.reason === "string" ? data.reason : undefined;
}

/** Pt-BR message for a connection problem: Google networks say "Google", others their own name. */
export function platformConnectionMessage(platform: string, reason: string | null | undefined): string {
  const name = platform === "youtube" || platform === "ga4" ? "Google" : (PLATFORM_NAMES[platform] ?? GENERIC_NETWORK);
  return connectionMessage(reason, name);
}

export async function fetchConnectNonce(): Promise<string | null> {
  if (!getToken()) return null;
  try {
    const res = await authFetch("/api/auth/connect-nonce", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { nonce?: string };
    return data.nonce ?? null;
  } catch {
    return null;
  }
}

/** Starts the OAuth flow (nonce + redirect). Returns false when it could not start. */
export async function startConnect(platform: string): Promise<boolean> {
  const nonce = await fetchConnectNonce();
  if (!nonce) return false;
  window.location.href = `/api/auth/${platform}/connect?nonce=${encodeURIComponent(nonce)}`;
  return true;
}

export function ConnectPlatform({ platform }: { platform: string }) {
  const { can } = useWorkspace();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const name = PLATFORM_NAMES[platform] ?? platform;

  if (!can("editor")) {
    return (
      <Card className="flex flex-col items-center text-center p-6" data-testid={`no-connection-${platform}`}>
        <p className="text-sm font-medium">{name}</p>
        <p className="text-sm text-muted-foreground mt-1">Nenhuma conta conectada</p>
      </Card>
    );
  }

  const handle = async () => {
    setBusy(true);
    const ok = await startConnect(platform);
    if (!ok) {
      toast({
        title: "Erro",
        description: "Não foi possível iniciar a conexão. Verifique se você está autenticado.",
        variant: "destructive",
      });
      setBusy(false);
    }
  };

  return (
    <Card className="flex flex-col items-center text-center p-6">
      <Button onClick={handle} disabled={busy} data-testid={`button-connect-${platform}`}>
        {busy ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Plug className="w-4 h-4 mr-2" />}
        Conectar {name}
      </Button>
    </Card>
  );
}

/** Message plus "Reconectar" (editors only) for a connection whose token can't be used. */
export function NeedsReconnect({ platform, reason }: { platform: string; reason?: string | null }) {
  const { can } = useWorkspace();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);

  const handle = async () => {
    setBusy(true);
    const ok = await startConnect(platform);
    if (!ok) {
      toast({
        title: "Erro",
        description: "Não foi possível iniciar a conexão. Verifique se você está autenticado.",
        variant: "destructive",
      });
      setBusy(false);
    }
  };

  return (
    <Card className="flex flex-col items-center text-center p-6 gap-3" data-testid={`needs-reconnect-${platform}`}>
      <p className="text-sm text-amber-600 dark:text-amber-400 flex items-center gap-1.5 max-w-md">
        <AlertCircle className="w-4 h-4 shrink-0" />
        <span data-testid={`needs-reconnect-message-${platform}`}>{platformConnectionMessage(platform, reason)}</span>
      </p>
      {can("editor") && (
        <Button onClick={handle} disabled={busy} data-testid={`button-reconnect-${platform}`}>
          {busy ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Plug className="w-4 h-4 mr-2" />}
          Reconectar
        </Button>
      )}
    </Card>
  );
}

/** Connection map of the active workspace, from GET /api/auth/status. */
export function useConnections() {
  const { data, isLoading } = useGetAuthStatus({ query: { queryKey: getGetAuthStatusQueryKey() } });
  const map = data as
    | Record<string, { connected?: boolean; status?: string | null; statusReason?: string | null } | undefined>
    | undefined;
  return {
    isLoading,
    isConnected: (platform: string) => !!map?.[platform]?.connected,
    /** Set when the connection exists but the token needs a new login. */
    reconnectReason: (platform: string): string | null | undefined =>
      map?.[platform]?.connected && map[platform]?.status === "needs_reconnect"
        ? (map[platform]?.statusReason ?? "expired")
        : undefined,
  };
}

/** Renders children only when the platform is connected; otherwise only the connect button. */
export function PlatformGate({ platform, children }: { platform: string; children: React.ReactNode }) {
  const { isLoading, isConnected, reconnectReason } = useConnections();
  if (isLoading) return <Skeleton className="h-40 w-full rounded-md" />;
  if (!isConnected(platform)) return <ConnectPlatform platform={platform} />;
  const reason = reconnectReason(platform);
  if (reason !== undefined) return <NeedsReconnect platform={platform} reason={reason} />;
  return <>{children}</>;
}
