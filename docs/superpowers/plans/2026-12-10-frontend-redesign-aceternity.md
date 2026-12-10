# Redesenho do front com Aceternity — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** dar ao front a identidade "Um só símbolo" (o "—" azul): landing nova, login novo, navegação nova (navbar escura, dock mobile, sidebar logada) e telas internas retematizadas, sem quebrar nada do que existe.

**Architecture:** a base continua React + Vite + Tailwind v4 + shadcn, em `artifacts/social-meta-collector`. A identidade entra por tokens CSS (`src/index.css`), então os componentes `ui/` herdam sozinhos. Os componentes Aceternity gratuitos são instalados pelo registro shadcn. Os Pro são recriados do zero com framer-motion, em `src/components/landing/` e `src/components/app-shell/`. A verificação é feita pelos testes Playwright de `playwright/specs` e pelos scripts do skill `design-taste-frontend`.

**Tech Stack:** React 19, Vite, Tailwind v4, shadcn (new-york), framer-motion, wouter, TanStack Query, Playwright.

**Spec:** [docs/superpowers/specs/2026-12-10-frontend-redesign-aceternity-design.md](../specs/2026-12-10-frontend-redesign-aceternity-design.md). Leia junto com este plano; ele é a autoridade.

**Branch:** `feat/frontend-redesign`, criada a partir de `feat/workspaces`.

## Restrições globais

- **Fonte única:** Schibsted Grotesk. Inter, Fraunces, Space Grotesk e JetBrains Mono saem do `index.html` e do CSS. Monospace fica só em `<pre>`/`<code>`.
- **Cores claras:** fundo `#ffffff`, superfície `#f4f4f4`, tinta `#111111`, texto secundário `#6b6b6b`, destaque `#1a4be0` (tinta sobre ele: `#ffffff`). No escuro: fundo `#111111`, superfície um passo acima, tinta `#ffffff`, destaque `#1a4be0` clareado só o necessário para contraste AA.
- **Display, só na landing e no login:** peso 800, tracking -0.05em, entrelinha 0.88. Títulos no app: 600 ou 700 com tracking normal. No máximo cinco tamanhos de texto por página.
- **O "—":** uma barra horizontal com pontas totalmente arredondadas, azul chapado. É o mesmo formato do botão principal (pílula).
- **Proibido na landing e no login:** gradiente, brilho, sombra em elemento parado, vidro ou desfoque, eyebrow, monospace decorativo, numeração 01/02, fileira de cards com ícone, violeta ou índigo, palavra de destaque estilizada no título.
- **Títulos:** no máximo duas linhas em 1440, 768 e 390px. Texto corrido com 16px ou mais, na tinta cheia.
- **Movimento:** só `transform` e `opacity`. Com `prefers-reduced-motion`, todo o conteúdo continua visível.
- **Dados:** nenhum depoimento, logo de cliente, número de usuários ou imprensa inventado. Os números dos trechos de interface são ilustrativos e ficam dentro de elementos `data-ui`.
- **Contato:** `mailto:mateusjeronimoferreira@gmail.com`, com assunto e corpo em português, codificados com `encodeURIComponent`.
- **Aceternity Pro:** sem licença. Se a instalação pedir licença, o componente é recriado do zero, nunca copiado. Cada arquivo recriado começa com o comentário `// Referência: Aceternity <nome> (recriado, sem código Pro)`.
- **Não pode quebrar:**
  - os `data-testid` `tab-login`, `tab-register`, `button-submit`;
  - a validação segura de `next` (`getSafeNext`);
  - o carregamento e o erro do workspace;
  - o seletor de workspace;
  - o link "Membros" só para o dono;
  - `clearSession()`;
  - `ConnectPlatform` e `PlatformGate`;
  - `can("editor")`.
- **Ao fim de cada tarefa:** `pnpm run build` passando e os specs Playwright da tarefa verdes. Commit com a linha `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Pontos de atenção na revisão

1. **Título do hero em 390px.** Precisa caber em duas linhas sem estourar a tela. O teste está na Task 5.
2. **`prefers-reduced-motion`.** Nenhuma seção pode ficar invisível (opacidade 0) quando o movimento está reduzido. O teste está na Task 5.
3. **Sidebar no mobile (390px).** O seletor de workspace e o link "Membros" (só para o dono) precisam funcionar dentro da gaveta. O teste está na Task 3.
4. **`/login?mode=register&next=//evil.com`.** Deve abrir o cadastro e, depois de entrar, ir para `/dashboard`, nunca para um domínio externo. O teste está na Task 4.
5. **Contato com acentos, `&` e quebras de linha.** O mailto precisa sair corretamente codificado. O teste está na Task 7.

---

### Task 1: Linha de base dos testes de navegador

**Files:**
- Modify: `playwright/specs/*.spec.ts`, `playwright/fixtures/test-user.ts` (se necessário)

**Interfaces:**
- Produces: a suíte Playwright verde contra a UI atual (pós-workspaces), que serve de rede de segurança para as tarefas seguintes.
- Comandos:
  - `pnpm --filter @workspace/playwright-e2e exec playwright install chromium` (uma vez);
  - `pnpm --filter @workspace/playwright-e2e run test`.

- [ ] **Step 1:** criar a branch: `git checkout -b feat/frontend-redesign` (a partir de `feat/workspaces`).
- [ ] **Step 2:** rodar a suíte. Esperado: algumas falhas, porque os specs foram escritos antes dos workspaces: o dashboard não mostra mais dados falsos, aparece o seletor de workspace etc. Registre cada falha no relatório.
- [ ] **Step 3:** ajustar os specs para o comportamento atual. Corrija o spec, não a aplicação. Exemplos:
  - um workspace novo mostra os botões "Conectar …";
  - "Sair" continua existindo.
  - Se o spec revelar um bug real da aplicação, pare e relate, sem corrigir.
  - As portas 8080 e 5173 podem estar ocupadas por servidores do usuário: use `API_PORT=8081 WEB_PORT=5174`, nunca mate processos alheios. Confira se o proxy do Vite respeita `API_PORT`.
- [ ] **Step 4:** rodar a suíte. Esperado: tudo verde.
- [ ] **Step 5:** commit `test(e2e): align browser specs with workspaces UI`.

---

### Task 2: Fundação: tokens, fonte, registro e classificação dos componentes

**Files:**
- Modify: `artifacts/social-meta-collector/index.html` (fontes), `src/index.css` (tokens claro e escuro, tipografia base), `components.json` (adicionar `"registries": { "@aceternity": "<URL do registro conforme a doc pública da Aceternity>" }`)
- Create: `playwright/specs/theme.spec.ts`, `docs/superpowers/notes/aceternity-components.md`

**Interfaces:**
- Produces:
  - variáveis CSS: `--background`, `--foreground`, `--primary` = `#1a4be0` no claro, `--muted-foreground` = `#6b6b6b`, `--app-font-sans` = `'Schibsted Grotesk', system-ui, sans-serif`;
  - a classe utilitária `.motif` (barra "—": `border-radius: 9999px`, `background: var(--primary)`);
  - a classe `.display` (peso 800, tracking -0.05em, entrelinha 0.88);
  - o arquivo `aceternity-components.md`, com a tabela "componente | gratuito/Pro | instalado/recriado | caminho".

- [ ] **Step 1: escrever o teste que falha**, `theme.spec.ts`:
  - em `/login`, `getComputedStyle(document.body).fontFamily` contém `Schibsted Grotesk`;
  - `document.fonts.check("16px 'Schibsted Grotesk'")` é `true` depois de `document.fonts.ready`;
  - a lista de `document.fonts` não contém `Inter` nem `Fraunces`;
  - o valor computado de `--primary` no `:root` equivale a `#1a4be0`;
  - com a classe `dark` no `<html>`, o fundo do body é `rgb(17, 17, 17)`.
- [ ] **Step 2:** rodar `pnpm --filter @workspace/playwright-e2e run test theme`. Esperado: FAIL.
- [ ] **Step 3: implementar** tokens e fonte conforme as restrições globais, incluindo a paleta escura. Garanta o contraste AA do link azul no escuro e registre o tom escolhido no relatório.
- [ ] **Step 4: classificar os 7 componentes.** Para cada um, rode `npx shadcn@latest add @aceternity/<nome>` (com `--yes` se precisar, e no diretório do app):
  - os que instalarem sem licença ficam instalados;
  - os que pedirem licença ou falharem por autorização são desfeitos (sem arquivos parciais).
  - Componentes: `navbar-dark-shadow`, `floating-dock-demo`, `sidebar-demo`, `playful-hero-section`, `login-form-with-gradient`, `contact-with-dither-image`, `multi-level-features-with-illustrations`.
  - Preencha `aceternity-components.md`. Troque `next/image` por `<img>` e `next/link` pelo `Link` do wouter em tudo o que foi instalado.
- [ ] **Step 5:** rodar `theme.spec` e a suíte inteira, mais `pnpm run build`. Esperado: tudo PASS.
- [ ] **Step 6:** commit `feat(web): direction C tokens, Schibsted Grotesk, Aceternity registry`.

---

### Task 3: Moldura da área logada: sidebar

**Files:**
- Create:
  - `src/components/app-shell/app-sidebar.tsx`: adaptação da `sidebar-demo` instalada, ou recriação se ela for Pro;
  - `playwright/specs/app-shell.spec.ts`.
- Modify: `src/components/layout.tsx`, para usar `AppSidebar`. Mantêm-se o bloqueio até haver workspace ativo, o estado de erro com retry e o `clearSession` no logout.

**Interfaces:**
- Consumes:
  - `useWorkspace()` → `{ workspaces, active, setActive, can, refresh }`;
  - `useAuth()` → `{ user, logout }`;
  - `WorkspaceSwitcher` (`src/components/workspace-switcher.tsx`).
- Produces: `AppSidebar({ children }: { children: React.ReactNode }): JSX.Element`.
  - **Desktop:** coluna fixa que expande e recolhe com animação.
  - **Abaixo de 768px:** gaveta aberta por um botão com `aria-label="Abrir menu"`.
  - O seletor de workspace fica no topo.
  - As entradas são as rotas atuais; "Membros" (`/workspace/membros`) só aparece se `active.role === "owner"`.
  - O botão "Sair" chama `logout`.

- [ ] **Step 1: escrever os testes que falham**, `app-shell.spec.ts`. Use a fixture de usuário existente e crie um segundo usuário convidado como leitor via API, como na Task 9 de workspaces.
  - Em 1440px, o dono vê `getByRole("link", { name: "Membros" })`; o leitor não vê.
  - Em 390px:
    - `getByRole("button", { name: "Abrir menu" })` abre a gaveta;
    - dentro dela, o seletor de workspace lista "Pessoal de …";
    - "Membros" aparece para o dono;
    - clicar em "Dashboard" fecha a gaveta e navega.
  - "Sair" leva a `/login`, e `localStorage.getItem("smc_workspace")` passa a ser `null`.
- [ ] **Step 2:** rodar. Esperado: FAIL.
- [ ] **Step 3: implementar.** A superfície segue os tokens: sem sombra nem vidro. A animação de expandir vem da `sidebar-demo`.
- [ ] **Step 4:** rodar `app-shell.spec` e a suíte inteira, mais o build. Esperado: PASS.
- [ ] **Step 5:** commit `feat(web): Aceternity-based app sidebar with mobile drawer`.

---

### Task 4: Login

**Files:**
- Create: `src/components/landing/login-card.tsx` (adaptação ou recriação de `login-form-with-gradient`)
- Modify: `src/pages/login.tsx`, `playwright/specs/auth.spec.ts`

**Interfaces:**
- Consumes: `getSafeNext`, a lógica atual de login, cadastro e Google de `login.tsx`, sem mudar o comportamento.
- Produces:
  - `/login` aceita `?mode=register`, que só define o modo inicial;
  - os `data-testid` `tab-login`, `tab-register` e `button-submit` continuam;
  - não existe botão ou texto "Apple";
  - no lugar do gradiente entra o "—" azul (`.motif`);
  - o título usa `.display`.

- [ ] **Step 1: escrever os testes que falham**, em `auth.spec.ts`:
  - `/login?mode=register` mostra o campo `Seu nome` sem clicar em `tab-register`;
  - `page.getByText(/apple/i)` tem contagem 0;
  - `/login?mode=register&next=//evil.com` → cadastrar → a URL final é `/dashboard`;
  - os specs de login e cadastro existentes continuam passando.
- [ ] **Step 2:** rodar. Esperado: FAIL nos novos.
- [ ] **Step 3: implementar.**
- [ ] **Step 4:** rodar `auth.spec`, a suíte e o build. Esperado: PASS.
- [ ] **Step 5:** commit `feat(web): new login card, no Apple, register via ?mode=register`.

---

### Task 5: Landing: navegação, hero e movimento de assinatura

**Files:**
- Create:
  - `src/components/landing/site-nav.tsx` (adaptação de `navbar-dark-shadow` e `floating-dock-demo`);
  - `src/components/landing/hero.tsx` (recriação ou adaptação de `playful-hero-section`);
  - `src/components/landing/ui-fragments.tsx`;
  - `playwright/specs/landing.spec.ts`.
- Modify: `src/pages/landing.tsx`, que é reescrita. As seções que ainda não existem entram como âncoras vazias, preenchidas nas Tasks 6 e 7.

**Interfaces:**
- Produces:
  - `SiteNav(): JSX.Element`:
    - **a partir de 768px:** barra preta chapada (`#111`) com o wordmark "SocialMetaCollector", os links "Produto" (`#produto`), "Como funciona" (`#como-funciona`), "Contato" (`#contato`) e o botão "Entrar" (`/login`);
    - **abaixo de 768px:** os mesmos destinos num dock flutuante chapado, sem desfoque.
  - `Hero(): JSX.Element`:
    - `<h1>` com o texto `números reais ou nada.`;
    - uma frase de apoio;
    - o botão "Criar conta" → `/login?mode=register`;
    - um "—" azul enorme, cortado pela borda da tela;
    - trechos da interface que se movem (a mecânica "playful"), que reagem ao ponteiro ou ao scroll.
  - Trechos de interface reutilizáveis, todos com `data-ui` e números ilustrativos:
    - `UiWorkspaceSwitcher()`;
    - `UiComparatorRow()`;
    - `UiMetricCard({ label, value }: { label: string; value: string | null })`, que renderiza "—" quando o valor é `null`;
    - `UiMembersList()`.

- [ ] **Step 1: escrever os testes que falham**, `landing.spec.ts`:
  - **Título:** em 1440, 768 e 390px, a altura do `h1` dividida pela entrelinha computada é ≤ 2. Em 390px, `document.documentElement.scrollWidth <= 390`.
  - **Navegação:** em 1440px, a navbar mostra os 3 links e "Entrar"; em 390px os links da navbar não aparecem e o dock aparece com os mesmos destinos.
  - **Botão:** "Criar conta" leva a `/login?mode=register`.
  - **Movimento reduzido:** com `page.emulateMedia({ reducedMotion: "reduce" })`, todo `section` e o `h1` têm opacidade computada `1` depois de rolar até o fim.
  - **Visual:** nenhum elemento da landing tem `background-image` com `gradient`, nem `box-shadow` diferente de `none` em repouso. Ignore os elementos dentro de `[data-ui]`.
- [ ] **Step 2:** rodar. Esperado: FAIL.
- [ ] **Step 3: implementar.** O texto vem do skill de design (`references/copy.md`). As entradas escalonadas seguem o spec 6.5.
- [ ] **Step 4:** rodar `landing.spec`, a suíte e o build. Esperado: PASS.
- [ ] **Step 5:** commit `feat(web): landing nav, dock and hero with the motif`.

---

### Task 6: Landing: funcionalidades, como funciona e faixa

**Files:**
- Create: `src/components/landing/features.tsx` (recriação ou adaptação de `multi-level-features-with-illustrations`), `src/components/landing/how-it-works.tsx`, `src/components/landing/motif-band.tsx`
- Modify: `src/pages/landing.tsx`, `playwright/specs/landing.spec.ts`

**Interfaces:**
- Consumes: os trechos de `ui-fragments.tsx` (Task 5).
- Produces:
  - **`#produto`:** funcionalidades em vários níveis. Itens: workspaces por cliente, papéis e convites, comparador, alertas e agendamentos, métricas honestas. Cada item é ilustrado por um trecho de interface mascarado no formato do "—", sem nenhum bloco de código.
  - **`#como-funciona`:** criar o workspace, conectar as redes e convidar a equipe, sem numeração visível.
  - **`MotifBand`:** faixa azul de largura total no formato do "—".

- [ ] **Step 1: escrever os testes que falham:**
  - `#produto` contém os 5 itens pelo texto;
  - `#produto pre, #produto code` tem contagem 0;
  - `#como-funciona` não contém os padrões `/\b0?[1-3]\b[.)]?\s/` em elementos visíveis;
  - a página tem pelo menos 4 elementos `[data-ui]` visíveis;
  - os títulos de seção têm no máximo 2 linhas em 390px.
- [ ] **Step 2:** rodar. Esperado: FAIL.
- [ ] **Step 3: implementar.**
- [ ] **Step 4:** rodar `landing.spec`, a suíte e o build. Esperado: PASS.
- [ ] **Step 5:** commit `feat(web): landing features, how it works, motif band`.

---

### Task 7: Landing: contato e rodapé

**Files:**
- Create: `src/components/landing/contact.tsx` (recriação ou adaptação de `contact-with-dither-image`), `src/components/landing/site-footer.tsx`, `src/lib/contact-mailto.ts`
- Modify: `src/pages/landing.tsx`, `playwright/specs/landing.spec.ts`

**Interfaces:**
- Produces:
  - `buildContactMailto(input: { nome: string; email: string; mensagem: string }): string`:
    - retorna `mailto:mateusjeronimoferreira@gmail.com?subject=<enc>&body=<enc>`;
    - o assunto é `Contato pelo site — {nome}`;
    - o corpo tem `Nome: {nome}\nE-mail: {email}\n\n{mensagem}`;
    - a codificação é `encodeURIComponent`.
  - O formulário em `#contato` mantém um `<a data-testid="contact-mailto" href={buildContactMailto(...)}>` sincronizado com os campos. O envio aciona esse link.
  - A imagem com dither é aplicada sobre o "—" ou sobre um trecho da interface, em preto e azul.
  - Rodapé com o nome "SocialMetaCollector" em largura total e os links.

- [ ] **Step 1: escrever os testes que falham:**
  - preencha nome `Zé & Cia`, e-mail `ze@example.com` e mensagem `linha 1\nlinha 2`;
  - o `href` de `[data-testid=contact-mailto]` começa com `mailto:mateusjeronimoferreira@gmail.com?subject=`;
  - `decodeURIComponent` do assunto é `Contato pelo site — Zé & Cia`;
  - o corpo decodificado contém `linha 1\nlinha 2`;
  - o `href` cru não contém `&` sem codificação, exceto o separador entre `subject` e `body`.
- [ ] **Step 2:** rodar. Esperado: FAIL.
- [ ] **Step 3: implementar.**
- [ ] **Step 4:** rodar `landing.spec`, a suíte e o build. Esperado: PASS.
- [ ] **Step 5:** commit `feat(web): landing contact via mailto and footer`.

---

### Task 8: Telas internas na nova identidade

**Files:**
- Modify: `src/pages/*.tsx` e `src/components/*.tsx`, apenas onde houver cor fixa, fonte fixa ou classe que brigue com os tokens. Verifique com `grep -rnE "#[0-9a-fA-F]{3,6}|font-(serif|mono)|Fraunces|Inter|purple|violet|indigo" src/pages src/components --include=*.tsx`. Ficam de fora `components/ui` e as cores de rede nos gráficos.
- Create: `playwright/specs/app-visual.spec.ts`

**Interfaces:**
- Consumes: os tokens da Task 2 e a `AppSidebar` da Task 3.
- Produces: as telas logadas sem cor ou fonte fora do sistema. Os gráficos mantêm as cores de cada rede.

- [ ] **Step 1: escrever os testes que falham**, `app-visual.spec.ts`. Para `/dashboard`, `/instagram` (não conectado) e `/workspace/membros` como dono, nos temas claro e escuro:
  - os títulos `h1` e `h2` usam Schibsted Grotesk;
  - nenhum elemento visível fora de `pre` e `code` usa uma família monospace;
  - o botão principal tem fundo igual a `--primary`;
  - salve screenshots em 1440 e 390px em `playwright/test-results/visual/`.
- [ ] **Step 2:** rodar. Esperado: FAIL onde houver fonte ou cor fixa.
- [ ] **Step 3: implementar** as trocas para tokens, sem mudar lógica nem conteúdo.
- [ ] **Step 4:** rodar `app-visual.spec`, a suíte e o build. Esperado: PASS. Olhe os screenshots e corrija o que estiver visivelmente quebrado no escuro.
- [ ] **Step 5:** commit `feat(web): retheme internal pages to direction C tokens`.

---

### Task 9: Portão de qualidade visual e fechamento

**Files:**
- Modify: o que os scripts apontarem em `src/pages/landing.tsx`, `src/components/landing/*` e `src/pages/login.tsx`; `README.md` (seção do front).

- [ ] **Step 1:** subir o front, com o backend em 8081 e o Vite em 5174 se as portas padrão estiverem ocupadas.
- [ ] **Step 2:** rodar `node C:/Users/mateus.ferreira/.claude/skills/design-taste-frontend/scripts/lint.mjs artifacts/social-meta-collector/src/pages/landing.tsx artifacts/social-meta-collector/src/components/landing`. Esperado: nenhum FAIL.
- [ ] **Step 3:** rodar `node C:/Users/mateus.ferreira/.claude/skills/design-taste-frontend/scripts/inspect.mjs http://127.0.0.1:5174/`, e também em `/login`. Corrija todo FAIL; cada WARN que ficar é justificado em uma frase no relatório.
  - Se o inspetor contar imagens abaixo do mínimo, os trechos `data-ui` contam como imagem (spec 6.7). Registre isso, sem adicionar foto de banco.
- [ ] **Step 4:** abrir os screenshots em `.taste-skill/inspect/` e fazer até 3 rodadas de crítica com `references/critique.md`: corrigir os 3 piores problemas e inspecionar de novo.
- [ ] **Step 5:** rodar a suíte Playwright inteira e `pnpm run build`. Esperado: tudo verde.
- [ ] **Step 6:** atualizar o README com como rodar os testes de navegador e um parágrafo sobre a identidade visual.
- [ ] **Step 7:** commit `feat(web): visual quality pass and docs`.
