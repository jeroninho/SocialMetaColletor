// Referência: Aceternity navbar-dark-shadow (recriado, sem código Pro)
import { useState } from "react";
import { Link } from "wouter";
import { motion, useMotionValueEvent, useReducedMotion, useScroll } from "motion/react";
import { IconLayoutGrid, IconMail, IconRoute } from "@tabler/icons-react";
import { FloatingDock, type DockItem } from "@/components/ui/floating-dock";

export const NAV_LINKS = [
  { label: "Produto", href: "#produto" },
  { label: "Como funciona", href: "#como-funciona" },
  { label: "Contato", href: "#contato" },
] as const;

const DOCK_ITEMS: DockItem[] = [
  { title: "Produto", href: "#produto", icon: <IconLayoutGrid className="size-5" aria-hidden /> },
  { title: "Como funciona", href: "#como-funciona", icon: <IconRoute className="size-5" aria-hidden /> },
  { title: "Contato", href: "#contato", icon: <IconMail className="size-5" aria-hidden /> },
  { title: "Entrar", href: "/login", icon: null, primary: true },
];

function Wordmark() {
  return (
    <Link
      href="/"
      className="flex items-center gap-2.5 rounded-full text-[20px] font-bold tracking-[-0.02em] text-white outline-none focus-visible:ring-2 focus-visible:ring-white"
    >
      <span aria-hidden className="motif h-2 w-6" />
      SocialMetaCollector
    </Link>
  );
}

export function SiteNav() {
  // O destaque que desliza entre os links é a animação mantida do navbar
  // da Aceternity; aqui é uma pílula chapada, sem brilho nem sombra.
  const [hovered, setHovered] = useState<string | null>(null);

  return (
    <>
      <header className="sticky top-0 z-40 bg-[#111] text-white [--btn-focus:#ffffff]">
        <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between gap-6 px-5 md:px-8">
          <Wordmark />
          <nav aria-label="Principal" className="hidden items-center gap-2 md:flex">
            <ul
              className="flex items-center"
              onMouseLeave={() => setHovered(null)}
              // Focus leaving the list (Tab past the last link, click elsewhere) clears the pill too.
              onBlur={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setHovered(null);
              }}
            >
              {NAV_LINKS.map((l) => (
                <li key={l.href} className="relative">
                  {hovered === l.href && (
                    <motion.span
                      layoutId="site-nav-hover"
                      aria-hidden
                      className="absolute inset-0 rounded-full bg-[#2a2a2a]"
                      transition={{ type: "spring", stiffness: 420, damping: 34 }}
                    />
                  )}
                  <a
                    href={l.href}
                    onMouseEnter={() => setHovered(l.href)}
                    onFocus={() => setHovered(l.href)}
                    className="relative block rounded-full px-4 py-2 text-[16px] font-semibold text-white outline-none focus-visible:ring-2 focus-visible:ring-white"
                  >
                    {l.label}
                  </a>
                </li>
              ))}
            </ul>
            <Link href="/login" className="btn-primary ml-2 h-10 px-5 py-0 font-semibold">
              Entrar
            </Link>
          </nav>
        </div>
      </header>
      <MobileDock />
    </>
  );
}

const EDGE = 80; // px do topo e do fim da página em que o dock sempre aparece
const JITTER = 4; // px de scroll ignorados, para o dock não piscar

/**
 * O dock do celular some enquanto a pessoa rola para baixo e volta quando ela
 * rola para cima, no topo e no fim da página: assim ele nunca fica parado em
 * cima de um título. Escondido, ele fica `inert` (fora do foco, do clique e da
 * árvore de acessibilidade) e `visibility: hidden` depois da saída. Com
 * movimento reduzido a troca é instantânea, sem deslocamento.
 */
function MobileDock() {
  const reduce = useReducedMotion() ?? false;
  const { scrollY } = useScroll();
  const [hidden, setHidden] = useState(false);
  // Depois que a saída termina, o dock também deixa de ser pintado.
  const [gone, setGone] = useState(false);
  const show = () => {
    setGone(false);
    setHidden(false);
  };

  useMotionValueEvent(scrollY, "change", (y) => {
    const prev = scrollY.getPrevious() ?? y;
    const end = document.documentElement.scrollHeight - window.innerHeight;
    if (y <= EDGE || y >= end - EDGE) show();
    else if (y > prev + JITTER) setHidden(true);
    else if (y < prev - JITTER) show();
  });

  return (
    <motion.div
      data-dock
      data-state={hidden ? "hidden" : "shown"}
      inert={hidden}
      className="fixed inset-x-0 bottom-4 z-40 flex justify-center md:hidden"
      style={{ visibility: gone ? "hidden" : "visible" }}
      initial={false}
      animate={hidden ? { y: reduce ? 0 : "160%", opacity: 0 } : { y: 0, opacity: 1 }}
      onAnimationComplete={() => {
        if (hidden) setGone(true);
      }}
      transition={reduce ? { duration: 0 } : { duration: hidden ? 0.22 : 0.32, ease: [0.22, 1, 0.36, 1] }}
    >
      <FloatingDock items={DOCK_ITEMS} />
    </motion.div>
  );
}
