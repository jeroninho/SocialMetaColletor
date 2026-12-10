// Referência: Aceternity multi-level-features-with-illustrations (recriado, sem código Pro)
import type { ReactNode } from "react";
import { motion, useReducedMotion, type Variants } from "motion/react";
import { cn } from "@/lib/utils";
import { H2_SIZE } from "./type-scale";
import {
  UiAlertRule,
  UiComparatorTable,
  UiInviteForm,
  UiMembersList,
  UiMetricCard,
  UiNetworksPanel,
  UiSchedules,
  UiWorkspaceSwitcher,
} from "./ui-fragments";

const EASE_OUT = [0.22, 1, 0.36, 1] as const;
const STAGGER = 0.08; // 80ms entre título, texto e ilustração
const RISE = 24; // px

/** Título, texto e palco entram em sequência quando o item aparece. */
const group: Variants = {
  hidden: {},
  shown: { transition: { staggerChildren: STAGGER } },
};
const part: Variants = {
  hidden: { opacity: 0, y: RISE },
  shown: { opacity: 1, y: 0, transition: { duration: 0.8, ease: EASE_OUT } },
};

/**
 * Uma camada do palco: sobe um pouco depois do próprio palco e, no hover do
 * palco, desliza na direção dada (o comportamento "vivo" das ilustrações).
 */
function layer(i: number, hx: number, hy: number): Variants {
  return {
    hidden: { opacity: 0, y: RISE },
    shown: {
      opacity: 1,
      x: 0,
      y: 0,
      transition: { duration: 0.9, ease: EASE_OUT, delay: 0.16 + i * STAGGER },
    },
    hover: { x: hx, y: hy, transition: { duration: 0.45, ease: EASE_OUT } },
  };
}

/**
 * O palco da ilustração: o "—" ampliado (faixa horizontal de pontas
 * totalmente arredondadas) servindo de máscara para trechos da interface.
 */
function Stage({
  label,
  tone = "white",
  reduce,
  className,
  children,
}: {
  label: string;
  tone?: "white" | "blue";
  reduce: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <motion.div
      variants={part}
      whileHover={reduce ? undefined : "hover"}
      data-ui
      role="img"
      aria-label={label}
      className={cn(
        "relative isolate w-full overflow-hidden rounded-full",
        tone === "blue" ? "bg-[#1a4be0]" : "bg-white",
        className,
      )}
    >
      <div aria-hidden className="absolute inset-0">
        {children}
      </div>
    </motion.div>
  );
}

function Layer({
  i,
  hx = 0,
  hy = -10,
  className,
  children,
}: {
  i: number;
  hx?: number;
  hy?: number;
  className?: string;
  children: ReactNode;
}) {
  return (
    <motion.div variants={layer(i, hx, hy)} className={cn("absolute", className)}>
      {children}
    </motion.div>
  );
}

function Feature({
  name,
  reduce,
  className,
  children,
}: {
  name: string;
  reduce: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <motion.li
      data-feature={name}
      variants={group}
      initial={reduce ? false : "hidden"}
      whileInView="shown"
      viewport={{ once: true, amount: 0.25 }}
      className={className}
    >
      {children}
    </motion.li>
  );
}

function Title({ children }: { children: ReactNode }) {
  return (
    <motion.h3
      variants={part}
      className="text-[32px] font-bold leading-[1.05] tracking-[-0.03em] text-[#111]"
    >
      {children}
    </motion.h3>
  );
}

function Text({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <motion.p
      variants={part}
      className={cn("mt-4 max-w-[46ch] text-pretty text-[20px] leading-[1.4] text-[#111]", className)}
    >
      {children}
    </motion.p>
  );
}

/**
 * Escala dos trechos dentro do palco: menores no celular, tamanho real no
 * tablet e ampliados no desktop, onde o palco é grande. As bordas do "—"
 * cortam o que passar dele, como uma máscara.
 */
const FIT = "origin-top-left scale-[0.72] md:scale-100 lg:scale-[1.2]";
const FIT_SM = "origin-top-left scale-[0.72] md:scale-100 lg:scale-[1.1]";
/** Os cards de métrica são pequenos: já crescem no tablet para o palco não ficar vazio. */
const FIT_CARD = "origin-top-left scale-[0.72] md:scale-[1.2]";
const FIT_WIDE = "origin-top-left scale-[0.72] md:scale-[0.88] lg:scale-[1.35]";

export function Features() {
  const reduce = useReducedMotion() ?? false;

  return (
    <section id="produto" aria-labelledby="produto-title" className="scroll-mt-16 bg-[#f4f4f4] text-[#111]">
      <div className="@container mx-auto max-w-[1440px] px-5 py-28 md:px-8 lg:py-40">
        <motion.div
          variants={group}
          initial={reduce ? false : "hidden"}
          whileInView="shown"
          viewport={{ once: true, amount: 0.4 }}
          className="grid gap-6 lg:grid-cols-12 lg:items-end lg:gap-x-6"
        >
          <motion.h2
            variants={part}
            id="produto-title"
            className={`display ${H2_SIZE} text-[#111] lg:col-span-7`}
          >
            Um workspace para cada cliente.
          </motion.h2>
          <motion.p
            variants={part}
            className="max-w-[46ch] text-pretty text-[20px] leading-[1.4] text-[#111] lg:col-span-4 lg:col-start-9"
          >
            Agências cuidam de muitas marcas ao mesmo tempo. Aqui cada uma tem o seu espaço, a sua equipe e
            as suas redes, e cada número vem direto da rede.
          </motion.p>
        </motion.div>

        <ul role="list" className="mt-20 list-none lg:mt-32 lg:grid lg:grid-cols-12 lg:gap-x-6">
          {/* Nível 1: o item principal, com o palco azul ocupando dois terços. */}
          <Feature
            name="workspaces"
            reduce={reduce}
            className="grid gap-8 lg:col-span-12 lg:grid-cols-12 lg:items-center lg:gap-x-6"
          >
            <div className="lg:col-span-4">
              <Title>Workspaces por cliente</Title>
              <Text>
                Cada cliente ganha um workspace com as próprias redes, campanhas e relatórios. Você troca de um
                para o outro no seletor, e os dados nunca se misturam.
              </Text>
            </div>
            <Stage
              reduce={reduce}
              tone="blue"
              label="Ilustração: o seletor com três workspaces de exemplo e as cinco redes do workspace ativo"
              className="h-[240px] md:h-[340px] lg:col-span-8 lg:h-[400px]"
            >
              <Layer i={0} hy={-12} className="left-[calc(50%-101px)] top-[56px] md:left-[5%] md:top-[56px] lg:left-[5%] lg:top-[64px]">
                <UiWorkspaceSwitcher className={FIT} />
              </Layer>
              <Layer i={1} hy={-22} className="hidden md:left-[51%] md:block md:top-[44px] lg:left-[42%] lg:top-[30px]">
                <UiNetworksPanel className={FIT} />
              </Layer>
            </Stage>
          </Feature>

          {/* Nível 2: dois itens médios, compostos de jeitos diferentes. */}
          <Feature
            name="papeis"
            reduce={reduce}
            className="mt-24 grid gap-8 lg:col-span-12 lg:mt-40 lg:grid-cols-12 lg:items-center lg:gap-x-6"
          >
            <div className="lg:order-2 lg:col-span-4 lg:col-start-9">
              <Title>Papéis e convites</Title>
              <Text>
                O dono gera um link de convite e escolhe o papel. O editor cuida de conexões, alertas e
                agendamentos; o leitor vê tudo e não altera nada.
              </Text>
            </div>
            <Stage
              reduce={reduce}
              label="Ilustração: a lista de membros com os papéis Dono, Editor e Leitor e o convite por link"
              className="h-[240px] md:h-[320px] lg:order-1 lg:col-span-7 lg:h-[340px]"
            >
              <Layer i={0} hx={-10} hy={-6} className="left-[calc(50%-115px)] top-[60px] md:left-[5%] md:top-[60px] lg:left-[6%] lg:top-[64px]">
                <UiMembersList className={FIT_SM} />
              </Layer>
              <Layer i={1} hx={10} hy={-14} className="hidden md:left-[51%] md:block md:top-[36px] lg:left-[52%] lg:top-[96px]">
                <UiInviteForm className={FIT_SM} />
              </Layer>
            </Stage>
          </Feature>

          <Feature name="comparador" reduce={reduce} className="mt-24 lg:col-span-12 lg:mt-40">
            <div className="grid gap-x-6 lg:grid-cols-12 lg:items-end">
              <div className="lg:col-span-4">
                <Title>Comparador</Title>
              </div>
              <Text className="lg:col-span-5 lg:col-start-5 lg:mt-0">
                YouTube, Instagram, Facebook, TikTok e X lado a lado, no mesmo período e com as mesmas
                colunas. Onde a rede não informa, a célula mostra um traço.
              </Text>
            </div>
            <Stage
              reduce={reduce}
              label="Ilustração: o comparador com quatro redes lado a lado e números de exemplo"
              className="mt-10 h-[240px] md:h-[320px] lg:mt-14 lg:h-[360px]"
            >
              <Layer i={0} hy={-18} className="left-[10%] top-[40px] md:left-[calc(50%-317px)] md:top-[52px] lg:left-[calc(50%-486px)]">
                <UiComparatorTable className={FIT_WIDE} />
              </Layer>
            </Stage>
          </Feature>

          {/* Nível 3: dois itens menores, lado a lado e desencontrados. */}
          <Feature name="alertas" reduce={reduce} className="mt-24 lg:col-span-6 lg:mt-40">
            <Stage
              reduce={reduce}
              label="Ilustração: uma regra de alerta de engajamento e dois agendamentos de sincronização"
              className="h-[240px] md:h-[300px] lg:h-[380px]"
            >
              <Layer i={0} hy={-12} className="left-[12%] top-[30px] md:left-[9%] md:top-[20px] lg:left-[8%] lg:top-[32px]">
                <UiAlertRule className={FIT} />
              </Layer>
              <Layer i={1} hy={-20} className="left-[40%] top-[132px] md:left-[44%] md:top-[168px] lg:left-[30%] lg:top-[200px]">
                <UiSchedules className={FIT} />
              </Layer>
            </Stage>
            <div className="mt-8">
              <Title>Alertas e agendamentos</Title>
              <Text>
                Um aviso por e-mail ou Slack quando uma métrica passa do limite, e sincronizações que rodam
                sozinhas, de 5 em 5 minutos até uma vez por dia.
              </Text>
            </div>
          </Feature>
          <Feature name="metricas" reduce={reduce} className="mt-24 lg:col-span-5 lg:col-start-8 lg:mt-72">
            <Stage
              reduce={reduce}
              label="Ilustração: dois cards de métrica; o alcance, que a rede não informa, aparece como um traço"
              className="h-[240px] md:h-[300px] lg:h-[330px]"
            >
              <Layer i={0} hy={-8} className="left-[14%] top-[40px] md:left-[12%] md:top-[44px] lg:left-[48px] lg:top-[48px]">
                <UiMetricCard label="Visualizações" value="48.210" className={FIT_CARD} />
              </Layer>
              <Layer i={1} hy={-18} className="left-[40%] top-[125px] md:left-[54%] md:top-[150px] lg:left-[260px] lg:top-[176px]">
                <UiMetricCard label="Alcance" value={null} className={FIT_CARD} />
              </Layer>
            </Stage>
            <div className="mt-8">
              <Title>Métricas honestas</Title>
              <Text>
                Se a rede não entrega um dado, você vê um traço, nunca uma estimativa. Todo número na tela
                veio da própria rede.
              </Text>
            </div>
          </Feature>
        </ul>
      </div>
    </section>
  );
}
