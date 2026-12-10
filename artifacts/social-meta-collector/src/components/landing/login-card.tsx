// Referência: Aceternity login-form-with-gradient (recriado, sem código Pro)
import React from "react";
import { motion, useReducedMotion, type Variants } from "motion/react";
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

const EASE_OUT = [0.22, 1, 0.36, 1] as const;
/** Título, texto, abas, campos e botão entram em sequência (60 a 90ms entre eles). */
const group: Variants = {
  hidden: {},
  shown: { transition: { staggerChildren: 0.07, delayChildren: 0.05 } },
};
const part: Variants = {
  hidden: { opacity: 0, y: 16 },
  shown: { opacity: 1, y: 0, transition: { duration: 0.6, ease: EASE_OUT } },
};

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

      <motion.div variants={group} initial={reduce ? false : "hidden"} animate="shown">
        <motion.h1 variants={part} className="display text-foreground text-[44px] sm:text-[56px]">
          {login ? "Bem-vindo de volta." : "Criar conta."}
        </motion.h1>
        <motion.p variants={part} className="mt-5 text-[16px] text-foreground">
          {login ? "Entre para acessar seu painel." : "Centralize suas redes sociais em minutos."}
        </motion.p>

        {p.googleSlot && (
          <motion.div variants={part} className="mt-8">
            {p.googleSlot}
            {/* Sem linha divisória: o "ou" fica sozinho, separado pelo espaço. */}
            <p className="mt-5 text-center text-[16px] text-muted-foreground">ou com e-mail</p>
          </motion.div>
        )}

        <motion.div variants={part} className="mt-8 flex gap-1 p-1 bg-muted rounded-full">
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
        </motion.div>

        <motion.form variants={group} onSubmit={p.onSubmit} className="mt-6">
          <div className="flex flex-col gap-4 mb-5">
            {!login && (
              <motion.div variants={part}>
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
              </motion.div>
            )}

            <motion.div variants={part}>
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
            </motion.div>

            <motion.div variants={part}>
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
            </motion.div>
          </div>

          {p.error && (
            <div role="alert" className="mb-4 px-4 py-3 rounded-lg bg-destructive/10 text-destructive text-[16px]">
              {p.error}
            </div>
          )}

          <motion.div variants={part}>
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
          </motion.div>
        </motion.form>

        <motion.p variants={part} className="mt-6 text-center text-[16px] text-foreground">
          {login ? "Ainda não tem conta? " : "Já tem uma conta? "}
          <button
            type="button"
            onClick={() => p.onModeChange(login ? "register" : "login")}
            className="font-medium underline underline-offset-4"
          >
            {login ? "Cadastre-se" : "Entrar"}
          </button>
        </motion.p>
      </motion.div>
    </div>
  );
}
