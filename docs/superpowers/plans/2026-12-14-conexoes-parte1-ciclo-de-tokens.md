# Conexões parte 1 (ciclo de vida dos tokens): plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** fazer a conexão do YouTube e do GA4 ficar ativa sozinha e deixar a base pronta para as próximas redes. Isso inclui login com a rede que sobrevive a reinício, PKCE correto, erros em português, cards com 4 estados e desconexão segura.

**Architecture:**
- **Ponto único de leitura:** toda leitura de token passa por `getUsableToken`, que renova o token sob uma trava de linha no Postgres.
- **Varredura:** uma tarefa dentro do processo, protegida por advisory lock de transação, renova o que está para vencer e limpa os fluxos de login antigos.
- **Fluxos de login no banco:** o nonce e o state deixam de ficar em `Map` na memória e vão para a tabela `oauth_flows`.
- **Status:** a API devolve `configured`, `status` e `statusReason`, e o front mostra os estados a partir disso.

**Tech Stack:** Express 5, Drizzle ORM, Postgres (Supabase), Vitest e supertest no api-server, OpenAPI com orval, React 19 com TanStack Query no front, Playwright.

**Spec:** [docs/superpowers/specs/2026-12-14-conexoes-parte1-ciclo-de-tokens-design.md](../specs/2026-12-14-conexoes-parte1-ciclo-de-tokens-design.md). Leia junto com este plano; a spec é a autoridade. A seção 5.7 decide os casos de borda.

**Branch:** `feat/connections`, que já existe e já tem a spec em `dec1b8d`.

## Restrições globais

- **Sem Redis:** nada desta parte pode depender do Redis, que é opcional no projeto. Use só o Postgres.
- **Migrations:** feitas pelo fluxo do Drizzle em `lib/db`:
  - `pnpm --filter @workspace/db run generate` gera a migration;
  - `pnpm --filter @workspace/db run migrate` aplica a migration.
  - Nunca use `push-force`. Nunca apague dados: os usuários de teste precisam continuar no banco.
- **Criptografia:** tokens, refresh tokens e o `code_verifier` são gravados criptografados com `encryptToken` e lidos com `decryptToken`, de `artifacts/api-server/src/utils/crypto.ts`. Nunca registre um token em log nem o devolva numa resposta.
- **Margens e intervalos (valores da spec):**
  - margem de renovação do Google: **5 minutos**;
  - intervalo da varredura: **15 minutos**;
  - validade do nonce: **5 minutos**;
  - validade do state: **10 minutos**;
  - linhas consumidas ou vencidas da `oauth_flows` são apagadas depois de **1 dia**.
- **Valores fechados de status:**
  - `status`: `active` ou `needs_reconnect`;
  - `statusReason`: `revoked`, `refresh_expired`, `expired` ou `scope_missing`.
- **Códigos de erro do fluxo de login**, passados em `reason=` no redirecionamento para `/connections?oauth_status=error&platform=<p>&reason=<código>`: `flow_expired`, `not_configured`, `access_denied`, `forbidden` e `provider_error`.
- **Resposta de conexão que precisa ser refeita:** HTTP **409** com `{ "error": "needs_reconnect", "platform": <p>, "reason": <statusReason> }`.
- **PKCE:** sempre `S256`. É obrigatório no YouTube, no GA4 e no X.
- **Permissão para conectar e desconectar:** `editor` ou acima. A checagem `assertCanConnect` continua no callback.
- **Coluna `connected`:** continua significando "existe uma conta ligada". A saúde da conexão fica só em `status`.
- **Texto para o usuário:** sempre em português. O texto em inglês vindo da rede nunca chega à tela.
- **Testes:** `pnpm run build` e a suíte Playwright (`API_PORT=8081 WEB_PORT=5174`) ficam verdes ao fim de cada tarefa. As portas 8080 e 5173 podem ser servidores do usuário e nunca devem ser encerradas.
- **Commits:** cada commit termina com a linha `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Pontos de atenção na revisão

1. **O Google responde à renovação sem um novo `refresh_token`,** o que é o caso normal. O refresh token antigo precisa ser mantido. Teste na Task 3.
2. **O usuário recarrega a página do callback,** e o state chega pela segunda vez. O esperado é um redirecionamento com `reason=flow_expired`, nunca um erro 500. Teste na Task 5.
3. **O usuário clica em "Cancelar" na tela do Google,** e o callback chega com `error=access_denied`. O esperado é o aviso em português de que a conexão foi cancelada. Teste na Task 5.
4. **O Google está fora do ar durante a varredura.** O token continua `active`, `refresh_failures` aumenta e as outras conexões seguem sendo processadas. Teste na Task 4.
5. **O usuário desconecta uma conexão já marcada `needs_reconnect`, e a revogação no Google falha.** A desconexão precisa terminar mesmo assim. Teste na Task 5.

---

### Task 1: Banco: colunas de status e tabela `oauth_flows`

**Files:**
- Modify: `lib/db/src/schema/tokens.ts`
- Create: `lib/db/src/schema/oauth-flows.ts`
- Modify: `lib/db/src/schema/index.ts`
- Create: a migration gerada em `lib/db/migrations/` (deve ser a `0003_*.sql`)
- Test: `artifacts/api-server/tests/integration/migrations/` (siga o padrão dos testes que já estão nessa pasta)

**Interfaces:**
- Produces:
  - Em `tokensTable`, quatro colunas novas:
    - `status: text("status").notNull().default("active")`;
    - `statusReason: text("status_reason")`;
    - `lastRefreshedAt: timestamp("last_refreshed_at")`;
    - `refreshFailures: integer("refresh_failures").notNull().default(0)`.
  - A tabela `oauthFlowsTable` (`oauth_flows`), com as colunas:
    - `id` text, chave primária;
    - `kind` text, com `"nonce"` ou `"state"`;
    - `platform` text, que pode ser nulo;
    - `userId` text, não nulo;
    - `workspaceId` text, não nulo, chave estrangeira para `workspaces` com `onDelete: "cascade"`;
    - `codeVerifier` text, que pode ser nulo e é guardado criptografado;
    - `expiresAt` timestamp, não nulo;
    - `consumedAt` timestamp, que pode ser nulo;
    - `createdAt` timestamp, com valor padrão `now`.
  - Os tipos `OauthFlow` e `Token`. Este último já existe e ganha os campos novos.

- [ ] **Step 1: escrever o teste que falha.** O teste aplica as migrations num banco limpo e verifica:
  - `tokens` tem as colunas `status` (padrão `'active'`), `status_reason`, `last_refreshed_at` e `refresh_failures` (padrão `0`);
  - a tabela `oauth_flows` existe e a FK dela apaga em cascata junto com o workspace;
  - uma linha de `tokens` que já existia antes da migration fica com `status = 'active'` depois dela.
- [ ] **Step 2:** rodar `pnpm --filter @workspace/api-server run test:live -- migrations`. Esperado: FAIL.
- [ ] **Step 3:** mudar o schema e rodar `generate`. Confira que o SQL gerado tem apenas `ADD COLUMN` e `CREATE TABLE`, sem nenhum `DROP`. Depois rodar `migrate` contra o banco do `.env`.
- [ ] **Step 4:** rodar o teste de novo e `pnpm run build`. Esperado: PASS.
- [ ] **Step 5:** commit com a mensagem `feat(db): token status columns and oauth_flows table`.

---

### Task 2: Fluxos de login no banco e PKCE S256

**Files:**
- Create: `artifacts/api-server/src/utils/pkce.ts`
- Create: `artifacts/api-server/src/services/oauthFlows.ts`
- Modify: `artifacts/api-server/src/routes/oauth.ts`. Remova `stateStore`, `connectNonceStore`, `generateState`, `verifyState` e `consumeConnectNonce`, e passe a usar o serviço novo.
- Test:
  - `artifacts/api-server/tests/unit/auth/pkce.test.ts`
  - `artifacts/api-server/tests/integration/auth/oauth/oauth-flows.live.test.ts`
  - os testes já existentes em `tests/integration/auth/oauth/*`

**Interfaces:**
- Consumes: `oauthFlowsTable`, da Task 1.
- Produces:
  - `createPkcePair(): { verifier: string; challenge: string }`. Usa `S256`, com um verifier de 64 caracteres em base64url, e `challenge = base64url(sha256(verifier))`.
  - `createConnectNonce(userId: string, workspaceId: string): Promise<string>`, com validade de 5 minutos.
  - `consumeConnectNonce(nonce: string): Promise<{ userId: string; workspaceId: string } | null>`.
  - `createOauthState(platform: string, userId: string, workspaceId: string, opts?: { codeVerifier?: string }): Promise<string>`, com validade de 10 minutos.
  - `consumeOauthState(state: string, platform: string): Promise<{ userId: string; workspaceId: string; codeVerifier: string | null } | null>`.
  - `deleteStaleOauthFlows(now: Date): Promise<number>`. Apaga as linhas vencidas e as consumidas há mais de 1 dia.

  O consumo é um único `UPDATE … SET consumed_at = now() WHERE id = $1 AND kind = $2 AND consumed_at IS NULL AND expires_at > now() RETURNING *`. Quando nenhuma linha é afetada, a função devolve `null`. Para o state, ela também devolve `null` quando a plataforma não bate.

- [ ] **Step 1: escrever os testes que falham.**
  - `pkce.test.ts`: o verifier tem de 43 a 128 caracteres e usa só `[A-Za-z0-9-._~]`; o challenge é igual a `base64url(sha256(verifier))`; dois pares gerados são diferentes.
  - `oauth-flows.live.test.ts`:
    - um nonce é consumido uma vez e, na segunda, devolve `null`;
    - um nonce vencido devolve `null`;
    - um state com a plataforma errada devolve `null`;
    - um state criado, seguido de `vi.resetModules()` e da reimportação do serviço (o reinício simulado), ainda é consumido;
    - o `codeVerifier` volta descriptografado e igual ao original;
    - duas chamadas simultâneas de `consumeOauthState` para o mesmo state resultam em exatamente uma vitória;
    - `deleteStaleOauthFlows` apaga só as linhas certas.
- [ ] **Step 2:** rodar os testes. Esperado: FAIL.
- [ ] **Step 3: implementar e ligar em `oauth.ts`.**
  - Todas as rotas `/connect` e `/callback` passam a usar o serviço.
  - YouTube e GA4: o `/connect` cria o par PKCE, guarda o verifier no state e manda `code_challenge` e `code_challenge_method=S256`. O callback envia o `code_verifier` na troca do código.
  - X: troque `code_challenge=state` com `method=plain` pelo par `S256`, e use na troca o verifier guardado.
- [ ] **Step 4:** rodar os testes novos, `pnpm --filter @workspace/api-server run test` e `test:live` (os testes de OAuth existentes continuam verdes), e `pnpm run build`. Esperado: PASS.
- [ ] **Step 5:** commit com a mensagem `feat(api): persistent oauth flows and S256 PKCE`.

---

### Task 3: Serviço de ciclo de vida: renovação na hora do uso

**Files:**
- Create: `artifacts/api-server/src/services/tokenLifecycle.ts`
- Create: `artifacts/api-server/src/services/refreshers/google.ts`
- Modify: `artifacts/api-server/src/services/workspaceData.ts`
- Modify: os consumidores em segundo plano que leem tokens (sincronização agendada, alertas, coleta). Encontre-os com `grep -rn "getWorkspaceToken\|requireConnectedToken" artifacts/api-server/src`.
- Test:
  - `artifacts/api-server/tests/unit/auth/token-lifecycle.test.ts`
  - `artifacts/api-server/tests/integration/auth/token-refresh.live.test.ts`

**Interfaces:**
- Consumes: as colunas novas de `tokensTable`, da Task 1, e `getCreds(platform)`. Exporte `getCreds` de `routes/oauth.ts` ou mova a função para `services/` se precisar evitar import circular.
- Produces:
  - Tipos:
    - `type RefreshResult = { accessToken: string; refreshToken?: string; expiresAt: Date; scope?: string }`;
    - `class PermanentRefreshError extends Error { reason: "revoked" | "refresh_expired" }`;
    - `type Refresher = { marginMs: number; refresh(token: Token, creds: { clientId: string; clientSecret: string }): Promise<RefreshResult> }`.
  - `registerRefresher(platform: string, r: Refresher): void` e `getRefresher(platform: string): Refresher | undefined`.
  - `googleRefresher`, com `marginMs = 5 * 60_000`. Faz `POST https://oauth2.googleapis.com/token` com `grant_type=refresh_token`.
    - Quando o Google responde `invalid_grant`, lança `PermanentRefreshError("revoked")`.
    - Qualquer outra falha (timeout, 5xx, erro de rede) lança um erro comum, que conta como passageiro.
    - O mesmo renovador é registrado para `youtube` e para `ga4`.
  - `type UsableToken = { kind: "ok"; token: Token } | { kind: "needs_reconnect"; reason: string } | { kind: "not_connected" }`.
  - `getUsableToken(workspaceId: string, platform: string, now?: Date): Promise<UsableToken>`. Faz o seguinte:
    1. Lê o token. Se ele não existe ou tem `connected = false`, devolve `not_connected`.
    2. Se o `status` é `needs_reconnect`, devolve isso mesmo, com o motivo gravado.
    3. Se o token não tem `expiresAt`, ou se ainda faltam mais minutos para vencer do que a margem da rede, devolve `ok`.
    4. Se a rede não tem renovador e o token já venceu, grava `needs_reconnect` com o motivo `expired` e devolve esse estado.
    5. Se a rede tem renovador, chama `refreshTokenLocked(id)`.
  - `refreshTokenLocked(tokenId: number, now?: Date): Promise<UsableToken>`. Abre uma transação e faz `SELECT … FOR UPDATE` na linha.
    - Se, depois de obter a trava, o token já estiver fora da margem (outra chamada renovou primeiro), devolve `ok` sem chamar a rede.
    - Em caso de sucesso: grava o novo `accessToken`. Grava o novo `refreshToken` só se a rede mandar um, senão mantém o antigo. Grava `expiresAt`. Grava `scope` só se vier. Coloca `status = active`, `statusReason = null` e `refreshFailures = 0`, e atualiza `lastRefreshedAt` para agora.
    - Em caso de `PermanentRefreshError`: grava `needs_reconnect` com o motivo do erro.
    - Em caso de erro passageiro: soma 1 em `refreshFailures` e devolve `ok`, com o token atual se ele ainda não venceu, ou `needs_reconnect` sem gravar nada se já venceu. O status gravado continua `active`.
  - `requireConnectedToken(workspaceId, platform, res)`, em `workspaceData.ts`: passa a usar `getUsableToken`.
    - `not_connected`: responde 404 `not_connected`, como hoje.
    - `needs_reconnect`: responde 409 `{ error: "needs_reconnect", platform, reason }`.
  - Os consumidores em segundo plano usam `getUsableToken`. Quando o resultado não é `ok`, registram um `logger.info` com a rede, o workspace e o motivo, e pulam aquela conexão sem lançar erro.

- [ ] **Step 1: escrever os testes que falham.**
  - Unitários, com o `fetch` simulado:
    - um token a 4 minutos de vencer é renovado; um a 6 minutos não é;
    - a resposta do Google sem `refresh_token` mantém o antigo (ponto de atenção 1);
    - `invalid_grant` lança `PermanentRefreshError` com o motivo `revoked`;
    - uma resposta 503 ou um timeout lança um erro comum.
  - Live, com o Postgres:
    - 5 chamadas simultâneas de `getUsableToken` num token vencido fazem exatamente **1** chamada ao endpoint de token do Google;
    - `invalid_grant` grava `status = 'needs_reconnect'` e `status_reason = 'revoked'`, e a chamada seguinte não chama a rede;
    - um erro passageiro deixa `status = 'active'` e `refresh_failures = 1`;
    - um token `tiktok` vencido, sem renovador, vira `needs_reconnect` com o motivo `expired`;
    - uma rota de dados do YouTube com o token em `needs_reconnect` responde 409 com o corpo exato das restrições globais.
- [ ] **Step 2:** rodar os testes. Esperado: FAIL.
- [ ] **Step 3:** implementar e registrar o renovador do Google na inicialização do módulo.
- [ ] **Step 4:** rodar os testes novos, a suíte do api-server (unit e live) e `pnpm run build`. Esperado: PASS.
- [ ] **Step 5:** commit com a mensagem `feat(api): on-use token refresh with row lock, Google refresher`.

---

### Task 4: Varredura agendada

**Files:**
- Create: `artifacts/api-server/src/services/tokenSweep.ts`
- Modify: `artifacts/api-server/src/index.ts`. Inicie a varredura depois do `listen`.
- Test: `artifacts/api-server/tests/integration/auth/token-sweep.live.test.ts`

**Interfaces:**
- Consumes:
  - `getRefresher` e `refreshTokenLocked`, da Task 3;
  - `deleteStaleOauthFlows`, da Task 2.
- Produces:
  - `runTokenSweep(now?: Date): Promise<{ ran: boolean; refreshed: number; failed: number; markedReconnect: number; flowsDeleted: number }>`.
    - Abre uma transação com `pg_try_advisory_xact_lock(<constante>)`. Se não obtiver a trava, devolve `ran: false`.
    - Seleciona os tokens com `status = 'active'`, `refresh_token` presente, um renovador registrado e `expires_at < now + margem da rede + 15 minutos`. Processa um lote limitado.
    - Para cada token, chama `refreshTokenLocked`. Um erro numa conexão nunca interrompe as outras.
    - Ao fim, chama `deleteStaleOauthFlows`.
  - `startTokenSweep(): () => void`. Executa uma vez na inicialização e depois a cada 15 minutos, e devolve uma função que para a varredura.
    - Não inicia quando `TOKEN_SWEEP_DISABLED=1` ou quando `NODE_ENV=test`.
    - Um erro dentro de uma execução vai para o log e nunca derruba o processo.

- [ ] **Step 1: escrever os testes que falham.** Todos são live, com o renovador do Google simulado:
  - renova só os tokens dentro da janela: um a 10 minutos de vencer é renovado, um a 2 horas não é;
  - ignora tokens `needs_reconnect` e tokens sem `refresh_token`;
  - com o Google simulado lançando 503 para um token e respondendo OK para outro, o primeiro termina `active` com `refresh_failures = 1` e o segundo termina renovado (ponto de atenção 4);
  - com a trava segurada por outra conexão, `runTokenSweep` devolve `ran: false` e não chama a rede;
  - apaga as linhas antigas da `oauth_flows`.
- [ ] **Step 2:** rodar os testes. Esperado: FAIL.
- [ ] **Step 3:** implementar e chamar `startTokenSweep()` em `index.ts`.
- [ ] **Step 4:** rodar os testes, a suíte do api-server e `pnpm run build`. Esperado: PASS.
- [ ] **Step 5:** commit com a mensagem `feat(api): scheduled token sweep with advisory lock`.

---

### Task 5: Rotas: erros por redirecionamento, status ampliado e desconexão segura

**Files:**
- Modify: `artifacts/api-server/src/routes/oauth.ts` (`/connect` e todos os `/callback`)
- Modify: `artifacts/api-server/src/routes/auth.ts` (`/auth/status` e `/auth/:platform/disconnect`)
- Modify: `lib/api-spec/openapi.yaml` (`PlatformAuthStatus`). Depois rode `pnpm --filter @workspace/api-spec run codegen`.
- Test:
  - `artifacts/api-server/tests/integration/auth/oauth/connect-errors.test.ts`
  - `artifacts/api-server/tests/integration/auth/status-and-disconnect.live.test.ts`

**Interfaces:**
- Consumes: os serviços das Tasks 2 e 3.
- Produces:
  - **`GET /auth/{p}/connect`.** Qualquer falha responde `302` para `/connections?oauth_status=error&platform=<p>&reason=<código>`, nunca JSON:
    - nonce ausente ou vencido: `flow_expired`;
    - credenciais ausentes: `not_configured`;
    - erro inesperado: `provider_error`.
  - **Todos os `/callback`.** Também redirecionam:
    - `error=access_denied` vindo da rede: `access_denied`;
    - state inválido, vencido ou repetido: `flow_expired`;
    - `assertCanConnect` falhou: `forbidden`;
    - falha na troca do código: `provider_error`.

    O callback do Google, quando dá certo, grava o `refreshToken`, o `expiresAt`, o `scope`, `status = active`, `statusReason = null` e `refreshFailures = 0`.
  - **`PlatformAuthStatus`** ganha três campos obrigatórios:
    - `configured: boolean`, que é `true` quando `getCreds(p)` não é nulo (painel ou `.env`; o GA4 herda do YouTube);
    - `status: "active" | "needs_reconnect" | null`, que é `null` quando a rede não está conectada;
    - `statusReason: string | null`.

    O campo `needsReconnect`, que já existe, passa a ser `true` quando `status === "needs_reconnect"` ou quando faltam escopos. Quando faltam escopos, `statusReason = "scope_missing"`.
  - **`POST /auth/{p}/disconnect`.** Continua funcionando com qualquer `status`.
    - Para `youtube` e `ga4`, chama `POST https://oauth2.googleapis.com/revoke` com o refresh token (ou com o access token, se não houver refresh token). Isso só acontece se a outra rede do par (`youtube` ↔ `ga4`) **não** estiver conectada no mesmo workspace.
    - Uma falha na revogação vai para o log, e a desconexão continua.
    - A resposta ganha `{ revoked: boolean }`.

- [ ] **Step 1: escrever os testes que falham.**
  - `connect-errors.test.ts`:
    - um nonce ausente leva a um redirecionamento com `reason=flow_expired`;
    - credenciais ausentes levam a `reason=not_configured`;
    - um callback com `error=access_denied` leva a `reason=access_denied` (ponto de atenção 3);
    - o mesmo state usado duas vezes leva, na segunda, a `reason=flow_expired` e não a 500 (ponto de atenção 2);
    - nenhuma resposta tem `content-type: application/json`.
  - `status-and-disconnect.live.test.ts`:
    - o status mostra `configured: false` quando não há credenciais;
    - um token em `needs_reconnect` aparece com `status` e `statusReason`;
    - desconectar o `youtube` com o `ga4` conectado não chama a revogação, e com o `ga4` desconectado chama;
    - uma revogação que responde 500 ainda apaga a linha e responde 200 (ponto de atenção 5);
    - um `viewer` recebe 403 ao tentar desconectar.
- [ ] **Step 2:** rodar os testes. Esperado: FAIL.
- [ ] **Step 3:** implementar, atualizar o OpenAPI e rodar o codegen.
- [ ] **Step 4:** rodar os testes, a suíte do api-server, `pnpm run build` e a suíte Playwright, cujo `connections.spec` simulado precisa dos campos novos. Esperado: PASS.
- [ ] **Step 5:** commit com a mensagem `feat(api): redirect-based oauth errors, richer status, safe disconnect`.

---

### Task 6: Front: cards de conexão, avisos e `PlatformGate`

**Files:**
- Create: `artifacts/social-meta-collector/src/lib/connection-messages.ts`
- Modify:
  - `artifacts/social-meta-collector/src/pages/connections.tsx`
  - `artifacts/social-meta-collector/src/components/connect-platform.tsx`
- Test: `playwright/specs/connections.spec.ts`. Amplie o arquivo e mantenha o `/auth/status` simulado.

**Interfaces:**
- Consumes: os campos `configured`, `status` e `statusReason` do hook `useGetAuthStatus` gerado, e a resposta 409 da Task 3.
- Produces:
  - `connectionMessage(reason: string | null | undefined): string`. É um mapa de todos os códigos (`revoked`, `refresh_expired`, `expired`, `scope_missing`, `flow_expired`, `not_configured`, `access_denied`, `forbidden`, `provider_error`) para frases em português com orientação de recuperação. Um código desconhecido cai numa frase genérica. Exemplo fixado pela spec: `revoked` vira "O Google encerrou o acesso desta conta. Conecte de novo para continuar." Para redes que não são do Google, use o nome da rede no lugar de "Google" (aceite o nome da plataforma como segundo parâmetro opcional).
  - **Card, por estado:**

    | Estado | O que o card mostra |
    |---|---|
    | `!configured` | "Rede ainda não disponível", sem botão. Para `user.role === "admin"`, mostra também um link que abre "Configuração do app". |
    | Configurada, sem conexão | "Conectar" |
    | `status === "active"` | "Conectado", o nome da conta e "Desconectar" |
    | `status === "needs_reconnect"` | `connectionMessage(statusReason)`, "Reconectar" e "Desconectar" |

    O aviso "Token expirado" baseado só em `expiresAt` deixa de existir.
  - **Desconectar** abre um `AlertDialog` com o título "Desconectar {Rede}?" e o nome da conta.
    - Para `youtube` e `ga4`, quando a outra rede do par também está conectada, o diálogo diz que o acesso no Google continua ativo para a outra.
    - O botão de confirmação é "Desconectar".
  - **Aviso de erro:** o toast de `?oauth_status=error` usa `connectionMessage(reason)` em vez da mensagem crua.
  - **`PlatformGate`:** com `status === "needs_reconnect"`, mostra `connectionMessage(statusReason)` e um botão "Reconectar" para quem é editor. Não renderiza os dados.
  - As páginas de dados tratam o 409 `needs_reconnect` exatamente como o `PlatformGate`. Para isso, use um helper `isNeedsReconnect(error)` ao lado de `isNotConnected` em `connect-platform.tsx`.

- [ ] **Step 1: escrever os testes que falham** em `connections.spec.ts`:
  - os quatro estados do card aparecem com os textos acima;
  - `/connections?oauth_status=error&platform=youtube&reason=access_denied` mostra a frase em português de `access_denied` e não mostra nenhum texto em inglês;
  - desconectar abre o diálogo, e só a confirmação dispara o `POST` de desconexão;
  - o `PlatformGate` de `/youtube` com `needs_reconnect` mostra "Reconectar" e não mostra os gráficos;
  - o fixture de status inclui `ga4` e `threads`.
- [ ] **Step 2:** rodar `API_PORT=8081 WEB_PORT=5174 pnpm --filter @workspace/playwright-e2e run test -- connections`. Esperado: FAIL.
- [ ] **Step 3:** implementar.
- [ ] **Step 4:** rodar a suíte Playwright inteira e `pnpm run build`. Esperado: PASS.
- [ ] **Step 5:** commit com a mensagem `feat(web): connection cards with states, pt-BR errors, confirm disconnect`.

---

### Task 7: Script de desenvolvimento, documentação e validação manual

**Files:**
- Create: `artifacts/api-server/scripts/force-expire-token.ts`
- Modify: `artifacts/api-server/package.json`. Crie o script `dev:force-expire`, que roda o arquivo com `node --env-file-if-exists=../../.env --experimental-strip-types`.
- Modify: `README.md`, na seção de conexões. Se a seção não existir, crie-a.
- Modify: `.env.example`. Acrescente `TOKEN_SWEEP_DISABLED`.

**Interfaces:**
- Produces: `pnpm --filter @workspace/api-server run dev:force-expire -- --workspace <id> --platform youtube`.
  - O comando faz apenas `UPDATE tokens SET expires_at = now() - interval '1 minute'` na linha indicada e imprime quantas linhas mudou.
  - Ele não apaga nada, se recusa a rodar com `NODE_ENV=production` e exige os dois argumentos.

- [ ] **Step 1:** implementar o script e testar à mão num token de teste. Esperado: "1 linha atualizada".
- [ ] **Step 2:** escrever o README em português:
  - como configurar o app da rede pelo painel "Configuração do app";
  - a URL de callback `{APP_BASE_URL}/api/auth/{rede}/callback`;
  - o aviso de que um app do Google em modo de teste exige reconexão a cada 7 dias;
  - o roteiro de validação manual: conectar o YouTube, ver os dados, rodar `dev:force-expire`, recarregar a página, confirmar que os dados continuam e que `last_refreshed_at` mudou.
- [ ] **Step 3:** rodar a suíte inteira do api-server (unit e live), a suíte Playwright e `pnpm run build`. Esperado: tudo verde.
- [ ] **Step 4:** commit com a mensagem `chore: force-expire dev script and connections docs`.
