# Workspaces compartilhados (multi-tenant) — desenho

Data: 2026-12-09
Status: pronto para aprovação

## 1. Intenção e motivo

O SocialMetaCollector é uma ferramenta de **gestão de mídias sociais**. Hoje ele funciona como se houvesse um único dono: existe no máximo uma conta conectada por rede social no sistema inteiro (`tokens.platform` é `UNIQUE`), os dados coletados não têm dono e só o usuário `admin` consegue ver qualquer coisa.

O objetivo é que **cada pessoa conecte as próprias redes** e possa **trabalhar em equipe** compartilhando um workspace. Um workspace representa **um cliente ou uma marca** (modelo de agência): a mesma pessoa pode participar de vários workspaces e alterna entre eles.

## 2. Objetivos, não-objetivos e anti-objetivos

**Objetivos**
- Criar workspaces e associação de membros a eles, com três papéis: dono, editor e leitor.
- Fazer contas conectadas (tokens), métricas coletadas, alertas, histórico de alertas, agendamentos e histórico de buscas pertencerem a um workspace.
- Permitir convidar pessoas por **link de convite**.
- Fazer o usuário escolher o workspace ativo no front.
- Criar um workspace pessoal automaticamente no cadastro.
- Isolamento garantido por teste: nenhum workspace lê ou altera dados de outro, nem via cache.

**Não-objetivos (agora)**
- Enviar convites por e-mail, porque o projeto não tem serviço de e-mail.
- Conectar mais de uma conta da mesma rede no mesmo workspace. O esquema já fica preparado, mas a v1 aceita uma conta por rede por workspace (ver 6.1).
- Permissões mais finas, como um editor restrito a algumas redes.
- Usar RLS do Postgres por workspace. Fica como reforço futuro (ver 4).
- Cobrança, planos ou limites por workspace.

**Anti-objetivos.** Estes casos tornam a entrega um fracasso, mesmo que tudo funcione.
- Qualquer vazamento entre workspaces: dado, cache, token OAuth ou redirecionamento de callback.
- Um usuário cair numa tela vazia ou quebrada por não ter workspace.
- Um leitor conseguir alterar algo pela API, mesmo que o front esconda os botões.

## 3. Restrições

- Monorepo pnpm com Express, Drizzle e Postgres (Supabase, conectado pelo pooler de sessão como `postgres`, o que **ignora a RLS**), além de um front React/Vite.
- O cliente de API do front é gerado pelo orval a partir de `lib/api-spec/openapi.yaml` (`lib/api-client-react`). Algumas páginas usam `fetch` direto, como `pages/connections.tsx`.
- O cache (`services/RedisClient.ts`) tem uma camada em memória e usa Redis opcional. Hoje as chaves **não têm dono**: `dashboard:...`, `comparator:...`, `youtube:...`, `provider:metrics:...`.
- Os stores de `state` e de nonce do OAuth ficam em memória (`Map`) em `routes/oauth.ts`. Isso continua aceitável, porque há uma instância só.
- Hoje o esquema é aplicado com `drizzle-kit push`, sem arquivos de migration.
- O banco tem dados mínimos. Em 2026-12-09 havia 1 usuário e 0 linhas nas demais tabelas, então a migração de dados é trivial.

## 4. Abordagens consideradas

| # | Abordagem | Prós | Contras |
|---|---|---|---|
| **1** | **Filtro por `workspace_id` no código, com o workspace ativo no cabeçalho `X-Workspace-Id`** | Mudança contida. O cabeçalho é injetado num ponto só do cliente gerado. As rotas e a especificação OpenAPI mantêm os caminhos. | Se uma rota nova esquecer o filtro, há vazamento. Isso é mitigado por um teste de isolamento que cobre todas as rotas. |
| 2 | Workspace na URL (`/api/w/:id/...`) | Explícito, e permite compartilhar links | Todos os caminhos da especificação mudam, o cliente precisa ser regenerado e todos os testes mudam. Muito trabalho para a mesma proteção. |
| 3 | RLS do Postgres por workspace | É a proteção mais forte | Exige um papel de banco que não seja `postgres` e `SET` por requisição no pooler. A complexidade é alta para agora. |

**Escolhida: 1**, pelo usuário, em 2026-12-09. A 3 fica registrada como reforço futuro.

## 5. Decisões do usuário

- Um workspace é um cliente ou marca, e uma pessoa participa de vários.
- Papéis: **dono** (tudo, inclusive membros, convites e apagar o workspace), **editor** (vê, cria alertas e agendamentos, busca dados, conecta e desconecta redes) e **leitor** (só vê).
- Entrada por link de convite. Quem abre o link entra no workspace, criando a conta se ainda não tiver.
- Quem cria o workspace vira dono. Todo usuário novo ganha um workspace pessoal no cadastro.
- O papel global `users.role = 'admin'` (via `ADMIN_EMAIL`) deixa de controlar acesso a dados. Passa a controlar só a administração do app, que hoje é `oauth-credentials`.
- Abordagem 1 (cabeçalho `X-Workspace-Id`).

## 6. Desenho

### 6.1 Banco de dados

Novas tabelas:

```
workspaces
  id           text PK (uuid)
  name         text not null
  created_by   text not null → users.id
  created_at, updated_at

workspace_members
  workspace_id text → workspaces.id ON DELETE CASCADE
  user_id      text → users.id      ON DELETE CASCADE
  role         text not null check in ('owner','editor','viewer')
  created_at
  PK (workspace_id, user_id)
  index (user_id)

workspace_invites
  id           text PK (uuid)
  workspace_id text → workspaces.id ON DELETE CASCADE
  token_hash   text not null unique   -- sha256 do token; o token em claro só aparece uma vez
  role         text not null check in ('editor','viewer')   -- convite não cria dono
  created_by   text → users.id
  expires_at   timestamp not null      -- padrão: 7 dias
  accepted_by  text null → users.id
  accepted_at  timestamp null
  revoked_at   timestamp null
  created_at
```

Tabelas existentes. Todas ganham `workspace_id text not null → workspaces.id ON DELETE CASCADE`.

| Tabela | Mudança |
|---|---|
| `tokens` | Remover `UNIQUE(platform)` e criar `UNIQUE(workspace_id, platform)`. Adicionar `external_account_id text null` (id da conta na rede), como preparo para várias contas por rede no futuro. |
| `metadata` | Adicionar `workspace_id` e um índice `(workspace_id, platform, collected_at)`. |
| `alert_rules` | Adicionar `workspace_id`. `user_id` vira `created_by` (FK `users.id`, `SET NULL`). |
| `alert_history` | Adicionar `workspace_id`. `rule_id` vira FK `alert_rules.id ON DELETE CASCADE`. |
| `sync_schedules` | Adicionar `workspace_id`. `user_id` vira `created_by`. O limite de agendamentos passa a contar por workspace. |
| `fetch_history` | Adicionar `workspace_id`. `user_id` vira `created_by`. O índice muda para `(workspace_id, fetched_at)`. |
| `oauth_credentials` | **Não muda.** Guarda as chaves do próprio app. |
| `users` | **Não muda.** `role` continua existindo, com o novo significado da seção 5. |

**Migrations.** A partir desta mudança, o projeto passa a usar migrations versionadas: `drizzle-kit generate` gera arquivos em `lib/db/migrations/`, e um script `pnpm --filter @workspace/db run migrate` os aplica. O `push` continua disponível só para desenvolvimento.

A primeira migration:
1. cria as tabelas novas;
2. cria um workspace "Pessoal" (dono = usuário) para cada usuário existente;
3. adiciona `workspace_id` como coluna que aceita nulo, preenche as linhas órfãs com o workspace do primeiro usuário admin (ou do mais antigo) e depois aplica `NOT NULL`. Hoje as tabelas estão vazias, mas a migration precisa ser correta de qualquer forma;
4. troca os índices e as restrições de unicidade.

### 6.2 Backend: contexto de workspace

- Novo middleware `workspaceContext` em `middleware/workspace.ts`. Ele roda depois da autenticação, no lugar do `adminMiddleware` atual em `routes/index.ts`:
  1. Exige um usuário autenticado (401).
  2. Lê `X-Workspace-Id` e devolve 400 `workspace_required` se o cabeçalho faltar.
  3. Busca o vínculo em `workspace_members`. Se não houver, devolve **404** `workspace_not_found`, sem revelar se o workspace existe.
  4. Preenche `req.workspace = { id, role }`.
- Novo helper `requireRole('editor' | 'owner')`, aplicado por rota. A hierarquia é `viewer < editor < owner`. Sem o papel exigido, a resposta é 403 `forbidden`.
- Todas as consultas das rotas de dados filtram e gravam usando `req.workspace.id`. Há um helper por tabela, por exemplo `scopedTokens(wsId)`, para reduzir o risco de esquecer o filtro.
- **Mapa de permissões**, como ponto de partida para o builder:
  - **leitor**: todos os `GET` de dashboard, comparator, plataformas, alertas (lista e histórico), agendamentos (lista) e histórico de busca.
  - **editor**: `POST`, `PUT` e `DELETE` de alertas e agendamentos, `POST /metadata/sync`, `fetch-metadata`, conectar e desconectar redes (`connect-nonce`, `disconnect`).
  - **dono**: rotas de workspace, membros e convites (6.4).
  - **admin global**: `oauth-credentials`, que continua sob `adminMiddleware` e **fora** do contexto de workspace.

### 6.3 OAuth (conectar redes)

- `POST /api/auth/connect-nonce` passa a exigir contexto de workspace e papel editor. O nonce guarda `{ userId, workspaceId }`.
- `generateState` e `verifyState` carregam o `workspaceId`. O callback faz o upsert em `tokens` com conflito em `(workspace_id, platform)`.
- O callback **revalida** que o usuário ainda é editor ou dono do workspace antes de gravar o token, porque o papel pode ter mudado durante o fluxo.
- O disconnect apaga só o token do workspace ativo.

### 6.4 Rotas novas

```
GET    /api/workspaces                      → workspaces do usuário + papel (sem cabeçalho)
POST   /api/workspaces                      → cria (usuário vira dono)       (sem cabeçalho)
PATCH  /api/workspaces/:id                  → renomeia                        (dono)
DELETE /api/workspaces/:id                  → apaga com cascata               (dono)
GET    /api/workspaces/:id/members          → lista membros                   (qualquer membro)
PATCH  /api/workspaces/:id/members/:userId  → muda papel                      (dono)
DELETE /api/workspaces/:id/members/:userId  → remove membro                   (dono, ou o próprio membro saindo)
POST   /api/workspaces/:id/invites          → cria convite {role} → {url}     (dono)
GET    /api/workspaces/:id/invites          → lista convites ativos           (dono)
DELETE /api/workspaces/:id/invites/:inviteId→ revoga                          (dono)
GET    /api/invites/:token                  → prévia pública (nome do workspace, papel) sem login
POST   /api/invites/:token/accept           → aceita (exige login)
```

Regras:
- Um workspace **sempre tem pelo menos um dono**. Rebaixar ou remover o último dono devolve 409.
- Convites são de uso único, expiram em 7 dias e podem ser revogados. Se quem aceita já é membro, o convite é aceito sem mudar o papel atual.
- Nessas rotas, o `:id` da URL é a fonte da verdade e o cabeçalho é ignorado. A checagem de vínculo e papel acontece na própria rota.
- Cadastro (`/auth/register` e `/auth/google` quando cria usuário): cria o usuário, o workspace "Pessoal de {nome}" e o vínculo de dono **na mesma transação**.

### 6.5 Cache

- Todas as chaves de dados ganham o prefixo `ws:{workspaceId}:`, por exemplo `ws:{id}:dashboard:summary:...` e `ws:{id}:comparator:...`.
- As invalidações (`cacheDelByPattern`) depois de conectar, desconectar ou sincronizar passam a usar `ws:{id}:`, sem apagar o cache dos outros workspaces.
- Chaves globais continuam sem prefixo: `auth:config:` e o cache de credenciais.
- Se a chave `provider:metrics:{platform}:` depende do token, ela também ganha o prefixo.

### 6.6 Fila e agendador

- O job de `metadataSyncQueue` passa a carregar `workspaceId`. Ele busca o token por `(workspace_id, platform)` e grava `metadata` com `workspace_id`.
- O agendador (`routes/scheduler.ts`, `setInterval`) dispara jobs com o `workspace_id` do agendamento.

### 6.7 Front-end

- **Workspace ativo.** Fica no `localStorage` (`smc_workspace`). Um `setWorkspaceGetter` em `lib/api-client-react/src/custom-fetch.ts`, no mesmo padrão do `setAuthTokenGetter`, injeta `X-Workspace-Id`. Os `fetch` diretos (como em `connections.tsx`) passam a usar um helper que inclui o cabeçalho.
- **Seletor de workspace** na barra lateral ou no topo, com a lista, a opção "criar workspace" e a troca de workspace. A troca limpa o cache do React Query.
- **Após o login**, o front busca `GET /api/workspaces`. Se o workspace salvo não está na lista, usa o primeiro.
- Página **Membros e convites** (dono): lista membros, muda papéis, remove membros, gera link de convite com papel e revoga convites.
- Página **`/convite/:token`**: mostra o nome do workspace e o papel. Pede login ou cadastro se necessário, aceita o convite e troca para o workspace.
- **UI por papel**: o leitor não vê botões de criar, editar, conectar ou sincronizar. É só estética, porque a garantia está na API.

### 6.8 Testes

- **Teste de isolamento** (o mais importante). Cria os workspaces A e B, cada um com token e métricas. Para **cada rota de dados**, autentica como membro de A e verifica que nada de B aparece. Um usuário de A mandando `X-Workspace-Id` de B recebe 404. O teste também cobre o cache: popula para A, lê como B e confere que não vê o dado de A.
- Matriz de papéis: leitor recebe 403 em toda rota de escrita, editor passa, e só o dono gerencia membros e convites.
- Convites: expirado, revogado, reutilizado, e aceite por quem já é membro.
- Regra do último dono (409).
- O cadastro cria o workspace pessoal.
- OAuth: nonce e state carregam o workspace, e o callback grava no workspace certo.
- Os testes atuais, que usam `asAdmin(app)`, passam a usar um helper `asMember(app, { role })` que cria usuário, workspace e vínculo e manda os dois cabeçalhos.
- Teste da migration: aplica em um banco com dados e confere o preenchimento de `workspace_id`.

### 6.9 Remoção dos dados falsos (decisão do usuário, 2026-12-09)

Remover dados falsos é **essencial**. O app nunca mostra nem grava números inventados.

- **Backend.** Remover `MOCK_FALLBACKS` (`routes/dashboard.ts`), os valores padrão fictícios das rotas de plataforma (por exemplo `"TechDevChannel"` em `routes/youtube.ts`, e o mesmo em instagram, facebook, tiktok e twitter) e as linhas falsas gravadas por `POST /metadata/sync` quando não há Redis.
  - Uma plataforma sem token no workspace devolve `connected: false` e métricas **nulas ou ausentes**, nunca zeros inventados.
  - Uma rota de plataforma sem token devolve 404 `not_connected`, ou um corpo com `connected: false`. O builder escolhe uma das formas e usa a mesma em todas as rotas.
- **Frontend.** Cada tela ou bloco de plataforma sem conta conectada mostra **apenas um botão de conexão**, como "Conectar Instagram", que leva ao fluxo de OAuth. O leitor, que não pode conectar, vê só o aviso "Nenhuma conta conectada".
  - O dashboard e o comparator consideram só as plataformas conectadas.
  - Sem nenhuma conectada, o dashboard mostra só os botões de conexão.
- **Testes.** Os testes que hoje esperam os dados de exemplo passam a esperar o estado "não conectado". O teste de isolamento fica mais simples, porque não há dados compartilhados entre workspaces.

### 6.10 Decisões tomadas na revisão (chamadas do Claude, corrigíveis)

- **Usuário sem workspace.** Isso pode acontecer quando alguém sai ou apaga o único workspace, ou é removido do único em que estava. Nesse caso, `GET /api/workspaces` cria na hora um workspace "Pessoal" com o usuário como dono. Não há flag `is_personal`, e qualquer workspace pode ser apagado. Isso garante o anti-objetivo de nunca cair numa tela vazia.
- **Mesma conta social em vários workspaces.** É permitido, e cada workspace guarda os próprios dados. Na v1, `external_account_id` fica vazio, sem bloqueio ou aviso de duplicidade.
- **Sincronização sem Redis.** O Redis continua opcional, conforme decidido antes. Será criado um *sync runner* no próprio processo, por workspace: `syncWorkspace(workspaceId, platforms)` busca o token por `(workspace_id, platform)` e grava em `metadata` com `workspace_id`. Ele é usado por `POST /metadata/sync` e pelo agendador. Com `REDIS_URL` definido, a fila BullMQ só enfileira e o worker chama o mesmo runner. Hoje o agendador chama `http://localhost/api/{platform}/analytics` via `fetch`, sem autenticação, e já está quebrado pelo `adminMiddleware`. Esse trecho será substituído pelo runner.

## 7. O que fica a critério do builder

- A ordem das tarefas e a divisão em commits.
- Os nomes exatos de helpers, arquivos e componentes.
- O visual do seletor e das páginas novas, seguindo os componentes `ui/` já existentes.
- Se `asAdmin` é mantido como alias durante a transição dos testes.
- Detalhes de mensagens de erro, desde que mantenham os códigos acima.
- Atualizar `openapi.yaml` com as rotas novas e regenerar o cliente com orval.

## 8. Riscos

- **Rota esquecida sem filtro.** A mitigação é o teste de isolamento, que precisa listar todas as rotas montadas. Se possível, ele deve ler isso do router para que uma rota nova sem cobertura faça o teste falhar.
- **Cache vazando entre workspaces.** A mitigação é o prefixo obrigatório, mais o teste de cache no isolamento.
- **Callback de OAuth gravando no workspace errado.** A mitigação é carregar o workspace no state e revalidar o papel no callback.
