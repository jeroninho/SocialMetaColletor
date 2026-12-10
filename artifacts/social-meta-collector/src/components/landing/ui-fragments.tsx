/**
 * Trechos da interface do SocialMetaCollector montados em HTML para a landing.
 * Cada raiz leva `data-ui`: dentro dela valem as convenções do produto
 * (raios pequenos, bordas de 1px, texto de interface). Todos os nomes e
 * números são ilustrativos, nunca métricas de clientes reais.
 */
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

function Frame({
  children,
  className,
  label,
}: {
  children: ReactNode;
  className?: string;
  label: string;
}) {
  return (
    <div
      data-ui
      role="img"
      aria-label={label}
      className={cn(
        "rounded-[10px] border border-[#e2e2e2] bg-white text-[#111] text-[14px] leading-[1.35] select-none",
        className,
      )}
    >
      {children}
    </div>
  );
}

const WORKSPACES = [
  { name: "Padaria Estrela", role: "Dono", active: true },
  { name: "Studio Lume", role: "Editor", active: false },
  { name: "Pessoal de Ana", role: "Dono", active: false },
];

export function UiWorkspaceSwitcher({ className }: { className?: string }) {
  return (
    <Frame
      className={cn("w-[280px] p-2", className)}
      label="Ilustração do seletor de workspace, com três workspaces de exemplo"
    >
      <div className="flex items-center gap-2.5 rounded-[7px] bg-[#f4f4f4] px-2.5 py-2">
        <span className="grid size-7 place-items-center rounded-[6px] bg-[#111] text-[13px] font-semibold text-white">
          P
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">Padaria Estrela</span>
          <span className="block text-[12px] text-[#6b6b6b]">Dono</span>
        </span>
        <svg aria-hidden viewBox="0 0 16 16" className="size-4 text-[#6b6b6b]">
          <path d="M4 6l4-3 4 3M4 10l4 3 4-3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </div>
      <ul className="mt-1.5">
        {WORKSPACES.map((w) => (
          <li
            key={w.name}
            className={cn(
              "flex items-center justify-between rounded-[7px] px-2.5 py-1.5",
              w.active && "bg-[#eef2fd]",
            )}
          >
            <span className={cn(w.active && "font-semibold")}>{w.name}</span>
            <span className="text-[12px] text-[#6b6b6b]">{w.role}</span>
          </li>
        ))}
      </ul>
    </Frame>
  );
}

const COMPARATOR = [
  { label: "Views", value: "48.210" },
  { label: "Curtidas", value: "3.904" },
  { label: "Shares", value: null },
  { label: "Eng. Rate", value: "4,2%" },
];

export function UiComparatorRow({ className }: { className?: string }) {
  return (
    <Frame
      className={cn("w-[340px] px-4 py-3", className)}
      label="Ilustração de uma linha do comparador, com números de exemplo"
    >
      <div className="flex items-center justify-between">
        <span className="font-semibold">Campanha de inverno</span>
        <span className="text-[12px] text-[#6b6b6b]">YouTube · 30 dias</span>
      </div>
      <dl className="mt-2.5 grid grid-cols-4 gap-2">
        {COMPARATOR.map((m) => (
          <div key={m.label}>
            <dt className="text-[12px] text-[#6b6b6b]">{m.label}</dt>
            <dd className="mt-0.5 font-semibold">{m.value ?? "—"}</dd>
          </div>
        ))}
      </dl>
    </Frame>
  );
}

export function UiMetricCard({
  label,
  value,
  className,
}: {
  label: string;
  value: string | null;
  className?: string;
}) {
  return (
    <Frame
      className={cn("w-[220px] px-4 py-3.5", className)}
      label={`Ilustração de um card de métrica: ${label}, ${value ?? "não informado"}`}
    >
      <span className="block text-[12px] text-[#6b6b6b]">{label}</span>
      <span className="mt-1 block text-[30px] font-bold leading-none tracking-[-0.02em]">
        {value ?? "—"}
      </span>
      <span className="mt-2 block text-[12px] text-[#6b6b6b]">
        {value === null ? "A rede não informa este dado" : "Últimos 30 dias"}
      </span>
    </Frame>
  );
}

const MEMBERS = [
  { name: "Ana Ribeiro", email: "ana@exemplo.com", role: "Dono" },
  { name: "Caio Mendes", email: "caio@exemplo.com", role: "Editor" },
  { name: "Lia Santos", email: "lia@exemplo.com", role: "Leitor" },
];

export function UiMembersList({ className }: { className?: string }) {
  return (
    <Frame
      className={cn("w-[320px] p-2", className)}
      label="Ilustração da lista de membros de um workspace, com papéis"
    >
      <ul>
        {MEMBERS.map((m) => (
          <li key={m.email} className="flex items-center gap-2.5 rounded-[7px] px-2 py-2">
            <span className="grid size-7 place-items-center rounded-full bg-[#f4f4f4] text-[12px] font-semibold">
              {m.name[0]}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold">{m.name}</span>
              <span className="block truncate text-[12px] text-[#6b6b6b]">{m.email}</span>
            </span>
            <span className="rounded-[6px] border border-[#e2e2e2] px-2 py-0.5 text-[12px]">{m.role}</span>
          </li>
        ))}
      </ul>
    </Frame>
  );
}
