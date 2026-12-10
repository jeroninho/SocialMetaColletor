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

const NETWORKS = [
  { name: "YouTube", color: "#ff0000", connected: true, detail: "Sincronizado há 12 min" },
  { name: "Instagram", color: "#e1306c", connected: true, detail: "Sincronizado há 12 min" },
  { name: "Facebook", color: "#1877f2", connected: false, detail: "Não conectado" },
  { name: "TikTok", color: "#111111", connected: true, detail: "Sincronizado há 1 h" },
  { name: "X", color: "#111111", connected: false, detail: "Não conectado" },
];

/** As cinco redes de um workspace, com os estados "Conectar …" da plataforma. */
export function UiNetworksPanel({ className }: { className?: string }) {
  return (
    <Frame
      className={cn("w-[360px] p-2", className)}
      label="Ilustração das redes de um workspace: três conectadas e duas com o botão Conectar"
    >
      <div className="flex items-center justify-between px-2.5 pb-2 pt-1.5">
        <span className="font-semibold">Redes de Padaria Estrela</span>
        <span className="text-[12px] text-[#6b6b6b]">3 de 5</span>
      </div>
      <ul>
        {NETWORKS.map((n) => (
          <li key={n.name} className="flex items-center gap-2.5 rounded-[7px] px-2.5 py-2">
            <span aria-hidden className="size-2.5 rounded-full" style={{ background: n.color }} />
            <span className="min-w-0 flex-1">
              <span className="block font-semibold">{n.name}</span>
              <span className="block text-[12px] text-[#6b6b6b]">{n.detail}</span>
            </span>
            {n.connected ? (
              <span className="text-[12px] text-[#6b6b6b]">Conectado</span>
            ) : (
              <span className="rounded-[6px] bg-[#111] px-2.5 py-1 text-[12px] font-semibold text-white">
                Conectar {n.name}
              </span>
            )}
          </li>
        ))}
      </ul>
    </Frame>
  );
}

/** O convite por link, com o papel escolhido pelo dono. */
export function UiInviteForm({ className }: { className?: string }) {
  return (
    <Frame
      className={cn("w-[340px] p-3.5", className)}
      label="Ilustração do convite de um novo membro: o dono escolhe o papel Editor e gera um link"
    >
      <span className="block font-semibold">Convidar para Padaria Estrela</span>
      <span className="mt-2.5 block text-[12px] text-[#6b6b6b]">Papel do convite</span>
      <span className="mt-1 grid grid-cols-2 gap-1 rounded-[8px] bg-[#f4f4f4] p-1 text-center text-[13px]">
        <span className="rounded-[6px] border border-[#e2e2e2] bg-white px-2 py-1.5 font-semibold">Editor</span>
        <span className="rounded-[6px] px-2 py-1.5 text-[#6b6b6b]">Leitor</span>
      </span>
      <span className="mt-2.5 flex items-center gap-1.5">
        <span className="min-w-0 flex-1 truncate rounded-[7px] border border-[#e2e2e2] px-2.5 py-1.5 text-[13px]">
          https://…/convite/k7q2m9a4
        </span>
        <span className="rounded-[7px] bg-[#1a4be0] px-3 py-1.5 text-[13px] font-semibold text-white">Copiar</span>
      </span>
      <span className="mt-2.5 block text-[12px] text-[#6b6b6b]">O link vale por 7 dias</span>
    </Frame>
  );
}

const COMPARE_COLUMNS = ["Views", "Curtidas", "Comentários", "Shares", "Eng. Rate"] as const;
const COMPARE_ROWS: Array<{ network: string; color: string; values: Array<string | null> }> = [
  { network: "YouTube", color: "#ff0000", values: ["48.210", "3.904", "412", null, "4,2%"] },
  { network: "Instagram", color: "#e1306c", values: ["31.877", "4.120", "538", "296", "6,1%"] },
  { network: "TikTok", color: "#111111", values: ["92.540", "8.731", "640", "1.208", "7,4%"] },
  { network: "Facebook", color: "#1877f2", values: ["12.066", "702", "88", "54", null] },
];

/** O comparador inteiro: as redes lado a lado no mesmo período. */
export function UiComparatorTable({ className }: { className?: string }) {
  return (
    <Frame
      className={cn("w-[720px] px-4 py-3.5", className)}
      label="Ilustração do comparador com quatro redes lado a lado e números de exemplo; células sem dado mostram um traço"
    >
      <div className="flex items-center justify-between">
        <span className="font-semibold">Comparador de campanhas</span>
        <span className="flex gap-1.5 text-[12px]">
          <span className="rounded-[6px] border border-[#e2e2e2] px-2 py-0.5">1 a 30 de nov.</span>
          <span className="rounded-[6px] bg-[#111] px-2 py-0.5 font-semibold text-white">Comparar</span>
        </span>
      </div>
      <table className="mt-3 w-full border-collapse text-left">
        <thead>
          <tr className="text-[12px] text-[#6b6b6b]">
            <th className="pb-1.5 font-normal">Rede</th>
            {COMPARE_COLUMNS.map((c) => (
              <th key={c} className="pb-1.5 text-right font-normal">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {COMPARE_ROWS.map((r, i) => (
            <tr key={r.network} className={cn("border-t border-[#ececec]", i === 2 && "bg-[#eef2fd]") /* taste-skill-ignore: linha de tabela real, dentro de data-ui */}>
              <td className="py-2 pl-0.5">
                <span className="flex items-center gap-2 font-semibold">
                  <span aria-hidden className="size-2.5 rounded-full" style={{ background: r.color }} />
                  {r.network}
                </span>
              </td>
              {r.values.map((v, j) => (
                <td key={COMPARE_COLUMNS[j]} className="py-2 text-right font-semibold">
                  {v ?? "—"}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </Frame>
  );
}

/** Uma regra de alerta como a tela de Alertas a mostra. */
export function UiAlertRule({ className }: { className?: string }) {
  return (
    <Frame
      className={cn("w-[340px] p-3.5", className)}
      label="Ilustração de uma regra de alerta: taxa de engajamento do Instagram abaixo de 3%, avisada por e-mail"
    >
      <span className="flex items-center justify-between">
        <span className="font-semibold">Engajamento em queda</span>
        <span className="flex h-5 w-9 items-center rounded-full bg-[#1a4be0] p-0.5">
          <span className="ml-auto size-4 rounded-full bg-white" />
        </span>
      </span>
      <span className="mt-2.5 flex flex-wrap gap-1.5 text-[13px]">
        <span className="rounded-[6px] bg-[#f4f4f4] px-2 py-1">Instagram</span>
        <span className="rounded-[6px] bg-[#f4f4f4] px-2 py-1">Taxa de Engajamento</span>
        <span className="rounded-[6px] bg-[#f4f4f4] px-2 py-1">Abaixo de 3%</span>
      </span>
      <span className="mt-2.5 block text-[12px] text-[#6b6b6b]">Avisar por e-mail · ana@exemplo.com</span>
    </Frame>
  );
}

const SCHEDULES = [
  { networks: "YouTube, Instagram", every: "A cada 6 horas", last: "há 2 h" },
  { networks: "TikTok", every: "A cada 1 hora", last: "há 14 min" },
];

/** Os agendamentos de sincronização ativos. */
export function UiSchedules({ className }: { className?: string }) {
  return (
    <Frame
      className={cn("w-[340px] p-2", className)}
      label="Ilustração de dois agendamentos de sincronização ativos"
    >
      <span className="block px-2 pb-1.5 pt-1.5 font-semibold">Agendamentos ativos</span>
      <ul>
        {SCHEDULES.map((s) => (
          <li key={s.networks} className="flex items-center justify-between rounded-[7px] px-2 py-2">
            <span>
              <span className="block font-semibold">{s.networks}</span>
              <span className="block text-[12px] text-[#6b6b6b]">Última execução {s.last}</span>
            </span>
            <span className="rounded-[6px] border border-[#e2e2e2] px-2 py-0.5 text-[12px]">{s.every}</span>
          </li>
        ))}
      </ul>
    </Frame>
  );
}
