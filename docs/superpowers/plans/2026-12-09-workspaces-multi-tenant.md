# Workspaces compartilhados — plano de implementação

> **Para agentes:** sub-skill OBRIGATÓRIA: use superpowers:subagent-driven-development (recomendado) ou superpowers:executing-plans para executar este plano tarefa a tarefa. Os passos usam checkbox (`- [ ]`).

**Objetivo:** cada workspace (cliente/marca) tem as próprias contas conectadas, métricas, alertas e agendamentos, com membros nos papéis dono, editor e leitor, convites por link e nenhum dado falso.

**Arquitetura:** o banco recebe `workspaces`, `workspace_members` e `workspace_invites`, e as tabelas de dados ganham `workspace_id`. O backend resolve o workspace ativo pelo cabeçalho `X-Workspace-Id` num middleware que confere o vínculo e o papel. Toda consulta e toda chave de cache levam o workspace. O front guarda o workspace ativo e injeta o cabeçalho no cliente gerado.

**Stack:** pnpm monorepo, Express 5 + TypeScript, Drizzle ORM + drizzle-kit, Postgres (Supabase), Vitest + Supertest, React + Vite + wouter + TanStack Query, cliente gerado pelo orval.

**Spec:** [docs/superpowers/specs/2026-12-09-workspaces-multi-tenant-design.md](../specs/2026-12-09-workspaces-multi-tenant-design.md). Leia junto com este plano.

**Branch:** `feat/workspaces`, criada a partir de `fix/test-suite`.

## Restrições globais

- Papéis: `owner` > `editor` > `viewer`. Convite só cria `editor` ou `viewer`.
- Cabeçalho do workspace ativo: `X-Workspace-Id`. No front, a chave do `localStorage` é `smc_workspace`.
- Códigos de erro (corpo `{ error, message? }`):
  - 401 `unauthorized`;
  - 400 `workspace_required`;
  - 404 `workspace_not_found` (também quando o usuário não é membro);
  - 403 `forbidden` (papel insuficiente);
  - 409 `last_owner`;
  - 404 `not_connected` (plataforma sem token no workspace).
- Convites: o token tem 32 bytes aleatórios em `base64url`, e o banco guarda só o `sha256` hex. Expiram em 7 dias e são de uso único. A URL é `${APP_BASE_URL}/convite/${token}`.
- Toda chave de cache de dados começa com `ws:{workspaceId}:`. As chaves globais (`auth:config:`) não mudam.
- Nunca retornar nem gravar dados inventados. Sem token, a resposta é `not_connected` ou `metrics: null`.
- O papel global `users.role = 'admin'` vale só para `/oauth-credentials`.
- Workspace pessoal: o nome é `Pessoal de {nome}`.
- O Redis continua opcional. Tudo precisa funcionar sem `REDIS_URL`.
- Não fazer commit de `.env`. Ao final de cada tarefa, `pnpm --filter @workspace/api-server run test` precisa estar verde, ou `typecheck`/`build` no caso das tarefas de front.

## Pontos de atenção na revisão

1. **Um usuário de A manda `X-Workspace-Id` de B.** Deve receber 404 `workspace_not_found` em toda rota de dados. O teste está na Tarefa 7, rodando contra o Postgres real.
2. **Cache aquecido por A e lido por B.** B não pode ver nada de A. O teste está na Tarefa 7.
3. **Papel alterado durante o OAuth.** Se o usuário for rebaixado a leitor entre o connect e o callback, o token não é gravado. O teste está na Tarefa 5.
4. **O último dono rebaixa ou remove a si mesmo.** Deve receber 409 `last_owner`. O teste está na Tarefa 3.
5. **Usuário sem nenhum workspace chama `GET /api/workspaces`.** O workspace pessoal é criado e devolvido. O teste está na Tarefa 3.

---

### Tarefa 1: Schema e migrations versionadas

**Arquivos:**
- Criar: `lib/db/src/schema/workspaces.ts`, `lib/db/migrations/` (gerado), `lib/db/scripts/mark-baseline.ts`
- Modificar: `lib/db/src/schema/{index,tokens,metadata,alert-rules,alert-history,sync-schedules,fetch-history}.ts`, `lib/db/drizzle.config.ts` (adicionar `out: "./migrations"`), `lib/db/package.json`
- Testar: `lib/db/tests/schema.test.ts`

**Interfaces produzidas:**
- `workspacesTable`, `workspaceMembersTable`, `workspaceInvitesTable` e os tipos `Workspace`, `WorkspaceMember` e `WorkspaceInvite`.
- `export const WORKSPACE_ROLES = ["owner", "editor", "viewer"] as const; export type WorkspaceRole = typeof WORKSPACE_ROLES[number];`
- Propriedades novas nas tabelas: `workspaceId` em todas as de dados. `createdBy` (coluna `created_by`, que pode ser nula, FK `users.id ON DELETE SET NULL`) **substitui** `userId` em `alert_rules`, `sync_schedules` e `fetch_history`. Em `tokens`, entram `externalAccountId` e `UNIQUE(workspace_id, platform)`. Em `alert_history`, `ruleId` vira FK com cascata.
- Scripts em `lib/db/package.json`:
  - `"generate": "drizzle-kit generate --config ./drizzle.config.ts"`
  - `"migrate": "drizzle-kit migrate --config ./drizzle.config.ts"`
  - `"mark-baseline": "node --env-file-if-exists=../../.env --experimental-strip-types ./scripts/mark-baseline.ts"`

- [ ] **Passo 1: criar a branch e a migration baseline do schema ATUAL, antes de qualquer mudança**

Rode `git checkout -b feat/workspaces`, depois adicione `out: "./migrations"` ao config e rode `pnpm --filter @workspace/db exec drizzle-kit generate --config ./drizzle.config.ts --name baseline`.
Esperado: o arquivo `migrations/0000_baseline.sql` com os `CREATE TABLE` das 8 tabelas atuais.

- [ ] **Passo 2: escrever `scripts/mark-baseline.ts`**

O script serve para bancos já criados por `push`, como o Supabase de dev. Ele só age se a tabela `users` existir e `drizzle.__drizzle_migrations` estiver vazia ou não existir. Nesse caso, cria `drizzle.__drizzle_migrations (id serial primary key, hash text not null, created_at bigint)` e insere a linha da baseline: `hash` é o sha256 do conteúdo de `0000_baseline.sql`, e `created_at` é o `when` da entrada 0 de `migrations/meta/_journal.json`. Em qualquer outro caso, ele não faz nada e informa o motivo. Ele não imprime `DATABASE_URL`.

- [ ] **Passo 3: escrever o teste de schema que falha**

Em `lib/db/tests/schema.test.ts`, adicione:

```ts
it("workspace tables and scoping columns exist", () => {
  expect(getTableConfig(workspaceMembersTable).primaryKeys[0].columns.map(c => c.name)).toEqual(["workspace_id", "user_id"]);
  for (const t of [tokensTable, metadataTable, alertRulesTable, alertHistoryTable, syncSchedulesTable, fetchHistoryTable]) {
    const col = getTableConfig(t).columns.find(c => c.name === "workspace_id");
    expect(col?.notNull).toBe(true);
  }
  expect(getTableConfig(tokensTable).columns.find(c => c.name === "platform")?.isUnique).toBe(false);
  expect(getTableConfig(tokensTable).uniqueConstraints.map(u => u.columns.map(c => c.name))).toContainEqual(["workspace_id", "platform"]);
  expect(getTableConfig(alertRulesTable).columns.some(c => c.name === "user_id")).toBe(false);
});
```

Rode `pnpm --filter @workspace/db run test`. Esperado: FAIL.

- [ ] **Passo 4: implementar o schema** conforme a spec, seção 6.1. Use `ON DELETE CASCADE` para `workspace_id`, `CHECK` de papel em `workspace_members.role` e `workspace_invites.role` (este só aceita `editor` e `viewer`), `token_hash` único, e índices `(user_id)` em members, `(workspace_id, platform, collected_at)` em metadata e `(workspace_id, fetched_at)` em fetch_history.

- [ ] **Passo 5: rodar o teste.** Esperado: PASS.

- [ ] **Passo 6: gerar a migration 0001 como custom e escrever o SQL à mão**

Rode `pnpm --filter @workspace/db exec drizzle-kit generate --custom --name workspaces --config ./drizzle.config.ts`. O comando cria o snapshot do schema novo e um `.sql` vazio. O SQL, em ordem:
1. Criar as 3 tabelas novas, com FKs, CHECKs e índices.
2. Criar um workspace por usuário: `insert into workspaces (id, name, created_by) select gen_random_uuid()::text, 'Pessoal de ' || nome, id from users`. O vínculo de dono vem do `join` por `created_by`.
3. Em cada tabela de dados:
   - adicionar `workspace_id text` nulo;
   - preencher com o workspace pessoal do admin mais antigo, ou, se não houver admin, do usuário mais antigo;
   - `delete` das linhas que continuarem nulas;
   - `set not null`, FK com cascata.
4. `rename column user_id to created_by` nas 3 tabelas, depois `drop not null`, FK com `SET NULL` e `update ... set created_by = null where created_by not in (select id from users)` antes de criar a FK.
5. Em `tokens`: `drop constraint tokens_platform_unique`, `add column external_account_id text`, `add constraint tokens_workspace_platform_unique unique (workspace_id, platform)`.
6. Em `alert_history`: deletar linhas órfãs e criar a FK de `rule_id` com cascata.
7. Trocar os índices.

Nos nomes de constraint e índice, use exatamente os que aparecem no snapshot gerado, para o `push` não ver diferença.

- [ ] **Passo 7: aplicar no banco de dev e conferir que não há diferença**

Rode:
```
pnpm --filter @workspace/db run mark-baseline
pnpm --filter @workspace/db run migrate
pnpm --filter @workspace/db run push
```
Esperado: o `migrate` aplica a 0001 sem erro, e o `push` mostra "No changes detected". Confira também que existe 1 workspace com 1 dono para o usuário existente.

- [ ] **Passo 8: atualizar o README** (instalação, passo 3): bancos novos usam `migrate`, e bancos criados antes por `push` rodam `mark-baseline` uma vez.

- [ ] **Passo 9: commit**

```bash
git add lib/db README.md
git commit -m "feat(db): add workspaces schema and versioned migrations"
```

O backend ainda compila? Não necessariamente. As Tarefas 2 a 6 corrigem os usos de `userId` e `platform` único. Se o typecheck do api-server quebrar aqui, é esperado. Registre no commit e não maquie.

---

### Tarefa 2: Contexto de workspace, papéis e helpers de teste

**Arquivos:**
- Criar: `artifacts/api-server/src/services/membership.ts`, `artifacts/api-server/src/middleware/workspace.ts`, `artifacts/api-server/tests/utils/memberships.ts`, `artifacts/api-server/tests/unit/auth/workspace-middleware.test.ts`
- Modificar:
  - `src/routes/index.ts`: trocar `router.use(adminMiddleware)` por `router.use(workspaceContext)`, montar `oauthCredentialsRouter` **antes** dele (ele já usa `adminMiddleware` por rota) e reservar o ponto de montagem dos routers de workspace e convite da Tarefa 3 antes do `workspaceContext`;
  - `src/middleware/auth.ts`, sem mudar o comportamento;
  - `tests/utils/auth-headers.ts`;
  - `tests/setup/integration-setup.ts`;
  - todos os testes que usam `asAdmin`.

**Interfaces produzidas:**
- `membership.ts`: `getMembershipRole(userId: string, workspaceId: string): Promise<WorkspaceRole | null>` e `roleAtLeast(role: WorkspaceRole, min: WorkspaceRole): boolean`.
- `workspace.ts`:
  - `workspaceContext(req, res, next): Promise<void>` usa `req.user` ou, se faltar, valida o Bearer sozinho, porque o router de OAuth é montado antes do `optionalAuth`. Ele preenche `req.workspace`.
  - `requireRole(min: "editor" | "owner"): RequestHandler`.
  - Aumento de tipo: `Express.Request.workspace?: { id: string; role: WorkspaceRole }`.
- `tests/utils/memberships.ts`: `testMemberships: Map<string, WorkspaceRole>` (chave `${userId}:${workspaceId}`) e `registerMembership(userId, workspaceId, role): void`.
- `auth-headers.ts`:
  - `asMember(app, opts?: { role?: WorkspaceRole; workspaceId?: string; userId?: string })`. O padrão é `role: "editor"`, `workspaceId: "ws-test-1"` e `userId: "user-1"`. Ele registra o vínculo e devolve um `request.agent` com `Authorization` e `X-Workspace-Id`.
  - `connectNonce(app, opts?)` passa a usar `asMember`.
  - `asAdmin` continua existindo só para `/oauth-credentials`.

- [ ] **Passo 1: escrever os testes unitários do middleware que falham** (`workspace-middleware.test.ts`, com `getMembershipRole` mockado):
  - sem Bearer → 401 `unauthorized`;
  - Bearer válido sem cabeçalho → 400 `workspace_required`;
  - não membro → 404 `workspace_not_found`;
  - membro `viewer` → `next()` e `req.workspace` igual a `{ id: "ws-1", role: "viewer" }`;
  - `requireRole("editor")` com viewer → 403 `forbidden`, e com editor → `next()`;
  - `requireRole("owner")` com editor → 403;
  - `roleAtLeast("owner", "editor")` → `true`, e `roleAtLeast("viewer", "editor")` → `false`.

- [ ] **Passo 2: rodar.** Esperado: FAIL, porque o módulo não existe.

- [ ] **Passo 3: implementar `membership.ts` e `workspace.ts`.**

- [ ] **Passo 4: rodar.** Esperado: PASS.

- [ ] **Passo 5: adicionar o vínculo fake ao setup de integração**

Em `tests/setup/integration-setup.ts`, adicione um `vi.mock("../../src/services/membership.js", ...)` com `importOriginal`. A função `getMembershipRole` consulta `testMemberships` primeiro e só cai na real quando não acha a chave. No `afterEach`, chame `testMemberships.clear()`. Os testes que usam o Postgres real não registram vínculo e, por isso, usam a implementação real.

- [ ] **Passo 6: migrar os testes existentes**
  - Troque `asAdmin(app)` por `asMember(app)` em todas as rotas de dados.
  - `job-processing.test.ts` passa a conferir `data.workspaceId === "ws-test-1"`.
  - `comparator-routes.test.ts`: o teste "usuário comum recebe 403" vira "não membro recebe 404 workspace_not_found", e entra um teste novo: "viewer lê com 200".

Rode `pnpm --filter @workspace/api-server run test`. Esperado: verde, exceto os testes que dependem de mudanças das Tarefas 4 a 6, que devem ser marcados com `it.todo` e o nome da tarefa. Liste-os no commit.

- [ ] **Passo 7: commit** `feat(api): workspace context middleware and role checks`

---

### Tarefa 3: Workspaces, membros, convites e workspace pessoal

**Arquivos:**
- Criar: `src/services/workspaces.ts`, `src/services/invites.ts`, `src/routes/workspaces.ts`, `src/routes/invites.ts`, `tests/integration/workspaces/workspaces.live.test.ts`, `tests/integration/workspaces/invites.live.test.ts`
- Modificar: `src/routes/users.ts` (register e google), `src/routes/index.ts`

**Interfaces consumidas:** `getMembershipRole` e `roleAtLeast` (Tarefa 2).

**Interfaces produzidas:**
- `workspaces.ts`:
  - `createWorkspace(exec: DbOrTx, input: { name: string; ownerId: string }): Promise<Workspace>`;
  - `ensureWorkspaceForUser(userId: string, nome: string): Promise<void>`, que cria `Pessoal de {nome}` se o usuário não tiver nenhum;
  - `listUserWorkspaces(userId): Promise<{ id: string; name: string; role: WorkspaceRole }[]>`;
  - `countOwners(workspaceId): Promise<number>`.
- `invites.ts`:
  - `createInvite({ workspaceId, role, createdBy }): Promise<{ invite: WorkspaceInvite; token: string }>`;
  - `previewInvite(token): Promise<{ workspaceName: string; role: "editor" | "viewer"; expiresAt: Date }>`;
  - `acceptInvite(token, userId): Promise<{ workspaceId: string; role: WorkspaceRole; alreadyMember: boolean }>`.
  - Erros lançados como `InviteError` com o campo `code`: `invite_not_found` (404), `invite_expired`, `invite_used` e `invite_revoked` (os três 410).
- Rotas e corpos: os da spec, seção 6.4.
  - `GET /api/workspaces` → `{ workspaces }`.
  - `POST` aceita `{ name }` (zod, 1 a 80 caracteres, sem espaço nas pontas) e devolve 201 `{ workspace: { id, name, role: "owner" } }`.
  - Membros → `{ members: [{ userId, nome, email, role, joinedAt }] }`.
  - Convite `POST` aceita `{ role }` e devolve 201 `{ invite: { id, role, expiresAt }, url }`.

Os routers são montados em `index.ts` depois do `optionalAuth` e **antes** do `workspaceContext`. Cada rota exige `authMiddleware`, exceto `GET /api/invites/:token`, e confere vínculo e papel pelo `:id` da URL.

- [ ] **Passo 1: escrever os testes contra o Postgres real que falham** (padrão de `callback-persistence.live.test.ts`, com `createLiveDb` e o proxy de `db`):
  - o registro cria `Pessoal de {nome}` com o novo usuário como `owner`;
  - `POST /workspaces` → 201, e quem criou vira owner;
  - um usuário sem vínculos → `GET /workspaces` devolve 1 workspace `Pessoal de …`;
  - o dono convida como viewer, e outro usuário aceita → vira membro `viewer`;
  - aceitar de novo → 410 `invite_used`;
  - convite com `expires_at` no passado → 410 `invite_expired`;
  - convite revogado → 410 `invite_revoked`;
  - quem já é membro aceita outro convite → 200 `alreadyMember: true`, e o papel não muda;
  - o último dono se rebaixa → 409 `last_owner`, e o último dono se remove → 409 `last_owner`;
  - um editor sai do workspace (`DELETE /members/{o próprio id}`) → 204;
  - um editor tenta convidar → 403, e um não membro lista membros → 404;
  - `DELETE` do workspace pelo dono → os tokens dele somem em cascata;
  - o banco guarda o hash, não o token (`token_hash !== token` e comprimento 64).

- [ ] **Passo 2: rodar** `pnpm --filter @workspace/api-server run test:live -- workspaces`. Esperado: FAIL. O script `test:live` é criado neste passo em `artifacts/api-server/package.json`: `"test:live": "node --env-file-if-exists=../../.env ./node_modules/vitest/vitest.mjs run --project integration"`. Os testes `.live` só rodam quando há um `DATABASE_URL` real.

- [ ] **Passo 3: implementar** services, rotas e o cadastro. Em `/auth/register` e em `/auth/google`, quando cria usuário, crie usuário, workspace e vínculo **na mesma** `db.transaction`.

- [ ] **Passo 4: rodar** `test:live` e `test`. Esperado: PASS. Os testes mockados de register passam a esperar a transação.

- [ ] **Passo 5: commit** `feat(api): workspaces, members and invite links`

---

### Tarefa 4: Rotas de dados por workspace, cache por workspace e fim dos dados falsos

**Arquivos:**
- Criar: `src/services/workspaceData.ts`
- Modificar:
  - `src/services/RedisClient.ts`;
  - `src/routes/{dashboard,comparator,youtube,instagram,facebook,tiktok,twitter,alerts,scheduler,fetch-metadata,auth}.ts`;
  - os testes de integração dessas rotas.

**Interfaces consumidas:** `req.workspace` e `requireRole` (Tarefa 2).

**Interfaces produzidas:**
- `workspaceData.ts`: `getWorkspaceToken(workspaceId: string, platform: string): Promise<Token | undefined>` e `listWorkspaceTokens(workspaceId: string): Promise<Token[]>`.
- `RedisClient.ts`: `wsKey(workspaceId: string, key: string): string`, que devolve `ws:${workspaceId}:${key}`.
- Rotas de plataforma (`/youtube/*`, `/instagram/*`, `/facebook/*`, `/tiktok/*`, `/twitter/*`): sem token, devolvem **404 `{ error: "not_connected", platform }`**.
- `/dashboard/summary`: cada plataforma vem como `{ platform, connected, analyticsAvailable, metrics: NormalizedPlatformMetrics | null }`. Sem token, `metrics: null`.

Regras:
- Remover `MOCK_FALLBACKS`, os valores fictícios (`"TechDevChannel"` e equivalentes em todas as rotas de plataforma) e o bloco de linhas falsas de `POST /metadata/sync`. Esse endpoint passa a chamar o runner da Tarefa 6; até lá, devolve 501 com `it.todo`.
- Toda leitura e escrita de `tokens`, `metadata`, `alert_rules`, `alert_history`, `sync_schedules` e `fetch_history` filtra por `req.workspace.id`.
- As rotas de alertas, agendamentos e fetch-metadata trocam `authMiddleware` + `userId` por `req.workspace.id` e gravam `createdBy: req.user.sub`.
- O limite de agendamentos conta por workspace.
- Papéis: os `GET` ficam abertos a qualquer membro. `POST`, `PATCH`, `PUT` e `DELETE` de alertas e agendamentos, `POST /fetch-metadata`, `POST /alerts/test`, `POST /auth/{platform}/connect` (manual) e `POST /auth/:platform/disconnect` exigem `requireRole("editor")`. `GET /auth/status` fica aberto a qualquer membro.
- Todo `cached(...)` e todo `cacheDelByPattern(...)` dessas rotas passam a usar `wsKey(req.workspace.id, ...)`.

- [ ] **Passo 1: ajustar e escrever os testes que falham** (mockados, com `asMember`):
  - workspace sem token → `GET /youtube/channel` devolve 404 `not_connected`, e o mesmo vale para uma rota de cada plataforma;
  - `/dashboard/summary` sem tokens → todas as plataformas com `connected: false` e `metrics: null`, e nenhuma resposta contém `"TechDevChannel"`;
  - viewer em `POST /alerts/rules` → 403 `forbidden`, e editor → 201 com `workspace_id` gravado;
  - `cache-behavior.test.ts`: a chave gravada começa com `ws:ws-test-1:`;
  - `POST /auth/youtube/disconnect` invalida só `ws:ws-test-1:*`. Monte uma chave de `ws-test-2` e confira que ela continua.

- [ ] **Passo 2: rodar.** Esperado: FAIL.

- [ ] **Passo 3: implementar.**

- [ ] **Passo 4: rodar `test`.** Esperado: PASS.

- [ ] **Passo 5: commit** `feat(api): scope data routes and cache by workspace; remove mock data`

---

### Tarefa 5: OAuth por workspace

**Arquivos:**
- Modificar: `src/routes/oauth.ts`, `tests/integration/auth/oauth/*.test.ts`, `tests/integration/auth/oauth/callback-persistence.live.test.ts`, `tests/e2e/oauth.flow.test.ts`

**Interfaces consumidas:** `workspaceContext`, `requireRole`, `getMembershipRole`, `roleAtLeast` e `wsKey`.

**Interfaces produzidas:**
- Os stores passam a ter o formato `connectNonceStore: Map<string, { userId; workspaceId; expiresAt }>` e `stateStore: Map<string, { platform; userId; workspaceId; expiresAt }>`.
- `consumeConnectNonce(nonce)` → `{ userId, workspaceId } | null`.
- `verifyState(state, platform)` → `{ valid: true; userId; workspaceId } | { valid: false }`.

Regras:
- `POST /auth/connect-nonce` usa `[workspaceContext, requireRole("editor")]` por rota.
- Os 7 callbacks (youtube, instagram, facebook, tiktok, twitter, ga4, threads):
  - depois de `verifyState`, chamam `getMembershipRole(userId, workspaceId)` e exigem `roleAtLeast(role, "editor")`; caso contrário, redirecionam com o erro `"Você não tem mais permissão para conectar contas neste workspace."` e não gravam nada;
  - o upsert grava `workspaceId` e usa o conflito em `[tokensTable.workspaceId, tokensTable.platform]`;
  - invalidam `wsKey(workspaceId, "")`.

- [ ] **Passo 1: escrever os testes que falham:**
  - um nonce criado no ws A → o callback grava o token com `workspace_id = A` (live);
  - conectar o YouTube em A e em B → 2 linhas, uma por workspace (live);
  - reconectar em A → continua 1 linha em A (live);
  - usuário rebaixado a viewer entre o connect e o callback → redireciona com erro e 0 tokens (mockado, alterando `testMemberships` antes do callback);
  - viewer em `POST /auth/connect-nonce` → 403.

- [ ] **Passo 2: rodar** `test` e `test:live`. Esperado: FAIL.

- [ ] **Passo 3: implementar.**

- [ ] **Passo 4: rodar.** Esperado: PASS.

- [ ] **Passo 5: commit** `feat(api): bind OAuth connections to the active workspace`

---

### Tarefa 6: Sync runner por workspace (fila e agendador)

**Arquivos:**
- Criar: `src/services/syncRunner.ts`, `tests/integration/queue/sync-runner.test.ts`
- Modificar: `src/queues/metadataSyncQueue.ts`, `src/routes/scheduler.ts`, `src/routes/dashboard.ts` (`POST /metadata/sync`), `tests/integration/queue/*.test.ts`

**Interfaces consumidas:** `getWorkspaceToken` e `wsKey`.

**Interfaces produzidas:**
- `syncWorkspace(workspaceId: string, platforms: string[]): Promise<SyncPlatformResult[]>`, com `type SyncPlatformResult = { platform: string; status: "synced" | "not_connected" | "failed"; inserted: number; error?: string }`. A lógica de busca dos providers sai de `processSyncJob` e vem para cá. Toda linha de `metadata` é gravada com `workspaceId`. No fim, invalida `wsKey(workspaceId, "")`.
- `SyncJobData = { workspaceId: string; platforms: string[]; requestedBy: string | null }`. O worker apenas chama `syncWorkspace`.
- `POST /metadata/sync` (`requireRole("editor")`):
  - com fila, enfileira e devolve 202 `{ jobId }`;
  - sem fila, roda `syncWorkspace` e devolve 200 `{ results }`.
- Agendador: o `setInterval` chama `syncWorkspace(schedule.workspaceId, platforms)` e atualiza `lastRunAt`. O código que fazia `fetch` para `localhost` é removido.

- [ ] **Passo 1: escrever os testes que falham:**
  - sem token → `{ status: "not_connected", inserted: 0 }` e **nenhum** insert em `metadata`;
  - com token e provider mockado → os inserts levam `workspaceId`;
  - erro no provider → `failed` com `error`, e as outras plataformas continuam;
  - `POST /metadata/sync` sem Redis → 200 com `results`;
  - o agendador dispara `syncWorkspace` com o `workspace_id` do agendamento. Use timers fake.

- [ ] **Passo 2: rodar.** Esperado: FAIL.

- [ ] **Passo 3: implementar.** Remova os `it.todo` deixados nas Tarefas 2 e 4.

- [ ] **Passo 4: rodar `test`.** Esperado: PASS, sem nenhum `todo` destas tarefas.

- [ ] **Passo 5: commit** `feat(api): per-workspace sync runner for queue and scheduler`

---

### Tarefa 7: Teste de isolamento entre workspaces (Postgres real)

**Arquivos:**
- Criar: `tests/integration/workspaces/isolation.live.test.ts`, `tests/utils/route-inventory.ts`

**Interfaces produzidas:** `listMountedRoutes(router): { method: string; path: string }[]` percorre o `router.stack` do Express para listar as rotas montadas.

- [ ] **Passo 1: escrever o teste**
  - Monte os workspaces A e B, cada um com um dono distinto, um token de youtube e de instagram, 3 linhas de `metadata`, 1 alerta, 1 agendamento e 1 `fetch_history`. Os valores devem ser únicos por workspace, como `title: "A-only"` e `title: "B-only"`.
  - Asserções:
    - para **cada** `GET` de dados listado em `listMountedRoutes` (excluindo `/health`, `/auth/*config*`, `/webhooks/*`, `/workspaces*`, `/invites*` e `/oauth-credentials*`), o dono de A não recebe `"B-only"` em nenhum corpo;
    - o dono de A com `X-Workspace-Id: B` recebe 404 `workspace_not_found` em cada uma dessas rotas;
    - o teste falha se aparecer uma rota de dados nova que não está na lista esperada, que fica no próprio teste. Assim, toda rota nova precisa ser classificada;
    - cache: aqueça `/dashboard/summary` e `/comparator` como A, leia como B e confira que B não vê os números de A;
    - `DELETE /alerts/rules/:idDeB` feito pelo dono de A → 404, e a regra de B continua existindo.

- [ ] **Passo 2: rodar** `pnpm --filter @workspace/api-server run test:live -- isolation`. Esperado: PASS. Se falhar, corrija a rota que vazou (é um bug das Tarefas 4 a 6) e anote no commit.

- [ ] **Passo 3: commit** `test(api): cross-workspace isolation against live Postgres`

---

### Tarefa 8: Especificação da API, cliente gerado e cabeçalho no front

**Arquivos:**
- Modificar:
  - `lib/api-spec/openapi.yaml`: rotas de workspace e convite, o 404 `not_connected` nas plataformas, `metrics` que aceita nulo no summary e o parâmetro de cabeçalho `X-Workspace-Id` nas rotas de dados;
  - `lib/api-client-react/src/custom-fetch.ts`;
  - `lib/api-client-react/src/index.ts`;
  - `artifacts/social-meta-collector/src/lib/api-url.ts`;
  - `pages/{tiktok,twitter,connections}.tsx`.

**Interfaces produzidas:**
- `setWorkspaceGetter(getter: (() => string | null) | null): void`, exportado de `@workspace/api-client-react`. Quando o getter devolve um valor, `customFetch` define `X-Workspace-Id`.
- `api-url.ts`: `getWorkspaceId(): string | null` (lê `smc_workspace`). `getAuthHeaders()` passa a incluir `X-Workspace-Id` quando houver.
- Todo `fetch` direto para `/api` em `tiktok.tsx`, `twitter.tsx` e `connections.tsx` passa a usar `authFetch`.

- [ ] **Passo 1: regenerar o cliente** com `pnpm --filter @workspace/api-spec run codegen`. Esperado: hooks novos, como `useListWorkspaces` e `useCreateWorkspace`, com os nomes vindos do `operationId`.

- [ ] **Passo 2: implementar o getter** e ligá-lo em `App.tsx` ao lado do `setAuthTokenGetter`.

- [ ] **Passo 3: verificar** `pnpm run typecheck`. Esperado: sem erros.

- [ ] **Passo 4: commit** `feat(web): send active workspace header from API client`

---

### Tarefa 9: Front: workspace ativo, seletor, membros e convites

**Arquivos:**
- Criar: `src/context/workspace.tsx`, `src/components/workspace-switcher.tsx`, `src/pages/workspace-members.tsx`, `src/pages/invite.tsx`
- Modificar: `src/App.tsx` (as rotas `/workspace/membros` (protegida) e `/convite/:token` (pública; se não houver login, vai para `/login?next=/convite/:token`)), `src/components/layout.tsx` (insere o seletor), `src/pages/login.tsx` (respeita `next`)

**Interfaces produzidas:**
- `useWorkspace(): { workspaces: { id; name; role }[]; active: { id; name; role } | null; setActive(id: string): void; can(min: WorkspaceRole): boolean; refresh(): Promise<void> }`.
- `setActive` grava `smc_workspace` e chama `queryClient.clear()`.
- Depois do login, o `WorkspaceProvider` busca a lista. Se o workspace salvo não estiver nela, usa o primeiro.
- Enquanto não houver workspace ativo, o `Layout` mostra um carregamento, e não as páginas.

Comportamentos:
- O seletor lista os workspaces com o papel, permite trocar e abre um modal "Criar workspace" com um campo de nome.
- Página de membros (só dono):
  - tabela com nome, e-mail, papel (select) e remover;
  - "Gerar link de convite" com papel editor ou leitor, mostrando a URL com botão de copiar;
  - lista de convites ativos com a opção revogar;
  - o erro `last_owner` aparece num toast com o texto "O workspace precisa de pelo menos um dono."
- Página de convite: "Você foi convidado para **{workspaceName}** como **{papel}**", com o botão "Entrar no workspace". Ao aceitar, chama `setActive(workspaceId)` e vai para `/dashboard`. Erros 410 mostram "Este convite expirou ou já foi usado."

- [ ] **Passo 1: implementar** o contexto, o seletor e as páginas.

- [ ] **Passo 2: verificar** `pnpm run typecheck` e `pnpm --filter @workspace/social-meta-collector run build`. Esperado: sem erros.

- [ ] **Passo 3: verificar manualmente com o app rodando** (skill `run`):
  - cadastre um usuário novo e confira que o seletor mostra `Pessoal de …`;
  - crie o workspace "Cliente X" e troque para ele;
  - gere um convite de leitor e abra-o numa janela anônima com outro usuário;
  - esse usuário entra como leitor.

  Tire screenshots do seletor e da página de membros.

- [ ] **Passo 4: commit** `feat(web): workspace switcher, members and invite pages`

---

### Tarefa 10: Front: estado "não conectado" e interface por papel

**Arquivos:**
- Criar: `src/components/connect-platform.tsx`
- Modificar: `src/pages/{dashboard,youtube,instagram,facebook,tiktok,twitter,comparator,reports,alerts,scheduler,fetch,connections}.tsx`

**Interfaces consumidas:** `useWorkspace().can` (Tarefa 9) e `GET /api/auth/status` (o status das conexões do workspace).

**Interfaces produzidas:**
- `<ConnectPlatform platform="instagram" />`:
  - para quem `can("editor")`, renderiza **apenas** o botão "Conectar {Nome da rede}", que segue o mesmo fluxo de `connections.tsx` (nonce + redirect);
  - para o leitor, renderiza o texto "Nenhuma conta conectada".
- `isNotConnected(error: unknown): boolean` reconhece o 404 `not_connected` vindo do cliente gerado.

Regras:
- Página de plataforma sem conexão: só `<ConnectPlatform>`, sem gráficos, cards ou zeros.
- Dashboard e comparator: mostram só as plataformas com `connected: true`. Sem nenhuma conectada, o dashboard mostra uma grade de `<ConnectPlatform>`, uma por rede.
- Leitor: os botões de criar ou editar alerta, agendamento, buscar, sincronizar e desconectar ficam ocultos via `can("editor")`.

- [ ] **Passo 1: implementar.**

- [ ] **Passo 2: verificar** `typecheck` e `build`. Esperado: sem erros. Rode também `grep -rn "TechDevChannel\|mock" artifacts/social-meta-collector/src/pages`: esperado nenhum dado fictício de métrica (textos de documentação em `data/` não contam).

- [ ] **Passo 3: verificar manualmente** com o skill `run`:
  - num workspace novo, o dashboard mostra só os botões de conexão e o `/instagram` mostra só "Conectar Instagram";
  - como leitor, aparece "Nenhuma conta conectada" e não aparece nenhum botão de edição.

  Tire screenshots.

- [ ] **Passo 4: commit** `feat(web): connect-only empty states and role-aware UI`

---

### Tarefa 11: Fechamento

- [ ] Rode a suíte inteira: `pnpm --filter @workspace/api-server run test`, `pnpm --filter @workspace/api-server run test:live` e `pnpm --filter @workspace/db run test`. Esperado: tudo verde. Os `.live` devem rodar, não ser pulados.
- [ ] Rode `pnpm run build` (já inclui o typecheck). Esperado: sem erros.
- [ ] Atualize o README com os workspaces, o `migrate` e o `test:live`, e o `.env.example`, sem mudanças de variáveis a menos que alguma tarefa tenha criado uma.
- [ ] Commit `docs: workspaces and migrations`.
