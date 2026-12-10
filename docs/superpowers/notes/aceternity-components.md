# Componentes Aceternity: classificação

Registro: `"@aceternity": "https://ui.aceternity.com/registry/{name}.json"` em `artifacts/social-meta-collector/components.json` (fonte: https://ui.aceternity.com/installation). Nenhuma chave de licença foi usada.

| componente | gratuito/Pro | instalado/recriado | arquivos reais (em `artifacts/social-meta-collector/src/`) |
|---|---|---|---|
| navbar-dark-shadow | Pro (Unauthorized) | recriado | `components/landing/site-nav.tsx` (barra #111, pílula de hover chapada, sem sombra) |
| floating-dock | gratuito | instalado e adaptado | `components/ui/floating-dock.tsx`, usado pelo dock do celular em `components/landing/site-nav.tsx` |
| sidebar | gratuito | instalado e adaptado | `components/ui/sidebar.tsx`, usado por `components/app-shell/app-sidebar.tsx` |
| playful-hero-section | Pro (Unauthorized) | recriado | `components/landing/hero.tsx` (fragmentos de UI em `components/landing/ui-fragments.tsx`) |
| login-form-with-gradient | Pro (Unauthorized) | recriado, sem gradiente | `components/landing/login-card.tsx`, `components/landing/login-showcase.tsx`, `pages/login.tsx` |
| contact-with-dither-image | Pro (Unauthorized) | recriado, sem dither | `components/landing/contact.tsx` |
| multi-level-features-with-illustrations | Pro (Unauthorized) | recriado | `components/landing/features.tsx` |

Os arquivos de demonstração do registro (`floating-dock-demo.tsx`, `sidebar-demo.tsx`) foram apagados: o app usa só os componentes de `components/ui/`.

Notas:
- O item `sidebar` sobrescreveu o `src/components/ui/sidebar.tsx` do shadcn. O arquivo anterior não era importado em nenhum lugar do app.
- Dependências novas no app: `motion` e `@tabler/icons-react`.
- Nenhum dos arquivos instalados usa `next/image` ou `next/link`. O `SidebarLink` de `components/ui/sidebar.tsx` usa o `Link` do wouter.
- Os componentes Pro foram recriados do zero (seção 6.8 da spec), nunca copiados.
