import React, { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { motion, useReducedMotion } from "motion/react";
import { useToast } from "@/hooks/use-toast";
import { useLightDocument } from "@/hooks/use-light-document";
import { useAuth } from "@/context/auth";
import { getSafeNext } from "@/lib/api-url";
import { LoginCard, type LoginMode } from "@/components/landing/login-card";
import { LoginShowcase } from "@/components/landing/login-showcase";

declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize: (config: {
            client_id: string;
            callback: (response: { credential: string }) => void;
          }) => void;
          renderButton: (
            parent: HTMLElement,
            options: {
              theme?: "outline" | "filled_blue" | "filled_black";
              size?: "large" | "medium" | "small";
              text?: "signin_with" | "signup_with" | "continue_with" | "signin";
              shape?: "rectangular" | "pill" | "circle" | "square";
              logo_alignment?: "left" | "center";
              width?: number;
            },
          ) => void;
        };
      };
    };
  }
}

type Mode = LoginMode;

function getApiBase() {
  // The API server is mounted at the absolute `/api` path by the workspace
  // proxy, independent of this artifact's BASE_URL prefix.
  return "/api";
}

export default function LoginPage() {
  const [mode, setMode] = useState<Mode>(() =>
    new URLSearchParams(window.location.search).get("mode") === "register" ? "register" : "login",
  );
  const [, navigate] = useLocation();
  const reduce = useReducedMotion() ?? false;
  const { toast } = useToast();
  // Sempre claro, como a landing: o fundo do documento fica branco enquanto o login está montado.
  useLightDocument();
  const { refetch } = useAuth();

  const [email, setEmail] = useState("");
  const [nome, setNome] = useState("");
  const [senha, setSenha] = useState("");
  const [showSenha, setShowSenha] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const googleBtnRef = useRef<HTMLDivElement>(null);
  const [googleClientId, setGoogleClientId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`${getApiBase()}/auth/google/config`)
      .then((r) => r.json())
      .then((data: { clientId: string; enabled: boolean }) => {
        if (!cancelled && data.enabled && data.clientId) setGoogleClientId(data.clientId);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!googleClientId) return;
    const SCRIPT_ID = "google-gsi-script";
    const setup = () => {
      const g = window.google;
      if (!g || !googleBtnRef.current) return;
      g.accounts.id.initialize({
        client_id: googleClientId,
        callback: handleGoogleResponse,
      });
      googleBtnRef.current.innerHTML = "";
      g.accounts.id.renderButton(googleBtnRef.current, {
        theme: "outline",
        size: "large",
        text: "continue_with",
        shape: "rectangular",
        logo_alignment: "left",
        width: 336,
      });
    };

    if (document.getElementById(SCRIPT_ID)) { setup(); return; }
    const s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client";
    s.async = true;
    s.defer = true;
    s.id = SCRIPT_ID;
    s.onload = setup;
    document.head.appendChild(s);
  }, [googleClientId]);

  async function handleGoogleResponse(response: { credential: string }) {
    setError(null);
    setLoading(true);
    try {
      const res = await fetch(`${getApiBase()}/auth/google`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ credential: response.credential }),
      });
      const data = (await res.json()) as { token?: string; message?: string; error?: string };
      if (!res.ok || !data.token) {
        setError(data.message ?? "Não foi possível entrar com Google.");
        return;
      }
      localStorage.setItem("smc_token", data.token);
      await refetch();
      toast({ title: "Bem-vindo!", description: "Login com Google realizado com sucesso." });
      navigate(getSafeNext() ?? "/dashboard");
    } catch {
      setError("Erro de conexão ao autenticar com Google.");
    } finally {
      setLoading(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const endpoint = mode === "login" ? "/auth/login" : "/auth/register";
      const body: Record<string, string> = { email, senha };
      if (mode === "register") body["nome"] = nome;

      const res = await fetch(`${getApiBase()}${endpoint}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      const data = (await res.json()) as {
        token?: string;
        message?: string;
        error?: string;
        issues?: Array<{ message: string }>;
      };

      if (!res.ok) {
        setError(data.issues?.[0]?.message ?? data.message ?? "Ocorreu um erro. Tente novamente.");
        return;
      }
      if (data.token) {
        localStorage.setItem("smc_token", data.token);
        await refetch();
      }
      toast({
        title: mode === "login" ? "Bem-vindo de volta!" : "Conta criada!",
        description: mode === "login" ? "Login realizado com sucesso." : "Sua conta foi criada com sucesso.",
      });
      navigate(getSafeNext() ?? "/dashboard");
    } catch {
      setError("Erro de conexão. Verifique sua rede e tente novamente.");
    } finally {
      setLoading(false);
    }
  }

  return (
    // O login é sempre claro (direção C), como a landing: `.theme-light` reaplica os tokens claros
    // mesmo com o tema escuro do app ativo. No desktop, o painel ao lado mostra o produto.
    <div className="theme-light min-h-[100dvh] bg-background text-foreground lg:grid lg:grid-cols-2">
      <div className="min-h-[100dvh] flex flex-col">
        <header className="px-6 sm:px-10 pt-8">
          <Link href="/">
            <span className="inline-flex items-center gap-2.5 cursor-pointer select-none">
              <motion.span
                className="motif h-2.5 w-6 origin-left"
                aria-hidden
                initial={reduce ? false : { scaleX: 0 }}
                animate={{ scaleX: 1 }}
                transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
              />
              <motion.span
                className="text-[16px] text-foreground font-semibold"
                style={{ letterSpacing: "-0.02em" }}
                initial={reduce ? false : { opacity: 0, x: -8 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1], delay: 0.08 }}
              >
                SocialMetaCollector
              </motion.span>
            </span>
          </Link>
        </header>
        <main className="flex-1 flex items-center justify-center px-6 py-12">
          <LoginCard
            mode={mode}
            onModeChange={(m) => { setMode(m); setError(null); }}
            nome={nome}
            email={email}
            senha={senha}
            onNome={setNome}
            onEmail={setEmail}
            onSenha={setSenha}
            showSenha={showSenha}
            onToggleSenha={() => setShowSenha((v) => !v)}
            loading={loading}
            error={error}
            onSubmit={handleSubmit}
            googleSlot={
              googleClientId ? (
                <div ref={googleBtnRef} style={{ display: "flex", justifyContent: "center", minHeight: 44 }} />
              ) : undefined
            }
          />
        </main>
      </div>
      <LoginShowcase className="hidden lg:flex lg:sticky lg:top-0 lg:h-[100dvh]" />
    </div>
  );
}
