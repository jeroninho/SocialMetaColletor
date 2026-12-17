"use client";
import { cn } from "@/lib/utils";
import React, {
  useState,
  useEffect,
  useRef,
  useCallback,
  useId,
  createContext,
  useContext,
} from "react";
import { AnimatePresence, motion } from "motion/react";
import { IconMenu2, IconX } from "@tabler/icons-react";
import { Link } from "wouter";

interface Links {
  label: string;
  href: string;
  icon: React.JSX.Element | React.ReactNode;
}

interface SidebarContextProps {
  open: boolean;
  setOpen: React.Dispatch<React.SetStateAction<boolean>>;
  animate: boolean;
  /** Keys of nested overlays (menus, dialogs) that keep the desktop panel open. */
  holds: React.MutableRefObject<Set<string>>;
  /** True while at least one hold is active (re-renders the panel when it changes). */
  held: boolean;
  hold: (key: string, on: boolean) => void;
}

const SidebarContext = createContext<SidebarContextProps | undefined>(
  undefined
);

export const useSidebar = () => {
  const context = useContext(SidebarContext);
  if (!context) {
    throw new Error("useSidebar must be used within a SidebarProvider");
  }
  return context;
};

/**
 * Keeps the desktop panel open while `active` is true. Use it for anything the sidebar
 * opens in a portal (dropdown menus, dialogs): their DOM lives under <body>, so focus or a
 * click inside them would otherwise read as "left the panel" and collapse it under the menu.
 * Safe outside a Sidebar (no-op).
 */
export function useSidebarHold() {
  const ctx = useContext(SidebarContext);
  const key = useId();
  const hold = ctx?.hold;
  const set = useCallback(
    (active: boolean, suffix = "") => hold?.(key + suffix, active),
    [hold, key],
  );
  useEffect(() => {
    if (!hold) return;
    return () => {
      hold(key, false);
      hold(key + "dialog", false);
    };
  }, [hold, key]);
  return set;
}

export const SidebarProvider = ({
  children,
  open: openProp,
  setOpen: setOpenProp,
  animate = true,
}: {
  children: React.ReactNode;
  open?: boolean;
  setOpen?: React.Dispatch<React.SetStateAction<boolean>>;
  animate?: boolean;
}) => {
  const [openState, setOpenState] = useState(false);

  const open = openProp !== undefined ? openProp : openState;
  const setOpen = setOpenProp !== undefined ? setOpenProp : setOpenState;
  const holds = useRef(new Set<string>());
  const [held, setHeld] = useState(false);
  // Writes the ref synchronously, so a blur that fires in the same tick already sees it.
  const hold = useCallback((key: string, on: boolean) => {
    if (on) holds.current.add(key);
    else holds.current.delete(key);
    setHeld(holds.current.size > 0);
  }, []);

  return (
    <SidebarContext.Provider value={{ open, setOpen, animate, holds, held, hold }}>
      {children}
    </SidebarContext.Provider>
  );
};

export const Sidebar = ({
  children,
  open,
  setOpen,
  animate,
}: {
  children: React.ReactNode;
  open?: boolean;
  setOpen?: React.Dispatch<React.SetStateAction<boolean>>;
  animate?: boolean;
}) => {
  return (
    <SidebarProvider open={open} setOpen={setOpen} animate={animate}>
      {children}
    </SidebarProvider>
  );
};

export const SidebarBody = ({
  bar,
  rail,
  children,
  className,
}: {
  bar?: React.ReactNode;
  /** Decorative icon-only column shown while the desktop panel is collapsed. */
  rail?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) => {
  return (
    <>
      <DesktopSidebar rail={rail} className={className}>
        {children}
      </DesktopSidebar>
      <MobileSidebar bar={bar}>{children}</MobileSidebar>
    </>
  );
};

/*
 * Desktop: a fixed 64px layout column (content never reflows). The full 260px panel
 * overlays the content and is revealed with transform + opacity only.
 */
export const DesktopSidebar = ({
  className,
  children,
  rail,
}: {
  className?: string;
  children: React.ReactNode;
  rail?: React.ReactNode;
}) => {
  const { open, setOpen, animate, holds, held } = useSidebar();
  const shown = open || !animate;
  const wrapRef = useRef<HTMLDivElement>(null);
  // Hidden below md (the mobile drawer shares this state and handles its own close).
  const isDesktop = () => !!wrapRef.current && wrapRef.current.offsetParent !== null;
  const isHeld = () => holds.current.size > 0;

  // Touch / keyboard: tapping outside or pressing Escape closes the panel. While a nested
  // menu or dialog is open (held), those belong to it: it closes itself, the panel stays.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (isHeld() || !isDesktop()) return;
      if (!wrapRef.current!.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !isHeld()) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, setOpen]);

  // When the last nested overlay closes, it returns focus (Radix does it in a timeout).
  // Settle after that: keep the panel if focus or the pointer is in it, close it otherwise.
  useEffect(() => {
    if (held || !open) return;
    const id = window.setTimeout(() => {
      const wrap = wrapRef.current;
      if (!wrap || !isDesktop() || isHeld()) return;
      if (!wrap.contains(document.activeElement) && !wrap.matches(":hover")) setOpen(false);
    }, 0);
    return () => window.clearTimeout(id);
  }, [held]);

  return (
    <div
      ref={wrapRef}
      className="hidden md:block shrink-0 w-16 h-[100dvh] sticky top-0 z-40"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={(e) => {
        if (!isHeld() && !e.currentTarget.contains(document.activeElement)) setOpen(false);
      }}
      onFocus={() => setOpen(true)}
      onBlur={(e) => {
        if (!isHeld() && !e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <button
        type="button"
        data-testid="sidebar-rail"
        aria-label="Abrir menu lateral"
        aria-expanded={open}
        onClick={() => setOpen(true)}
        className="absolute inset-0 px-3 py-4 text-left bg-sidebar text-sidebar-foreground border-r border-sidebar-border overflow-hidden"
      >
        {rail}
      </button>
      <motion.div
        inert={!shown}
        initial={false}
        animate={{ x: shown ? "0%" : "-100%", opacity: shown ? 1 : 0 }}
        transition={{ duration: 0.2, ease: "easeOut" }}
        className={cn(
          "absolute inset-y-0 left-0 w-[260px] px-3 py-4 flex flex-col bg-sidebar text-sidebar-foreground border-r border-sidebar-border",
          className
        )}
      >
        {children}
      </motion.div>
    </div>
  );
};

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])';

export const MobileSidebar = ({
  className,
  children,
  bar,
}: {
  className?: string;
  children: React.ReactNode;
  bar?: React.ReactNode;
}) => {
  const { open, setOpen } = useSidebar();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);

  // Focus into the drawer on open, back to the trigger on close; lock body scroll.
  useEffect(() => {
    if (open) {
      wasOpen.current = true;
      const prev = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      closeRef.current?.focus();
      return () => {
        document.body.style.overflow = prev;
      };
    }
    if (wasOpen.current) {
      wasOpen.current = false;
      triggerRef.current?.focus();
    }
    return undefined;
  }, [open]);

  // Escape closes anywhere while open, unless a nested menu already handled it.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, setOpen]);

  // Simple focus trap for Tab / Shift+Tab inside the drawer.
  function trapTab(e: React.KeyboardEvent<HTMLDivElement>) {
    const drawer = drawerRef.current;
    if (e.key !== "Tab" || !drawer || !drawer.contains(e.target as Node)) return;
    const items = Array.from(drawer.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
      (el) => el.offsetParent !== null
    );
    if (!items.length) return;
    const first = items[0]!;
    const last = items[items.length - 1]!;
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  return (
    <div className="flex md:hidden h-14 shrink-0 items-center justify-between gap-2 px-4 bg-sidebar text-sidebar-foreground border-b border-sidebar-border">
      <div className="min-w-0 flex-1">{bar}</div>
      <button
        ref={triggerRef}
        type="button"
        aria-label="Abrir menu"
        aria-expanded={open}
        onClick={() => setOpen(true)}
        className="w-11 h-11 -mr-2 rounded-md flex items-center justify-center hover:bg-sidebar-accent"
      >
        <IconMenu2 className="w-5 h-5" />
      </button>
      <AnimatePresence>
        {open && (
          <>
            <motion.div
              aria-hidden="true"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              onClick={() => setOpen(false)}
              className="fixed inset-0 z-40 bg-black/40"
            />
            <motion.div
              ref={drawerRef}
              role="dialog"
              aria-modal="true"
              aria-label="Menu"
              initial={{ x: "-100%", opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: "-100%", opacity: 0 }}
              transition={{ duration: 0.3, ease: "easeInOut" }}
              onKeyDown={trapTab}
              className={cn(
                "fixed inset-y-0 left-0 z-40 h-[100dvh] w-[85%] max-w-sm bg-sidebar text-sidebar-foreground border-r border-sidebar-border px-4 py-4 flex flex-col overflow-y-auto",
                className
              )}
            >
              <button
                ref={closeRef}
                type="button"
                aria-label="Fechar menu"
                onClick={() => setOpen(false)}
                className="absolute right-3 top-3 z-10 w-11 h-11 rounded-md flex items-center justify-center hover:bg-sidebar-accent"
              >
                <IconX className="w-5 h-5" />
              </button>
              {children}
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
};

export const SidebarLink = ({
  link,
  className,
  active,
  onClick,
}: {
  link: Links;
  className?: string;
  active?: boolean;
  onClick?: () => void;
}) => {
  const { open, setOpen, animate } = useSidebar();
  return (
    <Link
      href={link.href}
      aria-current={active ? "page" : undefined}
      onClick={() => {
        onClick?.();
        setOpen(false);
      }}
      className={cn(
        "flex items-center justify-start gap-3 group/sidebar rounded-md px-2.5 min-h-11 text-sm",
        "hover:bg-sidebar-accent",
        active && "bg-sidebar-accent font-semibold",
        className
      )}
    >
      <span className="shrink-0 flex items-center">{link.icon}</span>
      <motion.span
        animate={{ opacity: animate ? (open ? 1 : 0) : 1 }}
        className="whitespace-pre inline-block group-hover/sidebar:translate-x-1 transition-transform duration-150"
      >
        {link.label}
      </motion.span>
    </Link>
  );
};
