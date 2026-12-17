// Referência: Aceternity playful-hero-section (recriado, sem código Pro)
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "wouter";
import {
  motion,
  useMotionValue,
  useReducedMotion,
  useScroll,
  useSpring,
  useTransform,
  type MotionValue,
} from "motion/react";
import { cn } from "@/lib/utils";
import { DISPLAY_MD } from "./type-scale";
import { UiComparatorRow, UiMetricCard, UiWorkspaceSwitcher } from "./ui-fragments";

const EASE_OUT = [0.22, 1, 0.36, 1] as const;
const STAGGER = 0.08; // 80ms entre título, texto, botão e palco
const RISE = 24; // px

/** Entrada escalonada (spec 6.5). Com movimento reduzido, nasce no estado final. */
function Rise({
  i,
  reduce,
  className,
  children,
}: {
  i: number;
  reduce: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <motion.div
      className={className}
      initial={reduce ? false : { opacity: 0, y: RISE }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.8, ease: EASE_OUT, delay: 0.12 + i * STAGGER }}
    >
      {children}
    </motion.div>
  );
}

/** Um trecho da interface que flutua: segue o ponteiro, desliza com o scroll e pode ser arrastado. */
function Floating({
  px,
  py,
  scroll,
  depth,
  rate,
  i,
  live,
  draggable,
  className,
  children,
}: {
  px: MotionValue<number>;
  py: MotionValue<number>;
  scroll: MotionValue<number>;
  depth: number;
  rate: number;
  i: number;
  live: boolean;
  draggable: boolean;
  className?: string;
  children: ReactNode;
}) {
  const x = useTransform(px, (v) => (live ? v * depth : 0));
  const yPointer = useTransform(py, (v) => (live ? v * depth : 0));
  const yScroll = useTransform(scroll, (v) => (live ? v * rate : 0));
  const y = useTransform([yPointer, yScroll], ([a, b]) => (a as number) + (b as number));

  return (
    <motion.div
      className={cn("absolute", className)}
      initial={live ? { opacity: 0, y: RISE } : false}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.8, ease: EASE_OUT, delay: 0.12 + (3 + i) * STAGGER }}
    >
      <motion.div style={{ x, y }}>
        <motion.div
          drag={draggable}
          dragSnapToOrigin
          dragElastic={0.35}
          whileDrag={{ scale: 1.03, rotate: i % 2 ? 1.5 : -1.5 }}
          className={cn(draggable && "cursor-grab active:cursor-grabbing")}
        >
          {children}
        </motion.div>
      </motion.div>
    </motion.div>
  );
}

export function Hero() {
  const reduce = useReducedMotion() ?? false;
  const live = !reduce;
  const ref = useRef<HTMLElement>(null);
  const [finePointer, setFinePointer] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia("(pointer: fine)");
    const update = () => setFinePointer(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  // Ponteiro normalizado em [-1, 1], suavizado por mola.
  const rawX = useMotionValue(0);
  const rawY = useMotionValue(0);
  const px = useSpring(rawX, { stiffness: 80, damping: 18, mass: 0.6 });
  const py = useSpring(rawY, { stiffness: 80, damping: 18, mass: 0.6 });

  useEffect(() => {
    if (!live || !finePointer) return;
    const onMove = (e: PointerEvent) => {
      rawX.set((e.clientX / window.innerWidth) * 2 - 1);
      rawY.set((e.clientY / window.innerHeight) * 2 - 1);
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => window.removeEventListener("pointermove", onMove);
  }, [live, finePointer, rawX, rawY]);

  // 0 quando o hero está no topo, 1 quando ele saiu da tela.
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start start", "end start"] });

  // O "—" gigante: cresce da esquerda na entrada, escorre para fora da tela com o scroll
  // e acompanha o ponteiro de leve.
  const barScroll = useTransform(scrollYProgress, (v) => (live ? v * 320 : 0));
  const barPointer = useTransform(px, (v) => (live ? v * 14 : 0));
  const barX = useTransform([barScroll, barPointer], ([a, b]) => (a as number) + (b as number));

  const draggable = live && finePointer;
  const float = { px, py, scroll: scrollYProgress, live, draggable };

  return (
    <section
      ref={ref}
      aria-labelledby="hero-title"
      className="relative overflow-x-clip bg-white text-[#111]"
    >
      <div className="@container mx-auto max-w-[1440px] px-5 pb-28 pt-12 md:px-8 md:pb-24 md:pt-16 lg:pt-20">
        <motion.h1
          id="hero-title"
          className={`display text-[clamp(44px,13.4vw,52px)] ${DISPLAY_MD} text-[#111]`}
          initial={reduce ? false : { opacity: 0, y: RISE }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.8, ease: EASE_OUT, delay: 0.12 }}
        >
          números reais{" "}
          <br />
          ou nada.
        </motion.h1>

        <div className="mt-10 flex flex-col gap-10 md:mt-12 lg:mt-14 lg:flex-row lg:items-start lg:gap-12">
          <div className="lg:w-[400px] lg:shrink-0 lg:pt-6">
            <Rise i={1} reduce={reduce}>
              <p className="max-w-[440px] text-pretty text-[20px] leading-[1.4] text-[#111]">
                Métricas de YouTube, Instagram, Facebook, TikTok e X, por cliente. Quando a rede não
                informa um número, aparece um traço.
              </p>
            </Rise>
            <Rise i={2} reduce={reduce} className="mt-8">
              <Link href="/login?mode=register" className="btn-primary h-12 px-7 font-semibold">
                Criar conta
              </Link>
            </Rise>
          </div>

          <div className="relative h-[300px] min-w-0 md:h-[380px] lg:h-[360px] lg:flex-1">
            {/* O "—" enorme, cortado pela borda direita da tela */}
            <motion.div
              aria-hidden
              style={{ x: barX }}
              className="absolute left-[30%] right-[-60vw] top-[70px] h-[72px] md:left-[18%] md:top-[120px] md:h-[110px] lg:left-[40px] lg:top-[110px] lg:h-[150px]"
            >
              <motion.div
                className="motif block h-full w-full"
                style={{ transformOrigin: "0% 50%" }}
                initial={reduce ? false : { scaleX: 0.04, opacity: 0 }}
                animate={{ scaleX: 1, opacity: 1 }}
                transition={{ duration: 1.1, ease: EASE_OUT, delay: 0.12 + 3 * STAGGER }}
              />
            </motion.div>

            <Floating
              {...float}
              i={0}
              depth={18}
              rate={-60}
              className="left-0 top-[10px] md:top-[170px] lg:top-[200px]"
            >
              <UiMetricCard label="Alcance" value={null} />
            </Floating>

            <Floating
              {...float}
              i={1}
              depth={-12}
              rate={-120}
              className="hidden md:right-0 md:top-0 md:block lg:left-[56%] lg:right-auto"
            >
              <UiWorkspaceSwitcher />
            </Floating>

            <Floating
              {...float}
              i={2}
              depth={10}
              rate={-30}
              className="left-0 top-[170px] md:left-[34%] md:top-[268px] lg:left-[28%] lg:top-[262px]"
            >
              <UiComparatorRow />
            </Floating>
          </div>
        </div>
      </div>
    </section>
  );
}
