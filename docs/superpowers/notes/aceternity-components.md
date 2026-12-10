# Componentes Aceternity: classificação

Registro: `"@aceternity": "https://ui.aceternity.com/registry/{name}.json"` em `artifacts/social-meta-collector/components.json` (fonte: https://ui.aceternity.com/installation). Nenhuma chave de licença foi usada.

| componente | gratuito/Pro | instalado/recriado | caminho |
|---|---|---|---|
| navbar-dark-shadow | Pro (Unauthorized) | recriar | `src/components/landing/` (a criar) |
| floating-dock-demo | gratuito | instalado | `src/components/floating-dock-demo.tsx`, `src/components/ui/floating-dock.tsx` |
| sidebar-demo | gratuito | instalado | `src/components/sidebar-demo.tsx`, `src/components/ui/sidebar.tsx` |
| playful-hero-section | Pro (Unauthorized) | recriar | `src/components/landing/` (a criar) |
| login-form-with-gradient | Pro (Unauthorized) | recriar | `src/components/landing/` (a criar) |
| contact-with-dither-image | Pro (Unauthorized) | recriar | `src/components/landing/` (a criar) |
| multi-level-features-with-illustrations | Pro (Unauthorized) | recriar | `src/components/landing/` (a criar) |

Notas:
- `sidebar-demo` depende do item `sidebar`, que sobrescreveu o `src/components/ui/sidebar.tsx` do shadcn. O arquivo anterior não era importado em nenhum lugar do app.
- Dependências novas no app: `motion` e `@tabler/icons-react`.
- Nenhum dos arquivos instalados usa `next/image` ou `next/link` (usam `<a>` simples), então não houve troca por `<img>`/`Link` do wouter. Quando forem ligados à navegação, usar o `Link` do wouter.
- Os componentes Pro devem ser recriados do zero (seção 6.8 da spec), nunca copiados.
