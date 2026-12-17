/**
 * Aceternity floating-dock (gratuito), adaptado à direção C: superfície
 * chapada #111, sem desfoque, sem sombra e sem borda. Mantém a ampliação
 * dos ícones que segue o ponteiro. Itens com `href` começando em "#" são
 * âncoras da página; os demais usam o `Link` do wouter.
 */
import { cn } from "@/lib/utils";
import {
  AnimatePresence,
  type MotionValue,
  motion,
  useMotionValue,
  useReducedMotion,
  useSpring,
  useTransform,
} from "motion/react";
import { useRef, useState, type ReactNode } from "react";
import { Link } from "wouter";

export type DockItem = {
  title: string;
  icon: ReactNode;
  href: string;
  /** O item principal vira uma pílula azul com o texto visível. */
  primary?: boolean;
};

export function FloatingDock({
  items,
  className,
  label = "Atalhos",
}: {
  items: DockItem[];
  className?: string;
  label?: string;
}) {
  const mouseX = useMotionValue(Infinity);
  return (
    <motion.nav
      aria-label={label}
      onMouseMove={(e) => mouseX.set(e.pageX)}
      onMouseLeave={() => mouseX.set(Infinity)}
      className={cn("flex h-16 items-end gap-3 rounded-full bg-[#111] px-3 pb-3", className)}
    >
      {items.map((item) => (
        <DockIcon mouseX={mouseX} key={item.title} {...item} />
      ))}
    </motion.nav>
  );
}

function DockLink({
  href,
  title,
  className,
  children,
  onFocus,
  onBlur,
}: {
  href: string;
  title: string;
  className?: string;
  children: ReactNode;
  onFocus?: () => void;
  onBlur?: () => void;
}) {
  const shared = { "aria-label": title, className, onFocus, onBlur };
  return href.startsWith("#") ? (
    <a href={href} {...shared}>
      {children}
    </a>
  ) : (
    <Link href={href} {...shared}>
      {children}
    </Link>
  );
}

function DockIcon({
  mouseX,
  title,
  icon,
  href,
  primary,
}: DockItem & { mouseX: MotionValue<number> }) {
  const ref = useRef<HTMLDivElement>(null);
  const reduce = useReducedMotion();

  const distance = useTransform(mouseX, (val) => {
    const bounds = ref.current?.getBoundingClientRect() ?? { x: 0, width: 0 };
    return val - bounds.x - bounds.width / 2;
  });
  // A ampliação é feita com scale (só transform), ancorada na base do dock.
  const scaleRaw = useTransform(distance, [-120, 0, 120], [1, reduce ? 1 : 1.35, 1]);
  const scale = useSpring(scaleRaw, { mass: 0.1, stiffness: 150, damping: 12 });

  const [hovered, setHovered] = useState(false);

  return (
    <DockLink
      href={href}
      title={title}
      onFocus={() => setHovered(true)}
      onBlur={() => setHovered(false)}
      className="rounded-full outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#111]"
    >
      <motion.div
        ref={ref}
        style={{ scale, transformOrigin: "50% 100%" }}
        whileTap={{ scale: 0.92 }}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        className={cn(
          "relative flex h-10 items-center justify-center rounded-full text-white",
          primary ? "bg-[#1a4be0] px-4 text-[16px] font-semibold" : "w-10 bg-[#262626]",
        )}
      >
        <AnimatePresence>
          {hovered && !primary && (
            <motion.span
              aria-hidden
              initial={{ opacity: 0, y: 6, x: "-50%" }}
              animate={{ opacity: 1, y: 0, x: "-50%" }}
              exit={{ opacity: 0, y: 2, x: "-50%" }}
              className="pointer-events-none absolute -top-10 left-1/2 w-fit whitespace-pre rounded-full bg-[#111] px-3 py-1 text-[16px] font-semibold text-white"
            >
              {title}
            </motion.span>
          )}
        </AnimatePresence>
        {primary ? title : <span className="flex size-5 items-center justify-center">{icon}</span>}
      </motion.div>
    </DockLink>
  );
}
