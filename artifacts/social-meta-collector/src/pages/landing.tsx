import { useLightDocument } from "@/hooks/use-light-document";
import { SiteNav } from "@/components/landing/site-nav";
import { Hero } from "@/components/landing/hero";
import { Features } from "@/components/landing/features";
import { MotifBand } from "@/components/landing/motif-band";
import { HowItWorks } from "@/components/landing/how-it-works";
import { Contact } from "@/components/landing/contact";
import { SiteFooter } from "@/components/landing/site-footer";

// Ordem da spec 6.2: nav → hero → funcionalidades → faixa → como funciona →
// contato → rodapé. O espaço que livra o fim da página do dock do celular
// fica no próprio rodapé (preto), não numa faixa branca depois dele.
export default function LandingPage() {
  // A landing é sempre clara (direção C), como o login: `.theme-light` reaplica os tokens
  // claros (o botão e o "—" em #1a4be0 com tinta branca) mesmo com o tema escuro do app,
  // e o hook pinta o fundo do documento de branco só enquanto a página está montada.
  useLightDocument();

  return (
    <div className="theme-light min-h-svh bg-white font-sans text-[#111] [--btn-focus:#111111]">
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
