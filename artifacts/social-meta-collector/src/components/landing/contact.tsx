// Referência: Aceternity contact-with-dither-image (recriado, sem código Pro)
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { motion, useReducedMotion, useScroll, useTransform, type Variants } from "motion/react";
import {
  CONTACT_EMAIL,
  FIELD_MAX,
  buildContactMailto,
  fitContactField,
  mailtoSlack,
  type ContactInput,
} from "@/lib/contact-mailto";
import { H2_SIZE } from "./type-scale";

const EASE_OUT = [0.22, 1, 0.36, 1] as const;
const STAGGER = 0.08; // 80ms entre título, texto, imagem e campos
const RISE = 24; // px

const group: Variants = {
  hidden: {},
  shown: { transition: { staggerChildren: STAGGER } },
};
const part: Variants = {
  hidden: { opacity: 0, y: RISE },
  shown: { opacity: 1, y: 0, transition: { duration: 0.8, ease: EASE_OUT } },
};

/* ------------------------------------------------------------------ dither */

const INK: [number, number, number] = [0x11, 0x11, 0x11];
const BLUE: [number, number, number] = [0x1a, 0x4b, 0xe0];
const DRIFT = 24; // px que a imagem desliza para cada lado com o scroll

/** Matriz de Bayer 8×8 (ordered dither), com limiares em (0, 1). */
const BAYER: number[] = (() => {
  let m = [[0]];
  for (let n = 1; n < 8; n *= 2) {
    const next: number[][] = Array.from({ length: n * 2 }, () => Array<number>(n * 2).fill(0));
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const v = m[y]![x]! * 4;
        next[y]![x] = v;
        next[y]![x + n] = v + 2;
        next[y + n]![x] = v + 3;
        next[y + n]![x + n] = v + 1;
      }
    m = next;
  }
  return m.flat().map((v) => (v + 0.5) / 64);
})();

// Luz vinda de cima e da esquerda, já normalizada.
const LIGHT = (() => {
  const v = [-0.35, -0.6, 0.72];
  const len = Math.hypot(v[0]!, v[1]!, v[2]!);
  return v.map((c) => c / len) as [number, number, number];
})();

/**
 * Desenha o "—" como uma barra de pontas redondas iluminada de cima, e
 * converte a luz em pixels chapados: azul onde a luz passa do limiar de
 * Bayer, preto no resto. Só duas cores, sem tons intermediários.
 */
function paintDither(ctx: CanvasRenderingContext2D, cols: number, rows: number, bleedCols: number) {
  const img = ctx.createImageData(cols, rows);
  const visible = cols - bleedCols * 2;
  const r = Math.max(4, Math.min(rows * 0.3, visible * 0.3));
  const cy = rows * 0.52;
  const x0 = bleedCols + visible * 0.12 + r; // o centro da ponta redonda da esquerda
  // A barra segue para além da borda direita, cortada por ela, como no hero.
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      const nx = px < x0 ? (px - x0) / r : 0;
      const ny = (py - cy) / r;
      const d2 = nx * nx + ny * ny;
      let light = 0;
      if (d2 < 1) {
        const nz = Math.sqrt(1 - d2);
        light = Math.max(0, nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2]);
        light = 0.06 + 0.94 * light;
      }
      const [cr, cg, cb] = light > BAYER[(y % 8) * 8 + (x % 8)]! ? BLUE : INK;
      const i = (y * cols + x) * 4;
      img.data[i] = cr;
      img.data[i + 1] = cg;
      img.data[i + 2] = cb;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
}

/**
 * A imagem do contato: o "—" em dither azul e preto. Cada célula do dither é
 * um número inteiro de pixels do aparelho (devicePixelRatio), e o canvas é
 * ampliado com `image-rendering: pixelated`, então os pixels ficam nítidos.
 * Com o scroll, a imagem desliza alguns pixels (só `transform`); com movimento
 * reduzido, fica parada.
 */
function DitherDash({ reduce }: { reduce: boolean }) {
  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const { scrollYProgress } = useScroll({ target: frame, offset: ["start end", "end start"] });
  const x = useTransform(scrollYProgress, (v) => (reduce ? 0 : (v - 0.5) * -2 * DRIFT));

  useEffect(() => {
    const box = frame.current;
    const el = canvas.current;
    if (!box || !el) return;
    let last = "";
    const draw = () => {
      const { width, height } = box.getBoundingClientRect();
      if (width < 1 || height < 1) return;
      const dpr = window.devicePixelRatio || 1;
      const cellDevice = Math.max(3, Math.round(5 * dpr));
      const cell = cellDevice / dpr; // px de CSS por célula
      const bleedCols = Math.ceil(DRIFT / cell);
      const cols = Math.ceil(width / cell) + bleedCols * 2;
      const rows = Math.ceil(height / cell);
      const key = `${cols}x${rows}@${cell}`;
      if (key === last) return;
      last = key;
      el.width = cols;
      el.height = rows;
      el.style.width = `${cols * cell}px`;
      el.style.height = `${rows * cell}px`;
      el.style.left = `${-bleedCols * cell}px`;
      const ctx = el.getContext("2d");
      if (ctx) paintDither(ctx, cols, rows, bleedCols);
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(box);
    return () => ro.disconnect();
  }, []);

  return (
    <div ref={frame} className="relative h-full w-full overflow-hidden bg-[#111]">
      <motion.canvas
        ref={canvas}
        role="img"
        aria-label="O traço do SocialMetaCollector, desenhado em pixels azuis e pretos."
        style={{ x, imageRendering: "pixelated" }}
        className="absolute top-0 block"
      />
    </div>
  );
}

/* -------------------------------------------------------------------- form */

// Campo de formulário: fundo branco e contorno #6b6b6b (4.9:1 sobre o
// #f4f4f4 e 5.3:1 sobre o branco, acima dos 3:1 da WCAG 1.4.11). Linhas são
// permitidas em campos de formulário. No foco pelo teclado, um anel de 2px
// em #111 por fora do contorno.
const FIELD =
  "block w-full border border-[#6b6b6b] bg-white text-[16px] leading-[1.4] text-[#111] " +
  "transition-[border-color] duration-150 hover:border-[#111] " +
  "outline-solid outline-2 outline-offset-2 outline-transparent focus-visible:outline-[#111]";

function Field({
  id,
  label,
  children,
}: {
  id: string;
  label: string;
  children: ReactNode;
}) {
  return (
    <motion.div variants={part}>
      <label htmlFor={id} className="block text-[16px] font-semibold leading-[1.4] text-[#111]">
        {label}
      </label>
      <div className="mt-2">{children}</div>
    </motion.div>
  );
}

// Um texto comum em português custa cerca de 1,5 caractere no link (espaço
// vira %20, acento vira %C3%A9), daí a estimativa "cerca de".
const TYPICAL_COST = 1.5;

/** O endereço visível, para quem não tem app de e-mail: sempre um mailto real. */
function Address() {
  return (
    <a
      href={`mailto:${CONTACT_EMAIL}`}
      className="font-semibold text-[#1a4be0] underline decoration-[0.07em] underline-offset-[0.2em] [overflow-wrap:anywhere] transition-colors hover:text-[#111] focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#111]"
    >
      {CONTACT_EMAIL}
    </a>
  );
}

export function Contact() {
  const reduce = useReducedMotion() ?? false;
  const [fields, setFields] = useState<ContactInput>({ nome: "", email: "", mensagem: "" });
  const [tried, setTried] = useState(false);
  const mailto = useRef<HTMLAnchorElement>(null);
  const href = buildContactMailto(fields);

  // Nenhuma edição leva o link além do teto que o Windows e o Outlook aceitam.
  const edit = (key: keyof ContactInput) => (e: { target: { value: string } }) => {
    const value = e.target.value;
    setFields((prev) => ({ ...prev, [key]: fitContactField(prev, key, value) }));
  };

  const left = Math.max(
    0,
    Math.min(FIELD_MAX.mensagem - fields.mensagem.length, Math.floor(mailtoSlack(fields) / TYPICAL_COST)),
  );

  const reveal = {
    variants: group,
    initial: reduce ? false : ("hidden" as const),
    whileInView: "shown",
    viewport: { once: true, amount: 0.15 },
  };

  // O navegador só chega aqui com os campos válidos (required, type=email).
  // Não há backend: o envio abre o link mailto, que já tem tudo preenchido.
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    mailto.current?.click();
    setTried(true);
  };

  return (
    <section id="contato" aria-labelledby="contato-title" className="scroll-mt-16 bg-[#f4f4f4] text-[#111]">
      <motion.div
        {...reveal}
        className="@container mx-auto grid max-w-[1440px] grid-cols-1 px-5 pb-28 pt-24 md:px-8 lg:grid-cols-12 lg:gap-x-6 lg:pb-40 lg:pt-32"
      >
        <div className="lg:col-span-6 lg:row-start-1">
          <motion.h2 variants={part} id="contato-title" className={`display ${H2_SIZE} text-[#111]`}>
            Fale com a gente.
          </motion.h2>
          <motion.p variants={part} className="mt-6 max-w-[40ch] text-pretty text-[20px] leading-[1.4] text-[#111]">
            Conte quantos clientes você atende e quais redes eles usam. A resposta chega no e-mail que
            você informar.
          </motion.p>
        </div>

        <motion.div
          variants={part}
          className="mt-12 h-[240px] md:h-[300px] lg:col-span-5 lg:col-start-8 lg:row-span-2 lg:row-start-1 lg:mt-0 lg:h-auto lg:min-h-[480px]"
        >
          <DitherDash reduce={reduce} />
        </motion.div>

        <form
          onSubmit={onSubmit}
          aria-label="Contato"
          className="mt-12 flex max-w-[640px] flex-col gap-6 lg:col-span-6 lg:row-start-2 lg:mt-14"
        >
          <Field id="contato-nome" label="Nome">
            <input
              id="contato-nome"
              name="nome"
              type="text"
              autoComplete="name"
              required
              maxLength={FIELD_MAX.nome}
              value={fields.nome}
              onChange={edit("nome")}
              className={`${FIELD} h-14 rounded-full px-6`}
            />
          </Field>
          <Field id="contato-email" label="E-mail">
            <input
              id="contato-email"
              name="email"
              type="email"
              autoComplete="email"
              inputMode="email"
              required
              maxLength={FIELD_MAX.email}
              value={fields.email}
              onChange={edit("email")}
              className={`${FIELD} h-14 rounded-full px-6`}
            />
          </Field>
          <Field id="contato-mensagem" label="Mensagem">
            <textarea
              id="contato-mensagem"
              name="mensagem"
              required
              rows={5}
              maxLength={FIELD_MAX.mensagem}
              aria-describedby="contato-mensagem-limite"
              value={fields.mensagem}
              onChange={edit("mensagem")}
              className={`${FIELD} min-h-[160px] resize-y rounded-[28px] px-6 py-4`}
            />
            <p id="contato-mensagem-limite" data-testid="contact-left" className="mt-2 text-[16px] leading-[1.4] text-[#111]">
              {left > 0
                ? `Ainda cabem cerca de ${left} caracteres.`
                : "A mensagem chegou ao limite que o app de e-mail aceita."}
            </p>
          </Field>

          <motion.div variants={part} className="mt-2 flex flex-col items-start gap-4">
            <button type="submit" className="btn-primary h-14 px-8 font-semibold">
              Abrir no app de e-mail
            </button>
            <p aria-live="polite" className="max-w-[48ch] text-pretty text-[16px] leading-[1.4] text-[#111]">
              {tried ? (
                <>
                  Se o seu app de e-mail não abriu, escreva direto para <Address />.
                </>
              ) : (
                <>
                  O botão abre o seu app de e-mail com tudo preenchido. Se ele não abrir, escreva para{" "}
                  <Address />.
                </>
              )}
            </p>
            {/* O destino real do envio, sempre em sincronia com os campos. */}
            <a ref={mailto} data-testid="contact-mailto" href={href} hidden tabIndex={-1}>
              Abrir e-mail
            </a>
          </motion.div>
        </form>
      </motion.div>
    </section>
  );
}
