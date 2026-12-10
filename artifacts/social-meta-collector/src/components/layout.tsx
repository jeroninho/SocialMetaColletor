import React from "react";
import { Link, useLocation } from "wouter";
import { Sun, Moon, Loader2 } from "lucide-react";
import { AppSidebar } from "@/components/app-shell/app-sidebar";
import { useTheme } from "@/context/theme";
import { useWorkspace } from "@/context/workspace";

const pageLabels: Record<string, string> = {
  "/dashboard":   "Dashboard",
  "/youtube":     "YouTube",
  "/instagram":   "Instagram",
  "/facebook":    "Facebook",
  "/tiktok":      "TikTok",
  "/twitter":     "X / Twitter",
  "/reports":     "Relatórios",
  "/comparator":  "Comparador",
  "/alerts":      "Alertas",
  "/scheduler":   "Agendamento",
  "/fetch":       "Buscar Metadados",
  "/connections": "Conexões",
  "/articles":    "Artigos",
  "/videos":      "Vídeos",
  "/guide":       "Guia",
  "/glossary":    "Glossário",
  "/workspace/membros": "Membros",
};

/* ── Layout ─────────────────────────────────────────────── */
export function Layout({ children }: { children: React.ReactNode }) {
  const [location] = useLocation();
  const { theme, toggleTheme } = useTheme();
  const { active, error, refresh } = useWorkspace();

  const dark = theme === "dark";
  const pageTitle = pageLabels[location] ?? (location.startsWith("/articles/") ? "Artigo" : location.replace("/", ""));

  if (!active) {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen gap-3">
        {error ? (
          <>
            <p className="text-muted-foreground">Não foi possível carregar seus workspaces.</p>
            <button className="underline text-sm" onClick={() => void refresh()}>
              Tentar novamente
            </button>
          </>
        ) : (
          <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
        )}
      </div>
    );
  }

  return (
    <AppSidebar>
        {/* Top header — minimal */}
        <header className="h-16 flex items-center justify-between px-4 md:px-8 sticky top-0 z-30 bg-background border-b border-border">
          <div className="flex items-center gap-3">
            <h1
              className="text-[18px] tracking-tight font-semibold text-foreground"
            >
              {pageTitle}
            </h1>
          </div>

          <div className="flex items-center gap-2">
            {/* Status pill */}
            <span className="hidden sm:flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-full border border-border text-muted-foreground">
              <span className="w-1.5 h-1.5 rounded-full bg-foreground/70" />
              Ao vivo
            </span>

            {/* Theme toggle */}
            <button
              onClick={toggleTheme}
              className="w-11 h-11 rounded-md flex items-center justify-center hover:bg-foreground/5 text-foreground transition-colors"
              title={dark ? "Modo claro" : "Modo escuro"}
              aria-label={dark ? "Mudar para modo claro" : "Mudar para modo escuro"}
            >
              {dark ? (
                <Sun className="w-4 h-4 icon-enter" strokeWidth={1.5} />
              ) : (
                <Moon className="w-4 h-4 icon-enter" strokeWidth={1.5} />
              )}
            </button>

            {/* Primary CTA */}
            <Link href="/connections">
              <span className="btn-primary hidden sm:inline-flex !px-4 !py-2 text-[13px] cursor-pointer">
                Conexões
              </span>
            </Link>
          </div>
        </header>

        <main className="flex-1 p-4 md:p-6 lg:p-8 overflow-auto">
          {children}
        </main>
    </AppSidebar>
  );
}
