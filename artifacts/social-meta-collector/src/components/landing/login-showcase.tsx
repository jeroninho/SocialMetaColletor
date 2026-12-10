// Referência: Aceternity login-form-with-gradient (recriado, sem código Pro): o painel ao lado do
// formulário, com o "—" azul chapado no lugar do gradiente.
import type { ReactNode } from "react";
import { motion, useReducedMotion, type Variants } from "motion/react";
import { cn } from "@/lib/utils";
import { UiComparatorTable, UiNetworksPanel, UiWorkspaceSwitcher } from "./ui-fragments";

const EASE_OUT = [0.22, 1, 0.36, 1] as const;
const STAGGER = 0.08;
const RISE = 24;

const group: Variants = {
  hidden: {},
  shown: { transition: { staggerChildren: STAGGER, delayChildren: 0.2 } },
};
const part: Variants = {
  hidden: { opacity: 0, y: RISE },
  shown: { opacity: 1, y: 0, transition: { duration: 0.8, ease: EASE_OUT } },
};
/** O "—" cresce da esquerda, como o do hero. */
const grow: Variants = {
  hidden: { opacity: 0, scaleX: 0.06 },
  shown: { opacity: 1, scaleX: 1, transition: { duration: 1.1, ease: EASE_OUT } },
};

function layer(i: number, hy: number): Variants {
  return {
    hidden: { opacity: 0, y: RISE },
    shown: { opacity: 1, y: 0, transition: { duration: 0.9, ease: EASE_OUT, delay: 0.5 + i * STAGGER } },
    hover: { y: hy, transition: { duration: 0.45, ease: EASE_OUT } },
  };
}

/**
 * O "—" ampliado serve de máscara para os trechos da interface (spec 5, uso 2).
 * Ele cresce da esquerda na entrada e, depois, desliza devagar alguns pixels
 * para os lados (só transform), como o "—" do hero que segue o ponteiro.
 */
function Stage({
  label,
  tone,
  reduce,
  drift,
  className,
  children,
}: {
  label: string;
  tone: "blue" | "white";
  reduce: boolean;
  drift: number;
  className?: string;
  children: ReactNode;
}) {
  return (
    <motion.div
      className={cn("absolute", className)}
      animate={reduce ? undefined : { x: [0, drift, 0] }}
      transition={{ duration: 10, ease: "easeInOut", repeat: Infinity, delay: 1.6 }}
    >
      <motion.div
        variants={grow}
        whileHover={reduce ? undefined : "hover"}
        data-ui
        role="img"
        aria-label={label}
        style={{ transformOrigin: "0% 50%" }}
        className={cn(
          "relative isolate h-full w-full overflow-hidden rounded-full",
          tone === "blue" ? "bg-[#1a4be0]" : "bg-white",
        )}
      >
        <div aria-hidden className="absolute inset-0">
          {children}
        </div>
      </motion.div>
    </motion.div>
  );
}

/**
 * Uma camada do palco: sobe depois do palco, desliza no hover e, parada,
 * respira devagar (alguns pixels, só transform), o "quadro em movimento" da
 * página. Com movimento reduzido, fica parada.
 */
function Layer({
  i,
  hy = -12,
  reduce,
  className,
  children,
}: {
  i: number;
  hy?: number;
  reduce: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <motion.div variants={layer(i, hy)} className={cn("absolute", className)}>
      <motion.div
        animate={reduce ? undefined : { y: [0, -6, 0] }}
        transition={{ duration: 6 + i * 1.5, ease: "easeInOut", repeat: Infinity, delay: 1.4 + i * 0.4 }}
      >
        {children}
      </motion.div>
    </motion.div>
  );
}

/**
 * O lado direito do login no desktop: o painel que a pessoa vai abrir, em
 * trechos da interface (os números são de exemplo). No tablet e no celular
 * ele some, e o formulário fica sozinho.
 */
export function LoginShowcase({ className }: { className?: string }) {
  const reduce = useReducedMotion() ?? false;

  return (
    <motion.aside
      aria-label="Prévia do painel"
      variants={group}
      initial={reduce ? false : "hidden"}
      animate="shown"
      className={cn("relative overflow-hidden bg-[#f4f4f4] text-[#111]", className)}
    >
      <motion.p
        variants={part}
        className="relative max-w-[30ch] px-12 pt-16 text-pretty text-[20px] leading-[1.4] text-[#111]"
      >
        Do outro lado: um workspace por cliente, as cinco redes e um traço onde a rede não informa o
        número.
      </motion.p>

      <Stage
        reduce={reduce}
        tone="blue"
        drift={-12}
        label="Ilustração: o seletor com três workspaces de exemplo e as redes do workspace ativo"
        className="left-12 right-[-96px] top-[200px] h-[340px]"
      >
        <Layer i={0} hy={-10} reduce={reduce} className="left-[64px] top-[64px]">
          <UiWorkspaceSwitcher className="origin-top-left scale-[1.1]" />
        </Layer>
        <Layer i={1} hy={-14} reduce={reduce} className="left-[384px] top-[24px]">
          <UiNetworksPanel />
        </Layer>
      </Stage>

      <Stage
        reduce={reduce}
        tone="white"
        drift={10}
        label="Ilustração: o comparador com quatro redes lado a lado e números de exemplo; células sem dado mostram um traço"
        className="left-12 right-[-96px] top-[580px] h-[290px]"
      >
        <Layer i={2} hy={-14} reduce={reduce} className="left-[64px] top-[36px]">
          <UiComparatorTable />
        </Layer>
      </Stage>
    </motion.aside>
  );
}
