import { useEffect } from "react";
import type { CSSProperties } from "react";
import { SiteNav } from "@/components/landing/site-nav";
import { Hero } from "@/components/landing/hero";
import { Features } from "@/components/landing/features";
import { MotifBand } from "@/components/landing/motif-band";
import { HowItWorks } from "@/components/landing/how-it-works";
import { Contact } from "@/components/landing/contact";
import { SiteFooter } from "@/components/landing/site-footer";

// A landing é sempre clara (direção C): mesmo com o tema escuro do app ativo,
// o botão e o "—" usam o azul #1a4be0 com tinta branca.
const LIGHT_ACCENT = {
  "--primary": "225.15 79.2% 49.02%",
  "--primary-foreground": "0 0% 100%",
  "--btn-focus": "#111111",
} as CSSProperties;

// Ordem da spec 6.2: nav → hero → funcionalidades → faixa → como funciona →
// contato → rodapé. O espaço que livra o fim da página do dock do celular
// fica no próprio rodapé (preto), não numa faixa branca depois dele.
export default function LandingPage() {
  // A landing é sempre clara: com tema escuro no sistema, o overscroll mostraria
  // o fundo escuro do app em volta da página branca. Troca só enquanto montada.
  useEffect(() => {
    const root = document.documentElement;
    const previous = root.style.backgroundColor;
    root.style.backgroundColor = "#ffffff";
    return () => {
      root.style.backgroundColor = previous;
    };
  }, []);

  return (
    <div style={LIGHT_ACCENT} className="min-h-svh bg-white font-sans text-[#111]">
      <SiteNav />
      <main>
        <Hero />
        <Features />
        <MotifBand />
        <HowItWorks />
        <Contact />
      </main>
      <SiteFooter />
    </div>
  );
}
