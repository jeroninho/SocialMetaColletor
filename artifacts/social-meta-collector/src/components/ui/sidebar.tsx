"use client";
import { cn } from "@/lib/utils";
import React, { useState, createContext, useContext } from "react";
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

  return (
    <SidebarContext.Provider value={{ open, setOpen, animate: animate }}>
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
  ...props
}: React.ComponentProps<typeof motion.div> & { bar?: React.ReactNode }) => {
  return (
    <>
      <DesktopSidebar {...props} />
      <MobileSidebar bar={bar}>{props.children as React.ReactNode}</MobileSidebar>
    </>
  );
};

export const DesktopSidebar = ({
  className,
  children,
  ...props
}: React.ComponentProps<typeof motion.div>) => {
  const { open, setOpen, animate } = useSidebar();
  return (
    <>
      <motion.div
        className={cn(
          "sticky top-0 h-[100dvh] px-3 py-4 hidden md:flex md:flex-col bg-sidebar text-sidebar-foreground border-r border-sidebar-border overflow-hidden w-[260px] shrink-0",
          className
        )}
        animate={{
          width: animate ? (open ? "260px" : "64px") : "260px",
        }}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onFocus={() => setOpen(true)}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(false);
        }}
        {...props}
      >
        {children}
      </motion.div>
    </>
  );
};

export const MobileSidebar = ({
  className,
  children,
  bar,
}: React.ComponentProps<"div"> & { bar?: React.ReactNode }) => {
  const { open, setOpen } = useSidebar();
  return (
    <div className="flex md:hidden h-14 shrink-0 items-center justify-between gap-2 px-4 bg-sidebar text-sidebar-foreground border-b border-sidebar-border">
      <div className="min-w-0 flex-1">{bar}</div>
      <button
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
            <motion.button
              type="button"
              aria-label="Fechar menu"
              tabIndex={-1}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              onClick={() => setOpen(false)}
              className="fixed inset-0 z-40 bg-black/40"
            />
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-label="Menu"
              initial={{ x: "-100%", opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: "-100%", opacity: 0 }}
              transition={{ duration: 0.3, ease: "easeInOut" }}
              onKeyDown={(e) => {
                if (e.key === "Escape" && !document.querySelector('[role="menu"]')) setOpen(false);
              }}
              className={cn(
                "fixed inset-y-0 left-0 z-40 h-[100dvh] w-[85%] max-w-sm bg-sidebar text-sidebar-foreground border-r border-sidebar-border px-4 py-4 flex flex-col overflow-y-auto",
                className
              )}
            >
              <button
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
