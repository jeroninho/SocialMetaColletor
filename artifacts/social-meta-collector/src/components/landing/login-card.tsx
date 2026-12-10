// Referência: Aceternity login-form-with-gradient (recriado, sem código Pro)
import React from "react";
import { motion, useReducedMotion } from "motion/react";
import { Mail, Lock, User, Eye, EyeOff, Loader2, ArrowRight } from "lucide-react";

export type LoginMode = "login" | "register";

interface LoginCardProps {
  mode: LoginMode;
  onModeChange: (mode: LoginMode) => void;
  nome: string;
  email: string;
  senha: string;
  onNome: (v: string) => void;
  onEmail: (v: string) => void;
  onSenha: (v: string) => void;
  showSenha: boolean;
  onToggleSenha: () => void;
  loading: boolean;
  error: string | null;
  onSubmit: (e: React.FormEvent) => void;
  /** Slot for the Google sign-in button (rendered above the form when present). */
  googleSlot?: React.ReactNode;
}

const inputCls =
  "w-full h-12 rounded-lg border border-border bg-background pl-11 pr-4 text-[16px] text-foreground " +
  "placeholder:text-muted-foreground outline-none focus:border-foreground focus-visible:ring-2 focus-visible:ring-primary/40";
const labelCls = "block mb-1.5 text-[16px] font-medium text-foreground";
const iconCls = "absolute left-4 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none";

export function LoginCard(p: LoginCardProps) {
  const reduce = useReducedMotion();
  const login = p.mode === "login";

  return (
    <div className="w-full max-w-[420px]">
      {/* Motif: blue pill bar, grows in from the left (transform only) */}
      <motion.span
        aria-hidden
        className="motif block h-3 w-24 mb-8 origin-left"
        initial={reduce ? false : { scaleX: 0 }}
        animate={{ scaleX: 1 }}
        transition={{ duration: 0.5, ease: "easeOut" }}
      />

      <motion.div
        initial={reduce ? false : { opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45, ease: "easeOut", delay: 0.05 }}
      >
        <h1 className="display text-foreground text-[44px] sm:text-[56px]">
          {login ? "Bem-vindo de volta." : "Criar conta."}
        </h1>
        <p className="mt-5 text-[16px] text-foreground">
          {login ? "Entre para acessar seu painel." : "Centralize suas redes sociais em minutos."}
        </p>

        {p.googleSlot && (
          <div className="mt-8">
            {p.googleSlot}
            <div className="flex items-center gap-3 mt-5">
              <div className="flex-1 h-px bg-border" />
              <span className="text-[16px] text-muted-foreground">ou</span>
              <div className="flex-1 h-px bg-border" />
            </div>
          </div>
        )}

        <div className="mt-8 flex gap-1 p-1 bg-muted rounded-full">
          {(["login", "register"] as LoginMode[]).map((m) => (
            <button
              key={m}
              type="button"
              data-testid={`tab-${m}`}
              aria-pressed={p.mode === m}
              onClick={() => p.onModeChange(m)}
              className={`flex-1 h-10 rounded-full text-[16px] font-medium focus-visible:outline-2 focus-visible:outline-primary ${
                p.mode === m ? "bg-primary text-primary-foreground" : "text-foreground"
              }`}
            >
              {m === "login" ? "Entrar" : "Cadastrar"}
            </button>
          ))}
        </div>

        <form onSubmit={p.onSubmit} className="mt-6">
          <div className="flex flex-col gap-4 mb-5">
            {!login && (
              <div>
                <label htmlFor="login-nome" className={labelCls}>Nome</label>
                <div className="relative">
                  <User size={16} strokeWidth={1.5} className={iconCls} />
                  <input
                    id="login-nome"
                    className={inputCls}
                    type="text"
                    placeholder="Seu nome"
                    value={p.nome}
                    onChange={(e) => p.onNome(e.target.value)}
                    required
                    minLength={2}
                    autoComplete="name"
                  />
                </div>
              </div>
            )}

            <div>
              <label htmlFor="login-email" className={labelCls}>E-mail</label>
              <div className="relative">
                <Mail size={16} strokeWidth={1.5} className={iconCls} />
                <input
                  id="login-email"
                  className={inputCls}
                  type="email"
                  placeholder="seu@email.com"
                  value={p.email}
                  onChange={(e) => p.onEmail(e.target.value)}
                  required
                  autoComplete="email"
                />
              </div>
            </div>

            <div>
              <label htmlFor="login-senha" className={labelCls}>Senha</label>
              <div className="relative">
                <Lock size={16} strokeWidth={1.5} className={iconCls} />
                <input
                  id="login-senha"
                  className={`${inputCls} pr-12`}
                  type={p.showSenha ? "text" : "password"}
                  placeholder={login ? "Sua senha" : "Mínimo 8 caracteres"}
                  value={p.senha}
                  onChange={(e) => p.onSenha(e.target.value)}
                  required
                  minLength={login ? 1 : 8}
                  autoComplete={login ? "current-password" : "new-password"}
                />
                <button
                  type="button"
                  aria-label={p.showSenha ? "Ocultar senha" : "Mostrar senha"}
                  onClick={p.onToggleSenha}
                  className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-muted-foreground hover:text-foreground"
                >
                  {p.showSenha ? <EyeOff size={18} strokeWidth={1.5} /> : <Eye size={18} strokeWidth={1.5} />}
                </button>
              </div>
            </div>
          </div>

          {p.error && (
            <div role="alert" className="mb-4 px-4 py-3 rounded-lg border border-destructive/40 text-destructive text-[16px]">
              {p.error}
            </div>
          )}

          <button type="submit" className="btn-primary w-full h-12 text-[16px]" data-testid="button-submit" disabled={p.loading}>
            {p.loading ? (
              <Loader2 size={18} className="animate-spin" />
            ) : (
              <>
                {login ? "Entrar" : "Criar conta"}
                <ArrowRight size={16} strokeWidth={1.75} />
              </>
            )}
          </button>
        </form>

        <p className="mt-6 text-center text-[16px] text-foreground">
          {login ? "Ainda não tem conta? " : "Já tem uma conta? "}
          <button
            type="button"
            onClick={() => p.onModeChange(login ? "register" : "login")}
            className="font-medium underline underline-offset-4"
          >
            {login ? "Cadastre-se" : "Entrar"}
          </button>
        </p>
      </motion.div>
    </div>
  );
}
