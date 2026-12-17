import { Link } from "wouter";
import { motion, useReducedMotion, type Variants } from "motion/react";
import { NAV_LINKS } from "./site-nav";
import { DISPLAY_MD, H2_SIZE } from "./type-scale";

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

const LINK =
  "rounded-sm font-semibold text-white underline decoration-transparent decoration-[0.07em] underline-offset-[0.2em] " +
  "transition-[text-decoration-color] duration-200 hover:decoration-current " +
  "focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white";

/**
 * O fechamento da página, invertido para preto (spec 5): uma frase, os
 * links e o nome de volta, de borda a borda. O nome usa um dos tamanhos da
 * página (o do h2 no celular, o do h1 a partir de md), calculados para ele
 * caber numa linha. No celular, o espaço de baixo deixa o fim livre do dock.
 */
export function SiteFooter() {
  const reduce = useReducedMotion() ?? false;
  const reveal = {
    variants: group,
    initial: reduce ? false : ("hidden" as const),
    whileInView: "shown",
    viewport: { once: true, amount: 0.3 },
  };

  return (
    <footer className="overflow-x-clip bg-[#111] text-white [--btn-focus:#ffffff]">
      <div data-footer-inner className="@container mx-auto max-w-[1440px] px-5 pb-32 pt-24 md:px-8 md:pb-10 lg:pt-32">
        <motion.div {...reveal} className="flex flex-col gap-10 lg:flex-row lg:items-end lg:justify-between">
          <motion.p variants={part} className="max-w-[34ch] text-pretty text-[20px] leading-[1.4] text-white">
            Métricas de cinco redes, separadas por cliente. Quando a rede não informa, aparece um traço.
          </motion.p>
          <motion.nav variants={part} aria-label="Rodapé">
            <ul className="flex flex-wrap gap-x-8 gap-y-3 text-[20px] leading-[1.4]">
              {NAV_LINKS.map((l) => (
                <li key={l.href}>
                  <a href={l.href} className={LINK}>
                    {l.label}
                  </a>
                </li>
              ))}
              <li>
                <Link href="/login" className={LINK}>
                  Entrar
                </Link>
              </li>
            </ul>
          </motion.nav>
        </motion.div>

        <motion.div {...reveal} className="mt-20 lg:mt-32">
          <motion.p
            variants={part}
            data-footer-name
            className={`display ${H2_SIZE} ${DISPLAY_MD} whitespace-nowrap text-white`}
          >
            SocialMetaCollector
          </motion.p>
          <motion.p variants={part} className="mt-8 text-[16px] leading-[1.4] text-white">
            © 2026 SocialMetaCollector
          </motion.p>
        </motion.div>
      </div>
    </footer>
  );
}
