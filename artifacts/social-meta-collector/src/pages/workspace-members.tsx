import React, { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Copy, Trash2 } from "lucide-react";
import {
  getListWorkspaceInvitesQueryKey,
  getListWorkspaceMembersQueryKey,
  useCreateWorkspaceInvite,
  useListWorkspaceInvites,
  useListWorkspaceMembers,
  useRemoveWorkspaceMember,
  useRevokeWorkspaceInvite,
  useUpdateWorkspaceMemberRole,
  type InviteRole,
  type WorkspaceRole,
} from "@workspace/api-client-react";
import { useWorkspace } from "@/context/workspace";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ROLE_LABEL } from "@/components/workspace-switcher";

function errorCode(err: unknown): string | undefined {
  return (err as { data?: { error?: string } } | null)?.data?.error;
}

export default function WorkspaceMembersPage() {
  const { active, can } = useWorkspace();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const id = active?.id ?? "";
  const isOwner = can("owner");

  const members = useListWorkspaceMembers(id, { query: { enabled: !!id && isOwner } as never });
  const invites = useListWorkspaceInvites(id, { query: { enabled: !!id && isOwner } as never });
  const [inviteRole, setInviteRole] = useState<InviteRole>("viewer");
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);

  const refreshMembers = () => queryClient.invalidateQueries({ queryKey: getListWorkspaceMembersQueryKey(id) });
  const refreshInvites = () => queryClient.invalidateQueries({ queryKey: getListWorkspaceInvitesQueryKey(id) });

  function onError(err: unknown) {
    if (errorCode(err) === "last_owner") {
      toast({ title: "O workspace precisa de pelo menos um dono.", variant: "destructive" });
    } else {
      toast({ title: "Não foi possível concluir a ação.", variant: "destructive" });
    }
  }

  const updateRole = useUpdateWorkspaceMemberRole({
    mutation: { onSuccess: refreshMembers, onError },
  });
  const removeMember = useRemoveWorkspaceMember({
    mutation: { onSuccess: refreshMembers, onError },
  });
  const createInvite = useCreateWorkspaceInvite({
    mutation: {
      onSuccess: (data) => {
        setInviteUrl(data.url);
        void refreshInvites();
      },
      onError,
    },
  });
  const revokeInvite = useRevokeWorkspaceInvite({
    mutation: { onSuccess: refreshInvites, onError },
  });

  if (!isOwner) {
    return <p className="text-muted-foreground">Apenas donos podem gerenciar membros.</p>;
  }

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      toast({ title: "Link copiado." });
    } catch {
      toast({ title: "Não foi possível copiar o link.", variant: "destructive" });
    }
  }

  return (
    <div className="space-y-10 max-w-4xl">
      <section>
        <h2 className="sr-only">Membros</h2>
        <Table>
          <TableHeader className="max-sm:sr-only">
            <TableRow>
              <TableHead>Nome</TableHead>
              <TableHead>E-mail</TableHead>
              <TableHead>Papel</TableHead>
              <TableHead className="w-12" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {members.data?.members.map((m) => (
              <TableRow key={m.userId} className="max-sm:grid max-sm:grid-cols-[1fr_auto] max-sm:items-center max-sm:gap-x-2">
                <TableCell className="max-sm:col-span-2 max-sm:pb-0 max-sm:font-medium">{m.nome}</TableCell>
                <TableCell className="max-sm:col-span-2 max-sm:pt-0 max-sm:pb-1 max-sm:text-muted-foreground max-sm:break-all">{m.email}</TableCell>
                <TableCell className="max-sm:pr-0">
                  <Select
                    value={m.role}
                    onValueChange={(role) =>
                      updateRole.mutate({ id, userId: m.userId, data: { role: role as WorkspaceRole } })
                    }
                  >
                    <SelectTrigger className="w-32" aria-label={`Papel de ${m.nome}`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(["owner", "editor", "viewer"] as WorkspaceRole[]).map((r) => (
                        <SelectItem key={r} value={r}>
                          {ROLE_LABEL[r]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </TableCell>
                <TableCell className="max-sm:pl-0">
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Remover ${m.nome}`}
                    onClick={() => removeMember.mutate({ id, userId: m.userId })}
                  >
                    <Trash2 className="w-4 h-4" />
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </section>

      <section>
        <h2 className="text-lg font-medium mb-4">Convites</h2>
        <div className="flex items-center gap-3 mb-4">
          <Select value={inviteRole} onValueChange={(v) => setInviteRole(v as InviteRole)}>
            <SelectTrigger className="w-32" aria-label="Papel do convite">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="editor">{ROLE_LABEL.editor}</SelectItem>
              <SelectItem value="viewer">{ROLE_LABEL.viewer}</SelectItem>
            </SelectContent>
          </Select>
          <Button onClick={() => createInvite.mutate({ id, data: { role: inviteRole } })} disabled={createInvite.isPending}>
            Gerar link de convite
          </Button>
        </div>
        {inviteUrl && (
          <div className="flex items-center gap-2 mb-6">
            <Input readOnly value={inviteUrl} onFocus={(e) => e.currentTarget.select()} aria-label="Link de convite" />
            <Button variant="outline" size="icon" aria-label="Copiar link" onClick={() => void copy(inviteUrl)}>
              <Copy className="w-4 h-4" />
            </Button>
          </div>
        )}
        <h3 className="text-sm font-medium text-muted-foreground mb-2">Convites ativos</h3>
        {invites.data?.invites.length ? (
          <ul className="divide-y border rounded-md">
            {invites.data.invites.map((inv) => (
              <li key={inv.id} className="flex items-center justify-between px-3 py-2 text-sm">
                <span>
                  {ROLE_LABEL[inv.role]} · expira em {new Date(inv.expiresAt).toLocaleDateString("pt-BR")}
                </span>
                <Button variant="ghost" size="sm" onClick={() => revokeInvite.mutate({ id, inviteId: inv.id })}>
                  Revogar
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Nenhum convite ativo.</p>
        )}
      </section>
    </div>
  );
}
