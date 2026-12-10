import type { CSSProperties, ReactNode } from "react";
import { motion, useReducedMotion } from "motion/react";
import { SiteNav } from "@/components/landing/site-nav";
import { Hero } from "@/components/landing/hero";

const EASE_OUT = [0.22, 1, 0.36, 1] as const;

/**
 * Seção ainda provisória: as Tasks 6 e 7 trocam o conteúdo. A âncora e um
 * título mínimo existem desde já para a navegação funcionar.
 */
function PendingSection({
  id,
  title,
  children,
  tone = "white",
}: {
  id: string;
  title: string;
  children: ReactNode;
  tone?: "white" | "surface";
}) {
  const reduce = useReducedMotion() ?? false;
  const rise = (i: number) => ({
    initial: reduce ? false : { opacity: 0, y: 24 },
    whileInView: { opacity: 1, y: 0 },
    viewport: { once: true, amount: 0.2 },
    transition: { duration: 0.8, ease: EASE_OUT, delay: i * 0.08 },
  });
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className={tone === "surface" ? "scroll-mt-16 bg-[#f4f4f4]" : "scroll-mt-16 bg-white"}
    >
      <div className="mx-auto max-w-[1440px] px-5 py-28 md:px-8 lg:py-40">
        <motion.h2
          {...rise(0)}
          id={`${id}-title`}
          className="max-w-[16ch] text-[clamp(36px,5vw,64px)] font-bold leading-[1] tracking-[-0.03em] text-[#111]"
        >
          {title}
        </motion.h2>
        <motion.div {...rise(1)} className="mt-6 max-w-[560px] text-[20px] leading-[1.4] text-[#111]">
          {children}
        </motion.div>
      </div>
    </section>
  );
}

// A landing é sempre clara (direção C): mesmo com o tema escuro do app ativo,
// o botão e o "—" usam o azul #1a4be0 com tinta branca.
const LIGHT_ACCENT = {
  "--primary": "225.15 79.2% 49.02%",
  "--primary-foreground": "0 0% 100%",
  "--btn-focus": "#111111",
} as CSSProperties;

export default function LandingPage() {
  return (
    <div style={LIGHT_ACCENT} className="min-h-svh bg-white pb-24 font-sans text-[#111] md:pb-0">
      <SiteNav />
      <main>
        <Hero />
        <PendingSection id="produto" title="Um workspace para cada cliente." tone="surface">
          <p>
            Conecte as cinco redes de cada cliente, compare campanhas e chame a equipe com o papel
            certo: dono, editor ou leitor.
          </p>
        </PendingSection>
        <PendingSection id="como-funciona" title="Do cadastro ao primeiro relatório.">
          <p>Crie o workspace, conecte as redes e convide quem trabalha com você.</p>
        </PendingSection>
        <PendingSection id="contato" title="Fale com a gente." tone="surface">
          <p>
            Escreva para{" "}
            <a
              href="mailto:mateusjeronimoferreira@gmail.com?subject=Contato%20pelo%20SocialMetaCollector"
              className="font-semibold text-[#1a4be0] underline underline-offset-4 [overflow-wrap:anywhere]"
            >
              mateusjeronimoferreira@gmail.com
            </a>
            .
          </p>
        </PendingSection>
      </main>
    </div>
  );
}
