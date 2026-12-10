# Redesenho do front-end com Aceternity UI — desenho

Data: 2026-12-10
Status: pronto para aprovação
Base: branch `feat/workspaces`, onde ficam os workspaces, os papéis e a ausência de dados falsos.

## 1. Intenção e motivo

O objetivo é refazer a cara do front do SocialMetaCollector. A landing pública **não pode ter visual de "AI slop"**, e o usuário precisa ter uma boa experiência ao entrar na plataforma.

O usuário escolheu os componentes da **Aceternity UI** como base, principalmente pelas **animações prontas**. Eles servem de ponto de partida para um visual próprio, não para ser copiados como vêm.

## 2. Objetivos, não-objetivos e anti-objetivos

**Objetivos**
- Landing nova com os componentes escolhidos, todos com identidade própria (direção C, seção 5).
- Login novo.
- Navegação nova: navbar no desktop, dock flutuante no mobile e sidebar depois do login.
- As telas internas adotam a nova identidade (tipografia, cores, componentes base) dentro da nova sidebar.

**Não-objetivos**
- Migrar para Next.js. O usuário disse que não é obrigatório, e a base Vite já atende.
- Redesenhar o conteúdo ou o fluxo das telas internas: dashboard, as 5 redes, comparador, relatórios, alertas, agendamentos, busca, conexões, membros, convite e base de conhecimento.
- Criar um backend de contato ou de envio de e-mail.
- Mexer na API, no banco ou no cliente gerado.

**Anti-objetivos.** Estes resultados contam como fracasso, mesmo que tudo funcione.
- A landing parecer o catálogo da Aceternity ou um template de IA: gradientes, brilhos, blobs, cards de ícone em fila, "eyebrows", monospace decorativo, cores violeta ou índigo.
- Qualquer número inventado apresentado como dado real. A regra 6.9 do desenho de workspaces continua valendo, e na landing os números aparecem em trechos de interface claramente ilustrativos (ver 6.4).
- Quebrar qualquer coisa do que já funciona: login por token, workspace ativo, convites, papéis, estados de "Conectar …", proteção do `next`.

## 3. Restrições

- **Stack atual:** `artifacts/social-meta-collector` usa React 19, Vite, Tailwind v4, shadcn (`components.json`, estilo new-york, `rsc: false`), framer-motion, wouter e TanStack Query.
- **Instalação dos componentes:** `npx shadcn@latest add @aceternity/<nome>`. O registro `@aceternity` precisa estar em `components.json`, na chave `registries`. A URL do registro está na documentação da Aceternity e deve ser conferida lá.
- **Componentes que usam `next/image` ou `next/link`:** trocar por `<img>` e pelo `Link` do wouter.
- **Monorepo pnpm no Windows.** `pnpm run typecheck` e `pnpm run build` precisam continuar passando.
- **Contato:** o envio usa `mailto:mateusjeronimoferreira@gmail.com`, com assunto e corpo preenchidos a partir do formulário (decisão do usuário).

## 4. Abordagens consideradas

| # | Abordagem | Prós | Contras |
|---|---|---|---|
| A | Instalar os componentes como vêm e trocar só textos e cores | É a mais rápida | Fica com a cara do catálogo da Aceternity, o oposto do objetivo |
| **B** | **Usar os componentes como esqueleto e animação, com uma direção de arte própria** | Mantém as animações e ganha identidade | Dá mais trabalho adaptar cada componente |
| C | Fazer tudo do zero, sem Aceternity | Controle total | Contraria o pedido do usuário |

**Escolhida: B**, pelo usuário. O mesmo vale para a stack: o usuário manteve Vite, e Next.js ficou fora.

## 5. Direção de arte: "Um só símbolo" (escolhida pelo usuário)

A direção foi sorteada pelo skill `design-taste-frontend` (direção `one-motif`, setor `saas`), e o usuário escolheu esta entre três.

- **Ideia:** *nesta página, o "—" (o traço que a plataforma mostra quando uma rede não informa um dado) vira a forma que organiza todo o sistema visual.* O mote é "números reais ou nada", ligado diretamente à regra de nunca inventar dados.
- **O símbolo:** uma barra horizontal com pontas totalmente arredondadas (o "—" ampliado), chapada, em azul. Ele aparece:
  1. uma vez em escala enorme no hero, cortado pela borda da tela;
  2. como máscara de imagens e trechos de interface (`clip-path` ou `border-radius` com a mesma geometria);
  3. no formato do botão principal (pílula);
  4. como marcador de lista, no tamanho do texto;
  5. como uma faixa de largura total que separa as duas metades da página.
- **Tipografia:** Schibsted Grotesk, só ela.
  - Display: peso 800, tracking -0.05em, entrelinha 0.88, em frase normal ou tudo minúsculo.
  - Texto: peso 400; 600 em navegação e textos funcionais; entrelinha 1.4.
  - No máximo cinco tamanhos na página.
- **Cores:**
  - fundo `#ffffff`, superfície `#f4f4f4`, tinta `#111111`, texto secundário `#6b6b6b`;
  - destaque `#1a4be0` (tinta sobre ele: `#ffffff`);
  - o rodapé pode inverter para preto.
  - O azul aparece só no símbolo, nos links e no botão.
- **Regras da casa,** valendo para a landing e o login:
  - nada de gradiente, brilho, sombra em elementos parados, vidro ou desfoque, eyebrow, monospace decorativo, numeração 01/02 ou cards de ícone em fila;
  - títulos com no máximo duas linhas em qualquer largura;
  - texto corrido com 16px ou mais, na tinta cheia.

## 6. O que construir

### 6.1 Componentes Aceternity e como cada um é adaptado

| Componente (pedido do usuário) | Onde | Adaptação |
|---|---|---|
| `@aceternity/navbar-dark-shadow` | Topo da landing no desktop | Mantém a estrutura e a animação. Tira o brilho e a sombra parada; vira uma barra simples com o wordmark, 3 ou 4 links (Produto, Como funciona, Contato) e o botão "Entrar". |
| `@aceternity/floating-dock-demo` | Navegação da landing no mobile | Mantém a animação do dock. Os ícones são os mesmos links da navbar. Sem desfoque nem vidro; fundo chapado. |
| `@aceternity/playful-hero-section` | Hero | Mantém a mecânica "playful" (elementos que se movem e reagem). O título e o "—" gigante em azul vêm da direção C. Os elementos que se movem são trechos reais da interface (6.4), não fotos de banco. Um botão principal, "Criar conta". |
| `@aceternity/multi-level-features-with-illustrations` | Funcionalidades | O código do exemplo sai, e **no lugar entra ilustração** (pedido do usuário): trechos da interface mascarados no formato do "—". Itens: workspaces por cliente, papéis e convites, comparador, alertas e agendamentos, métricas honestas ("—" quando a rede não informa). |
| `@aceternity/contact-with-dither-image` | Contato | O formulário (nome, e-mail, mensagem) abre `mailto:mateusjeronimoferreira@gmail.com` com assunto e corpo preenchidos. A imagem com dither usa um trecho da interface ou a forma do "—", na paleta da direção. |
| `@aceternity/login-form-with-gradient` | `/login` | Remove o login via Apple (pedido do usuário). **O gradiente é trocado pelo "—" azul chapado** (decisão do Claude, porque gradiente é um sinal de "AI slop"). Mantém o login por e-mail e senha, o cadastro e o Google, que já existem, e o comportamento de `next` seguro. |
| `@aceternity/sidebar-demo` | Área logada | Substitui o menu do `Layout` atual. Mantém a animação de expandir e recolher. O seletor de workspace fica no topo, e as entradas seguem as rotas atuais. "Membros" aparece só para o dono, como hoje. |

### 6.2 Estrutura da landing, na ordem

1. Navbar no desktop, ou dock no mobile.
2. **Hero.** Título curto da família "números reais ou nada." (no máximo duas linhas e cerca de 32 caracteres), uma frase de apoio e o botão "Criar conta", que leva a `/login` no modo cadastro.
3. **Funcionalidades** (multi-level).
4. **Faixa azul** em forma de "—", de largura total.
5. **Como funciona:** criar o workspace, conectar as redes e convidar a equipe. Mostrado pela posição e pelo tamanho, sem numeração.
6. **Contato.**
7. **Rodapé** com o nome em tamanho grande e os créditos, se houver imagens de acervo.

### 6.3 Área logada

- A `sidebar-demo` envolve todas as rotas protegidas e substitui o `components/layout.tsx` atual.
- **Comportamentos que não podem mudar:**
  - o carregamento até haver workspace ativo;
  - o estado de erro com "tentar novamente";
  - o seletor de workspace (`components/workspace-switcher.tsx`);
  - o link "Membros" só para o dono;
  - o logout com `clearSession()`.
- Tipografia e cores da direção C aplicadas por tokens: variáveis CSS do Tailwind e shadcn em `src/index.css`. Os componentes `ui/` existentes herdam a identidade sem precisar ser reescritos um a um.
- As telas internas mantêm a lógica. O trabalho nelas se limita ao que os tokens não resolvem sozinhos, como cores fixas no código ou classes que brigam com a nova paleta.

### 6.4 Imagens da landing

- Não há fotos nem screenshots do produto. As imagens são **trechos da interface montados em HTML**, com o atributo `data-ui`: o seletor de workspace, uma linha do comparador, um card de métrica com "—", a lista de membros com papéis.
- Os números desses trechos são de exemplo. Devem ser plausíveis e aparecer claramente como ilustração da interface, nunca como métrica de cliente real nem prova social. Proibido inventar depoimentos, logos de clientes, números de usuários ou imprensa.
- Pelo critério do skill de design, a página deve ter pelo menos 4 imagens reais. Se forem usadas imagens de acervo aberto (`assets.mjs`), elas precisam ser baixadas para o projeto e ter crédito no rodapé.

### 6.5 Movimento

- As animações dos componentes Aceternity são o principal da experiência e ficam.
- Somam-se a elas:
  - uma entrada escalonada por seção (título, texto e imagem, com 60 a 90ms entre eles, subindo 16 a 32px);
  - feedback de hover, foco e clique em todo controle;
  - um movimento de assinatura ligado ao símbolo (o "—" do hero reage ao scroll ou ao ponteiro).
- Só `transform` e `opacity`.
- Com `prefers-reduced-motion`, o conteúdo continua visível e os deslocamentos saem.

### 6.6 Verificação

- `pnpm run typecheck` e `pnpm run build` passando.
- Os scripts do skill `design-taste-frontend` rodados na landing e no login, sem nenhum FAIL:
  - `lint.mjs` no código-fonte;
  - `inspect.mjs` na página servida, em 1440, 768 e 390px.
  - Cada WARN restante vai justificado no relatório.
- Capturas em três larguras da landing, do login e de pelo menos três telas internas (dashboard, uma rede não conectada e membros).
- Fluxos que continuam funcionando, verificados no navegador:
  - cadastro e login;
  - `/convite/:token` com login;
  - troca de workspace;
  - leitor sem botões de edição;
  - "Conectar …" quando a rede não está conectada.

## 6.7 Decisões tomadas na revisão (chamadas do Claude, corrigíveis)

- **Tema da área logada.**
  - O modo escuro existente fica. A paleta escura é derivada da direção C: fundo `#111111`, superfície um passo acima, tinta `#ffffff`, destaque `#1a4be0` clareado o necessário para manter o contraste.
  - O estilo display (peso 800, tracking -0.05em, entrelinha 0.88) vale só na landing e no login. Na área logada, os títulos usam Schibsted Grotesk em 600 ou 700, com tracking normal.
  - O azul é a cor primária do app (botões, links, foco).
  - Os gráficos mantêm as cores de cada rede (YouTube, Instagram etc.), porque são dado, não decoração.
  - Inter, Fraunces e JetBrains Mono saem; a única fonte passa a ser Schibsted Grotesk. Monospace continua só em blocos de código reais, como na base de conhecimento.
- **Quando um componente Aceternity entra em conflito com as regras da seção 5, as regras vencem.** Da Aceternity se mantêm a estrutura e a animação; a superfície se adapta.
  - O `navbar-dark-shadow` vira uma **barra escura chapada** (preto `#111`, sem sombra nem brilho), o que mantém o "dark" do nome.
  - O dither do contato é aplicado sobre a forma do "—" ou sobre um trecho da interface, em preto e azul. É uma textura com propósito, não um gradiente.
  - O hero "playful" usa trechos da interface no lugar de fotos.
- **Área logada no mobile:** a gaveta (drawer) da `sidebar-demo` substitui a navegação mobile atual. O seletor de workspace e o link "Membros" (só para o dono) funcionam nos dois modos.
- **"Criar conta" abre o cadastro:** `/login` passa a aceitar `?mode=register`, que só define o modo inicial do formulário. A validação segura do `next` não muda.
- **Imagens:** os trechos de interface em HTML (`data-ui`) contam como as imagens da página, porque o skill de design aceita trechos de interface como imagem para software. Não entram fotos de banco. Se o inspetor exigir mais imagens, a exceção é justificada no relatório.
- **Idioma:** toda a landing, o login e o `mailto` (assunto e corpo) ficam em português.

## 6.8 Sem licença Aceternity Pro (decisão do usuário, 2026-12-10)

O usuário **não tem licença da Aceternity UI Pro**.

- **Componentes que exigem Pro:** não são instalados. O comportamento e as animações deles são **recriados** com os componentes gratuitos da Aceternity e com framer-motion (que já é dependência), usando como referência a página pública de cada componente. Isso vale provavelmente para `playful-hero-section`, `login-form-with-gradient`, `contact-with-dither-image` e `multi-level-features-with-illustrations`.
- **Componentes gratuitos:** são instalados pelo `npx shadcn@latest add @aceternity/...`. Isso vale provavelmente para `navbar-dark-shadow`, `floating-dock` e `sidebar`.
- **Antes de instalar, o builder confirma** quais são gratuitos tentando instalar cada um. Se pedir licença, o componente é recriado.
- **Fora do escopo:** chave de licença, header de autenticação do registro Pro, e cópia de código Pro de qualquer fonte. Recriar significa escrever do zero, inspirado no comportamento visível na demonstração pública.
- **Arquivos recriados:** ficam em `src/components/landing/` (ou `src/components/app-shell/` no caso da sidebar, se ela for recriada), um arquivo por peça, com um comentário de uma linha indicando qual componente Aceternity serviu de referência.

## 7. O que fica a critério do builder

- A ordem das tarefas e a divisão em commits.
- O nome da branch (sugestão: `feat/frontend-redesign`, a partir de `feat/workspaces`).
- O texto final de cada seção, seguindo `references/copy.md` do skill de design, com títulos de até duas linhas.
- Qual trecho de interface vai em cada lugar.
- Quanto de cada componente da Aceternity é reaproveitado, desde que a estrutura e a animação de cada um continuem reconhecíveis e as regras da seção 5 valham.
- Se a landing passa a ser um arquivo novo ou substitui `pages/landing.tsx`.
