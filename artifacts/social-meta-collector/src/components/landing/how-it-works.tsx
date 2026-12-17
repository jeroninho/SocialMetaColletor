import type { ReactNode } from "react";
import { Link } from "wouter";
import { motion, useReducedMotion, type Variants } from "motion/react";
import { cn } from "@/lib/utils";
import { H2_SIZE } from "./type-scale";

const EASE_OUT = [0.22, 1, 0.36, 1] as const;
const STAGGER = 0.08;
const RISE = 24;

const group: Variants = {
  hidden: {},
  shown: { transition: { staggerChildren: STAGGER } },
};
const part: Variants = {
  hidden: { opacity: 0, y: RISE },
  shown: { opacity: 1, y: 0, transition: { duration: 0.8, ease: EASE_OUT } },
};
/** O marcador "—" cresce da esquerda, como uma barra de progresso. */
const grow: Variants = {
  hidden: { scaleX: 0, opacity: 0 },
  shown: { scaleX: 1, opacity: 1, transition: { duration: 0.9, ease: EASE_OUT } },
};

/**
 * Os passos não têm número: a ordem aparece pela posição (a escada desce da
 * esquerda para a direita) e pelo tamanho do "—" que marca cada um, que fica
 * mais comprido a cada passo.
 */
const STEPS: Array<{ title: string; text: ReactNode; bar: string; place: string }> = [
  {
    title: "Crie o workspace.",
    text: "Dê ao workspace o nome do cliente. Quem cria é o dono, e pode criar quantos precisar.",
    bar: "w-10 md:w-12",
    place: "lg:col-span-4 lg:col-start-1",
  },
  {
    title: "Conecte as redes.",
    text: "YouTube, Instagram, Facebook, TikTok e X, cada uma com a conta do cliente. A rede que ficar de fora mostra o botão Conectar.",
    bar: "w-24 md:w-32",
    place: "mt-16 ml-6 md:ml-[16%] lg:col-span-4 lg:col-start-5 lg:ml-0 lg:mt-24",
  },
  {
    title: "Convide a equipe.",
    text: "Gere um link de convite com o papel de editor ou leitor. Quem entra já cai nos números do cliente certo.",
    bar: "w-44 md:w-64",
    place: "mt-16 ml-12 md:ml-[32%] lg:col-span-4 lg:col-start-9 lg:ml-0 lg:mt-48",
  },
];

export function HowItWorks() {
  const reduce = useReducedMotion() ?? false;
  const reveal = {
    variants: group,
    initial: reduce ? false : ("hidden" as const),
    whileInView: "shown",
    viewport: { once: true, amount: 0.35 },
  };

  return (
    <section
      id="como-funciona"
      aria-labelledby="como-funciona-title"
      className="scroll-mt-16 bg-white text-[#111]"
    >
      <div className="@container mx-auto max-w-[1440px] px-5 pb-28 pt-24 md:px-8 lg:pb-40 lg:pt-32">
        <motion.div {...reveal} className="lg:grid lg:grid-cols-12 lg:gap-x-6">
          <motion.h2
            variants={part}
            id="como-funciona-title"
            className={`display ${H2_SIZE} text-[#111] lg:col-span-8`}
          >
            Do cadastro ao primeiro número.
          </motion.h2>
        </motion.div>

        <ol role="list" className="mt-16 list-none lg:mt-24 lg:grid lg:grid-cols-12 lg:gap-x-6">
          {STEPS.map((s, i) => (
            <motion.li
              key={s.title}
              {...reveal}
              className={cn("list-none", s.place)}
            >
              <motion.span
                aria-hidden
                variants={grow}
                style={{ transformOrigin: "0% 50%" }}
                className={cn("motif block h-3 md:h-4", s.bar)}
              />
              <motion.h3
                variants={part}
                className="mt-6 text-[32px] font-bold leading-[1.05] tracking-[-0.03em] text-[#111]"
              >
                {s.title}
              </motion.h3>
              <motion.p
                variants={part}
                className="mt-4 max-w-[40ch] text-pretty text-[20px] leading-[1.4] text-[#111]"
              >
                {s.text}
              </motion.p>
              {i === STEPS.length - 1 && (
                <motion.p variants={part} className="mt-8 text-[20px] leading-[1.4] text-[#111]">
                  <Link
                    href="/login?mode=register"
                    className="font-semibold text-[#1a4be0] underline decoration-[0.07em] underline-offset-[0.2em] transition-colors hover:text-[#111] focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#111]"
                  >
                    Criar o primeiro workspace
                  </Link>
                </motion.p>
              )}
            </motion.li>
          ))}
        </ol>
      </div>
    </section>
  );
}
