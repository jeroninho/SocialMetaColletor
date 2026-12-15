import React, { useEffect, useRef, useState } from "react";
import { useSearch } from "wouter";
import {
  useGetAuthStatus,
  getGetAuthStatusQueryKey,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Youtube,
  Instagram,
  Facebook,
  CheckCircle,
  Loader2,
  AlertCircle,
  Music,
  Twitter,
  BarChart3,
  AtSign,
  Info,
  ChevronDown,
  ChevronUp,
  Sparkles,
  Megaphone,
  TrendingUp,
} from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { OAuthCredentialsSetup } from "@/components/oauth-credentials-setup";
import { useWorkspace } from "@/context/workspace";
import { useAuth } from "@/context/auth";
import { startConnect, platformConnectionMessage } from "@/components/connect-platform";
import { connectionMessage, GENERIC_NETWORK } from "@/lib/connection-messages";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { authFetch, getApiUrl } from "@/lib/api-url";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";

type ConnectablePlatform =
  | "youtube"
  | "instagram"
  | "facebook"
  | "tiktok"
  | "twitter"
  | "ga4"
  | "threads";

type ComingSoonPlatform = "meta_ads" | "google_ads";

const PLATFORM_LABELS: Record<string, string> = {
  youtube: "YouTube",
  instagram: "Instagram",
  facebook: "Facebook",
  tiktok: "TikTok",
  twitter: "X / Twitter",
  ga4: "Google Analytics 4",
  threads: "Threads",
};

interface PlatformDef {
  key: ConnectablePlatform;
  label: string;
  icon: React.ReactNode;
  brandColor: string;
  /** Marca preta: o ícone usa a tinta do tema e o cartão conectado ganha contorno no escuro. */
  neutralInk?: boolean;
  description: string;
  isNew?: boolean;
}

interface ComingSoonDef {
  key: ComingSoonPlatform;
  label: string;
  icon: React.ReactNode;
  brandColor: string;
  description: string;
}

const CONNECTABLE_PLATFORMS: PlatformDef[] = [
  {
    key: "youtube",
    label: "YouTube",
    icon: <Youtube className="w-6 h-6" />,
    brandColor: "#FF0000",
    description: "Métricas de canal, vídeos e analytics avançadas.",
  },
  {
    key: "instagram",
    label: "Instagram",
    icon: <Instagram className="w-6 h-6" />,
    brandColor: "#E1306C",
    description: "Perfil, posts e estatísticas de engajamento.",
  },
  {
    key: "facebook",
    label: "Facebook",
    icon: <Facebook className="w-6 h-6" />,
    brandColor: "#1877F2",
    description: "Páginas, publicações e métricas de engajamento.",
  },
  {
    key: "tiktok",
    label: "TikTok",
    icon: <Music className="w-6 h-6" />,
    brandColor: "#000000",
    neutralInk: true,
    description: "Perfil, vídeos e analytics da conta TikTok.",
  },
  {
    key: "twitter",
    label: "X / Twitter",
    icon: <Twitter className="w-6 h-6" />,
    brandColor: "#1DA1F2",
    description: "Tweets, perfil e métricas de impressões.",
  },
  {
    key: "ga4",
    label: "Google Analytics",
    icon: <BarChart3 className="w-6 h-6" />,
    brandColor: "#F9AB00",
    description: "Sessões, usuários e funis de conversão do GA4.",
    isNew: true,
  },
  {
    key: "threads",
    label: "Threads",
    icon: <AtSign className="w-6 h-6" />,
    brandColor: "#000000",
    neutralInk: true,
    description: "Posts, replies e insights do Threads.",
    isNew: true,
  },
];

const COMING_SOON_PLATFORMS: ComingSoonDef[] = [
  {
    key: "meta_ads",
    label: "Meta Ads",
    icon: <Megaphone className="w-6 h-6" />,
    brandColor: "#1877F2",
    description: "Campanhas, gasto, CTR e ROAS do Facebook e Instagram Ads.",
  },
  {
    key: "google_ads",
    label: "Google Ads",
    icon: <TrendingUp className="w-6 h-6" />,
    brandColor: "#4285F4",
    description: "Campanhas, custo, conversões e palavras-chave do Google Ads.",
  },
];

interface PlatformStatus {
  connected?: boolean;
  accountName?: string;
  connectedAt?: string;
  expiresAt?: string | null;
  needsReconnect?: boolean;
  missingScopes?: string[];
  configured?: boolean;
  status?: "active" | "needs_reconnect" | null;
  statusReason?: string | null;
}

/** YouTube and GA4 share one Google login: disconnecting one keeps the access for the other. */
const GOOGLE_SIBLING: Partial<Record<ConnectablePlatform, ConnectablePlatform>> = {
  youtube: "ga4",
  ga4: "youtube",
};

interface CardPlatformProps {
  def: PlatformDef;
  status: PlatformStatus | undefined;
  /** True when the other Google network of the pair (youtube/ga4) is also connected. */
  siblingConnected: boolean;
  isAppAdmin: boolean;
  onOpenConfig: () => void;
  onChanged: () => void;
}

function ConnectableCard({ def, status, siblingConnected, isAppAdmin, onOpenConfig, onChanged }: CardPlatformProps) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { can } = useWorkspace();
  const canEdit = can("editor");
  const [busy, setBusy] = useState<"connect" | "disconnect" | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  // The server reports the effective status (expiry included): never computed here.
  const connected = !!status?.connected;
  const notConfigured = !connected && status?.configured === false;
  const needsReconnect =
    connected && (status?.status === "needs_reconnect" || status?.statusReason === "scope_missing");
  const validConnection = connected && !needsReconnect;
  const googleSibling = GOOGLE_SIBLING[def.key] !== undefined;

  const handleConnect = async () => {
    setBusy("connect");
    const started = await startConnect(def.key);
    if (!started) {
      toast({
        title: "Erro",
        description: "Não foi possível iniciar a conexão. Verifique se você está autenticado.",
        variant: "destructive",
      });
      setBusy(null);
      return;
    }
  };

  const handleDisconnect = async () => {
    setConfirmOpen(false);
    setBusy("disconnect");
    try {
      const res = await authFetch(`${getApiUrl()}auth/${def.key}/disconnect`, { method: "POST" });
      if (!res.ok) throw new Error("Failed");
      toast({
        title: `${def.label} desconectado`,
        description: "Plataforma desconectada com sucesso.",
      });
      queryClient.invalidateQueries({ queryKey: getGetAuthStatusQueryKey() });
      onChanged();
    } catch {
      toast({
        title: "Erro",
        description: "Falha ao desconectar. Tente novamente.",
        variant: "destructive",
      });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card
      className={`relative flex flex-col items-center text-center p-4 pt-5 transition-all hover:shadow-md min-h-[200px] ${
        validConnection && def.neutralInk ? "bg-black border-black dark:border-white/30" : ""
      }`}
      data-testid={`card-platform-${def.key}`}
      style={
        validConnection
          ? def.neutralInk
            ? { color: "white" }
            : { backgroundColor: def.brandColor, borderColor: def.brandColor, color: "white" }
          : undefined
      }
    >
      {/* Info tooltip top-left */}
      <TooltipProvider delayDuration={150}>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              className={`absolute top-2 left-2 rounded-full p-1 transition-opacity ${
                validConnection ? "text-white/80 hover:text-white" : "text-muted-foreground hover:text-foreground"
              }`}
              aria-label="Mais informações"
            >
              <Info className="w-3.5 h-3.5" />
            </button>
          </TooltipTrigger>
          <TooltipContent side="top" className="max-w-[220px] text-xs">
            {def.description}
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>

      {/* NOVO badge top-right */}
      {def.isNew && !validConnection && (
        <Badge
          className="absolute top-2 right-2 bg-amber-400 text-amber-950 hover:bg-amber-400 border-0 text-[10px] font-bold px-1.5 py-0 h-4"
        >
          NOVO
        </Badge>
      )}

      {/* Icon */}
      <div
        className={`w-12 h-12 rounded-full flex items-center justify-center mb-2 ${
          validConnection ? "bg-white/15 text-white" : def.neutralInk ? "text-foreground" : ""
        }`}
        style={
          !validConnection
            ? { backgroundColor: `${def.brandColor}15`, ...(def.neutralInk ? {} : { color: def.brandColor }) }
            : undefined
        }
      >
        {def.icon}
      </div>

      {/* Label / account name */}
      <div className="flex-1 flex flex-col items-center justify-center w-full min-w-0">
        {validConnection ? (
          <>
            <p
              className="text-sm font-semibold truncate w-full"
              data-testid={`text-account-${def.key}`}
              title={status?.accountName ?? def.label}
            >
              {status?.accountName ?? def.label}
            </p>
            <Badge
              variant="secondary"
              className="mt-2 bg-white/20 text-white border-0 text-[10px] font-bold tracking-wide gap-1"
              data-testid={`badge-${def.key}-status`}
            >
              <CheckCircle className="w-3 h-3" />
              Conectado
            </Badge>
          </>
        ) : (
          <>
            <p className="text-sm font-medium mt-1">{def.label}</p>
            {needsReconnect && (
              <p
                className="text-[11px] text-amber-600 dark:text-amber-400 mt-1 flex items-start gap-1 text-left"
                data-testid={`text-reconnect-${def.key}`}
              >
                <AlertCircle className="w-3 h-3 mt-0.5 shrink-0" />
                <span>{platformConnectionMessage(def.key, status?.statusReason)}</span>
              </p>
            )}
            {notConfigured && (
              <p className="text-[11px] text-muted-foreground mt-1" data-testid={`text-unavailable-${def.key}`}>
                Rede ainda não disponível
              </p>
            )}
            {notConfigured && isAppAdmin && (
              <button
                type="button"
                onClick={onOpenConfig}
                className="text-[11px] font-medium text-primary underline-offset-2 hover:underline mt-1"
                data-testid={`link-config-${def.key}`}
              >
                Configuração do app
              </button>
            )}
          </>
        )}
      </div>

      {/* Actions */}
      {canEdit && !notConfigured && (
        <div className="mt-3 w-full flex flex-col gap-2">
          {!validConnection && (
            <Button
              size="sm"
              className="w-full rounded-full font-semibold"
              onClick={handleConnect}
              disabled={busy === "connect"}
              data-testid={`button-connect-${def.key}`}
            >
              {busy === "connect" ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : needsReconnect ? (
                "Reconectar"
              ) : (
                "Conectar"
              )}
            </Button>
          )}
          {connected && (
            <Button
              size="sm"
              variant={validConnection ? "secondary" : "outline"}
              className={`w-full rounded-full font-semibold ${
                validConnection ? "bg-white/20 text-white hover:bg-white/30 border-0" : ""
              }`}
              onClick={() => setConfirmOpen(true)}
              disabled={busy === "disconnect"}
              data-testid={`button-disconnect-${def.key}`}
            >
              {busy === "disconnect" ? <Loader2 className="w-4 h-4 animate-spin" aria-label="Desconectando" /> : "Desconectar"}
            </Button>
          )}
        </div>
      )}

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Desconectar {def.label}?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2">
                {status?.accountName && <p>Conta: {status.accountName}</p>}
                <p>Os dados coletados continuam salvos, mas novas coletas param até você conectar de novo.</p>
                {googleSibling && siblingConnected && (
                  <p>O acesso no Google continua ativo para a outra conexão do Google (YouTube / Google Analytics).</p>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={handleDisconnect} data-testid={`button-confirm-disconnect-${def.key}`}>
              Desconectar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

function ComingSoonCard({ def }: { def: ComingSoonDef }) {
  return (
    <Card
      className="relative flex flex-col items-center text-center p-4 pt-5 min-h-[200px] bg-muted/20"
      data-testid={`card-coming-soon-${def.key}`}
    >
      <TooltipProvider delayDuration={150}>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              className="absolute top-2 left-2 rounded-full p-1 text-muted-foreground hover:text-foreground"
              aria-label="Mais informações"
            >
              <Info className="w-3.5 h-3.5" />
            </button>
          </TooltipTrigger>
          <TooltipContent side="top" className="max-w-[220px] text-xs">
            {def.description}
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>

      <Badge
        className="absolute top-2 right-2 bg-amber-400 text-amber-950 hover:bg-amber-400 border-0 text-[10px] font-bold px-1.5 py-0 h-4 gap-1"
      >
        <Sparkles className="w-2.5 h-2.5" /> EM BREVE
      </Badge>

      <div
        className="w-12 h-12 rounded-full flex items-center justify-center mb-2"
        style={{ backgroundColor: `${def.brandColor}15`, color: def.brandColor }}
      >
        {def.icon}
      </div>

      <div className="flex-1 flex flex-col items-center justify-center">
        <p className="text-sm font-medium">{def.label}</p>
      </div>

      <Button
        size="sm"
        variant="outline"
        className="mt-3 w-full font-medium"
        disabled
        data-testid={`button-coming-soon-${def.key}`}
      >
        Saiba mais
      </Button>
    </Card>
  );
}

export default function Connections() {
  // The OAuth app credentials are global (all accounts and workspaces) and the
  // /oauth-credentials API is admin-only: only the app admin sees this panel.
  const { user } = useAuth();
  const isAppAdmin = user?.role === "admin";
  const queryClient = useQueryClient();
  const { data: authStatus, isLoading } = useGetAuthStatus({
    query: { queryKey: getGetAuthStatusQueryKey() },
  });
  const { toast } = useToast();
  const search = useSearch();
  const notifiedRef = useRef(false);
  const [showAdvanced, setShowAdvanced] = useState(false);

  useEffect(() => {
    if (notifiedRef.current) return;
    const params = new URLSearchParams(search);
    const status = params.get("oauth_status");
    const rawPlatform = params.get("platform");
    // Only known platforms are named: the URL param is never echoed (no toast spoofing).
    const platform = rawPlatform && Object.prototype.hasOwnProperty.call(PLATFORM_LABELS, rawPlatform) ? rawPlatform : null;
    const reason = params.get("reason");

    if (status !== "success" && status !== "error") return;
    if (status === "success" && !rawPlatform) return;
    notifiedRef.current = true;

    const platformLabel = platform ? PLATFORM_LABELS[platform] : GENERIC_NETWORK;

    if (status === "success") {
      toast({
        title: platform ? `${platformLabel} conectado com sucesso!` : `Conexão com ${GENERIC_NETWORK} concluída!`,
        description: `Sua conta foi vinculada ao SocialMetaCollector.`,
      });
      queryClient.invalidateQueries({ queryKey: getGetAuthStatusQueryKey() });
    } else if (status === "error") {
      toast({
        title: platform ? `Erro ao conectar ${platformLabel}` : "Erro ao conectar",
        description: platform
          ? platformConnectionMessage(platform, reason)
          : connectionMessage(reason, GENERIC_NETWORK),
        variant: "destructive",
      });
    }

    const url = new URL(window.location.href);
    url.searchParams.delete("oauth_status");
    url.searchParams.delete("platform");
    url.searchParams.delete("reason");
    window.history.replaceState({}, "", url.toString());
  }, [search, toast, queryClient]);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: getGetAuthStatusQueryKey() });
  };

  const openConfig = () => {
    setShowAdvanced(true);
    setTimeout(() => {
      document.querySelector('[data-testid="app-oauth-config"]')?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 0);
  };

  const statusFor = (key: ConnectablePlatform): PlatformStatus | undefined => {
    const map = authStatus as Record<string, PlatformStatus | undefined> | undefined;
    return map?.[key];
  };

  if (isLoading) {
    return (
      <div className="space-y-6">
        <div>
          <h2 className="text-lg font-semibold">Conexões de Plataformas</h2>
          <p className="text-sm text-muted-foreground mt-1">
            Conecte suas redes sociais para começar a coletar métricas.
          </p>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
          {Array.from({ length: 10 }).map((_, i) => (
            <Card key={i} className="h-[200px] animate-pulse bg-muted/40" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      <div>
        <h2 className="text-lg font-semibold">Conexões de Plataformas</h2>
        <p className="text-sm text-muted-foreground mt-1">
          Clique em "Conectar" para vincular sua conta via OAuth 2.0.
        </p>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
        {CONNECTABLE_PLATFORMS.map((def) => (
          <ConnectableCard
            key={def.key}
            def={def}
            status={statusFor(def.key)}
            siblingConnected={!!statusFor(GOOGLE_SIBLING[def.key] ?? def.key)?.connected && !!GOOGLE_SIBLING[def.key]}
            isAppAdmin={isAppAdmin}
            onOpenConfig={openConfig}
            onChanged={refresh}
          />
        ))}
        {COMING_SOON_PLATFORMS.map((def) => (
          <ComingSoonCard key={def.key} def={def} />
        ))}
      </div>

      {isAppAdmin && (
      <div className="pt-4 border-t border-border/60" data-testid="app-oauth-config">
        <button
          type="button"
          onClick={() => setShowAdvanced((v) => !v)}
          className="flex items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors"
          data-testid="button-toggle-advanced"
        >
          {showAdvanced ? (
            <ChevronUp className="w-4 h-4" />
          ) : (
            <ChevronDown className="w-4 h-4" />
          )}
          Configuração do app (todas as contas) — credenciais OAuth
        </button>
        {showAdvanced && (
          <div className="mt-4 animate-in fade-in slide-in-from-top-2 duration-200">
            <OAuthCredentialsSetup />
          </div>
        )}
      </div>
      )}
    </div>
  );
}
