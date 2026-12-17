import React from "react";
import { Redirect, useLocation, useRoute } from "wouter";
import { Loader2 } from "lucide-react";
import { useAcceptInvite, usePreviewInvite } from "@workspace/api-client-react";
import { useAuth } from "@/context/auth";
import { useWorkspace } from "@/context/workspace";
import { Button } from "@/components/ui/button";
import { ROLE_LABEL } from "@/components/workspace-switcher";

export default function InvitePage() {
  const [, params] = useRoute("/convite/:token");
  const token = params?.token ?? "";
  const { user, loading } = useAuth();
  const { setActive, refresh } = useWorkspace();
  const [, navigate] = useLocation();
  const preview = usePreviewInvite(token, { query: { retry: false } as never });
  const accept = useAcceptInvite();

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
      </div>
    );
  }
  if (!user) {
    return <Redirect to={`/login?next=${encodeURIComponent(`/convite/${token}`)}`} />;
  }

  async function handleAccept() {
    try {
      const res = await accept.mutateAsync({ token });
      await refresh();
      setActive(res.workspaceId);
      navigate("/dashboard");
    } catch {
      /* error rendered below */
    }
  }

  const status = (preview.error ?? accept.error) as { status?: number } | null;
  const gone = status?.status === 410;
  const notFound = status?.status === 404;

  return (
    <div className="min-h-screen flex items-center justify-center p-6">
      <div className="max-w-md w-full text-center space-y-6">
        {preview.isLoading ? (
          <Loader2 className="w-8 h-8 animate-spin mx-auto text-muted-foreground" />
        ) : gone ? (
          <p>Este convite expirou ou já foi usado.</p>
        ) : notFound || !preview.data ? (
          <p>Convite não encontrado.</p>
        ) : (
          <>
            <p className="text-lg">
              Você foi convidado para <strong>{preview.data.workspaceName}</strong> como{" "}
              <strong>{ROLE_LABEL[preview.data.role]}</strong>
            </p>
            {accept.isError && !gone && (
              <p className="text-sm text-destructive">Não foi possível entrar no workspace.</p>
            )}
            <Button onClick={() => void handleAccept()} disabled={accept.isPending}>
              Entrar no workspace
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
