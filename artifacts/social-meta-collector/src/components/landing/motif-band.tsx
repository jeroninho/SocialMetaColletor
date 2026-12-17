import { useRef } from "react";
import { motion, useReducedMotion, useScroll, useTransform } from "motion/react";

const EASE_OUT = [0.22, 1, 0.36, 1] as const;

/**
 * A faixa azul de largura total, no formato do "—", que separa as duas
 * metades da landing (spec 5, uso 5), sobre a costura entre o cinza e o
 * branco. Ela cresce da esquerda quando aparece, sai pela borda direita da
 * tela (como o "—" do hero) e desliza alguns pixels com o scroll.
 */
export function MotifBand() {
  const reduce = useReducedMotion() ?? false;
  const ref = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start end", "end start"] });
  const x = useTransform(scrollYProgress, (v) => (reduce ? 0 : (v - 0.5) * -32));

  return (
    <div ref={ref} data-motif-band aria-hidden className="relative overflow-x-clip bg-white">
      {/* A faixa fica sobre a costura: metade no cinza de #produto, metade no branco. */}
      <div className="absolute inset-x-0 top-0 h-1/2 bg-[#f4f4f4]" />
      <div className="relative mx-auto max-w-[1440px] px-5 md:px-8">
        <motion.div style={{ x }}>
          <motion.span
            className="motif block h-16 w-[calc(100%+50vw)] md:h-28 lg:h-40"
            style={{ transformOrigin: "0% 50%" }}
            initial={reduce ? false : { scaleX: 0.06, opacity: 0 }}
            whileInView={{ scaleX: 1, opacity: 1 }}
            viewport={{ once: true, amount: 0.6 }}
            transition={{ duration: 1.1, ease: EASE_OUT }}
          />
        </motion.div>
      </div>
    </div>
  );
}
