// Referência: Aceternity navbar-dark-shadow (recriado, sem código Pro)
import { useState } from "react";
import { Link } from "wouter";
import { motion } from "motion/react";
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
            <ul className="flex items-center" onMouseLeave={() => setHovered(null)}>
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
      <div className="fixed inset-x-0 bottom-4 z-40 flex justify-center md:hidden">
        <FloatingDock items={DOCK_ITEMS} />
      </div>
    </>
  );
}
