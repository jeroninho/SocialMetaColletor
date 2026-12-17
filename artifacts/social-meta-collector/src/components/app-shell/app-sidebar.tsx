import React, { useState } from "react";
import { Link, useLocation } from "wouter";
import { MotionConfig } from "motion/react";
import {
  LayoutDashboard,
  Settings,
  Youtube,
  Instagram,
  Facebook,
  Link2,
  TrendingUp,
  LogOut,
  BookOpen,
  Play,
  Map,
  BookA,
  Music,
  Twitter,
  GitCompare,
  Bell,
  Clock,
  Users,
} from "lucide-react";
import { Sidebar, SidebarBody, SidebarLink, useSidebar } from "@/components/ui/sidebar";
import { useAuth } from "@/context/auth";
import { useWorkspace } from "@/context/workspace";
import { WorkspaceSwitcher } from "@/components/workspace-switcher";

const icon = "w-5 h-5 flex-shrink-0";

const navMain = [
  { href: "/dashboard", icon: LayoutDashboard, label: "Dashboard" },
  { href: "/youtube", icon: Youtube, label: "YouTube" },
  { href: "/instagram", icon: Instagram, label: "Instagram" },
  { href: "/facebook", icon: Facebook, label: "Facebook" },
  { href: "/tiktok", icon: Music, label: "TikTok" },
  { href: "/twitter", icon: Twitter, label: "X / Twitter" },
  { href: "/reports", icon: TrendingUp, label: "Relatórios" },
  { href: "/comparator", icon: GitCompare, label: "Comparador" },
  { href: "/alerts", icon: Bell, label: "Alertas" },
  { href: "/scheduler", icon: Clock, label: "Agendamento" },
  { href: "/fetch", icon: Link2, label: "Buscar Metadados" },
];

const navLearn = [
  { href: "/articles", icon: BookOpen, label: "Artigos" },
  { href: "/videos", icon: Play, label: "Vídeos" },
  { href: "/guide", icon: Map, label: "Guia" },
  { href: "/glossary", icon: BookA, label: "Glossário" },
];

function Brand() {
  return (
    <Link href="/dashboard">
      <span className="flex items-center gap-2.5 cursor-pointer select-none">
        <span className="w-6 h-6 rounded-sm bg-foreground flex items-center justify-center flex-shrink-0">
          <span className="block w-2 h-2 bg-background rounded-[1px]" />
        </span>
        <span className="text-[15px] font-semibold tracking-tight whitespace-pre">SocialMetaCollector</span>
      </span>
    </Link>
  );
}

function Rail() {
  const { can } = useWorkspace();
  const [location] = useLocation();
  const items = [
    ...navMain,
    ...navLearn,
    { href: "/connections", icon: Settings },
    ...(can("owner") ? [{ href: "/workspace/membros", icon: Users }] : []),
  ];
  return (
    // Rendered inside the rail <button>: phrasing content only, so spans, not divs.
    <span className="flex flex-col gap-0.5">
      <span className="h-10 flex items-center px-1.5 mb-3">
        <span className="w-6 h-6 rounded-sm bg-foreground flex items-center justify-center">
          <span className="block w-2 h-2 bg-background rounded-[1px]" />
        </span>
      </span>
      {items.map((n) => (
        <span
          key={n.href}
          aria-hidden="true"
          className={`min-h-11 px-2.5 rounded-md flex items-center ${
            location === n.href || location.startsWith(n.href + "/") ? "bg-sidebar-accent" : ""
          }`}
        >
          <n.icon className={icon} strokeWidth={1.5} />
        </span>
      ))}
    </span>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  const { open } = useSidebar();
  return (
    <p
      className="text-[10px] font-medium uppercase tracking-[0.14em] text-sidebar-foreground/60 mt-5 mb-1 px-2.5 h-4 whitespace-nowrap overflow-hidden"
      style={{ opacity: open ? 1 : 0 }}
      aria-hidden={!open}
    >
      {children}
    </p>
  );
}

function SidebarContent() {
  const [location, navigate] = useLocation();
  const { user, logout } = useAuth();
  const { can } = useWorkspace();
  const { open } = useSidebar();

  const isActive = (href: string) => location === href || location.startsWith(href + "/");
  const toLink = (n: (typeof navMain)[number]) => (
    <SidebarLink
      key={n.href}
      link={{ href: n.href, label: n.label, icon: <n.icon className={icon} strokeWidth={1.5} /> }}
      active={isActive(n.href)}
    />
  );

  function handleLogout() {
    logout();
    navigate("/login");
  }

  return (
    <div className="flex flex-col flex-1 min-h-0">
      <div className="h-10 flex items-center px-1 flex-shrink-0">
        <Brand />
      </div>

      <div className="pt-3 min-h-[3.75rem]">
        <WorkspaceSwitcher />
      </div>

      <nav className="flex-1 overflow-y-auto overflow-x-hidden pb-4" aria-label="Principal">
        <SectionLabel>Navegação</SectionLabel>
        <div className="space-y-0.5">{navMain.map(toLink)}</div>

        <SectionLabel>Aprender</SectionLabel>
        <div className="space-y-0.5">{navLearn.map(toLink)}</div>

        <SectionLabel>Configurações</SectionLabel>
        <div className="space-y-0.5">
          <SidebarLink
            link={{ href: "/connections", label: "Conexões", icon: <Settings className={icon} strokeWidth={1.5} /> }}
            active={location === "/connections"}
          />
          {can("owner") && (
            <SidebarLink
              link={{ href: "/workspace/membros", label: "Membros", icon: <Users className={icon} strokeWidth={1.5} /> }}
              active={location === "/workspace/membros"}
            />
          )}
        </div>
      </nav>

      <div className="flex-shrink-0 border-t border-sidebar-border pt-3 flex items-center gap-2.5 overflow-hidden">
        <div className="w-8 h-8 rounded-full bg-foreground text-background flex items-center justify-center flex-shrink-0 text-[12px] font-medium uppercase">
          {user?.nome.charAt(0) ?? ""}
        </div>
        <div className="min-w-0 flex-1" style={{ opacity: open ? 1 : 0 }} aria-hidden={!open}>
          <p className="text-[13px] font-medium truncate">{user?.nome}</p>
          <p className="text-[11px] truncate text-sidebar-foreground/70">{user?.email}</p>
        </div>
        <button
          type="button"
          onClick={handleLogout}
          title="Sair"
          aria-label="Sair"
          className="w-11 h-11 rounded-md flex items-center justify-center flex-shrink-0 hover:bg-sidebar-accent text-sidebar-foreground/80 hover:text-sidebar-foreground"
        >
          <LogOut className="w-4 h-4" strokeWidth={1.5} />
        </button>
      </div>
    </div>
  );
}

export function AppSidebar({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-[100dvh] flex flex-col md:flex-row w-full bg-background">
        <Sidebar open={open} setOpen={setOpen}>
          <SidebarBody bar={<Brand />} rail={<Rail />}>
            <SidebarContent />
          </SidebarBody>
        </Sidebar>
        <div className="flex-1 flex flex-col min-w-0">{children}</div>
      </div>
    </MotionConfig>
  );
}
