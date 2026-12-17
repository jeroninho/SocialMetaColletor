# Conexões, parte 1: ciclo de vida dos tokens, validado no YouTube

**Data:** 2026-12-14
**Status:** rascunho para aprovação
**Branch:** `feat/connections` (minha decisão), criada a partir de `feat/frontend-redesign`, que ainda não foi integrada.

## 1. Intenção

Cada pessoa precisa conseguir conectar as suas redes sociais clicando em "Conectar", autorizando na própria rede e voltando conectada, como acontece na MLABS. Depois disso, a conexão deve continuar funcionando até a pessoa tirar o acesso.

Hoje isso falha por três motivos:

- **Nenhum token é renovado.** O YouTube e o GA4 caem em 1 hora, o X em 2 horas e o TikTok em 24 horas.
- **O andamento do login fica só na memória do servidor.** Um reinício no meio do login faz a conexão falhar.
- **Os erros aparecem crus.** Às vezes o usuário vê uma página JSON em inglês, e o botão "Conectar" aparece mesmo quando o app da rede nem foi configurado.

O trabalho foi dividido em partes, por decisão do usuário. Esta parte 1 constrói a base que vale para todas as redes e a valida de ponta a ponta no YouTube, a única rede que já tem um app criado: "YoutubeSocialColletor", no Google Cloud, em modo de teste, com a URL de redirecionamento já corrigida.

**Roadmap das partes seguintes, fora deste documento:**

- parte 2: Meta, ou seja, Facebook pelo token de Página, Instagram migrado da API desligada e Threads;
- parte 3: TikTok;
- parte 4: X;
- parte 5: LinkedIn;
- depois: o pedido de aprovação em cada plataforma.

## 2. Metas, não-metas e anti-metas

**Metas:**

1. O dono da plataforma configura o app de cada rede uma única vez pelo painel "Configuração do app", que já existe e só o admin vê. Isso não passa pelo `.env`. O usuário final só vê o botão "Conectar".
2. O botão "Conectar YouTube" leva à tela de permissões do Google e volta para "Conexões" com a conta conectada.
3. Um token do YouTube ou do GA4 se mantém válido sozinho, sem o usuário perceber: renova na hora do uso e também por uma varredura agendada.
4. Quando a renovação não for possível, porque o acesso foi revogado, a senha foi trocada ou o refresh token expirou, a conexão aparece como "Precisa reconectar", com o motivo em português. Nunca aparece como uma tela quebrada.
5. Um login de rede em andamento sobrevive a um reinício do servidor e funciona com mais de uma instância.
6. Todo erro do fluxo volta para a tela de Conexões com uma mensagem em português. Nenhuma página JSON aparece para o usuário.
7. O botão "Conectar" só aparece para redes cujo app está configurado. Nas outras, o card diz "Rede ainda não disponível".
8. Desconectar pede confirmação, funciona mesmo com o token vencido e revoga o acesso na própria rede, quando ela permite.

**Não-metas desta parte:**

- O fluxo de renovação de Meta, TikTok, X e LinkedIn. A estrutura fica pronta para elas, mas cada uma entra na sua própria parte.
- A migração do Instagram. É da parte 2.
- A tela de "colar token" para o admin. Fica para uma parte posterior, porque o foco agora é simular a experiência do usuário final.
- O pedido de aprovação do app no Google.
- Aviso por e-mail. Nesta parte o aviso fica só na tela.

**Anti-metas, que seriam fracasso mesmo funcionando:**

- Credenciais ou tokens aparecerem em log, em resposta da API ou no front.
- Duas renovações simultâneas do mesmo token, uma sobrescrevendo a outra. Isso é fatal para redes que trocam o refresh token a cada uso, como o X e o TikTok.
- A varredura derrubar ou travar o servidor quando uma rede estiver fora do ar.
- Um erro passageiro da rede, como timeout ou erro 5xx, marcar a conexão como "Precisa reconectar".

## 3. Restrições

- **Pilha:** o que já existe. Express 5, Drizzle e Postgres (Supabase) em `artifacts/api-server` e `lib/db`; React em `artifacts/social-meta-collector`. O Redis é opcional no projeto, então esta parte **não pode depender dele**.
- **Mudanças de banco:** pelo fluxo de migrations do Drizzle que já existe em `lib/db` (`generate` e `migrate`). Os usuários de teste do banco não podem ser apagados.
- **Criptografia:** os tokens continuam criptografados com o `TOKEN_SECRET`. O refresh token novo também é criptografado.
- **App do Google em modo de teste:** o Google invalida o refresh token a cada 7 dias. Até a aprovação, a reconexão semanal é esperada e deve aparecer como "Precisa reconectar", sem erro.
- **Toda leitura de token já passa por um ponto único:** `services/workspaceData.ts`, nas funções `getWorkspaceToken` e `requireConnectedToken`, que têm 23 usos. A renovação na hora do uso entra nesse ponto.
- **Workspaces:** o token pertence ao workspace, com uma conta por rede. A permissão para conectar continua sendo `editor` ou acima.

## 4. Abordagens consideradas

A pergunta era como a renovação deve acontecer.

- **A. Renovação na hora do uso, mais uma varredura agendada. Escolhida pelo usuário.** Antes de usar o token, o sistema confere a validade e renova se estiver perto de vencer. Uma tarefa periódica renova o que está para vencer, inclusive os tokens de 60 dias que ninguém usa por semanas. É o padrão das ferramentas do mercado.
- **B. Só a varredura agendada.** É mais simples, mas se a tarefa atrasar, uma chamada pega o token vencido e falha.
- **C. Só na hora do uso.** É a mais simples, mas uma conta parada por mais de 60 dias perde o token de longa duração da Meta.

**Armazenamento do andamento do login:** escolhi o Postgres, e não o Redis, porque o Redis é opcional no projeto. É uma decisão minha, não do usuário.

## 5. Desenho

### 5.1 Banco de dados

**Tabela `tokens`: colunas novas.**

| Coluna | Tipo | Uso |
|---|---|---|
| `status` | texto: `active` ou `needs_reconnect` | estado da conexão |
| `status_reason` | texto, nulo | código do motivo, por exemplo `revoked`, `refresh_expired`, `scope_missing` |
| `last_refreshed_at` | timestamp, nulo | data da última renovação bem-sucedida |
| `refresh_failures` | inteiro, padrão 0 | falhas passageiras seguidas, para a espera crescente entre tentativas |

**Tabela nova `oauth_flows`.** Substitui os dois `Map` em memória de `routes/oauth.ts`.

| Coluna | Uso |
|---|---|
| `id` (texto, PK) | o próprio nonce ou state, aleatório, com 24 bytes ou mais |
| `kind` | `nonce` ou `state` |
| `platform` | nulo para `nonce` |
| `user_id`, `workspace_id` | quem iniciou o login |
| `code_verifier` | PKCE, criptografado; nulo quando a rede não usa PKCE |
| `expires_at` | 5 minutos para nonce e 10 minutos para state, como hoje |
| `consumed_at` | uso único: o consumo é um `UPDATE … WHERE consumed_at IS NULL AND expires_at > now() RETURNING` atômico |

A varredura apaga as linhas vencidas ou já consumidas com mais de 1 dia.

### 5.2 Serviço de ciclo de vida dos tokens

Fica num módulo novo do api-server, por exemplo `services/tokenLifecycle.ts`:

- **`getUsableToken(workspaceId, platform)`.** Devolve o token pronto para uso.
  - Se o token vence dentro da margem da rede, renova antes de devolver.
  - Se está `needs_reconnect`, devolve um estado "precisa reconectar", e não o token.
  - `requireConnectedToken` passa a usá-la e responde 409 `needs_reconnect`, com o motivo, em vez de chamar a rede com um token morto.
- **Registro de renovadores por rede**, no formato `platform → refresh(token) → {accessToken, refreshToken?, expiresAt, scope?}`.
  - Nesta parte, só o Google: YouTube e GA4, com `grant_type=refresh_token` em `https://oauth2.googleapis.com/token`.
  - As redes sem renovador registrado não são renovadas. Quando vencem, passam a `needs_reconnect` (ver 5.7).
- **Uma renovação de cada vez, por conexão.** A renovação roda numa transação que trava a linha (`SELECT … FOR UPDATE`).
  - Quem chega enquanto outra renovação está em andamento espera e relê o token já renovado. Assim nunca acontecem duas chamadas à rede.
  - Isso vale entre instâncias, porque a trava é do banco.
- **Margem para renovar:** o token renova quando faltam menos de 5 minutos para vencer, no caso do Google. A margem é por rede, porque os tokens de 60 dias vão usar 7 dias.
- **Como cada falha é tratada:**

  | Resposta da rede | Resultado |
  |---|---|
  | `invalid_grant` ou equivalente | `needs_reconnect`, com o motivo `revoked` ou `refresh_expired` |
  | Timeout, 5xx ou rede fora | continua `active`, soma 1 em `refresh_failures` e tenta de novo na próxima varredura, com espera crescente |
  | Sucesso | grava o token novo e o refresh token novo, se veio, zera `refresh_failures` e atualiza `last_refreshed_at` |

- **Log:** registra a rede, o workspace e o resultado, nunca o token.

### 5.3 Varredura agendada

- Roda dentro do api-server: na inicialização e depois a cada 15 minutos.
- Usa um advisory lock do Postgres para que só uma instância execute por vez.
- Seleciona os tokens `active`, com refresh token e um renovador registrado, cujo `expires_at` cai dentro da margem da rede mais o intervalo da varredura. Renova cada um pelo mesmo caminho da seção 5.2.
- Processa um lote limitado por rodada, com timeout por chamada. Um erro numa conexão não interrompe as outras.
- Também limpa a `oauth_flows`.
- Pode ser desligada por variável de ambiente nos testes.

### 5.4 Fluxo de conexão: botão, nonce, state e callback

- O fluxo continua o mesmo de hoje:
  1. O botão "Conectar" chama `POST /api/auth/connect-nonce`.
  2. O navegador vai para `GET /api/auth/{rede}/connect?nonce=…`.
  3. A rota redireciona para a tela de permissões da rede.
  4. A rede chama `GET /api/auth/{rede}/callback`.
- A diferença é que o nonce e o state passam a viver na `oauth_flows`, com uso único atômico.
- **PKCE:**
  - YouTube e GA4 passam a usar PKCE com `S256`, que o Google aceita.
  - No X, o PKCE atual coloca o verifier no próprio state, o que anula a proteção. Ele é corrigido aqui para `S256`, com o verifier guardado na `oauth_flows`. A correção é pequena e é de segurança, por isso não espera a parte 4.
- **Erros no `/connect`** (nonce ausente ou vencido, app não configurado, falha inesperada): redirecionam para `/connections?oauth_status=error&platform=…&reason=<código>`, em vez de devolver JSON.
- **Callback:** todo erro usa o mesmo formato de redirecionamento, com um código de motivo. O front traduz o código para português. O texto em inglês da rede não é mostrado ao usuário.
- **Callback do Google:** grava o refresh token (já pedido com `access_type=offline` e `prompt=consent`), o `expires_at`, o `scope` e `status=active`. Também zera o `status_reason`, de modo que reconectar resolve um `needs_reconnect`.

### 5.5 Status e interface

- **`GET /api/auth/status`** passa a devolver, por rede:
  - `configured`: se o app da rede foi configurado;
  - `status` e `statusReason`;
  - `expiresAt`, que já existe.
- **Cards na tela de Conexões:**

  | Situação | O card mostra |
  |---|---|
  | Não configurada | "Rede ainda não disponível", sem botão. O admin vê um atalho para "Configuração do app". |
  | Configurada, não conectada | o botão "Conectar" |
  | Conectada | "Conectado", com o nome da conta e "Desconectar" |
  | Precisa reconectar | o motivo em português, "Reconectar" e "Desconectar" |

- **Um token vencido mas renovável não é mostrado como vencido.** O aviso "Token expirado" só aparece quando o status é `needs_reconnect`.
- **`PlatformGate`:** com `needs_reconnect`, mostra o pedido de reconexão no lugar dos dados, em vez de deixar a página quebrar.
- **Desconectar:**
  - Abre uma confirmação com o nome da rede e da conta.
  - Na rota `POST /api/auth/{rede}/disconnect`, revoga o token no Google (`https://oauth2.googleapis.com/revoke`). Se a revogação falhar, a desconexão segue mesmo assim.
  - Apaga a linha do token e limpa os caches, como hoje.
- **Mensagens de erro:** um mapa de código para texto em português, com uma frase de recuperação. Por exemplo: "O Google encerrou o acesso desta conta. Conecte de novo para continuar."

### 5.6 Verificação

- **Testes unitários:**
  - margem de renovação;
  - classificação das falhas: permanente vira `needs_reconnect`, passageira continua `active` e soma 1 em `refresh_failures`;
  - renovador do Google, com a chamada HTTP simulada;
  - PKCE `S256`.
- **Testes de integração com Postgres:**
  - duas chamadas simultâneas a `getUsableToken` resultam numa única renovação;
  - nonce e state sobrevivem a um "reinício", recriando o módulo, e são de uso único;
  - a varredura renova só o que está na janela e respeita o advisory lock;
  - `invalid_grant` marca `needs_reconnect` e reconectar zera esse estado.
- **Playwright, com o `/auth/status` simulado:**
  - os quatro estados de card;
  - o erro do callback vira um aviso em português;
  - a confirmação de desconexão;
  - o `PlatformGate` com `needs_reconnect`.
- **Validação manual pelo usuário:**
  1. Configurar o app no painel.
  2. Conectar o YouTube.
  3. Ver os dados.
  4. Forçar o vencimento com um script de desenvolvimento que coloca o `expires_at` no passado, sem apagar nada.
  5. Confirmar que os dados continuam aparecendo e que `last_refreshed_at` mudou.
- A suíte existente continua verde, e `pnpm run build` passa.

### 5.7 Casos de borda decididos (após a revisão do construtor)

- **O YouTube e o GA4 compartilham o mesmo app e a mesma conta Google.** No Google, revogar o acesso encerra a autorização das duas. Por isso:
  - quem desconecta uma delas só revoga no Google se a outra não estiver conectada no mesmo workspace;
  - se a outra estiver conectada, apenas apaga a própria linha, e a confirmação avisa isso.
- **A coluna `connected` continua existindo, com o significado "existe uma conta ligada".** A saúde da conexão fica em `status`.
  - Migração: todas as linhas existentes recebem `status = active`.
  - Na primeira leitura, `getUsableToken` corrige as linhas que já estão vencidas e que não têm como renovar.
- **Redes sem renovador nesta parte (Meta, TikTok, X):** se o token já venceu, `getUsableToken` marca `needs_reconnect` com o motivo `expired`, em vez de chamar a rede com um token morto. Isso deixa o comportamento igual para todas as redes, conforme a meta 4. Enquanto o token não vence, nada muda.
- **`configured` vale `true` quando existem credenciais em qualquer origem** que o `getCreds` já aceita: o painel ou o `.env`. As credenciais continuam globais, uma por rede. O GA4 herda as do YouTube e, portanto, conta como configurado. A meta 1 trata de como o dono configura, não remove o `.env`. O atalho para o painel aparece só para quem tem `role = admin`.
- **Tarefas em segundo plano que leem tokens** (sincronização agendada, alertas e coleta): recebem o estado `needs_reconnect` e pulam aquela conexão, com um log, sem gerar erro. Elas não chamam a rede.
- **Ambiente de execução:** a API roda como um processo contínuo, igual ao agendador de sincronização que já usa `setInterval`. Por isso a varredura roda dentro do processo.
  - A exclusão entre instâncias usa um advisory lock **no nível da transação** (`pg_try_advisory_xact_lock`), que funciona também com o pooler do Supabase em modo transação.
  - A função da varredura fica exportável, para que um endpoint chamado por cron possa ser criado no futuro, se a API for para um ambiente serverless.
- **`oauth_flows.workspace_id` é chave estrangeira com `on delete cascade`.** A checagem `assertCanConnect` continua no callback.
- **PKCE do X:** a correção é coberta por teste de integração com a rede simulada. A verificação de ponta a ponta com uma conta real fica para a parte 4, porque ainda não existe app do X.

## 6. Decisões que tomei (o usuário pode corrigir)

- O andamento do login fica no Postgres, e não no Redis, porque o Redis é opcional.
- A varredura roda a cada 15 minutos. A margem do Google é de 5 minutos, e a dos tokens de 60 dias será de 7 dias.
- A correção do PKCE do X entra nesta parte, por segurança. O resto do X fica na parte 4.
- O aviso de "Precisa reconectar" fica só na tela. O aviso por e-mail fica para depois.
- A tela de "colar token" fica para uma parte posterior.
- A branch nova sai de `feat/frontend-redesign`, porque o redesign ainda não foi integrado e esta parte mexe nas mesmas telas.
- Todos os casos de borda da seção 5.7.

## 7. O que fica com quem implementar

- Os nomes exatos dos arquivos e funções, seguindo os padrões do api-server.
- O texto final das mensagens em português, seguindo o tom do app.
- O tamanho do lote e os timeouts da varredura.
- A forma do script de desenvolvimento que força o vencimento.
