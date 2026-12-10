import React, { useRef, useState } from "react";
import { Check, ChevronsUpDown, Plus, Users } from "lucide-react";
import { Link } from "wouter";
import { createWorkspace } from "@workspace/api-client-react";
import { useWorkspace } from "@/context/workspace";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useSidebarHold } from "@/components/ui/sidebar";

export const ROLE_LABEL = { owner: "Dono", editor: "Editor", viewer: "Leitor" } as const;

export function WorkspaceSwitcher() {
  const { workspaces, active, setActive, refresh, can } = useWorkspace();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  // The menu and the dialog are portaled to <body>: hold the desktop sidebar panel open while
  // they are up, and release it only once focus is back (onCloseAutoFocus), so the panel never
  // collapses under the menu nor leaves focus on <body>.
  const hold = useSidebarHold();

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    setSaving(true);
    try {
      const { workspace } = await createWorkspace({ name: trimmed });
      await refresh();
      setActive(workspace.id);
      setOpen(false);
      setName("");
    } catch {
      toast({ title: "Não foi possível criar o workspace.", variant: "destructive" });
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <DropdownMenu onOpenChange={(o) => o && hold(true)}>
        <DropdownMenuTrigger asChild>
          <button
            ref={triggerRef}
            data-testid="workspace-switcher"
            className="w-full flex items-center justify-between gap-2 rounded-md border border-sidebar-border px-3 py-2 text-left text-[13px] hover:bg-sidebar-foreground/8"
          >
            <span className="min-w-0">
              <span className="block truncate font-medium">{active?.name ?? "Workspace"}</span>
              {active && (
                <span className="block text-[11px] text-sidebar-foreground/70">{ROLE_LABEL[active.role]}</span>
              )}
            </span>
            <ChevronsUpDown className="w-4 h-4 flex-shrink-0 opacity-70" strokeWidth={1.5} />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-64" onCloseAutoFocus={() => hold(false)}>
          <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
          {workspaces.map((w) => (
            <DropdownMenuItem key={w.id} onSelect={() => w.id !== active?.id && setActive(w.id)}>
              <span className="flex-1 truncate">{w.name}</span>
              <span className="text-[11px] text-muted-foreground ml-2">{ROLE_LABEL[w.role]}</span>
              {w.id === active?.id && <Check className="w-4 h-4 ml-2" />}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          {can("owner") && (
            <DropdownMenuItem asChild>
              <Link href="/workspace/membros">
                <span className="flex items-center gap-2 w-full cursor-pointer">
                  <Users className="w-4 h-4" /> Membros e convites
                </span>
              </Link>
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            onSelect={() => {
              hold(true, "dialog");
              setOpen(true);
            }}
          >
            <Plus className="w-4 h-4 mr-2" /> Criar workspace
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          onCloseAutoFocus={(e) => {
            // The menu item that opened the dialog is gone: return focus to the switcher.
            e.preventDefault();
            triggerRef.current?.focus();
            hold(false, "dialog");
          }}
        >
          <form onSubmit={handleCreate}>
            <DialogHeader>
              <DialogTitle>Criar workspace</DialogTitle>
            </DialogHeader>
            <div className="py-4">
              <Input
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Nome do workspace"
                maxLength={80}
                aria-label="Nome do workspace"
              />
            </div>
            <DialogFooter>
              <Button type="submit" disabled={saving || !name.trim()}>
                Criar
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
